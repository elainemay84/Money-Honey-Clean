import assert from 'node:assert/strict'
import { test } from 'node:test'
import { calculateAccountBalances } from './accountBalances.js'
import { saveAccountData, loadSavedAccountData, setOccurrenceTransactionCleared } from './accountStorage.js'
import { getBillOccurrencesInRange, getTodayDate, loadBillData, saveBillData } from './billData.js'
import { createPaymentPlan } from './debtSchedule.js'
import { auditDebtIntegrity } from './debtIntegrityAudit.js'
import { createBackupSnapshot, parseBackup, restoreBackup } from './backupData.js'
import {
  DEBT_STORAGE_KEY,
  deleteTransactionWithDebtAccounting,
  getDebtPayoffEstimate,
  getDebtScheduleStatus,
  getVerifiedDebtPayoff,
  isDebtPaidOff,
  loadDebts,
  recordDebtPayoff,
  reconcileDebtPaymentForTransaction,
  reverseDebtPayment,
  saveDebts
} from './debtData.js'

function createStorage() {
  const values = new Map()
  return {
    getItem: key => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key)
  }
}

function seed(storage, { pending = false, previousCompleted = false } = {}) {
  const transactions = []
  const paymentHistory = []
  let currentBalance = 100
  if (pending) {
    transactions.push({
      id: 1, sequence: 1, accountId: 1, name: 'Existing pending payment',
      amount: -20, date: '2026-12-01', cleared: false,
      linkedDebtId: 7, linkedDebtPaymentId: 'existing-pending',
      transactionType: 'debt-payment', debtPaymentStatus: 'pending'
    })
    paymentHistory.push({
      id: 'existing-pending', transactionId: 1, date: '2026-12-01',
      total: 20, principal: 20, interest: 0, fees: 0, status: 'pending'
    })
  }
  if (previousCompleted) {
    transactions.push({
      id: 1, sequence: 1, accountId: 1, name: 'Historical cleared payment',
      amount: -10, date: '2026-11-01', cleared: true,
      linkedDebtId: 7, linkedDebtPaymentId: 'previous-completed',
      transactionType: 'debt-payment', debtPaymentStatus: 'completed'
    })
    paymentHistory.push({
      id: 'previous-completed', transactionId: 1, date: '2026-11-01',
      total: 10, principal: 10, interest: 0, fees: 0, status: 'completed',
      balanceAdjustmentApplied: { amount: 10, balanceBefore: 110, balanceAfter: 100 }
    })
    currentBalance = 100
  }

  saveAccountData([
    { id: 1, name: 'Checking', type: 'Checking', openingBalance: 1000, archived: false },
    { id: 2, name: 'Savings', type: 'Savings', openingBalance: 500, archived: false }
  ], transactions, storage)
  saveDebts([
    {
      id: 7, name: 'Auto loan', type: 'Auto Loan', startingBalance: 120,
      currentBalance, accountId: 1, billId: 11, interestRate: 0,
      paymentSchedule: createPaymentPlan([
        { dueDate: '2027-01-10', amount: 50, installmentNumber: 1 },
        { dueDate: '2027-02-10', amount: 50, installmentNumber: 2 }
      ]),
      paymentHistory
    },
    {
      id: 8, name: 'Unrelated loan', type: 'Other', startingBalance: 40,
      currentBalance: 40, accountId: 2, paymentHistory: []
    }
  ], storage)
  saveBillData({ bills: [
    {
      id: 11, name: 'Auto loan payment', debtId: 7, amount: 50,
      dueDate: '2027-01-10', frequency: 'monthly', accountId: 1,
      active: true, archived: false, paymentHistory: [], occurrenceOverrides: []
    },
    {
      id: 12, name: 'Unrelated bill', amount: 15,
      dueDate: '2027-01-12', frequency: 'monthly', accountId: 2,
      active: true, archived: false, paymentHistory: [], occurrenceOverrides: []
    }
  ] }, storage)
}

