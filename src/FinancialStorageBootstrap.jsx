import { useEffect, useRef, useState } from 'react'
import App from './App.jsx'
import { downloadBackup } from './backupData.js'
import {
  initializeIndexedFinancialSession,
  readIndexedFinancialRecovery
} from './indexedFinancialSession.js'
import {
  chooseLocalFinancialStorage,
  getFinancialStoragePreference,
  setFinancialStoragePreference
} from './financialStoragePreference.js'
import { openStagedFinancialStore } from './stagedFinancialStore.js'
import {
  FONT_STYLES,
  getThemeBackground,
  getThemeStyle,
  LINE_SPACING,
  loadThemeSettings,
  previewTextColor
} from './themeData.js'
import { MASTER_LAYOUT } from './layoutData.js'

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
  const activeTheme = loadThemeSettings()
  const themeStyle = getThemeStyle(activeTheme.themeId)
  const isCustomTheme = activeTheme.themeId.startsWith('custom-')
  const themeBackground = getThemeBackground(activeTheme)
  const isGradientBackground = activeTheme.backgroundStyle?.type === 'gradient'
  const themeBackgroundImage = isGradientBackground
    ? themeBackground
    : isCustomTheme ? 'none' : themeStyle.pattern
  const themeBackgroundSize = isGradientBackground || isCustomTheme ? 'auto' : themeStyle.patternSize
  const themeColor = isGradientBackground
    ? activeTheme.backgroundStyle.color1 ?? activeTheme.colors.background
    : activeTheme.colors.background
  const themeStatusColor = themeStyle.statusBar ?? themeColor
  const isDarkTheme = previewTextColor(themeColor) === '#fffaf2'
  const themeBorder = themeStyle.cardBorder ?? `${activeTheme.colors.accent}66`
  const themeVariables = {
    '--theme-background': themeBackground,
    '--theme-card': activeTheme.colors.card,
    '--theme-card-surface': themeStyle.cardBackground ?? activeTheme.colors.card,
    '--theme-accent': activeTheme.colors.accent,
    '--theme-text': activeTheme.colors.text,
    '--theme-secondary-text': themeStyle.secondaryText ?? previewTextColor(activeTheme.colors.card),
    '--theme-muted-text': themeStyle.secondaryText ?? previewTextColor(activeTheme.colors.card),
    '--theme-card-padding': MASTER_LAYOUT.cardPadding,
    '--theme-card-gap': MASTER_LAYOUT.cardGap,
    '--theme-card-border': themeBorder,
    '--theme-divider': themeStyle.dividerColor ?? `${activeTheme.colors.accent}40`,
    '--theme-border': themeBorder,
    '--theme-heading-font': FONT_STYLES[activeTheme.headingFont].family,
    '--theme-body-font': FONT_STYLES[activeTheme.bodyFont].family,
    '--theme-line-spacing': LINE_SPACING[activeTheme.lineSpacing ?? 'normal'],
    '--theme-radius': MASTER_LAYOUT.cardRadius,
    '--theme-shadow': activeTheme.themeId === 'moody-plum'
      ? '0 4px 12px rgba(0, 0, 0, 0.25), inset 0 1px 0 rgba(255, 255, 255, 0.05)'
      : themeStyle.shadow,
    '--theme-pattern': isGradientBackground
      ? themeBackground
      : isCustomTheme ? 'none' : themeStyle.pattern,
    '--theme-pattern-size': isGradientBackground || isCustomTheme ? 'auto' : themeStyle.patternSize,
    '--theme-button-text': previewTextColor(activeTheme.colors.accent, '#000000', '#FFFFFF'),
    '--theme-separator-text': themeStyle.navActive ?? activeTheme.colors.accent
  }

  useEffect(() => {
    const root = document.documentElement
    root.style.setProperty('--app-background', themeBackground)
    root.style.setProperty('--app-status-background', themeStatusColor)
    root.style.setProperty('--app-status-scrim', isDarkTheme ? 'transparent' : 'rgba(0, 0, 0, 0.65)')
    root.style.setProperty('--app-background-image', themeBackgroundImage)
    root.style.setProperty('--app-background-size', themeBackgroundSize)
    root.style.colorScheme = isDarkTheme ? 'dark' : 'light'

    const themeColorMeta = document.querySelector('meta[name="theme-color"]')
    if (themeColorMeta) themeColorMeta.setAttribute('content', themeStatusColor)
  }, [isDarkTheme, themeBackground, themeBackgroundImage, themeBackgroundSize, themeStatusColor])

  async function inspectStorage() {
    if (inspection.current) return inspection.current
    setMode('checking')
    setFailure(null)
    const pending = (async () => {
      let store
      let canContinueWithLocal = false
      try {
        store = await openStagedFinancialStore(options())
        const state = await store.read()
        if (!state) {
          setHasStagedData(false)
          setCanContinueLocal(true)
          if (getFinancialStoragePreference() === 'local') {
            store.close()
            store = null
            setMode('legacy')
            return null
          }
          if (getFinancialStoragePreference() === 'indexed') {
            throw new Error('Secure storage was previously upgraded, but its saved financial data is missing. Your existing local data was not changed.')
          }
          setMode('upgrade')
          return null
        }
        if (state.migrationStatus === 'pending'
          && getFinancialStoragePreference() === 'local') {
          store.close()
          store = null
          setMode('legacy')
          return null
        }
        setHasStagedData(true)
        await store.verifyLegacy()
        canContinueWithLocal = state.migrationStatus === 'pending'
        store.close()
        store = null
        const activeSession = await initializeIndexedFinancialSession(options())
        try {
          setFinancialStoragePreference('indexed')
        } catch (error) {
          console.warn('Secure storage status could not be mirrored to local storage; the verified IndexedDB migration record remains authoritative.', error)
        }
        setSession(activeSession)
        setMode('app')
        return activeSession
      } catch (error) {
        setFailure(error)
        setMode('recovery')
        if (store) {
          try { setHasStagedData(Boolean(await store.read())) } catch { setHasStagedData(false) }
        }
        setCanContinueLocal(canContinueWithLocal)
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

  function continueWithLocalStorage() {
    try {
      chooseLocalFinancialStorage()
      setFailure(null)
      setMode('legacy')
    } catch (error) {
      setFailure(error)
      setCanContinueLocal(true)
      setMode('recovery')
    }
  }

  async function startMigration() {
    if (busy.current || !backupDownloaded || !backupConfirmed || !otherTabsClosed) return
    busy.current = true
    setMode('migrating')
    setFailure(null)
    try {
      const activeSession = await initializeIndexedFinancialSession(options())
      try {
        setFinancialStoragePreference('indexed')
      } catch (error) {
        console.warn('Secure storage status could not be mirrored to local storage; the verified IndexedDB migration record remains authoritative.', error)
      }
      setSession(activeSession)
      setHasStagedData(true)
      setCanContinueLocal(false)
      setMode('app')
    } catch (error) {
      setFailure(error)
      setMode('recovery')
      let exists = false
      let canContinueLocal = false
      let store
      try {
        store = await openStagedFinancialStore(options())
        const state = await store.read()
        exists = Boolean(state)
        if (!state) {
          canContinueLocal = true
        } else if (state.migrationStatus === 'pending') {
          await store.verifyLegacy()
          canContinueLocal = true
        }
      } catch {
        exists = true
      } finally {
        store?.close()
      }
      setHasStagedData(exists)
      setCanContinueLocal(canContinueLocal)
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
      onContinueLocal={continueWithLocalStorage}
      onRetry={inspectStorage}
    />
  }
  if (mode === 'legacy') return <App onStartStorageUpgrade={() => {
    setBackupDownloaded(false)
    setBackupConfirmed(false)
    setOtherTabsClosed(false)
    setMode('upgrade')
  }} />
  if (mode === 'checking' || mode === 'migrating') {
    return <main aria-live="polite" style={{ maxWidth: 460, margin: '40px auto', padding: 20 }}>
      {mode === 'migrating' ? 'Verifying and upgrading your financial data…' : 'Checking saved financial data…'}
    </main>
  }
  return (
    <main
      className={`financial-storage-upgrade theme-${activeTheme.themeId}`}
      style={themeVariables}
    >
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
        <button type="button" onClick={continueWithLocalStorage}>Continue with existing local storage</button>
      </div>
    </main>
  )
}
