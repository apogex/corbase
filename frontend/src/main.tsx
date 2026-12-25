import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App'
import { api, initBackendClient, type ThemePreference } from './api/client'
import { LanguageProvider, readStoredLang, writeStoredLang } from './i18n/context'
import type { Lang } from './i18n/translations'
import {
  ThemeProvider,
  applyDocumentTheme,
  isThemePreference,
  readStoredThemePreference,
  resolveTheme,
  writeStoredThemePreference,
} from './theme/context'
import { UnitsProvider, readStoredUnits, writeStoredUnits } from './units/context'
import { setWindowTheme } from './utils/platform'
import { buildPresetUnitPreferences, sanitizeUnitPreferences, type UnitPreferences } from './utils/units'

const rootEl = document.getElementById('root')!

// Apply persisted/system theme synchronously before backend bootstrap to avoid flash
applyDocumentTheme(resolveTheme(readStoredThemePreference()))

async function bootstrap() {
  let initialPreference: ThemePreference = readStoredThemePreference()
  let initialLang: Lang = readStoredLang()
  let initialUnits: UnitPreferences = readStoredUnits()
  let initialUnitsPersisted = false

  try {
    await initBackendClient()
    try {
      const prefs = await api.getUiPreferences()
      const hasPersistedTheme =
        prefs.theme_persisted === true ||
        (prefs.theme_persisted === undefined && prefs.persisted)
      if (hasPersistedTheme && isThemePreference(prefs.theme)) {
        initialPreference = prefs.theme
        writeStoredThemePreference(initialPreference)
      } else {
        initialPreference = 'system'
        writeStoredThemePreference('system')
      }
      if (prefs.persisted) {
        initialLang = prefs.lang === 'ru' ? 'ru' : 'en'
      } else {
        initialLang = 'en'
      }
      if (prefs.units_persisted && prefs.units) {
        initialUnits = sanitizeUnitPreferences(prefs.units)
        initialUnitsPersisted = true
        writeStoredUnits(initialUnits)
      } else {
        initialUnits = buildPresetUnitPreferences('metric')
        initialUnitsPersisted = false
      }
      writeStoredLang(initialLang)
    } catch {
      // keep localStorage fallback when UI preferences endpoint is unreachable
    }
  } catch (err) {
    console.error('Failed to initialize backend client:', err)
  }

  applyDocumentTheme(resolveTheme(initialPreference))
  void setWindowTheme(initialPreference)

  createRoot(rootEl).render(
    <StrictMode>
      <ThemeProvider initialPreference={initialPreference}>
        <LanguageProvider initialLang={initialLang}>
          <UnitsProvider initialUnits={initialUnits} initialPersisted={initialUnitsPersisted}>
            <App />
          </UnitsProvider>
        </LanguageProvider>
      </ThemeProvider>
    </StrictMode>,
  )
}

void bootstrap()
