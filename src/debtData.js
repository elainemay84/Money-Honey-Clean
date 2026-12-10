import {
  ACCOUNT_STORAGE_KEY,
  ACCOUNT_STORAGE_VERSION,
  assertAccountData,
  loadSavedAccountData,
  saveAccountData
} from './accountStorage.js'
import { getClearedDebtInstallmentNumbers, getDebtInstallmentProgress, getDebtScheduledPayments, getNextScheduledDebtPayment, getPaidInstallmentNumbers, isScheduleDate, previewDebtPaymentPostponement, sortPaymentPlanInstallments, validatePaymentSchedule } from './debtSchedule.js'
import {
  createBillId,
  BILL_STORAGE_KEY,
  BILL_STORAGE_VERSION,
  assertBillData,
  getBillOccurrencesInRange,
  getTodayDate,
  loadBillData,
  saveBillData,
  endBillSchedule,
  updateScheduleOccurrence
} from './billData.js'
import { isFinancialDraft, withFinancialTransaction } from './financialTransaction.js'
import { auditDebtIntegrity } from './debtIntegrityAudit.js'

export const DEBT_STORAGE_KEY = 'money-honey-debts'
export const DEBT_STORAGE_VERSION = 1
const INITIAL_DEBT_ASSIGNEES = ['E', 'R', 'Joint']

const DEBT_TYPES = ['Credit Card', 'Personal Loan', 'Auto Loan', 'Mortgage', 'Medical', 'Other']
export const DEBT_PAYMENT_CALCULATION_METHODS = {
  PRINCIPAL_ONLY: 'principal-only',
  MANUAL_PRINCIPAL: 'manual-principal'
}

export function getDebtPaymentCalculationMethod(debt) {
  if (Object.values(DEBT_PAYMENT_CALCULATION_METHODS).includes(debt.paymentCalculationMethod)) {
    return debt.paymentCalculationMethod
  }
  return debt.interestRate > 0
    ? DEBT_PAYMENT_CALCULATION_METHODS.MANUAL_PRINCIPAL
    : DEBT_PAYMENT_CALCULATION_METHODS.PRINCIPAL_ONLY
}

export function debtPaymentNeedsBalanceReview(debt, payment) {
  if (payment.reversedAt || payment.status === 'scheduled') return false
  if (payment.balanceReviewRequired === true) return true
  return payment.automaticPrincipal === true
    && payment.principal === 0
    && payment.calculationMethod == null
    && debt.interestRate > 0
}

function assertDebts(debts) {
  if (!Array.isArray(debts) || debts.some(debt =>
    !debt || !Number.isInteger(debt.id)
    || typeof debt.name !== 'string'
    || !Number.isFinite(debt.startingBalance)
    || !Number.isFinite(debt.currentBalance)
    || !Array.isArray(debt.paymentHistory)
  )) {
    throw new Error('Saved Money Honey debt data is invalid.')
  }
  if (new Set(debts.map(debt => debt.id)).size !== debts.length) {
    throw new Error('Saved Money Honey debts contain duplicate IDs.')
  }
  debts.forEach(validateDebtMetadata)
}

export function validateDebtMetadata(debt) {
  validatePaymentSchedule(debt.paymentSchedule)
  const paymentIds = new Set()
  for (const payment of debt.paymentHistory ?? []) {
    if (!payment || typeof payment !== 'object' || Array.isArray(payment)
      || ['total', 'principal', 'interest', 'fees'].some(key =>
        payment[key] != null && (!Number.isFinite(payment[key]) || payment[key] < 0))
      || (payment.date != null && !isScheduleDate(payment.date))
      || (payment.scheduledDueDate != null && !isScheduleDate(payment.scheduledDueDate))) {
      throw new Error('Saved debt payment history contains an invalid amount or date.')
    }
    if (payment.id != null) {
      if (paymentIds.has(payment.id)) throw new Error('Saved debt payment history contains duplicate payment IDs.')
      paymentIds.add(payment.id)
    }
  }
  for (const key of ['purchaseCategory', 'provider', 'merchant']) {
    if (debt[key] != null && typeof debt[key] !== 'string') throw new Error(`Enter a valid ${key}.`)
  }
  if ((debt.paymentHistory ?? []).some(payment => payment.installmentNumber != null && (
    !Number.isInteger(payment.installmentNumber) || payment.installmentNumber < 1 || payment.installmentNumber > 600
    || (!payment.reversedAt && debt.paymentSchedule?.totalInstallments != null
      && (debt.paymentSchedule.kind === 'payment-plan'
        ? !debt.paymentSchedule.installments.some(row => row.installmentNumber === payment.installmentNumber)
        : payment.installmentNumber > debt.paymentSchedule.totalInstallments))
  ))) throw new Error('The installment total must include recorded installment numbers, and installment numbers must be valid.')
  if (debt.statementDetails != null) {
    if (typeof debt.statementDetails !== 'object' || Array.isArray(debt.statementDetails)
      || Object.entries(debt.statementDetails).some(([key, value]) =>
        !['purchaseAmount', 'totalRepayment', 'totalInterest', 'amountAlreadyPaid', 'nextPaymentAmount'].includes(key)
        || !Number.isFinite(value) || value < 0
      )) throw new Error('Statement plan amounts must be valid non-negative amounts.')
  }
  if (debt.creditLimit != null && (!Number.isFinite(debt.creditLimit) || debt.creditLimit < 0)) {
    throw new Error('Credit limit must be zero or more.')
  }
  if (debt.accountLast4 != null && debt.accountLast4 !== '' && (
    typeof debt.accountLast4 !== 'string'
    || debt.accountLast4.length !== 4
    || !/^\d{4}$/.test(debt.accountLast4)
  )) {
    throw new Error('Account last four must contain exactly four digits.')
  }
  if (debt.assignedTo != null && debt.assignedTo !== '' && (
    typeof debt.assignedTo !== 'string' || !debt.assignedTo.trim()
  )) {
    throw new Error('Choose a valid debt assignee.')
  }
  if (debt.customAssignee != null && typeof debt.customAssignee !== 'string') {
    throw new Error('Enter a valid custom assignee.')
  }
}

export function getDebtAssignee(debt, assignees) {
  // Read legacy custom assignments without rewriting the saved debt.
  const name = (debt.assignedTo === 'Other' && debt.customAssignee?.trim()
    ? debt.customAssignee
    : debt.assignedTo)?.trim()
  return assignees?.find(assignee => assigneeKey(assignee) === assigneeKey(name)) ?? name
}

function assigneeKey(name) {
  return name?.trim().toLocaleLowerCase('en-US') ?? ''
}

export function validateDebtAssignees(assignees, debts = []) {
  if (!Array.isArray(assignees) || assignees.some(name =>
    typeof name !== 'string' || !name.trim() || name !== name.trim()
  )) throw new Error('Saved Money Honey debt assignees are invalid.')
  const keys = new Set(assignees.map(assigneeKey))
  if (keys.size !== assignees.length) throw new Error('An assignee with that name already exists.')
  if (debts.some(debt => getDebtAssignee(debt) && !keys.has(assigneeKey(getDebtAssignee(debt))))) {
    throw new Error('A debt is assigned to an assignee missing from the list.')
  }
}

function includeDebtAssignees(assignees, debts) {
  const names = [...assignees]
  for (const debt of debts) {
    const name = getDebtAssignee(debt)
    if (name && !names.some(item => assigneeKey(item) === assigneeKey(name))) names.push(name)
  }
  return names
}

export function getAvailableCredit(debt) {
  if (debt.type !== 'Credit Card' || !Number.isFinite(debt.creditLimit)) return null
  return roundMoney(debt.creditLimit - debt.currentBalance)
}

function roundMoney(amount) {
  return Math.round((amount + Number.EPSILON) * 100) / 100
}

function moneyCents(amount) {
  return Math.round((amount + Number.EPSILON) * 100)
}

function amountFromCents(amount) {
  return amount / 100
}

function getDebtPayoffMarkers(debt) {
  return (debt?.paymentHistory ?? []).filter(payment =>
    !payment.reversedAt && (payment.payoffId != null || payment.payoff === true)
  )
}

export function getVerifiedDebtPayoff(debt, transactions = []) {
  const markers = getDebtPayoffMarkers(debt)
  if (markers.length !== 1) return null
  const payment = markers[0]
  const payoffId = payment.payoffId
  const linkedTransactions = transactions.filter(transaction =>
    payoffId != null && transaction.linkedDebtPayoffId === payoffId
    || transaction.id === payment.transactionId
  )
  if (linkedTransactions.length !== 1) return null
  const transaction = linkedTransactions[0]
  const totalCents = moneyCents(payment.total)
  const expectedBreakdown = Number.isSafeInteger(payment.payoffDetails?.remainingBalanceCents)
    ? getPayoffBreakdown(totalCents, payment.payoffDetails.remainingBalanceCents)
    : null
  const statusMatches = payment.status === (transaction.cleared === true ? 'completed' : 'pending')

  if (typeof payoffId !== 'string'
    || !payoffId
    || payment.payoff !== true
    || payment.payoffDebtId !== debt.id
    || transaction.id !== payment.transactionId
    || transaction.linkedDebtId !== debt.id
    || transaction.linkedDebtPaymentId !== payment.id
    || transaction.linkedDebtPayoffId !== payoffId
    || transaction.transactionType !== 'debt-payment'
    || transaction.debtPaymentStatus !== payment.status
    || !Number.isInteger(payment.payoffAccountId)
    || transaction.accountId !== payment.payoffAccountId
    || transaction.cleared !== (payment.status === 'completed')
    || !Number.isFinite(payment.total)
    || totalCents <= 0
    || !Number.isFinite(payment.principal)
    || payment.principal < 0
    || !Number.isFinite(payment.interest ?? 0)
    || !Number.isFinite(payment.fees ?? 0)
    || !Number.isFinite(payment.payoffCredit ?? 0)
    || moneyCents(transaction.amount) !== -totalCents
    || !statusMatches
    || !Number.isSafeInteger(payment.payoffDetails?.balanceBeforeCents)
    || !Number.isSafeInteger(payment.payoffDetails?.remainingBalanceCents)
    || payment.payoffDetails.differenceCents
      !== totalCents - payment.payoffDetails.remainingBalanceCents
    || !expectedBreakdown
    || moneyCents(payment.principal) !== moneyCents(expectedBreakdown.principal)
    || moneyCents(payment.interest ?? 0) !== moneyCents(expectedBreakdown.interest)
    || moneyCents(payment.fees ?? 0) !== moneyCents(expectedBreakdown.fees)
    || moneyCents(payment.payoffCredit ?? 0) !== moneyCents(expectedBreakdown.payoffCredit)
    || moneyCents(debt.currentBalance) !== 0) return null

  return { payment, transaction }
}

function hasActiveDebtPayoff(debt, transactions = []) {
  return Boolean(getVerifiedDebtPayoff(debt, transactions))
}

function assertVerifiedDebtPayoff(debt, transactions = []) {
  const markers = getDebtPayoffMarkers(debt)
  if (!markers.length) return null
  if (markers.length !== 1) {
    throw new Error('This debt has multiple active payoff records. Resolve the links before changing it.')
  }
  const payoff = getVerifiedDebtPayoff(debt, transactions)
  if (!payoff) {
    throw new Error('The payoff transaction does not match its saved debt, payment, account, amount, or status links.')
  }
  return payoff
}

export function getDebtPayoffEstimate(
  debt,
  transactions = [],
  { replacedPendingPaymentIds = [] } = {}
) {
  if (!debt || !Number.isFinite(debt.currentBalance) || debt.currentBalance < 0) {
    throw new Error('The debt balance is invalid and cannot be paid off safely.')
  }
  if (getDebtPayoffMarkers(debt).length) {
    assertVerifiedDebtPayoff(debt, transactions)
    throw new Error('A payoff is already recorded for this debt.')
  }

  const activePayments = (debt.paymentHistory ?? []).filter(payment => !payment.reversedAt)
  const pendingPayments = activePayments.filter(payment => payment.status === 'pending')
  const pendingByTransaction = new Map()

  for (const payment of pendingPayments) {
    const transaction = transactions.find(item => item.id === payment.transactionId)
    if (!transaction
      || transaction.linkedDebtId !== debt.id
      || transaction.linkedDebtPaymentId !== payment.id
      || transaction.amount >= 0
      || transaction.cleared !== false
      || !Number.isFinite(payment.principal)
      || payment.principal < 0
      || !Number.isFinite(payment.total)
      || moneyCents(Math.abs(transaction.amount)) !== moneyCents(payment.total)) {
      throw new Error('An existing Pending payment cannot be verified. Resolve its transaction link before paying off this debt.')
    }
    if (pendingByTransaction.has(transaction.id)) {
      throw new Error('An existing Pending transaction has multiple debt payment records. Review it before paying off this debt.')
    }
    const applied = payment.balanceAdjustmentApplied
    if (applied != null && (
      !Number.isFinite(applied.amount)
      || applied.amount < 0
      || moneyCents(applied.amount) !== moneyCents(payment.principal)
    )) {
      throw new Error('An existing Pending payment has an invalid balance adjustment. Review it before paying off this debt.')
    }
    pendingByTransaction.set(transaction.id, { payment, transaction })
  }

  for (const transaction of transactions) {
    if (transaction.linkedDebtId !== debt.id || transaction.cleared === true) continue
    const linked = pendingByTransaction.get(transaction.id)
    if (!linked
      || transaction.linkedDebtPaymentId !== linked.payment.id
      || transaction.amount >= 0) {
      throw new Error('An uncleared transaction linked to this debt cannot be verified. Resolve it before paying off this debt.')
    }
  }

  if (!Array.isArray(replacedPendingPaymentIds)) {
    throw new Error('The confirmed future payment selections are invalid.')
  }
  const futurePendingPayments = pendingPayments.flatMap(payment => {
    const linked = pendingByTransaction.get(payment.transactionId)
    return linked.transaction.date > getTodayDate()
      ? [{ payment, transaction: linked.transaction }]
      : []
  })
  const futurePendingPaymentIds = new Set(futurePendingPayments.map(({ payment }) => payment.id))
  const replacedPendingIds = new Set(replacedPendingPaymentIds)
  if (replacedPendingIds.size !== replacedPendingPaymentIds.length
    || [...replacedPendingIds].some(id => !futurePendingPaymentIds.has(id))) {
    throw new Error('A future Pending payment selection no longer matches this debt.')
  }

  const pendingPrincipalCents = pendingPayments.reduce(
    (sum, payment) => sum + moneyCents(payment.principal),
    0
  )
  const retainedPendingPayments = pendingPayments.filter(payment => !replacedPendingIds.has(payment.id))
  const appliedPendingPaymentIds = retainedPendingPayments
    .filter(payment => payment.balanceAdjustmentApplied != null)
    .map(payment => payment.id)
  const alreadyAppliedPendingPrincipalCents = retainedPendingPayments
    .filter(payment => payment.balanceAdjustmentApplied != null)
    .reduce((sum, payment) => sum + moneyCents(payment.balanceAdjustmentApplied.amount), 0)
  const balanceCents = moneyCents(debt.currentBalance)
  const unappliedPendingPrincipalCents = pendingPayments
    .filter(payment => payment.balanceAdjustmentApplied == null)
    .reduce((sum, payment) => sum + moneyCents(payment.principal), 0)
  const remainingBalanceCents = balanceCents - unappliedPendingPrincipalCents
  if (remainingBalanceCents < 0) {
    throw new Error('Verified Pending payments exceed the saved debt balance. Review the debt before paying it off.')
  }
  const replacedPendingPrincipalCents = futurePendingPayments
    .filter(({ payment }) => replacedPendingIds.has(payment.id))
    .reduce((sum, { payment }) => sum + moneyCents(payment.principal), 0)
  const payoffBalanceCents = remainingBalanceCents + replacedPendingPrincipalCents

  const scheduledPaymentIds = activePayments
    .filter(payment => payment.status === 'scheduled' && payment.transactionId == null)
    .map(payment => payment.id)
  if (activePayments.some(payment =>
    payment.status === 'scheduled' && payment.transactionId != null
  )) {
    throw new Error('A scheduled payment already has a transaction. Review it before paying off this debt.')
  }

  const pendingPaymentIds = retainedPendingPayments.map(payment => payment.id)
  return {
    balanceCents,
    pendingPrincipalCents,
    alreadyAppliedPendingPrincipalCents,
    remainingBalanceCents: payoffBalanceCents,
    pendingPaymentIds,
    appliedPendingPaymentIds,
    scheduledPaymentIds,
    futurePendingPayments,
    signature: JSON.stringify({
      balanceCents,
      pendingPayments: pendingPayments.map(payment => [
        payment.id,
        payment.transactionId,
        pendingByTransaction.get(payment.transactionId).transaction.date,
        moneyCents(payment.principal),
        payment.status,
        payment.balanceAdjustmentApplied == null
          ? null : moneyCents(payment.balanceAdjustmentApplied.amount)
      ])
    })
  }
}

function normalizeAllocation(total, allocation) {
  const result = {
    principal: roundMoney(Number(allocation.principal ?? 0)),
    interest: roundMoney(Number(allocation.interest ?? 0)),
    fees: roundMoney(Number(allocation.fees ?? 0))
  }
  if (
    !Number.isFinite(total)
    || total <= 0
    || Object.values(result).some(value => !Number.isFinite(value) || value < 0)
    || roundMoney(result.principal + result.interest + result.fees) > roundMoney(total)
  ) {
    throw new Error('Enter a valid payment breakdown no greater than the payment total.')
  }
  return result
}

export function loadDebtData(storage = localStorage) {
  const saved = storage.getItem(DEBT_STORAGE_KEY)
  if (saved === null) return { debts: [], assignees: [...INITIAL_DEBT_ASSIGNEES] }

  let data
  try {
    data = JSON.parse(saved)
  } catch (error) {
    throw new Error('Saved Money Honey debt data could not be read.', { cause: error })
  }
  if (!data || data.version !== DEBT_STORAGE_VERSION) {
    throw new Error('Saved Money Honey debt data has an unsupported format.')
  }
  assertDebts(data.debts)
  const assignees = data.assignees === undefined
    ? includeDebtAssignees(INITIAL_DEBT_ASSIGNEES, data.debts)
    : data.assignees
  validateDebtAssignees(assignees, data.debts)
  return { debts: data.debts, assignees }
}

