import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createBackupSnapshot, importBackup } from './backupData.js'
import { loadSavedAccountData, saveAccountData, setOccurrenceTransactionCleared } from './accountStorage.js'
import { calculateAccountBalances } from './accountBalances.js'
import { getBillOccurrencesInRange, loadBillData } from './billData.js'
import { createPaymentPlan, createRecurringSchedule, getDebtScheduledPayments, previewDebtPaymentPostponement, scheduleFromForm } from './debtSchedule.js'
import {
  getPostponableDebtPayments,
  getDebtPaymentScheduleConflicts,
  getDebtPostponementBlockReason,
  getRemainingDebtInstallments,
  loadDebts,
  postponeDebtPayment,
  saveDebts,
  setDebtPaymentLinkForTransaction,
  synchronizeDebtBills
} from './debtData.js'

function storage() {
  const data = new Map()
  return {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: key => data.delete(key)
  }
}

function planStore(installments, { transaction = false } = {}) {
  const store = storage()
  saveDebts([{
    id: 1, name: 'Provider plan', type: 'Other', startingBalance: 100, currentBalance: 100,
    interestRate: 0, minimumPayment: 0, accountId: 1, paymentHistory: [],
    paymentSchedule: createPaymentPlan(installments)
  }], store)
  saveAccountData([{ id: 1, name: 'Checking', openingBalance: 500 }], transaction ? [{
    id: 11, accountId: 1, name: 'Provider plan', amount: -installments[0].amount,
    date: installments[0].dueDate, cleared: false
  }] : [], store)
  if (transaction) setDebtPaymentLinkForTransaction(11, 1, { installmentNumber: 1 }, store)
  synchronizeDebtBills(store)
  return store
}

function recurrence(frequency, startDate, daysOfMonth) {
  const formSchedule = {
    ...createRecurringSchedule(frequency, startDate),
    totalInstallments: 3,
    completedInstallments: 0,
    remainingTotal: 75,
    installmentAmount: 25
  }
  const schedule = scheduleFromForm(formSchedule, startDate)
  if (daysOfMonth) schedule.daysOfMonth = daysOfMonth
  return {
    id: 1, name: `${frequency} debt`, type: 'Other', startingBalance: 500, currentBalance: 500,
    minimumPayment: 25, interestRate: 0, paymentHistory: [], paymentSchedule: schedule
  }
}

test('recurring postponements follow weekly, biweekly, monthly, and twice-monthly debt schedules', () => {
  const cases = [
    [recurrence('weekly', '2027-01-01'), '2027-01-01', '2027-01-14', ['2027-01-14', '2027-01-21', '2027-01-28']],
    [recurrence('biweekly', '2027-01-01'), '2027-01-01', '2027-01-14', ['2027-01-14', '2027-01-28', '2027-02-11']],
    [recurrence('monthly', '2027-01-31'), '2027-01-31', '2027-01-31', ['2027-01-31', '2027-02-28', '2027-03-31']],
    [recurrence('monthly', '2028-01-31'), '2028-01-31', '2028-01-31', ['2028-01-31', '2028-02-29', '2028-03-31']],
    [recurrence('twice-monthly', '2027-01-01'), '2027-01-01', '2027-01-14', ['2027-01-14', '2027-01-16', '2027-02-01']]
  ]
  for (const [debt, selected, newDate, expected] of cases) {
    const preview = previewDebtPaymentPostponement(debt, selected, newDate, true)
    assert.deepEqual(preview.rows.slice(0, expected.length).map(row => row.dueDate), expected)
  }
})

test('custom plans preserve individual amounts and their saved intervals when following payments move', () => {
  const debt = {
    ...recurrence('biweekly', '2027-01-01'),
    paymentSchedule: createPaymentPlan([
      { dueDate: '2027-01-01', amount: 25 },
      { dueDate: '2027-01-15', amount: 30 },
      { dueDate: '2027-02-01', amount: 45 }
    ])
  }
  const preview = previewDebtPaymentPostponement(debt, '2027-01-15', '2027-01-20', true)
  assert.deepEqual(preview.rows.map(row => [row.dueDate, row.amount]), [
    ['2027-01-01', 25], ['2027-01-20', 30], ['2027-02-06', 45]
  ])
})

