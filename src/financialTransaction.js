import { loadSavedAccountData } from './accountStorage.js'
import { loadBillData } from './billData.js'
import { loadDebtData } from './debtData.js'

const DRAFT = Symbol('financial transaction draft')

export const FINANCIAL_STORAGE_KEYS = [
  'money-honey-account-data',
  'money-honey-bills',
  'money-honey-debts'
]

const EVENTS = {
  'money-honey-account-data': 'money-honey-accounts-updated',
  'money-honey-bills': 'money-honey-bills-updated',
  'money-honey-debts': 'money-honey-debts-updated',
  'money-honey-pay-schedule': 'money-honey-pay-schedule-updated',
  'money-honey-budgets': 'money-honey-budgets-updated',
  'money-honey-manual-budgets': 'money-honey-budgets-updated',
  'money-honey-smart-budgets': 'money-honey-budgets-updated',
  'money-honey-smart-dismissed': 'money-honey-budgets-updated',
  'money-honey-budget-mode': 'money-honey-budget-settings-updated',
  'money-honey-budget-settings': 'money-honey-budget-settings-updated',
  'money-honey-categories': 'money-honey-categories-updated',
  'money-honey-theme-settings': 'money-honey-theme-updated',
  'money-honey-custom-themes': 'money-honey-theme-updated',
  'money-honey-transaction-sort': 'money-honey-transaction-sort-updated',
  'money-honey-appearance-size': 'money-honey-appearance-updated'
}

export function isFinancialDraft(storage) {
  return storage?.[DRAFT] === true
}

function validateFinancialStorage(storage) {
  if (storage.getItem(FINANCIAL_STORAGE_KEYS[0]) !== null) loadSavedAccountData(storage)
  if (storage.getItem(FINANCIAL_STORAGE_KEYS[1]) !== null) loadBillData([], storage)
  if (storage.getItem(FINANCIAL_STORAGE_KEYS[2]) !== null) loadDebtData(storage)
}

export function notifyFinancialStorageChanges(previous, current) {
  if (typeof window === 'undefined') return
  const events = new Set(Object.keys(EVENTS)
    .filter(key => previous[key] !== current[key])
    .map(key => EVENTS[key]))
  for (const event of events) window.dispatchEvent(new Event(event))
}

export function withFinancialTransaction(storage, operation, { notify = true, keys = FINANCIAL_STORAGE_KEYS } = {}) {
  if (isFinancialDraft(storage)) return operation(storage)
  validateFinancialStorage(storage)
  const previous = new Map(keys.map(key => [key, storage.getItem(key)]))
  const values = new Map(previous)
  const draft = {
    [DRAFT]: true,
    getItem: key => values.has(key) ? values.get(key) : storage.getItem(key),
    setItem(key, value) {
      if (!values.has(key)) throw new Error('Unsupported financial transaction storage key.')
      values.set(key, String(value))
    },
    removeItem(key) {
      if (!values.has(key)) throw new Error('Unsupported financial transaction storage key.')
      values.set(key, null)
    }
  }
  const result = operation(draft)
  validateFinancialStorage(draft)
  const changed = keys.filter(key => values.get(key) !== previous.get(key))
  if (keys.some(key => storage.getItem(key) !== previous.get(key))) {
    throw new Error('Financial data changed while saving. Reopen the record and try again.')
  }
  const written = []
  try {
    for (const key of changed) {
      const value = values.get(key)
      written.push(key)
      if (value === null) storage.removeItem(key)
      else storage.setItem(key, value)
      if (storage.getItem(key) !== value) throw new Error('Could not verify the saved financial data.')
    }
  } catch (error) {
    const failures = []
    for (const key of written.reverse()) {
      try {
        const value = previous.get(key)
        if (storage.getItem(key) !== value) {
          if (value === null) storage.removeItem(key)
          else storage.setItem(key, value)
        }
        if (storage.getItem(key) !== value) throw new Error('Could not verify restored financial data.')
      } catch (failure) {
        failures.push(failure)
      }
    }
    if (failures.length) {
      throw new AggregateError([error, ...failures], 'The financial update failed and the previous data could not be fully restored.')
    }
    throw error
  }
  if (notify) notifyFinancialStorageChanges(Object.fromEntries(previous), Object.fromEntries(values))
  return result
}
