import assert from 'node:assert/strict'
import test from 'node:test'
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb'
import { calculateAccountBalances } from './accountBalances.js'
import { loadSavedAccountData, saveAccountData } from './accountStorage.js'
import { createBackupSnapshot } from './backupData.js'
import { initializeIndexedFinancialSession } from './indexedFinancialSession.js'
import { createTransfer, deleteTransfer, updateTransfer } from './transferData.js'

function storage() {
  const data = new Map()
  return {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: key => data.delete(key)
  }
}

function fixture() {
  const legacy = storage()
  saveAccountData([
    { id: 1, name: 'Checking', openingBalance: 200 },
    { id: 2, name: 'Savings', openingBalance: 50 }
  ], [{ id: 1, accountId: 1, name: 'Unrelated', amount: -10, date: '2098-01-01', cleared: true }], legacy)
  return legacy
}

const transfer = { fromAccountId: 1, toAccountId: 2, amount: 25, date: '2098-01-02', name: 'Synthetic transfer', cleared: false }
const balance = (data, id) => calculateAccountBalances(
  data.accounts.find(account => account.id === id).openingBalance,
  data.transactions.filter(item => item.accountId === id)
).available

test('paired transfers create, edit, reopen and delete together without changing unrelated records', async () => {
  const legacy = fixture()
  const original = createBackupSnapshot(legacy).data
  const options = { name: 'transfer-test', indexedDB: new IDBFactory(), legacyStorage: legacy }
  let session = await initializeIndexedFinancialSession(options)
  const created = await session.transaction(draft => createTransfer(transfer, draft))
  let data = loadSavedAccountData(session.storage)
  let pair = data.transactions.filter(item => item.transferId === created.transferId)
  assert.equal(pair.length, 2)
  assert.deepEqual(pair.map(item => item.amount), [-25, 25])
  assert.deepEqual([balance(data, 1), balance(data, 2)], [165, 75])
  await session.transaction(draft => updateTransfer(created.id, JSON.stringify(pair), {
    amount: 40, date: '2098-01-03', name: 'Changed'
  }, draft))
  data = loadSavedAccountData(session.storage)
  pair = data.transactions.filter(item => item.transferId === created.transferId)
  assert.deepEqual(pair.map(item => [item.amount, item.date]), [[-40, '2098-01-03'], [40, '2098-01-03']])
  assert.deepEqual([balance(data, 1), balance(data, 2)], [150, 90])
  assert.deepEqual(data.transactions[0], JSON.parse(original['money-honey-account-data']).transactions[0])
  session.close()
  session = await initializeIndexedFinancialSession(options)
  assert.deepEqual(loadSavedAccountData(session.storage).transactions.filter(item => item.transferId === created.transferId), pair)
  await session.transaction(draft => deleteTransfer(created.id, JSON.stringify(pair), draft))
  data = loadSavedAccountData(session.storage)
  assert.deepEqual([balance(data, 1), balance(data, 2)], [190, 50])
  assert.equal(data.transactions.length, 1)
  assert.deepEqual(createBackupSnapshot(legacy).data, original)
  session.close()
})

test('failed writes and stale transfer edits never commit either side', async () => {
  const legacy = fixture()
  const options = { name: 'transfer-failure', indexedDB: new IDBFactory(), legacyStorage: legacy }
  const first = await initializeIndexedFinancialSession(options)
  const before = createBackupSnapshot(first.storage).data
  await assert.rejects(first.transaction(draft => {
    createTransfer(transfer, draft)
    throw new Error('simulated failure after staging both sides')
  }), /simulated failure after staging/)
  assert.deepEqual(createBackupSnapshot(first.storage).data, before)
  const originalPut = IDBObjectStore.prototype.put
  try {
    IDBObjectStore.prototype.put = function () { throw new Error('simulated transfer write failure') }
    await assert.rejects(first.transaction(draft => createTransfer(transfer, draft)), /simulated transfer write failure/)
  } finally {
    IDBObjectStore.prototype.put = originalPut
  }
  assert.deepEqual(createBackupSnapshot(first.storage).data, before)
  const created = await first.transaction(draft => createTransfer(transfer, draft))
  const other = await initializeIndexedFinancialSession(options)
  const pair = loadSavedAccountData(first.storage).transactions.filter(item => item.transferId === created.transferId)
  await first.transaction(draft => updateTransfer(created.id, JSON.stringify(pair), {
    amount: 40, date: transfer.date
  }, draft))
  const committed = createBackupSnapshot(first.storage).data
  await assert.rejects(first.transaction(draft => updateTransfer(created.id, JSON.stringify(pair), {
    amount: 50, date: transfer.date
  }, draft)), /changed/)
  assert.deepEqual(createBackupSnapshot(first.storage).data, committed)
  await assert.rejects(other.transaction(draft => deleteTransfer(created.id, JSON.stringify(pair), draft)), /changed/)
  assert.deepEqual(createBackupSnapshot(first.storage).data, committed)
  first.close()
  other.close()
})

