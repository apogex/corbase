import assert from 'node:assert/strict'
import test from 'node:test'

import {
  DEFAULT_THEME,
  THEME_STORAGE_KEY,
  readStoredTheme,
  writeStoredTheme,
} from '../src/theme/context'

test('readStoredTheme defaults to dark when storage is empty or invalid', () => {
  const globalObj = globalThis as Record<string, unknown>
  const origWindow = globalObj.window

  const store = new Map<string, string>()
  globalObj.window = {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, val: string) => {
        store.set(key, val)
      },
    },
  }

  try {
    assert.equal(DEFAULT_THEME, 'dark')
    assert.equal(readStoredTheme(), 'dark')

    store.set(THEME_STORAGE_KEY, 'sepia')
    assert.equal(readStoredTheme(), 'dark')

    writeStoredTheme('light')
    assert.equal(store.get(THEME_STORAGE_KEY), 'light')
    assert.equal(readStoredTheme(), 'light')

    writeStoredTheme('dark')
    assert.equal(readStoredTheme(), 'dark')
  } finally {
    if (origWindow === undefined) delete globalObj.window
    else globalObj.window = origWindow
  }
})
