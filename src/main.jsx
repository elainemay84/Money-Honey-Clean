import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { installViewportHeightSync } from './viewportHeight.js'
import FinancialStorageBootstrap from './FinancialStorageBootstrap.jsx'

installViewportHeightSync()

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <FinancialStorageBootstrap />
  </StrictMode>,
)
