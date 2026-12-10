import assert from 'node:assert/strict'
import test from 'node:test'
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb'
import { ACCOUNT_STORAGE_KEY, loadSavedAccountData, saveAccountData, setOccurrenceTransactionCleared } from './accountStorage.js'
import { createBackupSnapshot, parseBackup, restoreBackup } from './backupData.js'
import {
  BILL_STORAGE_KEY,
  getBillOccurrencesInRange,
  getTodayDate,
  groupBillOccurrencesByUrgency,
  loadBillData,
  loadPaySchedule,
  saveBillData,
  savePaySchedule
} from './billData.js'
import { loadBudgetSettings, loadBudgets, saveBudgetSettings, saveBudgets } from './budgetData.js'
import { DEBT_STORAGE_KEY, calculateOverallDebtSummary, getDebtPayoffEstimate, isDebtPaidOff, loadDebts, recordDebtPayoff, saveDebts, setDebtPaymentLinkForTransaction } from './debtData.js'
import { createPaymentPlan, getDebtInstallmentProgress } from './debtSchedule.js'
import { initializeIndexedFinancialSession } from './indexedFinancialSession.js'
import { loadPayoffPlan, savePayoffPlan } from './payoffPlannerData.js'
import { performProfileAction, planProfileAction } from './profileData.js'
import { openStagedFinancialStore } from './stagedFinancialStore.js'

function memoryStorage() {
  const values = new Map()
  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key)
  }
}

function fixture() {
  const storage = memoryStorage()
  const schedule = createPaymentPlan([{ dueDate: '2098-01-01', amount: 25 }, { dueDate: '2098-02-01', amount: 35 }])
  saveAccountData([{ id: 1, name: 'Checking', openingBalance: 200 }], [
    { id: 1, accountId: 1, name: 'Plan', amount: -25, date: '2098-01-01', cleared: false }
  ], storage)
  saveDebts([{ id: 1, name: 'Plan', type: 'Other', startingBalance: 60, currentBalance: 60,
    interestRate: 0, accountId: 1, paymentHistory: [], paymentSchedule: schedule }], storage)
  setDebtPaymentLinkForTransaction(1, 1, { installmentNumber: 1 }, storage)
  return storage
}

function linkedBillPayoffFixture() {
  const storage = memoryStorage()
  const today = getTodayDate()
  const shift = (date, days) => {
    const result = new Date(`${date}T00:00:00.000Z`)
    result.setUTCDate(result.getUTCDate() + days)
    return result.toISOString().slice(0, 10)
  }
  const futureDate = shift(today, 10)
  const historicalDate = shift(today, -20)
  const occurrenceId = `bill:11:${futureDate}`
  saveAccountData([
    { id: 1, name: 'Checking', openingBalance: 1000, archived: false },
    { id: 2, name: 'Bills', openingBalance: 500, archived: false }
  ], [
    { id: 1, sequence: 1, accountId: 1, name: 'Scheduled debt payment', amount: -100,
      date: futureDate, cleared: false, linkedDebtId: 7, linkedDebtPaymentId: 'future-pending',
      linkedBillOccurrenceId: occurrenceId, linkedOccurrenceType: 'bill',
      linkedOccurrenceId: occurrenceId, transactionType: 'debt-payment', debtPaymentStatus: 'pending' },
    { id: 2, sequence: 2, accountId: 1, name: 'Historical debt payment', amount: -10,
      date: historicalDate, cleared: true, linkedDebtId: 7, linkedDebtPaymentId: 'historical',
      transactionType: 'debt-payment', debtPaymentStatus: 'completed' },
    { id: 3, sequence: 3, accountId: 1, name: 'Unrelated bill', amount: -15,
      date: historicalDate, cleared: true },
    { id: 4, sequence: 4, accountId: 1, name: 'Unrelated income', amount: 25,
      date: historicalDate, cleared: true }
  ], storage)
  saveDebts([{
    id: 7, name: 'Payoff loan', type: 'Other', startingBalance: 510, currentBalance: 500,
    accountId: 1, billId: 11, interestRate: 0,
    paymentHistory: [
      { id: 'historical', transactionId: 2, date: historicalDate, total: 10, principal: 10,
        interest: 0, fees: 0, status: 'completed',
        balanceAdjustmentApplied: { amount: 10, balanceBefore: 510, balanceAfter: 500 } },
      { id: 'future-pending', transactionId: 1, date: futureDate, total: 100, principal: 100,
        interest: 0, fees: 0, status: 'pending', scheduledDueDate: futureDate,
        billOccurrenceId: occurrenceId }
    ]
  }], storage)
  saveBillData({ bills: [
    { id: 11, name: 'Payoff loan bill', debtId: 7, amount: 100, dueDate: futureDate,
      frequency: 'monthly', accountId: 1, active: true, archived: false,
      paymentHistory: [
        { dueDate: historicalDate, transactionId: 2, paid: true },
        { dueDate: futureDate, transactionId: 1, paid: true }
      ] },
    { id: 12, name: 'Unrelated bill', amount: 15, dueDate: futureDate,
      frequency: 'monthly', accountId: 1,
      paymentHistory: [{ dueDate: historicalDate, transactionId: 3, paid: true }] }
  ], incomes: [
    { id: 13, name: 'Unrelated income', amount: 25, dueDate: futureDate,
      frequency: 'monthly', accountId: 1,
      paymentHistory: [{ dueDate: historicalDate, transactionId: 4, status: 'received' }] }
  ] }, storage)
  return { storage, futureDate, historicalDate }
}