function addFuturePending(storage, { paymentId = 'future-pending', transactionId = 2, amount = 20 } = {}) {
  const date = new Date(`${getTodayDate()}T00:00:00.000Z`)
  date.setUTCDate(date.getUTCDate() + 10)
  const futureDate = date.toISOString().slice(0, 10)
  const occurrenceId = `bill:11:${futureDate}`
  const transaction = {
    id: transactionId, sequence: transactionId, accountId: 1, name: 'Scheduled future payment',
    amount: -amount, date: futureDate, cleared: false,
    linkedDebtId: 7, linkedDebtPaymentId: paymentId,
    linkedBillOccurrenceId: occurrenceId, linkedOccurrenceType: 'bill', linkedOccurrenceId: occurrenceId,
    transactionType: 'debt-payment', debtPaymentStatus: 'pending'
  }
  const accountData = loadSavedAccountData(storage)
  saveAccountData(accountData.accounts, [...accountData.transactions, transaction], storage)
  const debts = loadDebts(storage)
  debts.find(debt => debt.id === 7).paymentHistory.push({
    id: paymentId, transactionId, date: futureDate,
    total: amount, principal: amount, interest: 0, fees: 0, status: 'pending',
    scheduledDueDate: futureDate, installmentNumber: 1, billOccurrenceId: occurrenceId
  })
  saveDebts(debts, storage)
  return { transaction, payment: debts.find(debt => debt.id === 7).paymentHistory.at(-1) }
}

function prepareLinkedBillPayoffScenario(storage) {
  seed(storage, { previousCompleted: true })
  const debt = loadDebts(storage)[0]
  debt.currentBalance = 500
  debt.startingBalance = 510
  saveDebts([debt], storage)
  const accountData = loadSavedAccountData(storage)
  accountData.accounts.find(account => account.id === 2).name = 'Bills'
  saveAccountData(accountData.accounts, accountData.transactions, storage)

  const future = addFuturePending(storage, { amount: 100 })
  const updatedAccounts = loadSavedAccountData(storage)
  updatedAccounts.transactions.push(
    { id: 3, sequence: 3, accountId: 1, name: 'Unrelated bill', amount: -15, date: '2026-11-15', cleared: true },
    { id: 4, sequence: 4, accountId: 1, name: 'Income', amount: 25, date: '2026-11-16', cleared: true }
  )
  saveAccountData(updatedAccounts.accounts, updatedAccounts.transactions, storage)

  const billData = loadBillData([], storage)
  const historicalEntry = { dueDate: '2026-11-01', transactionId: 1, paid: true }
  const futureEntry = {
    dueDate: future.transaction.date,
    transactionId: future.transaction.id,
    paid: true
  }
  billData.bills.find(bill => bill.id === 11).paymentHistory = [historicalEntry, futureEntry]
  billData.bills.find(bill => bill.id === 12).paymentHistory = [
    { dueDate: '2026-11-15', transactionId: 3, paid: true }
  ]
  billData.incomes.push({
    id: 13,
    name: 'Unrelated income',
    amount: 25,
    dueDate: '2026-11-16',
    frequency: 'one-time',
    accountId: 1,
    paymentHistory: [{ dueDate: '2026-11-16', transactionId: 4, status: 'received' }]
  })
  saveBillData(billData, storage)
  return { future, historicalEntry, futureEntry }
}

function getLinkedBillPayoffDetails(storage, future) {
  const debt = loadDebts(storage).find(item => item.id === 7)
  const estimate = getDebtPayoffEstimate(debt, loadSavedAccountData(storage).transactions)
  return {
    amount: 500,
    date: getTodayDate(),
    accountId: 2,
    expectedSignature: estimate.signature,
    futurePaymentDecisions: { [future.payment.id]: 'scheduled-not-sent' }
  }
}

