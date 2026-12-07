import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import FinancialStorageBootstrap from './FinancialStorageBootstrap.jsx'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <FinancialStorageBootstrap />
  </StrictMode>,
)