test('linked payment commit keeps returned transaction, stored balance, progress and reopened data consistent', async () => {
  const legacy = memoryStorage()
  const schedule = createPaymentPlan([
    { dueDate: '2098-01-01', amount: 25 }, { dueDate: '2098-02-01', amount: 35 }
  ])
  saveAccountData([{ id: 1, name: 'Synthetic account', openingBalance: 200 }], [
    { id: 1, accountId: 1, name: 'Synthetic payment', amount: -25, date: '2098-01-01',
      cleared: false, linkedDebtId: 1, linkedDebtPaymentId: '1:1',
      transactionType: 'debt-payment', debtPaymentStatus: 'scheduled' }
  ], legacy)
  saveDebts([
    { id: 1, name: 'Synthetic debt', type: 'Other', startingBalance: 60, currentBalance: 60,
      interestRate: 0, accountId: 1, paymentSchedule: schedule, paymentHistory: [
        { id: '1:1', transactionId: 1, date: '2098-01-01', total: 25, principal: 25,
          status: 'scheduled', installmentNumber: 1, scheduledDueDate: '2098-01-01' }
      ] },
    { id: 2, name: 'Unrelated debt', type: 'Other', startingBalance: 50, currentBalance: 50,
      interestRate: 0, paymentHistory: [] }
  ], legacy)
  const original = createBackupSnapshot(legacy).data
  const options = { name: 'commit-return-regression', indexedDB: new IDBFactory(), legacyStorage: legacy }
  const session = await initializeIndexedFinancialSession(options)
  const returned = await session.transaction(draft => setOccurrenceTransactionCleared(1, true, draft))
  let debt = loadDebts(session.storage)[0]
  assert.equal(returned.cleared, true)
  assert.equal(returned.debtPaymentStatus, 'completed')
  assert.equal(loadSavedAccountData(session.storage).transactions[0].cleared, true)
  assert.equal(debt.currentBalance, 35)
  assert.equal(debt.paymentHistory[0].status, 'completed')
  assert.deepEqual(getDebtInstallmentProgress(debt, loadSavedAccountData(session.storage).transactions), { completed: 1, total: 2, remaining: 1 })
  assert.equal(calculateOverallDebtSummary([debt]).totalRemaining, 35)
  assert.deepEqual(loadDebts(session.storage)[1], JSON.parse(original[DEBT_STORAGE_KEY]).debts[1])
  await session.transaction(draft => setOccurrenceTransactionCleared(1, true, draft))
  assert.equal(loadDebts(session.storage)[0].currentBalance, 35)
  session.close()
  const reopened = await initializeIndexedFinancialSession(options)
  debt = loadDebts(reopened.storage)[0]
  assert.equal(debt.currentBalance, 35)
  assert.equal(debt.paymentHistory[0].total, 25)
  assert.equal(loadSavedAccountData(reopened.storage).transactions[0].date, '2098-01-01')
  await reopened.transaction(draft => setOccurrenceTransactionCleared(1, false, draft))
  assert.equal(loadDebts(reopened.storage)[0].currentBalance, 60)
  assert.equal(loadDebts(reopened.storage)[0].paymentHistory[0].status, 'pending')
  assert.deepEqual(createBackupSnapshot(legacy).data, original)
  reopened.close()
})