function preparePayoffEdit() {
  const storage = createStorage()
  seed(storage)
  recordDebtPayoff(7, { amount: 100, date: '2026-12-10', accountId: 1 }, storage)
  const originalTransactions = structuredClone(loadSavedAccountData(storage).transactions)
  const accountData = structuredClone(loadSavedAccountData(storage))
  const transaction = accountData.transactions[0]
  transaction.amount = -105
  transaction.date = '2026-12-11'
  return {
    storage,
    transaction,
    pending: {
      accountData,
      debts: loadDebts(storage),
      originalTransactions,
      confirmedPayoffDifference: true
    }
  }
}

test('a payoff estimate preserves cleared historical payments without subtracting them again', () => {
  const storage = createStorage()
  seed(storage, { previousCompleted: true })

  const estimate = getDebtPayoffEstimate(loadDebts(storage)[0], loadSavedAccountData(storage).transactions)

  assert.equal(estimate.remainingBalanceCents, 10000)
  assert.deepEqual(estimate.futurePendingPayments, [])
})

test('payoff records one exact Pending transaction and accounts for verified pending principal once', () => {
  const storage = createStorage()
  seed(storage, { pending: true })
  const before = structuredClone(loadSavedAccountData(storage).transactions)
  const estimate = getDebtPayoffEstimate(loadDebts(storage)[0], before)
  assert.equal(estimate.remainingBalanceCents, 8000)

  const result = recordDebtPayoff(7, {
    amount: 80, date: '2026-12-10', accountId: 2,
    expectedSignature: estimate.signature
  }, storage)
  const accountData = loadSavedAccountData(storage)
  const debt = loadDebts(storage)[0]
  const payoffTransaction = accountData.transactions.find(item => item.id === result.transaction.id)

  assert.equal(accountData.transactions.length, 2)
  assert.deepEqual(accountData.transactions[0], before[0])
  assert.equal(payoffTransaction.amount, -80)
  assert.equal(payoffTransaction.cleared, false)
  assert.equal(payoffTransaction.accountId, 2)
  assert.equal(payoffTransaction.linkedDebtId, debt.id)
  assert.equal(payoffTransaction.linkedDebtPaymentId, result.payment.id)
  assert.equal(payoffTransaction.linkedDebtPayoffId, result.payment.payoffId)
  assert.equal(result.payment.payoffDebtId, debt.id)
  assert.equal(result.payment.payoffAccountId, 2)
  assert.equal(result.payment.total, 80)
  assert.equal(result.payment.status, 'pending')
  assert.equal(debt.currentBalance, 0)
  assert.equal(debt.paymentHistory.length, 2)
  assert.ok(getVerifiedDebtPayoff(debt, accountData.transactions))
  assert.equal(isDebtPaidOff(debt, accountData.transactions), false)
  assert.equal(getBillOccurrencesInRange(loadBillData([], storage).bills, '2027-01-01', '2027-02-28', accountData.transactions)
    .filter(item => item.id === 11).length, 0)
  assert.equal(getDebtScheduleStatus(debt, loadBillData([], storage).bills, accountData.transactions).nextDueDate, '')

  assert.throws(() => recordDebtPayoff(7, {
    amount: 80, date: '2026-12-10', accountId: 2
  }, storage), /already recorded/)
})

