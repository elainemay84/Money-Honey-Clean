import { useEffect, useRef, useState } from 'react'
import ResponsiveText from './ResponsiveText'
import StatementAutofill from './StatementAutofill'
import FinancialInput from './FinancialInput'
import DebtScheduleFields from './DebtScheduleFields'
import PaymentPlanFields from './PaymentPlanFields'
import PayoffPlanner from './PayoffPlanner'
import { getCategories, loadCategoryConfig } from './categoryData.js'
import { defaultSchedule, generatePaymentPlan, getDebtInstallmentProgress, getDebtScheduledPayments, getPaidInstallmentNumbers, inferPaymentFrequency, PAYMENT_FREQUENCY_OPTIONS, previewDebtPaymentPostponement, scheduleFromForm, sortPaymentPlanInstallments, validatePaymentSchedule } from './debtSchedule.js'
import { parseFinancialAmount } from './financialAmounts.js'
import { resolveScannedMonthlyDates, resolveScannedPaymentYear } from './statementData.js'
import { loadSavedAccountData } from './accountStorage.js'
import { BILL_STORAGE_KEY, getTodayDate, loadBillData } from './billData.js'
import { withFinancialTransaction } from './financialTransaction.js'
import {
  applyPrincipalOnlyToReviewPayments,
  addDebtAssignee,
  calculateOverallDebtSummary,
  DEBT_PAYMENT_CALCULATION_METHODS,
  createDebtId,
  debtPaymentNeedsBalanceReview,
  deleteDebt,
  deleteDebtAssignee,
  getDebtPaymentCalculationMethod,
  getDebtPayoffEstimate,
  getVerifiedDebtPayoff,
  getDebtCompletionStatus,
  isDebtPaidOff,
  getAvailableCredit,
  getDebtAssignee,
  getMatchingDebtBill,
  getDebtScheduleStatus,
  getDebtProgress,
  getDebtRemainingPercent,
  getDebtTypes,
  getDebtPaymentScheduleConflicts,
  getDebtPostponementLockedDates,
  getDebtPostponementBlockReason,
  getRemainingDebtInstallments,
  getPostponableDebtPayments,
  loadDebtData,
  loadDebts,
  renameDebtAssignee,
  saveDebts,
  saveAndSynchronizeDebts,
  postponeDebtPayment,
  recordDebtPayoff,
  validateDebt
} from './debtData.js'

const money = amount => amount.toLocaleString('en-US', { style: 'currency', currency: 'USD' })
const DEBT_SORT_KEY = 'money-honey-debt-sort'
const DEBT_SORT_OPTIONS = [
  ['due', 'Next Due Date'],
  ['balance-asc', 'Balance: Low to High'],
  ['balance-desc', 'Balance: High to Low'],
  ['name-asc', 'Name: A to Z'],
  ['name-desc', 'Name: Z to A'],
  ['progress', 'Closest to Paid Off'],
  ['apr', 'Highest APR First']
]

function displayDate(date) {
  if (!date) return '—'
  const parsed = new Date(`${date}T00:00:00Z`)
  return Number.isFinite(parsed.getTime())
    ? parsed.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
    : date
}

function paymentIdentityKeys(payment) {
  return [
    Number.isInteger(payment.installmentNumber) ? `installment:${payment.installmentNumber}` : null,
    typeof payment.billOccurrenceId === 'string' ? `occurrence:${payment.billOccurrenceId}` : null
  ].filter(Boolean)
}

function scheduledIdentityKeys(debt, row) {
  return [
    Number.isInteger(row.installmentNumber) ? `installment:${row.installmentNumber}` : null,
    debt.billId != null && row.scheduledDate
      ? `occurrence:bill:${debt.billId}:${row.scheduledDate}`
      : null
  ].filter(Boolean)
}

function getDebtPaymentHistoryRows(debt, transactions, today = getTodayDate()) {
  if (!debt) return []
  const activePayoff = getVerifiedDebtPayoff(debt, transactions)
  const cancelledPaymentIds = new Set(activePayoff?.payment.payoffDetails?.scheduledPaymentIds ?? [])
  const payments = (debt.paymentHistory ?? []).filter(payment =>
    !payment.reversedAt && !cancelledPaymentIds.has(payment.id)
  )
  const schedule = debt.paymentSchedule
  const scheduledRows = schedule?.kind === 'payment-plan'
    ? schedule.installments.flatMap((row, index) => {
      if (row.paid) return []
      const scheduledDate = row.scheduledDate || row.dueDate
      const adjustment = schedule.dateAdjustments?.find(change =>
        (change.installmentNumber != null && change.installmentNumber === row.installmentNumber)
        || change.scheduledDate === scheduledDate
        || (change.installmentNumber == null && change.scheduleIndex === index)
      )
      return [{ ...row, scheduledDate, dueDate: adjustment?.dueDate ?? row.dueDate }]
    })
    : schedule?.totalInstallments != null
      ? getDebtScheduledPayments(debt, 600)
      : []
  const upcomingRows = activePayoff
    ? []
    : scheduledRows.filter(row => row.dueDate >= today)
  const rows = []
  const usedPaymentIds = new Set()
  const usedTransactionIds = new Set()
  const representedInstallments = new Set()
  const idKey = value => `${typeof value}:${String(value)}`
  const addPayment = (row, payment, transaction, identities) => {
    rows.push(row)
    if (payment?.id != null) usedPaymentIds.add(idKey(payment.id))
    if (transaction?.id != null) usedTransactionIds.add(idKey(transaction.id))
    identities.forEach(identity => representedInstallments.add(identity))
  }

  for (const payment of payments) {
    if (payment.id == null) continue
    const transaction = transactions.find(item =>
      item.id === payment.transactionId
      && item.linkedDebtId === debt.id
      && item.linkedDebtPaymentId === payment.id
      && item.amount < 0)
    if (!transaction || usedPaymentIds.has(idKey(payment.id))
      || transaction.id == null || usedTransactionIds.has(idKey(transaction.id))) continue
    const amount = Number.isFinite(payment.total) ? payment.total : Math.abs(transaction.amount)
    if (!Number.isFinite(amount)) continue
    const relatedPayments = payments.filter(item => item.transactionId === transaction.id)
    addPayment({
      key: `payment:${idKey(payment.id)}`,
      date: payment.date || transaction.date || payment.scheduledDueDate,
      amount,
      status: transaction.cleared === true ? 'Completed' : 'Pending',
      extraPayment: payment.extraPayment,
      installmentNumber: payment.installmentNumber,
      sequence: payment.sequence
    }, payment, transaction, relatedPayments.flatMap(paymentIdentityKeys))
    relatedPayments.forEach(item => {
      if (item.id != null) usedPaymentIds.add(idKey(item.id))
    })
  }

  for (const transaction of transactions) {
    if (transaction.linkedDebtId !== debt.id || transaction.amount >= 0
      || transaction.id == null || usedTransactionIds.has(idKey(transaction.id))) continue
    const payment = payments.find(item => item.id === transaction.linkedDebtPaymentId)
    if (payment?.id != null && usedPaymentIds.has(idKey(payment.id))) continue
    const amount = Math.abs(transaction.amount)
    if (!Number.isFinite(amount)) continue
    const occurrenceId = transaction.linkedBillOccurrenceId ?? transaction.linkedOccurrenceId
    const identities = [
      ...paymentIdentityKeys(payment ?? {}),
      ...(debt.billId != null && typeof occurrenceId === 'string'
        && occurrenceId.startsWith(`bill:${debt.billId}:`)
        ? [`occurrence:${occurrenceId}`]
        : [])
    ]
    addPayment({
      key: `transaction:${idKey(transaction.id)}`,
      date: transaction.date,
      amount,
      status: transaction.cleared === true ? 'Completed' : 'Pending',
      extraPayment: payment?.extraPayment,
      installmentNumber: payment?.installmentNumber,
      sequence: payment?.sequence ?? transaction.sequence
    }, payment, transaction, identities)
  }

  for (const payment of payments) {
    if (payment.status !== 'scheduled' || payment.id == null
      || usedPaymentIds.has(idKey(payment.id))
      || (payment.transactionId != null && usedTransactionIds.has(idKey(payment.transactionId)))) continue
    const identities = paymentIdentityKeys(payment)
    const installment = upcomingRows.find(row =>
      scheduledIdentityKeys(debt, row).some(identity => identities.includes(identity)))
    const date = installment?.dueDate || payment.scheduledDueDate || payment.date
    const amount = Number.isFinite(payment.total) ? payment.total : installment?.amount
    if (!date || date < today || !Number.isFinite(amount)) continue
    addPayment({
      key: `payment:${idKey(payment.id)}`,
      date,
      amount,
      status: 'Scheduled',
      extraPayment: payment.extraPayment,
      installmentNumber: payment.installmentNumber,
      sequence: payment.sequence
    }, payment, null, [...identities, ...(installment ? scheduledIdentityKeys(debt, installment) : [])])
  }

  for (const installment of upcomingRows) {
    const identities = scheduledIdentityKeys(debt, installment)
    if (identities.some(identity => representedInstallments.has(identity))) continue
    const payment = payments.find(item =>
      paymentIdentityKeys(item).some(identity => identities.includes(identity)))
    if (payment?.id != null && usedPaymentIds.has(idKey(payment.id))) continue
    const amount = Number.isFinite(payment?.total) ? payment.total : installment.amount
    if (!Number.isFinite(amount)) continue
    addPayment({
      key: payment?.id != null
        ? `payment:${idKey(payment.id)}`
        : `schedule:${debt.id}:${identities[0]}`,
      date: installment.dueDate,
      amount,
      status: 'Scheduled',
      extraPayment: payment?.extraPayment,
      installmentNumber: installment.installmentNumber,
      sequence: payment?.sequence
    }, payment, null, identities)
  }

  return rows.sort((a, b) => {
    const aValidDate = /^\d{4}-\d{2}-\d{2}$/.test(a.date ?? '')
    const bValidDate = /^\d{4}-\d{2}-\d{2}$/.test(b.date ?? '')
    if (aValidDate !== bValidDate) return aValidDate ? -1 : 1
    if (aValidDate && a.date !== b.date) return a.date.localeCompare(b.date)
    const aInstallment = Number.isInteger(a.installmentNumber) ? a.installmentNumber : Number.MAX_SAFE_INTEGER
    const bInstallment = Number.isInteger(b.installmentNumber) ? b.installmentNumber : Number.MAX_SAFE_INTEGER
    if (aInstallment !== bInstallment) return aInstallment - bInstallment
    const aSequence = Number.isFinite(a.sequence) ? a.sequence : Number.MAX_SAFE_INTEGER
    const bSequence = Number.isFinite(b.sequence) ? b.sequence : Number.MAX_SAFE_INTEGER
    return aSequence - bSequence || a.key.localeCompare(b.key)
  })
}

const inputStyle = {
  boxSizing: 'border-box',
  width: '100%',
  minWidth: 0,
  minHeight: 42,
  padding: '8px 10px',
  border: '1px solid #E9D6B7',
  borderRadius: 10,
  background: '#FFFFFF'
}
const formLabel = {
  display: 'grid',
  gap: 4,
  color: '#79502A',
  fontSize: 12,
  lineHeight: 1.35
}
const dialog = {
  boxSizing: 'border-box',
  width: '100%',
  maxWidth: 460,
  maxHeight: '90dvh',
  overflow: 'auto',
  padding: 20,
  borderRadius: '20px 20px 16px 16px',
  background: '#FFF8ED'
}
const detailsDialog = {
  boxSizing: 'border-box',
  display: 'flex',
  flexDirection: 'column',
  width: '100%',
  maxWidth: 420,
  maxHeight: '88dvh',
  overflowY: 'auto',
  padding: 16,
  borderRadius: '18px 18px 16px 16px',
  background: '#FFF8ED'
}
const overlay = {
  position: 'fixed',
  inset: 0,
  zIndex: 30,
  display: 'flex',
  alignItems: 'flex-end',
  justifyContent: 'center',
  padding: '16px 16px max(16px, env(safe-area-inset-bottom))',
  background: '#33231266'
}
const detailGrid = { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '9px 14px' }
function blankDebt() {
  return {
    name: '',
    purchaseCategory: '',
    type: 'Credit Card',
    startingBalance: '',
    creditLimit: '',
    accountLast4: '',
    assignedTo: '',
    currentBalance: '',
    interestRate: '',
    minimumPayment: '',
    nextPaymentDue: '',
    paymentCalculationMethod: DEBT_PAYMENT_CALCULATION_METHODS.PRINCIPAL_ONLY,
    paymentSchedule: defaultSchedule(),
    paymentHistory: []
  }
}

