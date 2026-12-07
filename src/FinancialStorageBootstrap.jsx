import { useEffect, useRef, useState } from 'react'
import App from './App.jsx'
import { downloadBackup } from './backupData.js'
import {
  initializeIndexedFinancialSession,
  readIndexedFinancialRecovery
} from './indexedFinancialSession.js'
import { openStagedFinancialStore } from './stagedFinancialStore.js'

export const PRODUCTION_FINANCIAL_DATABASE = 'money-honey-financial-store-v1'

function options() {
  return { name: PRODUCTION_FINANCIAL_DATABASE, legacyStorage: localStorage }
}

function RecoveryStorage({ error, hasStagedData, canContinueLocal, onContinueLocal, onRetry }) {
  const [exportError, setExportError] = useState('')

  async function exportCopy(copy) {
    try {
      if (copy === 'current') {
        downloadBackup(localStorage)
      } else {
        const recovery = await readIndexedFinancialRecovery(options())
        const values = recovery?.[copy]
        if (!values) throw new Error('No IndexedDB copy is available to export.')
        downloadBackup({ getItem: key => values[key] ?? null })
      }
      setExportError('')
    } catch (failure) {
      setExportError(failure.message)
    }
  }

  return (
    <main style={{ maxWidth: 520, margin: '40px auto', padding: 20, color: '#493320', background: '#FFF8ED', borderRadius: 16 }}>
      <h1>Financial data needs review</h1>
      <p role="alert">{error.message}</p>
      <p>Nothing was automatically merged, reset, or deleted. Export available copies before deciding what to do next.</p>
      <div style={{ display: 'grid', gap: 8 }}>
        <button type="button" onClick={() => exportCopy('current')}>Download current local data</button>
        {hasStagedData && <>
          <button type="button" onClick={() => exportCopy('original')}>Download original migration snapshot</button>
          <button type="button" onClick={() => exportCopy('staged')}>Download IndexedDB data</button>
        </>}
        {canContinueLocal && <button type="button" onClick={onContinueLocal}>Continue with existing local storage</button>}
        <button type="button" onClick={onRetry}>Retry verification</button>
      </div>
      {exportError && <p role="alert">Recovery export failed: {exportError}</p>}
    </main>
  )
}

export default function FinancialStorageBootstrap() {
  const [mode, setMode] = useState('checking')
  const [session, setSession] = useState(null)
  const [failure, setFailure] = useState(null)
  const [hasStagedData, setHasStagedData] = useState(false)
  const [canContinueLocal, setCanContinueLocal] = useState(false)
  const [backupDownloaded, setBackupDownloaded] = useState(false)
  const [backupConfirmed, setBackupConfirmed] = useState(false)
  const [otherTabsClosed, setOtherTabsClosed] = useState(false)
  const busy = useRef(false)
  const inspection = useRef(null)
  const mounted = useRef(false)

  async function inspectStorage() {
    if (inspection.current) return inspection.current
    setMode('checking')
    setFailure(null)
    const pending = (async () => {
      let store
      try {
        store = await openStagedFinancialStore(options())
        const state = await store.read()
        if (!state) {
          setHasStagedData(false)
          setCanContinueLocal(true)
          setMode('upgrade')
          return null
        }
        setHasStagedData(true)
        await store.verifyLegacy()
        store.close()
        store = null
        const activeSession = await initializeIndexedFinancialSession(options())
        setSession(activeSession)
        setMode('app')
        return activeSession
      } catch (error) {
        setFailure(error)
        setMode('recovery')
        if (store) {
          try { setHasStagedData(Boolean(await store.read())) } catch { setHasStagedData(false) }
        }
        setCanContinueLocal(false)
        return null
      } finally {
        store?.close()
      }
    })()
    inspection.current = pending
    try {
      return await pending
    } finally {
      if (inspection.current === pending) inspection.current = null
    }
  }

  useEffect(() => {
    mounted.current = true
    inspectStorage().then(activeSession => {
      if (!mounted.current) activeSession?.close()
    })
    return () => { mounted.current = false }
  }, [])

  useEffect(() => () => session?.close(), [session])

  async function startMigration() {
    if (busy.current || !backupDownloaded || !backupConfirmed || !otherTabsClosed) return
    busy.current = true
    setMode('migrating')
    setFailure(null)
    try {
      const activeSession = await initializeIndexedFinancialSession(options())
      setSession(activeSession)
      setHasStagedData(true)
      setCanContinueLocal(false)
      setMode('app')
    } catch (error) {
      setFailure(error)
      setMode('recovery')
      let exists = false
      try {
        const store = await openStagedFinancialStore(options())
        exists = Boolean(await store.read())
        store.close()
      } catch {
        exists = true
      }
      setHasStagedData(exists)
      setCanContinueLocal(!exists && !error.message.includes('Legacy financial data changed'))
    } finally {
      busy.current = false
    }
  }

  if (mode === 'app') return <App indexedSession={session} />
  if (mode === 'recovery' && failure) {
    return <RecoveryStorage
      error={failure}
      hasStagedData={hasStagedData}
      canContinueLocal={canContinueLocal}
      onContinueLocal={() => setMode('legacy')}
      onRetry={inspectStorage}
    />
  }
  if (mode === 'legacy') return <App />
  if (mode === 'checking' || mode === 'migrating') {
    return <main aria-live="polite" style={{ maxWidth: 460, margin: '40px auto', padding: 20 }}>
      {mode === 'migrating' ? 'Verifying and upgrading your financial data…' : 'Checking saved financial data…'}
    </main>
  }
  return (
    <main style={{ maxWidth: 520, margin: '40px auto', padding: 20, color: '#493320', background: '#FFF8ED', borderRadius: 16 }}>
      <h1>One-time secure storage upgrade</h1>
      <p>Money Honey can move your saved financial data and preferences into transactional browser storage. Your localStorage records will remain as a recovery copy.</p>
      <ol>
        <li>Close every other Money Honey tab, window, and installed app instance on this device.</li>
        <li>Download a recovery backup and confirm that it is saved somewhere safe.</li>
        <li>Confirm that you closed the other app instances, then start the upgrade.</li>
      </ol>
      <button type="button" onClick={() => {
        try {
          downloadBackup(localStorage)
          setBackupDownloaded(true)
        } catch (error) {
          setFailure(error)
          setMode('recovery')
        }
      }}>Download recovery backup</button>
      {backupDownloaded && <label style={{ display: 'block', marginTop: 10 }}>
        <input type="checkbox" checked={backupConfirmed} onChange={event => setBackupConfirmed(event.target.checked)} />
        I confirmed the recovery backup was saved.
      </label>}
      <label style={{ display: 'block', marginTop: 10 }}>
        <input type="checkbox" checked={otherTabsClosed} onChange={event => setOtherTabsClosed(event.target.checked)} />
        I closed all other Money Honey tabs and app instances.
      </label>
      <div style={{ display: 'grid', gap: 8, marginTop: 14 }}>
        <button type="button" disabled={!backupDownloaded || !backupConfirmed || !otherTabsClosed} onClick={startMigration}>
          Start one-time upgrade
        </button>
        <button type="button" onClick={() => setMode('legacy')}>Continue with existing local storage</button>
      </div>
    </main>
  )
}
