export const FINANCIAL_STORAGE_PREFERENCE_KEY = 'money-honey-storage-preference-v1'

export function getFinancialStoragePreference(storage = globalThis.localStorage) {
  const preference = storage.getItem(FINANCIAL_STORAGE_PREFERENCE_KEY)
  return preference === 'local' || preference === 'indexed' ? preference : null
}

export function setFinancialStoragePreference(preference, storage = globalThis.localStorage) {
  if (preference !== 'local' && preference !== 'indexed') {
    throw new Error('A supported financial storage preference is required.')
  }
  storage.setItem(FINANCIAL_STORAGE_PREFERENCE_KEY, preference)
}

export function chooseLocalFinancialStorage(storage = globalThis.localStorage) {
  setFinancialStoragePreference('local', storage)
}
