import assert from 'node:assert/strict'
import test from 'node:test'

import {
  api,
  backendFetch,
  getBackendConfig,
  initBackendClient,
  resetBackendClient,
} from '../src/api/client'
import {
  DEFAULT_GITHUB_URL,
  checkForUpdate,
  fitWizardHeight,
  getDesktopAppInfo,
  getUiZoom,
  getWindowIsFullscreen,
  installUpdate,
  isMacDesktop,
  isTauri,
  openDataFolder,
  openExternalUrl,
  openThirdPartyLicenses,
  pickNativeDirectory,
  selectDirectory,
  setUiZoom,
  setWindowMode,
  setWindowTheme,
  subscribeWindowFullscreen,
  zoomIn,
  zoomOut,
  zoomReset,
} from '../src/utils/platform'

interface RecordedFetch {
  url: string
  headers: Headers
  method: string
  body: unknown
}

function setupMockEnv() {
  const fetchCalls: RecordedFetch[] = []
  const ipcCalls: { cmd: string; args: Record<string, unknown> }[] = []

  const globalObj = globalThis as Record<string, unknown>
  const origWindow = globalObj.window
  const origIsTauri = globalObj.isTauri
  const origFetch = globalObj.fetch

  const mockFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString()
    const headers = new Headers(init?.headers)
    fetchCalls.push({
      url,
      headers,
      method: (init?.method ?? 'GET').toUpperCase(),
      body: init?.body,
    })
    return new Response(JSON.stringify({ ok: true, categories: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  globalObj.fetch = mockFetch

  const restore = () => {
    resetBackendClient()
    if (origWindow === undefined) delete globalObj.window
    else globalObj.window = origWindow
    if (origIsTauri === undefined) delete globalObj.isTauri
    else globalObj.isTauri = origIsTauri
    globalObj.fetch = origFetch
  }

  return {
    fetchCalls,
    ipcCalls,
    enableBrowserMode: () => {
      delete globalObj.isTauri
      delete globalObj.window
      resetBackendClient()
    },
    enableTauriMode: (handler: (cmd: string, args: Record<string, unknown>) => unknown) => {
      globalObj.isTauri = true
      globalObj.window = {
        __TAURI_INTERNALS__: {
          invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
            ipcCalls.push({ cmd, args })
            return handler(cmd, args)
          },
        },
      }
      resetBackendClient()
    },
    restore,
  }
}

test('browser mode uses relative apiBase, empty token, and web fallback folder picker', async () => {
  const env = setupMockEnv()
  try {
    env.enableBrowserMode()
    assert.equal(isTauri(), false)

    const cfg = await initBackendClient()
    assert.deepEqual(cfg, { apiBase: '', token: '' })
    assert.deepEqual(getBackendConfig(), { apiBase: '', token: '' })

    await api.getSummary('en')
    await api.updateStorageConfig({ mode: 'local' })
    await api.streamAiChat({
      session_id: null,
      message: 'hi',
      context: {},
      lang: 'en',
      model: 'gemini-2.5-flash',
    })

    assert.equal(env.fetchCalls.length, 3)
    assert.equal(env.fetchCalls[0].url, '/api/summary?lang=en')
    assert.equal(env.fetchCalls[0].headers.get('X-Corbase-Token'), null)
    assert.equal(env.fetchCalls[1].url, '/api/config/storage')
    assert.equal(env.fetchCalls[1].headers.get('X-Corbase-Token'), null)
    assert.equal(env.fetchCalls[2].url, '/api/ai/chat')
    assert.equal(env.fetchCalls[2].headers.get('X-Corbase-Token'), null)

    let fallbackTriggered = false
    const selected = await selectDirectory({
      title: 'Choose Folder',
      fallbackPicker: () => {
        fallbackTriggered = true
      },
    })
    assert.equal(selected, null)
    assert.equal(fallbackTriggered, true)
    assert.equal(await pickNativeDirectory({ title: 'Ignored' }), null)
    assert.equal(await openDataFolder('backups'), null)
    assert.equal(await zoomIn(), null)
    assert.equal(await zoomOut(), null)
    assert.equal(await zoomReset(), null)
    const appInfo = await getDesktopAppInfo()
    assert.equal(appInfo.platform, 'web')
    assert.equal(appInfo.githubUrl, DEFAULT_GITHUB_URL)
    assert.equal(env.ipcCalls.length, 0)
  } finally {
    env.restore()
  }
})

test('tauri mode invokes get_backend_config, injects apiBase and X-Corbase-Token on all requests, and uses native folder dialog', async () => {
  const env = setupMockEnv()
  try {
    let dialogResult: string | null = '/Users/alex/Sync/HealthConfigs'
    env.enableTauriMode((cmd) => {
      if (cmd === 'get_backend_config') {
        return { apiBase: 'http://127.0.0.1:54321/', token: 'tok-secret-123' }
      }
      if (cmd === 'plugin:dialog|open') {
        return dialogResult
      }
      if (cmd === 'get_app_info') {
        return {
          version: '1.0.0',
          platform: 'macos',
          dataDir: '/Users/alex/Library/Application Support/Corbase',
          configDir: '/Users/alex/Library/Application Support/Corbase/config',
          backupsDir: '/Users/alex/Library/Application Support/Corbase/backups',
          githubUrl: DEFAULT_GITHUB_URL,
        }
      }
      if (cmd === 'open_data_folder') {
        return '/Users/alex/Library/Application Support/Corbase/backups'
      }
      if (cmd === 'open_third_party_licenses') {
        return '/Applications/Corbase.app/Contents/Resources/THIRD_PARTY_LICENSES.txt'
      }
      if (cmd === 'plugin:opener|open_url') {
        return null
      }
      if (cmd === 'zoom_in') {
        return 1.1
      }
      if (cmd === 'zoom_out') {
        return 0.9
      }
      if (cmd === 'zoom_reset') {
        return 1.0
      }
      throw new Error(`Unexpected command: ${cmd}`)
    })

    assert.equal(isTauri(), true)

    // Calling API directly without explicit init still waits for get_backend_config
    await api.getCategories('ru')
    await api.updateStorageConfig({
      mode: 'custom_root',
      custom_path: '/Users/alex/Sync/HealthConfigs',
    })
    await api.streamAiChat({
      session_id: 's1',
      message: 'check readiness',
      context: { view: 'summary' },
      lang: 'en',
      model: 'gemini-2.5-pro',
    })

    const fd = new FormData()
    fd.append('file', new Blob(['a,b\n'], { type: 'text/csv' }), 'healthsave.csv')
    await backendFetch('/api/ingest/upload', { method: 'POST', body: fd })

    assert.equal(
      env.ipcCalls.filter((c) => c.cmd === 'get_backend_config').length,
      1,
    )
    assert.equal(env.fetchCalls.length, 4)

    assert.equal(env.fetchCalls[0].url, 'http://127.0.0.1:54321/api/categories?lang=ru')
    assert.equal(env.fetchCalls[0].headers.get('X-Corbase-Token'), 'tok-secret-123')

    assert.equal(env.fetchCalls[1].url, 'http://127.0.0.1:54321/api/config/storage')
    assert.equal(env.fetchCalls[1].method, 'PUT')
    assert.equal(env.fetchCalls[1].headers.get('X-Corbase-Token'), 'tok-secret-123')
    assert.equal(env.fetchCalls[1].headers.get('Content-Type'), 'application/json')

    assert.equal(env.fetchCalls[2].url, 'http://127.0.0.1:54321/api/ai/chat')
    assert.equal(env.fetchCalls[2].method, 'POST')
    assert.equal(env.fetchCalls[2].headers.get('X-Corbase-Token'), 'tok-secret-123')

    assert.equal(env.fetchCalls[3].url, 'http://127.0.0.1:54321/api/ingest/upload')
    assert.equal(env.fetchCalls[3].headers.get('X-Corbase-Token'), 'tok-secret-123')
    assert.equal(env.fetchCalls[3].headers.get('Content-Type'), null)

    // Native directory selection
    let fallbackTriggered = false
    const picked = await selectDirectory({
      title: 'Choose Config Folder',
      defaultPath: '/Users/alex',
      fallbackPicker: () => {
        fallbackTriggered = true
      },
    })
    assert.equal(picked, '/Users/alex/Sync/HealthConfigs')
    assert.equal(fallbackTriggered, false)

    const dialogCall = env.ipcCalls.find((c) => c.cmd === 'plugin:dialog|open')
    assert.ok(dialogCall)
    assert.deepEqual(dialogCall.args.options, {
      directory: true,
      multiple: false,
      title: 'Choose Config Folder',
      defaultPath: '/Users/alex',
    })

    // Cancellation returns null cleanly, and empty/whitespace options are omitted
    dialogResult = null
    const cancelled = await selectDirectory({
      title: '   ',
      defaultPath: '',
      fallbackPicker: () => {
        fallbackTriggered = true
      },
    })
    assert.equal(cancelled, null)
    assert.equal(fallbackTriggered, false)
    const dialogCalls = env.ipcCalls.filter((c) => c.cmd === 'plugin:dialog|open')
    assert.deepEqual(dialogCalls[1]?.args.options, {
      directory: true,
      multiple: false,
    })

    // Desktop app info, data folder opener, and external URL opener
    const desktopInfo = await getDesktopAppInfo()
    assert.equal(desktopInfo.platform, 'macos')
    assert.equal(desktopInfo.version, '1.0.0')

    const openedBackups = await openDataFolder('backups')
    assert.equal(openedBackups, '/Users/alex/Library/Application Support/Corbase/backups')
    const openFolderCall = env.ipcCalls.find((c) => c.cmd === 'open_data_folder')
    assert.deepEqual(openFolderCall?.args, { subfolder: 'backups' })

    await openThirdPartyLicenses()
    const openLicensesCall = env.ipcCalls.find((c) => c.cmd === 'open_third_party_licenses')
    assert.ok(openLicensesCall)

    await openExternalUrl(DEFAULT_GITHUB_URL)
    const openerCall = env.ipcCalls.find((c) => c.cmd === 'plugin:opener|open_url')
    assert.equal(openerCall?.args.url, DEFAULT_GITHUB_URL)

    const openerCountBefore = env.ipcCalls.filter((c) => c.cmd === 'plugin:opener|open_url').length
    await assert.rejects(() => openExternalUrl('file:///etc/passwd'), /unsupported/i)
    await assert.rejects(() => openExternalUrl('javascript:alert(1)'), /unsupported/i)
    assert.equal(
      env.ipcCalls.filter((c) => c.cmd === 'plugin:opener|open_url').length,
      openerCountBefore,
    )

    assert.equal(await zoomIn(), 1.1)
    assert.equal(await zoomOut(), 0.9)
    assert.equal(await zoomReset(), 1.0)
  } finally {
    env.restore()
  }
})

test('updateStorageConfig preserves 409 conflict preview using backendFetch', async () => {
  const env = setupMockEnv()
  try {
    env.enableTauriMode((cmd) => {
      if (cmd === 'get_backend_config') {
        return { apiBase: 'http://127.0.0.1:55555', token: 'conflict-tok' }
      }
      throw new Error(`Unexpected command: ${cmd}`)
    })

    const globalObj = globalThis as Record<string, unknown>
    const seen: { url: string; token: string | null }[] = []
    globalObj.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      seen.push({
        url: typeof input === 'string' ? input : input.toString(),
        token: new Headers(init?.headers).get('X-Corbase-Token'),
      })
      return new Response(
        JSON.stringify({
          detail: 'Conflict',
          preview: {
            mode: 'custom_root',
            configs_subfolder: '',
            custom_path: '/Users/alex/Sync/Existing',
            target_display_path: '/Users/alex/Sync/Existing',
            target_exists: true,
            same_as_current: false,
            target_files: [{ name: 'athlete.yaml', exists: true, size_bytes: 120, modified_at: null }],
            current_files: [],
            icloud_stubs: [],
            has_conflict: true,
          },
        }),
        { status: 409, headers: { 'Content-Type': 'application/json' } },
      )
    }

    const res = await api.updateStorageConfig({
      mode: 'custom_root',
      custom_path: '/Users/alex/Sync/Existing',
      strategy: 'auto',
    })
    assert.equal(seen.length, 1)
    assert.equal(seen[0].url, 'http://127.0.0.1:55555/api/config/storage')
    assert.equal(seen[0].token, 'conflict-tok')
    assert.equal(res.conflict, true)
    assert.equal(res.custom_path, '/Users/alex/Sync/Existing')
  } finally {
    env.restore()
  }
})

test('UI preferences API and setWindowTheme use auth token and Tauri IPC safely', async () => {
  const env = setupMockEnv()
  try {
    // Browser mode: setWindowTheme is a no-op and API uses relative path
    env.enableBrowserMode()
    await setWindowTheme('light')
    assert.equal(env.ipcCalls.length, 0)

    await api.getUiPreferences()
    await api.updateUiPreferences({ theme: 'light', lang: 'ru' })
    assert.equal(env.fetchCalls[0].url, '/api/config/ui')
    assert.equal(env.fetchCalls[0].method, 'GET')
    assert.equal(env.fetchCalls[1].url, '/api/config/ui')
    assert.equal(env.fetchCalls[1].method, 'PUT')
    assert.equal(env.fetchCalls[1].body, JSON.stringify({ theme: 'light', lang: 'ru' }))

    // Tauri mode: setWindowTheme invokes set_window_theme and API sends X-Corbase-Token
    env.enableTauriMode((cmd) => {
      if (cmd === 'get_backend_config') {
        return { apiBase: 'http://127.0.0.1:56789', token: 'ui-tok' }
      }
      if (cmd === 'set_window_theme') {
        return 'light'
      }
      throw new Error(`Unexpected command: ${cmd}`)
    })

    await setWindowTheme('light')
    assert.deepEqual(env.ipcCalls[0], { cmd: 'set_window_theme', args: { theme: 'light' } })

    await setWindowTheme('system')
    assert.deepEqual(env.ipcCalls[1], { cmd: 'set_window_theme', args: { theme: 'system' } })

    await api.getUiPreferences()
    assert.equal(env.fetchCalls[2].url, 'http://127.0.0.1:56789/api/config/ui')
    assert.equal(env.fetchCalls[2].headers.get('X-Corbase-Token'), 'ui-tok')
  } finally {
    env.restore()
  }
})

test('getUiZoom and setUiZoom no-op in browser mode and invoke Tauri IPC in desktop mode', async () => {
  const env = setupMockEnv()
  try {
    env.enableBrowserMode()
    assert.equal(await getUiZoom(), null)
    assert.equal(await setUiZoom(1.2), null)
    assert.equal(env.ipcCalls.length, 0)

    env.enableTauriMode((cmd, args) => {
      if (cmd === 'get_ui_zoom') return 1.1
      if (cmd === 'set_ui_zoom') return args.zoom
      throw new Error(`Unexpected command: ${cmd}`)
    })

    assert.equal(await getUiZoom(), 1.1)
    assert.equal(await setUiZoom(1.2), 1.2)
    assert.deepEqual(env.ipcCalls, [
      { cmd: 'get_ui_zoom', args: {} },
      { cmd: 'set_ui_zoom', args: { zoom: 1.2 } },
    ])
  } finally {
    env.restore()
  }
})

test('setWindowMode no-ops in browser mode and invokes Tauri IPC in desktop mode', async () => {
  const env = setupMockEnv()
  try {
    env.enableBrowserMode()
    await setWindowMode('wizard')
    assert.equal(env.ipcCalls.length, 0)

    env.enableTauriMode((cmd, args) => {
      if (cmd === 'set_window_mode') return args.mode
      if (cmd === 'fit_wizard_height') return undefined
      throw new Error(`Unexpected command: ${cmd}`)
    })

    await setWindowMode('wizard')
    await setWindowMode('main-maximized')
    await fitWizardHeight(880, true)
    await fitWizardHeight(900, true, true)
    assert.deepEqual(env.ipcCalls, [
      { cmd: 'set_window_mode', args: { mode: 'wizard' } },
      { cmd: 'set_window_mode', args: { mode: 'main-maximized' } },
      { cmd: 'fit_wizard_height', args: { height: 880, recenter: true, reveal: false } },
      { cmd: 'fit_wizard_height', args: { height: 900, recenter: true, reveal: true } },
    ])
  } finally {
    env.restore()
  }
})

test('checkForUpdate and installUpdate no-op in browser mode and invoke Tauri IPC in desktop mode', async () => {
  const env = setupMockEnv()
  try {
    env.enableBrowserMode()
    assert.equal(await checkForUpdate(), null)
    await installUpdate()
    assert.equal(env.ipcCalls.length, 0)

    const fakeResult = {
      status: 'available',
      currentVersion: '1.1.0',
      latestVersion: '1.2.0',
      releaseNotes: 'Fixes',
      publishedAt: '2026-12-20T10:00:00Z',
      releaseUrl: `${DEFAULT_GITHUB_URL}/releases/tag/v1.2.0`,
      canAutoInstall: true,
      manualReason: null,
    }
    env.enableTauriMode((cmd) => {
      if (cmd === 'check_for_update') return fakeResult
      if (cmd === 'install_update') return undefined
      throw new Error(`Unexpected command: ${cmd}`)
    })

    const res = await checkForUpdate()
    assert.deepEqual(res, fakeResult)
    await installUpdate()
    assert.deepEqual(env.ipcCalls, [
      { cmd: 'check_for_update', args: {} },
      { cmd: 'install_update', args: {} },
    ])
  } finally {
    env.restore()
  }
})

test('backendFetch omits X-Corbase-Token for cross-origin URLs and encodes AI session IDs', async () => {
  const env = setupMockEnv()
  try {
    env.enableTauriMode((cmd) => {
      if (cmd === 'get_backend_config') {
        return { apiBase: 'http://127.0.0.1:43210', token: 'secret-token-123' }
      }
      throw new Error(`Unexpected command: ${cmd}`)
    })

    await backendFetch('/api/health')
    await backendFetch('http://127.0.0.1:59999/steal')
    await backendFetch('https://evil.example/api/health')
    await api.getSession('a/b?c=1')
    await api.deleteSession('id with space')

    assert.equal(env.fetchCalls[0].headers.get('X-Corbase-Token'), 'secret-token-123')
    assert.equal(env.fetchCalls[1].headers.get('X-Corbase-Token'), null)
    assert.equal(env.fetchCalls[2].headers.get('X-Corbase-Token'), null)
    assert.equal(env.fetchCalls[3].url, 'http://127.0.0.1:43210/api/ai/sessions/a%2Fb%3Fc%3D1')
    assert.equal(env.fetchCalls[4].url, 'http://127.0.0.1:43210/api/ai/sessions/id%20with%20space')
    await assert.rejects(() => backendFetch('//evil.example/x'))
  } finally {
    env.restore()
  }
})

test('macOS titlebar fullscreen helpers no-op cleanly in browser mode', async () => {
  const env = setupMockEnv()
  try {
    env.enableBrowserMode()
    assert.equal(isMacDesktop(), false)
    assert.equal(await getWindowIsFullscreen(), false)
    const unlisten = await subscribeWindowFullscreen(() => {
      throw new Error('should not fire in browser mode')
    })
    assert.equal(typeof unlisten, 'function')
    unlisten()
    assert.deepEqual(env.ipcCalls, [])
  } finally {
    env.restore()
  }
})

test('subscribeWindowFullscreen debounces resize IPC bursts, ignores stale responses, and cleans up', async () => {
  const globalObj = globalThis as Record<string, unknown>
  const origWindow = globalObj.window
  const origIsTauri = globalObj.isTauri
  const origEventInternals = globalObj.__TAURI_EVENT_PLUGIN_INTERNALS__

  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

  let nextCbId = 1
  const callbacks = new Map<number, (payload: unknown) => void>()
  const eventListeners = new Map<string, number>()
  const unlistenEvents: string[] = []
  let isFullscreenCalls = 0
  let resolveMode: (callIdx: number) => Promise<boolean> = async () => false

  globalObj.isTauri = true
  globalObj.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
    unregisterListener: (event: string, id: number) => {
      if (eventListeners.get(event) === id) eventListeners.delete(event)
      callbacks.delete(id)
    },
  }
  globalObj.window = {
    __TAURI_EVENT_PLUGIN_INTERNALS__: globalObj.__TAURI_EVENT_PLUGIN_INTERNALS__,
    __TAURI_INTERNALS__: {
      metadata: {
        currentWindow: { label: 'main' },
        currentWebview: { label: 'main', windowLabel: 'main' },
      },
      transformCallback: (fn: (payload: unknown) => void) => {
        const id = nextCbId++
        callbacks.set(id, fn)
        return id
      },
      unregisterCallback: (id: number) => {
        callbacks.delete(id)
      },
      invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
        if (cmd === 'plugin:event|listen') {
          eventListeners.set(String(args.event), Number(args.handler))
          return Number(args.handler)
        }
        if (cmd === 'plugin:event|unlisten') {
          unlistenEvents.push(String(args.event))
          return undefined
        }
        if (cmd === 'plugin:window|is_fullscreen') {
          isFullscreenCalls += 1
          return resolveMode(isFullscreenCalls)
        }
        throw new Error(`Unexpected command: ${cmd}`)
      },
    },
  }

  const emitResize = () => {
    const id = eventListeners.get('tauri://resize')
    if (id !== undefined) {
      callbacks.get(id)?.({ payload: { width: 1000, height: 700 } })
    }
  }

  try {
    // 1. Debounce rapid resize burst and ignore stale out-of-order response
    const observed: boolean[] = []
    let releaseFirst!: (v: boolean) => void
    let releaseSecond!: (v: boolean) => void
    resolveMode = (callIdx) => {
      if (callIdx === 1) return new Promise<boolean>((r) => { releaseFirst = r })
      if (callIdx === 2) return new Promise<boolean>((r) => { releaseSecond = r })
      return Promise.resolve(true)
    }

    const unlisten = await subscribeWindowFullscreen((fs) => observed.push(fs))
    assert.equal(isFullscreenCalls, 1)

    // Rapid burst of 5 resize events should coalesce into 1 call after ~60ms
    emitResize()
    emitResize()
    emitResize()
    emitResize()
    emitResize()
    assert.equal(isFullscreenCalls, 1)

    await sleep(90)
    assert.equal(isFullscreenCalls, 2)

    // Resolve call #2 (true) before stale call #1 (false): #1 must be ignored
    releaseSecond(true)
    await sleep(10)
    releaseFirst(false)
    await sleep(10)
    assert.deepEqual(observed, [true])

    // Cleanup cancels pending debounced resize event
    emitResize()
    unlisten()
    await sleep(90)
    assert.equal(isFullscreenCalls, 2)
    assert.deepEqual(unlistenEvents, ['tauri://resize'])
  } finally {
    if (origWindow === undefined) delete globalObj.window
    else globalObj.window = origWindow
    if (origIsTauri === undefined) delete globalObj.isTauri
    else globalObj.isTauri = origIsTauri
    if (origEventInternals === undefined) delete globalObj.__TAURI_EVENT_PLUGIN_INTERNALS__
    else globalObj.__TAURI_EVENT_PLUGIN_INTERNALS__ = origEventInternals
  }
})

test('subscribeWindowFullscreen rejects cleanly when listener registration fails', async () => {
  const globalObj = globalThis as Record<string, unknown>
  const origWindow = globalObj.window
  const origIsTauri = globalObj.isTauri
  let isFullscreenCalls = 0

  globalObj.isTauri = true
  globalObj.window = {
    __TAURI_INTERNALS__: {
      metadata: {
        currentWindow: { label: 'main' },
        currentWebview: { label: 'main', windowLabel: 'main' },
      },
      transformCallback: () => 1,
      unregisterCallback: () => {},
      invoke: async (cmd: string) => {
        if (cmd === 'plugin:event|listen') throw new Error('listen failed')
        if (cmd === 'plugin:window|is_fullscreen') {
          isFullscreenCalls += 1
          return false
        }
        throw new Error(`Unexpected command: ${cmd}`)
      },
    },
  }

  try {
    await assert.rejects(() => subscribeWindowFullscreen(() => {}), /listen failed/)
    assert.equal(isFullscreenCalls, 0)
  } finally {
    if (origWindow === undefined) delete globalObj.window
    else globalObj.window = origWindow
    if (origIsTauri === undefined) delete globalObj.isTauri
    else globalObj.isTauri = origIsTauri
  }
})