test('postponing the first custom-plan installment shifts every unpaid row by the same offset and preserves amounts', () => {
  const debt = {
    ...recurrence('biweekly', '2026-12-21'),
    currentBalance: 238.49,
    paymentSchedule: createPaymentPlan([
      { dueDate: '2026-12-21', amount: 79.50 },
      { dueDate: '2027-01-06', amount: 79.50 },
      { dueDate: '2027-01-22', amount: 79.49 }
    ])
  }
  const preview = previewDebtPaymentPostponement(debt, '2026-12-21', '2027-01-14', true)
  assert.deepEqual(preview.rows.map(row => [row.dueDate, row.amount]), [
    ['2027-01-14', 79.50],
    ['2027-01-30', 79.50],
    ['2027-02-15', 79.49]
  ])
  assert.deepEqual(preview.changes.map(change => [change.oldDate, change.dueDate, change.amount]), [
    ['2026-12-21', '2027-01-14', 79.50],
    ['2027-01-06', '2027-01-30', 79.50],
    ['2027-01-22', '2027-02-15', 79.49]
  ])

  const selectedOnly = previewDebtPaymentPostponement(debt, '2026-12-21', '2027-01-14', false)
  assert.deepEqual(selectedOnly.changes.map(change => [change.oldDate, change.dueDate, change.amount]), [
    ['2026-12-21', '2027-01-14', 79.50]
  ])
  assert.deepEqual(selectedOnly.rows.map(row => row.dueDate), [
    '2027-01-14', '2027-01-06', '2027-01-22'
  ])
})

test('moving following custom-plan installments is blocked when it would move a completed payment', () => {
  const debt = {
    ...recurrence('biweekly', '2026-12-21'),
    paymentSchedule: createPaymentPlan([
      { dueDate: '2026-12-21', amount: 25 },
      { dueDate: '2027-01-06', amount: 25, paid: true },
      { dueDate: '2027-01-22', amount: 25 }
    ])
  }
  assert.throws(() => previewDebtPaymentPostponement(
    debt, '2026-12-21', '2027-01-14', true, new Map([['2027-01-06', '2027-01-06']])
  ), /Payment 2 cannot be moved while preserving the saved installment intervals/)
})

test('one saved remaining installment previews exactly one payment and preserves its balance', () => {
  const store = storage()
  const formSchedule = {
    ...createRecurringSchedule('monthly', '2027-01-12'),
    totalInstallments: 1,
    completedInstallments: 0,
    remainingTotal: 138.06,
    installmentAmount: 138.06
  }
  const debt = {
    ...recurrence('monthly', '2027-01-12'),
    currentBalance: 138.06,
    paymentSchedule: scheduleFromForm(formSchedule, '2027-01-12')
  }
  saveDebts([debt], store)
  saveAccountData([], [], store)
  const preview = previewDebtPaymentPostponement(debt, '2027-01-12', '2027-01-14', true)
  assert.equal(preview.changes.length, 1)
  assert.deepEqual(preview.rows.map(row => [row.dueDate, row.amount]), [['2027-01-14', 138.06]])
  postponeDebtPayment(1, '2027-01-12', '2027-01-14', true, store)
  assert.equal(loadDebts(store)[0].currentBalance, 138.06)
  assert.equal(getDebtScheduledPayments(loadDebts(store)[0]).length, 1)
})

