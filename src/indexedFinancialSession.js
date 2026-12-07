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

async function requestPersistence(storageManager) {
  if (typeof storageManager?.persist !== 'function') return { status: 'unavailable' }
  try {
    return { status: await storageManager.persist() ? 'granted' : 'denied' }
  } catch (error) {
    return { status: 'error', message: error.message }
  }
}

export async function readIndexedFinancialRecovery(options) {
  const store = await openStagedFinancialStore(options)
  try {
    return await store.read()
  } finally {
    store.close()
  }
}

// Not used by app startup until all writers and legacy-tab cutover are safe.
export async function initializeIndexedFinancialSession(options) {
  const store = await openStagedFinancialStore(options)
  let state
  try {
    state = await store.migrate(validate)
    validate(storageFor(state.data))
  } catch (error) {
    store.close()
    throw error
  }
  const persistence = await requestPersistence(options.storageManager ?? globalThis.navigator?.storage)
  let closed = false
  let activeTransactions = 0
  const listeners = new Set()
  let channel = null
  if (typeof window !== 'undefined' && typeof window.BroadcastChannel === 'function') {
    try {
      channel = new window.BroadcastChannel(`money-honey-indexed:${options.name}`)
      channel.onmessage = () => { for (const listener of listeners) listener() }
    } catch (error) {
      console.warn('Financial update notifications unavailable; foreground checks remain active.', error)
    }
  }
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
    persistence,
    subscribe(listener) {
      if (closed) throw new Error('The financial storage session is closed.')
      if (typeof listener !== 'function') throw new Error('A financial update listener is required.')
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    close() {
      closed = true
      channel?.close()
      listeners.clear()
      store.close()
    },
    async transaction(operation) {
      if (closed) throw new Error('The financial storage session is closed.')
      if (typeof operation !== 'function') throw new Error('A financial operation is required.')
      activeTransactions += 1
      try {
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
        if (committed.revision !== before.revision && channel) {
          try { channel.postMessage({ revision: committed.revision }) }
          catch (error) { console.warn('Financial update notification failed; foreground checks remain active.', error) }
        }
        return result
      } finally {
        activeTransactions -= 1
      }
    },
    // Call only after closing editors that might contain values from the previous revision.
    async refresh({ canApply = () => true } = {}) {
      if (closed) throw new Error('The financial storage session is closed.')
      if (activeTransactions) throw new Error('A financial update is in progress. Try refreshing again.')
      const current = await store.verifyLegacy()
      validate(storageFor(current.data))
      if (closed) throw new Error('The financial storage session is closed.')
      if (activeTransactions) throw new Error('A financial update is in progress. Try refreshing again.')
      if (current.revision > state.revision && canApply()) {
        const before = state
        state = current
        notifyFinancialStorageChanges(before.data, current.data)
      }
      return state.revision
    }
  }
}
