import assert from 'node:assert/strict'
import test from 'node:test'
import { IDBFactory } from 'fake-indexeddb'
import { ACCOUNT_STORAGE_KEY, loadSavedAccountData } from './accountStorage.js'
import { BACKUP_STORAGE_KEYS, createBackupSnapshot, parseBackup } from './backupData.js'
import { BILL_STORAGE_KEY, loadBillData } from './billData.js'
import { DEBT_STORAGE_KEY, loadDebtData } from './debtData.js'
import { PAYOFF_PLAN_STORAGE_KEY } from './payoffPlannerData.js'
import { openStagedFinancialStore } from './stagedFinancialStore.js'
import { THEME_STORAGE_KEY } from './themeData.js'

function storage(values = {}) {
  const data = new Map(Object.entries(values))
  return {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: key => data.delete(key)
  }
}

function fixture() {
  return storage({
    [ACCOUNT_STORAGE_KEY]: JSON.stringify({
      version: 1,
      accounts: [{ id: 1, name: 'Example account', openingBalance: 300 }],
      transactions: [{ id: 3, accountId: 1, name: 'Planned payment', amount: -31.25, date: '2027-02-14', cleared: false, linkedDebtId: 9 }]
    }),
    [BILL_STORAGE_KEY]: JSON.stringify({
      version: 1, bills: [{ id: 7, name: 'Example loan', amount: 31.25, debtId: 9 }], incomes: []
    }),
    [DEBT_STORAGE_KEY]: JSON.stringify({
      version: 1, debts: [
        { id: 8, name: 'Other loan', startingBalance: 100, currentBalance: 100, paymentHistory: [] },
        { id: 9, name: 'Example loan', startingBalance: 125, currentBalance: 125, paymentHistory: [],
          paymentSchedule: { kind: 'custom', frequency: 'monthly', startDate: '2027-02-14', totalInstallments: 4, completedInstallments: 0, remainingTotal: 125,
            installments: [{ date: '2027-02-14', amount: 31.25 }, { date: '2027-03-16', amount: 31.25 }, { date: '2027-04-14', amount: 31.25 }, { date: '2027-05-14', amount: 31.25 }] } }
      ]
    }),
    [PAYOFF_PLAN_STORAGE_KEY]: '{"version":1,"method":"custom","extraMonthlyPayment":10,"debtChoices":[{"id":9,"included":true}],"customOrder":[9]}',
    [THEME_STORAGE_KEY]: '{"themeId":"example","customIcon":"star"}'
  })
}

function validate(storage) {
  if (storage.getItem(ACCOUNT_STORAGE_KEY) !== null) loadSavedAccountData(storage)
  if (storage.getItem(BILL_STORAGE_KEY) !== null) loadBillData([], storage)
  if (storage.getItem(DEBT_STORAGE_KEY) !== null) loadDebtData(storage)
}

async function setup(legacy = fixture()) {
  const indexedDB = new IDBFactory()
  const options = { name: 'isolated-test', legacyStorage: legacy, indexedDB }
  const store = await openStagedFinancialStore(options)
  return { legacy, store, options }
}

test('migration copies every backup key exactly, keeps legacy untouched, and is idempotent on reopen', async () => {
  const { legacy, store, options } = await setup()
  const before = createBackupSnapshot(legacy).data
  const migrated = await store.migrate()
  assert.equal(migrated.migrationStatus, 'complete')
  assert.deepEqual(migrated.legacy, before)
  assert.deepEqual(migrated.data, before)
  assert.equal(Object.keys(migrated.data).length, BACKUP_STORAGE_KEYS.length)
  const debts = JSON.parse(migrated.data[DEBT_STORAGE_KEY]).debts
  assert.equal(debts.length, 2)
  assert.deepEqual(debts[1].paymentSchedule.installments.map(item => [item.date, item.amount]), [
    ['2027-02-14', 31.25], ['2027-03-16', 31.25], ['2027-04-14', 31.25], ['2027-05-14', 31.25]
  ])
  store.close()
  const reopened = await openStagedFinancialStore(options)
  assert.deepEqual(await reopened.migrate(), migrated)
  assert.deepEqual(createBackupSnapshot(legacy).data, before)
  reopened.close()
})