function installmentSignature(schedule) {
  if (schedule?.kind !== 'payment-plan' || !schedule.installments.length) return null
  return JSON.stringify(sortPaymentPlanInstallments(schedule.installments).map(row =>
    [row.dueDate, Math.round(row.amount * 100)]))
}

export default function Debt({ statementExtractor, initialSelectedDebtId = null, onReviewConsumed, indexedSession = null } = {}) {
  const readStorage = indexedSession?.storage ?? localStorage
  const [initialDebtData] = useState(() => loadDebtData(readStorage))
  const [debts, setDebts] = useState(initialDebtData.debts)
  const [assignees, setAssignees] = useState(initialDebtData.assignees)
  const [accountData, setAccountData] = useState(() => loadSavedAccountData(readStorage))
  const [bills, setBills] = useState(() => readStorage.getItem(BILL_STORAGE_KEY) === null ? [] : loadBillData([], readStorage).bills)
  const [showArchived, setShowArchived] = useState(false)
  const [showPaidOff, setShowPaidOff] = useState(false)
  const [sortMenuOpen, setSortMenuOpen] = useState(false)
  const [debtSort, setDebtSort] = useState(() => {
    try {
      const saved = readStorage.getItem(DEBT_SORT_KEY)
      return DEBT_SORT_OPTIONS.some(([value]) => value === saved) ? saved : 'due'
    } catch { return 'due' }
  })
  useEffect(() => {
    try { readStorage.setItem(DEBT_SORT_KEY, debtSort) } catch { /* Sorting still works without storage. */ }
  }, [readStorage, debtSort])

  const [showPayoffPlanner, setShowPayoffPlanner] = useState(false)
  const [selectedDebtId, setSelectedDebtId] = useState(initialSelectedDebtId)
  const reviewRequest = useRef({ id: initialSelectedDebtId, onConsumed: onReviewConsumed })
  const [isFormOpen, setIsFormOpen] = useState(false)
  const [addMode, setAddMode] = useState(null)
  const [isNewPaymentPlan, setIsNewPaymentPlan] = useState(false)
  const [planTerms, setPlanTerms] = useState({ count: '4', firstDate: '', frequency: 'biweekly' })
  const [preservePlanRows, setPreservePlanRows] = useState(false)
  const [planBalanceOverridden, setPlanBalanceOverridden] = useState(false)
  const addMenuRef = useRef(null)
  const displayedNextDueRef = useRef('')
  const editedDebtSnapshot = useRef(null)
  const saving = useRef(false)
  const statementDialogRef = useRef(null)
  const [statementReview, setStatementReview] = useState(null)
  const [planReviewConfirmed, setPlanReviewConfirmed] = useState(false)
  const [editingDebtId, setEditingDebtId] = useState(null)
  const [formValues, setFormValues] = useState(blankDebt)
  const [payoffForm, setPayoffForm] = useState(null)
  const [payoffError, setPayoffError] = useState('')
  const [payoffSubmitting, setPayoffSubmitting] = useState(false)
  const [postponeScheduledDate, setPostponeScheduledDate] = useState('')
  const [postponeDate, setPostponeDate] = useState('')
  const [postponeFollowing, setPostponeFollowing] = useState(true)
  const [postponeMessage, setPostponeMessage] = useState('')
  const [paymentMethodWasSelected, setPaymentMethodWasSelected] = useState(false)
  const [formError, setFormError] = useState('')
  const [categoryConfig, setCategoryConfig] = useState(() => loadCategoryConfig(readStorage))
  const expenseCategories = getCategories(categoryConfig.customCategories, 'expense', categoryConfig.builtInNames, categoryConfig.disabledBuiltIns)
  const [isAssigneeManagerOpen, setIsAssigneeManagerOpen] = useState(false)
  const [editingAssignee, setEditingAssignee] = useState(null)
  const [assigneeName, setAssigneeName] = useState('')
  const [assigneeError, setAssigneeError] = useState('')
  const visibleDebts = debts.filter(debt => showArchived || !debt.archived)
  const linkedTransactions = accountData?.transactions ?? []
  const completionStatusByDebt = new Map(visibleDebts.map(debt => [
    debt.id,
    getDebtCompletionStatus(debt, linkedTransactions, bills)
  ]))
  const activeDebts = visibleDebts.filter(debt => !isDebtPaidOff(debt, linkedTransactions, bills))
  const paidOffDebts = visibleDebts.filter(debt => isDebtPaidOff(debt, linkedTransactions, bills))
  const debtSummary = calculateOverallDebtSummary(visibleDebts)
  const editingDebt = debts.find(debt => debt.id === editingDebtId) ?? null
  const editingDebtBill = editingDebt
    ? bills.find(bill => bill.id === editingDebt.billId || bill.debtId === editingDebt.id)
    : null
  const selectedDebt = debts.find(debt => debt.id === selectedDebtId) ?? null
  const selectedIsPaidOff = selectedDebt
    ? isDebtPaidOff(selectedDebt, linkedTransactions, bills)
    : false
  const selectedStoredBalanceProgress = selectedDebt ? getDebtProgress(selectedDebt) : 0
  const selectedPaymentHistoryRows = selectedDebt
    ? getDebtPaymentHistoryRows(selectedDebt, linkedTransactions)
    : []
  const scheduleStatusFor = debt => getDebtScheduleStatus(
    debt,
    bills,
    accountData?.transactions ?? []
  )
  const scheduleStatusByDebt = new Map(visibleDebts.map(debt => [
    debt.id,
    scheduleStatusFor(debt)
  ]))
  const selectedScheduleStatus = selectedDebt ? scheduleStatusFor(selectedDebt) : null
  // Sort only display copies. Reuse already-computed schedule status; never update debt records.
  const sortDebtCards = rows => {
    const name = debt => String(debt.name ?? '')
    const balance = debt => Number(debt.currentBalance) || 0
    const apr = debt => Number(debt.interestRate)
    const due = debt => scheduleStatusByDebt.get(debt.id)?.nextDueDate || '9999-12-31'
    return [...rows].sort((a, b) => {
      const names = name(a).localeCompare(name(b))
      let compared = 0
      switch (debtSort) {
        case 'balance-asc': compared = balance(a) - balance(b); break
        case 'balance-desc': compared = balance(b) - balance(a); break
        case 'name-asc': compared = names; break
        case 'name-desc': compared = -names; break
        case 'progress': compared = getDebtRemainingPercent(a) - getDebtRemainingPercent(b); break
        case 'apr': compared = (Number.isFinite(apr(b)) ? apr(b) : -1) - (Number.isFinite(apr(a)) ? apr(a) : -1); break
        default: compared = due(a).localeCompare(due(b)); break
      }
      return compared || names || String(a.id).localeCompare(String(b.id))
    })
  }

  let formSchedule = formValues.paymentSchedule
  if (isNewPaymentPlan && !preservePlanRows) {
    try {
      formSchedule = generatePaymentPlan(formValues.currentBalance, planTerms.count, planTerms.firstDate, planTerms.frequency)
    } catch { /* Keep incomplete scanned rows visible until generation inputs are supplied. */ }
  }
  const isPlanForm = isNewPaymentPlan || formSchedule?.kind === 'payment-plan'
  const remainingInstallments = !isPlanForm
    ? getRemainingDebtInstallments(formValues, accountData?.transactions ?? [])
    : null
  const scannedYearRows = isPlanForm && preservePlanRows && planTerms.frequency === 'monthly'
    && formSchedule?.installments?.length > 1
    && formSchedule.installments.every(row => !row.dueDate && row.scannedDate)
    ? formSchedule.installments : null
  let formScheduleStatus
  let calculatedPlanBalance = null
  let schedulePreviewError = ''
  try {
    if (formSchedule) {
      const paymentSchedule = scheduleFromForm(formSchedule, formValues.nextPaymentDue)
      validatePaymentSchedule(paymentSchedule)
      if (paymentSchedule.kind === 'payment-plan'
        && (!statementReview?.values.totalInstallments
          || Number(statementReview.values.totalInstallments) === paymentSchedule.installments.length)) {
        const recorded = getPaidInstallmentNumbers({ ...formValues, paymentSchedule })
        calculatedPlanBalance = paymentSchedule.installments
          .filter(row => !row.paid && !recorded.has(row.installmentNumber))
          .reduce((sum, row) => sum + Math.round(row.amount * 100), 0) / 100
      }
      formScheduleStatus = scheduleStatusFor({ ...formValues, paymentSchedule })
    }
  } catch (error) {
    schedulePreviewError = error.message
  }
  const formBalance = isPlanForm && !planBalanceOverridden && calculatedPlanBalance != null
    ? String(calculatedPlanBalance) : formValues.currentBalance
  const selectedDueLabel = selectedScheduleStatus?.isDueToday
    ? 'Due Today'
    : displayDate(selectedScheduleStatus?.nextDueDate)
  let creditPreview = ''
  if (formValues.creditLimit !== '' && formValues.currentBalance !== '') {
    try {
      creditPreview = `Available credit: ${money(parseFinancialAmount(formValues.creditLimit, 'Credit limit') - parseFinancialAmount(formValues.currentBalance, 'Current balance'))}.`
    } catch (error) { creditPreview = error.message }
  }
  const postponableRows = editingDebt
    ? getPostponableDebtPayments(editingDebt, accountData?.transactions ?? [])
    : []
  const postponementBlockReason = editingDebt
    ? getDebtPostponementBlockReason(editingDebt, accountData?.transactions ?? [])
    : ''
  const postponedRowsTotal = postponableRows.reduce((sum, row) => sum + Math.round(row.amount * 100), 0)
  const postponementBalanceWarning = postponableRows.length
    && postponedRowsTotal !== Math.round(editingDebt.currentBalance * 100)
    ? `Review: outstanding balance ${money(editingDebt.currentBalance)} differs from the ${postponableRows.length} identified unpaid installment${postponableRows.length === 1 ? '' : 's'} totaling ${money(postponedRowsTotal / 100)}. Postponement will not change either amount.`
    : ''
  const postponeSelectedRow = postponableRows.find(row => row.scheduledDate === postponeScheduledDate)
  let postponePreview = null
  let postponePreviewError = ''
  if (editingDebt && postponeSelectedRow && postponeDate) {
    try {
      postponePreview = previewDebtPaymentPostponement(
        editingDebt,
        postponeScheduledDate,
        postponeDate,
        postponeFollowing,
        getDebtPostponementLockedDates(editingDebt, accountData?.transactions ?? [])
      )
    } catch (error) {
      postponePreviewError = error.message
    }
  }
  const postponeScheduleChanged = Boolean(editingDebt)
    && JSON.stringify(formValues.paymentSchedule) !== JSON.stringify(editingDebt.paymentSchedule)
  const postponeConflictMessages = (postponePreview?.conflicts ?? []).map(date => {
    const conflictingRows = postponePreview.rows.filter(row => row.dueDate === date)
    const labels = conflictingRows.map((row, index) =>
      `${row.installmentNumber != null ? `Payment ${row.installmentNumber}` : `Payment ${index + 1}`} (${money(row.amount)})`
    )
    return `${labels.join(' and ')} overlap on ${displayDate(date)}.`
  })
  if (editingDebt && postponePreview?.changes.length) {
    const linkedRecordConflicts = getDebtPaymentScheduleConflicts(
      editingDebt,
      postponePreview.changes,
      bills,
      accountData?.transactions ?? []
    )
    postponeConflictMessages.push(...linkedRecordConflicts.map(conflict => {
      if (conflict.kind === 'duplicate-bill') {
        return `Duplicate Bills schedules linked to this debt: ${conflict.names.map(name => `"${name}"`).join(', ')}.`
      }
      if (conflict.kind === 'duplicate-payment') {
        return `${conflict.count} saved payment records refer to ${conflict.installment}.`
      }
      const names = conflict.names.length ? ` (${conflict.names.map(name => `"${name}"`).join(', ')})` : ''
      return `${conflict.installment} has ${conflict.count} linked transactions${names}.`
    }))
  }

  async function runFinancialOperation(operation) {
    if (saving.current) throw new Error('A financial update is already in progress.')
    saving.current = true
    try {
      return indexedSession
        ? await indexedSession.transaction(operation)
        : withFinancialTransaction(localStorage, operation)
    } finally {
      saving.current = false
    }
  }

  function openPayoffForm(debt) {
    try {
      const estimate = getDebtPayoffEstimate(debt, linkedTransactions)
      const futurePaymentIds = estimate.futurePendingPayments.map(({ payment }) => payment.id)
      const payoffEstimate = getDebtPayoffEstimate(debt, linkedTransactions, {
        replacedPendingPaymentIds: futurePaymentIds
      })
      const activeAccounts = (accountData?.accounts ?? []).filter(account => !account.archived)
      const preferredAccount = activeAccounts.find(account => account.id === debt.accountId)
        ?? activeAccounts[0]
      setPayoffForm({
        debtId: debt.id,
        amount: (payoffEstimate.remainingBalanceCents / 100).toFixed(2),
        date: getTodayDate(),
        accountId: preferredAccount ? String(preferredAccount.id) : '',
        expectedSignature: estimate.signature,
        remainingBalanceCents: payoffEstimate.remainingBalanceCents,
        futurePendingPayments: estimate.futurePendingPayments.map(({ payment, transaction }) => ({
          id: payment.id,
          name: transaction.name,
          amount: payment.total,
          date: transaction.date
        })),
        futurePaymentDecisions: Object.fromEntries(futurePaymentIds.map(id => [id, '']))
      })
      setPayoffError('')
    } catch (error) {
      setPayoffError(error.message)
      setPayoffForm(null)
    }
  }

  function updatePayoffPendingDecision(paymentId, decision) {
    if (!payoffForm) return
    const debt = debts.find(item => item.id === payoffForm.debtId)
    if (!debt) return
    const futurePaymentDecisions = {
      ...payoffForm.futurePaymentDecisions,
      [paymentId]: decision
    }
    const replacedPendingPaymentIds = payoffForm.futurePendingPayments
      .filter(payment => futurePaymentDecisions[payment.id] !== 'sent')
      .map(payment => payment.id)
    const estimate = getDebtPayoffEstimate(debt, linkedTransactions, {
      replacedPendingPaymentIds
    })
    setPayoffForm(current => current ? {
      ...current,
      amount: (estimate.remainingBalanceCents / 100).toFixed(2),
      remainingBalanceCents: estimate.remainingBalanceCents,
      futurePaymentDecisions
    } : current)
  }

  async function submitPayoff(event) {
    event.preventDefault()
    if (!payoffForm || saving.current) return
    try {
      const amount = parseFinancialAmount(payoffForm.amount, 'Payoff amount')
      const totalCents = Math.round(amount * 100)
      const differenceConfirmed = totalCents !== payoffForm.remainingBalanceCents
      if (differenceConfirmed && !window.confirm(
        `This payoff differs from the remaining balance by ${money(Math.abs(totalCents - payoffForm.remainingBalanceCents) / 100)}. The difference will be recorded as a lender ${totalCents > payoffForm.remainingBalanceCents ? 'fee' : 'credit'} in this payoff entry. Continue?`
      )) return
      setPayoffSubmitting(true)
      await runFinancialOperation(draft => recordDebtPayoff(payoffForm.debtId, {
        amount,
        date: payoffForm.date,
        accountId: Number(payoffForm.accountId),
        expectedSignature: payoffForm.expectedSignature,
        futurePaymentDecisions: payoffForm.futurePaymentDecisions,
        confirmedDifference: differenceConfirmed
      }, draft))
      const data = loadDebtData(readStorage)
      setDebts(data.debts)
      setAccountData(loadSavedAccountData(readStorage))
      setBills(readStorage.getItem(BILL_STORAGE_KEY) === null ? [] : loadBillData([], readStorage).bills)
      setPayoffForm(null)
      setPayoffError('')
    } catch (error) {
      setPayoffError(error.message)
    } finally {
      setPayoffSubmitting(false)
    }
  }

  useEffect(() => {
    if (!['menu', 'plan-choice'].includes(addMode)) return
    const closeOutside = event => {
      if (!addMenuRef.current?.contains(event.target)) setAddMode(null)
    }
    const closeOnEscape = event => {
      if (event.key === 'Escape') {
        setAddMode(null)
        addMenuRef.current?.querySelector('[aria-expanded]')?.focus()
      }
    }
    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [addMode])

  useEffect(() => {
    if (!['scan', 'plan-scan'].includes(addMode)) return
    const scanner = statementDialogRef.current
    scanner.querySelector('button')?.focus()
    const handleKey = event => {
      if (event.key === 'Escape') {
        event.preventDefault()
        setAddMode(null)
        addMenuRef.current?.querySelector('button')?.focus()
      } else if (event.key === 'Tab') {
        const buttons = [...scanner.querySelectorAll('button:not(:disabled)')]
        const target = event.shiftKey ? buttons.at(-1) : buttons[0]
        const boundary = event.shiftKey ? buttons[0] : buttons.at(-1)
        if (document.activeElement === boundary || !scanner.contains(document.activeElement)) {
          event.preventDefault()
          target?.focus()
        }
      }
    }
    document.addEventListener('keydown', handleKey)
    return () => document.removeEventListener('keydown', handleKey)
  }, [addMode])

  useEffect(() => {
    const refresh = () => {
      const data = loadDebtData(readStorage)
      setDebts(data.debts)
      setAssignees(data.assignees)
    }
    const refreshAccounts = () => setAccountData(loadSavedAccountData(readStorage))
    const refreshBills = () => setBills(readStorage.getItem(BILL_STORAGE_KEY) === null ? [] : loadBillData([], readStorage).bills)
    const refreshCategories = () => setCategoryConfig(loadCategoryConfig(readStorage))
    window.addEventListener('money-honey-debts-updated', refresh)
    window.addEventListener('money-honey-bills-updated', refreshBills)
    window.addEventListener('money-honey-accounts-updated', refreshAccounts)
    window.addEventListener('storage', refresh)
    window.addEventListener('storage', refreshBills)
    window.addEventListener('money-honey-categories-updated', refreshCategories)
    if (reviewRequest.current.id != null) reviewRequest.current.onConsumed?.()
    return () => {
      window.removeEventListener('money-honey-debts-updated', refresh)
      window.removeEventListener('money-honey-bills-updated', refreshBills)
      window.removeEventListener('money-honey-accounts-updated', refreshAccounts)
      window.removeEventListener('storage', refresh)
      window.removeEventListener('storage', refreshBills)
      window.removeEventListener('money-honey-categories-updated', refreshCategories)
    }
  }, [readStorage])

  function openNewDebt() {
    setAddMode(null)
    setStatementReview(null)
    setSelectedDebtId(null)
    setEditingDebtId(null)
    editedDebtSnapshot.current = null
    setIsNewPaymentPlan(false)
    setPlanBalanceOverridden(false)
    setFormValues(blankDebt())
    setPostponeScheduledDate('')
    setPostponeDate('')
    setPostponeMessage('')
    setPaymentMethodWasSelected(false)
    setFormError('')
    setIsFormOpen(true)
  }

  function openNewPaymentPlan() {
    openNewDebt()
    setIsNewPaymentPlan(true)
    setPlanTerms({ count: '4', firstDate: '', frequency: 'biweekly' })
    setPreservePlanRows(false)
    setFormValues({ ...blankDebt(), type: 'Other', paymentSchedule: { kind: 'payment-plan', frequency: 'explicit', installments: [] } })
  }

  function openEditDebt(debt) {
    setIsNewPaymentPlan(false)
    setPlanBalanceOverridden(true)
    setPreservePlanRows(true)
    const rows = debt.paymentSchedule?.installments ?? []
    setPlanTerms({ count: String(rows.length), firstDate: rows[0]?.dueDate ?? '', frequency: inferPaymentFrequency(rows) })
    setStatementReview(null)
    setSelectedDebtId(null)
    setEditingDebtId(debt.id)
    editedDebtSnapshot.current = JSON.stringify(debt)
    displayedNextDueRef.current = scheduleStatusFor(debt).nextDueDate
    setFormValues({
      ...debt,
      startingBalance: String(debt.startingBalance),
      creditLimit: debt.creditLimit == null ? '' : String(debt.creditLimit),
      accountLast4: debt.accountLast4 ?? '',
      assignedTo: getDebtAssignee(debt, assignees) ?? '',
      currentBalance: String(debt.currentBalance),
      interestRate: debt.interestRate == null ? '' : String(debt.interestRate),
      minimumPayment: debt.minimumPayment == null ? '' : String(debt.minimumPayment),
      nextPaymentDue: displayedNextDueRef.current,
      paymentCalculationMethod: getDebtPaymentCalculationMethod(debt)
    })
    const firstPostponable = getPostponableDebtPayments(debt, accountData?.transactions ?? [])[0]
    setPostponeScheduledDate(firstPostponable?.scheduledDate ?? '')
    setPostponeDate(firstPostponable?.dueDate ?? '')
    setPostponeFollowing(true)
    setPostponeMessage('')
    setPaymentMethodWasSelected(true)
    setFormError('')
    setIsFormOpen(true)
  }

  function persistDebt(debt, storage) {
    const savedDebts = loadDebts(storage)
    const previousDebt = savedDebts.find(item => item.id === debt.id)
    if (editingDebtId !== null && (!previousDebt || JSON.stringify(previousDebt) !== editedDebtSnapshot.current)) {
      throw new Error('This debt changed while you were editing it. Reopen it to review the latest values before saving.')
    }
    if (editingDebtId === null && previousDebt) throw new Error('This debt identifier is already in use. Try again.')
    const signature = installmentSignature(debt.paymentSchedule)
    if (signature && signature !== installmentSignature(previousDebt?.paymentSchedule)) {
      const matchingDebt = debt.paymentSchedule.installments.length < 2 ? null : savedDebts.find(item => item.id !== debt.id
        && installmentSignature(item.paymentSchedule) === signature)
      if (matchingDebt && !window.confirm(
        `This installment schedule matches ${matchingDebt.name}. Identical schedules can be legitimate. Save this schedule as entered?`
      )) return
      const total = debt.paymentSchedule.installments.reduce((sum, row) => sum + Math.round(row.amount * 100), 0)
      const stated = debt.statementDetails?.totalRepayment
      if (Number.isFinite(stated) && total !== Math.round(stated * 100) && !window.confirm(
        `Installments total ${money(total / 100)}, but the stated total repayment is ${money(stated)}. This may be a partial schedule. Save these values as entered?`
      )) return
    }
    let debtToSave = debt
    const unresolvedPayments = previousDebt?.paymentHistory.filter(payment =>
      debtPaymentNeedsBalanceReview(previousDebt, payment)
    ) ?? []
    if (
      previousDebt
      && getDebtPaymentCalculationMethod(previousDebt) !== DEBT_PAYMENT_CALCULATION_METHODS.PRINCIPAL_ONLY
      && debt.paymentCalculationMethod === DEBT_PAYMENT_CALCULATION_METHODS.PRINCIPAL_ONLY
      && unresolvedPayments.length
    ) {
      const paymentWord = unresolvedPayments.length === 1 ? 'payment' : 'payments'
      if (!window.confirm(
        `Apply the full amount of ${unresolvedPayments.length} unallocated ${paymentWord} to ${debt.name}'s balance? This updates its payment history and outstanding balance.`
      )) return
      debtToSave = applyPrincipalOnlyToReviewPayments(debt)
    }
    const nextDebts = editingDebtId === null
      ? [...savedDebts, debtToSave]
      : savedDebts.map(item => item.id === editingDebtId ? debtToSave : item)
    const billData = loadBillData([], storage)
    const savedBill = billData.bills.find(bill => bill.id === debtToSave.billId)
    if (savedBill?.debtId != null && savedBill.debtId !== debtToSave.id) {
      throw new Error('This debt references a bill linked to another debt. Review the links before saving.')
    }
    const hasLinkedBill = savedBill || billData.bills.some(bill => bill.debtId === debtToSave.id)
    const match = hasLinkedBill ? null : getMatchingDebtBill(billData.bills, debtToSave)
    const choices = {}
    if (match) {
      choices[debtToSave.id] = window.confirm(
        `A monthly bill named "${match.name}" for ${money(match.amount)} already exists. Link that bill to this debt instead of creating another?`
      ) ? match.id : false
    }
    return saveAndSynchronizeDebts(nextDebts, choices, [debtToSave.id], storage, savedDebts)
  }

  async function saveDebt(event) {
    event.preventDefault()
    const numeric = (value, label) => parseFinancialAmount(value, label, { optional: true })
    try {
      if (isPlanForm && statementReview?.requiresPlanReview && !planReviewConfirmed) {
        throw new Error('Confirm the plan is active and review the installment payment statuses before saving.')
      }
      const values = { ...formValues }
      delete values.customAssignee
      if (isPlanForm && values.statementDetails) {
        values.statementDetails = Object.fromEntries(Object.entries(values.statementDetails)
          .filter(([, value]) => String(value ?? '').trim() !== '')
          .map(([key, value]) => [key, parseFinancialAmount(value, key)]))
      }
      if (isNewPaymentPlan && !preservePlanRows) {
        generatePaymentPlan(formValues.currentBalance, planTerms.count, planTerms.firstDate, planTerms.frequency)
      }
      const debt = validateDebt({
        ...values,
        id: editingDebtId ?? createDebtId(loadDebts(readStorage)),
        startingBalance: isPlanForm
          ? editingDebt?.startingBalance ?? parseFinancialAmount(formValues.startingBalance === '' ? formBalance : formValues.startingBalance, 'Starting balance')
          : formValues.type === 'Credit Card' || formSchedule?.kind === 'pay-in-4'
          ? editingDebt?.startingBalance ?? parseFinancialAmount(formValues.currentBalance, 'Current balance')
          : parseFinancialAmount(formValues.startingBalance, 'Starting balance'),
        creditLimit: numeric(formValues.creditLimit, 'Credit limit'),
        currentBalance: parseFinancialAmount(formBalance, isPlanForm ? 'Balance owing' : 'Current balance'),
        interestRate: numeric(formValues.interestRate, 'APR'),
        minimumPayment: numeric(formValues.minimumPayment, 'Minimum payment'),
        ...(formSchedule ? { paymentSchedule: formSchedule === editingDebt?.paymentSchedule
          ? formSchedule : scheduleFromForm(formSchedule.kind === 'payment-plan'
            ? { ...formSchedule, installments: formSchedule.installments.map(({ scannedDate: _scannedDate, ...row }) => row) }
            : formSchedule, formValues.nextPaymentDue) } : {}),
        nextPaymentDue: editingDebt && formValues.nextPaymentDue === displayedNextDueRef.current
          ? editingDebt.nextPaymentDue ?? null : formValues.nextPaymentDue || null
      })
      if (!Number.isSafeInteger(debt.id)) throw new Error('No safe debt identifier is available.')
      const synchronized = await runFinancialOperation(draft => persistDebt(debt, draft))
      if (synchronized) {
        setDebts(synchronized.debts)
        setIsFormOpen(false)
      }
    } catch (error) {
      setFormError(error.message)
    }
  }

  async function confirmPostponement() {
    if (!editingDebt) {
      setPostponeMessage('Unable to postpone payment: reopen the debt and try again.')
      return
    }
    if (!postponeSelectedRow) {
      setPostponeMessage('Unable to postpone payment: select an unpaid installment from the saved schedule.')
      return
    }
    if (!postponePreview) {
      setPostponeMessage(postponePreviewError || 'Unable to postpone payment: the updated schedule could not be calculated.')
      return
    }
    if (postponeScheduleChanged) {
      setPostponeMessage('Save your Payment Setup changes before postponing a payment.')
      return
    }
    if (!postponePreview.changes.length) {
      setPostponeMessage('Choose a different payment date to postpone this installment.')
      return
    }
    const changeSummary = postponePreview.changes.map((change, index) =>
      `${change.installmentNumber != null ? `Payment ${change.installmentNumber}` : `Payment ${index + 1}`}: ${displayDate(change.oldDate)} → ${displayDate(change.dueDate)} · ${money(change.amount)}`
    ).join('\n')
    const conflictWarning = postponeConflictMessages.length
      ? `\n\nConflicts to review:\n${postponeConflictMessages.join('\n')}`
      : ''
    if (!window.confirm(`Confirm postponement?\n\n${changeSummary}${conflictWarning}\n\nAmounts and payment history will not change.`)) return
    try {
      const result = await runFinancialOperation(draft => postponeDebtPayment(
        editingDebt.id,
        postponeScheduledDate,
        postponeDate,
        postponeFollowing,
        draft,
        editingDebt
      ))
      setFormValues(current => ({ ...current, paymentSchedule: result.debt.paymentSchedule }))
      editedDebtSnapshot.current = JSON.stringify(result.debt)
      setDebts(loadDebts(readStorage))
      setPostponeMessage('Payment date updated. Linked bills and uncleared transactions were synchronized.')
    } catch (error) {
      setPostponeMessage(`Unable to postpone payment: ${error.message}`)
    }
  }

  function applyStatement(values, current, result = {}) {
    const updated = { ...current }
    const detailKeys = ['purchaseAmount', 'totalRepayment', 'totalInterest', 'amountAlreadyPaid', 'nextPaymentAmount']
    for (const [key, value] of Object.entries(values)) {
      if (detailKeys.includes(key)) updated.statementDetails = { ...updated.statementDetails, [key]: parseFinancialAmount(value, key) }
      else if (key === 'purchaseCategory') {
        updated.purchaseCategory = expenseCategories.find(category => category.toLowerCase() === value.toLowerCase()) ?? current.purchaseCategory ?? ''
      } else if (!['totalInstallments', 'completedInstallments'].includes(key)) updated[key] = value
    }
    // An installment plan's purchase amount is its original balance; never overwrite one already entered.
    if (values.purchaseAmount && updated.type && updated.type !== 'Credit Card' && !String(current.startingBalance ?? '').trim()) {
      updated.startingBalance = values.purchaseAmount
    }
    if (values.nextPaymentDue && updated.paymentSchedule && updated.paymentSchedule.kind !== 'payment-plan') {
      const next = editingDebt ? scheduleStatusFor(editingDebt).nextScheduledDate : null
      updated.paymentSchedule = next && current.paymentHistory.length
        ? { ...updated.paymentSchedule, dateAdjustments: [...(updated.paymentSchedule.dateAdjustments ?? []).filter(item => item.scheduledDate !== next), { scheduledDate: next, dueDate: values.nextPaymentDue }] }
        : { ...updated.paymentSchedule, startDate: values.nextPaymentDue }
    }
    if (Object.hasOwn(values, 'interestRate') && !paymentMethodWasSelected) {
      updated.paymentCalculationMethod = Number(values.interestRate) > 0
        ? DEBT_PAYMENT_CALCULATION_METHODS.MANUAL_PRINCIPAL : DEBT_PAYMENT_CALCULATION_METHODS.PRINCIPAL_ONLY
    }
    if (result.installments?.length || addMode === 'plan-scan') {
      if (!current.paymentHistory.length && !(current.id != null && bills.some(bill => bill.debtId === current.id && bill.paymentHistory?.length))) {
        updated.paymentSchedule = { kind: 'payment-plan', frequency: 'explicit',
          installments: sortPaymentPlanInstallments((result.installments ?? []).map((row, index) => ({
            ...row, installmentNumber: index + 1, ...(result.dateHints?.[index] ? { scannedDate: result.dateHints[index] } : {})
          }))) }
      }
    } else if (values.provider && !editingDebt && current.paymentSchedule?.kind !== 'payment-plan' && !current.paymentHistory.length) {
      updated.paymentSchedule = { kind: 'payment-plan', frequency: 'explicit', installments: [] }
    }
    return updated
  }

  function changeNewPlanRows(installments) {
    setPreservePlanRows(true)
    setPlanTerms(current => ({ ...current, count: String(installments.length) }))
    setFormValues(current => ({ ...current, paymentSchedule: { ...current.paymentSchedule, installments: sortPaymentPlanInstallments(installments) } }))
  }

  function openAssigneeManager() {
    setEditingAssignee(null)
    setAssigneeName('')
    setAssigneeError('')
    setIsAssigneeManagerOpen(true)
  }

  async function saveAssignee(event) {
    event.preventDefault()
    try {
      const { before, data } = await runFinancialOperation(draft => {
        const before = editingDebtId == null ? null : loadDebts(draft).find(item => item.id === editingDebtId)
        const data = editingAssignee === null
          ? addDebtAssignee(assigneeName, draft)
          : renameDebtAssignee(editingAssignee, assigneeName, draft)
        return { before, data }
      })
      if (before && JSON.stringify(before) === editedDebtSnapshot.current) {
        editedDebtSnapshot.current = JSON.stringify(data.debts.find(item => item.id === editingDebtId))
      }
      setDebts(data.debts)
      setAssignees(data.assignees)
      if (editingAssignee !== null) {
        setFormValues(values => ({
          ...values,
          assignedTo: values.assignedTo === editingAssignee ? assigneeName.trim() : values.assignedTo
        }))
      }
      setEditingAssignee(null)
      setAssigneeName('')
      setAssigneeError('')
    } catch (error) {
      setAssigneeError(error.message)
    }
  }

  async function removeAssignee(name) {
    try {
      const current = loadDebtData(readStorage)
      const before = current.debts.find(item => item.id === editingDebtId)
      const count = current.debts.filter(debt => getDebtAssignee(debt, current.assignees) === name).length
      if (!window.confirm(
        `Delete "${name}"? ${count} ${count === 1 ? 'debt' : 'debts'} will be set to Unassigned. No debts, balances, or payment histories will be deleted or otherwise changed.`
      )) return
      const data = await runFinancialOperation(draft => {
        if (JSON.stringify(loadDebtData(draft)) !== JSON.stringify(current)) {
          throw new Error('Debt assignments changed. Review them before deleting this assignee.')
        }
        return deleteDebtAssignee(name, draft)
      })
      if (before && JSON.stringify(before) === editedDebtSnapshot.current) {
        editedDebtSnapshot.current = JSON.stringify(data.debts.find(item => item.id === editingDebtId))
      }
      setDebts(data.debts)
      setAssignees(data.assignees)
      setFormValues(values => ({ ...values, assignedTo: values.assignedTo === name ? '' : values.assignedTo }))
      if (editingAssignee === name) {
        setEditingAssignee(null)
        setAssigneeName('')
      }
      setAssigneeError('')
    } catch (error) {
      setAssigneeError(error.message)
    }
  }

  async function setArchived(archived) {
    if (!editingDebt) return
    if (archived && getDebtCompletionStatus(editingDebt, accountData?.transactions ?? [], bills) !== 'Completed') return
    if (archived && !window.confirm(`Archive ${editingDebt.name}? Its bill schedule and payment history will be preserved.`)) {
      return
    }
    try {
      const nextDebts = await runFinancialOperation(draft => {
        const saved = loadDebts(draft)
        const current = saved.find(debt => debt.id === editingDebt.id)
        if (!current || JSON.stringify(current) !== editedDebtSnapshot.current) {
          throw new Error('This debt changed. Reopen it before updating it.')
        }
        const next = saved.map(debt => debt.id === current.id ? { ...debt, archived } : debt)
        saveDebts(next, draft)
        return next
      })
      setDebts(nextDebts)
      setIsFormOpen(false)
    } catch (error) {
      setFormError(error.message)
    }
  }

  async function removeDebt() {
    if (!editingDebt) return
    const message = [
      `Delete "${editingDebt.name}"?`,
      indexedSession
        ? 'This removes the debt and its schedule. Correctly linked uncleared transactions will be deleted; cleared transactions will be kept and unlinked. Other financial records are preserved.'
        : 'This permanently removes the debt, its payment history, and its future unpaid debt payment schedule. Recorded account transactions will remain with their financial details unchanged; only their link to this debt will be removed.'
    ].join('\n\n')
    if (!window.confirm(message)) return
    try {
      const remaining = await runFinancialOperation(draft => {
        const current = loadDebts(draft).find(debt => debt.id === editingDebt.id)
        if (!current || JSON.stringify(current) !== editedDebtSnapshot.current) {
          throw new Error('This debt changed. Reopen it before deleting it.')
        }
        return deleteDebt(editingDebt.id, draft, { removeUnclearedTransactions: Boolean(indexedSession) })
      })
      setDebts(remaining)
      setIsFormOpen(false)
      setEditingDebtId(null)
      setSelectedDebtId(null)
    } catch (error) {
      setFormError(error.message)
    }
  }

  function detailValue(label, value) {
    return (
      <div>
        <div style={{ color: '#9B7955', fontSize: 10 }}>{label}</div>
        <strong style={{ display: 'block', marginTop: 2, color: '#493320', fontSize: 13 }}>{value}</strong>
      </div>
    )
  }

  const control = {
    border: '1px solid #E9D6B7',
    borderRadius: 10,
    padding: '9px 12px',
    color: '#79502A',
    background: '#FFFFFF',
    cursor: 'pointer'
  }

  const themedSecondaryControl = {
    ...control,
    border: '1px solid var(--theme-card-border, #E9D6B7)',
    background: 'var(--theme-card, #FFFFFF)',
    color: 'var(--theme-text, #79502A)'
  }

  function renderDebtCard(debt) {
    const scheduleStatus = scheduleStatusByDebt.get(debt.id)
    const paidOff = isDebtPaidOff(debt, linkedTransactions, bills)
    const dueLabel = scheduleStatus.isDueToday ? 'Due Today' : scheduleStatus.nextDueDate
      ? `Due ${displayDate(scheduleStatus.nextDueDate)}`
      : ''
    return (
      <button
        type="button"
        key={debt.id}
        aria-label={`Debt row: ${debt.name}`}
        onClick={() => setSelectedDebtId(debt.id)}
        style={{
          display: 'block', width: '100%', minWidth: 0, margin: 0, padding: '8px 10px 7px',
          border: paidOff ? '1px solid var(--theme-card-border, #E9D6B7)' : '1px solid #E9D6B7', borderRadius: 13,
          background: paidOff ? 'var(--theme-card-surface, var(--theme-card, #FFFFFF))' : debt.archived ? '#F7F1E9' : '#FFFFFF',
          color: paidOff ? 'var(--theme-text, #493320)' : '#493320', textAlign: 'left', cursor: 'pointer', boxShadow: '0 1px 5px #7655220C'
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'center', minWidth: 0 }}>
          <span style={{ display: 'block', minWidth: 0 }}>
            <strong style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 13, lineHeight: 1.25 }}>
              {debt.name}{debt.archived ? ' · Archived' : ''}
            </strong>
            <span style={{ display: 'block', marginTop: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: paidOff ? 'var(--theme-text, #9B7955)' : '#9B7955', fontSize: 10, lineHeight: 1.3 }}>
              {debt.type}{!paidOff && dueLabel ? ` · ${dueLabel}` : ''}
              {debt.accountLast4 ? ` · ••${debt.accountLast4}` : ''}
              {getDebtAssignee(debt) ? ` · ${getDebtAssignee(debt)}` : ''}
              {getDebtInstallmentProgress(debt, linkedTransactions) ? ` · ${getDebtInstallmentProgress(debt, linkedTransactions).completed}/${getDebtInstallmentProgress(debt, linkedTransactions).total} installments` : ''}
            </span>
            {!paidOff && scheduleStatus.isPastDue && (
              <span style={{ display: 'block', marginTop: 2, color: '#B5473C', fontSize: 10, fontWeight: 700, lineHeight: 1.2 }}>
                Past Due since {displayDate(scheduleStatus.oldestOverdueDate)} · {money(scheduleStatus.overdueAmount)} overdue
              </span>
            )}
          </span>
          <span style={{ flexShrink: 0, textAlign: 'right' }}>
            <span style={{ display: 'block', color: paidOff ? 'var(--theme-text, #9B7955)' : '#9B7955', fontSize: 9, lineHeight: 1.15 }}>Balance owing</span>
            <strong style={{ color: paidOff ? 'var(--theme-text, #79502A)' : '#79502A', fontSize: 14, lineHeight: 1.25, fontVariantNumeric: 'tabular-nums' }}>{money(debt.currentBalance)}</strong>
          </span>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginTop: 6, color: paidOff ? 'var(--theme-text, #79502A)' : '#79502A', fontSize: 10, lineHeight: 1.2 }}>
          <span>{debt.paymentSchedule?.kind === 'pay-in-4'
            ? `Next payment ${scheduleStatus.nextPaymentAmount == null ? '—' : money(scheduleStatus.nextPaymentAmount)}`
            : `Min. payment ${debt.minimumPayment == null ? '—' : money(debt.minimumPayment)}`}</span>
          <strong>{getDebtRemainingPercent(debt).toFixed(0)}% left to pay</strong>
        </div>
        <div
          role="progressbar"
          aria-label={`${debt.name} paid off`}
          aria-valuemin="0"
          aria-valuemax="100"
          aria-valuenow={Math.round(getDebtProgress(debt))}
          title={`${getDebtProgress(debt).toFixed(0)}% paid off`}
          style={{ height: 4, marginTop: 5, overflow: 'hidden', borderRadius: 99, background: '#F1E6D7' }}
        >
          <div style={{ width: `${getDebtProgress(debt)}%`, height: '100%', borderRadius: 99, background: '#6E9A72' }} />
        </div>
      </button>
    )
  }

  return (
    <main style={{ maxWidth: 460, margin: 'auto', paddingBottom: ['menu', 'plan-choice'].includes(addMode) ? 196 : 84 }}>
      <div style={{ position: 'relative', marginBottom: 14, minHeight: 38, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <ResponsiveText style={{
          margin: 0,
          color: '#B87522',
          fontFamily: 'Georgia, serif',
          fontStyle: 'italic',
          textAlign: 'center'
        }}>Debt</ResponsiveText>
        <div style={{ position: 'absolute', right: 0, top: '50%', transform: 'translateY(-50%)', zIndex: 20 }}>
          <button type="button" aria-label="Sort Debts" aria-haspopup="true" aria-expanded={sortMenuOpen}
            onClick={() => setSortMenuOpen(open => !open)}
            style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5,
              minWidth: 38, height: 34, padding: '0 9px', borderRadius: 9,
              border: '1px solid var(--theme-border, #E9D6B7)',
              background: 'var(--theme-card, #FFFDF8)', color: 'var(--theme-text, #493320)',
              fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>
            <span aria-hidden="true" style={{ fontSize: 17, lineHeight: 1 }}>≡</span>
            <span>Sort</span>
          </button>
          {sortMenuOpen && (
            <div role="menu" aria-label="Sort Debts options" style={{ position: 'absolute', right: 0, top: 'calc(100% + 5px)',
              width: 210, maxWidth: 'calc(100vw - 24px)', padding: 5, borderRadius: 10,
              background: 'var(--theme-card, #FFFDF8)', color: 'var(--theme-text, #493320)',
              border: '1px solid var(--theme-border, #E9D6B7)', boxShadow: '0 8px 22px rgba(0,0,0,0.16)' }}>
              {DEBT_SORT_OPTIONS.map(([value, label]) => (
                <button key={value} type="button" role="menuitemradio" aria-checked={debtSort === value}
                  onClick={() => { setDebtSort(value); setSortMenuOpen(false) }}
                  style={{ display: 'block', width: '100%', textAlign: 'left', padding: '9px 11px',
                    border: 0, borderRadius: 7, cursor: 'pointer', fontSize: 12,
                    fontWeight: debtSort === value ? 700 : 400,
                    color: 'var(--theme-text, #493320)',
                    background: debtSort === value ? 'var(--theme-border, #E9D6B7)' : 'transparent' }}>
                  {debtSort === value ? '✓ ' : ''}{label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <button type="button" className="theme-primary-action" onClick={() => setShowPayoffPlanner(true)} style={{
        ...control,
        width: '100%',
        marginBottom: 10,
        border: '1px solid var(--theme-accent, #B87522)',
        background: 'var(--theme-card, #FFFDF8)',
        color: 'var(--theme-text, #493320)',
        fontWeight: 700
      }}>Payoff Planner</button>

      <section aria-label="Overall debt progress" style={{
        marginBottom: 10,
        padding: '12px 14px',
        borderRadius: 14,
        background: '#F5D6A5',
        color: '#79502A'
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
          <div>
            <div style={{ fontSize: 10, fontWeight: 'bold', letterSpacing: 0.35 }}>TOTAL DEBT REMAINING</div>
            <strong style={{ display: 'block', marginTop: 2, fontSize: 21, lineHeight: 1.15 }}>{money(debtSummary.totalRemaining)}</strong>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: 10, fontWeight: 'bold', letterSpacing: 0.35 }}>TOTAL PAID OFF</div>
            <strong style={{ display: 'block', marginTop: 2, fontSize: 17, lineHeight: 1.15, color: '#493320' }}>{money(debtSummary.totalPaidOff)}</strong>
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 10, fontSize: 11, fontWeight: 'bold' }}>
          <span>Overall progress</span>
          <span>{debtSummary.progressPercent}% paid off</span>
        </div>

        <div
          role="progressbar"
          aria-label="Overall debt progress"
          aria-valuemin="0"
          aria-valuemax="100"
          aria-valuenow={debtSummary.progressPercent}
          title={`${debtSummary.progressPercent}% paid off`}
          style={{ height: 6, marginTop: 5, overflow: 'hidden', borderRadius: 99, background: 'var(--theme-border, #E8CA97)' }}
        >
          <div style={{
            width: `${debtSummary.progressPercent}%`,
            height: '100%',
            borderRadius: 99,
            background: '#6E9A72',
            transition: 'width 0.2s ease'
          }} />
        </div>
      </section>

      <section className="debt-active-list" style={{ display: 'grid', gap: 7 }}>
        {sortDebtCards(activeDebts).map(renderDebtCard)}
        {!visibleDebts.length && (
          <p style={{ margin: 4, color: '#79502A', fontSize: 13 }}>
            {showArchived ? 'No debts to show.' : 'Add a debt to track its balance.'}
          </p>
        )}
      </section>

      {debts.some(debt => debt.archived) && (
        <button
          type="button"
          aria-label="Show Archived Debts"
          onClick={() => setShowArchived(value => !value)}
          style={{ ...control, marginTop: 10, fontSize: 11 }}
        >{showArchived ? 'Hide Archived' : 'Show Archived'}</button>
      )}

      {paidOffDebts.length > 0 && (
        <section className="debt-paid-off" aria-label="Paid Off debts">
          <button type="button" className="debt-paid-off-toggle" aria-label={`Paid Off ${paidOffDebts.length}`} aria-expanded={showPaidOff}
            aria-controls="debt-paid-off-list" onClick={() => setShowPaidOff(value => !value)}>
            <span>Paid Off <span className="debt-paid-off-count">{paidOffDebts.length}</span></span>
            <span aria-hidden="true" className={showPaidOff ? 'debt-paid-off-chevron is-open' : 'debt-paid-off-chevron'}>›</span>
          </button>
          <div id="debt-paid-off-list" className="debt-paid-off-list">
            {showPaidOff && sortDebtCards(paidOffDebts).map(renderDebtCard)}
          </div>
        </section>
      )}

      <div ref={addMenuRef} className="debt-fab">
        <button
          type="button"
          className="debt-fab-toggle theme-primary-action theme-add-button theme-floating-add"
          aria-label={['menu', 'plan-choice'].includes(addMode) ? 'Close add debt menu' : 'Add debt'}
          aria-expanded={['menu', 'plan-choice'].includes(addMode)}
          aria-controls={['menu', 'plan-choice'].includes(addMode) ? 'debt-add-actions' : undefined}
          onClick={() => {
            setSelectedDebtId(null)
            setAddMode(mode => ['menu', 'plan-choice'].includes(mode) ? null : 'menu')
          }}
        >
          <svg aria-hidden="true" width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>
        {['menu', 'plan-choice'].includes(addMode) && <div id="debt-add-actions" role="group" aria-label={addMode === 'plan-choice' ? 'Add payment plan actions' : 'Add debt actions'} className="debt-fab-actions">
          {addMode === 'plan-choice' ? <>
            <button type="button" className="debt-fab-action" onClick={openNewPaymentPlan}>
              <span className="debt-fab-label">Enter Manually</span>
            </button>
            <button type="button" className="debt-fab-action" onClick={() => {
              setEditingDebtId(null)
              setPaymentMethodWasSelected(false)
              setAddMode('plan-scan')
            }}><span className="debt-fab-label">Scan / Upload Payment Plan</span></button>
            <button type="button" className="debt-fab-action" onClick={() => setAddMode('menu')}><span className="debt-fab-label">Back</span></button>
          </> : <>
          <button type="button" className="debt-fab-action" onClick={openNewDebt}>
            <span className="debt-fab-label">Add Manually</span>
            <span className="debt-fab-circle">
              <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="m16 3 5 5L8 21H3v-5L16 3ZM13 6l5 5" />
              </svg>
            </span>
          </button>
          <button type="button" className="debt-fab-action" onClick={() => {
            setEditingDebtId(null)
            setPaymentMethodWasSelected(false)
            setAddMode('scan')
          }}>
            <span className="debt-fab-label">Scan / Upload</span>
            <span className="debt-fab-circle">
              <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
                <path d="M4 7h3l2-3h6l2 3h3a1 1 0 0 1 1 1v11H3V8a1 1 0 0 1 1-1Z" />
                <circle cx="12" cy="12" r="4" />
              </svg>
            </span>
          </button>
          <button type="button" aria-label="Add Payment Plan" className="debt-fab-action" onClick={() => setAddMode('plan-choice')}>
            <span className="debt-fab-label">Add Payment Plan</span>
            <span className="debt-fab-circle" aria-hidden="true">≡</span>
          </button>
          </>}
        </div>}
      </div>

      {showPayoffPlanner && <PayoffPlanner debts={debts} indexedSession={indexedSession} onClose={() => setShowPayoffPlanner(false)} />}

      {selectedDebt && (
        <div style={overlay} onMouseDown={event => {
          if (event.target === event.currentTarget) setSelectedDebtId(null)
        }}>
          <section role="dialog" aria-modal="true" aria-label={`${selectedDebt.name} debt details`} style={detailsDialog}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center', marginBottom: 10 }}>
              <div style={{ minWidth: 0 }}>
                <h2 style={{ margin: 0, overflow: 'hidden', color: '#79502A', fontSize: 18, lineHeight: 1.2, textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {selectedDebt.name}
                </h2>
                <div style={{ marginTop: 2, color: '#9B7955', fontSize: 11 }}>{selectedDebt.type}</div>
              </div>
              <button type="button" aria-label="Close debt details" onClick={() => setSelectedDebtId(null)} style={{
                flexShrink: 0,
                width: 30,
                height: 30,
                padding: 0,
                border: 'none',
                borderRadius: '50%',
                background: '#F5E9D7',
                color: '#79502A',
                fontSize: 20,
                lineHeight: 1,
                cursor: 'pointer'
              }}>×</button>
            </div>
            <div style={{
              padding: '9px 11px',
              borderRadius: 12,
              background: '#F5D6A5',
              color: '#79502A'
            }}>
              <div style={{ fontSize: 10, fontWeight: 600 }}>Outstanding Balance</div>
              <strong style={{ display: 'block', marginTop: 1, fontSize: 22, lineHeight: 1.15, fontVariantNumeric: 'tabular-nums' }}>
                {money(selectedDebt.currentBalance)}
              </strong>
            </div>
            <div style={{ ...detailGrid, marginTop: 11 }}>
              {detailValue('Minimum Payment', selectedDebt.minimumPayment == null ? '—' : money(selectedDebt.minimumPayment))}
              {!selectedIsPaidOff && selectedScheduleStatus.nextDueDate && selectedDebt.paymentSchedule?.kind === 'pay-in-4' && detailValue('Next Scheduled Payment', selectedScheduleStatus.nextPaymentAmount == null ? '—' : money(selectedScheduleStatus.nextPaymentAmount))}
              {!selectedIsPaidOff && selectedScheduleStatus.nextDueDate && detailValue('Next Payment Due', selectedDueLabel)}
              {detailValue('Starting Balance', money(selectedDebt.startingBalance))}
              {detailValue('APR %', selectedDebt.interestRate == null ? '—' : `${selectedDebt.interestRate}%`)}
              {selectedDebt.type === 'Credit Card' && (
                <>
                  {detailValue('Credit Limit', selectedDebt.creditLimit == null ? '—' : money(selectedDebt.creditLimit))}
                  {detailValue('Available Credit', getAvailableCredit(selectedDebt) == null ? '—' : money(getAvailableCredit(selectedDebt)))}
                </>
              )}
              {selectedDebt.accountLast4 && detailValue('Account Last 4 Digits', `••${selectedDebt.accountLast4}`)}
              {selectedDebt.purchaseCategory && detailValue('Purchase Category', selectedDebt.purchaseCategory)}
              {getDebtAssignee(selectedDebt) && detailValue('Assigned To', getDebtAssignee(selectedDebt))}
            </div>
            {!selectedIsPaidOff && selectedScheduleStatus.isPastDue && (
              <div role="status" style={{ marginTop: 8, color: '#B5473C', fontSize: 11, fontWeight: 700 }}>
                Past Due since {displayDate(selectedScheduleStatus.oldestOverdueDate)} · {money(selectedScheduleStatus.overdueAmount)} overdue
              </div>
            )}
            <div style={{ marginTop: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', color: '#79502A', fontSize: 11 }}>
                <strong>Payoff Progress</strong>
                <span>{selectedStoredBalanceProgress.toFixed(0)}% of balance paid off</span>
              </div>
              <div
                role="progressbar"
                aria-label={`${selectedDebt.name} payoff progress`}
                aria-valuemin="0"
                aria-valuemax="100"
                aria-valuenow={Math.round(selectedStoredBalanceProgress)}
                style={{ height: 4, marginTop: 5, overflow: 'hidden', borderRadius: 99, background: '#F1E6D7' }}
              >
                <div style={{
                  width: `${selectedStoredBalanceProgress}%`,
                  height: '100%',
                  borderRadius: 99,
                  background: '#6E9A72'
                }} />
              </div>
            </div>
            <section className="debt-payment-history" style={{ flexShrink: 0 }}>
              <h3 style={{ margin: '12px 0 5px', color: '#79502A', fontSize: 13 }}>Payment History</h3>
              <div
                role="list"
                aria-label="Payment History"
                style={{ minHeight: 0, maxHeight: 'min(34dvh, 260px)', overflowY: 'auto', overscrollBehavior: 'contain' }}
              >
                {selectedPaymentHistoryRows.length ? selectedPaymentHistoryRows.map(payment => (
                  <div
                    key={payment.key}
                    role="listitem"
                    className="debt-payment-history-row"
                    style={{
                      padding: '5px 0',
                      borderTop: '1px solid #F1E6D7',
                      fontSize: 12
                    }}
                  >
                    <div style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      minWidth: 0
                    }}>
                      <div style={{ minWidth: 0 }}>
                        <time dateTime={payment.date} style={{ display: 'block', fontWeight: 700 }}>
                          {displayDate(payment.date)}{payment.extraPayment ? ' · Extra Payment' : ''}
                        </time>
                        <div className="debt-payment-history-status" data-status={payment.status} style={{
                          marginTop: 1,
                          color: payment.status === 'Completed' ? '#478358' : payment.status === 'Pending' ? '#9B612B' : '#9B7955',
                          fontSize: 10
                        }}>{payment.status}</div>
                      </div>
                      <strong style={{ flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>{money(payment.amount)}</strong>
                    </div>
                  </div>
                )) : (
                  <p style={{ margin: '3px 0 0', color: '#9B7955', fontSize: 12 }}>No verified cleared payments.</p>
                )}
              </div>
            </section>
            {payoffError && !payoffForm && (
              <div role="alert" style={{ marginTop: 8, color: '#B5473C', fontSize: 12 }}>
                {payoffError}
              </div>
            )}
            {payoffForm ? (
              <form onSubmit={submitPayoff} style={{ display: 'grid', gap: 7, marginTop: 12 }}>
                {payoffForm.futurePendingPayments.length > 0 && (
                  <fieldset style={{
                    border: '1px solid var(--theme-border, #E9D6B7)',
                    borderRadius: 'var(--theme-radius, 8px)',
                    padding: 8,
                    margin: 0,
                    minWidth: 0,
                    background: 'var(--theme-card, #FFFDF8)',
                    color: 'var(--theme-text, #493320)'
                  }}>
                    <legend style={{ color: 'var(--theme-text, #493320)', fontSize: 12, fontWeight: 'bold' }}>
                      Upcoming Payments
                    </legend>
                    {payoffForm.futurePendingPayments.map(payment => (
                      <div key={payment.id} style={{
                        display: 'grid',
                        gridTemplateColumns: 'minmax(0, 1fr) auto minmax(86px, 0.8fr)',
                        alignItems: 'center',
                        gap: 8,
                        marginBottom: 6,
                        fontSize: 12
                      }}>
                        <span style={{ minWidth: 0, whiteSpace: 'nowrap' }}>{displayDate(payment.date)}</span>
                        <strong style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                          {money(payment.amount)}
                        </strong>
                        <select
                          aria-label={`Decision for upcoming payment ${payment.id}`}
                          value={payoffForm.futurePaymentDecisions[payment.id]}
                          onChange={event => updatePayoffPendingDecision(payment.id, event.target.value)}
                          style={{
                            ...inputStyle,
                            minHeight: 40,
                            padding: '6px 8px',
                            border: '1px solid var(--theme-border, #E9D6B7)',
                            borderRadius: 'var(--theme-radius, 10px)',
                            background: 'var(--theme-card, #FFFDF8)',
                            color: 'var(--theme-text, #493320)',
                            font: 'inherit',
                            fontSize: 12
                          }}
                          required
                        >
                          <option value="" disabled>Choose</option>
                          <option value="scheduled-not-sent">Replace</option>
                          <option value="sent">Keep</option>
                        </select>
                      </div>
                    ))}
                    <p role="status" style={{ margin: '4px 0 0', color: 'var(--theme-text, #493320)', fontSize: 12 }}>
                      {(() => {
                        const replacementCount = Object.values(payoffForm.futurePaymentDecisions)
                          .filter(decision => decision === 'scheduled-not-sent').length
                        return `Replacing ${replacementCount} upcoming payment${replacementCount === 1 ? '' : 's'}.`
                      })()}
                    </p>
                  </fieldset>
                )}
                <label style={formLabel}>
                  Payoff Amount
                  <input
                    aria-label="Payoff Amount"
                    inputMode="decimal"
                    value={payoffForm.amount}
                    onChange={event => setPayoffForm(current => ({ ...current, amount: event.target.value }))}
                    style={inputStyle}
                    required
                  />
                </label>
                <label style={formLabel}>
                  Payment Date
                  <input
                    aria-label="Payment Date"
                    type="date"
                    value={payoffForm.date}
                    onChange={event => setPayoffForm(current => ({ ...current, date: event.target.value }))}
                    style={inputStyle}
                    required
                  />
                </label>
                <label style={formLabel}>
                  Pay From Account
                  <select
                    aria-label="Pay From Account"
                    value={payoffForm.accountId}
                    onChange={event => setPayoffForm(current => ({ ...current, accountId: event.target.value }))}
                    style={inputStyle}
                    required
                  >
                    <option value="" disabled>Choose an account</option>
                    {(accountData?.accounts ?? []).filter(account => !account.archived).map(account => (
                      <option key={account.id} value={account.id}>{account.name}</option>
                    ))}
                  </select>
                </label>
                {payoffError && (
                  <div role="alert" style={{ color: '#B5473C', fontSize: 12 }}>{payoffError}</div>
                )}
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="submit"
                    disabled={payoffSubmitting || payoffForm.futurePendingPayments.some(payment =>
                      !['scheduled-not-sent', 'sent'].includes(payoffForm.futurePaymentDecisions[payment.id]))}
                    style={{ ...control, flex: 1, minHeight: 42, border: 'none', background: '#6E9A72', color: '#FFFFFF', fontWeight: 'bold' }}
                  >Confirm Payoff</button>
                  <button
                    type="button"
                    onClick={() => { setPayoffForm(null); setPayoffError('') }}
                    style={{ ...control, flex: 1, minHeight: 42 }}
                  >Cancel</button>
                </div>
              </form>
            ) : selectedDebt.currentBalance > 0 ? (
              <button
                type="button"
                onClick={() => openPayoffForm(selectedDebt)}
                style={{ ...control, flexShrink: 0, width: '100%', marginTop: 12, minHeight: 42, background: '#6E9A72', color: '#FFFFFF', border: 'none', fontWeight: 'bold' }}
              >Pay Off Balance</button>
            ) : null}
            <button
              type="button"
              onClick={() => openEditDebt(selectedDebt)}
              style={{ ...control, flexShrink: 0, width: '100%', marginTop: 12, minHeight: 42, background: '#B87522', color: '#FFFFFF', border: 'none', fontWeight: 'bold' }}
            >Edit Debt</button>
          </section>
        </div>
      )}

      {['scan', 'plan-scan'].includes(addMode) && (
        <div className="statement-scan-overlay" onMouseDown={event => { if (event.target === event.currentTarget) setAddMode(null) }}>
          <section ref={statementDialogRef} role="dialog" aria-modal="true" aria-labelledby="statement-scan-title" aria-describedby="statement-scan-description" className="statement-scan-dialog">
            <h2 id="statement-scan-title" className="statement-scan-title">
              <svg aria-hidden="true" focusable="false" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M8 3H3v5M16 3h5v5M21 16v5h-5M8 21H3v-5M7 12h10M12 7v10" /></svg>
              {addMode === 'plan-scan' ? 'Scan Payment Plan' : 'Scan Statement'}
            </h2>
            <StatementAutofill
              initialOpen currentValues={{}} fieldStyle={inputStyle} buttonStyle={themedSecondaryControl} extract={statementExtractor}
              mode={addMode === 'plan-scan' ? 'payment plan' : 'debt'}
              onManual={addMode === 'plan-scan' ? openNewPaymentPlan : openNewDebt} onClose={() => { setAddMode(null); addMenuRef.current?.querySelector('button')?.focus() }}
              onExtract={result => {
                const draft = applyStatement(result.values, { ...blankDebt(), type: '' }, result)
                const paymentPlan = addMode === 'plan-scan' || draft.paymentSchedule?.kind === 'payment-plan'
                setIsNewPaymentPlan(paymentPlan)
                setPlanBalanceOverridden(String(draft.currentBalance ?? '').trim() !== '')
                setPreservePlanRows(paymentPlan)
                const total = Number(result.values.totalInstallments)
                const completed = Number(result.values.completedInstallments || 0)
                setPlanTerms(result.planTerms ?? { count: total > completed ? String(total - completed) : '', firstDate: result.values.nextPaymentDue || '', frequency: '' })
                if (paymentPlan) {
                  draft.type ||= 'Other'
                  draft.name ||= draft.merchant || ''
                  draft.paymentCalculationMethod = DEBT_PAYMENT_CALCULATION_METHODS.PRINCIPAL_ONLY
                  if (draft.statementDetails?.purchaseAmount != null && !String(draft.startingBalance ?? '').trim()) {
                    draft.startingBalance = String(draft.statementDetails.purchaseAmount)
                  }
                  draft.paymentSchedule = draft.paymentSchedule?.kind === 'payment-plan' ? draft.paymentSchedule : { kind: 'payment-plan', frequency: 'explicit', installments: [] }
                }
                setFormValues(draft)
                setStatementReview(result)
                setPlanReviewConfirmed(false)
                setSelectedDebtId(null)
                setEditingDebtId(null)
                setFormError('')
                setAddMode(null)
                setIsFormOpen(true)
              }}
            />
          </section>
        </div>
      )}

      {isAssigneeManagerOpen && (
        <div style={overlay} onMouseDown={event => {
          if (event.target === event.currentTarget) setIsAssigneeManagerOpen(false)
        }}>
          <section role="dialog" aria-modal="true" aria-label="Manage Assignees" style={dialog}>
            <h2 style={{ margin: '0 0 8px', color: '#79502A', fontSize: 18 }}>Manage Assignees</h2>
            <p style={{ margin: '0 0 10px', color: '#9B7955', fontSize: 11 }}>
              Changes save immediately. Renaming updates assigned debts, including archived debts.
            </p>
            <form onSubmit={saveAssignee} style={{ display: 'grid', gap: 8, marginBottom: 12 }}>
              <label style={formLabel}>{editingAssignee === null ? 'New Assignee' : 'Rename Assignee'}
                <input aria-label={editingAssignee === null ? 'New assignee name' : 'Assignee name'} value={assigneeName} onChange={event => setAssigneeName(event.target.value)} style={inputStyle} required />
              </label>
              <div style={{ display: 'flex', gap: 6 }}>
                <button type="submit" className="theme-primary-action" style={control}>{editingAssignee === null ? 'Add Assignee' : 'Save Assignee'}</button>
                {editingAssignee !== null && (
                  <button type="button" onClick={() => { setEditingAssignee(null); setAssigneeName(''); setAssigneeError('') }} style={control}>Cancel Rename</button>
                )}
              </div>
            </form>
            {assigneeError && <p role="alert" style={{ color: '#B5473C', fontSize: 12 }}>{assigneeError}</p>}
            <div style={{ display: 'grid', gap: 6 }}>
              {assignees.map(name => (
                <div key={name} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 0', borderTop: '1px solid #E9D6B7' }}>
                  <strong style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere', color: '#79502A', fontSize: 12 }}>{name}</strong>
                  <button type="button" aria-label={`Rename assignee ${name}`} onClick={() => { setEditingAssignee(name); setAssigneeName(name); setAssigneeError('') }} style={{ ...control, padding: '6px 8px', fontSize: 11 }}>Rename</button>
                  <button type="button" aria-label={`Delete assignee ${name}`} onClick={() => removeAssignee(name)} style={{ ...control, padding: '6px 8px', fontSize: 11 }}>Delete</button>
                </div>
              ))}
              {assignees.length === 0 && <p style={{ color: '#9B7955', fontSize: 12 }}>No assignees. Debts can remain Unassigned.</p>}
            </div>
            <button type="button" onClick={() => setIsAssigneeManagerOpen(false)} style={{ ...control, width: '100%', marginTop: 12 }}>Done</button>
          </section>
        </div>
      )}

      {isFormOpen && !isAssigneeManagerOpen && (
        <div style={overlay} onMouseDown={event => {
          if (event.target === event.currentTarget) setIsFormOpen(false)
        }}>
          <section role="dialog" aria-modal="true" aria-label={editingDebtId === null ? isNewPaymentPlan ? 'Add payment plan form' : 'Add debt form' : 'Edit debt form'} style={dialog}>
            <h2 style={{ margin: '0 0 12px', color: '#79502A' }}>{editingDebtId === null ? isNewPaymentPlan ? 'Add Payment Plan' : 'Add Debt' : 'Edit Debt'}</h2>
            <form onSubmit={saveDebt} style={{ display: 'grid', gap: 10 }}>
              {statementReview && <p role="status" style={{ margin: 0, fontSize: 11, color: '#79502A' }}>
                {isNewPaymentPlan && statementReview.installments?.length
                  ? 'Schedule found from statement. Review before saving.'
                  : 'Statement scanned. Review your information before saving.'}
              </p>}
              {(statementReview?.warnings ?? []).filter(warning =>
                !(isNewPaymentPlan && statementReview.installments?.length && warning === 'Schedule found from statement. Review before saving.')
                && !(isPlanForm && warning === 'Some scanned dates have no year. The detected months and days are preserved; confirm the year.'
                  && formValues.paymentSchedule?.installments?.every(row => row.dueDate || !row.scannedDate))
              ).map(warning => <p key={warning} role="status" style={{ margin: 0, fontSize: 11 }}>{warning}</p>)}
              {(editingDebt || (!isNewPaymentPlan && isPlanForm)) && <StatementAutofill
                currentValues={formValues}
                fieldStyle={inputStyle}
                buttonStyle={themedSecondaryControl}
                extract={statementExtractor}
                mode={isPlanForm ? 'payment plan' : 'debt'}
                onApply={(values, result) => {
                  const hasHistory = formValues.paymentHistory.length || editingDebtBill?.paymentHistory?.length
                  if (result.installments?.length && !hasHistory) {
                    setPreservePlanRows(true)
                    if (result.planTerms) setPlanTerms(result.planTerms)
                  }
                  setFormError(result.installments?.length && hasHistory
                    ? 'Scanned details applied. The installment rows were not replaced because this debt has payment history.' : '')
                  setFormValues(current => applyStatement(values, current, result))
                  setStatementReview({ ...result, values })
                  setPlanReviewConfirmed(false)
                }}
              />}
              {isPlanForm && <>
                <label style={formLabel}>Plan Name
                  <input aria-label="Debt name" value={formValues.name} onChange={event => setFormValues({ ...formValues, name: event.target.value })} style={inputStyle} required />
                </label>
                <label style={formLabel}>Provider (optional)
                  <input aria-label="Plan provider" value={formValues.provider ?? ''} onChange={event => setFormValues({ ...formValues, provider: event.target.value })} style={inputStyle} />
                </label>
                <label style={formLabel}>Total interest (optional)
                  <FinancialInput aria-label="Total interest" value={formValues.statementDetails?.totalInterest ?? ''} style={inputStyle}
                    onChange={event => setFormValues({ ...formValues, statementDetails: { ...formValues.statementDetails, totalInterest: event.target.value } })} />
                </label>
                <label style={formLabel}>APR (optional)
                  <FinancialInput aria-label="Plan APR" value={formValues.interestRate} style={inputStyle}
                    onChange={event => setFormValues({ ...formValues, interestRate: event.target.value })} />
                </label>
                <label style={formLabel}>Purchase Category (optional)
                  <select aria-label="Purchase Category" value={formValues.purchaseCategory ?? ''} style={inputStyle}
                    onChange={event => setFormValues({ ...formValues, purchaseCategory: event.target.value })}>
                    <option value="">No category</option>
                    {expenseCategories.map(category => <option key={category}>{category}</option>)}
                    {formValues.purchaseCategory && !expenseCategories.includes(formValues.purchaseCategory) && <option>{formValues.purchaseCategory}</option>}
                  </select>
                </label>
                <label style={formLabel}>Balance Owing
                  <FinancialInput aria-label="Balance Owing" value={formBalance} style={inputStyle} required
                    onChange={event => {
                      setPlanBalanceOverridden(true)
                      setFormValues({ ...formValues, currentBalance: event.target.value })
                    }} />
                </label>
                <p style={{ margin: 0, fontSize: 11 }}>{planBalanceOverridden
                  ? 'Your entered or saved balance is kept, even if it differs from the installments.'
                  : 'Calculated from unpaid installments when the schedule is complete. You can enter a verified balance instead.'}</p>
                {planBalanceOverridden && calculatedPlanBalance != null && <button type="button" className="theme-secondary-action" style={themedSecondaryControl}
                  onClick={() => setPlanBalanceOverridden(false)}>Use unpaid installment balance ({money(calculatedPlanBalance)})</button>}
              </>}
              {!isPlanForm && <>
              <label style={formLabel}>Debt Name
                <input aria-label="Debt name" placeholder="e.g. Auto loan" value={formValues.name} onChange={event => setFormValues({ ...formValues, name: event.target.value })} style={inputStyle} required />
              </label>
              <label style={formLabel}>Purchase Category (optional)
                <select aria-label="Purchase Category" value={formValues.purchaseCategory ?? ''} style={inputStyle}
                  onChange={event => setFormValues({ ...formValues, purchaseCategory: event.target.value })}>
                  <option value="">Choose category</option>
                  {expenseCategories.map(category => <option key={category}>{category}</option>)}
                  {formValues.purchaseCategory && !expenseCategories.includes(formValues.purchaseCategory) && <option>{formValues.purchaseCategory}</option>}
                </select>
              </label>
              <p style={{ margin: 0, fontSize: 11 }}>Category describes the purchase only. Record the original purchase once in Accounts for spending reports. Debt repayments are excluded from spending; scanning never creates a purchase transaction.</p>
              {!isNewPaymentPlan && <label style={formLabel}>Debt Type
                <select aria-label="Debt type" value={formValues.type} onChange={event => setFormValues({ ...formValues, type: event.target.value })} style={inputStyle} required>
                  {!formValues.type && <option value="">Choose debt type</option>}
                  {getDebtTypes().map(type => <option key={type}>{type}</option>)}
                </select>
              </label>}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10 }}>
                <label style={formLabel}>Account Last 4 Digits
                  <input aria-label="Account Last 4 Digits" type="text" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} autoComplete="off" placeholder="Optional" value={formValues.accountLast4} onChange={event => setFormValues({ ...formValues, accountLast4: event.target.value })} style={inputStyle} />
                </label>
                <div style={{ display: 'grid', gap: 2 }}>
                  <label style={formLabel}>Assigned To
                    <select aria-label="Assigned To" value={formValues.assignedTo} onChange={event => setFormValues({ ...formValues, assignedTo: event.target.value })} style={inputStyle}>
                      <option value="">Unassigned</option>
                      {assignees.map(assignee => <option key={assignee}>{assignee}</option>)}
                    </select>
                  </label>
                  <button type="button" onClick={openAssigneeManager} style={{ ...control, justifySelf: 'start', padding: '2px 0', border: 'none', background: 'transparent', fontSize: 11 }}>Manage Assignees</button>
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10 }}>
                {[
                  ...(formValues.type === 'Credit Card'
                    ? [['Credit Limit', 'creditLimit', 'Credit Limit']]
                    : !formValues.type || formSchedule?.kind === 'pay-in-4' ? [] : [['Starting Balance', 'startingBalance', 'Starting balance · original amount borrowed or owed']]),
                  ['Current Balance', 'currentBalance', 'Current balance · amount still owed']
                ].map(([label, key, ariaLabel]) => (
                  <label key={key} style={formLabel}>{label}
                    <FinancialInput
                      aria-label={ariaLabel}
                      inputMode="decimal"
                      min="0"
                      step="0.01"
                      placeholder="$0.00"
                      value={formValues[key]}
                      onChange={event => setFormValues({
                        ...formValues, [key]: event.target.value,
                        ...(key === 'currentBalance' && formSchedule?.kind === 'pay-in-4'
                          && formSchedule.frequency === 'biweekly' && formSchedule.completedInstallments === 0
                          && formSchedule.installmentAmount == null && !formValues.paymentHistory.length
                          && !editingDebtBill?.paymentHistory?.length
                          ? { paymentSchedule: { ...formSchedule, remainingTotal: event.target.value } } : {})
                      })}
                      style={inputStyle}
                      required={key !== 'creditLimit'}
                    />
                  </label>
                ))}
              </div>
              {formValues.type === 'Credit Card' && (
                <p style={{ margin: 0, color: '#9B7955', fontSize: 11 }}>
                  {creditPreview && <>{creditPreview} </>}
                  {editingDebt
                    ? `Historical starting balance ${money(editingDebt.startingBalance)} is preserved for payoff tracking.`
                    : 'Payoff tracking starts with the current balance, not the credit limit.'}
                </p>
              )}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10 }}>
                {[
                  ['APR %', 'interestRate', 'Interest rate · annual percentage (optional)', '%'],
                  ['Min. Payment', 'minimumPayment', 'Minimum payment · amount due each cycle (optional)', '$0.00']
                ].map(([label, key, ariaLabel, placeholder]) => (
                  <label key={key} style={formLabel}>{label}
                    <FinancialInput
                      aria-label={ariaLabel}
                      inputMode="decimal"
                      min="0"
                      step="0.01"
                      placeholder={placeholder}
                      value={formValues[key]}
                      onChange={event => {
                        const value = event.target.value
                        let method
                        if (key === 'interestRate' && !paymentMethodWasSelected) {
                          try {
                            method = parseFinancialAmount(value, 'APR', { optional: true }) > 0
                              ? DEBT_PAYMENT_CALCULATION_METHODS.MANUAL_PRINCIPAL : DEBT_PAYMENT_CALCULATION_METHODS.PRINCIPAL_ONLY
                          } catch { method = formValues.paymentCalculationMethod }
                        }
                        setFormValues({
                          ...formValues,
                          [key]: value,
                          ...(method ? { paymentCalculationMethod: method } : {})
                        })
                      }}
                      style={inputStyle}
                    />
                  </label>
                ))}
              </div>
              </>}
              {editingDebt && <label style={formLabel}>Payment setup
                <select aria-label="Payment setup" value={formSchedule?.kind === 'payment-plan' ? 'plan' : 'regular'} style={inputStyle}
                  disabled={Boolean(editingDebt?.paymentHistory.length || editingDebtBill?.paymentHistory?.length)}
                  onChange={event => setFormValues({ ...formValues, paymentSchedule: event.target.value === 'plan'
                    ? { kind: 'payment-plan', frequency: 'explicit', installments: [{ dueDate: '', amount: '', paid: false, installmentNumber: 1 }] }
                    : defaultSchedule(formValues.nextPaymentDue) })}>
                  <option value="regular">Regular debt</option>
                  <option value="plan">Payment Plan</option>
                </select>
              </label>}
              {editingDebt && <details style={{ borderTop: '1px solid #E9D6B7', paddingTop: 8, color: '#79502A' }}>
                <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 'bold' }}>Postpone Payment</summary>
                <div style={{ display: 'grid', gap: 8, marginTop: 8 }}>
                  {postponableRows.length ? <>
                    <label style={formLabel}>Payment to Postpone
                      <select aria-label="Payment to Postpone" value={postponeScheduledDate} style={inputStyle}
                        onChange={event => {
                          const row = postponableRows.find(item => item.scheduledDate === event.target.value)
                          setPostponeScheduledDate(event.target.value)
                          setPostponeDate(row?.dueDate ?? '')
                          setPostponeMessage('')
                        }}>
                        {postponableRows.map((row, index) => (
                          <option key={row.scheduledDate} value={row.scheduledDate}>
                            {row.installmentNumber != null ? `Payment ${row.installmentNumber}` : `Payment ${index + 1}`} · {displayDate(row.dueDate)} · {money(row.amount)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label style={formLabel}>New Payment Date
                      <input aria-label="New Payment Date" type="date" value={postponeDate} style={inputStyle}
                        onChange={event => { setPostponeDate(event.target.value); setPostponeMessage('') }} />
                    </label>
                    <label style={{ display: 'flex', alignItems: 'flex-start', gap: 7, color: '#79502A', fontSize: 12 }}>
                      <input aria-label="Move Following Payments" type="checkbox" checked={postponeFollowing}
                        onChange={event => { setPostponeFollowing(event.target.checked); setPostponeMessage('') }} />
                      Move Following Payments
                    </label>
                    <div aria-label="Postponement preview" style={{ display: 'grid', gap: 4, padding: 8, borderRadius: 10, background: '#FFF2DE', fontSize: 11 }}>
                      <strong>Preview Changes</strong>
                      {postponePreview?.changes.length
                        ? <>
                          {postponePreview.changes.map((change, index) => (
                          <div key={change.scheduledDate}>
                            {change.installmentNumber != null ? `Payment ${change.installmentNumber}` : `Payment ${index + 1}`} · {displayDate(change.oldDate)} → {displayDate(change.dueDate)} · {money(change.amount)}
                          </div>
                          ))}
                        </>
                        : <span>{postponePreviewError || 'Choose a new date to preview the schedule.'}</span>}
                    </div>
                    {postponePreviewError && <p role="alert" style={{ margin: 0, color: '#9B463E', fontSize: 11 }}>{postponePreviewError}</p>}
                    {postponeConflictMessages.length > 0 && <div role="status" style={{ display: 'grid', gap: 3, margin: 0, color: '#9B463E', fontSize: 11 }}>
                      <strong>Conflicts to review; payments will remain separate:</strong>
                      {postponeConflictMessages.map((message, index) => <span key={`${index}-${message}`}>{message}</span>)}
                    </div>}
                    {postponeScheduleChanged && <p style={{ margin: 0, fontSize: 11 }}>
                      Save Payment Setup changes before postponing so the saved frequency is used.
                    </p>}
                    {postponeMessage && <p role={postponeMessage.startsWith('Unable to postpone') ? 'alert' : 'status'}
                      style={{ margin: 0, fontSize: 11 }}>{postponeMessage}</p>}
                    <button type="button" className="theme-secondary-action"
                      disabled={!postponePreview?.changes.length || postponeScheduleChanged}
                      onClick={confirmPostponement}
                      style={{ ...inputStyle, minHeight: 40, color: '#79502A', fontWeight: 'bold', cursor: 'pointer' }}>
                      Confirm Postponement
                    </button>
                    {postponementBalanceWarning && <p role="status" style={{ margin: 0, color: '#9B463E', fontSize: 11 }}>{postponementBalanceWarning}</p>}
                  </> : <p role={postponementBlockReason ? 'status' : undefined} style={{ margin: 0, fontSize: 11 }}>
                    {postponementBlockReason || 'There are no unpaid installments available to postpone.'}
                  </p>}
                </div>
              </details>}
              {isPlanForm && <>
                {(!editingDebt || !preservePlanRows) && <>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
                  <label style={formLabel}>Number of payments
                    <input aria-label="Number of payments" type="number" min="1" max="600" value={planTerms.count} style={inputStyle}
                      onChange={event => setPlanTerms({ ...planTerms, count: event.target.value })} />
                  </label>
                  <label style={formLabel}>First payment date
                    <input aria-label="First payment date" type={scannedYearRows ? 'text' : 'date'}
                      value={scannedYearRows ? `${scannedYearRows[0].scannedDate} (year needed)` : planTerms.firstDate}
                      readOnly={Boolean(scannedYearRows)} style={inputStyle}
                      onChange={event => {
                        const firstDate = event.target.value
                        setPlanTerms({ ...planTerms, firstDate })
                        if (preservePlanRows && planTerms.frequency === 'monthly') {
                          const rows = resolveScannedMonthlyDates(formValues.paymentSchedule?.installments ?? [], firstDate)
                          if (rows) changeNewPlanRows(rows)
                        }
                      }} />
                  </label>
                </div>
                {scannedYearRows && <label style={formLabel}>Year of first payment
                  <input aria-label="Year of first payment" type="text" inputMode="numeric" pattern="[0-9]{4}" maxLength={4}
                    placeholder="YYYY" style={inputStyle} onChange={event => {
                      const year = event.target.value
                      if (year.length !== 4) return
                      const rows = resolveScannedPaymentYear(scannedYearRows, year)
                      if (!rows) {
                        setFormError('This year does not give valid dates for the scanned monthly timeline. Review the scanned dates.')
                        return
                      }
                      setFormError('')
                      setPlanTerms(current => ({ ...current, firstDate: rows[0].dueDate }))
                      changeNewPlanRows(rows)
                    }} />
                  <span style={{ fontSize: 11 }}>Confirm only the year of {scannedYearRows[0].scannedDate}. All scanned months, days, and amounts are kept.</span>
                </label>}
                <label style={formLabel}>Frequency
                  <select aria-label="Generated schedule frequency" value={planTerms.frequency} style={inputStyle}
                    onChange={event => setPlanTerms({ ...planTerms, frequency: event.target.value })}>
                    <option value="">Choose frequency</option>
                    {PAYMENT_FREQUENCY_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </label>
                </>}
                <PaymentPlanFields rows={formSchedule?.installments ?? []} onChange={changeNewPlanRows}
                  paymentHistory={formValues.paymentHistory} hasBillHistory={Boolean(editingDebtBill?.paymentHistory?.length)}
                  fieldStyle={inputStyle} labelStyle={formLabel} balance={formBalance} allowGenerate={false}
                  awaitingYear={Boolean(scannedYearRows)} />
                {statementReview?.requiresPlanReview && <label style={formLabel}>
                  <span>Unmarked installments are treated as unpaid. A checkout offer may not be an active loan; no payments are inferred from dates.</span>
                  <span><input type="checkbox" checked={planReviewConfirmed}
                    onChange={event => setPlanReviewConfirmed(event.target.checked)} />
                    I confirmed this plan is active and reviewed the payment statuses.</span>
                </label>}
              </>}
              {!isPlanForm && <DebtScheduleFields value={formSchedule} nextDate={formValues.nextPaymentDue}
                remainingInstallments={remainingInstallments}
                nextPayment={formScheduleStatus} error={schedulePreviewError}
                onChange={paymentSchedule => {
                  if (editingDebt?.paymentSchedule?.totalInstallments != null
                    && (editingDebt.paymentHistory.length || editingDebtBill?.paymentHistory?.length)) {
                    setFormError('This saved installment schedule has payment or skip history and is kept to protect its links. You can still edit the debt details and next payment due date.')
                    return
                  }
                  setFormError('')
                  setFormValues({ ...formValues, paymentSchedule })
                }}
                fieldStyle={inputStyle} labelStyle={formLabel} />}
              {formSchedule?.kind !== 'payment-plan' && <label style={formLabel}>Next Payment Due
                <input
                  aria-label="Next Payment Due"
                  type="date"
                  value={formValues.nextPaymentDue}
                  onChange={event => {
                    let next
                    try {
                      if (editingDebt && formValues.paymentHistory.length && formSchedule) {
                        const paymentSchedule = scheduleFromForm(formSchedule, formValues.nextPaymentDue)
                        validatePaymentSchedule(paymentSchedule)
                        next = getDebtScheduleStatus({ ...formValues, paymentSchedule }, bills, accountData?.transactions ?? []).nextScheduledDate
                      }
                    } catch (error) { setFormError(error.message); return }
                    setFormValues({ ...formValues, nextPaymentDue: event.target.value,
                      ...(formValues.paymentSchedule ? { paymentSchedule: next && formValues.paymentHistory.length ? {
                        ...formValues.paymentSchedule,
                        dateAdjustments: [...(formValues.paymentSchedule.dateAdjustments ?? []).filter(item => item.scheduledDate !== next), { scheduledDate: next, dueDate: event.target.value }]
                      } : { ...formValues.paymentSchedule, startDate: event.target.value, dueDay: '' } } : {})
                    })
                  }}
                  style={inputStyle}
                />
              </label>}
              {!isPlanForm && <label style={formLabel}>Payment Balance Method
                <select
                  aria-label="Payment balance method"
                  value={formValues.paymentCalculationMethod}
                  onChange={event => {
                    setPaymentMethodWasSelected(true)
                    setFormValues({
                      ...formValues,
                      paymentCalculationMethod: event.target.value
                    })
                  }}
                  style={inputStyle}
                >
                  <option value={DEBT_PAYMENT_CALCULATION_METHODS.PRINCIPAL_ONLY}>
                    Principal-only · full payment reduces balance
                  </option>
                  <option value={DEBT_PAYMENT_CALCULATION_METHODS.MANUAL_PRINCIPAL}>
                    Manual principal · review balance
                  </option>
                </select>
              </label>}
              {formError && <p role="alert" style={{ margin: 0, color: '#9B463E', fontSize: 12 }}>{formError}</p>}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 4 }}>
                  <button type="button" className="theme-secondary-action" onClick={() => setIsFormOpen(false)} style={{ ...inputStyle, minHeight: 44, color: '#79502A', fontWeight: 'bold', cursor: 'pointer' }}>Cancel</button>
                  <button type="submit" className="theme-primary-action" style={{ ...inputStyle, minHeight: 44, border: 'none', background: '#B87522', color: '#FFFFFF', fontWeight: 'bold', cursor: 'pointer' }}>
                    {editingDebtId === null ? isNewPaymentPlan ? 'Add Payment Plan' : 'Add Debt' : 'Save Debt'}
                  </button>
              </div>
              {editingDebt && (
                <button
                  type="button"
                  className="theme-danger-action debt-delete-action"
                  onClick={removeDebt}
                  style={{ border: 0, background: 'transparent', color: '#9B463E', minHeight: 38, cursor: 'pointer' }}
                >Delete Debt</button>
              )}
            </form>
            {editingDebt && (editingDebt.archived || completionStatusByDebt.get(editingDebt.id) === 'Completed') && (
              <div style={{ marginTop: 16, paddingTop: 10, borderTop: '1px solid #E9D6B7' }}>
                <button
                  type="button"
                  onClick={() => setArchived(!editingDebt.archived)}
                  style={{ ...control, minHeight: 38, color: editingDebt.archived ? '#79502A' : '#9B463E', fontSize: 11 }}
                >{editingDebt.archived ? 'Restore Debt' : 'Archive Debt'}</button>
              </div>
            )}
          </section>
        </div>
      )}
    </main>
  )
}