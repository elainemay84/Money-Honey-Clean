import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createOccurrenceTransaction, saveAccountData, loadSavedAccountData, setOccurrenceTransactionCleared } from './accountStorage.js'
import { createPaymentPlan, getDebtInstallmentProgress } from './debtSchedule.js'
import { createDebtPayment, loadDebts, saveDebts, setDebtPaymentLinkForTransaction, reviewLegacyScheduledDebtPayment, deleteTransactionWithDebtAccounting, synchronizeDebtBills, recordDebtPaymentFromTransaction } from './debtData.js'
import { getBillOccurrencesInRange, groupBillOccurrencesByUrgency, loadBillData, saveBillData } from './billData.js'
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

test('linked uncleared installment is pending until cleared and reverses exactly once', () => {
  const store = seed()
  setDebtPaymentLinkForTransaction(1, 1, { installmentNumber: 1 }, store)
  let debt = loadDebts(store)[0]
  let transaction = loadSavedAccountData(store).transactions[0]
  assert.equal(debt.currentBalance, 60)
  assert.equal(transaction.cleared, false)
  assert.equal(debt.paymentHistory[0].status, 'pending')
  assert.deepEqual(getDebtInstallmentProgress(debt, [transaction]), { completed: 0, total: 2, remaining: 2 })
  assert.deepEqual(auditDebtIntegrity([debt], loadSavedAccountData(store).transactions, [], '2097-01-01'), [])
  setOccurrenceTransactionCleared(1, true, store)
  setOccurrenceTransactionCleared(1, true, store)
  debt = loadDebts(store)[0]
  transaction = loadSavedAccountData(store).transactions[0]
  assert.equal(debt.currentBalance, 35)
  assert.equal(transaction.cleared, true)
  assert.equal(debt.paymentHistory[0].status, 'completed')
  assert.deepEqual(getDebtInstallmentProgress(debt, [transaction]), { completed: 1, total: 2, remaining: 1 })
  setOccurrenceTransactionCleared(1, false, store)
  setOccurrenceTransactionCleared(1, false, store)
  debt = loadDebts(store)[0]
  transaction = loadSavedAccountData(store).transactions[0]
  assert.equal(debt.currentBalance, 60)
  assert.equal(transaction.cleared, false)
  assert.deepEqual(getDebtInstallmentProgress(debt, [transaction]), { completed: 0, total: 2, remaining: 2 })
  assert.equal(debt.paymentHistory[0].status, 'pending')
  assert.equal(transaction.date, '2098-01-01')
  deleteTransactionWithDebtAccounting(1, {}, store)
  assert.equal(loadDebts(store)[0].currentBalance, 60)
})

