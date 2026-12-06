import { ACCOUNT_STORAGE_KEY, loadSavedAccountData } from './accountStorage.js'
import { BACKUP_STORAGE_KEYS } from './backupData.js'
import { SANITIZERS } from './backupSanitize.js'
import { BILL_STORAGE_KEY, PAY_SCHEDULE_STORAGE_KEY, loadBillData, loadPaySchedule } from './billData.js'
import { DEBT_STORAGE_KEY, loadDebtData } from './debtData.js'
import { notifyFinancialStorageChanges, withFinancialTransaction } from './financialTransaction.js'
import { PAYOFF_PLAN_STORAGE_KEY, loadPayoffPlan } from './payoffPlannerData.js'
import { openStagedFinancialStore } from './stagedFinancialStore.js'

function storageFor(values) {
  return {
    readOnly: true,
    getItem: key => Object.hasOwn(values, key) ? values[key] : null
  }
}

function validate(storage) {
  if (storage.getItem(ACCOUNT_STORAGE_KEY) !== null) loadSavedAccountData(storage)
  if (storage.getItem(BILL_STORAGE_KEY) !== null) loadBillData([], storage)
  if (storage.getItem(DEBT_STORAGE_KEY) !== null) loadDebtData(storage)
  if (storage.getItem(PAY_SCHEDULE_STORAGE_KEY) !== null) loadPaySchedule(storage)
  if (storage.getItem(PAYOFF_PLAN_STORAGE_KEY) !== null) loadPayoffPlan(storage)
}

// Not used by app startup until all writers and legacy-tab cutover are safe.
export async function initializeIndexedFinancialSession(options) {
  const store = await openStagedFinancialStore(options)
  let state
  try {
    state = await store.migrate()
    validate(storageFor(state.data))
  } catch (error) {
    store.close()
    throw error
  }
  let closed = false
  const storage = Object.freeze({
    readOnly: true,
    getItem(key) {
      if (closed) throw new Error('The financial storage session is closed.')
      return Object.hasOwn(state.data, key) ? state.data[key] : null
    },
    setItem() { throw new Error('Financial data must be saved in a transaction.') },
    removeItem() { throw new Error('Financial data must be saved in a transaction.') }
  })

  return {
    storage,
    close() {
      closed = true
      store.close()
    },
    async transaction(operation) {
      if (closed) throw new Error('The financial storage session is closed.')
      if (typeof operation !== 'function') throw new Error('A financial operation is required.')
      const before = state
      const values = { ...before.data }
      const draftStorage = {
        getItem: key => Object.hasOwn(values, key) ? values[key] : null,
        setItem: (key, value) => { values[key] = String(value) },
        removeItem: key => { values[key] = null }
      }
      const result = withFinancialTransaction(draftStorage, draft => {
        const value = operation(draft)
        if (value && typeof value.then === 'function') {
          throw new Error('Financial operations must be synchronous.')
        }
        return value
      }, { notify: false, keys: BACKUP_STORAGE_KEYS })
      const changes = Object.fromEntries(BACKUP_STORAGE_KEYS
        .filter(key => values[key] !== before.data[key])
        .map(key => [key, values[key]]))
      for (const [key, value] of Object.entries(changes)) {
        if (value !== null) SANITIZERS[key](value)
      }
      const committed = await store.commit(before.revision, changes, validate)
      state = committed
      notifyFinancialStorageChanges(before.data, committed.data)
      return result
    }
  }
}
