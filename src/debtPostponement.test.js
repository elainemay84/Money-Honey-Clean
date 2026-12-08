import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createBackupSnapshot, importBackup } from './backupData.js'
import { loadSavedAccountData, saveAccountData, setOccurrenceTransactionCleared } from './accountStorage.js'
import { calculateAccountBalances } from './accountBalances.js'
import { getBillOccurrencesInRange, loadBillData } from './billData.js'
import { createPaymentPlan, createRecurringSchedule, getDebtScheduledPayments, previewDebtPaymentPostponement, scheduleFromForm } from './debtSchedule.js'
import {
  getPostponableDebtPayments,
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
  const schedule = scheduleFromForm(createRecurringSchedule(frequency, startDate), startDate)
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
    [payment.total, payment.principal, payment.status]), [[25, 25, 'scheduled']])
  assert.equal(loadDebts(store)[0].currentBalance, 100)
  const bills = loadBillData([], store).bills
  const occurrences = getBillOccurrencesInRange(bills, '2027-01-01', '2027-02-15', after)
  assert.deepEqual(occurrences.map(item => item.dueDate), ['2027-01-14', '2027-01-28', '2027-02-14'])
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

test('shifting later payments preserves a cleared installment and its linked transaction', () => {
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
  const clearedBefore = loadSavedAccountData(store).transactions.find(transaction => transaction.id === 12)
  postponeDebtPayment(1, '2027-01-01', '2027-01-14', true, store)
  const transactions = loadSavedAccountData(store).transactions
  assert.deepEqual(transactions.find(transaction => transaction.id === 12), clearedBefore)
  assert.equal(transactions.find(transaction => transaction.id === 11).date, '2027-01-14')
  assert.deepEqual(getDebtScheduledPayments(loadDebts(store)[0]).map(row => row.dueDate), [
    '2027-01-14', '2027-01-15', '2027-02-14'
  ])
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
    paymentSchedule: {
      ...scheduleFromForm(createRecurringSchedule('biweekly', '2027-01-01'), '2027-01-01'),
      dateAdjustments: saved.paymentSchedule.dateAdjustments
    }
  }
  saveDebts([changedFrequency], store)
  assert.equal(getDebtScheduledPayments(loadDebts(store)[0])[1].dueDate, '2027-01-14')
  const restored = storage()
  importBackup(JSON.stringify(createBackupSnapshot(store)), restored)
  assert.deepEqual(loadDebts(restored), loadDebts(store))
  assert.equal(getDebtScheduledPayments(loadDebts(restored)[0])[1].dueDate, '2027-01-14')
})
