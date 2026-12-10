import assert from 'node:assert/strict'
import test from 'node:test'
import { BACKUP_STORAGE_KEYS, createBackupSnapshot, restoreBackup } from './backupData.js'
import {
  chooseLocalFinancialStorage,
  FINANCIAL_STORAGE_PREFERENCE_KEY,
  getFinancialStoragePreference,
  setFinancialStoragePreference
} from './financialStoragePreference.js'

function storage() {
  const values = new Map()
  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key)
  }
}

test('local-storage choice persists and backup restoration cannot reset storage preference', () => {
  const current = storage()
  chooseLocalFinancialStorage(current)
  const backup = createBackupSnapshot(storage())

  assert.equal(getFinancialStoragePreference(current), 'local')
  assert.equal(BACKUP_STORAGE_KEYS.includes(FINANCIAL_STORAGE_PREFERENCE_KEY), false)
  restoreBackup(backup, current)
  assert.equal(getFinancialStoragePreference(current), 'local')

  setFinancialStoragePreference('indexed', current)
  assert.equal(getFinancialStoragePreference(current), 'indexed')
  restoreBackup(backup, current)
  assert.equal(getFinancialStoragePreference(current), 'indexed')
})