test('a manually entered remaining count bounds postponement and survives backup without changing amounts or balance', () => {
  const store = storage()
  const formSchedule = {
    ...createRecurringSchedule('monthly', '2027-01-12'),
    totalInstallments: 1,
    completedInstallments: 0,
    remainingTotal: null,
    installmentAmount: null
  }
  const debt = {
    ...recurrence('monthly', '2027-01-12'),
    currentBalance: 138.06,
    minimumPayment: 25,
    paymentSchedule: scheduleFromForm(formSchedule, '2027-01-12')
  }
  saveDebts([debt], store)
  saveAccountData([], [], store)
  const saved = loadDebts(store)[0]
  assert.equal(getRemainingDebtInstallments(saved), 1)
  assert.deepEqual(getDebtScheduledPayments(saved).map(row => [row.dueDate, row.amount]), [
    ['2027-01-12', 25]
  ])
  const preview = previewDebtPaymentPostponement(saved, '2027-01-12', '2027-01-14', true)
  assert.equal(preview.changes.length, 1)
  assert.deepEqual(preview.rows.map(row => row.dueDate), ['2027-01-14'])
  postponeDebtPayment(1, '2027-01-12', '2027-01-14', true, store)
  const postponed = loadDebts(store)[0]
  assert.equal(postponed.currentBalance, 138.06)
  assert.equal(postponed.minimumPayment, 25)
  assert.equal(postponed.paymentSchedule.totalInstallments, 1)
  assert.equal(postponed.paymentSchedule.remainingTotal, null)
  assert.deepEqual(postponed.paymentHistory, [])

  const restored = storage()
  importBackup(JSON.stringify(createBackupSnapshot(store)), restored)
  assert.deepEqual(loadDebts(restored), loadDebts(store))
  assert.equal(getRemainingDebtInstallments(loadDebts(restored)[0]), 1)
})

test('remaining installment count decreases only when its linked transaction is cleared', () => {
  const store = storage()
  const paymentSchedule = scheduleFromForm({
    ...createRecurringSchedule('biweekly', '2027-01-01'),
    totalInstallments: 3,
    completedInstallments: 0,
    remainingTotal: null,
    installmentAmount: null
  }, '2027-01-01')
  saveDebts([{
    ...recurrence('biweekly', '2027-01-01'),
    paymentHistory: [{
      id: 'payment-1', transactionId: 11, total: 25, principal: 25, interest: 0, fees: 0,
      date: '2027-01-01', scheduledDueDate: '2027-01-01', installmentNumber: 1, status: 'scheduled'
    }],
    paymentSchedule
  }], store)
  saveAccountData([{ id: 1, name: 'Checking', openingBalance: 500 }], [{
    id: 11, accountId: 1, name: 'Provider plan', amount: -25, date: '2027-01-01', cleared: false,
    linkedDebtId: 1, linkedDebtPaymentId: 'payment-1'
  }], store)
  const pendingDebt = loadDebts(store)[0]
  assert.equal(getRemainingDebtInstallments(pendingDebt, loadSavedAccountData(store).transactions), 3)
  assert.equal(pendingDebt.currentBalance, 500)
  const legacyCompletedButUncleared = {
    ...pendingDebt,
    paymentHistory: pendingDebt.paymentHistory.map(payment => ({ ...payment, status: 'completed' }))
  }
  assert.equal(getRemainingDebtInstallments(
    legacyCompletedButUncleared,
    loadSavedAccountData(store).transactions
  ), 3)

  setOccurrenceTransactionCleared(11, true, store)
  const clearedDebt = loadDebts(store)[0]
  assert.equal(getRemainingDebtInstallments(clearedDebt, loadSavedAccountData(store).transactions), 2)
  assert.equal(clearedDebt.paymentHistory[0].status, 'completed')

  setOccurrenceTransactionCleared(11, false, store)
  assert.equal(getRemainingDebtInstallments(loadDebts(store)[0], loadSavedAccountData(store).transactions), 3)
})

test('fully paid debts cannot postpone an installment', () => {
  const debt = {
    ...recurrence('monthly', '2027-01-12'),
    currentBalance: 0,
    paymentSchedule: {
      ...recurrence('monthly', '2027-01-12').paymentSchedule,
      totalInstallments: 1,
      completedInstallments: 1,
      remainingTotal: 0
    }
  }
  assert.match(getDebtPostponementBlockReason(debt), /no outstanding balance/)
  assert.deepEqual(getPostponableDebtPayments(debt), [])
  assert.throws(() => previewDebtPaymentPostponement(debt, '2027-01-12', '2027-01-14'), /no outstanding balance/)
})