export function loadDebts(storage = localStorage) {
  return loadDebtData(storage).debts
}

export function inspectDebtStorage(storage = localStorage) {
  try {
    loadDebtData(storage)
    return null
  } catch (error) {
    const raw = storage.getItem(DEBT_STORAGE_KEY)
    let data
    try {
      data = JSON.parse(raw)
    } catch {
      return { message: error.message, records: [], raw }
    }
    const records = Array.isArray(data?.debts) ? data.debts.flatMap((debt, index) => {
      try {
        assertDebts([debt])
        if (data.debts.filter(item => item?.id === debt.id).length > 1) {
          throw new Error(`Debt ID ${debt.id} is also used by another record.`)
        }
        return []
      } catch (failure) {
        return [{ index, name: typeof debt?.name === 'string' ? debt.name : `Record ${index + 1}`, message: failure.message, value: debt }]
      }
    }) : []
    return { message: error.message, records, raw }
  }
}

function saveDebtData({ debts, assignees }, storage) {
  assertDebts(debts)
  validateDebtAssignees(assignees, debts)
  storage.setItem(DEBT_STORAGE_KEY, JSON.stringify({
    version: DEBT_STORAGE_VERSION,
    debts,
    assignees
  }))
  if (typeof window !== 'undefined' && !isFinancialDraft(storage)) {
    window.dispatchEvent(new Event('money-honey-debts-updated'))
  }
  return { debts, assignees }
}

export function saveDebts(debts, storage = localStorage) {
  assertDebts(debts)
  const { assignees } = loadDebtData(storage)
  return saveDebtData({ debts, assignees: includeDebtAssignees(assignees, debts) }, storage)
}

export function renameDebtPurchaseCategory(oldName, newName, storage = localStorage) {
  const debts = loadDebts(storage)
  if (!debts.some(debt => debt.purchaseCategory === oldName)) return
  saveDebts(debts.map(debt => debt.purchaseCategory === oldName ? { ...debt, purchaseCategory: newName } : debt), storage)
}

function checkAssigneeName(name, assignees, previousName) {
  if (typeof name !== 'string' || !name.trim()) throw new Error('Enter an assignee name.')
  const trimmed = name.trim()
  if (assignees.some(item => item !== previousName && assigneeKey(item) === assigneeKey(trimmed))) {
    throw new Error('An assignee with that name already exists.')
  }
  return trimmed
}

export function addDebtAssignee(name, storage = localStorage) {
  const data = loadDebtData(storage)
  const nextName = checkAssigneeName(name, data.assignees)
  return saveDebtData({ ...data, assignees: [...data.assignees, nextName] }, storage)
}

function changeDebtAssignee(name, nextName, storage) {
  const { debts, assignees } = loadDebtData(storage)
  if (!assignees.includes(name)) throw new Error('That assignee no longer exists.')
  const replacement = nextName === null ? '' : checkAssigneeName(nextName, assignees, name)
  const nextDebts = debts.map(debt => {
    if (getDebtAssignee(debt, assignees) !== name) return debt
    const updated = { ...debt, assignedTo: replacement }
    delete updated.customAssignee
    return updated
  })
  return saveDebtData({
    debts: nextDebts,
    assignees: nextName === null
      ? assignees.filter(item => item !== name)
      : assignees.map(item => item === name ? replacement : item)
  }, storage)
}

export function renameDebtAssignee(name, nextName, storage = localStorage) {
  return changeDebtAssignee(name, nextName, storage)
}

export function deleteDebtAssignee(name, storage = localStorage) {
  return changeDebtAssignee(name, null, storage)
}

export function getDebtCompletionStatus(debt, transactions = [], bills = []) {
  if (!debt) return null
  const activePayments = (debt.paymentHistory ?? []).filter(payment => !payment.reversedAt)
  const pendingPayments = activePayments.filter(payment => payment.status === 'pending'
    && transactions.some(transaction =>
      transaction.id === payment.transactionId
      && transaction.linkedDebtId === debt.id
      && transaction.linkedDebtPaymentId === payment.id
      && transaction.amount < 0
      && transaction.cleared !== true
    ))
  const verifiedPayments = activePayments.filter(payment => payment.status === 'completed'
    && transactions.some(transaction =>
      transaction.id === payment.transactionId
      && transaction.linkedDebtId === debt.id
      && transaction.linkedDebtPaymentId === payment.id
      && transaction.amount < 0
      && transaction.cleared === true
    ))
  const progress = getDebtInstallmentProgress(debt, transactions)
  const balanceIsZero = Number(debt.currentBalance) <= 0
  const pendingInstallments = pendingPayments.filter(payment => !payment.extraPayment)
  const pendingCoversRemainingInstallments = !progress
    || pendingInstallments.length === progress.remaining
  const auditIssues = auditDebtIntegrity([debt], transactions, bills, getTodayDate())
    .flatMap(result => result.issues)
  const blockingIssues = auditIssues.filter(issue => {
    if (issue.type === 'Future cleared transaction date needs review'
      || issue.type === 'Future installment marked paid') return false
    if (issue.type === 'Balance comparison needs review'
      && balanceIsZero
      && pendingCoversRemainingInstallments) return false
    return true
  })
  if (blockingIssues.length > 0) return 'Needs Review'
  if (balanceIsZero && pendingPayments.length > 0) {
    if (progress && pendingCoversRemainingInstallments) return 'Pending Clearance'
    if (!progress && verifiedPayments.length > 0) return 'Pending Clearance'
    return 'Needs Review'
  }
  if (progress) {
    if (progress.completed === progress.total && balanceIsZero) return 'Completed'
    if (progress.completed === progress.total || balanceIsZero) return 'Needs Review'
    return null
  }
  if (!balanceIsZero) return null
  if (!verifiedPayments.length) return 'Needs Review'
  return 'Completed'
}

export function isDebtPaidOff(debt, transactions = [], _bills = []) {
  if (!debt || Number(debt.currentBalance) !== 0) return false
  const activePayoff = getVerifiedDebtPayoff(debt, transactions)
  if (getDebtPayoffMarkers(debt).length && !activePayoff) return false
  if (activePayoff) {
    const cancelledScheduledIds = new Set(activePayoff.payment.payoffDetails?.scheduledPaymentIds ?? [])
    if (activePayoff.transaction.cleared !== true
      || transactions.some(transaction =>
        isTransactionLinkedToDebt(transaction, debt)
        && transaction.id !== activePayoff.transaction.id
        && transaction.cleared !== true
      )
      || (debt.paymentHistory ?? []).some(payment =>
        !payment.reversedAt
        && payment.id !== activePayoff.payment.id
        && (payment.status === 'pending'
          || payment.status === 'scheduled' && !cancelledScheduledIds.has(payment.id))
      )) return false
    return true
  }
  if (transactions.some(transaction =>
    isTransactionLinkedToDebt(transaction, debt) && transaction.cleared !== true
  )) return false
  const activePayments = (debt.paymentHistory ?? []).filter(payment => !payment.reversedAt)
  if (activePayments.some(payment => payment.status === 'pending' || payment.status === 'scheduled')) return false
  const recordedInstallments = getPaidInstallmentNumbers(debt)
  if (debt.paymentSchedule?.kind === 'payment-plan') {
    if (debt.paymentSchedule.installments.some(row =>
      row.status === 'pending'
      || row.paid !== true && row.status !== 'paid' && !recordedInstallments.has(row.installmentNumber)
    )) return false
  } else if (debt.paymentSchedule?.totalInstallments != null
    && getDebtScheduledPayments(debt).some(row => !recordedInstallments.has(row.installmentNumber))) {
    return false
  }
  return true
}

export function getDebtPaidOffDiagnostics(debt, transactions = [], bills = [], today = getTodayDate()) {
  const payments = (debt.paymentHistory ?? []).filter(payment => !payment.reversedAt)
  const linkedUncleared = transactions.filter(transaction =>
    isTransactionLinkedToDebt(transaction, debt) && transaction.cleared !== true)
  const unpaidPayments = payments.filter(payment => payment.status === 'scheduled' || payment.status === 'pending')
  const progress = getDebtInstallmentProgress(debt, transactions)
  const planRows = debt.paymentSchedule?.kind === 'payment-plan' ? debt.paymentSchedule.installments : []
  const verifiedPayments = payments.filter(payment => payment.status === 'completed' && transactions.some(transaction =>
    transaction.id === payment.transactionId && transaction.linkedDebtId === debt.id
    && transaction.linkedDebtPaymentId === payment.id && transaction.amount < 0 && transaction.cleared === true))
  const reasons = []
  if (linkedUncleared.length) reasons.push(`${linkedUncleared.length} linked Accounts transaction(s) are uncleared.`)
  if (unpaidPayments.length) reasons.push(`${unpaidPayments.length} payment record(s) remain Scheduled or Pending.`)
  if (progress?.remaining > 0) reasons.push(`${progress.remaining} of ${progress.total} required installment(s) are not verified cleared.`)
  const pendingRows = planRows.filter(row => !row.paid && row.status === 'pending')
  if (pendingRows.length) reasons.push(`${pendingRows.length} installment(s) are marked Pending on the saved schedule.`)
  const clearedNumbers = getClearedDebtInstallmentNumbers(debt, transactions)
  const futureRows = progress ? getDebtScheduledPayments(debt).filter(row =>
    row.dueDate >= today && !clearedNumbers.has(row.installmentNumber)) : []
  if (progress?.remaining > 0 && futureRows.length) reasons.push(`${futureRows.length} scheduled installment(s) have future or current due dates; check their payment links.`)
  if (!progress && !verifiedPayments.length) reasons.push('No Completed payment has a verified cleared Accounts transaction.')
  const reviewPayments = payments.filter(payment => debtPaymentNeedsBalanceReview(debt, payment))
  const slots = planRows.length ? planRows : progress ? getDebtScheduledPayments(debt) : []
  const missingIdentities = progress ? payments.filter(payment => !payment.extraPayment && payment.status !== 'scheduled'
    && !(Number.isInteger(payment.installmentNumber) && payment.installmentNumber > 0 && payment.installmentNumber <= progress.total)
    && !(debt.billId != null && slots.some(row => payment.billOccurrenceId === `bill:${debt.billId}:${row.scheduledDate}`))) : []
  const issues = auditDebtIntegrity([debt], transactions, bills, today).flatMap(result => result.issues)
  return { reasons, reviewPayments, missingIdentities, issues }
}

function isTransactionLinkedToDebt(transaction, debt) {
  return transaction.linkedDebtId != null
    ? transaction.linkedDebtId === debt.id
    : (debt.paymentHistory ?? []).some(payment => !payment.reversedAt && payment.transactionId === transaction.id)
}

export function getDebtDeletionLinks(debt, transactions = []) {
  return {
    payments: (debt.paymentHistory ?? []).filter(payment => !payment.reversedAt).length,
    transactions: transactions.filter(transaction => isTransactionLinkedToDebt(transaction, debt)).length
  }
}

// Linked transactions are normally retained and unlinked. The opt-in removal
// requires an unambiguous scheduled payment record for every pending transaction.
export function deleteDebt(debtId, storage = localStorage, { removeUnclearedTransactions = false } = {}) {
  if (!isFinancialDraft(storage)) {
    return withFinancialTransaction(storage, draft => deleteDebt(debtId, draft, { removeUnclearedTransactions }))
  }
  const debtData = loadDebtData(storage)
  const debts = debtData.debts
  const debt = debts.find(item => item.id === debtId)
  if (!debt) throw new Error('This debt no longer exists.')

  const accountData = loadSavedAccountData(storage)
  if (accountData?.transactions.some(transaction =>
    (transaction.linkedDebtId != null && transaction.linkedDebtId !== debt.id
      && debt.paymentHistory.some(payment => !payment.reversedAt && payment.transactionId === transaction.id))
    || (transaction.linkedDebtId === debt.id && debts.some(item => item.id !== debt.id
      && item.paymentHistory.some(payment => !payment.reversedAt && payment.transactionId === transaction.id))))) {
    throw new Error('A transaction is linked to multiple debts. Review the links before deleting this debt.')
  }
  const linkedTransactions = accountData?.transactions.filter(transaction => isTransactionLinkedToDebt(transaction, debt)) ?? []
  const billData = loadBillData([], storage)
  const { bills } = billData
  const isLinkedBill = bill => bill.debtId === debt.id
    || (bill.id === debt.billId && bill.debtId == null)
  const removedTransactionIds = new Set()
  if (removeUnclearedTransactions) {
    if (bills.some(bill => bill.id === debt.billId && bill.debtId != null && bill.debtId !== debt.id)
      || debts.some(item => item.id !== debt.id && bills.some(bill => isLinkedBill(bill) && bill.id === item.billId))) {
      throw new Error('This debt has a bill linked to another debt. Review the links before deleting it.')
    }
    for (const transaction of linkedTransactions) {
      if (transaction.cleared === true) continue
      const activePayments = debt.paymentHistory.filter(payment =>
        !payment.reversedAt && payment.transactionId === transaction.id)
      const occurrenceId = transaction.linkedBillOccurrenceId
        ?? transaction.linkedOccurrenceId
      const billMatch = typeof occurrenceId === 'string' ? /^bill:(\d+):\d{4}-\d{2}-\d{2}$/.exec(occurrenceId) : null
      const linkedBill = billMatch ? bills.find(bill => bill.id === Number(billMatch[1])) : null
      if (transaction.cleared !== false || transaction.linkedDebtId !== debt.id
        || transaction.transferId || transaction.isTransfer || transaction.type === 'transfer'
        || transaction.linkedIncomeOccurrenceId || transaction.legacyLinkedIncomeOccurrenceId
        || transaction.linkedOccurrenceType === 'income'
        || (transaction.linkedBillOccurrenceId && transaction.linkedOccurrenceId
          && transaction.linkedBillOccurrenceId !== transaction.linkedOccurrenceId)
        || billData.incomes.some(income => income.paymentHistory?.some(entry => entry.transactionId === transaction.id))
        || activePayments.length !== 1
        || transaction.linkedDebtPaymentId !== activePayments[0]?.id
        || activePayments[0]?.status !== 'scheduled'
        || (occurrenceId && (!billMatch || !linkedBill || !isLinkedBill(linkedBill)))
        || bills.some(bill => !isLinkedBill(bill)
          && bill.paymentHistory?.some(entry => entry.transactionId === transaction.id))) {
        throw new Error('An uncleared transaction has ambiguous financial links. Review them before deleting this debt.')
      }
      removedTransactionIds.add(transaction.id)
    }
  }
  const nextBills = bills.flatMap(bill => {
    if (!isLinkedBill(bill)) return [bill]
    if (!bill.debtManaged) return [{
      ...bill,
      debtId: null,
      ...(bill.paymentHistory?.some(entry => removedTransactionIds.has(entry.transactionId))
        ? { paymentHistory: bill.paymentHistory.filter(entry => !removedTransactionIds.has(entry.transactionId)) }
        : {})
    }]
    if (removeUnclearedTransactions) {
      const history = (bill.paymentHistory ?? []).filter(entry => !removedTransactionIds.has(entry.transactionId))
      const prefix = `bill:${bill.id}:`
      const hasTransactions = accountData?.transactions.some(transaction =>
        !removedTransactionIds.has(transaction.id)
        && (transaction.linkedBillOccurrenceId?.startsWith(prefix)
          || transaction.linkedOccurrenceId?.startsWith(prefix)))
      if (history.length || hasTransactions) {
        return [{ ...bill, debtId: null, active: false, archived: true,
          scheduleDisposition: 'deleted', endedOn: getTodayDate(), paymentHistory: history }]
      }
    }
    return []
  })

  const remainingDebts = debts.filter(item => item.id !== debt.id)
  const updates = []
  if (linkedTransactions.length) {
    const linkedTransactionSet = new Set(linkedTransactions)
    const transactions = accountData.transactions.filter(transaction => !removedTransactionIds.has(transaction.id)).map(transaction => {
      if (!linkedTransactionSet.has(transaction)) return transaction
      const unlinked = { ...transaction }
      delete unlinked.linkedDebtId
      delete unlinked.linkedDebtPaymentId
      return unlinked
    })
    updates.push([ACCOUNT_STORAGE_KEY, JSON.stringify({
      version: ACCOUNT_STORAGE_VERSION,
      accounts: accountData.accounts,
      transactions
    })])
  }
  if (bills.some(isLinkedBill)) {
    updates.push([BILL_STORAGE_KEY, JSON.stringify({
      version: BILL_STORAGE_VERSION,
      bills: nextBills,
      incomes: billData.incomes
    })])
  }
  updates.push([DEBT_STORAGE_KEY, JSON.stringify({
    version: DEBT_STORAGE_VERSION,
    debts: remainingDebts,
    assignees: debtData.assignees
  })])

  const previousValues = updates.map(([key]) => [key, storage.getItem(key)])
  try {
    updates.forEach(([key, value]) => storage.setItem(key, value))
  } catch (error) {
    const rollbackErrors = []
    for (const [key, value] of previousValues.reverse()) {
      try {
        if (value === null) storage.removeItem(key)
        else storage.setItem(key, value)
      } catch (rollbackError) {
        rollbackErrors.push(rollbackError)
      }
    }
    if (rollbackErrors.length) {
      throw new AggregateError(
        [error, ...rollbackErrors],
        'Debt deletion failed and saved data could not be fully restored.'
      )
    }
    throw error
  }

  if (typeof window !== 'undefined' && !isFinancialDraft(storage)) {
    if (linkedTransactions.length) window.dispatchEvent(new Event('money-honey-accounts-updated'))
    if (bills.some(isLinkedBill)) window.dispatchEvent(new Event('money-honey-bills-updated'))
    window.dispatchEvent(new Event('money-honey-debts-updated'))
  }
  return remainingDebts
}

export function createDebtId(debts) {
  return debts.reduce((max, debt) => Math.max(max, debt.id), 0) + 1
}

export function getDebtProgress(debt) {
  if (debt.startingBalance <= 0) return 100
  return Math.min(100, Math.max(
    0,
    ((debt.startingBalance - debt.currentBalance) / debt.startingBalance) * 100
  ))
}

export function getDebtRemainingPercent(debt) {
  if (!Number.isFinite(debt.startingBalance) || debt.startingBalance <= 0) {
    return debt.currentBalance > 0 ? 100 : 0
  }
  return Math.min(100, Math.max(0, (debt.currentBalance / debt.startingBalance) * 100))
}

