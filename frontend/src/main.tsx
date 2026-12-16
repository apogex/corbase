import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App'
import { initBackendClient } from './api/client'
import { LanguageProvider } from './i18n/context'

const rootEl = document.getElementById('root')!

void initBackendClient()
  .catch((err) => {
    console.error('Failed to initialize backend client:', err)
  })
  .finally(() => {
    createRoot(rootEl).render(
      <StrictMode>
        <LanguageProvider>
          <App />
        </LanguageProvider>
      </StrictMode>,
    )
  })
