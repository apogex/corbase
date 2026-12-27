import assert from 'node:assert/strict'
import test from 'node:test'
import { api, type AiSettingsResponse } from '../src/api/client'
import {
  cancelOllamaPull,
  clearOllamaPullFeedback,
  getOllamaPullSnapshot,
  startOllamaPull,
  subscribeOllamaPull,
  type OllamaPullSnapshot,
} from '../src/utils/ollamaPullStore'

const enc = new TextEncoder()

function makeSseResponse(
  chunks: string[],
  opts?: { onCancel?: () => void; onRelease?: () => void; hangAfterLast?: boolean },
): Response {
  let idx = 0
  let cancelled = false
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (cancelled) return
      if (idx < chunks.length) {
        controller.enqueue(enc.encode(chunks[idx++]))
        return
      }
      if (!opts?.hangAfterLast) {
        controller.close()
      }
    },
    cancel() {
      cancelled = true
      opts?.onCancel?.()
    },
  })
  const origGetReader = body.getReader.bind(body)
  Object.defineProperty(body, 'getReader', {
    value: () => {
      const reader = origGetReader()
      const origRelease = reader.releaseLock.bind(reader)
      reader.releaseLock = () => {
        opts?.onRelease?.()
        origRelease()
      }
      return reader
    },
  })
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
}

async function flushTicks(n = 8): Promise<void> {
  for (let i = 0; i < n; i += 1) {
    await new Promise((r) => setTimeout(r, 0))
  }
}

function makeFakeSettings(model: string): AiSettingsResponse {
  return {
    active_provider: 'ollama',
    privacy_mode: 'local',
    configured: true,
    key_source: 'none',
    key_masked: null,
    has_ui_key: false,
    has_env_key: false,
    model,
    response_style: 'concise',
    enabled_models: [model],
    available_models: [],
  }
}

test('ollamaPullStore: cancel + restart race does not clobber new pull', async () => {
  cancelOllamaPull()
  clearOllamaPullFeedback()

  const origPull = api.pullOllamaModelStream
  const origList = api.listAiModels
  const origUpdate = api.updateAiSettings

  let rejectFirst!: (err: unknown) => void
  let releaseSecond!: () => void
  let callCount = 0

  api.pullOllamaModelStream = (_body, signal) => {
    callCount += 1
    if (callCount === 1) {
      return new Promise<Response>((_resolve, reject) => {
        rejectFirst = reject
        signal?.addEventListener('abort', () => {
          // Intentionally delay rejection to simulate an unwinding pull after restart
        })
      })
    }
    return new Promise<Response>((resolve) => {
      releaseSecond = () => {
        resolve(makeSseResponse(['event: progress\ndata: {"pct":42,"status":"Pulling"}\n\n', 'event: done\ndata: {}\n\n']))
      }
    })
  }
  api.listAiModels = async () => ({ source: 'live', reachable: true, models: [{ id: 'model-b', label: 'B', tier: 'local' }] })
  api.updateAiSettings = async (patch) => makeFakeSettings(patch.model ?? 'model-b')

  try {
    startOllamaPull({ model: 'model-a', initialStatusText: 'Downloading...' })
    assert.equal(getOllamaPullSnapshot().model, 'model-a')
    assert.equal(getOllamaPullSnapshot().statusCode, 'downloading')

    cancelOllamaPull()
    startOllamaPull({ model: 'model-b', initialStatusText: 'Downloading...' })
    assert.equal(getOllamaPullSnapshot().model, 'model-b')

    // First pull finally rejects after model-b has already started
    rejectFirst(new Error('late failure from model-a'))
    await flushTicks()

    // model-b must NOT be clobbered by model-a's unwinding catch block
    const mid = getOllamaPullSnapshot()
    assert.equal(mid.model, 'model-b')
    assert.equal(mid.error, null)
    assert.equal(mid.statusCode, 'downloading')

    const seqBefore = mid.completedSeq
    releaseSecond()
    await flushTicks(12)

    const done = getOllamaPullSnapshot()
    assert.equal(done.model, null)
    assert.equal(done.completedModel, 'model-b')
    assert.equal(done.completedSeq, seqBefore + 1)
    assert.equal(done.statusCode, null)
    assert.equal(done.pct, 100)
  } finally {
    api.pullOllamaModelStream = origPull
    api.listAiModels = origList
    api.updateAiSettings = origUpdate
    cancelOllamaPull()
    clearOllamaPullFeedback()
  }
})

