import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api, type ThemeMode, type ThemePreference } from '../api/client'
import { setWindowTheme } from '../utils/platform'

export const THEME_STORAGE_KEY = 'corbase_theme'
export const DEFAULT_THEME: ThemeMode = 'dark'
export const DEFAULT_THEME_PREFERENCE: ThemePreference = 'system'

interface ThemeContextValue {
  theme: ThemeMode
  themePreference: ThemePreference
  setTheme: (theme: ThemePreference) => void
  setThemePreference: (theme: ThemePreference) => void
  toggleTheme: () => void
}

const ThemeContext = createContext<ThemeContextValue | null>(null)

export function detectSystemTheme(): ThemeMode {
  try {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return DEFAULT_THEME
    }
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
  } catch {
    return DEFAULT_THEME
  }
}

export function isThemePreference(raw: unknown): raw is ThemePreference {
  return raw === 'system' || raw === 'dark' || raw === 'light'
}

export function resolveTheme(pref: ThemePreference): ThemeMode {
  return pref === 'system' ? detectSystemTheme() : pref
}

export function readStoredThemePreference(): ThemePreference {
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY)
    return isThemePreference(raw) ? raw : DEFAULT_THEME_PREFERENCE
  } catch {
    return DEFAULT_THEME_PREFERENCE
  }
}

export function writeStoredThemePreference(pref: ThemePreference): void {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, pref)
  } catch {
    // ignore storage errors
  }
}

export function readStoredTheme(): ThemeMode {
  return resolveTheme(readStoredThemePreference())
}

export function writeStoredTheme(theme: ThemePreference): void {
  writeStoredThemePreference(theme)
}

export function applyDocumentTheme(theme: ThemeMode): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  root.dataset.theme = theme
  root.classList.toggle('dark', theme === 'dark')
  root.classList.toggle('light', theme === 'light')
  const color = theme === 'light' ? '#f3f5f8' : '#060608'
  const metaThemes = document.querySelectorAll('meta[name="theme-color"]')
  metaThemes.forEach((metaTheme) => {
    metaTheme.setAttribute('content', color)
  })
}

export function ThemeProvider({
  children,
  initialPreference,
  initialTheme,
}: {
  children: ReactNode
  initialPreference?: ThemePreference
  initialTheme?: ThemePreference
}) {
  const [themePreference, setThemePreferenceState] = useState<ThemePreference>(
    () => initialPreference ?? initialTheme ?? readStoredThemePreference(),
  )
  const [systemTheme, setSystemTheme] = useState<ThemeMode>(() => detectSystemTheme())
  const lastAppliedThemeRef = useRef<ThemeMode | null>(null)
  const lastAppliedPrefRef = useRef<ThemePreference | null>(null)

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia('(prefers-color-scheme: light)')
    const onChange = (ev: MediaQueryListEvent) => {
      setSystemTheme(ev.matches ? 'light' : 'dark')
    }
    setSystemTheme(mq.matches ? 'light' : 'dark')
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange)
      return () => mq.removeEventListener('change', onChange)
    }
    mq.addListener(onChange)
    return () => mq.removeListener(onChange)
  }, [])

  const theme: ThemeMode = themePreference === 'system' ? systemTheme : themePreference

  useEffect(() => {
    if (lastAppliedThemeRef.current !== theme) {
      lastAppliedThemeRef.current = theme
      applyDocumentTheme(theme)
    }
    if (lastAppliedPrefRef.current !== themePreference) {
      lastAppliedPrefRef.current = themePreference
      void setWindowTheme(themePreference)
    }
  }, [theme, themePreference])

  const setThemePreference = useCallback((next: ThemePreference) => {
    const resolved = resolveTheme(next)
    setThemePreferenceState(next)
    lastAppliedThemeRef.current = resolved
    lastAppliedPrefRef.current = next
    applyDocumentTheme(resolved)
    writeStoredThemePreference(next)
    void setWindowTheme(next)
    void api.updateUiPreferences({ theme: next }).catch(() => {
      // ignore offline preference sync errors; localStorage already updated
    })
  }, [])

  const toggleTheme = useCallback(() => {
    const next: ThemeMode = theme === 'dark' ? 'light' : 'dark'
    setThemePreference(next)
  }, [theme, setThemePreference])

  const contextValue = useMemo<ThemeContextValue>(
    () => ({
      theme,
      themePreference,
      setTheme: setThemePreference,
      setThemePreference,
      toggleTheme,
    }),
    [theme, themePreference, setThemePreference, toggleTheme],
  )

  return (
    <ThemeContext.Provider value={contextValue}>
      {children}
    </ThemeContext.Provider>
  )
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext)
  if (!ctx) throw new Error('useTheme must be used inside ThemeProvider')
  return ctx
}
