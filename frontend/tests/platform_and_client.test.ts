import assert from 'node:assert/strict'
import test from 'node:test'

import {
  api,
  backendFetch,
  getBackendConfig,
  initBackendClient,
  resetBackendClient,
} from '../src/api/client'
import { isTauri, pickNativeDirectory, selectDirectory } from '../src/utils/platform'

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
    assert.equal(env.fetchCalls[0].headers.get('X-HM-Token'), null)
    assert.equal(env.fetchCalls[1].url, '/api/config/storage')
    assert.equal(env.fetchCalls[1].headers.get('X-HM-Token'), null)
    assert.equal(env.fetchCalls[2].url, '/api/ai/chat')
    assert.equal(env.fetchCalls[2].headers.get('X-HM-Token'), null)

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
    assert.equal(env.ipcCalls.length, 0)
  } finally {
    env.restore()
  }
})

test('tauri mode invokes get_backend_config, injects apiBase and X-HM-Token on all requests, and uses native folder dialog', async () => {
  const env = setupMockEnv()
  try {
    let dialogResult: string | null = '/Users/dima/Sync/HealthConfigs'
    env.enableTauriMode((cmd) => {
      if (cmd === 'get_backend_config') {
        return { apiBase: 'http://127.0.0.1:54321/', token: 'tok-secret-123' }
      }
      if (cmd === 'plugin:dialog|open') {
        return dialogResult
      }
      throw new Error(`Unexpected command: ${cmd}`)
    })

    assert.equal(isTauri(), true)

    // Calling API directly without explicit init still waits for get_backend_config
    await api.getCategories('ru')
    await api.updateStorageConfig({
      mode: 'custom_root',
      custom_path: '/Users/dima/Sync/HealthConfigs',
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
    assert.equal(env.fetchCalls[0].headers.get('X-HM-Token'), 'tok-secret-123')

    assert.equal(env.fetchCalls[1].url, 'http://127.0.0.1:54321/api/config/storage')
    assert.equal(env.fetchCalls[1].method, 'PUT')
    assert.equal(env.fetchCalls[1].headers.get('X-HM-Token'), 'tok-secret-123')
    assert.equal(env.fetchCalls[1].headers.get('Content-Type'), 'application/json')

    assert.equal(env.fetchCalls[2].url, 'http://127.0.0.1:54321/api/ai/chat')
    assert.equal(env.fetchCalls[2].method, 'POST')
    assert.equal(env.fetchCalls[2].headers.get('X-HM-Token'), 'tok-secret-123')

    assert.equal(env.fetchCalls[3].url, 'http://127.0.0.1:54321/api/ingest/upload')
    assert.equal(env.fetchCalls[3].headers.get('X-HM-Token'), 'tok-secret-123')
    assert.equal(env.fetchCalls[3].headers.get('Content-Type'), null)

    // Native directory selection
    let fallbackTriggered = false
    const picked = await selectDirectory({
      title: 'Choose Config Folder',
      defaultPath: '/Users/dima',
      fallbackPicker: () => {
        fallbackTriggered = true
      },
    })
    assert.equal(picked, '/Users/dima/Sync/HealthConfigs')
    assert.equal(fallbackTriggered, false)

    const dialogCall = env.ipcCalls.find((c) => c.cmd === 'plugin:dialog|open')
    assert.ok(dialogCall)
    assert.deepEqual(dialogCall.args.options, {
      directory: true,
      multiple: false,
      title: 'Choose Config Folder',
      defaultPath: '/Users/dima',
    })

    // Cancellation returns null cleanly
    dialogResult = null
    const cancelled = await selectDirectory({
      title: 'Choose Config Folder',
      fallbackPicker: () => {
        fallbackTriggered = true
      },
    })
    assert.equal(cancelled, null)
    assert.equal(fallbackTriggered, false)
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
        token: new Headers(init?.headers).get('X-HM-Token'),
      })
      return new Response(
        JSON.stringify({
          detail: 'Conflict',
          preview: {
            mode: 'custom_root',
            configs_subfolder: '',
            custom_path: '/Users/dima/Sync/Existing',
            target_display_path: '/Users/dima/Sync/Existing',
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
      custom_path: '/Users/dima/Sync/Existing',
      strategy: 'auto',
    })
    assert.equal(seen.length, 1)
    assert.equal(seen[0].url, 'http://127.0.0.1:55555/api/config/storage')
    assert.equal(seen[0].token, 'conflict-tok')
    assert.equal(res.conflict, true)
    assert.equal(res.custom_path, '/Users/dima/Sync/Existing')
  } finally {
    env.restore()
  }
})