test('concurrent linked changes use one revision, reject stale edits, and preserve other debts', async () => {
  const { legacy, store, options } = await setup()
  const initial = await store.migrate()
  const second = await openStagedFinancialStore(options)
  const account = JSON.parse(initial.data[ACCOUNT_STORAGE_KEY])
  account.transactions[0].cleared = true
  const debts = JSON.parse(initial.data[DEBT_STORAGE_KEY])
  debts.debts[1].currentBalance = 93.75
  const changes = {
    [ACCOUNT_STORAGE_KEY]: JSON.stringify(account),
    [DEBT_STORAGE_KEY]: JSON.stringify(debts)
  }
  const outcomes = await Promise.allSettled([
    store.commit(0, changes, validate),
    second.commit(0, { [BILL_STORAGE_KEY]: initial.data[BILL_STORAGE_KEY] }, validate)
  ])
  assert.equal(outcomes.filter(item => item.status === 'fulfilled').length, 1)
  assert.match(outcomes.find(item => item.status === 'rejected').reason.message, /changed/)
  const saved = await second.read()
  assert.equal(saved.revision, 1)
  assert.equal(saved.data[ACCOUNT_STORAGE_KEY], changes[ACCOUNT_STORAGE_KEY])
  assert.equal(saved.data[DEBT_STORAGE_KEY], changes[DEBT_STORAGE_KEY])
  assert.deepEqual(JSON.parse(saved.data[DEBT_STORAGE_KEY]).debts[0], JSON.parse(initial.data[DEBT_STORAGE_KEY]).debts[0])
  assert.equal(saved.data[BILL_STORAGE_KEY], initial.data[BILL_STORAGE_KEY])
  assert.deepEqual(createBackupSnapshot(legacy).data, initial.legacy)
  store.close()
  second.close()
})