test('future Pending payments require a sent-status decision and only confirmed unpaid payments are replaced', () => {
  const storage = createStorage()
  seed(storage)
  const original = addFuturePending(storage)
  const beforeBill = structuredClone(loadBillData([], storage).bills.find(item => item.id === 11))
  const debt = loadDebts(storage)[0]
  const transactions = loadSavedAccountData(storage).transactions
  const estimate = getDebtPayoffEstimate(debt, transactions)
  const unpaidEstimate = getDebtPayoffEstimate(debt, transactions, {
    replacedPendingPaymentIds: [original.payment.id]
  })
  assert.equal(estimate.remainingBalanceCents, 8000)
  assert.equal(unpaidEstimate.remainingBalanceCents, 10000)

  assert.throws(() => recordDebtPayoff(7, {
    amount: 100, date: getTodayDate(), accountId: 1,
    expectedSignature: estimate.signature
  }, storage), /Confirm whether each future Pending payment was sent/)

  const payoff = recordDebtPayoff(7, {
    amount: 100, date: getTodayDate(), accountId: 1,
    expectedSignature: estimate.signature,
    futurePaymentDecisions: { [original.payment.id]: 'scheduled-not-sent' }
  }, storage)
  const savedDebt = loadDebts(storage)[0]
  const savedTransactions = loadSavedAccountData(storage).transactions
  const savedBill = loadBillData([], storage).bills.find(item => item.id === 11)
  assert.equal(savedTransactions.length, 1)
  assert.equal(savedTransactions[0].id, payoff.transaction.id)
  assert.equal(savedTransactions[0].amount, -100)
  assert.deepEqual(savedDebt.paymentHistory.map(item => item.id), [payoff.payment.id])
  assert.deepEqual(payoff.payment.payoffDetails.replacedPendingPaymentSnapshots, [{
    payment: original.payment,
    transaction: original.transaction
  }])
  assert.equal(savedBill.scheduleDisposition, 'ended')
  assert.equal(getBillOccurrencesInRange([savedBill], original.transaction.date, original.transaction.date, savedTransactions).length, 0)
  assert.equal(loadDebts(storage).find(item => item.id === 8).currentBalance, 40)
  assert.equal(loadBillData([], storage).bills.find(item => item.id === 12).active, true)
  assert.equal(isDebtPaidOff(savedDebt, savedTransactions), false)

  const backup = createBackupSnapshot(storage)
  const refreshedStorage = createStorage()
  restoreBackup(parseBackup(JSON.stringify(backup), refreshedStorage).backup, refreshedStorage)
  assert.deepEqual(createBackupSnapshot(refreshedStorage).data, backup.data)
  assert.deepEqual(loadDebts(refreshedStorage)[0].paymentHistory.at(-1).payoffDetails.replacedPendingPaymentSnapshots, [{
    payment: original.payment,
    transaction: original.transaction
  }])
  setOccurrenceTransactionCleared(payoff.transaction.id, true, refreshedStorage)
  assert.equal(isDebtPaidOff(loadDebts(refreshedStorage)[0], loadSavedAccountData(refreshedStorage).transactions), true)
  reverseDebtPayment(payoff.payment.id, refreshedStorage)

  const restoredDebt = loadDebts(refreshedStorage)[0]
  const restoredTransactions = loadSavedAccountData(refreshedStorage).transactions
  const restoredBill = loadBillData([], refreshedStorage).bills.find(item => item.id === 11)
  assert.equal(restoredDebt.currentBalance, 100)
  assert.deepEqual(restoredDebt.paymentHistory.find(item => item.id === original.payment.id), original.payment)
  assert.deepEqual(restoredTransactions, [original.transaction])
  assert.deepEqual(restoredBill, beforeBill)
  const accountBalances = calculateAccountBalances(1000, restoredTransactions)
  assert.equal(accountBalances.clearedBalance, 1000)
  assert.equal(accountBalances.projectedBalance, 980)
  assert.equal(accountBalances.unclearedBalance, -20)
  assert.throws(() => reverseDebtPayment(payoff.payment.id, refreshedStorage), /missing or has an ambiguous reference/)
  assert.deepEqual(loadSavedAccountData(refreshedStorage).transactions, [original.transaction])
})