test('a session initializes asynchronously, commits a linked payment, and preserves legacy and other fields', async () => {
  const legacy = fixture()
  const original = createBackupSnapshot(legacy).data
  const options = { name: 'session', indexedDB: new IDBFactory(), legacyStorage: legacy }
  const session = await initializeIndexedFinancialSession(options)
  assert.equal(session.storage.getItem(ACCOUNT_STORAGE_KEY), original[ACCOUNT_STORAGE_KEY])
  assert.equal(session.storage.getItem(DEBT_STORAGE_KEY), original[DEBT_STORAGE_KEY])
  assert.throws(() => session.storage.setItem(ACCOUNT_STORAGE_KEY, '{}'), /transaction/)

  await session.transaction(draft => setOccurrenceTransactionCleared(1, true, draft))
  assert.equal(loadDebts(session.storage)[0].currentBalance, 35)
  assert.equal(loadSavedAccountData(session.storage).transactions[0].cleared, true)
  assert.equal(loadSavedAccountData(session.storage).transactions[0].date, '2098-01-01')
  assert.deepEqual(createBackupSnapshot(legacy).data, original)
  session.close()
  const reopened = await initializeIndexedFinancialSession(options)
  assert.equal(loadDebts(reopened.storage)[0].currentBalance, 35)
  await reopened.transaction(draft => setOccurrenceTransactionCleared(1, false, draft))
  assert.equal(loadDebts(reopened.storage)[0].currentBalance, 60)
  assert.deepEqual(createBackupSnapshot(legacy).data, original)
  reopened.close()
})

test('scheduled linked bill status and visibility survive IndexedDB reopen', async () => {
  const legacy = memoryStorage()
  const date = '2098-01-06'
  saveAccountData([{ id: 1, name: 'Checking', openingBalance: 100 }], [{
    id: 90,
    accountId: 1,
    name: 'Columbia',
    amount: -39.73,
    date,
    cleared: false,
    debtPaymentStatus: 'scheduled',
    linkedOccurrenceType: 'bill',
    linkedOccurrenceId: `bill:39:${date}`,
    linkedBillOccurrenceId: `bill:39:${date}`
  }], legacy)
  saveBillData({ bills: [{
    id: 39,
    name: 'Columbia',
    amount: 39.73,
    dueDate: date,
    frequency: 'one-time',
    accountId: 1,
    paymentHistory: [{ dueDate: date, transactionId: 90, paid: true }]
  }], incomes: [] }, legacy)
  const options = { name: 'scheduled-linked-bill', indexedDB: new IDBFactory(), legacyStorage: legacy }
  const session = await initializeIndexedFinancialSession(options)

  const assertScheduledOccurrence = storage => {
    const occurrence = getBillOccurrencesInRange(
      JSON.parse(storage.getItem('money-honey-bills')).bills,
      date,
      date,
      loadSavedAccountData(storage).transactions
    )[0]
    assert.equal(occurrence.paid, false)
    assert.equal(occurrence.scheduled, true)
    assert.equal(occurrence.cleared, false)
    assert.equal(groupBillOccurrencesByUrgency([occurrence], { today: '2098-01-01' })
      .flatMap(group => group.visibleOccurrences).length, 0)
    assert.equal(groupBillOccurrencesByUrgency([occurrence], {
      today: '2098-01-01',
      showCompleted: true
    }).flatMap(group => group.visibleOccurrences)[0].scheduled, true)
  }

  assertScheduledOccurrence(session.storage)
  session.close()
  const reopened = await initializeIndexedFinancialSession(options)
  assertScheduledOccurrence(reopened.storage)
  reopened.close()
})

