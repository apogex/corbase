import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { api, type ThemeMode } from '../api/client'
import { setWindowTheme } from '../utils/platform'

export const THEME_STORAGE_KEY = 'corbase_theme'
export const DEFAULT_THEME: ThemeMode = 'dark'

interface ThemeContextValue {
  theme: ThemeMode
  setTheme: (theme: ThemeMode) => void
  toggleTheme: () => void
}

const ThemeContext = createContext<ThemeContextValue | null>(null)

export function readStoredTheme(): ThemeMode {
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY)
    return raw === 'light' ? 'light' : DEFAULT_THEME
  } catch {
    return DEFAULT_THEME
  }
}

export function writeStoredTheme(theme: ThemeMode): void {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme)
  } catch {
    // ignore storage errors
  }
}

export function applyDocumentTheme(theme: ThemeMode): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  root.dataset.theme = theme
  root.classList.toggle('dark', theme === 'dark')
  root.classList.toggle('light', theme === 'light')
  const metaTheme = document.querySelector('meta[name="theme-color"]')
  if (metaTheme) {
    metaTheme.setAttribute('content', theme === 'light' ? '#f3f5f8' : '#060608')
  }
}

export function ThemeProvider({
  children,
  initialTheme,
}: {
  children: ReactNode
  initialTheme?: ThemeMode
}) {
  const [theme, setThemeState] = useState<ThemeMode>(() => initialTheme ?? readStoredTheme())

  useEffect(() => {
    applyDocumentTheme(theme)
    void setWindowTheme(theme)
  }, [theme])

  const setTheme = useCallback((next: ThemeMode) => {
    setThemeState(next)
    applyDocumentTheme(next)
    writeStoredTheme(next)
    void setWindowTheme(next)
    void api.updateUiPreferences({ theme: next }).catch(() => {
      // ignore offline preference sync errors; localStorage already updated
    })
  }, [])

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => {
      const next: ThemeMode = prev === 'dark' ? 'light' : 'dark'
      applyDocumentTheme(next)
      writeStoredTheme(next)
      void setWindowTheme(next)
      void api.updateUiPreferences({ theme: next }).catch(() => {
        // ignore offline preference sync errors; localStorage already updated
      })
      return next
    })
  }, [])

  return (
    <ThemeContext.Provider value={{ theme, setTheme, toggleTheme }}>
      {children}
    </ThemeContext.Provider>
  )
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext)
  if (!ctx) throw new Error('useTheme must be used inside ThemeProvider')
  return ctx
}