test('orphaned, mismatched and financially linked transfers are rejected without changes', async () => {
  const legacy = fixture()
  const options = { name: 'transfer-invalid', indexedDB: new IDBFactory(), legacyStorage: legacy }
  const session = await initializeIndexedFinancialSession(options)
  const created = await session.transaction(draft => createTransfer(transfer, draft))
  const pair = loadSavedAccountData(session.storage).transactions.filter(item => item.transferId === created.transferId)
  const before = createBackupSnapshot(session.storage).data
  await assert.rejects(session.transaction(draft => updateTransfer(created.id, '[]', {
    amount: 30, date: transfer.date
  }, draft)), /changed/)
  await assert.rejects(session.transaction(draft => createTransfer({ ...transfer, toAccountId: 1 }, draft)), /different active accounts/)
  assert.deepEqual(createBackupSnapshot(session.storage).data, before)
  const malformed = storage()
  const original = loadSavedAccountData(session.storage)
  saveAccountData(original.accounts, original.transactions.filter(item => item.id !== pair[1].id), malformed)
  const malformedBefore = createBackupSnapshot(malformed).data
  assert.throws(() => deleteTransfer(created.id, JSON.stringify([pair[0]]), malformed), /incomplete or inconsistent/)
  assert.deepEqual(createBackupSnapshot(malformed).data, malformedBefore)
  const mismatched = original.transactions.map(item => item.id === pair[1].id ? { ...item, amount: 24 } : item)
  saveAccountData(original.accounts, mismatched, malformed)
  const mismatchBefore = createBackupSnapshot(malformed).data
  assert.throws(() => deleteTransfer(created.id, JSON.stringify(pair), malformed), /incomplete or inconsistent/)
  assert.deepEqual(createBackupSnapshot(malformed).data, mismatchBefore)
  const linked = original.transactions.map(item => item.id === pair[1].id ? { ...item, linkedDebtId: 99 } : item)
  saveAccountData(original.accounts, linked, malformed)
  const linkedBefore = createBackupSnapshot(malformed).data
  assert.throws(() => deleteTransfer(created.id, JSON.stringify(linked.filter(item => item.transferId === created.transferId)), malformed), /linked to other financial records/)
  assert.deepEqual(createBackupSnapshot(malformed).data, linkedBefore)
  const partiallyLinked = original.transactions.map(item => item.id === pair[1].id
    ? { ...item, linkedOccurrenceType: 'bill' } : item)
  saveAccountData(original.accounts, partiallyLinked, malformed)
  const partialBefore = createBackupSnapshot(malformed).data
  assert.throws(() => deleteTransfer(created.id,
    JSON.stringify(partiallyLinked.filter(item => item.transferId === created.transferId)), malformed), /linked to other financial records/)
  assert.deepEqual(createBackupSnapshot(malformed).data, partialBefore)
  session.close()
})

test('changing only a transfer description preserves different historical dates and unrelated fields', async () => {
  const legacy = fixture()
  const options = { name: 'transfer-history', indexedDB: new IDBFactory(), legacyStorage: legacy }
  const session = await initializeIndexedFinancialSession(options)
  const created = await session.transaction(draft => createTransfer(transfer, draft))
  await session.transaction(draft => {
    const data = loadSavedAccountData(draft)
    data.transactions.find(item => item.transferId === created.transferId && item.id !== created.id).date = '2098-01-04'
    saveAccountData(data.accounts, data.transactions, draft)
  })
  const before = loadSavedAccountData(session.storage).transactions.filter(item => item.transferId === created.transferId)
  await session.transaction(draft => updateTransfer(created.id, JSON.stringify(before), {
    amount: 25, date: '2098-01-02', name: 'Renamed'
  }, draft))
  const after = loadSavedAccountData(session.storage).transactions.filter(item => item.transferId === created.transferId)
  assert.deepEqual(after, [{ ...before[0], name: 'Renamed' }, before[1]])
  session.close()
})