test('validation failure and stale sessions cannot partially save linked records', async () => {
  const legacy = fixture()
  const options = { name: 'session', indexedDB: new IDBFactory(), legacyStorage: legacy }
  const first = await initializeIndexedFinancialSession(options)
  const second = await initializeIndexedFinancialSession(options)
  const before = createBackupSnapshot(first.storage).data
  await assert.rejects(first.transaction(draft => {
    setOccurrenceTransactionCleared(1, true, draft)
    draft.setItem(DEBT_STORAGE_KEY, '{"invalid":true}')
  }))
  assert.deepEqual(createBackupSnapshot(first.storage).data, before)
  await first.transaction(draft => setOccurrenceTransactionCleared(1, true, draft))
  await assert.rejects(second.transaction(draft => setOccurrenceTransactionCleared(1, true, draft)), /changed/)
  assert.deepEqual(createBackupSnapshot(second.storage).data, before)
  first.close()
  second.close()
  const reopened = await initializeIndexedFinancialSession(options)
  assert.equal(loadDebts(reopened.storage)[0].currentBalance, 35)
  assert.equal(loadSavedAccountData(reopened.storage).transactions[0].cleared, true)
  reopened.close()
})

test('invalid initialization leaves legacy untouched and allows retry after explicit correction', async () => {
  const legacy = fixture()
  const valid = legacy.getItem(DEBT_STORAGE_KEY)
  legacy.setItem(DEBT_STORAGE_KEY, '{"invalid":true}')
  const options = { name: 'session', indexedDB: new IDBFactory(), legacyStorage: legacy }
  const original = createBackupSnapshot(legacy).data
  await assert.rejects(initializeIndexedFinancialSession(options))
  assert.deepEqual(createBackupSnapshot(legacy).data, original)
  const staged = await openStagedFinancialStore(options)
  assert.equal(await staged.read(), null)
  staged.close()
  legacy.setItem(DEBT_STORAGE_KEY, valid)
  const session = await initializeIndexedFinancialSession(options)
  assert.equal(session.storage.getItem(DEBT_STORAGE_KEY), valid)
  session.close()
})

test('a pre-existing dangling Bill reference is identified and preserved for recovery', async () => {
  const legacy = fixture()
  const billData = loadBillData([], legacy)
  billData.bills.push({
    id: 9,
    name: 'Unrelated broken bill',
    amount: 25,
    dueDate: '2098-01-01',
    frequency: 'monthly',
    paymentHistory: [{ dueDate: '2098-01-01', transactionId: 777 }]
  })
  saveBillData(billData, legacy)
  const before = createBackupSnapshot(legacy).data
  const options = { name: 'broken-bill-reference', indexedDB: new IDBFactory(), legacyStorage: legacy }

  await assert.rejects(
    initializeIndexedFinancialSession(options),
    /missing transaction 777 in Bill "Unrelated broken bill" \(ID 9\)/
  )
  assert.deepEqual(createBackupSnapshot(legacy).data, before)
  const staged = await openStagedFinancialStore(options)
  assert.equal(await staged.read(), null)
  staged.close()
})

test('explicit refresh reads verified committed data and never overwrites legacy conflicts', async () => {
  const legacy = fixture()
  const original = createBackupSnapshot(legacy).data
  const options = { name: 'refresh', indexedDB: new IDBFactory(), legacyStorage: legacy }
  const first = await initializeIndexedFinancialSession(options)
  const second = await initializeIndexedFinancialSession(options)
  await first.transaction(draft => setOccurrenceTransactionCleared(1, true, draft))
  assert.equal(loadDebts(second.storage)[0].currentBalance, 60)
  assert.equal(await second.refresh(), 1)
  assert.equal(loadDebts(second.storage)[0].currentBalance, 35)
  assert.equal(loadSavedAccountData(second.storage).transactions[0].cleared, true)
  const before = createBackupSnapshot(second.storage).data
  legacy.setItem(DEBT_STORAGE_KEY, '{"changed":"elsewhere"}')
  await assert.rejects(second.refresh(), /Legacy financial data changed/)
  assert.deepEqual(createBackupSnapshot(second.storage).data, before)
  assert.match(second.legacyConflict.message, /Legacy financial data changed/)
  const copies = await second.recoveryCopies()
  assert.deepEqual(copies.original, original)
  assert.deepEqual(copies.staged, before)
  assert.equal(copies.current[DEBT_STORAGE_KEY], '{"changed":"elsewhere"}')
  await assert.rejects(second.transaction(() => {}), /Legacy financial data changed/)
  first.close()
  second.close()
})

