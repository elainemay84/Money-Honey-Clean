import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createOccurrenceTransaction, saveAccountData, loadSavedAccountData, setOccurrenceTransactionCleared } from './accountStorage.js'
import { createPaymentPlan, getDebtInstallmentProgress } from './debtSchedule.js'
import { createDebtPayment, loadDebts, saveDebts, setDebtPaymentLinkForTransaction, reviewLegacyScheduledDebtPayment, deleteTransactionWithDebtAccounting, synchronizeDebtBills, recordDebtPaymentFromTransaction } from './debtData.js'
import { getBillOccurrencesInRange, groupBillOccurrencesByUrgency } from './billData.js'
import { auditDebtIntegrity } from './debtIntegrityAudit.js'

function storage() {
  const data = new Map()
  return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, String(value)), removeItem: key => data.delete(key) }
}

function seed() {
  const store = storage()
  const schedule = createPaymentPlan([
    { dueDate: '2098-01-01', amount: 25 }, { dueDate: '2098-02-01', amount: 35 }
  ])
  saveDebts([{ id: 1, name: 'Plan', type: 'Other', startingBalance: 60, currentBalance: 60,
    interestRate: 0, accountId: 1, paymentHistory: [], paymentSchedule: schedule }], store)
  saveAccountData([{ id: 1, name: 'Checking', openingBalance: 200 }], [
    { id: 1, accountId: 1, name: 'Plan', amount: -25, date: '2098-01-01', cleared: false }
  ], store)
  return store
}

test('scheduled installment preserves balance and progress until cleared and reverses exactly once', () => {
  const store = seed()
  setDebtPaymentLinkForTransaction(1, 1, { installmentNumber: 1 }, store)
  let debt = loadDebts(store)[0]
  assert.equal(debt.currentBalance, 60)
  assert.equal(debt.paymentHistory[0].status, 'scheduled')
  assert.deepEqual(getDebtInstallmentProgress(debt), { completed: 0, total: 2, remaining: 2 })
  assert.deepEqual(auditDebtIntegrity([debt], loadSavedAccountData(store).transactions, [], '2097-01-01'), [])
  setOccurrenceTransactionCleared(1, true, store)
  setOccurrenceTransactionCleared(1, true, store)
  debt = loadDebts(store)[0]
  assert.equal(debt.currentBalance, 35)
  assert.equal(debt.paymentHistory[0].status, 'completed')
  assert.equal(getDebtInstallmentProgress(debt).completed, 1)
  setOccurrenceTransactionCleared(1, false, store)
  setOccurrenceTransactionCleared(1, false, store)
  debt = loadDebts(store)[0]
  assert.equal(debt.currentBalance, 60)
  assert.equal(getDebtInstallmentProgress(debt).completed, 0)
  assert.equal(debt.paymentHistory[0].status, 'scheduled')
  assert.equal(loadSavedAccountData(store).transactions[0].date, '2098-01-01')
  deleteTransactionWithDebtAccounting(1, {}, store)
  assert.equal(loadDebts(store)[0].currentBalance, 60)
})

test('scheduled selections remain tied to their installment if the budgeting date changes', () => {
  const store = seed()
  setDebtPaymentLinkForTransaction(1, 1, { installmentNumber: 2 }, store)
  const data = loadSavedAccountData(store)
  data.transactions[0].date = '2098-03-15'
  saveAccountData(data.accounts, data.transactions, store)
  setDebtPaymentLinkForTransaction(1, 1, { installmentNumber: 2 }, store)
  const debt = loadDebts(store)[0]
  assert.equal(debt.paymentHistory[0].scheduledDueDate, '2098-02-01')
  assert.equal(debt.paymentHistory[0].date, '2098-03-15')
  assert.deepEqual(debt.paymentSchedule.installments.map(row => [row.dueDate, row.amount]), [
    ['2098-01-01', 25], ['2098-02-01', 35]
  ])
})

