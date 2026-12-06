import { createRoot } from 'react-dom/client'
import Accounts from '../src/Accounts.jsx'
import { initializeIndexedFinancialSession } from '../src/indexedFinancialSession.js'
import '../src/index.css'

const root = createRoot(document.getElementById('root'))
try {
  const session = await initializeIndexedFinancialSession({
    name: 'synthetic-accounts-integration',
    legacyStorage: localStorage
  })
  window.indexedSession = session
  root.render(<Accounts indexedSession={session} />)
} catch (error) {
  root.render(<p role="alert">{error.message}</p>)
}