test('a $500 payoff replaces its $100 future payment and clears only that linked Bill reference', () => {
  const storage = createStorage()
  const { future, historicalEntry, futureEntry } = prepareLinkedBillPayoffScenario(storage)
  const billDataBefore = loadBillData([], storage)
  const unrelatedBillBefore = structuredClone(billDataBefore.bills.find(item => item.id === 12))
  const unrelatedIncomeBefore = structuredClone(billDataBefore.incomes.find(item => item.id === 13))
  assert.deepEqual(billDataBefore.bills.find(item => item.id === 11).paymentHistory, [
    historicalEntry,
    futureEntry
  ])
  const details = getLinkedBillPayoffDetails(storage, future)

  assert.equal(details.amount, 500)
  const result = recordDebtPayoff(7, details, storage)
  const accountData = loadSavedAccountData(storage)
  const debt = loadDebts(storage).find(item => item.id === 7)
  const savedBills = loadBillData([], storage)
  const linkedBill = savedBills.bills.find(item => item.id === 11)

  assert.equal(accountData.transactions.find(item => item.id === future.transaction.id), undefined)
  assert.equal(accountData.transactions.find(item => item.id === result.transaction.id).accountId, 2)
  assert.equal(accountData.transactions.find(item => item.id === result.transaction.id).amount, -500)
  assert.deepEqual(debt.paymentHistory.map(item => item.id), ['previous-completed', result.payment.id])
  assert.equal(debt.currentBalance, 0)
  assert.deepEqual(linkedBill.paymentHistory, [historicalEntry])
  assert.equal(linkedBill.scheduleDisposition, 'ended')
  assert.deepEqual(result.payment.payoffDetails.replacedBillPaymentSnapshots, [{
    billId: 11,
    entry: futureEntry
  }])
  assert.deepEqual(savedBills.bills.find(item => item.id === 12), unrelatedBillBefore)
  assert.deepEqual(savedBills.incomes.find(item => item.id === 13), unrelatedIncomeBefore)
  assert.equal(isDebtPaidOff(debt, accountData.transactions), false)
  assert.equal(savedBills.bills.some(bill => bill.paymentHistory?.some(entry =>
    entry.transactionId === future.transaction.id
  )), false)
  assert.equal(savedBills.incomes.some(income => income.paymentHistory?.some(entry =>
    entry.transactionId === future.transaction.id
  )), false)

  const payoffSnapshot = createBackupSnapshot(storage).data
  assert.throws(() => recordDebtPayoff(7, details, storage), /already recorded/)
  assert.deepEqual(createBackupSnapshot(storage).data, payoffSnapshot)

  const refreshedStorage = createStorage()
  restoreBackup(parseBackup(JSON.stringify(createBackupSnapshot(storage)), refreshedStorage).backup, refreshedStorage)
  assert.deepEqual(createBackupSnapshot(refreshedStorage).data, payoffSnapshot)
  assert.deepEqual(loadBillData([], refreshedStorage).bills.find(item => item.id === 11).paymentHistory, [historicalEntry])
  setOccurrenceTransactionCleared(result.transaction.id, true, refreshedStorage)
  assert.equal(isDebtPaidOff(loadDebts(refreshedStorage)[0], loadSavedAccountData(refreshedStorage).transactions), true)
  reverseDebtPayment(result.payment.id, refreshedStorage)
  assert.equal(loadDebts(refreshedStorage).find(item => item.id === 7).currentBalance, 500)
  assert.deepEqual(loadBillData([], refreshedStorage).bills.find(item => item.id === 11).paymentHistory, [
    historicalEntry,
    futureEntry
  ])
  assert.ok(loadSavedAccountData(refreshedStorage).transactions.some(item => item.id === future.transaction.id))
})

test('a failed linked Bill payoff commit rolls all records back and can be retried once', () => {
  const storage = createStorage()
  const { future } = prepareLinkedBillPayoffScenario(storage)
  const before = createBackupSnapshot(storage).data
  const setItem = storage.setItem
  let shouldFail = true
  storage.setItem = (key, value) => {
    if (shouldFail && key === DEBT_STORAGE_KEY) {
      shouldFail = false
      throw new Error('Simulated debt commit failure.')
    }
    setItem(key, value)
  }

  const details = getLinkedBillPayoffDetails(storage, future)
  assert.throws(() => recordDebtPayoff(7, details, storage), /Simulated debt commit failure/)
  assert.deepEqual(createBackupSnapshot(storage).data, before)

  const payoff = recordDebtPayoff(7, details, storage)
  assert.equal(loadSavedAccountData(storage).transactions.filter(item => item.linkedDebtPayoffId).length, 1)
  assert.equal(loadSavedAccountData(storage).transactions.find(item => item.id === future.transaction.id), undefined)
  assert.equal(loadDebts(storage).find(item => item.id === 7).paymentHistory.filter(item => item.payoff).length, 1)
  assert.equal(payoff.transaction.amount, -500)
})