test('open-ended recurring schedules are blocked instead of inventing hundreds of installments', () => {
  const debt = {
    ...recurrence('monthly', '2027-01-12'),
    paymentSchedule: scheduleFromForm(createRecurringSchedule('monthly', '2027-01-12'), '2027-01-12')
  }
  const explanation = getDebtPostponementBlockReason(debt)
  assert.match(explanation, /does not record how many installments remain/)
  assert.deepEqual(getPostponableDebtPayments(debt), [])
  assert.throws(() => previewDebtPaymentPostponement(debt, '2027-01-12', '2027-01-14'), /does not record how many installments remain/)
})

test('uncleared completed history remains pending and is represented once', () => {
  const debt = {
    ...recurrence('biweekly', '2027-01-01'),
    currentBalance: 50,
    paymentHistory: [{
      id: 'completed-1', transactionId: 11, total: 25, principal: 25, interest: 0, fees: 0,
      date: '2027-01-01', scheduledDueDate: '2027-01-01', installmentNumber: 1, status: 'completed'
    }]
  }
  const transactions = [{
    id: 11, accountId: 1, name: 'Provider plan', amount: -25, date: '2027-01-01',
    cleared: false, linkedDebtId: 1, linkedDebtPaymentId: 'completed-1'
  }]
  const available = getPostponableDebtPayments(debt, transactions)
  assert.deepEqual(available.map(row => row.installmentNumber), [1, 2, 3])
  assert.equal(new Set(available.map(row => row.installmentNumber)).size, 3)
})

test('postponing one installment leaves later dates unchanged and repeated postponements replace the date adjustment', () => {
  const store = planStore([
    { dueDate: '2027-01-01', amount: 25 },
    { dueDate: '2027-01-15', amount: 30 },
    { dueDate: '2027-02-01', amount: 45 }
  ])
  postponeDebtPayment(1, '2027-01-15', '2027-01-20', false, store)
  assert.deepEqual(getDebtScheduledPayments(loadDebts(store)[0]).map(row => row.dueDate), [
    '2027-01-01', '2027-01-20', '2027-02-01'
  ])
  postponeDebtPayment(1, '2027-01-15', '2027-01-25', false, store)
  assert.deepEqual(getDebtScheduledPayments(loadDebts(store)[0]).map(row => row.dueDate), [
    '2027-01-01', '2027-01-25', '2027-02-01'
  ])
})

test('linked uncleared transactions and bill occurrences move without duplication or financial amount changes', () => {
  const store = planStore([
    { dueDate: '2027-01-01', amount: 25 },
    { dueDate: '2027-01-15', amount: 30 },
    { dueDate: '2027-02-01', amount: 45 }
  ], { transaction: true })
  const before = loadSavedAccountData(store).transactions[0]
  assert.equal(calculateAccountBalances(500, [before], 'asc', '2027-01-10').projectedBalance, 500)
  postponeDebtPayment(1, '2027-01-01', '2027-01-14', true, store)
  const after = loadSavedAccountData(store).transactions
  assert.equal(after.length, 1)
  assert.deepEqual({ ...after[0], date: before.date }, before)
  assert.equal(after[0].date, '2027-01-14')
  assert.equal(calculateAccountBalances(500, after, 'asc', '2027-01-10').projectedBalance, 475)
  assert.deepEqual(loadDebts(store)[0].paymentHistory.map(payment =>
    [payment.total, payment.principal, payment.status]), [[25, 25, 'pending']])
  assert.equal(loadDebts(store)[0].currentBalance, 100)
  const bills = loadBillData([], store).bills
  const occurrences = getBillOccurrencesInRange(bills, '2027-01-01', '2027-02-15', after)
  assert.deepEqual(occurrences.map(item => item.dueDate), ['2027-01-14', '2027-01-28', '2027-02-14'])
})

