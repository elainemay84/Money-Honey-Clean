import { createRoot } from 'react-dom/client'
import App from '../src/App.jsx'
import PayoffPlanner from '../src/PayoffPlanner.jsx'
import { loadDebts } from '../src/debtData.js'
import { initializeIndexedFinancialSession } from '../src/indexedFinancialSession.js'
import '../src/index.css'

const root = createRoot(document.getElementById('root'))
try {
  const session = await initializeIndexedFinancialSession({
    name: 'synthetic-full-app-integration',
    legacyStorage: localStorage
  })
  window.indexedSession = session
  root.render(location.search === '?planner'
    ? <PayoffPlanner debts={loadDebts(session.storage)} indexedSession={session} onClose={() => {}} />
    : <App indexedSession={session} />)
} catch (error) {
  root.render(<p role="alert">{error.message}</p>)
}
