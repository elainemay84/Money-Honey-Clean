import assert from 'node:assert/strict'
import test from 'node:test'
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb'
import { ACCOUNT_STORAGE_KEY, loadSavedAccountData, saveAccountData, setOccurrenceTransactionCleared } from './accountStorage.js'
import { createBackupSnapshot, parseBackup, restoreBackup } from './backupData.js'
import { loadPaySchedule, savePaySchedule } from './billData.js'
import { loadBudgetSettings, loadBudgets, saveBudgetSettings, saveBudgets } from './budgetData.js'
import { DEBT_STORAGE_KEY, loadDebts, saveDebts, setDebtPaymentLinkForTransaction } from './debtData.js'
import { createPaymentPlan } from './debtSchedule.js'
import { initializeIndexedFinancialSession } from './indexedFinancialSession.js'
import { loadPayoffPlan, savePayoffPlan } from './payoffPlannerData.js'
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

test('invalid initialization and legacy conflicts preserve both copies', async () => {
  const legacy = fixture()
  legacy.setItem(DEBT_STORAGE_KEY, '{"invalid":true}')
  const options = { name: 'session', indexedDB: new IDBFactory(), legacyStorage: legacy }
  const original = createBackupSnapshot(legacy).data
  await assert.rejects(initializeIndexedFinancialSession(options))
  assert.deepEqual(createBackupSnapshot(legacy).data, original)
  const staged = await openStagedFinancialStore(options)
  assert.deepEqual((await staged.read()).data, original)
  staged.close()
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
  backup.data[ACCOUNT_STORAGE_KEY] = JSON.stringify({ version: 1, accounts: [{ id: 9, name: 'Restored' }], transactions: [] })
  delete backup.data['money-honey-payoff-plan']
  const parsed = parseBackup(JSON.stringify(backup), session.storage)
  await session.transaction(draft => restoreBackup(parsed.backup, draft, { expectedFingerprint: parsed.preview.currentFingerprint }))
  const after = createBackupSnapshot(session.storage).data
  assert.equal(after['money-honey-payoff-plan'], before['money-honey-payoff-plan'])
  assert.equal(JSON.parse(after[ACCOUNT_STORAGE_KEY]).accounts[0].id, 9)
  assert.deepEqual(createBackupSnapshot(legacy).data, createBackupSnapshot(fixture()).data)
  session.close()
})