test('postponed pending payment stays linked to its original installment occurrence', () => {
  const store = planStore([
    { dueDate: '2027-01-01', amount: 25 },
    { dueDate: '2027-01-15', amount: 30 },
    { dueDate: '2027-02-01', amount: 45 }
  ], { transaction: true })
  postponeDebtPayment(1, '2027-01-01', '2027-01-14', true, store)
  const transactions = loadSavedAccountData(store).transactions
  const occurrences = getBillOccurrencesInRange(
    loadBillData([], store).bills,
    '2027-01-01',
    '2027-02-15',
    transactions
  )
  const linked = occurrences.filter(item => item.transactionId === 11)
  assert.equal(linked.length, 1)
  assert.deepEqual({
    occurrenceId: linked[0].occurrenceId,
    scheduledDate: linked[0].scheduledDate,
    dueDate: linked[0].dueDate,
    installmentNumber: linked[0].installmentNumber,
    amount: linked[0].amount,
    cleared: linked[0].linkedTransaction.cleared
  }, {
    occurrenceId: 'bill:1:2027-01-01',
    scheduledDate: '2027-01-01',
    dueDate: '2027-01-14',
    installmentNumber: 1,
    amount: 25,
    cleared: false
  })
})

test('cleared payments remain unchanged and cannot be postponed', () => {
  const store = planStore([
    { dueDate: '2027-01-01', amount: 25 },
    { dueDate: '2027-01-15', amount: 30 }
  ], { transaction: true })
  setOccurrenceTransactionCleared(11, true, store)
  const beforeDebt = loadDebts(store)
  const beforeAccounts = loadSavedAccountData(store)
  assert.deepEqual(getPostponableDebtPayments(beforeDebt[0], beforeAccounts.transactions)
    .map(row => row.scheduledDate), ['2027-01-15'])
  assert.throws(() => postponeDebtPayment(1, '2027-01-01', '2027-01-10', true, store), /completed, cleared/)
  assert.deepEqual(loadDebts(store), beforeDebt)
  assert.deepEqual(loadSavedAccountData(store), beforeAccounts)
})

test('shifting following custom-plan payments is blocked when a cleared installment interrupts the saved intervals', () => {
  const store = planStore([
    { dueDate: '2027-01-01', amount: 25 },
    { dueDate: '2027-01-15', amount: 30 },
    { dueDate: '2027-02-01', amount: 45 }
  ], { transaction: true })
  const accountData = loadSavedAccountData(store)
  accountData.transactions.push({
    id: 12, accountId: 1, name: 'Provider plan', amount: -30, date: '2027-01-15', cleared: false
  })
  saveAccountData(accountData.accounts, accountData.transactions, store)
  setDebtPaymentLinkForTransaction(12, 1, { installmentNumber: 2 }, store)
  setOccurrenceTransactionCleared(12, true, store)
  const beforeDebt = loadDebts(store)
  const beforeAccounts = loadSavedAccountData(store)
  const clearedBefore = loadSavedAccountData(store).transactions.find(transaction => transaction.id === 12)
  assert.throws(() => postponeDebtPayment(1, '2027-01-01', '2027-01-14', true, store),
    /Payment 2 cannot be moved while preserving the saved installment intervals/)
  assert.deepEqual(loadDebts(store), beforeDebt)
  assert.deepEqual(loadSavedAccountData(store), beforeAccounts)
  assert.deepEqual(loadSavedAccountData(store).transactions.find(transaction => transaction.id === 12), clearedBefore)
})

test('a postponed installment cannot be moved ahead of a completed payment', () => {
  const store = planStore([
    { dueDate: '2027-01-01', amount: 25 },
    { dueDate: '2027-01-15', amount: 30 }
  ], { transaction: true })
  setOccurrenceTransactionCleared(11, true, store)
  const before = loadDebts(store)
  assert.throws(() => postponeDebtPayment(1, '2027-01-15', '2026-12-30', true, store), /across an already completed payment/)
  assert.deepEqual(loadDebts(store), before)
})

