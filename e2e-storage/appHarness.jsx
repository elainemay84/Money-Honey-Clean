import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import App from '../src/App.jsx'
import PayoffPlanner from '../src/PayoffPlanner.jsx'
import { downloadBackup } from '../src/backupData.js'
import { loadDebts } from '../src/debtData.js'
import { initializeIndexedFinancialSession, readIndexedFinancialRecovery } from '../src/indexedFinancialSession.js'
import '../src/index.css'

const root = createRoot(document.getElementById('root'))
const options = { name: 'synthetic-full-app-integration', legacyStorage: localStorage }

function Recovery({ error }) {
  const [notice, setNotice] = useState('')
  async function exportCopy(copy) {
    try {
      if (copy === 'legacy') downloadBackup(localStorage)
      else {
        const state = await readIndexedFinancialRecovery(options)
        if (!state) throw new Error('No staged snapshot is available.')
        const values = copy === 'original' ? state.legacy : state.data
        downloadBackup({ getItem: key => values[key] ?? null })
      }
      setNotice('')
    } catch (failure) {
      setNotice(`Backup export failed: ${failure.message}`)
    }
  }
  return <main>
    <h1>Financial data could not be opened</h1>
    <p role="alert">{error.message}</p>
    <p>Existing records were not overwritten. Export copies before reviewing a conflict; retry only when it is safe.</p>
    <button type="button" onClick={() => exportCopy('legacy')}>Export current local data</button>
    <button type="button" onClick={() => exportCopy('original')}>Export original snapshot</button>
    <button type="button" onClick={() => exportCopy('staged')}>Export staged data</button>
    <button type="button" onClick={() => location.reload()}>Retry</button>
    {notice && <p role="alert">{notice}</p>}
  </main>
}

try {
  const session = await initializeIndexedFinancialSession(options)
  window.indexedSession = session
  root.render(location.search === '?planner'
    ? <PayoffPlanner debts={loadDebts(session.storage)} indexedSession={session} onClose={() => {}} />
    : <App indexedSession={session} />)
} catch (error) {
  root.render(<Recovery error={error} />)
}
