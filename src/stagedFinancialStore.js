import { BACKUP_STORAGE_KEYS } from './backupData.js'

// This store is an isolated migration prototype, not an app storage authority.
const STORE = 'state'
const STATE_KEY = 'staged'
const SCHEMA_VERSION = 1

function readLegacy(storage) {
  return Object.fromEntries(BACKUP_STORAGE_KEYS.map(key => [key, storage.getItem(key)]))
}

function sameValues(left, right) {
  return BACKUP_STORAGE_KEYS.every(key => left[key] === right[key])
}

function validValues(values) {
  return values && typeof values === 'object' && !Array.isArray(values)
    && Object.keys(values).length === BACKUP_STORAGE_KEYS.length
    && BACKUP_STORAGE_KEYS.every(key => Object.hasOwn(values, key)
      && (values[key] === null || typeof values[key] === 'string'))
}

function checkState(state) {
  if (!state || state.schemaVersion !== SCHEMA_VERSION || !Number.isSafeInteger(state.revision)
    || state.revision < 0 || !validValues(state.legacy) || !validValues(state.data)) {
    throw new Error('The staged financial data is invalid; the original data was not changed.')
  }
  return state
}

function runTransaction(db, mode, perform) {
  return new Promise((resolve, reject) => {
    let result
    let failure
    const transaction = db.transaction(STORE, mode)
    transaction.oncomplete = () => resolve(result)
    transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('The financial transaction was aborted.'))
    transaction.onerror = () => {}
    const request = transaction.objectStore(STORE).get(STATE_KEY)
    request.onsuccess = () => {
      try {
        result = perform(request.result, transaction.objectStore(STORE))
      } catch (error) {
        failure = error
        transaction.abort()
      }
    }
  })
}

export async function openStagedFinancialStore({ name, legacyStorage, indexedDB = globalThis.indexedDB }) {
  if (typeof name !== 'string' || !name || !legacyStorage || !indexedDB) {
    throw new Error('A database name, legacy storage, and IndexedDB are required.')
  }
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1)
    let blocked = false
    request.onupgradeneeded = () => request.result.createObjectStore(STORE)
    request.onblocked = () => {
      blocked = true
      reject(new Error('The staged financial database is blocked by another connection.'))
    }
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      if (blocked) request.result.close()
      else resolve(request.result)
    }
  })
  db.onversionchange = () => db.close()

  const read = () => runTransaction(db, 'readonly', state => state === undefined ? null : checkState(state))
  const verifyLegacy = async () => {
    const state = await read()
    if (!state) throw new Error('No staged financial snapshot exists.')
    if (!sameValues(state.legacy, readLegacy(legacyStorage))) {
      throw new Error('Legacy financial data changed; the staged snapshot cannot be used.')
    }
    return state
  }
  const recoveryCopies = async () => {
    const state = await read()
    return {
      original: state?.legacy ?? null,
      staged: state?.data ?? null,
      current: readLegacy(legacyStorage)
    }
  }

  return {
    close: () => db.close(),
    read,
    verifyLegacy,
    recoveryCopies,
    async migrate(validate) {
      if (validate !== undefined && typeof validate !== 'function') {
        throw new Error('Financial validation must be a synchronous function.')
      }
      const legacy = readLegacy(legacyStorage)
      if (!validValues(legacy)) throw new Error('Legacy financial data could not be read; nothing was changed.')
      await runTransaction(db, 'readwrite', (existing, store) => {
        if (!sameValues(legacy, readLegacy(legacyStorage))) {
          throw new Error('Legacy financial data changed during migration.')
        }
        if (existing !== undefined) {
          if (!sameValues(checkState(existing).legacy, legacy)) {
            throw new Error('Legacy financial data changed; the staged snapshot cannot be used.')
          }
          if (validate) {
            const result = validate(Object.freeze({ getItem: key => Object.hasOwn(existing.data, key) ? existing.data[key] : null }))
            if (result && typeof result.then === 'function') throw new Error('Financial validation must be synchronous.')
          }
          return
        }
        if (validate) {
          const result = validate(Object.freeze({ getItem: key => Object.hasOwn(legacy, key) ? legacy[key] : null }))
          if (result && typeof result.then === 'function') throw new Error('Financial validation must be synchronous.')
          if (!sameValues(legacy, readLegacy(legacyStorage))) {
            throw new Error('Legacy financial data changed during migration.')
          }
        }
        store.add({ schemaVersion: SCHEMA_VERSION, revision: 0, legacy, data: legacy }, STATE_KEY)
      })
      const state = await verifyLegacy()
      if (state.revision === 0 && !sameValues(state.data, legacy)) {
        throw new Error('The staged financial data could not be verified.')
      }
      return state
    },
    async commit(expectedRevision, changes, validate) {
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0
        || !changes || typeof changes !== 'object' || Array.isArray(changes)
        || typeof validate !== 'function') {
        throw new Error('A revision, financial changes, and synchronous validation are required.')
      }
      for (const [key, value] of Object.entries(changes)) {
        if (!BACKUP_STORAGE_KEYS.includes(key) || (value !== null && typeof value !== 'string')) {
          throw new Error('The staged financial update contains an unsupported value.')
        }
      }
      return runTransaction(db, 'readwrite', (existing, store) => {
        const state = checkState(existing)
        if (state.revision !== expectedRevision) throw new Error('Financial data changed; reopen the record and try again.')
        if (!sameValues(state.legacy, readLegacy(legacyStorage))) {
          throw new Error('Legacy financial data changed; the staged snapshot cannot be used.')
        }
        const data = { ...state.data, ...changes }
        const validationResult = validate(Object.freeze({ getItem: key => Object.hasOwn(data, key) ? data[key] : null }))
        if (validationResult && typeof validationResult.then === 'function') {
          throw new Error('Financial validation must be synchronous.')
        }
        if (!sameValues(state.legacy, readLegacy(legacyStorage))) {
          throw new Error('Legacy financial data changed; the staged snapshot cannot be used.')
        }
        if (sameValues(data, state.data)) return state
        const next = { ...state, revision: state.revision + 1, data }
        if (!Number.isSafeInteger(next.revision)) throw new Error('Financial revision limit reached.')
        store.put(next, STATE_KEY)
        return next
      })
    }
  }
}