test('future Pending payments confirmed as sent stay active until both payments clear', () => {
  const storage = createStorage()
  seed(storage)
  const original = addFuturePending(storage)
  const estimate = getDebtPayoffEstimate(loadDebts(storage)[0], loadSavedAccountData(storage).transactions)
  const payoff = recordDebtPayoff(7, {
    amount: 80, date: getTodayDate(), accountId: 1,
    expectedSignature: estimate.signature,
    futurePaymentDecisions: { [original.payment.id]: 'sent' }
  }, storage)

  assert.equal(loadSavedAccountData(storage).transactions.length, 2)
  assert.equal(loadDebts(storage)[0].paymentHistory.length, 2)
  assert.equal(isDebtPaidOff(loadDebts(storage)[0], loadSavedAccountData(storage).transactions), false)
  setOccurrenceTransactionCleared(payoff.transaction.id, true, storage)
  assert.equal(isDebtPaidOff(loadDebts(storage)[0], loadSavedAccountData(storage).transactions), false)
  setOccurrenceTransactionCleared(original.transaction.id, true, storage)
  assert.equal(isDebtPaidOff(loadDebts(storage)[0], loadSavedAccountData(storage).transactions), true)
})

test('a payoff edit verifies the original transaction before updating its exact breakdown', () => {
  const { storage, transaction, pending } = preparePayoffEdit()

  reconcileDebtPaymentForTransaction(transaction.id, storage, pending)

  const savedTransaction = loadSavedAccountData(storage).transactions[0]
  const debt = loadDebts(storage)[0]
  const payoff = debt.paymentHistory[0]
  assert.equal(savedTransaction.amount, -105)
  assert.equal(savedTransaction.date, '2026-12-11')
  assert.equal(payoff.total, 105)
  assert.equal(payoff.principal, 100)
  assert.equal(payoff.fees, 5)
  assert.equal(payoff.payoffCredit, 0)
  assert.equal(payoff.payoffDetails.differenceCents, 500)
  assert.ok(getVerifiedDebtPayoff(debt, loadSavedAccountData(storage).transactions))
})

test('a payoff edit rejects a missing original transaction link without saving', () => {
  const { storage, transaction, pending } = preparePayoffEdit()
  const before = loadSavedAccountData(storage)
  const beforeDebts = loadDebts(storage)
  pending.originalTransactions = []

  assert.throws(
    () => reconcileDebtPaymentForTransaction(transaction.id, storage, pending),
    /saved payoff links or breakdown/
  )
  assert.deepEqual(loadSavedAccountData(storage), before)
  assert.deepEqual(loadDebts(storage), beforeDebts)
})

test('a payoff edit rejects duplicate transaction links without saving', () => {
  const { storage, transaction, pending } = preparePayoffEdit()
  const before = loadSavedAccountData(storage)
  const beforeDebts = loadDebts(storage)
  pending.originalTransactions.push({
    ...pending.originalTransactions[0],
    id: 2,
    sequence: 2
  })

  assert.throws(
    () => reconcileDebtPaymentForTransaction(transaction.id, storage, pending),
    /saved payoff links or breakdown/
  )
  assert.deepEqual(loadSavedAccountData(storage), before)
  assert.deepEqual(loadDebts(storage), beforeDebts)
})