test('linked Bill payoff rollback, retry, refresh, clearing, and backup persistence stay atomic', async () => {
  const { storage: legacy, futureDate, historicalDate } = linkedBillPayoffFixture()
  const legacyBefore = createBackupSnapshot(legacy).data
  const options = { name: 'linked-bill-payoff', indexedDB: new IDBFactory(), legacyStorage: legacy }
  const session = await initializeIndexedFinancialSession(options)
  const staleSession = await initializeIndexedFinancialSession(options)
  const debt = loadDebts(session.storage)[0]
  const estimate = getDebtPayoffEstimate(debt, loadSavedAccountData(session.storage).transactions)
  const details = {
    amount: 500,
    date: getTodayDate(),
    accountId: 2,
    expectedSignature: estimate.signature,
    futurePaymentDecisions: { 'future-pending': 'scheduled-not-sent' }
  }
  const before = createBackupSnapshot(session.storage).data

  await assert.rejects(session.transaction(draft => {
    recordDebtPayoff(7, details, draft)
    const billData = JSON.parse(draft.getItem(BILL_STORAGE_KEY))
    billData.incomes[0].paymentHistory.push({
      dueDate: futureDate,
      transactionId: 777
    })
    draft.setItem(BILL_STORAGE_KEY, JSON.stringify(billData))
  }), /missing transaction 777 in Income "Unrelated income" \(ID 13\)/)
  assert.deepEqual(createBackupSnapshot(session.storage).data, before)

  const payoff = await session.transaction(draft => recordDebtPayoff(7, details, draft))
  assert.equal(payoff.transaction.amount, -500)
  assert.equal(loadSavedAccountData(session.storage).transactions.some(item => item.id === 1), false)
  assert.deepEqual(loadDebts(session.storage)[0].paymentHistory.map(item => item.id), ['historical', payoff.payment.id])
  assert.deepEqual(loadBillData([], session.storage).bills[0].paymentHistory, [
    { dueDate: historicalDate, transactionId: 2, paid: true }
  ])
  assert.equal(isDebtPaidOff(loadDebts(session.storage)[0], loadSavedAccountData(session.storage).transactions), false)
  await assert.rejects(session.transaction(draft => recordDebtPayoff(7, details, draft)), /already recorded/)
  assert.equal(loadSavedAccountData(session.storage).transactions.filter(item => item.linkedDebtPayoffId).length, 1)

  await staleSession.refresh()
  assert.equal(loadDebts(staleSession.storage)[0].paymentHistory.at(-1).status, 'pending')
  assert.equal(loadBillData([], staleSession.storage).bills[0].paymentHistory.length, 1)
  await session.transaction(draft => setOccurrenceTransactionCleared(payoff.transaction.id, true, draft))
  await staleSession.refresh()
  assert.equal(isDebtPaidOff(loadDebts(staleSession.storage)[0], loadSavedAccountData(staleSession.storage).transactions), true)

  const persisted = createBackupSnapshot(session.storage).data
  assert.deepEqual(createBackupSnapshot(legacy).data, legacyBefore)
  session.close()
  staleSession.close()
  const reopened = await initializeIndexedFinancialSession(options)
  assert.deepEqual(createBackupSnapshot(reopened.storage).data, persisted)
  const restored = memoryStorage()
  restoreBackup(parseBackup(JSON.stringify(createBackupSnapshot(reopened.storage)), restored).backup, restored)
  assert.deepEqual(createBackupSnapshot(restored).data, persisted)
  assert.equal(loadSavedAccountData(reopened.storage).transactions.filter(item => item.linkedDebtPayoffId).length, 1)
  reopened.close()
})

