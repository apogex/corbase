import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App'
import { api, initBackendClient, type ThemeMode } from './api/client'
import { LanguageProvider, readStoredLang, writeStoredLang } from './i18n/context'
import type { Lang } from './i18n/translations'
import {
  ThemeProvider,
  applyDocumentTheme,
  readStoredTheme,
  writeStoredTheme,
} from './theme/context'
import { setWindowTheme } from './utils/platform'

const rootEl = document.getElementById('root')!

// Apply persisted theme synchronously before backend bootstrap to avoid flash
applyDocumentTheme(readStoredTheme())

async function bootstrap() {
  let initialTheme: ThemeMode = readStoredTheme()
  let initialLang: Lang = readStoredLang()

  try {
    await initBackendClient()
    try {
      const prefs = await api.getUiPreferences()
      if (prefs.persisted) {
        initialTheme = prefs.theme === 'light' ? 'light' : 'dark'
        initialLang = prefs.lang === 'ru' ? 'ru' : 'en'
      } else {
        initialTheme = 'dark'
        initialLang = 'en'
      }
      writeStoredTheme(initialTheme)
      writeStoredLang(initialLang)
    } catch {
      // keep localStorage fallback when UI preferences endpoint is unreachable
    }
  } catch (err) {
    console.error('Failed to initialize backend client:', err)
  }

  applyDocumentTheme(initialTheme)
  void setWindowTheme(initialTheme)

  createRoot(rootEl).render(
    <StrictMode>
      <ThemeProvider initialTheme={initialTheme}>
        <LanguageProvider initialLang={initialLang}>
          <App />
        </LanguageProvider>
      </ThemeProvider>
    </StrictMode>,
  )
}

void bootstrap()