test('date conflicts remain distinct and are reported instead of merged', () => {
  const debt = {
    ...recurrence('monthly', '2027-01-01'),
    paymentSchedule: createPaymentPlan([
      { dueDate: '2027-01-01', amount: 25 },
      { dueDate: '2027-01-10', amount: 30 }
    ])
  }
  const preview = previewDebtPaymentPostponement(debt, '2027-01-01', '2027-01-10', false)
  assert.deepEqual(preview.conflicts, ['2027-01-10'])
  const store = planStore([
    { dueDate: '2027-01-01', amount: 25 },
    { dueDate: '2027-01-10', amount: 30 }
  ])
  const result = postponeDebtPayment(1, '2027-01-01', '2027-01-10', false, store)
  assert.deepEqual(result.conflicts, ['2027-01-10'])
  assert.equal(getBillOccurrencesInRange(loadBillData([], store).bills, '2027-01-10', '2027-01-10').length, 2)
})

test('frequency edits retain confirmed date adjustments and backup import preserves postponements', () => {
  const store = storage()
  const debt = recurrence('weekly', '2027-01-01')
  saveDebts([debt], store)
  saveAccountData([], [], store)
  postponeDebtPayment(1, '2027-01-08', '2027-01-14', true, store)
  const saved = loadDebts(store)[0]
  const changedFrequency = {
    ...saved,
    paymentSchedule: { ...saved.paymentSchedule, frequency: 'biweekly' }
  }
  saveDebts([changedFrequency], store)
  assert.equal(getDebtScheduledPayments(loadDebts(store)[0])[1].dueDate, '2027-01-14')
  const restored = storage()
  importBackup(JSON.stringify(createBackupSnapshot(store)), restored)
  assert.deepEqual(loadDebts(restored), loadDebts(store))
  assert.equal(getDebtScheduledPayments(loadDebts(restored)[0])[1].dueDate, '2027-01-14')
})

test('conflict checks ignore unrelated same-date bills and transactions but report duplicate linked records', () => {
  const debt = { ...recurrence('monthly', '2027-01-01'), billId: 7 }
  const changes = [{ scheduledDate: '2027-01-01', dueDate: '2027-01-14', installmentNumber: 1 }]
  const bills = [
    { id: 7, debtId: 1, name: 'Debt payment', amount: 25, dueDate: '2027-01-14', frequency: 'monthly', paymentHistory: [] },
    { id: 8, name: 'Utilities', amount: 70, dueDate: '2027-01-14', frequency: 'monthly', paymentHistory: [] }
  ]
  const transactions = [
    { id: 11, date: '2027-01-14', name: 'Debt payment', amount: -25, linkedDebtId: 1, linkedDebtPaymentId: 'payment-1' },
    { id: 12, date: '2027-01-14', name: 'Other debt', amount: -20, linkedDebtId: 2, linkedDebtPaymentId: 'payment-2' },
    { id: 13, date: '2027-01-14', name: 'Unrelated purchase', amount: -10 }
  ]
  assert.deepEqual(getDebtPaymentScheduleConflicts(debt, changes, bills, transactions), [])

  const linkedDebt = {
    ...debt,
    paymentHistory: [{
      id: 'payment-1', installmentNumber: 1, scheduledDueDate: '2027-01-01', transactionId: 11
    }]
  }
  const duplicateTransactions = [
    ...transactions,
    { id: 14, date: '2027-01-01', name: 'Duplicate debt payment', amount: -25,
      linkedDebtId: 1, linkedDebtPaymentId: 'payment-1' }
  ]
  assert.deepEqual(getDebtPaymentScheduleConflicts(
    linkedDebt, changes, bills, duplicateTransactions
  ).map(conflict => [conflict.kind, conflict.count]), [
    ['duplicate-transaction', 2]
  ])
  assert.deepEqual(getDebtPaymentScheduleConflicts(
    linkedDebt,
    changes,
    [...bills, { ...bills[0], id: 9 }],
    transactions
  ).map(conflict => [conflict.kind, conflict.count]), [
    ['duplicate-bill', 2]
  ])
})