test('all backup records are validated before first migration write without changing their bytes', async () => {
  const legacy = fixture()
  legacy.setItem('money-honey-custom-themes', '{"not":"an array"}')
  const original = createBackupSnapshot(legacy).data
  const options = { name: 'invalid-preferences', indexedDB: new IDBFactory(), legacyStorage: legacy }
  await assert.rejects(initializeIndexedFinancialSession(options), /Custom themes are not in the expected format/)
  assert.deepEqual(createBackupSnapshot(legacy).data, original)
  const store = await openStagedFinancialStore(options)
  assert.equal(await store.read(), null)
  store.close()
})

test('migration refuses broken account, transfer, debt-payment, and schedule links without rewriting legacy data', async () => {
  const cases = [
    ['money-honey-account-data', {
      version: 1, accounts: [{ id: 1, name: 'Account' }],
      transactions: [{ id: 1, name: 'Unknown account', accountId: 99, amount: -1, date: '2098-01-01' }]
    }, /missing account/],
    ['money-honey-account-data', {
      version: 1, accounts: [{ id: 1, name: 'From' }, { id: 2, name: 'To' }],
      transactions: [{ id: 1, name: 'Broken transfer', accountId: 1, amount: -1, date: '2098-01-01', transferId: 'broken' }]
    }, /transfer pair is incomplete/],
    [DEBT_STORAGE_KEY, {
      version: 1, debts: [{ id: 1, name: 'Debt', type: 'Other', startingBalance: 10,
        currentBalance: 10, paymentHistory: [{ transactionId: 777, total: 1 }] }]
    }, /debt payment references a missing transaction/],
    ['money-honey-bills', {
      version: 1, bills: [{ id: 1, name: 'Bill', amount: 1, dueDate: '2098-01-01',
        paymentHistory: [{ transactionId: 777, dueDate: '2098-01-01' }] }], incomes: []
    }, /bill or income payment references a missing transaction/]
  ]
  for (const [key, value, message] of cases) {
    const legacy = fixture()
    legacy.setItem(key, JSON.stringify(value))
    const before = createBackupSnapshot(legacy).data
    const options = { name: `invalid-link-${key}`, indexedDB: new IDBFactory(), legacyStorage: legacy }
    await assert.rejects(initializeIndexedFinancialSession(options), message)
    assert.deepEqual(createBackupSnapshot(legacy).data, before)
    const store = await openStagedFinancialStore(options)
    assert.equal(await store.read(), null)
    store.close()
  }
})

test('persistent storage request reports grant, denial, unavailability, and errors without changing data', async () => {
  for (const [storageManager, expected] of [
    [{ persist: async () => true }, 'granted'],
    [{ persist: async () => false }, 'denied'],
    [{}, 'unavailable'],
    [{ persist: async () => { throw new Error('Permission unavailable') } }, 'error']
  ]) {
    const legacy = fixture()
    const before = createBackupSnapshot(legacy).data
    const session = await initializeIndexedFinancialSession({
      name: 'persistence', indexedDB: new IDBFactory(), legacyStorage: legacy, storageManager
    })
    assert.equal(session.persistence.status, expected)
    if (expected === 'error') assert.equal(session.persistence.message, 'Permission unavailable')
    assert.deepEqual(createBackupSnapshot(session.storage).data, before)
    assert.deepEqual(createBackupSnapshot(legacy).data, before)
    session.close()
  }
})

test('a legacy write blocks the linked payment without changing the session snapshot', async () => {
  const legacy = fixture()
  const options = { name: 'session', indexedDB: new IDBFactory(), legacyStorage: legacy }
  const session = await initializeIndexedFinancialSession(options)
  const before = createBackupSnapshot(session.storage).data
  legacy.setItem(DEBT_STORAGE_KEY, '{"changed":"elsewhere"}')
  await assert.rejects(session.transaction(draft => setOccurrenceTransactionCleared(1, true, draft)), /Legacy financial data changed/)
  assert.deepEqual(createBackupSnapshot(session.storage).data, before)
  session.close()
})