test('a payoff edit rejects a mismatched original transaction without saving', () => {
  for (const change of [
    transaction => { transaction.linkedDebtId = 8 },
    transaction => { transaction.linkedDebtPaymentId = 'different-payment' },
    transaction => { transaction.amount = -101 }
  ]) {
    const { storage, transaction, pending } = preparePayoffEdit()
    const before = loadSavedAccountData(storage)
    const beforeDebts = loadDebts(storage)
    change(pending.originalTransactions[0])

    assert.throws(
      () => reconcileDebtPaymentForTransaction(transaction.id, storage, pending),
      /saved payoff links or breakdown/
    )
    assert.deepEqual(loadSavedAccountData(storage), before)
    assert.deepEqual(loadDebts(storage), beforeDebts)
  }
})

test('a payoff edit rejects missing or mismatched proposed links without saving', () => {
  for (const change of [
    transaction => { delete transaction.linkedDebtPaymentId },
    transaction => { transaction.linkedDebtPayoffId = 'different-payoff' },
    transaction => { transaction.accountId = 2 }
  ]) {
    const { storage, transaction, pending } = preparePayoffEdit()
    const before = loadSavedAccountData(storage)
    const beforeDebts = loadDebts(storage)
    change(transaction)

    assert.throws(
      () => reconcileDebtPaymentForTransaction(transaction.id, storage, pending),
      /payoff/
    )
    assert.deepEqual(loadSavedAccountData(storage), before)
    assert.deepEqual(loadDebts(storage), beforeDebts)
  }
})

test('existing pending payments clear and uncleared normally without adjusting the zeroed debt twice', () => {
  const storage = createStorage()
  seed(storage, { pending: true })
  const estimate = getDebtPayoffEstimate(loadDebts(storage)[0], loadSavedAccountData(storage).transactions)
  const payoff = recordDebtPayoff(7, {
    amount: 80, date: '2026-12-10', accountId: 1,
    expectedSignature: estimate.signature
  }, storage)

  setOccurrenceTransactionCleared(1, true, storage)
  assert.equal(loadDebts(storage)[0].currentBalance, 0)
  assert.equal(loadDebts(storage)[0].paymentHistory.find(item => item.id === 'existing-pending').status, 'completed')
  let balance = calculateAccountBalances(1000, loadSavedAccountData(storage).transactions)
  assert.equal(balance.clearedBalance, 980)
  assert.equal(balance.projectedBalance, 900)

  setOccurrenceTransactionCleared(payoff.transaction.id, true, storage)
  assert.equal(loadDebts(storage)[0].currentBalance, 0)
  assert.equal(isDebtPaidOff(loadDebts(storage)[0], loadSavedAccountData(storage).transactions), true)
  setOccurrenceTransactionCleared(1, false, storage)
  assert.equal(loadDebts(storage)[0].currentBalance, 0)
  assert.equal(isDebtPaidOff(loadDebts(storage)[0], loadSavedAccountData(storage).transactions), false)
  balance = calculateAccountBalances(1000, loadSavedAccountData(storage).transactions)
  assert.equal(balance.clearedBalance, 920)
  assert.equal(balance.projectedBalance, 900)
  setOccurrenceTransactionCleared(1, true, storage)
  setOccurrenceTransactionCleared(payoff.transaction.id, false, storage)
  assert.equal(loadDebts(storage)[0].currentBalance, 0)
  assert.equal(isDebtPaidOff(loadDebts(storage)[0], loadSavedAccountData(storage).transactions), false)
  reverseDebtPayment(payoff.payment.id, storage)
  assert.equal(loadDebts(storage)[0].currentBalance, 80)
  assert.equal(loadDebts(storage)[0].paymentHistory.find(item => item.id === 'existing-pending').status, 'completed')
  assert.equal(loadSavedAccountData(storage).transactions.length, 1)
})

