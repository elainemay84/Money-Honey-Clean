import { ACCOUNT_STORAGE_KEY, loadSavedAccountData } from './accountStorage.js'
import { BACKUP_STORAGE_KEYS } from './backupData.js'
import { SANITIZERS } from './backupSanitize.js'
import { BILL_STORAGE_KEY, PAY_SCHEDULE_STORAGE_KEY, loadBillData, loadPaySchedule } from './billData.js'
import { DEBT_STORAGE_KEY, loadDebtData } from './debtData.js'
import { notifyFinancialStorageChanges, withFinancialTransaction } from './financialTransaction.js'
import { PAYOFF_PLAN_STORAGE_KEY, loadPayoffPlan } from './payoffPlannerData.js'
import { openStagedFinancialStore } from './stagedFinancialStore.js'
import { getTransferPair } from './transferData.js'

function storageFor(values) {
  return {
    readOnly: true,
    getItem: key => Object.hasOwn(values, key) ? values[key] : null
  }
}

function validate(storage) {
  for (const key of BACKUP_STORAGE_KEYS) {
    const raw = storage.getItem(key)
    if (raw !== null) SANITIZERS[key](raw)
  }
  const accountData = storage.getItem(ACCOUNT_STORAGE_KEY) !== null ? loadSavedAccountData(storage) : null
  if (storage.getItem(BILL_STORAGE_KEY) !== null) loadBillData([], storage)
  const debtData = storage.getItem(DEBT_STORAGE_KEY) !== null ? loadDebtData(storage) : null
  if (storage.getItem(PAY_SCHEDULE_STORAGE_KEY) !== null) loadPaySchedule(storage)
  if (storage.getItem(PAYOFF_PLAN_STORAGE_KEY) !== null) loadPayoffPlan(storage)
  const accounts = new Set((accountData?.accounts ?? []).map(account => account.id))
  const transactions = new Map((accountData?.transactions ?? []).map(transaction => [transaction.id, transaction]))
  if ((accountData?.transactions ?? []).some(transaction => transaction.accountId != null && !accounts.has(transaction.accountId))) {
    throw new Error('A transaction references a missing account. The records were preserved for recovery.')
  }
  for (const transaction of accountData?.transactions ?? []) {
    if (transaction.transferId != null) getTransferPair(accountData.transactions, transaction)
  }
  for (const debt of debtData?.debts ?? []) {
    for (const payment of debt.paymentHistory) {
      if (payment.transactionId != null && !payment.reversedAt && !transactions.has(payment.transactionId)) {
        throw new Error('A debt payment references a missing transaction. The records were preserved for recovery.')
      }
    }
  }
  const bills = storage.getItem(BILL_STORAGE_KEY) === null ? { bills: [], incomes: [] } : loadBillData([], storage)
  for (const [kind, schedules] of [['Bill', bills.bills], ['Income', bills.incomes]]) {
    for (const schedule of schedules) {
      for (const payment of schedule.paymentHistory ?? []) {
        if (payment.transactionId != null && !transactions.has(payment.transactionId)) {
          throw new Error(`A bill or income payment references a missing transaction ${payment.transactionId} in ${kind} "${schedule.name}" (ID ${schedule.id}). The records were preserved for recovery.`)
        }
      }
    }
  }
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

// The app calls this only after the user confirms the backup and closes other instances.
export async function initializeIndexedFinancialSession(options) {
  const store = await openStagedFinancialStore(options)
  let state
  try {
    state = await store.read()
    if (state?.migrationStatus === 'complete') {
      state = await store.verifyLegacy()
    } else {
      state = await store.migrate(validate)
    }
    validate(storageFor(state.data))
  } catch (error) {
    store.close()
    throw error
  }
  const persistence = await requestPersistence(options.storageManager ?? globalThis.navigator?.storage)
  let closed = false
  let activeTransactions = 0
  let legacyConflict = null
  const listeners = new Set()
  const notifyListeners = () => { for (const listener of listeners) listener() }
  const lockForLegacyConflict = error => {
    if (!String(error?.message ?? error).includes('Legacy financial data changed')) return false
    legacyConflict = error instanceof Error ? error : new Error(String(error))
    notifyListeners()
    return true
  }
  const onLegacyStorage = event => {
    if (event?.key != null && !BACKUP_STORAGE_KEYS.includes(event.key)) return
    store.verifyLegacy().catch(lockForLegacyConflict)
  }
  let channel = null
  if (typeof window !== 'undefined' && typeof window.BroadcastChannel === 'function') {
    try {
      channel = new window.BroadcastChannel(`money-honey-indexed:${options.name}`)
      channel.onmessage = notifyListeners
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
  const observesLegacyStorage = typeof window !== 'undefined' && options.legacyStorage === window.localStorage
  if (observesLegacyStorage) window.addEventListener('storage', onLegacyStorage)

  return {
    storage,
    persistence,
    get legacyConflict() { return legacyConflict },
    subscribe(listener) {
      if (closed) throw new Error('The financial storage session is closed.')
      if (typeof listener !== 'function') throw new Error('A financial update listener is required.')
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    close() {
      closed = true
      channel?.close()
      if (observesLegacyStorage) window.removeEventListener('storage', onLegacyStorage)
      listeners.clear()
      store.close()
    },
    async recoveryCopies() {
      if (closed) throw new Error('The financial storage session is closed.')
      return store.recoveryCopies()
    },
    async transaction(operation) {
      if (closed) throw new Error('The financial storage session is closed.')
      if (legacyConflict) throw new Error(legacyConflict.message)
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
        const committed = await store.commit(before.revision, changes, validate).catch(error => {
          lockForLegacyConflict(error)
          throw error
        })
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
      if (legacyConflict) throw new Error(legacyConflict.message)
      if (activeTransactions) throw new Error('A financial update is in progress. Try refreshing again.')
      const current = await store.verifyLegacy().catch(error => {
        lockForLegacyConflict(error)
        throw error
      })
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