test('a failed IndexedDB write does not update the cache or notify the UI', async () => {
  const legacy = fixture()
  const options = { name: 'session', indexedDB: new IDBFactory(), legacyStorage: legacy }
  const session = await initializeIndexedFinancialSession(options)
  const before = createBackupSnapshot(session.storage).data
  const originalPut = IDBObjectStore.prototype.put
  const oldWindow = globalThis.window
  const events = []
  globalThis.window = { dispatchEvent: event => events.push(event.type) }
  try {
    IDBObjectStore.prototype.put = function () { throw new Error('simulated IndexedDB write failure') }
    await assert.rejects(session.transaction(draft => setOccurrenceTransactionCleared(1, true, draft)), /simulated IndexedDB write failure/)
    assert.deepEqual(createBackupSnapshot(session.storage).data, before)
    assert.deepEqual(events, [])
    IDBObjectStore.prototype.put = originalPut
    await session.transaction(draft => setOccurrenceTransactionCleared(1, true, draft))
    assert.deepEqual(events, ['money-honey-accounts-updated', 'money-honey-debts-updated'])
  } finally {
    IDBObjectStore.prototype.put = originalPut
    if (oldWindow === undefined) delete globalThis.window
    else globalThis.window = oldWindow
    session.close()
  }
})

test('budget, paycheck, and payoff updates commit together without altering the legacy snapshot', async () => {
  const legacy = fixture()
  legacy.setItem('money-honey-budgets', '{"budgets":{"Groceries":100}}')
  const before = createBackupSnapshot(legacy).data
  const options = { name: 'session', indexedDB: new IDBFactory(), legacyStorage: legacy }
  const session = await initializeIndexedFinancialSession(options)
  assert.deepEqual(loadBudgets('manual', session.storage), { Groceries: 100 })
  assert.equal(session.storage.getItem('money-honey-manual-budgets'), null)
  await session.transaction(draft => {
    saveBudgets({ Groceries: 125 }, 'manual', draft)
    saveBudgetSettings({ mode: 'manual', period: 'monthly' }, draft)
    savePaySchedule({ frequency: 'weekly', nextPayday: '2098-01-08' }, draft)
    savePayoffPlan({ method: 'custom', extraMonthlyPayment: 15, debtChoices: [{ id: 1, included: true }], customOrder: [1] }, draft)
  })
  assert.deepEqual(loadBudgets('manual', session.storage), { Groceries: 125 })
  assert.equal(loadBudgetSettings(session.storage).mode, 'manual')
  assert.equal(loadPaySchedule(session.storage).nextPayday, '2098-01-08')
  assert.equal(loadPayoffPlan(session.storage).extraMonthlyPayment, 15)
  assert.deepEqual(createBackupSnapshot(legacy).data, before)
  session.close()
  const reopened = await initializeIndexedFinancialSession(options)
  assert.deepEqual(loadBudgets('manual', reopened.storage), { Groceries: 125 })
  assert.equal(loadPayoffPlan(reopened.storage).extraMonthlyPayment, 15)
  reopened.close()
})

test('backup restoration stages all supported keys atomically and preserves a missing payoff plan', async () => {
  const legacy = fixture()
  const options = { name: 'session', indexedDB: new IDBFactory(), legacyStorage: legacy }
  const session = await initializeIndexedFinancialSession(options)
  await session.transaction(draft => savePayoffPlan({ method: 'snowball', extraMonthlyPayment: 10, debtChoices: [], customOrder: [] }, draft))
  const before = createBackupSnapshot(session.storage).data
  const backup = createBackupSnapshot(legacy)
  const savedAccountData = JSON.parse(backup.data[ACCOUNT_STORAGE_KEY])
  backup.data[ACCOUNT_STORAGE_KEY] = JSON.stringify({
    ...savedAccountData,
    accounts: [...savedAccountData.accounts, { id: 9, name: 'Restored', openingBalance: 0 }]
  })
  delete backup.data['money-honey-payoff-plan']
  const parsed = parseBackup(JSON.stringify(backup), session.storage)
  await session.transaction(draft => restoreBackup(parsed.backup, draft, { expectedFingerprint: parsed.preview.currentFingerprint }))
  const after = createBackupSnapshot(session.storage).data
  assert.equal(after['money-honey-payoff-plan'], before['money-honey-payoff-plan'])
  assert.equal(JSON.parse(after[ACCOUNT_STORAGE_KEY]).accounts.at(-1).id, 9)
  assert.deepEqual(createBackupSnapshot(legacy).data, createBackupSnapshot(fixture()).data)
  session.close()
})