test('validation failure and an aborted IndexedDB write leave the whole snapshot intact', async () => {
  const { store, options } = await setup()
  const before = await store.migrate()
  await assert.rejects(store.commit(0, {
    [ACCOUNT_STORAGE_KEY]: '{"broken":true}',
    [DEBT_STORAGE_KEY]: '{"broken":true}'
  }, validate))
  await assert.rejects(store.commit(0, { [DEBT_STORAGE_KEY]: '{}' }, () => {
    throw new Error('validation failed')
  }), /validation failed/)
  assert.deepEqual(await store.read(), before)

  const db = await new Promise((resolve, reject) => {
    const request = options.indexedDB.open(options.name, 1)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  await new Promise(resolve => {
    const tx = db.transaction('state', 'readwrite')
    tx.objectStore('state').put({ ...before, data: {} }, 'staged')
    tx.onabort = resolve
    tx.abort()
  })
  db.close()
  store.close()
  const reopened = await openStagedFinancialStore(options)
  assert.deepEqual(await reopened.read(), before)
  reopened.close()
})

test('migration failures are retryable and never write legacy storage', async () => {
  const original = fixture()
  let fail = true
  const legacy = {
    getItem(key) {
      if (fail && key === DEBT_STORAGE_KEY) throw new Error('simulated read failure')
      return original.getItem(key)
    },
    setItem() { throw new Error('must not write legacy data') },
    removeItem() { throw new Error('must not remove legacy data') }
  }
  const { store } = await setup(legacy)
  const before = createBackupSnapshot(original).data
  await assert.rejects(store.migrate(), /simulated read failure/)
  assert.equal(await store.read(), null)
  fail = false
  assert.deepEqual((await store.migrate()).data, before)
  assert.deepEqual(createBackupSnapshot(original).data, before)
  store.close()
})

test('migration validates before committing and aborts on asynchronous validation or legacy conflicts', async () => {
  const { legacy, store } = await setup()
  const before = createBackupSnapshot(legacy).data
  await assert.rejects(store.migrate(() => { throw new Error('invalid financial record') }), /invalid financial record/)
  assert.equal(await store.read(), null)
  await assert.rejects(store.migrate(() => Promise.resolve()), /must be synchronous/)
  assert.equal(await store.read(), null)
  await assert.rejects(store.migrate(() => legacy.setItem(DEBT_STORAGE_KEY, '{"external":"change"}')), /changed during migration/)
  assert.equal(await store.read(), null)
  assert.equal(legacy.getItem(DEBT_STORAGE_KEY), '{"external":"change"}')
  legacy.setItem(DEBT_STORAGE_KEY, before[DEBT_STORAGE_KEY])
  const result = await store.migrate(validate)
  assert.deepEqual(result.legacy, before)
  assert.deepEqual(result.data, before)
  store.close()
})

test('migration remains pending until read-back validation succeeds and can then be safely resumed', async () => {
  const { legacy, store } = await setup()
  const before = createBackupSnapshot(legacy).data
  let validations = 0
  await assert.rejects(store.migrate(() => {
    validations += 1
    if (validations === 2) throw new Error('read-back verification failed')
  }), /read-back verification failed/)

  const pending = await store.read()
  assert.equal(pending.migrationStatus, 'pending')
  assert.deepEqual(pending.legacy, before)
  assert.deepEqual(pending.data, before)
  assert.deepEqual(createBackupSnapshot(legacy).data, before)

  const completed = await store.migrate(validate)
  assert.equal(completed.migrationStatus, 'complete')
  assert.deepEqual(completed.data, before)
  assert.deepEqual(createBackupSnapshot(legacy).data, before)
  store.close()
})

test('a legacy change during snapshot creation prevents migration', async () => {
  const original = fixture()
  let debtReads = 0
  const legacy = {
    getItem(key) {
      if (key === DEBT_STORAGE_KEY && ++debtReads === 2) original.setItem(key, '{"legacy":"updated"}')
      return original.getItem(key)
    }
  }
  const { store } = await setup(legacy)
  await assert.rejects(store.migrate(), /changed during migration/)
  assert.equal(await store.read(), null)
  assert.equal(original.getItem(DEBT_STORAGE_KEY), '{"legacy":"updated"}')
  store.close()
})

test('legacy changes block further staged writes without changing either copy', async () => {
  const { legacy, store } = await setup()
  const before = await store.migrate()
  legacy.setItem(DEBT_STORAGE_KEY, '{"externally":"changed"}')
  await assert.rejects(store.verifyLegacy(), /Legacy financial data changed/)
  await assert.rejects(store.migrate(), /Legacy financial data changed/)
  await assert.rejects(store.commit(0, { [ACCOUNT_STORAGE_KEY]: '{}' }, validate), /Legacy financial data changed/)
  assert.deepEqual(await store.read(), before)
  assert.equal(legacy.getItem(DEBT_STORAGE_KEY), '{"externally":"changed"}')
  store.close()
})

test('a validated JSON backup can be staged atomically without changing legacy data', async () => {
  const { legacy, store } = await setup()
  const before = await store.migrate()
  const source = fixture()
  source.setItem(PAYOFF_PLAN_STORAGE_KEY, '{"version":1,"method":"snowball","extraMonthlyPayment":0,"debtChoices":[],"customOrder":[]}')
  const backup = parseBackup(JSON.stringify(createBackupSnapshot(source)), legacy).backup
  const restored = await store.commit(0, backup.data, validate)
  assert.deepEqual(restored.data, backup.data)
  assert.deepEqual(createBackupSnapshot(legacy).data, before.legacy)
  store.close()
})