export function getDebtPrincipalPaid(debt, transactions = []) {
  return roundMoney((debt.paymentHistory ?? [])
    .filter(payment => !payment.reversedAt && transactions.some(transaction =>
      transaction.id === payment.transactionId
      && transaction.linkedDebtId === debt.id
      && transaction.linkedDebtPaymentId === payment.id
      && transaction.cleared === true
      && transaction.amount < 0
    ))
    .reduce((sum, payment) => sum + payment.principal, 0))
}

// Display-only history: statement-paid rows must never become balance-changing payments.
export function getDebtPaymentHistory(debt, bill = null) {
  const recorded = debt.paymentHistory.map(payment => ({
    ...payment, source: 'money-honey', dueDate: payment.date || payment.scheduledDueDate
  }))
  const paidNumbers = getPaidInstallmentNumbers(debt)
  const statement = debt.paymentSchedule?.kind === 'payment-plan'
    ? debt.paymentSchedule.installments.filter(row => row.paid && !paidNumbers.has(row.installmentNumber))
      .map(row => ({
        id: `statement:${row.installmentNumber}`, source: 'statement',
        total: row.amount, dueDate: row.dueDate, scheduledDueDate: row.dueDate
      }))
    : []
  const skips = (bill?.paymentHistory ?? []).filter(entry => typeof entry.skipped === 'boolean')
    .map((entry, index) => ({
      ...entry, id: `skip:${bill.id}:${index}`, source: 'skip',
      scheduledDueDate: entry.dueDate, dueDate: entry.changedAt?.slice(0, 10) || entry.dueDate,
      total: bill.occurrenceOverrides?.find(row => row.scheduledDate === entry.dueDate)?.amount ?? bill.amount
    }))
  return sortPaymentPlanInstallments([...recorded, ...statement, ...skips])
}

export function calculateOverallDebtSummary(debts) {
  const totalStarting = roundMoney(debts.reduce((sum, debt) => sum + (Number(debt.startingBalance) || 0), 0))
  const totalRemaining = roundMoney(debts.reduce((sum, debt) => sum + (Number(debt.currentBalance) || 0), 0))
  const totalPaidOff = roundMoney(Math.max(0, totalStarting - totalRemaining))
  const progressPercent = totalStarting > 0
    ? Math.min(100, Math.max(0, Math.round(((totalStarting - totalRemaining) / totalStarting) * 100)))
    : 0
  return {
    totalStarting,
    totalRemaining,
    totalPaidOff,
    progressPercent
  }
}

export function calculateDebtDueDate(nextPaymentDue, monthsAhead = 0) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(nextPaymentDue ?? '') || !Number.isInteger(monthsAhead)) {
    return null
  }
  const anchor = new Date(`${nextPaymentDue}T00:00:00Z`)
  if (!Number.isFinite(anchor.getTime()) || anchor.toISOString().slice(0, 10) !== nextPaymentDue) {
    return null
  }
  const year = anchor.getUTCFullYear()
  const month = anchor.getUTCMonth() + monthsAhead
  const targetMonth = new Date(Date.UTC(year, month, 1))
  const lastDay = new Date(Date.UTC(targetMonth.getUTCFullYear(), targetMonth.getUTCMonth() + 1, 0)).getUTCDate()
  const day = Math.min(anchor.getUTCDate(), lastDay)
  return new Date(Date.UTC(targetMonth.getUTCFullYear(), targetMonth.getUTCMonth(), day))
    .toISOString()
    .slice(0, 10)
}

