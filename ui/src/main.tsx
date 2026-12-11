import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { i18nReady } from './locales' // Initialize i18n
import App from './App.tsx'

// Render once the active locale chunk is loaded (no flash of French for en/de/es users).
void i18nReady.then(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
})