test('legacy future payment requires explicit confirmation before its principal is restored', () => {
  const store = seed()
  let debt = loadDebts(store)[0]
  debt.currentBalance = 35
  debt.paymentHistory = [{ id: 'legacy', transactionId: 1, date: '2098-01-01', total: 25, principal: 25,
    installmentNumber: 1, scheduledDueDate: '2098-01-01' }]
  saveDebts([debt], store)
  const data = loadSavedAccountData(store)
  Object.assign(data.transactions[0], { linkedDebtId: 1, linkedDebtPaymentId: 'legacy', transactionType: 'debt-payment' })
  saveAccountData(data.accounts, data.transactions, store)
  const result = auditDebtIntegrity([debt], data.transactions, [], '2097-01-01')
  assert.ok(result[0].issues.some(issue => issue.type === 'Scheduled payment needs balance review'))
  assert.equal(loadDebts(store)[0].currentBalance, 35)
  reviewLegacyScheduledDebtPayment(1, store)
  debt = loadDebts(store)[0]
  assert.equal(debt.currentBalance, 60)
  assert.equal(debt.paymentHistory[0].status, 'scheduled')
  assert.throws(() => reviewLegacyScheduledDebtPayment(1, store), /already changed/)
  setOccurrenceTransactionCleared(1, true, store)
  assert.equal(loadDebts(store)[0].currentBalance, 35)
})

test('balance differences remain visible for scheduled payments', () => {
  const store = seed()
  setDebtPaymentLinkForTransaction(1, 1, { installmentNumber: 1 }, store)
  const debt = loadDebts(store)[0]
  debt.currentBalance = 59
  const result = auditDebtIntegrity([debt], loadSavedAccountData(store).transactions, [], '2097-01-01')
  assert.deepEqual(result[0].issues.map(issue => issue.type), ['Balance comparison needs review'])
})

test('a future bill payment stays unpaid until its transaction is cleared', () => {
  const store = seed()
  saveAccountData([{ id: 1, name: 'Checking', openingBalance: 200 }], [], store)
  const { bills } = synchronizeDebtBills(store)
  const occurrence = getBillOccurrencesInRange(bills, '2098-01-01', '2098-01-31')[0]
  const { transaction } = createOccurrenceTransaction('out', occurrence, occurrence.dueDate, store)
  recordDebtPaymentFromTransaction(1, transaction.id, {
    billOccurrenceId: occurrence.occurrenceId, scheduledDueDate: occurrence.scheduledDate
  }, store)
  let debt = loadDebts(store)[0]
  assert.equal(debt.currentBalance, 60)
  assert.equal(debt.paymentHistory[0].status, 'scheduled')
  let current = getBillOccurrencesInRange(bills, '2098-01-01', '2098-01-31', loadSavedAccountData(store).transactions)[0]
  assert.equal(current.paid, false)
  assert.equal(current.scheduled, true)
  assert.equal(groupBillOccurrencesByUrgency([current], { today: '2097-01-01' })
    .flatMap(group => group.visibleOccurrences).length, 0)
  assert.deepEqual(groupBillOccurrencesByUrgency([current], {
    today: '2097-01-01',
    showCompleted: true
  }).flatMap(group => group.visibleOccurrences).map(item => item.scheduled), [true])
  setOccurrenceTransactionCleared(transaction.id, true, store)
  debt = loadDebts(store)[0]
  current = getBillOccurrencesInRange(bills, '2098-01-01', '2098-01-31', loadSavedAccountData(store).transactions)[0]
  assert.equal(debt.currentBalance, 35)
  assert.equal(current.paid, true)
  assert.equal(current.scheduled, false)
  setOccurrenceTransactionCleared(transaction.id, false, store)
  assert.equal(loadDebts(store)[0].currentBalance, 60)
  current = getBillOccurrencesInRange(bills, '2098-01-01', '2098-01-31', loadSavedAccountData(store).transactions)[0]
  assert.equal(current.paid, false)
  assert.equal(current.scheduled, true)
  deleteTransactionWithDebtAccounting(transaction.id, {}, store)
  current = getBillOccurrencesInRange(bills, '2098-01-01', '2098-01-31', loadSavedAccountData(store).transactions)[0]
  assert.equal(current.paid, false)
  assert.equal(current.scheduled, false)
  assert.equal(groupBillOccurrencesByUrgency([current], { today: '2097-01-01' })
    .flatMap(group => group.visibleOccurrences).length, 1)
})