test('proposed transactional reset and deletion plans match production scope exactly', async () => {
  for (const kind of ['reset', 'delete']) {
    const legacy = fixture()
    legacy.setItem('money-honey-bills', '{"version":1,"bills":[{"id":7,"name":"Synthetic","amount":25}],"incomes":[{"id":8,"name":"Income","amount":100}]}')
    legacy.setItem('money-honey-manual-budgets', '{"budgets":{"Groceries":100}}')
    legacy.setItem('money-honey-categories', '{"version":1,"customCategories":[{"name":"Synthetic","type":"expense"}],"builtInNames":{},"disabledBuiltIns":[]}')
    legacy.setItem('money-honey-payees', '{"version":1,"payees":["Example"]}')
    legacy.setItem('money-honey-theme-settings', '{"themeId":"midnight"}')
    legacy.setItem('money-honey-appearance-size', 'large')
    legacy.setItem('money-honey-payoff-plan', '{"version":1,"method":"snowball","extraMonthlyPayment":10,"debtChoices":[],"customOrder":[]}')
    legacy.setItem('unrelated-key', 'keep')
    const before = createBackupSnapshot(legacy).data
    const production = memoryStorage()
    for (const [key, value] of Object.entries(before)) if (value !== null) production.setItem(key, value)
    production.setItem('unrelated-key', 'keep')
    performProfileAction(kind, production)

    const options = { name: `profile-${kind}`, indexedDB: new IDBFactory(), legacyStorage: legacy }
    const session = await initializeIndexedFinancialSession(options)
    await session.transaction(draft => {
      const plan = planProfileAction(kind, draft)
      for (const [key, value] of Object.entries(plan)) {
        if (value === null) draft.removeItem(key)
        else draft.setItem(key, value)
      }
    })
    const expected = createBackupSnapshot(production).data
    assert.deepEqual(createBackupSnapshot(session.storage).data, expected, kind)
    assert.equal(expected['money-honey-payoff-plan'], before['money-honey-payoff-plan'], kind)
    assert.equal(production.getItem('unrelated-key'), 'keep', kind)
    assert.equal(legacy.getItem('unrelated-key'), 'keep', kind)
    assert.deepEqual(createBackupSnapshot(legacy).data, before, kind)
    session.close()
    const reopened = await initializeIndexedFinancialSession(options)
    assert.deepEqual(createBackupSnapshot(reopened.storage).data, expected, kind)
    reopened.close()
  }
})

test('proposed transactional profile actions do not partially delete on failure or stale revision', async () => {
  for (const kind of ['reset', 'delete']) {
    const legacy = fixture()
    const original = createBackupSnapshot(legacy).data
    const options = { name: 'profile-failure', indexedDB: new IDBFactory(), legacyStorage: legacy }
    const session = await initializeIndexedFinancialSession(options)
    const stale = await initializeIndexedFinancialSession(options)
    const apply = draft => {
      for (const [key, value] of Object.entries(planProfileAction(kind, draft))) {
        if (value === null) draft.removeItem(key)
        else draft.setItem(key, value)
      }
    }
    const originalPut = IDBObjectStore.prototype.put
    try {
      IDBObjectStore.prototype.put = function () { throw new Error('injected profile save failure') }
      await assert.rejects(session.transaction(apply), /injected profile save failure/)
    } finally {
      IDBObjectStore.prototype.put = originalPut
    }
    assert.deepEqual(createBackupSnapshot(session.storage).data, original)
    await session.transaction(draft => setOccurrenceTransactionCleared(1, true, draft))
    const committed = createBackupSnapshot(session.storage).data
    await assert.rejects(stale.transaction(apply), /Financial data changed/)
    assert.deepEqual(createBackupSnapshot(legacy).data, original)
    session.close()
    stale.close()
    const reopened = await initializeIndexedFinancialSession(options)
    assert.deepEqual(createBackupSnapshot(reopened.storage).data, committed)
    reopened.close()
  }
})
