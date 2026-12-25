import assert from 'node:assert/strict'
import test from 'node:test'

import {
  DEFAULT_THEME,
  DEFAULT_THEME_PREFERENCE,
  THEME_STORAGE_KEY,
  detectSystemTheme,
  readStoredTheme,
  readStoredThemePreference,
  resolveTheme,
  writeStoredTheme,
  writeStoredThemePreference,
} from '../src/theme/context'

test('theme preference defaults to system, tracks OS prefers-color-scheme, and preserves explicit choices', () => {
  const globalObj = globalThis as Record<string, unknown>
  const origWindow = globalObj.window

  const store = new Map<string, string>()
  let osPrefersLight = false

  globalObj.window = {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, val: string) => {
        store.set(key, val)
      },
    },
    matchMedia: (query: string) => ({
      matches: query === '(prefers-color-scheme: light)' ? osPrefersLight : !osPrefersLight,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  }

  try {
    assert.equal(DEFAULT_THEME, 'dark')
    assert.equal(DEFAULT_THEME_PREFERENCE, 'system')

    // Empty storage defaults to system and resolves against OS theme
    osPrefersLight = false
    assert.equal(readStoredThemePreference(), 'system')
    assert.equal(resolveTheme('system'), 'dark')
    assert.equal(detectSystemTheme(), 'dark')
    assert.equal(readStoredTheme(), 'dark')

    osPrefersLight = true
    assert.equal(readStoredThemePreference(), 'system')
    assert.equal(resolveTheme('system'), 'light')
    assert.equal(detectSystemTheme(), 'light')
    assert.equal(readStoredTheme(), 'light')

    // Invalid storage falls back to system -> OS theme
    store.set(THEME_STORAGE_KEY, 'sepia')
    assert.equal(readStoredThemePreference(), 'system')
    assert.equal(readStoredTheme(), 'light')
    osPrefersLight = false
    assert.equal(readStoredTheme(), 'dark')

    // Explicit light/dark choices override OS theme in both directions
    osPrefersLight = false
    writeStoredTheme('light')
    assert.equal(store.get(THEME_STORAGE_KEY), 'light')
    assert.equal(readStoredThemePreference(), 'light')
    assert.equal(readStoredTheme(), 'light')

    osPrefersLight = true
    writeStoredTheme('dark')
    assert.equal(readStoredThemePreference(), 'dark')
    assert.equal(readStoredTheme(), 'dark')

    // Explicit system choice follows OS theme dynamically
    writeStoredThemePreference('system')
    assert.equal(store.get(THEME_STORAGE_KEY), 'system')
    assert.equal(readStoredThemePreference(), 'system')
    osPrefersLight = true
    assert.equal(readStoredTheme(), 'light')
    osPrefersLight = false
    assert.equal(readStoredTheme(), 'dark')

    // Missing matchMedia falls back to DEFAULT_THEME
    store.clear()
    globalObj.window = {
      localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, val: string) => {
          store.set(key, val)
        },
      },
    }
    assert.equal(detectSystemTheme(), 'dark')
    assert.equal(readStoredTheme(), 'dark')
  } finally {
    if (origWindow === undefined) delete globalObj.window
    else globalObj.window = origWindow
  }
})