function validISODate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value ?? '')) return false
  const date = new Date(`${value}T00:00:00Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

function addDays(date, days) {
  const result = new Date(`${date}T00:00:00Z`)
  result.setUTCDate(result.getUTCDate() + days)
  return result.toISOString().slice(0, 10)
}

export function getDebtScheduleStatus(debt, bills, transactions = [], today = new Date().toLocaleDateString('en-CA')) {
  if (hasActiveDebtPayoff(debt, transactions)) {
    return {
      nextDueDate: '',
      nextScheduledDate: '',
      nextPaymentAmount: null,
      overdueAmount: 0,
      overdueCount: 0,
      oldestOverdueDate: null,
      isPastDue: false,
      isDueToday: false
    }
  }
  const savedBill = bills.find(item => item.id === debt.billId && item.debtId === debt.id)
    ?? bills.find(item => item.debtId === debt.id)
    ?? bills.find(item => item.id === debt.billId && item.debtId == null)
  const bill = savedBill && debt.paymentSchedule ? updateDebtSchedule(savedBill, debt, false, transactions) : savedBill
  if (!bill || !validISODate(bill.dueDate) || bill.archived || bill.active === false) {
    const nextDueDate = getNextDebtPaymentDue(debt, today)
    const pastDue = validISODate(nextDueDate) && nextDueDate < today
    return {
      nextDueDate,
      nextScheduledDate: nextDueDate,
      nextPaymentAmount: getNextScheduledDebtPayment(debt)?.amount ?? debt.minimumPayment ?? null,
      overdueAmount: 0,
      overdueCount: 0,
      oldestOverdueDate: null,
      isPastDue: pastDue,
      isDueToday: nextDueDate === today
    }
  }

  const scheduledDates = [
    bill.dueDate,
    ...(bill.occurrenceOverrides ?? []).map(override => override.scheduledDate),
    ...(bill.occurrenceOverrides ?? []).map(override => override.dueDate),
    ...(bill.paymentHistory ?? []).map(payment => payment.dueDate),
    ...transactions.flatMap(transaction => {
      const occurrenceId = transaction.linkedBillOccurrenceId
        ?? (transaction.linkedOccurrenceType === 'bill' ? transaction.linkedOccurrenceId : null)
      const prefix = `bill:${bill.id}:`
      return typeof occurrenceId === 'string' && occurrenceId.startsWith(prefix)
        ? [occurrenceId.slice(prefix.length)]
        : []
    })
  ].filter(validISODate)
  const startDate = scheduledDates.reduce((earliest, date) => date < earliest ? date : earliest, bill.dueDate)
  const latestKnownDate = scheduledDates.reduce((latest, date) => date > latest ? date : latest, today)
  const endDate = [addDays(today, 400), addDays(latestKnownDate, 400), bill.dueDate]
    .reduce((latest, date) => date > latest ? date : latest)
  const occurrences = getBillOccurrencesInRange(
    [bill],
    startDate,
    endDate,
    transactions
  )
  const unpaidOccurrences = occurrences.filter(occurrence => !occurrence.paid && !occurrence.skipped)
  const overdueOccurrences = unpaidOccurrences.filter(occurrence => occurrence.dueDate < today)
  const nextUnpaid = unpaidOccurrences[0]

  return {
    nextDueDate: nextUnpaid?.dueDate ?? '',
    nextScheduledDate: nextUnpaid?.scheduledDate ?? '',
    nextPaymentAmount: nextUnpaid?.amount ?? null,
    overdueAmount: roundMoney(overdueOccurrences.reduce((sum, occurrence) => sum + Math.abs(occurrence.amount), 0)),
    overdueCount: overdueOccurrences.length,
    oldestOverdueDate: overdueOccurrences[0]?.dueDate ?? null,
    isPastDue: overdueOccurrences.length > 0,
    isDueToday: !overdueOccurrences.length && nextUnpaid?.dueDate === today
  }
}

export function getNextDebtPaymentDue(debt, today = new Date().toLocaleDateString('en-CA')) {
  if (debt.paymentSchedule) return getNextScheduledDebtPayment(debt)?.dueDate ?? ''
  const dueDate = debt.nextPaymentDue
  if (dueDate) return dueDate
  if (!Number.isInteger(debt.paymentDueDay) || debt.paymentDueDay < 1 || debt.paymentDueDay > 31) {
    return ''
  }
  const current = new Date(`${today}T00:00:00Z`)
  if (!Number.isFinite(current.getTime())) return ''
  const initial = new Date(Date.UTC(
    current.getUTCFullYear(),
    current.getUTCMonth(),
    Math.min(
      debt.paymentDueDay,
      new Date(Date.UTC(current.getUTCFullYear(), current.getUTCMonth() + 1, 0)).getUTCDate()
    )
  ))
  const next = initial < current
    ? new Date(Date.UTC(
      current.getUTCFullYear(),
      current.getUTCMonth() + 1,
      Math.min(
        debt.paymentDueDay,
        new Date(Date.UTC(current.getUTCFullYear(), current.getUTCMonth() + 2, 0)).getUTCDate()
      )
    ))
    : initial
  return next.toISOString().slice(0, 10)
}

export function validateDebt(debt) {
  validateDebtMetadata(debt)
  if (!DEBT_TYPES.includes(debt.type)) throw new Error('Choose a valid debt type.')
  if (!debt.name?.trim()) throw new Error('Enter a debt name.')
  if (
    !Number.isFinite(debt.startingBalance)
    || debt.startingBalance < 0
    || !Number.isFinite(debt.currentBalance)
    || debt.currentBalance < 0
  ) throw new Error('Starting and current balances must be zero or more.')
  if (debt.interestRate != null && (!Number.isFinite(debt.interestRate) || debt.interestRate < 0)) {
    throw new Error('Interest rate must be zero or more.')
  }
  if (debt.minimumPayment != null && (!Number.isFinite(debt.minimumPayment) || debt.minimumPayment < 0)) {
    throw new Error('Minimum payment must be zero or more.')
  }
  if (
    debt.paymentCalculationMethod != null
    && !Object.values(DEBT_PAYMENT_CALCULATION_METHODS).includes(debt.paymentCalculationMethod)
  ) throw new Error('Choose a valid debt payment calculation method.')
  if (debt.paymentDueDay != null && (!Number.isInteger(debt.paymentDueDay) || debt.paymentDueDay < 1 || debt.paymentDueDay > 31)) {
    throw new Error('Payment due day must be between 1 and 31.')
  }
  if (debt.linkedAccountId != null && !Number.isInteger(debt.linkedAccountId)) {
    throw new Error('Choose a valid linked credit card account.')
  }
  if (debt.nextPaymentDue != null && debt.nextPaymentDue !== '') {
    const parsedDate = new Date(`${debt.nextPaymentDue}T00:00:00Z`)
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(debt.nextPaymentDue)
      || !Number.isFinite(parsedDate.getTime())
      || parsedDate.toISOString().slice(0, 10) !== debt.nextPaymentDue
    ) throw new Error('Choose a valid next payment due date.')
  }
  return {
    ...debt,
    name: debt.name.trim(),
    paymentCalculationMethod: getDebtPaymentCalculationMethod(debt),
    paymentHistory: debt.paymentHistory ?? []
  }
}

function debtHasPaymentSchedule(debt) {
  if (debt.paymentSchedule?.totalInstallments != null) return Boolean(debt.paymentSchedule.startDate)
  return Number.isFinite(debt.minimumPayment)
    && debt.minimumPayment > 0
    && calculateDebtDueDate(debt.nextPaymentDue, 0) === debt.nextPaymentDue
}

export function getMatchingDebtBill(bills, debt) {
  if (debt.paymentSchedule && debt.paymentSchedule.kind !== 'monthly') return null
  const dueDay = debt.nextPaymentDue?.slice(-2)
  return bills.find(bill =>
    bill.debtId == null
    && !bill.archived
    && bill.active !== false
    && bill.frequency === 'monthly'
    && bill.name.trim().toLocaleLowerCase() === debt.name.trim().toLocaleLowerCase()
    && bill.amount === debt.minimumPayment
    && bill.dueDate?.slice(-2) === dueDay
  )
}

function preserveDebtBillHistory(bill) {
  const overrides = [...(bill.occurrenceOverrides ?? [])]
  for (const payment of bill.paymentHistory ?? []) {
    if (!payment.dueDate) continue
    const index = overrides.findIndex(item => item.scheduledDate === payment.dueDate)
    const previous = index < 0 ? {} : overrides[index]
    const historicalOverride = {
      ...previous,
      scheduledDate: payment.dueDate,
      dueDate: previous.dueDate ?? payment.dueDate,
      name: previous.name ?? bill.name,
      amount: previous.amount ?? bill.amount
    }
    if (index < 0) overrides.push(historicalOverride)
    else overrides[index] = historicalOverride
  }
  return overrides
}

function debtBillFrequency(frequency) {
  return frequency === 'days' ? 'interval' : frequency === 'annual' ? 'yearly' : frequency ?? 'monthly'
}

function getDebtScheduleRows(debt, generatedSchedule) {
  const schedule = debt.paymentSchedule
  if (schedule?.kind !== 'payment-plan') return generatedSchedule
  return sortPaymentPlanInstallments(schedule.installments.map((row, index) => {
    const adjustment = schedule.dateAdjustments?.find(change =>
      (change.installmentNumber != null && change.installmentNumber === row.installmentNumber)
      || (change.scheduledDate === row.scheduledDate)
      || (change.installmentNumber == null && change.scheduleIndex === index)
    )
    return { ...row, dueDate: adjustment?.dueDate ?? row.dueDate }
  }))
}

function getLinkedPaymentRow(debt, payment, scheduleRows) {
  if (Number.isInteger(payment.installmentNumber)) {
    return scheduleRows.find(row => row.installmentNumber === payment.installmentNumber)
  }
  if (debt.billId != null && payment.billOccurrenceId) {
    const occurrenceId = `bill:${debt.billId}:`
    if (payment.billOccurrenceId.startsWith(occurrenceId)) {
      const scheduledDate = payment.billOccurrenceId.slice(occurrenceId.length)
      const row = scheduleRows.find(item => item.scheduledDate === scheduledDate)
      if (row) return row
    }
  }
  return scheduleRows.find(row => row.scheduledDate === payment.scheduledDueDate) ?? null
}

function getVerifiedDebtPaymentRows(debt, transactions, scheduleRows) {
  return (debt.paymentHistory ?? []).flatMap(payment => {
    if (payment.reversedAt || payment.transactionId == null) return []
    const transaction = transactions.find(item =>
      item.id === payment.transactionId
      && item.linkedDebtId === debt.id
      && item.linkedDebtPaymentId === payment.id
      && item.amount < 0
      && typeof item.cleared === 'boolean'
    )
    if (!transaction) return []
    const row = getLinkedPaymentRow(debt, payment, scheduleRows)
    const linkedOccurrenceId = transaction.linkedBillOccurrenceId
      ?? (transaction.linkedOccurrenceType === 'bill' ? transaction.linkedOccurrenceId : null)
    const linkedOccurrence = typeof linkedOccurrenceId === 'string'
      ? /^bill:(\d+):(\d{4}-\d{2}-\d{2})$/.exec(linkedOccurrenceId)
      : null
    const linkedOccurrenceDate = linkedOccurrence
      && (debt.billId == null || Number(linkedOccurrence[1]) === debt.billId)
      && validISODate(linkedOccurrence[2])
      ? linkedOccurrence[2]
      : null
    return row ? [{
      payment,
      transaction,
      row,
      occurrenceDate: linkedOccurrenceDate
        ?? (validISODate(payment.scheduledDueDate) ? payment.scheduledDueDate : row.scheduledDate)
    }] : []
  })
}

function updateDebtSchedule(bill, debt, managed, transactions = []) {
  const schedule = debt.paymentSchedule
  const finite = schedule?.totalInstallments != null
  const generatedSchedule = schedule ? getDebtScheduledPayments(debt, 600) : []
  const scheduleRows = getDebtScheduleRows(debt, generatedSchedule)
  const generated = finite ? generatedSchedule : []
  const history = preserveDebtBillHistory(bill)
  const verifiedPayments = getVerifiedDebtPaymentRows(debt, transactions, scheduleRows)
  const linkedPaymentDates = new Set(verifiedPayments.map(({ occurrenceDate }) => occurrenceDate))
  const linkedPaymentNumbers = new Set(verifiedPayments
    .map(({ row }) => row.installmentNumber).filter(Number.isInteger))
  const historicalDates = new Set([
    ...(bill.paymentHistory ?? []).map(item => item.dueDate),
    ...linkedPaymentDates
  ])
  const paidNumbers = new Set(verifiedPayments
    .filter(({ transaction }) => transaction.cleared === true)
    .map(({ row }) => row.installmentNumber).filter(Number.isInteger))
  const historicalNumbers = new Set(history.filter(item => historicalDates.has(item.scheduledDate))
    .map(item => item.installmentNumber).filter(Number.isInteger))
  const scheduleOverrides = finite ? [
    ...history.filter(item => historicalDates.has(item.scheduledDate)).map(item => {
      const row = schedule.kind === 'payment-plan'
        ? schedule.installments.find(entry => entry.scheduledDate === item.scheduledDate) : null
      const dateAdjustment = schedule.dateAdjustments?.find(change => change.scheduledDate === item.scheduledDate)
      const paid = verifiedPayments.some(({ occurrenceDate, transaction }) =>
        occurrenceDate === item.scheduledDate && transaction.cleared === true
      ) || (bill.paymentHistory ?? []).some(payment => payment.dueDate === item.scheduledDate
          && (payment.paid || payment.cleared || payment.transactionId != null))
      if (dateAdjustment) return { ...item, dueDate: dateAdjustment.dueDate }
      return row && !paid && item.planDueDate != null && item.planDueDate !== row.dueDate
        ? { ...item, dueDate: row.dueDate, planDueDate: row.dueDate } : item
    }),
    ...generated.filter(item => !historicalDates.has(item.scheduledDate)
      && !paidNumbers.has(item.installmentNumber)
      && !linkedPaymentNumbers.has(item.installmentNumber)
      && !historicalNumbers.has(item.installmentNumber)).map(item => {
      const previous = (bill.occurrenceOverrides ?? []).find(override => override.scheduledDate === item.scheduledDate)
      const explicit = schedule.kind === 'payment-plan'
      const scheduleIndex = generatedSchedule.findIndex(generatedItem => generatedItem.scheduledDate === item.scheduledDate)
      const dateAdjustment = schedule.dateAdjustments?.find(change =>
        (change.installmentNumber != null && change.installmentNumber === item.installmentNumber)
        || (item.installmentNumber == null && change.installmentNumber == null && change.scheduleIndex === scheduleIndex)
        || (item.installmentNumber == null && change.installmentNumber == null
          && change.scheduledDate === item.scheduledDate)
      )
      return {
        ...previous, ...item,
        dueDate: explicit && previous?.planDueDate != null && previous.planDueDate !== item.dueDate
          ? item.dueDate : previous?.dueDate ?? item.dueDate,
        ...(previous?.amount != null && (previous.planAmount == null || previous.planAmount === item.amount)
          ? { amount: previous.amount } : {}),
        ...(explicit ? { planDueDate: item.dueDate } : {}),
        planAmount: item.amount,
        ...(dateAdjustment ? { dueDate: dateAdjustment.dueDate } : {})
      }
    })
  ] : schedule ? [
    ...history.filter(item => !schedule.dateAdjustments?.some(change => change.scheduledDate === item.scheduledDate)),
    ...(schedule.dateAdjustments ?? []).map(change => {
      if (change.scheduleIndex == null && change.installmentNumber == null) return change
      const row = change.installmentNumber == null
        ? generatedSchedule[change.scheduleIndex]
        : generatedSchedule.find(item => item.installmentNumber === change.installmentNumber)
      return row ? { ...change, scheduledDate: row.scheduledDate } : change
    })
  ] : history
  const pendingPlanOverrides = schedule?.kind === 'payment-plan'
    ? schedule.installments.filter(row => !row.paid && row.status === 'pending').map(row => {
      const existing = scheduleOverrides.find(item => item.scheduledDate === row.scheduledDate)
      const dateAdjustment = schedule.dateAdjustments?.find(change =>
        (change.installmentNumber != null && change.installmentNumber === row.installmentNumber)
        || change.scheduledDate === row.scheduledDate
      )
      return {
        ...existing,
        ...row,
        dueDate: dateAdjustment?.dueDate ?? row.dueDate,
        name: existing?.name ?? bill.name,
        amount: existing?.amount ?? row.amount
      }
    }) : []
  const linkedPaymentOverrides = verifiedPayments.map(({ transaction, row, occurrenceDate }) => {
    const previous = scheduleOverrides.find(item => item.scheduledDate === occurrenceDate)
      ?? pendingPlanOverrides.find(item => item.scheduledDate === occurrenceDate)
      ?? (bill.occurrenceOverrides ?? []).find(item => item.scheduledDate === occurrenceDate)
    const hasInstallmentDateAdjustment = schedule.dateAdjustments?.some(change =>
      (change.installmentNumber != null && change.installmentNumber === row.installmentNumber)
      || change.scheduledDate === row.scheduledDate
    )
    return {
      ...previous,
      ...row,
      scheduledDate: occurrenceDate,
      dueDate: occurrenceDate === row.scheduledDate || hasInstallmentDateAdjustment
        ? row.dueDate
        : previous?.dueDate ?? occurrenceDate,
      name: previous?.name ?? bill.name,
      amount: previous?.amount ?? row.amount,
      transactionId: transaction.id
    }
  })
  const overridesByDate = new Map()
  for (const override of [...scheduleOverrides, ...pendingPlanOverrides, ...linkedPaymentOverrides]) {
    const previous = overridesByDate.get(override.scheduledDate)
    overridesByDate.set(override.scheduledDate, previous ? { ...previous, ...override } : override)
  }
  const overrides = [...overridesByDate.values()]
  return {
    ...bill,
    name: debt.name,
    amount: finite ? generated[0]?.amount ?? bill.amount ?? 0 : debt.minimumPayment,
    dueDate: schedule?.startDate || debt.nextPaymentDue,
    frequency: finite ? 'debt-installments' : debtBillFrequency(schedule?.frequency),
    ...(schedule ? { intervalDays: schedule.intervalDays, debtDueDay: schedule.dueDay } : {}),
    ...(!finite && schedule?.frequency === 'twice-monthly' ? { daysOfMonth: schedule.daysOfMonth } : {}),
    debtId: debt.id,
    debtManaged: managed,
    ...(managed ? { active: true, archived: false } : {}),
    occurrenceOverrides: schedule?.kind === 'payment-plan' ? sortPaymentPlanInstallments(overrides) : overrides
  }
}

export function getDebtForecastBills(bills, debts, transactions = []) {
  let result = [...bills]
  for (const debt of debts) {
    if (debt.archived || hasActiveDebtPayoff(debt, transactions) || !debtHasPaymentSchedule(debt)) continue
    const linked = result.find(bill =>
      bill.id === debt.billId && (bill.debtId == null || bill.debtId === debt.id)
    ) ?? result.find(bill => bill.debtId === debt.id)
    if (linked?.scheduleDisposition) continue
    const source = linked ?? {
      id: debt.billId != null && !result.some(bill => bill.id === debt.billId)
        ? debt.billId : `debt-${debt.id}`,
      name: debt.name,
      amount: debt.minimumPayment,
      dueDate: debt.nextPaymentDue,
      accountId: debt.accountId ?? null,
      paymentHistory: [],
      occurrenceOverrides: []
    }
    const projected = updateDebtSchedule(source, debt, Boolean(source.debtManaged), transactions)
    result = linked
      ? result.map(bill => bill === linked ? projected : bill)
      : [...result, projected]
  }
  return result
}

export function synchronizeDebtBills(storage = localStorage, choices = {}, debtIds = null) {
  if (!isFinancialDraft(storage)) {
    return withFinancialTransaction(storage, draft => synchronizeDebtBills(draft, choices, debtIds))
  }
  const data = loadBillData([], storage)
  let bills = data.bills
  let debts = loadDebts(storage)
  const transactions = loadSavedAccountData(storage)?.transactions ?? []
  let billsChanged = false
  let debtsChanged = false

  debts = debts.map(debt => {
    if (debtIds && !debtIds.includes(debt.id)) return debt
    if (hasActiveDebtPayoff(debt, transactions)) return debt
    if (bills.filter(bill => bill.debtId === debt.id).length > 1) {
      throw new Error(`Multiple bills reference ${debt.name}. Review the links before synchronizing.`)
    }
    const conflictingBill = bills.find(bill => bill.id === debt.billId && bill.debtId != null && bill.debtId !== debt.id)
    if (conflictingBill) throw new Error(`The bill linked to ${debt.name} belongs to another debt. Review the links before synchronizing.`)
    const linked = bills.find(bill =>
      bill.id === debt.billId && (bill.debtId == null || bill.debtId === debt.id)
    )
      ?? bills.find(bill => bill.debtId === debt.id)
    if (linked && debts.some(item => item.id !== debt.id && item.billId === linked.id)) {
      throw new Error(`The bill linked to ${debt.name} is also referenced by another debt. Review the links before synchronizing.`)
    }
    if (linked?.scheduleDisposition) return debt
    if (!debtHasPaymentSchedule(debt)) {
      if (!linked) {
        if (debt.billId == null) return debt
        debtsChanged = true
        return { ...debt, billId: null }
      }
      billsChanged = true
      if (linked.debtManaged) {
        bills = bills.map(bill => bill.id === linked.id
          ? { ...bill, active: false, archived: true }
          : bill)
      } else {
        bills = bills.map(bill => bill.id === linked.id ? { ...bill, debtId: null } : bill)
      }
      debtsChanged = true
      return { ...debt, billId: null }
    }

    if (linked) {
      const managed = Boolean(linked.debtManaged)
      bills = bills.map(bill => bill.id === linked.id
        ? updateDebtSchedule(bill, debt, managed, transactions)
        : bill)
      billsChanged = true
      if (debt.billId === linked.id) return debt
      debtsChanged = true
      return { ...debt, billId: linked.id }
    }

    const chosenBillId = choices[debt.id]
    const matching = chosenBillId == null || chosenBillId === false
      ? null : bills.find(bill => bill.id === chosenBillId && bill.debtId == null)
    if (chosenBillId != null && chosenBillId !== false && !matching) {
      throw new Error('The selected bill is no longer available to link to this debt.')
    }
    if (matching && debts.some(item => item.id !== debt.id && item.billId === matching.id)) {
      throw new Error('The selected bill is referenced by another debt. Review the links before synchronizing.')
    }
    if (matching) {
      bills = bills.map(bill => bill.id === matching.id
        ? { ...updateDebtSchedule(bill, debt, false, transactions), debtManaged: false }
        : bill)
      billsChanged = true
      if (debt.billId === matching.id) return debt
      debtsChanged = true
      return { ...debt, billId: matching.id }
    }

    const id = createBillId(bills)
    if (!Number.isSafeInteger(id)) throw new Error('No safe bill identifier is available for this debt.')
    bills = [...bills, updateDebtSchedule({
      id,
      name: debt.name,
      amount: debt.minimumPayment,
      dueDate: debt.nextPaymentDue,
      frequency: 'monthly',
      autopay: false,
      accountId: debt.accountId ?? null,
      debtId: debt.id,
      debtManaged: true,
      active: true,
      archived: false,
      paymentHistory: [],
      occurrenceOverrides: []
    }, debt, true, transactions)]
    billsChanged = true
    debtsChanged = true
    return { ...debt, billId: id }
  })

  const previousBills = storage.getItem(BILL_STORAGE_KEY)
  let billWriteCompleted = false
  try {
    if (billsChanged) {
      saveBillData({ bills }, storage)
      billWriteCompleted = true
    }
    if (debtsChanged) saveDebts(debts, storage)
  } catch (error) {
    if (billWriteCompleted) {
      try {
        if (previousBills === null) storage.removeItem(BILL_STORAGE_KEY)
        else storage.setItem(BILL_STORAGE_KEY, previousBills)
      } catch (rollbackError) {
        throw new AggregateError([error, rollbackError], 'Debt synchronization failed and bills could not be restored.')
      }
    }
    throw error
  }
  if (billsChanged && typeof window !== 'undefined' && !isFinancialDraft(storage)) {
    window.dispatchEvent(new Event('money-honey-bills-updated'))
  }
  return { bills, debts }
}

export function saveAndSynchronizeDebts(debts, choices = {}, debtIds = null, storage = localStorage, expectedDebts = null) {
  return withFinancialTransaction(storage, draft => {
    if (expectedDebts !== null && JSON.stringify(loadDebts(draft)) !== JSON.stringify(expectedDebts)) {
      throw new Error('Debts changed while saving. Reopen the debt before trying again.')
    }
    saveDebts(debts, draft)
    return synchronizeDebtBills(draft, choices, debtIds)
  })
}

function getNextPaymentId(debt) {
  return `${debt.id}:${(debt.paymentHistory ?? []).reduce((max, payment) => Math.max(max, payment.sequence ?? 0), 0) + 1}`
}

function updateBalanceReviewFlag(debt) {
  debt.balanceNeedsReview = debt.paymentHistory.some(payment =>
    debtPaymentNeedsBalanceReview(debt, payment)
  )
}

export function getAvailableDebtInstallments(debt, transactionId = null) {
  if (debt.paymentSchedule?.totalInstallments == null) return []
  const reserved = (debt.paymentHistory ?? []).filter(payment => !payment.reversedAt && payment.transactionId !== transactionId)
  const rows = getDebtScheduledPayments(debt)
  return rows.filter(row => !reserved.some(payment =>
    payment.installmentNumber === row.installmentNumber
    || (payment.scheduledDueDate && payment.scheduledDueDate === row.scheduledDate)
  ))
}

function getDebtScheduleRowsForPostponement(debt) {
  const schedule = debt.paymentSchedule
  if (schedule.kind === 'payment-plan') {
    return schedule.installments.map(row => ({
      ...row,
      dueDate: schedule.dateAdjustments?.find(item =>
        item.installmentNumber === row.installmentNumber || item.scheduledDate === row.scheduledDate
      )?.dueDate ?? row.dueDate
    })).sort((a, b) => a.dueDate.localeCompare(b.dueDate)
      || a.scheduledDate.localeCompare(b.scheduledDate)
      || a.installmentNumber - b.installmentNumber)
  }
  if (schedule.totalInstallments == null) return []
  return getDebtScheduledPayments(debt)
}

function isUnpaidDebtInstallment(debt, row, transactions) {
  const payments = getInstallmentPaymentRecords(debt, row)
  const linkedTransactions = getInstallmentTransactions(debt, row, payments, transactions)
  if (linkedTransactions.length) return linkedTransactions.some(transaction => transaction.cleared !== true)
  if (payments.length) return payments.some(payment => payment.status === 'scheduled')
  return row.paid !== true
}

export function getDebtPostponementBlockReason(debt, transactions = []) {
  const schedule = debt?.paymentSchedule
  if (!schedule) return 'This debt has no saved payment schedule, so its remaining payment dates cannot be identified.'
  if (Number(debt.currentBalance) <= 0) return 'This debt has no outstanding balance and no remaining payments to postpone.'
  if (schedule.kind !== 'payment-plan' && schedule.totalInstallments == null) {
    return 'This recurring schedule does not record how many installments remain. Set the actual installment count in Payment Setup before postponing; no dates were changed.'
  }
  const rows = getDebtScheduleRowsForPostponement(debt)
    .filter(row => isUnpaidDebtInstallment(debt, row, transactions))
  if (!rows.length) return 'No unpaid installments remain in the saved schedule.'
  return ''
}

function getInstallmentPaymentRecords(debt, row) {
  return (debt.paymentHistory ?? []).filter(payment => !payment.reversedAt && (
    (row.installmentNumber != null && payment.installmentNumber === row.installmentNumber)
    || payment.scheduledDueDate === row.scheduledDate
  ))
}

function getInstallmentTransactions(debt, row, payments, transactions) {
  const paymentIds = new Set(payments.map(payment => payment.id).filter(id => id != null))
  const transactionIds = new Set(payments.map(payment => payment.transactionId).filter(id => id != null))
  return transactions.filter(transaction =>
    transactionIds.has(transaction.id)
    || (transaction.linkedDebtId === debt.id && paymentIds.has(transaction.linkedDebtPaymentId))
    || (debt.billId != null && (
      transaction.linkedBillOccurrenceId === `bill:${debt.billId}:${row.scheduledDate}`
      || transaction.linkedOccurrenceId === `bill:${debt.billId}:${row.scheduledDate}`
    ))
  )
}

export function getPostponableDebtPayments(debt, transactions = []) {
  if (getDebtPostponementBlockReason(debt, transactions)) return []
  const rows = getDebtScheduleRowsForPostponement(debt)
  return rows.filter(row => {
    return isUnpaidDebtInstallment(debt, row, transactions)
      && !getInstallmentTransactions(debt, row, getInstallmentPaymentRecords(debt, row), transactions)
        .some(transaction => transaction.cleared === true)
  })
}

export function getDebtPostponementLockedDates(debt, transactions = []) {
  const rows = getDebtScheduleRowsForPostponement(debt)
  const availableDates = new Set(getPostponableDebtPayments(debt, transactions).map(row => row.scheduledDate))
  return new Map(rows.filter(row => !availableDates.has(row.scheduledDate)).map(row => {
    const payments = getInstallmentPaymentRecords(debt, row)
    const linked = getInstallmentTransactions(debt, row, payments, transactions)
    const settledDate = linked.find(transaction => transaction.cleared)?.date
      ?? payments.find(payment => payment.status !== 'scheduled')?.date
      ?? row.dueDate
    return [row.scheduledDate, settledDate]
  }))
}

export function getRemainingDebtInstallments(debt, transactions = []) {
  const schedule = debt?.paymentSchedule
  if (!schedule || schedule.kind === 'payment-plan' || !Number.isInteger(schedule.totalInstallments)) return null
  const completedBaseline = Number(schedule.completedInstallments) || 0
  const rows = getDebtScheduledPayments(debt)
  const confirmedInstallments = new Set()
  for (const payment of debt.paymentHistory ?? []) {
    if (payment.reversedAt || payment.extraPayment || payment.transactionId == null) continue
    const transaction = transactions.find(item =>
      item.id === payment.transactionId
      && item.linkedDebtId === debt.id
      && item.linkedDebtPaymentId === payment.id
      && item.cleared === true
    )
    if (!transaction) continue
    const installment = rows.find(row =>
      (payment.installmentNumber != null && row.installmentNumber === payment.installmentNumber)
      || (payment.scheduledDueDate && row.scheduledDate === payment.scheduledDueDate)
    )
    if (installment?.installmentNumber > completedBaseline) {
      confirmedInstallments.add(installment.installmentNumber)
    }
  }
  return Math.max(0, schedule.totalInstallments - completedBaseline - confirmedInstallments.size)
}

export function getDebtPaymentScheduleConflicts(debt, changes, bills, transactions) {
  const conflicts = []
  const linkedBills = bills.filter(bill =>
    bill.debtId === debt.id || (debt.billId != null && bill.id === debt.billId)
  )
  if (linkedBills.length > 1) {
    conflicts.push({
      kind: 'duplicate-bill',
      count: linkedBills.length,
      names: linkedBills.map(bill => bill.name)
    })
  }

  for (const change of changes) {
    const payments = (debt.paymentHistory ?? []).filter(payment =>
      !payment.reversedAt && (
        (change.installmentNumber != null && payment.installmentNumber === change.installmentNumber)
        || payment.scheduledDueDate === change.scheduledDate
      )
    )
    const paymentIds = new Set(payments.map(payment => payment.id).filter(id => id != null))
    const paymentTransactionIds = new Set(payments.map(payment => payment.transactionId).filter(id => id != null))
    const occurrenceIds = new Set(linkedBills.map(bill => `bill:${bill.id}:${change.scheduledDate}`))
    const linkedTransactions = new Set(transactions.filter(transaction =>
      paymentTransactionIds.has(transaction.id)
      || (transaction.linkedDebtId === debt.id && paymentIds.has(transaction.linkedDebtPaymentId))
      || occurrenceIds.has(transaction.linkedBillOccurrenceId)
      || occurrenceIds.has(transaction.linkedOccurrenceId)
    ).map(transaction => transaction.id))
    const installment = change.installmentNumber == null ? 'this installment' : `Payment ${change.installmentNumber}`

    if (payments.length > 1) {
      conflicts.push({
        kind: 'duplicate-payment',
        date: change.dueDate,
        installment,
        count: payments.length
      })
    }
    if (linkedTransactions.size > 1) {
      conflicts.push({
        kind: 'duplicate-transaction',
        date: change.dueDate,
        installment,
        count: linkedTransactions.size,
        names: transactions.filter(transaction => linkedTransactions.has(transaction.id))
          .map(transaction => transaction.name).filter(Boolean)
      })
    }
  }
  return conflicts
}

export function postponeDebtPayment(
  debtId,
  scheduledDate,
  newDueDate,
  moveFollowing = true,
  storage = localStorage,
  expectedDebt = null
) {
  if (!isFinancialDraft(storage)) {
    return withFinancialTransaction(storage, draft =>
      postponeDebtPayment(debtId, scheduledDate, newDueDate, moveFollowing, draft, expectedDebt))
  }
  if (!isScheduleDate(newDueDate)) throw new Error('Choose a valid replacement payment date.')
  const debtData = loadDebtData(storage)
  const debt = debtData.debts.find(item => item.id === debtId)
  if (!debt) throw new Error('This debt no longer exists.')
  if (expectedDebt && JSON.stringify(debt) !== JSON.stringify(expectedDebt)) {
    throw new Error('This debt changed while you were reviewing the postponement. Reopen it and try again.')
  }
  const accountData = loadSavedAccountData(storage)
  const transactions = accountData?.transactions ?? []
  const blockReason = getDebtPostponementBlockReason(debt)
  if (blockReason) throw new Error(blockReason)
  const availableRows = getPostponableDebtPayments(debt, transactions)
  if (!availableRows.some(row => row.scheduledDate === scheduledDate)) {
    throw new Error('This installment is completed, cleared, or no longer available to postpone.')
  }

  const allRows = debt.paymentSchedule.kind === 'payment-plan'
    ? debt.paymentSchedule.installments.map(row => ({
      ...row,
      dueDate: debt.paymentSchedule.dateAdjustments?.find(item =>
        (item.installmentNumber != null && item.installmentNumber === row.installmentNumber)
        || item.scheduledDate === row.scheduledDate
      )?.dueDate ?? row.dueDate
    })).sort((a, b) => a.dueDate.localeCompare(b.dueDate)
      || a.scheduledDate.localeCompare(b.scheduledDate)
      || a.installmentNumber - b.installmentNumber)
    : getDebtScheduledPayments(debt)
  const lockedDates = getDebtPostponementLockedDates(debt, transactions)
  const selectedIndex = allRows.findIndex(row => row.scheduledDate === scheduledDate)
  const selectedPayments = getInstallmentPaymentRecords(debt, allRows[selectedIndex])
  const selectedTransactions = getInstallmentTransactions(debt, allRows[selectedIndex], selectedPayments, transactions)
  if (selectedTransactions.some(transaction => transaction.cleared === true)) {
    throw new Error('Cleared or completed payments cannot be postponed.')
  }
  for (let index = 0; index < allRows.length; index += 1) {
    if (!lockedDates.has(allRows[index].scheduledDate)) continue
    const settledDate = lockedDates.get(allRows[index].scheduledDate)
    if ((index < selectedIndex && settledDate >= newDueDate)
      || (index > selectedIndex && settledDate <= newDueDate)) {
      throw new Error('The replacement date would move this payment across an already completed payment.')
    }
  }

  const preview = previewDebtPaymentPostponement(debt, scheduledDate, newDueDate, moveFollowing, lockedDates)
  const changes = preview.changes.map(({ scheduledDate: sourceDate, dueDate, scheduleIndex, installmentNumber }) => ({
    scheduledDate: sourceDate,
    dueDate,
    ...(installmentNumber == null ? {} : { installmentNumber }),
    ...(scheduleIndex == null ? {} : { scheduleIndex })
  }))
  if (!changes.length) return { debt, changes, conflicts: preview.conflicts }
  const adjustedSchedule = {
    ...debt.paymentSchedule,
    dateAdjustments: [
      ...(debt.paymentSchedule.dateAdjustments ?? []).filter(item =>
        !changes.some(change => item.scheduledDate === change.scheduledDate
          || (change.installmentNumber != null && item.installmentNumber === change.installmentNumber)
          || (change.installmentNumber == null && change.scheduleIndex != null
            && item.installmentNumber == null && item.scheduleIndex === change.scheduleIndex))
      ),
      ...changes
    ]
  }
  const updatedDebt = { ...debt, paymentSchedule: adjustedSchedule }
  const paymentSources = new Map(allRows.map(row => [
    row.scheduledDate,
    getInstallmentPaymentRecords(debt, row)
  ]))
  const transactionIds = new Set(changes.flatMap(change =>
    (paymentSources.get(change.scheduledDate) ?? []).map(payment => payment.transactionId).filter(id => id != null)
  ))
  const paymentIds = new Set(changes.flatMap(change =>
    (paymentSources.get(change.scheduledDate) ?? []).map(payment => payment.id).filter(id => id != null)
  ))
  const transactionUpdates = transactions.map(transaction => {
    const occurrenceChange = debt.billId == null ? null : changes.find(change => {
      const occurrenceId = `bill:${debt.billId}:${change.scheduledDate}`
      return transaction.linkedBillOccurrenceId === occurrenceId || transaction.linkedOccurrenceId === occurrenceId
    })
    const linked = transactionIds.has(transaction.id)
      || (transaction.linkedDebtId === debt.id && paymentIds.has(transaction.linkedDebtPaymentId))
      || occurrenceChange != null
    if (!linked) return transaction
    if (transaction.cleared === true) {
      throw new Error('A linked payment was cleared while postponing. Reopen the debt and try again.')
    }
    const date = occurrenceChange?.dueDate ?? changes.find(change =>
      (paymentSources.get(change.scheduledDate) ?? []).some(payment =>
        payment.transactionId === transaction.id || payment.id === transaction.linkedDebtPaymentId
      )
    )?.dueDate
    return date ? { ...transaction, date } : transaction
  })
  if (accountData && transactionUpdates.some((transaction, index) => transaction !== transactions[index])) {
    saveAccountData(accountData.accounts, transactionUpdates, storage)
  }
  const debts = debtData.debts.map(item => item.id === debtId ? updatedDebt : item)
  const synchronized = saveAndSynchronizeDebts(debts, {}, [debtId], storage, debtData.debts)
  return {
    debt: synchronized.debts.find(item => item.id === debtId) ?? updatedDebt,
    changes,
    conflicts: preview.conflicts
  }
}

function applyClearedDebtPrincipal(debt, payment) {
  if (payment.balanceAdjustmentApplied) return
  if (payment.balanceAdjustmentNeedsReview) {
    payment.balanceReviewRequired = true
    return
  }
  const calculationMethod = payment.calculationMethod ?? getDebtPaymentCalculationMethod(debt)
  if (payment.automaticPrincipal && calculationMethod !== DEBT_PAYMENT_CALCULATION_METHODS.PRINCIPAL_ONLY) {
    payment.balanceReviewRequired = true
    return
  }
  const principal = roundMoney(payment.principal)
  if (principal <= 0 || principal > debt.currentBalance) {
    if (principal > debt.currentBalance) payment.balanceReviewRequired = true
    return
  }
  const balanceBefore = debt.currentBalance
  debt.currentBalance = roundMoney(balanceBefore - principal)
  payment.balanceAdjustmentApplied = {
    amount: principal,
    balanceBefore,
    balanceAfter: debt.currentBalance
  }
}

function reverseClearedDebtPrincipal(debt, payment) {
  const applied = payment.balanceAdjustmentApplied
  if (applied && Number.isFinite(applied.balanceBefore) && Number.isFinite(applied.balanceAfter)
    && Number.isFinite(applied.amount) && roundMoney(debt.currentBalance) === roundMoney(applied.balanceAfter)) {
    debt.currentBalance = roundMoney(applied.balanceBefore)
    delete payment.balanceAdjustmentApplied
    return
  }
  if (applied || (payment.status !== 'scheduled' && payment.status !== 'pending' && payment.principal > 0)) {
    payment.balanceAdjustmentNeedsReview = true
    payment.balanceReviewRequired = true
  }
}

export function setDebtTransactionCleared(transactionId, cleared, storage = localStorage) {
  const accountData = loadSavedAccountData(storage)
  const transaction = accountData?.transactions.find(item => item.id === transactionId)
  if (!transaction) throw new Error('The linked account transaction no longer exists.')
  if (Boolean(transaction.cleared) === cleared) return transaction
  const debts = loadDebts(storage)
  const matches = debts.flatMap(debt => debt.paymentHistory
    .filter(payment => !payment.reversedAt && payment.transactionId === transactionId)
    .map(payment => ({ debt, payment })))
  if (matches.length > 1) throw new Error('This transaction has multiple debt payment records. Review them before changing its status.')
  const match = matches[0]
  if (!match && transaction.linkedDebtId != null) throw new Error('The linked debt payment record is missing. Review it before changing its status.')
  if (match) {
    const { debt, payment } = match
    if (transaction.linkedDebtId !== debt.id || transaction.linkedDebtPaymentId !== payment.id) {
      throw new Error('The debt payment links do not match. Review them before changing the status.')
    }
    if (!Number.isFinite(payment.principal) || payment.principal < 0) {
      throw new Error('The recorded principal is invalid. Review the payment before changing its status.')
    }
    const payoff = assertVerifiedDebtPayoff(debt, accountData.transactions)
    if (payoff?.payment.id === payment.id) {
      payment.status = cleared ? 'completed' : 'pending'
      transaction.cleared = cleared
      transaction.debtPaymentStatus = payment.status
      commitLinkedTransactionData({ accountData, debts }, storage)
      return transaction
    }
    if (payoff?.payment.payoffDetails?.pendingPaymentIds?.includes(payment.id)) {
      if (transaction.amount >= 0
        || !Number.isFinite(payment.total)
        || moneyCents(Math.abs(transaction.amount)) !== moneyCents(payment.total)
        || transaction.cleared !== (payment.status === 'completed')) {
        throw new Error('The Pending payment no longer matches its saved payoff snapshot.')
      }
      payment.status = cleared ? 'completed' : 'pending'
      transaction.cleared = cleared
      transaction.debtPaymentStatus = payment.status
      commitLinkedTransactionData({ accountData, debts }, storage)
      return transaction
    }
    if (cleared) {
      if (payment.status === 'pending' || payment.status === 'scheduled') applyClearedDebtPrincipal(debt, payment)
      else if (!payment.balanceAdjustmentApplied && payment.principal > 0) {
        payment.balanceAdjustmentNeedsReview = true
        payment.balanceReviewRequired = true
      }
      payment.status = 'completed'
    } else {
      reverseClearedDebtPrincipal(debt, payment)
      payment.status = 'pending'
    }
    updateBalanceReviewFlag(debt)
  }
  transaction.cleared = cleared
  if (match) transaction.debtPaymentStatus = match.payment.status
  commitLinkedTransactionData({ accountData, debts }, storage)
  return transaction
}

export function reviewLegacyScheduledDebtPayment(transactionId, storage = localStorage) {
  const accountData = loadSavedAccountData(storage)
  const transaction = accountData?.transactions.find(item => item.id === transactionId)
  const debts = loadDebts(storage)
  const matches = debts.flatMap(debt => debt.paymentHistory
    .filter(payment => !payment.reversedAt && payment.transactionId === transactionId)
    .map(payment => ({ debt, payment })))
  if (!transaction || transaction.cleared || matches.length !== 1) throw new Error('This payment cannot be safely changed to pending. Review its links and clearing status.')
  const { debt, payment } = matches[0]
  if (transaction.linkedDebtId !== debt.id || transaction.linkedDebtPaymentId !== payment.id
    || payment.status === 'scheduled' || payment.status === 'pending') {
    throw new Error('This payment has already changed or its debt links do not match.')
  }
  if (!Number.isFinite(payment.principal) || payment.principal < 0) throw new Error('The recorded principal is invalid. Review the payment before changing it.')
  debt.currentBalance = roundMoney(debt.currentBalance + payment.principal)
  payment.status = 'pending'
  transaction.debtPaymentStatus = 'pending'
  updateBalanceReviewFlag(debt)
  commitLinkedTransactionData({ accountData, debts }, storage)
}

function commitLinkedTransactionData({ accountData, debts, bills }, storage) {
  if (!isFinancialDraft(storage)) {
    return withFinancialTransaction(storage, draft => commitLinkedTransactionData({ accountData, debts, bills }, draft))
  }
  assertAccountData(accountData)
  if (bills) assertBillData({ version: BILL_STORAGE_VERSION, ...bills })
  const changes = [
    [ACCOUNT_STORAGE_KEY, JSON.stringify({
      version: ACCOUNT_STORAGE_VERSION,
      accounts: accountData.accounts,
      transactions: accountData.transactions
    })]
  ]
  if (debts) {
    const debtData = loadDebtData(storage)
    assertDebts(debts)
    changes.push([DEBT_STORAGE_KEY, JSON.stringify({
      version: DEBT_STORAGE_VERSION,
      debts,
      assignees: includeDebtAssignees(debtData.assignees, debts)
    })])
  }
  if (bills) {
    changes.push([BILL_STORAGE_KEY, JSON.stringify({
      version: BILL_STORAGE_VERSION,
      bills: bills.bills,
      incomes: bills.incomes
    })])
  }

  const previous = changes.map(([key]) => [key, storage.getItem(key)])
  const written = []
  try {
    changes.forEach(([key, value]) => {
      storage.setItem(key, value)
      written.push(key)
    })
  } catch (error) {
    let rollbackFailed = false
    previous.reverse().filter(([key]) => written.includes(key)).forEach(([key, value]) => {
      try {
        if (value === null) storage.removeItem(key)
        else storage.setItem(key, value)
      } catch {
        rollbackFailed = true
      }
    })
    if (rollbackFailed) {
      throw new Error('The linked payment update failed and could not be fully rolled back.', {
        cause: error
      })
    }
    throw error
  }

  if (typeof window !== 'undefined' && !isFinancialDraft(storage)) {
    window.dispatchEvent(new Event('money-honey-accounts-updated'))
    window.dispatchEvent(new Event('money-honey-debts-updated'))
    if (bills) window.dispatchEvent(new Event('money-honey-bills-updated'))
  }
  return debts
}

function copyJson(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value))
}

function getPayoffBreakdown(totalCents, balanceCents) {
  const principalCents = Math.min(totalCents, balanceCents)
  const differenceCents = totalCents - principalCents
  return {
    principal: amountFromCents(principalCents),
    interest: 0,
    fees: amountFromCents(Math.max(0, differenceCents)),
    payoffCredit: amountFromCents(Math.max(0, balanceCents - totalCents))
  }
}

function captureBillScheduleState(bill) {
  const fields = ['active', 'archived', 'scheduleDisposition', 'endedOn', 'payoffCancelledBy']
  return Object.fromEntries(fields.map(key => [
    key,
    { present: Object.hasOwn(bill, key), value: bill[key] }
  ]))
}

function restorePayoffBillState(bills, payment) {
  const details = payment.payoffDetails
  if (!details?.billCancelledByPayoff) return
  const billId = details?.billId
  if (billId == null) throw new Error('The saved payoff Bill link is unavailable.')
  const bill = bills.find(item => item.id === billId)
  if (!bill || bill.payoffCancelledBy !== payment.id) {
    throw new Error('The Bill schedule no longer carries this payoff cancellation link.')
  }
  const snapshot = details.billScheduleState ?? {}
  const restored = { ...bill }
  for (const [key, state] of Object.entries(snapshot)) {
    if (state.present) restored[key] = state.value
    else delete restored[key]
  }
  bills.splice(bills.indexOf(bill), 1, restored)
}

function updateReplacedPendingBillReferences(billData, replacements, linkedBill) {
  const removedEntries = []
  for (const { payment, transaction } of replacements) {
    if (transaction.linkedIncomeOccurrenceId != null
      || transaction.legacyLinkedIncomeOccurrenceId != null
      || transaction.linkedOccurrenceType === 'income') {
      throw new Error(`Future payment ${payment.id} is also linked to an Income occurrence. Review its links before paying off this debt.`)
    }

    const occurrenceIds = [
      transaction.linkedBillOccurrenceId,
      transaction.linkedOccurrenceType === 'bill' ? transaction.linkedOccurrenceId : null,
      payment.billOccurrenceId
    ].filter(value => value != null)
    if (new Set(occurrenceIds).size > 1) {
      throw new Error(`Future payment ${payment.id} has conflicting Bill occurrence links. Review its links before paying off this debt.`)
    }
    const occurrenceId = occurrenceIds[0]
    const occurrenceMatch = typeof occurrenceId === 'string'
      ? /^bill:(\d+):(\d{4}-\d{2}-\d{2})$/.exec(occurrenceId)
      : null
    if (occurrenceId != null && !occurrenceMatch) {
      throw new Error(`Future payment ${payment.id} has an invalid Bill occurrence link. Review its links before paying off this debt.`)
    }
    if (occurrenceMatch
      && (!linkedBill || Number(occurrenceMatch[1]) !== linkedBill.id)) {
      throw new Error(`Future payment ${payment.id} is linked to a different Bill schedule. Review its links before paying off this debt.`)
    }

    const billReferences = billData.bills.flatMap(bill =>
      (bill.paymentHistory ?? [])
        .map(entry => entry.transactionId === transaction.id ? { bill, entry } : null)
        .filter(Boolean)
    )
    const incomeReference = billData.incomes.some(income =>
      income.paymentHistory?.some(entry => entry.transactionId === transaction.id)
    )
    if (incomeReference) {
      throw new Error(`Future payment ${payment.id} is also referenced by an Income payment. Review its links before paying off this debt.`)
    }
    if (!billReferences.length) continue

    const expectedBillId = occurrenceMatch ? Number(occurrenceMatch[1]) : linkedBill?.id
    const expectedDate = occurrenceMatch?.[2] ?? payment.scheduledDueDate ?? transaction.date
    if (!linkedBill
      || expectedBillId !== linkedBill.id
      || billReferences.length !== 1
      || billReferences[0].bill.id !== expectedBillId
      || (billReferences[0].entry.dueDate != null
        && billReferences[0].entry.dueDate !== expectedDate)) {
      throw new Error(`Future payment ${payment.id} has an ambiguous Bill payment reference. Review its links before paying off this debt.`)
    }
    removedEntries.push({
      billId: billReferences[0].bill.id,
      entry: copyJson(billReferences[0].entry)
    })
  }

  if (!removedEntries.length) return removedEntries
  const removedTransactionIds = new Set(removedEntries.map(snapshot => snapshot.entry.transactionId))
  for (const bill of billData.bills) {
    if (!bill.paymentHistory?.some(entry => removedTransactionIds.has(entry.transactionId))) continue
    bill.paymentHistory = bill.paymentHistory.filter(entry => !removedTransactionIds.has(entry.transactionId))
  }
  return removedEntries
}

function restoreDebtPayoffState(debt, payment, transactions, bills) {
  const details = payment.payoffDetails
  if (!details
    || !Number.isSafeInteger(details.balanceBeforeCents)
    || !Number.isSafeInteger(details.remainingBalanceCents)
    || !Array.isArray(details.pendingPaymentIds)
    || !Array.isArray(details.appliedPendingPaymentIds)) {
    throw new Error('The saved payoff restoration data is unavailable.')
  }

  const replacedPayments = details.replacedPendingPaymentSnapshots ?? []
  if (!Array.isArray(replacedPayments)) {
    throw new Error('The saved future payment restoration data is unavailable.')
  }
  const replacedBillPaymentSnapshots = details.replacedBillPaymentSnapshots ?? []
  if (!Array.isArray(replacedBillPaymentSnapshots)) {
    throw new Error('The saved future Bill payment restoration data is unavailable.')
  }
  const restoredPaymentIds = new Set()
  const restoredTransactionIds = new Set()
  for (const snapshot of replacedPayments) {
    const originalPayment = snapshot?.payment
    const originalTransaction = snapshot?.transaction
    if (!originalPayment
      || !originalTransaction
      || originalPayment.status !== 'pending'
      || originalPayment.transactionId !== originalTransaction.id
      || originalTransaction.linkedDebtId !== debt.id
      || originalTransaction.linkedDebtPaymentId !== originalPayment.id
      || originalTransaction.cleared !== false
      || originalTransaction.amount >= 0
      || !Number.isFinite(originalPayment.total)
      || moneyCents(Math.abs(originalTransaction.amount)) !== moneyCents(originalPayment.total)
      || restoredPaymentIds.has(originalPayment.id)
      || restoredTransactionIds.has(originalTransaction.id)
      || debt.paymentHistory.some(item => item.id === originalPayment.id)
      || transactions.some(item => item.id === originalTransaction.id)) {
      throw new Error('A replaced future payment cannot be safely restored.')
    }
    restoredPaymentIds.add(originalPayment.id)
    restoredTransactionIds.add(originalTransaction.id)
  }
  const restoredBillReferenceIds = new Set()
  for (const snapshot of replacedBillPaymentSnapshots) {
    const key = `${snapshot?.billId}:${snapshot?.entry?.transactionId}`
    const bill = bills.find(item => item.id === snapshot?.billId)
    if (!Number.isSafeInteger(snapshot?.billId)
      || !snapshot.entry || typeof snapshot.entry !== 'object' || Array.isArray(snapshot.entry)
      || !restoredTransactionIds.has(snapshot.entry.transactionId)
      || !bill
      || restoredBillReferenceIds.has(key)
      || bill.paymentHistory?.some(entry => entry.transactionId === snapshot.entry.transactionId)) {
      throw new Error('A replaced future Bill payment reference cannot be safely restored.')
    }
    restoredBillReferenceIds.add(key)
  }

  const alreadyAppliedPaymentIds = new Set(details.appliedPendingPaymentIds ?? [])
  let restoredBalanceCents = details.balanceBeforeCents
  for (const paymentId of details.pendingPaymentIds ?? []) {
    const pending = debt.paymentHistory.find(item => item.id === paymentId && !item.reversedAt)
    if (!pending || !['pending', 'completed'].includes(pending.status)) {
      throw new Error('A Pending payment in the payoff snapshot is missing or has an invalid status.')
    }
    const transaction = transactions.find(item =>
      item.id === pending.transactionId
      && item.linkedDebtId === debt.id
      && item.linkedDebtPaymentId === pending.id
    )
    if (!transaction
      || transaction.amount >= 0
      || !Number.isFinite(pending.principal)
      || pending.principal < 0
      || moneyCents(Math.abs(transaction.amount)) !== moneyCents(pending.total)
      || transaction.cleared !== (pending.status === 'completed')) {
      throw new Error('A cleared Pending payment in the payoff snapshot cannot be verified for restoration.')
    }
    if (pending.status === 'completed' && !alreadyAppliedPaymentIds.has(paymentId)) {
      restoredBalanceCents -= moneyCents(pending.principal)
    }
  }
  for (const snapshot of replacedPayments) {
    debt.paymentHistory.push(copyJson(snapshot.payment))
    transactions.push(copyJson(snapshot.transaction))
  }
  if (restoredBalanceCents < 0) {
    throw new Error('Restoring this payoff would create a negative debt balance.')
  }
  debt.currentBalance = amountFromCents(restoredBalanceCents)
  if (details.paymentSchedulePresent) debt.paymentSchedule = copyJson(details.paymentSchedule)
  else delete debt.paymentSchedule
  restorePayoffBillState(bills, payment)
  for (const snapshot of replacedBillPaymentSnapshots) {
    const bill = bills.find(item => item.id === snapshot.billId)
    bill.paymentHistory = [...(bill.paymentHistory ?? []), copyJson(snapshot.entry)]
  }
}

function reverseVerifiedDebtPayoff(debt, payment, transaction, transactions, bills, reason) {
  const payoff = assertVerifiedDebtPayoff(debt, transactions)
  if (!payoff
    || payoff.payment.id !== payment.id
    || payoff.transaction.id !== transaction.id) {
    throw new Error('The payoff transaction does not match the saved payoff record.')
  }
  restoreDebtPayoffState(debt, payment, transactions, bills)
  const reversedAt = new Date().toISOString()
  const reversedPayment = {
    ...payment,
    reversedAt,
    corrections: [...(payment.corrections ?? []), {
      total: payment.total,
      principal: payment.principal,
      date: payment.date,
      changedAt: reversedAt,
      reason
    }]
  }
  debt.paymentHistory = debt.paymentHistory.map(item =>
    item.id === payment.id ? reversedPayment : item
  )
  updateBalanceReviewFlag(debt)
  return reversedPayment
}

export function recordDebtPayoff(debtId, details, storage = localStorage) {
  if (!isFinancialDraft(storage)) {
    return withFinancialTransaction(storage, draft => recordDebtPayoff(debtId, details, draft))
  }

  const debtData = loadDebtData(storage)
  const debts = debtData.debts
  const debt = debts.find(item => item.id === debtId)
  if (!debt) throw new Error('The selected debt is no longer available.')

  const accountData = loadSavedAccountData(storage)
  if (!accountData) throw new Error('No saved account is available for this payoff.')
  const hasSavedBills = storage.getItem(BILL_STORAGE_KEY) !== null
  const billData = hasSavedBills
    ? loadBillData([], storage)
    : { bills: [], incomes: [] }
  const estimate = getDebtPayoffEstimate(debt, accountData.transactions)

  if (hasActiveDebtPayoff(debt)) {
    throw new Error('A payoff has already been recorded for this debt.')
  }
  if (details.expectedSignature && details.expectedSignature !== estimate.signature) {
    throw new Error('The debt or its Pending payments changed while the payoff form was open. Reopen it before confirming.')
  }
  const futurePaymentDecisions = details.futurePaymentDecisions ?? {}
  if (!futurePaymentDecisions || typeof futurePaymentDecisions !== 'object'
    || Array.isArray(futurePaymentDecisions)
    || Object.keys(futurePaymentDecisions).length !== estimate.futurePendingPayments.length
    || estimate.futurePendingPayments.some(({ payment }) =>
      !['scheduled-not-sent', 'sent'].includes(futurePaymentDecisions[payment.id]))) {
    throw new Error('Confirm whether each future Pending payment was sent before paying off this debt.')
  }
  const replacedPendingPaymentIds = estimate.futurePendingPayments
    .filter(({ payment }) => futurePaymentDecisions[payment.id] === 'scheduled-not-sent')
    .map(({ payment }) => payment.id)
  const payoffEstimate = getDebtPayoffEstimate(debt, accountData.transactions, {
    replacedPendingPaymentIds
  })
  if (debt.currentBalance <= 0) throw new Error('This debt no longer has an outstanding balance.')

  const totalCents = moneyCents(Number(details.amount))
  if (!Number.isSafeInteger(totalCents) || totalCents <= 0) {
    throw new Error('Enter a payoff amount greater than zero.')
  }
  if (totalCents !== payoffEstimate.remainingBalanceCents && details.confirmedDifference !== true) {
    throw new Error('Confirm the lender payoff difference before recording it.')
  }
  const amount = amountFromCents(totalCents)
  if (!isScheduleDate(details.date)) throw new Error('Choose a valid payoff date.')
  if (!Number.isInteger(details.accountId)
    || !accountData.accounts.some(account => account.id === details.accountId && !account.archived)) {
    throw new Error('Choose an active account for this payoff.')
  }

  const billMatches = billData.bills.filter(bill =>
    bill.id === debt.billId || bill.debtId === debt.id
  )
  if (billMatches.length > 1) {
    throw new Error('Multiple Bills are linked to this debt. Resolve the duplicate before paying it off.')
  }
  const linkedBill = billMatches[0] ?? null
  if (linkedBill?.debtId != null && linkedBill.debtId !== debt.id) {
    throw new Error('The linked Bill belongs to a different debt.')
  }
  const transactionId = accountData.transactions.reduce((max, item) => Math.max(max, item.id), 0) + 1
  const sequence = accountData.transactions.reduce(
    (max, item) => Math.max(max, item.sequence ?? item.id),
    0
  ) + 1
  if (!Number.isSafeInteger(transactionId) || !Number.isSafeInteger(sequence)) {
    throw new Error('No safe transaction identifier is available for this payoff.')
  }
  let paymentSequence = debt.paymentHistory.reduce(
    (max, payment) => Math.max(max, payment.sequence ?? 0),
    0
  ) + 1
  let paymentId = `${debt.id}:${paymentSequence}`
  while (debt.paymentHistory.some(payment => payment.id === paymentId)) {
    paymentId = `${debt.id}:${++paymentSequence}`
  }

  const breakdown = getPayoffBreakdown(totalCents, payoffEstimate.remainingBalanceCents)
  const payoffId = `payoff:${debt.id}:${paymentId}`
  const replacedPendingPaymentSnapshots = estimate.futurePendingPayments
    .filter(({ payment: pending }) => replacedPendingPaymentIds.includes(pending.id))
    .map(({ payment: pending, transaction: originalTransaction }) => ({
      payment: copyJson(pending),
      transaction: copyJson(originalTransaction)
    }))
  const replacedBillPaymentSnapshots = updateReplacedPendingBillReferences(
    billData,
    replacedPendingPaymentSnapshots,
    linkedBill
  )
  const payment = {
    id: paymentId,
    sequence: paymentSequence,
    transactionId,
    date: details.date,
    total: amount,
    ...breakdown,
    payoffId,
    payoffDebtId: debt.id,
    payoffAccountId: details.accountId,
    payoff: true,
    payoffDetails: {
      balanceBeforeCents: payoffEstimate.balanceCents,
      remainingBalanceCents: payoffEstimate.remainingBalanceCents,
      pendingPaymentIds: payoffEstimate.pendingPaymentIds,
      appliedPendingPaymentIds: payoffEstimate.appliedPendingPaymentIds,
      scheduledPaymentIds: payoffEstimate.scheduledPaymentIds,
      replacedPendingPaymentSnapshots,
      replacedBillPaymentSnapshots,
      paymentSchedulePresent: Object.hasOwn(debt, 'paymentSchedule'),
      paymentSchedule: copyJson(debt.paymentSchedule),
      billId: linkedBill?.id ?? null,
      billScheduleState: linkedBill ? captureBillScheduleState(linkedBill) : null,
      billCancelledByPayoff: Boolean(linkedBill && !linkedBill.scheduleDisposition),
      differenceCents: totalCents - payoffEstimate.remainingBalanceCents
    },
    status: 'pending'
  }
  const transaction = {
    id: transactionId,
    sequence,
    accountId: details.accountId,
    name: `Debt payoff · ${debt.name}`,
    amount: -amount,
    date: details.date,
    cleared: false,
    category: 'Debt Payments',
    linkedDebtId: debt.id,
    linkedDebtPaymentId: paymentId,
    linkedDebtPayoffId: payoffId,
    transactionType: 'debt-payment',
    debtPaymentStatus: 'pending'
  }

  const replacedPaymentIds = new Set(replacedPendingPaymentIds)
  debt.paymentHistory = [
    ...debt.paymentHistory.filter(item => !replacedPaymentIds.has(item.id)),
    payment
  ]
  debt.currentBalance = 0
  accountData.transactions = accountData.transactions.filter(item =>
    !estimate.futurePendingPayments.some(({ payment: pending, transaction: original }) =>
      replacedPaymentIds.has(pending.id) && item.id === original.id
    )
  )
  accountData.transactions.push(transaction)
  let bills = null
  if (linkedBill && !linkedBill.scheduleDisposition) {
    const ended = endBillSchedule(linkedBill, 'ended', getTodayDate())
    bills = {
      bills: billData.bills.map(item => item.id === linkedBill.id
        ? { ...ended, payoffCancelledBy: payment.id }
        : item),
      incomes: billData.incomes
    }
  } else if (replacedBillPaymentSnapshots.length) {
    bills = {
      bills: billData.bills,
      incomes: billData.incomes
    }
  }
  commitLinkedTransactionData({ accountData, debts, bills }, storage)
  return { payment, transaction }
}

export function applyPrincipalOnlyToReviewPayments(debt) {
  let currentBalance = debt.currentBalance
  const paymentHistory = debt.paymentHistory.map(payment => {
    if (!debtPaymentNeedsBalanceReview(debt, payment)) return payment

    const principal = roundMoney(Math.min(payment.total, currentBalance))
    currentBalance = roundMoney(Math.max(0, currentBalance - principal))
    return {
      ...payment,
      principal,
      interest: 0,
      fees: 0,
      automaticPrincipal: true,
      balanceReviewRequired: false,
      calculationMethod: DEBT_PAYMENT_CALCULATION_METHODS.PRINCIPAL_ONLY,
      corrections: [...(payment.corrections ?? []), {
        total: payment.total,
        principal: payment.principal,
        date: payment.date,
        changedAt: new Date().toISOString(),
        reason: 'Principal-only calculation selected'
      }]
    }
  })
  const updatedDebt = { ...debt, currentBalance, paymentHistory }
  updateBalanceReviewFlag(updatedDebt)
  return updatedDebt
}

function getLinkedPaymentAllocation(debt, total, details) {
  const calculationMethod = getDebtPaymentCalculationMethod(debt)
  const explicitAllocation = details.principalAllocationExplicit === true
    || (details.automaticPrincipal !== true && details.principal != null)
  if (explicitAllocation) {
    return {
      allocation: normalizeAllocation(total, details),
      automaticPrincipal: false,
      balanceReviewRequired: false,
      calculationMethod
    }
  }

  if (calculationMethod === DEBT_PAYMENT_CALCULATION_METHODS.PRINCIPAL_ONLY) {
    return {
      allocation: {
        principal: roundMoney(Math.min(total, debt.currentBalance)),
        interest: 0,
        fees: 0
      },
      automaticPrincipal: true,
      balanceReviewRequired: false,
      calculationMethod
    }
  }

  return {
    allocation: { principal: 0, interest: 0, fees: 0 },
    automaticPrincipal: true,
    balanceReviewRequired: true,
    calculationMethod
  }
}

function getLinkedBillOccurrence(transaction, details) {
  const transactionOccurrenceId = transaction.linkedBillOccurrenceId
    ?? (transaction.linkedOccurrenceType === 'bill' ? transaction.linkedOccurrenceId : null)
  const billOccurrenceId = transactionOccurrenceId ?? details.billOccurrenceId ?? null
  const match = typeof billOccurrenceId === 'string'
    ? /^bill:\d+:(\d{4}-\d{2}-\d{2})$/.exec(billOccurrenceId)
    : null
  const scheduledDueDate = match && validISODate(match[1])
    ? match[1]
    : details.scheduledDueDate ?? null
  return { billOccurrenceId, scheduledDueDate }
}

function assertDebtOccurrence(debt, occurrenceId, storage) {
  if (!occurrenceId) return
  const match = /^bill:(\d+):(\d{4}-\d{2}-\d{2})$/.exec(occurrenceId)
  if (!match || !validISODate(match[2])) throw new Error('The debt payment occurrence reference is invalid.')
  const billId = Number(match[1])
  const bill = loadBillData([], storage).bills.find(item => item.id === billId)
  if ((bill?.debtId != null && bill.debtId !== debt.id)
    || (debt.billId != null && debt.billId !== billId)) {
    throw new Error('This payment belongs to a bill linked to a different debt. Review the links before recording it.')
  }
}

function assertUnreservedInstallment(debt, transactionId, { billOccurrenceId, scheduledDueDate, installmentNumber }) {
  const conflict = debt.paymentHistory.find(payment =>
    !payment.reversedAt && !payment.extraPayment && payment.transactionId !== transactionId
    && ((billOccurrenceId && payment.billOccurrenceId === billOccurrenceId)
      || (scheduledDueDate && payment.scheduledDueDate === scheduledDueDate)
      || (installmentNumber != null && payment.installmentNumber === installmentNumber)))
  if (conflict) {
    throw new Error('This installment already has a payment. Review the existing payment or record an extra payment.')
  }
}

function getUnpaidDebtSlot(debt, storage) {
  if (!debt.paymentSchedule) return null
  const { bills } = loadBillData([], storage)
  const savedBill = bills.find(item => item.debtId === debt.id)
  if (!savedBill) return getNextScheduledDebtPayment(debt)
  const transactions = loadSavedAccountData(storage)?.transactions ?? []
  const bill = updateDebtSchedule(savedBill, debt, false, transactions)
  const status = getDebtScheduleStatus(debt, bills, transactions)
  if (!status.nextDueDate) return null
  const reservedOccurrences = new Set(debt.paymentHistory
    .filter(payment => !payment.reversedAt && payment.status !== 'scheduled')
    .map(payment => payment.billOccurrenceId)
    .filter(Boolean))
  const knownDates = [
    ...debt.paymentHistory.map(payment => payment.scheduledDueDate),
    ...transactions
      .filter(transaction => transaction.linkedDebtId === debt.id)
      .map(transaction => transaction.linkedBillOccurrenceId?.slice(`bill:${savedBill.id}:`.length))
  ].filter(validISODate)
  const latestKnownDate = knownDates.reduce(
    (latest, date) => date > latest ? date : latest,
    status.nextDueDate
  )
  const candidates = getBillOccurrencesInRange(
    [bill],
    status.nextDueDate,
    addDays(latestKnownDate, 400),
    transactions
  )
  for (const transaction of transactions) {
    if (transaction.linkedDebtId === debt.id && transaction.linkedBillOccurrenceId) {
      reservedOccurrences.add(transaction.linkedBillOccurrenceId)
    }
  }
  return candidates.find(item => !item.paid && !item.skipped && !reservedOccurrences.has(item.occurrenceId)) ?? null
}

function alignDebtBillOccurrence(occurrenceId, transaction, storage) {
  if (!occurrenceId) return
  const [, id, date] = /^bill:(\d+):(\d{4}-\d{2}-\d{2})$/.exec(occurrenceId) ?? []
  if (!id) throw new Error('The debt payment occurrence reference is invalid.')
  const data = loadBillData([], storage)
  saveBillData({ bills: data.bills.map(bill => bill.id === Number(id) ? updateScheduleOccurrence(bill, date, {
    name: transaction.name, amount: Math.abs(transaction.amount), accountId: transaction.accountId
  }) : bill) }, storage)
  if (typeof window !== 'undefined' && !isFinancialDraft(storage)) window.dispatchEvent(new Event('money-honey-bills-updated'))
}

export function recordDebtPaymentFromTransaction(
  debtId,
  transactionId,
  details,
  storage = localStorage
) {
  if (!isFinancialDraft(storage)) {
    return withFinancialTransaction(storage, draft => recordDebtPaymentFromTransaction(debtId, transactionId, details, draft))
  }
  const debts = loadDebts(storage)
  const debt = debts.find(item => item.id === debtId)
  if (!debt) throw new Error('The linked debt is no longer available.')
  const accountData = loadSavedAccountData(storage)
  const transaction = accountData?.transactions.find(item => item.id === transactionId)
  if (!transaction || transaction.amount >= 0) {
    throw new Error('A debt payment must link to an existing expense transaction.')
  }
  if ((transaction.linkedDebtId != null && transaction.linkedDebtId !== debt.id)
    || debts.some(item => item.id !== debt.id && item.paymentHistory.some(payment => !payment.reversedAt && payment.transactionId === transactionId))) {
    throw new Error('This transaction is already linked to another debt. Review the links before recording it.')
  }

  let { billOccurrenceId, scheduledDueDate } = getLinkedBillOccurrence(transaction, details)
  let inferredOccurrence = false
  if (!details.extraPayment && !scheduledDueDate && debt.paymentSchedule) {
    const slot = getUnpaidDebtSlot(debt, storage)
    if (slot) {
      if (Math.round(slot.amount * 100) !== Math.round(Math.abs(transaction.amount) * 100)) {
        throw new Error('This transaction amount does not match the scheduled installment. Review the schedule before linking it.')
      }
      scheduledDueDate = slot.scheduledDate
      if (debt.billId != null) {
        billOccurrenceId = `bill:${debt.billId}:${slot.scheduledDate}`
        transaction.linkedBillOccurrenceId = billOccurrenceId
        inferredOccurrence = true
      }
    }
  }
  assertDebtOccurrence(debt, billOccurrenceId, storage)
  const existing = debt.paymentHistory.find(payment =>
    !payment.reversedAt && payment.transactionId === transactionId)
  if (existing) return existing
  if (!details.extraPayment) {
    assertUnreservedInstallment(debt, transactionId, { billOccurrenceId, scheduledDueDate })
  }

  const total = roundMoney(Math.abs(transaction.amount))
  const {
    allocation,
    automaticPrincipal,
    balanceReviewRequired,
    calculationMethod
  } = getLinkedPaymentAllocation(debt, total, details)
  if (allocation.principal > debt.currentBalance) {
    throw new Error('Principal cannot exceed the current debt balance.')
  }
  const payment = {
    id: getNextPaymentId(debt),
    sequence: debt.paymentHistory.length + 1,
    transactionId,
    date: transaction.date,
    total,
    ...allocation,
    automaticPrincipal,
    balanceReviewRequired,
    calculationMethod,
    status: transaction.cleared === true ? 'completed' : 'pending',
    scheduledDueDate,
    billOccurrenceId,
    ...(details.extraPayment ? { extraPayment: true } : {}),
    ...(!details.extraPayment && debt.paymentSchedule?.totalInstallments != null ? {
      installmentNumber: getDebtScheduledPayments(debt).find(item => item.scheduledDate === scheduledDueDate)?.installmentNumber
        ?? loadBillData([], storage).bills.find(item => item.id === debt.billId)?.occurrenceOverrides
          ?.find(item => item.scheduledDate === scheduledDueDate)?.installmentNumber ?? null
    } : {})
  }
  transaction.linkedDebtId = debt.id
  transaction.linkedDebtPaymentId = payment.id
  transaction.transactionType = 'debt-payment'
  transaction.debtPaymentStatus = payment.status
  debt.paymentHistory = [...debt.paymentHistory, payment]
  if (transaction.cleared === true) applyClearedDebtPrincipal(debt, payment)
  updateBalanceReviewFlag(debt)
  commitLinkedTransactionData({ accountData, debts }, storage)
  if (inferredOccurrence) alignDebtBillOccurrence(billOccurrenceId, transaction, storage)
  return payment
}

export function setDebtPaymentLinkForTransaction(
  transactionId,
  debtId,
  {
    extraPayment = false,
    installmentNumber = null,
    confirmedPayoffDifference = false,
    originalTransactions = null
  } = {},
  storage = localStorage
) {
  const accountData = loadSavedAccountData(storage)
  const transaction = accountData?.transactions.find(item => item.id === transactionId)
  if (!transaction) throw new Error('The account transaction is no longer available.')
  if (debtId != null && (!Number.isInteger(debtId) || transaction.amount >= 0)) {
    throw new Error('Choose a debt only for an expense transaction.')
  }
  const debtData = loadDebtData(storage)
  const debts = debtData.debts
  const activePayments = debts.flatMap(debt => debt.paymentHistory
    .filter(payment => !payment.reversedAt && (
      payment.transactionId === transactionId
      || (debt.id === transaction.linkedDebtId && payment.id === transaction.linkedDebtPaymentId)
    ))
    .map(payment => ({ debt, payment })))
  if (activePayments.length > 1) {
    throw new Error('This transaction has multiple active debt payment records and cannot be edited safely.')
  }
  const existingDebt = debts.find(debt => debt.id === transaction.linkedDebtId)
    ?? debts.find(debt => debt.paymentHistory.some(payment =>
      payment.id === transaction.linkedDebtPaymentId
      || (payment.transactionId === transactionId && !payment.reversedAt)
    ))
  const existingPayment = existingDebt?.paymentHistory.find(payment =>
    payment.id === transaction.linkedDebtPaymentId && !payment.reversedAt
  ) ?? existingDebt?.paymentHistory.find(payment =>
    payment.transactionId === transactionId && !payment.reversedAt
  )
  const persistedTransactions = originalTransactions ?? accountData.transactions
  const activePayoff = existingDebt
    ? assertVerifiedDebtPayoff(existingDebt, persistedTransactions)
    : null
  if (activePayoff?.payment.payoffDetails?.pendingPaymentIds?.includes(existingPayment?.id)) {
    if (debtId !== existingDebt.id
      || (installmentNumber != null || extraPayment)
      || !Number.isFinite(existingPayment.total)
      || moneyCents(Math.abs(transaction.amount)) !== moneyCents(existingPayment.total)) {
      throw new Error('A Pending payment included in an active payoff cannot be reassigned or have its amount changed.')
    }
  }
  if ((existingPayment?.payoffId != null || existingPayment?.payoff === true)
    && existingDebt.id !== debtId) {
    throw new Error('A payoff transaction cannot be unlinked from its debt. Delete or reverse the payoff instead.')
  }

  if (existingDebt && existingPayment && existingDebt.id === debtId) {
    if (transaction.linkedDebtId !== existingDebt.id || transaction.linkedDebtPaymentId !== existingPayment.id
      || existingPayment.transactionId !== transactionId) {
      throw new Error('The debt payment links do not match. Review them before editing the payment.')
    }
    if ((existingPayment.payoffId != null || existingPayment.payoff === true)
      && (installmentNumber != null || extraPayment)) {
      throw new Error('A payoff transaction cannot be assigned to an installment.')
    }
    if (installmentNumber != null || extraPayment) {
      const currentOccurrence = getLinkedBillOccurrence(transaction, {})
      const row = installmentNumber != null
        ? getAvailableDebtInstallments(existingDebt, transactionId).find(item => item.installmentNumber === installmentNumber)
        : null
      if (installmentNumber != null && !row) throw new Error('That installment is no longer available. Review the payment selection.')
      if (currentOccurrence.billOccurrenceId && (extraPayment || currentOccurrence.scheduledDueDate !== row?.scheduledDate)) {
        throw new Error('This transaction is linked to a bill occurrence. Change the bill link before choosing another installment.')
      }
      if (!extraPayment) assertUnreservedInstallment(existingDebt, transactionId, {
        billOccurrenceId: currentOccurrence.billOccurrenceId, scheduledDueDate: row?.scheduledDate, installmentNumber
      })
      existingPayment.extraPayment = extraPayment
      existingPayment.installmentNumber = row?.installmentNumber ?? null
      existingPayment.scheduledDueDate = row?.scheduledDate ?? null
      existingPayment.billOccurrenceId = row && existingDebt.billId != null ? `bill:${existingDebt.billId}:${row.scheduledDate}` : null
      if (existingPayment.billOccurrenceId) {
        transaction.linkedBillOccurrenceId = existingPayment.billOccurrenceId
        transaction.linkedOccurrenceType = 'bill'
        transaction.linkedOccurrenceId = existingPayment.billOccurrenceId
      }
    }
    return reconcileDebtPaymentForTransaction(transactionId, storage, {
      accountData, debts, confirmedPayoffDifference, originalTransactions: persistedTransactions
    })
  }

  if (existingDebt && existingPayment && !existingPayment.reversedAt) {
    reverseClearedDebtPrincipal(existingDebt, existingPayment)
    if (transaction.cleared) {
      existingDebt.paymentHistory = existingDebt.paymentHistory.map(payment =>
        payment.id === existingPayment.id
          ? {
            ...payment,
            reversedAt: new Date().toISOString(),
            corrections: [...(payment.corrections ?? []), {
              total: payment.total,
              principal: payment.principal,
              date: payment.date,
              changedAt: new Date().toISOString(),
              reason: 'Cleared transaction debt link changed'
            }]
          }
          : payment
      )
    } else {
      existingDebt.paymentHistory = existingDebt.paymentHistory.filter(payment =>
        payment.id !== existingPayment.id
      )
    }
    updateBalanceReviewFlag(existingDebt)
  }

  delete transaction.linkedDebtId
  delete transaction.linkedDebtPaymentId
  delete transaction.transactionType
  delete transaction.debtPaymentStatus

  if (debtId == null) {
    commitLinkedTransactionData({ accountData, debts }, storage)
    return null
  }

  const debt = debts.find(item =>
    item.id === debtId && !item.archived && item.currentBalance !== 0
  )
  if (!debt) throw new Error('Choose an active debt.')
  const {
    allocation,
    automaticPrincipal,
    balanceReviewRequired,
    calculationMethod
  } = getLinkedPaymentAllocation(debt, roundMoney(Math.abs(transaction.amount)), {
    automaticPrincipal: true
  })
  if (allocation.principal > debt.currentBalance) {
    throw new Error('Principal cannot exceed the current debt balance.')
  }
  let { billOccurrenceId, scheduledDueDate } = extraPayment
    ? { billOccurrenceId: null, scheduledDueDate: null }
    : getLinkedBillOccurrence(transaction, {})
  if (installmentNumber != null) {
    const row = getAvailableDebtInstallments(debt, transactionId).find(item => item.installmentNumber === installmentNumber)
    if (!row) throw new Error('That installment is no longer available. Review the payment selection.')
    scheduledDueDate = row.scheduledDate
    billOccurrenceId = debt.billId != null ? `bill:${debt.billId}:${row.scheduledDate}` : null
    if (billOccurrenceId) {
      transaction.linkedBillOccurrenceId = billOccurrenceId
      transaction.linkedOccurrenceType = 'bill'
      transaction.linkedOccurrenceId = billOccurrenceId
    }
  }
  assertDebtOccurrence(debt, billOccurrenceId, storage)
  if (!extraPayment) assertUnreservedInstallment(debt, transactionId, {
    billOccurrenceId, scheduledDueDate, installmentNumber
  })
  const payment = {
    id: getNextPaymentId(debt),
    sequence: debt.paymentHistory.length + 1,
    transactionId,
    date: transaction.date,
    total: roundMoney(Math.abs(transaction.amount)),
    ...allocation,
    automaticPrincipal,
    balanceReviewRequired,
    calculationMethod,
    status: transaction.cleared === true ? 'completed' : 'pending',
    ...(extraPayment ? { extraPayment: true } : {}),
    ...(installmentNumber != null ? { installmentNumber } : {}),
    scheduledDueDate,
    billOccurrenceId
  }
  transaction.linkedDebtId = debt.id
  transaction.linkedDebtPaymentId = payment.id
  transaction.transactionType = 'debt-payment'
  transaction.debtPaymentStatus = payment.status
  debt.paymentHistory = [...debt.paymentHistory, payment]
  if (transaction.cleared === true) applyClearedDebtPrincipal(debt, payment)
  updateBalanceReviewFlag(debt)
  commitLinkedTransactionData({ accountData, debts }, storage)
  return payment
}

export function deleteTransactionWithDebtAccounting(
  transactionId,
  { returnBill = false } = {},
  storage = localStorage
) {
  const accountData = loadSavedAccountData(storage)
  const transaction = accountData?.transactions.find(item => item.id === transactionId)
  if (!transaction) throw new Error('The account transaction is no longer available.')
  const debts = loadDebts(storage)
  const linkedPayments = debts.flatMap(debt => debt.paymentHistory
    .filter(payment => !payment.reversedAt && (
      payment.transactionId === transactionId
      || (debt.id === transaction.linkedDebtId && payment.id === transaction.linkedDebtPaymentId)
    ))
    .map(payment => ({ debt, payment })))
  if (linkedPayments.length > 1) {
    throw new Error('This transaction has multiple debt payment records. Review them before deleting it.')
  }
  if (linkedPayments.some(({ debt, payment }) =>
    (transaction.linkedDebtId != null && transaction.linkedDebtId !== debt.id)
    || (transaction.linkedDebtPaymentId != null && transaction.linkedDebtPaymentId !== payment.id)
    || !Number.isFinite(payment.principal) || payment.principal < 0)) {
    throw new Error('The debt payment links or principal are invalid. Review them before deleting the transaction.')
  }
  const hasSavedBills = storage.getItem(BILL_STORAGE_KEY) !== null
  const billData = !hasSavedBills
    ? { bills: [], incomes: [] }
    : loadBillData([], storage)
  const hasBillLink = transaction.linkedBillOccurrenceId != null
    || transaction.linkedOccurrenceType === 'bill'
    || billData.bills.some(bill =>
      bill.paymentHistory?.some(entry => entry.transactionId === transactionId)
    )
  const hasIncomeLink = transaction.linkedIncomeOccurrenceId != null
    || transaction.linkedOccurrenceType === 'income'
    || billData.incomes.some(income =>
      income.paymentHistory?.some(entry => entry.transactionId === transactionId)
    )
  const hasDebtLink = transaction.linkedDebtId != null
    || transaction.linkedDebtPaymentId != null
    || debts.some(debt => debt.paymentHistory.some(payment => payment.transactionId === transactionId))
  let bills = null

  for (const { debt, payment } of linkedPayments) {
    const payoff = assertVerifiedDebtPayoff(debt, accountData.transactions)
    if (payoff?.payment.id !== payment.id
      && payoff?.payment.payoffDetails?.pendingPaymentIds?.includes(payment.id)) {
      throw new Error('A Pending payment included in an active payoff cannot be deleted. Reverse the payoff first.')
    }
    if (payoff?.payment.id === payment.id) {
      reverseVerifiedDebtPayoff(
        debt, payment, transaction, accountData.transactions, billData.bills,
        transaction.cleared ? 'Cleared payoff transaction deleted' : 'Pending payoff transaction deleted'
      )
      if (hasSavedBills) bills = { bills: billData.bills, incomes: billData.incomes }
    } else {
      reverseClearedDebtPrincipal(debt, payment)
      debt.paymentHistory = transaction.cleared
        ? debt.paymentHistory.map(item => item.id === payment.id
          ? {
            ...item,
            reversedAt: new Date().toISOString(),
            corrections: [...(item.corrections ?? []), {
              total: payment.total,
              principal: payment.principal,
              date: payment.date,
              changedAt: new Date().toISOString(),
              reason: 'Cleared transaction deleted'
            }]
          }
          : item)
        : debt.paymentHistory.filter(item => item.id !== payment.id)
      updateBalanceReviewFlag(debt)
    }
  }

  const preserveClearedDebtBill = Boolean(transaction.cleared && hasDebtLink && hasBillLink)
  if ((hasBillLink || hasIncomeLink || returnBill) && !preserveClearedDebtBill) {
    bills = {
      bills: billData.bills.map(bill => bill.paymentHistory?.some(entry => entry.transactionId === transactionId)
        ? { ...bill, paymentHistory: bill.paymentHistory.filter(entry => entry.transactionId !== transactionId) }
        : bill),
      incomes: billData.incomes.map(income => income.paymentHistory?.some(entry => entry.transactionId === transactionId)
        ? { ...income, paymentHistory: income.paymentHistory.filter(entry => entry.transactionId !== transactionId) }
        : income)
    }
  }
  accountData.transactions = accountData.transactions.filter(item => item.id !== transactionId)
  commitLinkedTransactionData({ accountData, debts: linkedPayments.length ? debts : null, bills }, storage)
  return { transaction, returnedBill: Boolean(returnBill && hasBillLink) }
}

export function createDebtPayment(debtId, paymentId, details, storage = localStorage) {
  if (!isFinancialDraft(storage)) {
    return withFinancialTransaction(storage, draft => createDebtPayment(debtId, paymentId, details, draft))
  }
  const debts = loadDebts(storage)
  const debt = debts.find(item => item.id === debtId)
  if (!debt) throw new Error('The selected debt is no longer available.')
  if (!paymentId) throw new Error('A unique payment reference is required.')
  const existing = debt.paymentHistory.find(payment => payment.id === paymentId)
  if (existing) return existing

  const total = roundMoney(Number(details.total))
  const allocation = normalizeAllocation(total, details)
  if (!details.date) throw new Error('Choose a payment date.')
  const accountId = details.accountId ?? debt.accountId
  if (!Number.isInteger(accountId)) throw new Error('Choose an account for this payment.')
  if (allocation.principal > debt.currentBalance) {
    throw new Error('Principal cannot exceed the current debt balance.')
  }
  const accountData = loadSavedAccountData(storage)
  if (!accountData) throw new Error('No saved account is available for this payment.')
  if (!accountData.accounts.some(account => account.id === accountId && !account.archived)) {
    throw new Error('The selected payment account is unavailable or archived.')
  }

  const existingTransaction = accountData.transactions.find(transaction =>
    transaction.linkedDebtId === debt.id
    && transaction.linkedDebtPaymentId === paymentId
  )
  if (existingTransaction && (
    existingTransaction.accountId !== accountId
    || existingTransaction.amount !== -total
    || existingTransaction.date !== details.date
  )) {
    throw new Error('The saved debt payment reference does not match this amount and account.')
  }
  const id = existingTransaction?.id
    ?? accountData.transactions.reduce((max, transaction) => Math.max(max, transaction.id), 0) + 1
  const sequence = existingTransaction?.sequence
    ?? accountData.transactions.reduce(
      (max, transaction) => Math.max(max, transaction.sequence ?? transaction.id),
      0
    ) + 1
  const nextScheduled = getUnpaidDebtSlot(debt, storage)
  if (nextScheduled && Math.round(nextScheduled.amount * 100) !== Math.round(total * 100)) {
    throw new Error('This amount does not match the scheduled installment. Adjust the scheduled amount before recording its payment.')
  }
  const billOccurrenceId = nextScheduled && debt.billId != null ? `bill:${debt.billId}:${nextScheduled.scheduledDate}` : null
  assertDebtOccurrence(debt, billOccurrenceId, storage)
  const payment = {
    id: paymentId,
    sequence: debt.paymentHistory.length + 1,
    transactionId: id,
    date: details.date,
    total,
    ...allocation,
    status: existingTransaction?.cleared === true ? 'completed' : 'pending',
    billOccurrenceId,
    ...(nextScheduled ? {
      scheduledDueDate: nextScheduled.scheduledDate,
      ...(nextScheduled.installmentNumber != null ? { installmentNumber: nextScheduled.installmentNumber } : {})
    } : {})
  }
  if (!existingTransaction) {
    accountData.transactions.push({
      id,
      sequence,
      accountId,
      name: billOccurrenceId ? debt.name : `Debt payment · ${debt.name}`,
      amount: -total,
      date: details.date,
      cleared: false,
      category: 'Debt Payments',
      linkedDebtId: debt.id,
      linkedDebtPaymentId: paymentId,
      transactionType: 'debt-payment',
      debtPaymentStatus: payment.status,
      ...(billOccurrenceId ? { linkedBillOccurrenceId: billOccurrenceId, linkedOccurrenceType: 'bill', linkedOccurrenceId: billOccurrenceId } : {})
    })
  } else {
    existingTransaction.debtPaymentStatus = payment.status
  }
  debt.paymentHistory = [...debt.paymentHistory, payment]
  if (existingTransaction?.cleared) applyClearedDebtPrincipal(debt, payment)
  updateBalanceReviewFlag(debt)
  saveAccountData(accountData.accounts, accountData.transactions, storage)
  saveDebts(debts, storage)
  if (billOccurrenceId) alignDebtBillOccurrence(billOccurrenceId, accountData.transactions.find(item => item.id === id), storage)
  return payment
}

export function reverseDebtPayment(paymentId, storage = localStorage) {
  if (!isFinancialDraft(storage)) {
    return withFinancialTransaction(storage, draft => reverseDebtPayment(paymentId, draft))
  }
  const debts = loadDebts(storage)
  const matches = debts.flatMap(debt => debt.paymentHistory
    .filter(payment => payment.id === paymentId && !payment.reversedAt)
    .map(payment => ({ debt, payment })))
  if (matches.length !== 1) throw new Error('The debt payment is missing or has an ambiguous reference. Review it before reversing.')
  const { debt, payment } = matches[0]
  const accountData = loadSavedAccountData(storage)
  if (!accountData) throw new Error('No saved account is available for this payment.')
  const transaction = accountData.transactions.find(item =>
    item.id === payment.transactionId
    && item.linkedDebtPaymentId === paymentId
    && item.linkedDebtId === debt.id
  )
  if (!transaction) throw new Error('The linked debt payment transaction is unavailable.')
  if (!Number.isFinite(payment.principal) || payment.principal < 0) {
    throw new Error('The recorded principal is invalid. Review it before reversing.')
  }

  const payoff = assertVerifiedDebtPayoff(debt, accountData.transactions)
  if (payoff?.payment.id === payment.id) {
    const hasSavedBills = storage.getItem(BILL_STORAGE_KEY) !== null
    const billData = !hasSavedBills
      ? { bills: [], incomes: [] }
      : loadBillData([], storage)
    reverseVerifiedDebtPayoff(
      debt, payment, transaction, accountData.transactions, billData.bills,
      'Debt payoff reversed'
    )
    accountData.transactions = accountData.transactions.filter(item => item.id !== transaction.id)
    commitLinkedTransactionData({
      accountData, debts, bills: hasSavedBills ? billData : null
    }, storage)
    return { debt, payment, transaction }
  }
  if (payoff?.payment.payoffDetails?.pendingPaymentIds?.includes(payment.id)) {
    throw new Error('A Pending payment included in an active payoff cannot be reversed. Reverse the payoff first.')
  }

  accountData.transactions = accountData.transactions.filter(item => item.id !== transaction.id)
  debt.paymentHistory = debt.paymentHistory.map(item => item.id === paymentId
    ? { ...item, reversedAt: new Date().toISOString() }
    : item)
  reverseClearedDebtPrincipal(debt, payment)
  updateBalanceReviewFlag(debt)
  saveAccountData(accountData.accounts, accountData.transactions, storage)
  saveDebts(debts, storage)
  return { debt, payment, transaction }
}

export function removeDebtPaymentForTransaction(transactionId, storage = localStorage) {
  const debts = loadDebts(storage)
  const matches = debts.flatMap(debt => debt.paymentHistory
    .filter(payment => payment.transactionId === transactionId && !payment.reversedAt))
  const transactions = loadSavedAccountData(storage)?.transactions ?? []
  if (matches.length > 1) throw new Error('This transaction has multiple debt payment records. Review them before undoing it.')
  if (matches.some(payment => !Number.isFinite(payment.principal) || payment.principal < 0)) {
    throw new Error('The recorded principal is invalid. Review it before undoing the payment.')
  }
  for (const debt of debts) {
    const payment = matches.find(item => debt.paymentHistory.some(saved => saved.id === item.id && !saved.reversedAt))
    if (!payment) continue
    const payoff = assertVerifiedDebtPayoff(debt, transactions)
    if (payoff?.payment.payoffDetails?.pendingPaymentIds?.includes(payment.id)) {
      throw new Error('A Pending payment included in an active payoff cannot be removed. Reverse the payoff first.')
    }
  }
  let changed = false
  const nextDebts = debts.map(debt => {
    const payment = debt.paymentHistory.find(item =>
      item.transactionId === transactionId && !item.reversedAt
    )
    if (!payment) return debt
    changed = true
    const updatedDebt = { ...debt, paymentHistory: debt.paymentHistory.map(item => item.id === payment.id
      ? { ...item, reversedAt: new Date().toISOString() }
      : item) }
    const updatedPayment = updatedDebt.paymentHistory.find(item => item.id === payment.id)
    reverseClearedDebtPrincipal(updatedDebt, updatedPayment)
    updateBalanceReviewFlag(updatedDebt)
    return updatedDebt
  })
  if (changed) saveDebts(nextDebts, storage)
}

export function reconcileDebtPaymentForTransaction(transactionId, storage = localStorage, pending = null) {
  const debts = pending?.debts ?? loadDebts(storage)
  const accountData = pending?.accountData ?? loadSavedAccountData(storage)
  if (!accountData) return null
  const transaction = accountData.transactions.find(item => item.id === transactionId)
  const payoffPayment = debts.flatMap(debt => debt.paymentHistory
    .filter(payment => payment.transactionId === transactionId
      && !payment.reversedAt
      && (payment.payoffId != null || payment.payoff === true))
    .map(payment => ({ debt, payment })))[0]
  if (!transaction) {
    if (payoffPayment) throw new Error('The saved payoff transaction is missing.')
    return null
  }
  if (!transaction.linkedDebtPaymentId) {
    if (payoffPayment || transaction.linkedDebtPayoffId != null) {
      throw new Error('The payoff transaction is missing its debt payment link.')
    }
    return null
  }
  const debt = debts.find(item => item.id === transaction.linkedDebtId)
  const payment = debt?.paymentHistory.find(item =>
    item.id === transaction.linkedDebtPaymentId && !item.reversedAt
  )
  if (!debt || !payment) {
    if (payoffPayment || transaction.linkedDebtPayoffId != null) {
      throw new Error('The payoff transaction links do not match its saved payment.')
    }
    return null
  }

  const payoffMarkers = getDebtPayoffMarkers(debt)
  const isPayoffPayment = payment.payoffId != null
    || payment.payoff === true
    || transaction.linkedDebtPayoffId != null
  if (isPayoffPayment) {
    const originalTransactions = pending?.originalTransactions
      ?? loadSavedAccountData(storage)?.transactions
      ?? []
    const originalTransaction = originalTransactions.find(item => item.id === transactionId)
    const verifiedOriginal = getVerifiedDebtPayoff(debt, originalTransactions)
    const uniquePayoffLinks = transactions => {
      const byId = transactions.filter(item => item.id === payment.transactionId)
      const byPayment = transactions.filter(item => item.linkedDebtPaymentId === payment.id)
      const byDebtPayment = transactions.filter(item =>
        item.linkedDebtId === debt.id && item.linkedDebtPaymentId === payment.id
      )
      const byPayoff = transactions.filter(item => item.linkedDebtPayoffId === payment.payoffId)
      return byId.length === 1 && byPayment.length === 1 && byDebtPayment.length === 1
        && byPayoff.length === 1 && byId[0] === byPayment[0]
        && byPayment[0] === byDebtPayment[0] && byDebtPayment[0] === byPayoff[0]
    }
    if (payoffMarkers.length !== 1
      || payoffMarkers[0].id !== payment.id
      || typeof payment.payoffId !== 'string'
      || !payment.payoffId
      || payment.payoffDebtId !== debt.id
      || !verifiedOriginal
      || verifiedOriginal.payment.id !== payment.id
      || verifiedOriginal.transaction.id !== transactionId
      || !originalTransaction
      || originalTransaction !== verifiedOriginal.transaction
      || !uniquePayoffLinks(originalTransactions)
      || !uniquePayoffLinks(accountData.transactions)
      || transaction.id !== payment.transactionId
      || transaction.linkedDebtId !== debt.id
      || transaction.linkedDebtPaymentId !== payment.id
      || transaction.linkedDebtPayoffId !== payment.payoffId
      || transaction.accountId !== payment.payoffAccountId
      || transaction.transactionType !== 'debt-payment'
      || transaction.debtPaymentStatus !== payment.status
      || transaction.cleared !== (payment.status === 'completed')
      || originalTransaction.id !== transaction.id
      || originalTransaction.linkedDebtId !== transaction.linkedDebtId
      || originalTransaction.linkedDebtPaymentId !== transaction.linkedDebtPaymentId
      || originalTransaction.linkedDebtPayoffId !== transaction.linkedDebtPayoffId
      || originalTransaction.accountId !== transaction.accountId
      || originalTransaction.transactionType !== transaction.transactionType
      || originalTransaction.debtPaymentStatus !== transaction.debtPaymentStatus
      || originalTransaction.cleared !== transaction.cleared
      || moneyCents(debt.currentBalance) !== 0
      || !Number.isSafeInteger(payment.payoffDetails?.remainingBalanceCents)
      || !Number.isFinite(payment.total)
      || moneyCents(payment.principal)
        + moneyCents(payment.interest ?? 0)
        + moneyCents(payment.fees ?? 0) !== moneyCents(payment.total)) {
      throw new Error('The saved payoff links or breakdown do not match this transaction.')
    }
    if (!Number.isFinite(transaction.amount) || transaction.amount >= 0) {
      throw new Error('A payoff must remain an expense transaction.')
    }
    const totalCents = moneyCents(Math.abs(transaction.amount))
    if (!Number.isSafeInteger(totalCents) || totalCents <= 0) {
      throw new Error('The payoff amount must remain greater than zero.')
    }
    if (totalCents !== payment.payoffDetails.remainingBalanceCents
      && !pending?.confirmedPayoffDifference) {
      throw new Error('Confirm the lender payoff difference before editing the payoff amount.')
    }
    const corrections = [...(payment.corrections ?? [])]
    if (payment.total !== amountFromCents(totalCents) || payment.date !== transaction.date) {
      corrections.push({
        total: payment.total,
        principal: payment.principal,
        interest: payment.interest ?? 0,
        fees: payment.fees ?? 0,
        payoffCredit: payment.payoffCredit ?? 0,
        date: payment.date,
        changedAt: new Date().toISOString()
      })
    }
    const breakdown = getPayoffBreakdown(
      totalCents,
      payment.payoffDetails.remainingBalanceCents
    )
    payment.total = amountFromCents(totalCents)
    payment.date = transaction.date
    Object.assign(payment, breakdown)
    payment.payoffDetails.differenceCents =
      totalCents - payment.payoffDetails.remainingBalanceCents
    payment.corrections = corrections
    transaction.debtPaymentStatus = payment.status
    commitLinkedTransactionData({ accountData, debts }, storage)
    return { debt, payment, changed: true }
  }

  const activePayoff = assertVerifiedDebtPayoff(debt, accountData.transactions)
  if (activePayoff?.payment.payoffDetails?.pendingPaymentIds?.includes(payment.id)) {
    if (transaction.id !== payment.transactionId
      || transaction.linkedDebtId !== debt.id
      || transaction.linkedDebtPaymentId !== payment.id
      || transaction.amount >= 0
      || !Number.isFinite(payment.total)
      || moneyCents(Math.abs(transaction.amount)) !== moneyCents(payment.total)) {
      throw new Error('A Pending payment included in an active payoff cannot have its amount or links changed.')
    }
    payment.date = transaction.date
    payment.status = transaction.cleared ? 'completed' : 'pending'
    transaction.debtPaymentStatus = payment.status
    commitLinkedTransactionData({ accountData, debts }, storage)
    return { debt, payment, changed: true }
  }

  if (transaction.amount >= 0) {
    reverseClearedDebtPrincipal(debt, payment)
    debt.paymentHistory = debt.paymentHistory.map(item => item.id === payment.id
      ? {
        ...item,
        reversedAt: new Date().toISOString(),
        correction: { amount: transaction.amount, date: transaction.date }
      }
      : item)
    updateBalanceReviewFlag(debt)
    delete transaction.linkedDebtId
    delete transaction.linkedDebtPaymentId
    delete transaction.transactionType
    delete transaction.debtPaymentStatus
    commitLinkedTransactionData({ accountData, debts }, storage)
    return { debt, payment, reversed: true }
  }

  const total = roundMoney(Math.abs(transaction.amount))
  const previousStatus = payment.status
  const hadBalanceAdjustment = Boolean(payment.balanceAdjustmentApplied)
  if (hadBalanceAdjustment) reverseClearedDebtPrincipal(debt, payment)
  const availableBeforePayment = debt.currentBalance
  const calculationMethod = payment.calculationMethod ?? getDebtPaymentCalculationMethod(debt)
  const principal = payment.automaticPrincipal
    ? calculationMethod === DEBT_PAYMENT_CALCULATION_METHODS.PRINCIPAL_ONLY
      ? Math.min(total, availableBeforePayment)
      : 0
    : Math.min(payment.principal, total)
  let balanceReviewRequired = payment.automaticPrincipal
    && calculationMethod === DEBT_PAYMENT_CALCULATION_METHODS.MANUAL_PRINCIPAL
  const legacyUntrackedAdjustment = !hadBalanceAdjustment
    && previousStatus !== 'pending'
    && previousStatus !== 'scheduled'
    && payment.principal > 0
  if (legacyUntrackedAdjustment) {
    payment.balanceAdjustmentNeedsReview = true
    balanceReviewRequired = true
  }
  if (transaction.cleared && previousStatus === 'completed' && !hadBalanceAdjustment) {
    balanceReviewRequired = true
  }
  const status = transaction.cleared ? 'completed' : 'pending'
  if (
    payment.total === total
    && payment.date === transaction.date
    && payment.principal === principal
    && payment.balanceReviewRequired === balanceReviewRequired
    && payment.status === status
  ) {
    transaction.debtPaymentStatus = status
    if (pending) commitLinkedTransactionData({ accountData, debts }, storage)
    return { debt, payment, changed: false }
  }

  if (!transaction.cleared && previousStatus === 'completed' && !hadBalanceAdjustment && payment.principal > 0) {
    balanceReviewRequired = true
  }
  const corrections = [...(payment.corrections ?? []), {
    total: payment.total,
    principal: payment.principal,
    date: payment.date,
    changedAt: new Date().toISOString()
  }]
  const updatedPayment = {
      ...payment,
      total,
      principal,
      balanceReviewRequired,
      calculationMethod,
      date: transaction.date,
      corrections,
      status
    }
  debt.paymentHistory = debt.paymentHistory.map(item => item.id === payment.id ? updatedPayment : item)
  if (transaction.cleared) {
    if (previousStatus === 'pending' || previousStatus === 'scheduled' || hadBalanceAdjustment && !payment.balanceAdjustmentApplied) {
    applyClearedDebtPrincipal(debt, updatedPayment)
    } else if (previousStatus === 'completed' && !hadBalanceAdjustment) {
    updatedPayment.balanceReviewRequired = true
    }
  }
  transaction.debtPaymentStatus = status
  updateBalanceReviewFlag(debt)
  commitLinkedTransactionData({ accountData, debts }, storage)
  return { debt, payment, changed: true }
}

export function getDebtTypes() {
  return [...DEBT_TYPES]
}