test('installments with no initiated payment or linked transaction remain scheduled', () => {
  const store = seed()
  saveAccountData([{ id: 1, name: 'Checking', openingBalance: 200 }], [], store)
  const debt = loadDebts(store)[0]
  assert.deepEqual(debt.paymentHistory, [])
  assert.deepEqual(debt.paymentSchedule.installments.map(row => row.paid), [false, false])
  assert.deepEqual(getDebtInstallmentProgress(debt, loadSavedAccountData(store).transactions), {
    completed: 0, total: 2, remaining: 2
  })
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
  assert.equal(debt.paymentHistory[0].status, 'pending')
  assert.equal(loadSavedAccountData(store).transactions[0].cleared, false)
  assert.deepEqual(getDebtInstallmentProgress(debt, loadSavedAccountData(store).transactions), {
    completed: 0, total: 2, remaining: 2
  })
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
  assert.equal(loadSavedAccountData(store).transactions.find(item => item.id === transaction.id).cleared, false)
  assert.equal(debt.paymentHistory[0].status, 'pending')
  assert.deepEqual(getDebtInstallmentProgress(debt, loadSavedAccountData(store).transactions), {
    completed: 0, total: 2, remaining: 2
  })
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
  assert.equal(loadSavedAccountData(store).transactions.find(item => item.id === transaction.id).cleared, true)
  assert.equal(debt.currentBalance, 35)
  assert.equal(debt.paymentHistory[0].status, 'completed')
  assert.deepEqual(getDebtInstallmentProgress(debt, loadSavedAccountData(store).transactions), {
    completed: 1, total: 2, remaining: 1
  })
  assert.equal(current.paid, true)
  assert.equal(current.scheduled, false)
  setOccurrenceTransactionCleared(transaction.id, false, store)
  debt = loadDebts(store)[0]
  assert.equal(debt.currentBalance, 60)
  assert.equal(debt.paymentHistory[0].status, 'pending')
  assert.equal(loadSavedAccountData(store).transactions.find(item => item.id === transaction.id).cleared, false)
  assert.deepEqual(getDebtInstallmentProgress(debt, loadSavedAccountData(store).transactions), {
    completed: 0, total: 2, remaining: 2
  })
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

test('marking a debt bill paid keeps its linked transaction uncleared and payment pending', () => {
  const store = seed()
  saveAccountData([{ id: 1, name: 'Checking', openingBalance: 200 }], [], store)
  const { bills } = synchronizeDebtBills(store)
  const occurrence = getBillOccurrencesInRange(bills, '2098-01-01', '2098-01-31')[0]
  const { transaction } = createOccurrenceTransaction('out', occurrence, occurrence.dueDate, store)
  const paymentOptions = {
    date: occurrence.dueDate,
    principal: null,
    interest: 0,
    fees: 0,
    automaticPrincipal: true,
    scheduledDueDate: occurrence.scheduledDate,
    billOccurrenceId: occurrence.occurrenceId
  }
  recordDebtPaymentFromTransaction(1, transaction.id, paymentOptions, store)

  const savedBills = loadBillData([], store)
  const bill = savedBills.bills.find(item => item.id === occurrence.id)
  saveBillData({
    bills: savedBills.bills.map(item => item.id === bill.id ? {
      ...item,
      paymentHistory: [...(item.paymentHistory ?? []), {
        dueDate: occurrence.scheduledDate,
        actualDate: occurrence.dueDate,
        transactionId: transaction.id,
        paid: true
      }]
    } : item),
    incomes: savedBills.incomes
  }, store)

  const linkedTransaction = loadSavedAccountData(store).transactions.find(item => item.id === transaction.id)
  const debt = loadDebts(store)[0]
  const paidOccurrence = getBillOccurrencesInRange(
    loadBillData([], store).bills,
    occurrence.scheduledDate,
    occurrence.scheduledDate,
    loadSavedAccountData(store).transactions
  )[0]
  assert.equal(paidOccurrence.paid, true)
  assert.equal(paidOccurrence.scheduled, false)
  assert.equal(linkedTransaction.cleared, false)
  assert.equal(debt.paymentHistory[0].status, 'pending')
  assert.equal(debt.currentBalance, 60)
  assert.deepEqual(getDebtInstallmentProgress(debt, [linkedTransaction]), {
    completed: 0, total: 2, remaining: 2
  })

  recordDebtPaymentFromTransaction(1, transaction.id, paymentOptions, store)
  assert.equal(loadSavedAccountData(store).transactions.length, 1)
  assert.equal(loadDebts(store)[0].paymentHistory.length, 1)
  setOccurrenceTransactionCleared(transaction.id, true, store)
  assert.equal(loadSavedAccountData(store).transactions[0].cleared, true)
  assert.equal(loadDebts(store)[0].paymentHistory[0].status, 'completed')
  assert.equal(loadDebts(store)[0].currentBalance, 35)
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

test('future cleared installment keeps its status warning and separate transaction-date warning', () => {
  const store = seed()
  setDebtPaymentLinkForTransaction(1, 1, { installmentNumber: 1 }, store)
  setOccurrenceTransactionCleared(1, true, store)
  const beforeDebts = loadDebts(store)
  const beforeAccounts = loadSavedAccountData(store)
  const results = auditDebtIntegrity(loadDebts(store), loadSavedAccountData(store).transactions, [], '2097-01-01')
  assert.deepEqual(results[0].issues.filter(issue => issue.type.startsWith('Future '))
    .map(issue => issue.type).sort(), [
    'Future cleared transaction date needs review',
    'Future installment marked paid'
  ])
  assert.deepEqual(loadDebts(store), beforeDebts)
  assert.deepEqual(loadSavedAccountData(store), beforeAccounts)
})

test('successive recorded uncleared debt payments reserve installments and remain pending', () => {
  for (const withBill of [false, true]) {
    const store = seed()
    saveAccountData([{ id: 1, name: 'Checking', openingBalance: 200 }], [], store)
    if (withBill) synchronizeDebtBills(store)
    createDebtPayment(1, 'first', { total: 25, principal: 25, accountId: 1, date: '2098-01-01' }, store)
    createDebtPayment(1, 'second', { total: 35, principal: 35, accountId: 1, date: '2098-02-01' }, store)
    const debt = loadDebts(store)[0]
    assert.equal(debt.currentBalance, 60)
    assert.deepEqual(debt.paymentHistory.map(payment => payment.installmentNumber), [1, 2])
    const transactions = loadSavedAccountData(store).transactions
    assert.deepEqual(debt.paymentHistory.map(payment => payment.status), ['pending', 'pending'])
    assert.deepEqual(debt.paymentHistory.map(payment => transactions.find(item =>
      item.id === payment.transactionId)?.cleared), [false, false])
    assert.deepEqual(getDebtInstallmentProgress(debt, transactions), { completed: 0, total: 2, remaining: 2 })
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