test('fees and credits remain in one payoff record and require difference confirmation', () => {
  for (const [amount, expected] of [
    [105, { principal: 100, fees: 5, payoffCredit: 0 }],
    [95, { principal: 95, fees: 0, payoffCredit: 5 }]
  ]) {
    const storage = createStorage()
    seed(storage)
    assert.throws(() => recordDebtPayoff(7, {
      amount, date: '2026-12-10', accountId: 1
    }, storage), /Confirm the lender payoff difference/)
    const result = recordDebtPayoff(7, {
      amount, date: '2026-12-10', accountId: 1, confirmedDifference: true
    }, storage)
    const accountData = loadSavedAccountData(storage)
    const debt = loadDebts(storage)[0]
    assert.equal(accountData.transactions.length, 1)
    assert.equal(accountData.transactions[0].amount, -amount)
    assert.equal(result.payment.total, amount)
    assert.equal(result.payment.principal, expected.principal)
    assert.equal(result.payment.fees, expected.fees)
    assert.equal(result.payment.payoffCredit, expected.payoffCredit)
    assert.ok(getVerifiedDebtPayoff(debt, accountData.transactions))
    assert.equal(auditDebtIntegrity([debt], accountData.transactions, loadBillData([], storage).bills, '2026-12-10')
      .flatMap(item => item.issues).some(issue => issue.type === 'Payment allocation exceeds amount'), false)
  }
})

test('reversing a payoff restores balance and bill/debt schedules without duplicating history', () => {
  const storage = createStorage()
  seed(storage, { previousCompleted: true })
  const beforeSchedule = structuredClone(loadDebts(storage)[0].paymentSchedule)
  const beforeBill = structuredClone(loadBillData([], storage).bills.find(item => item.id === 11))
  const result = recordDebtPayoff(7, {
    amount: 100, date: '2026-12-10', accountId: 1
  }, storage)
  setOccurrenceTransactionCleared(result.transaction.id, true, storage)

  reverseDebtPayment(result.payment.id, storage)
  const debt = loadDebts(storage)[0]
  const transactions = loadSavedAccountData(storage).transactions
  const bill = loadBillData([], storage).bills.find(item => item.id === 11)
  assert.equal(debt.currentBalance, 100)
  assert.deepEqual(debt.paymentSchedule, beforeSchedule)
  assert.deepEqual(bill, beforeBill)
  assert.equal(debt.paymentHistory.find(item => item.id === 'previous-completed').status, 'completed')
  assert.ok(debt.paymentHistory.find(item => item.id === result.payment.id).reversedAt)
  assert.equal(transactions.length, 1)
  assert.equal(transactions[0].id, 1)
  assert.equal(getBillOccurrencesInRange([bill], '2027-01-01', '2027-02-28', transactions).length, 2)
  assert.equal(loadDebts(storage).find(item => item.id === 8).currentBalance, 40)
  assert.equal(loadBillData([], storage).bills.find(item => item.id === 12).active, true)
})

test('deleting a Pending payoff restores the baseline and cancellation marker only for its linked bill', () => {
  const storage = createStorage()
  seed(storage)
  const result = recordDebtPayoff(7, {
    amount: 100, date: '2026-12-10', accountId: 1
  }, storage)
  const endedBill = loadBillData([], storage).bills.find(item => item.id === 11)
  assert.equal(endedBill.scheduleDisposition, 'ended')

  deleteTransactionWithDebtAccounting(result.transaction.id, {}, storage)
  const debt = loadDebts(storage)[0]
  const bill = loadBillData([], storage).bills.find(item => item.id === 11)
  assert.equal(debt.currentBalance, 100)
  assert.equal(debt.paymentHistory.length, 1)
  assert.ok(debt.paymentHistory[0].reversedAt)
  assert.equal(loadSavedAccountData(storage).transactions.length, 0)
  assert.equal(bill.scheduleDisposition, undefined)
  assert.equal(bill.active, true)
  assert.equal(bill.payoffCancelledBy, undefined)
  assert.equal(loadBillData([], storage).bills.find(item => item.id === 12).active, true)
})