test('ollamaPullStore: ignores malformed JSON SSE chunk and completes cleanly', async () => {
  cancelOllamaPull()
  clearOllamaPullFeedback()

  const origPull = api.pullOllamaModelStream
  const origList = api.listAiModels
  const origUpdate = api.updateAiSettings

  let released = false
  const updates: AiSettingsResponse[] = []
  const snaps: OllamaPullSnapshot[] = []
  const unsub = subscribeOllamaPull((s) => snaps.push(s))

  api.pullOllamaModelStream = async () =>
    makeSseResponse(
      [
        'event: progress\ndata: {not-valid-json\n\n',
        'event: progress\ndata: {"pct":75,"status":"Almost there"}\n\n',
        'event: done\ndata: {}\n\n',
      ],
      { onRelease: () => { released = true } },
    )
  api.listAiModels = async () => ({
    source: 'live',
    reachable: true,
    models: [{ id: 'llama3.2', label: 'Llama 3.2', tier: 'local' }],
  })
  api.updateAiSettings = async (patch) => makeFakeSettings(patch.model ?? 'llama3.2')

  try {
    const startSeq = getOllamaPullSnapshot().completedSeq
    startOllamaPull({
      model: 'llama3.2',
      onSettingsUpdated: (saved) => updates.push(saved),
    })
    await flushTicks(12)

    const snap = getOllamaPullSnapshot()
    assert.equal(snap.error, null)
    assert.equal(snap.completedModel, 'llama3.2')
    assert.equal(snap.completedSeq, startSeq + 1)
    assert.equal(updates.length, 1)
    assert.equal(released, true)
    assert.ok(snaps.some((s) => s.pct === 75 && s.statusText === 'Almost there'))
  } finally {
    unsub()
    api.pullOllamaModelStream = origPull
    api.listAiModels = origList
    api.updateAiSettings = origUpdate
    cancelOllamaPull()
    clearOllamaPullFeedback()
  }
})

test('ollamaPullStore: cancel during post-SSE listAiModels skips updateAiSettings and callback', async () => {
  cancelOllamaPull()
  clearOllamaPullFeedback()

  const origPull = api.pullOllamaModelStream
  const origList = api.listAiModels
  const origUpdate = api.updateAiSettings

  let resolveList!: () => void
  let updateCalled = false
  let callbackCalled = false

  api.pullOllamaModelStream = async () => makeSseResponse(['event: done\ndata: {}\n\n'])
  api.listAiModels = () =>
    new Promise((resolve) => {
      resolveList = () => {
        resolve({ source: 'live', reachable: true, models: [{ id: 'qwen', label: 'Qwen', tier: 'local' }] })
      }
    })
  api.updateAiSettings = async (patch) => {
    updateCalled = true
    return makeFakeSettings(patch.model ?? 'qwen')
  }

  try {
    startOllamaPull({
      model: 'qwen',
      onSettingsUpdated: () => {
        callbackCalled = true
      },
    })
    await flushTicks(6)

    // Cancel while listAiModels is in flight (after SSE ended)
    cancelOllamaPull()
    resolveList()
    await flushTicks(12)

    assert.equal(updateCalled, false)
    assert.equal(callbackCalled, false)
    assert.equal(getOllamaPullSnapshot().completedModel, null)
    assert.equal(getOllamaPullSnapshot().model, null)
    assert.equal(getOllamaPullSnapshot().statusCode, null)
  } finally {
    api.pullOllamaModelStream = origPull
    api.listAiModels = origList
    api.updateAiSettings = origUpdate
    cancelOllamaPull()
    clearOllamaPullFeedback()
  }
})

test('ollamaPullStore: releases and cancels reader on abort or error', async () => {
  cancelOllamaPull()
  clearOllamaPullFeedback()

  const origPull = api.pullOllamaModelStream
  let cancelled = false
  let released = false

  api.pullOllamaModelStream = async () =>
    makeSseResponse(['event: progress\ndata: {"pct":10,"status":"Start"}\n\n'], {
      hangAfterLast: true,
      onCancel: () => {
        cancelled = true
      },
      onRelease: () => {
        released = true
      },
    })

  try {
    startOllamaPull({ model: 'gemma' })
    await flushTicks(6)
    cancelOllamaPull()
    await flushTicks(8)

    // Hung reader must be cancelled and released immediately when aborted
    assert.equal(getOllamaPullSnapshot().model, null)
    assert.equal(getOllamaPullSnapshot().statusCode, null)
    assert.equal(cancelled, true)
    assert.equal(released, true)

    // Also test explicit SSE error event releases reader and sets statusCode='failed'
    cancelled = false
    released = false
    api.pullOllamaModelStream = async () =>
      makeSseResponse(['event: error\ndata: {"message":"Disk full"}\n\n'], {
        onCancel: () => {
          cancelled = true
        },
        onRelease: () => {
          released = true
        },
      })

    startOllamaPull({ model: 'gemma', failedStatusText: 'Download failed' })
    await flushTicks(10)

    const snap = getOllamaPullSnapshot()
    assert.equal(snap.statusCode, 'failed')
    assert.equal(snap.error, 'Disk full')
    assert.equal(released, true)

    clearOllamaPullFeedback()
    assert.equal(getOllamaPullSnapshot().statusCode, null)
    assert.equal(getOllamaPullSnapshot().error, null)
  } finally {
    api.pullOllamaModelStream = origPull
    cancelOllamaPull()
    clearOllamaPullFeedback()
  }
})