test('failed installment reassignment rolls back both records', () => {
  const store = seed()
  setDebtPaymentLinkForTransaction(1, 1, { installmentNumber: 1 }, store)
  const beforeDebt = loadDebts(store)
  const beforeAccounts = loadSavedAccountData(store)
  const set = store.setItem
  let fail = true
  store.setItem = (key, value) => {
    if (fail && key === 'money-honey-debts') {
      fail = false
      throw new Error('Storage unavailable')
    }
    set(key, value)
  }
  assert.throws(() => setDebtPaymentLinkForTransaction(1, 1, { installmentNumber: 2 }, store), /Storage unavailable/)
  assert.deepEqual(loadDebts(store), beforeDebt)
  assert.deepEqual(loadSavedAccountData(store), beforeAccounts)
})

test('one future completed installment produces one future-payment warning', () => {
  const store = seed()
  setDebtPaymentLinkForTransaction(1, 1, { installmentNumber: 1 }, store)
  setOccurrenceTransactionCleared(1, true, store)
  const results = auditDebtIntegrity(loadDebts(store), loadSavedAccountData(store).transactions, [], '2097-01-01')
  assert.equal(results[0].issues.filter(issue => issue.type.startsWith('Future ')).length, 1)
})

test('successive scheduled debt payments reserve different installments', () => {
  for (const withBill of [false, true]) {
    const store = seed()
    saveAccountData([{ id: 1, name: 'Checking', openingBalance: 200 }], [], store)
    if (withBill) synchronizeDebtBills(store)
    createDebtPayment(1, 'first', { total: 25, principal: 25, accountId: 1, date: '2098-01-01' }, store)
    createDebtPayment(1, 'second', { total: 35, principal: 35, accountId: 1, date: '2098-02-01' }, store)
    const debt = loadDebts(store)[0]
    assert.equal(debt.currentBalance, 60)
    assert.deepEqual(debt.paymentHistory.map(payment => payment.installmentNumber), [1, 2])
    assert.deepEqual(debt.paymentHistory.map(payment => payment.status), ['scheduled', 'scheduled'])
  }
})

test('clearing one scheduled debt does not affect a second debt with the same provider', () => {
  const store = seed()
  const first = loadDebts(store)[0]
  first.provider = 'Shared provider'
  const second = { ...structuredClone(first), id: 2, name: 'Other plan', paymentHistory: [] }
  saveDebts([first, second], store)
  const data = loadSavedAccountData(store)
  data.transactions.push({ id: 2, accountId: 1, name: 'Other plan', amount: -25, date: '2098-01-01', cleared: false })
  saveAccountData(data.accounts, data.transactions, store)
  setDebtPaymentLinkForTransaction(1, 1, { installmentNumber: 1 }, store)
  setDebtPaymentLinkForTransaction(2, 2, { installmentNumber: 1 }, store)
  const otherBefore = structuredClone(loadDebts(store)[1])
  setOccurrenceTransactionCleared(1, true, store)
  assert.equal(loadDebts(store)[0].currentBalance, 35)
  assert.deepEqual(loadDebts(store)[1], otherBefore)
  assert.equal(loadSavedAccountData(store).transactions[1].cleared, false)
})

test('another transaction cannot claim an installment already reserved by a payment', () => {
  for (const completed of [false, true]) {
    const store = seed()
    const data = loadSavedAccountData(store)
    data.transactions.push({ id: 2, accountId: 1, name: 'Another payment', amount: -25,
      date: '2098-01-01', cleared: false })
    saveAccountData(data.accounts, data.transactions, store)
    setDebtPaymentLinkForTransaction(1, 1, { installmentNumber: 1 }, store)
    if (completed) setOccurrenceTransactionCleared(1, true, store)
    const debts = loadDebts(store)
    const accounts = loadSavedAccountData(store)
    assert.throws(() => recordDebtPaymentFromTransaction(1, 2, { scheduledDueDate: '2098-01-01' }, store),
      /already has a payment/)
    assert.deepEqual(loadDebts(store), debts)
    assert.deepEqual(loadSavedAccountData(store), accounts)
  }
})
