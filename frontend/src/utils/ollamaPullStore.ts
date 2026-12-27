import { api, type AiSettingsResponse } from '../api/client'

export type OllamaPullStatusCode = 'downloading' | 'failed' | null

export interface OllamaPullSnapshot {
  model: string | null
  pct: number | null
  statusText: string
  statusCode: OllamaPullStatusCode
  error: string | null
  completedModel: string | null
  completedSeq: number
}

const INITIAL_SNAPSHOT: OllamaPullSnapshot = {
  model: null,
  pct: null,
  statusText: '',
  statusCode: null,
  error: null,
  completedModel: null,
  completedSeq: 0,
}

let snapshot: OllamaPullSnapshot = { ...INITIAL_SNAPSHOT }
let abortController: AbortController | null = null
let activeReader: ReadableStreamDefaultReader<Uint8Array> | null = null
const listeners = new Set<(next: OllamaPullSnapshot) => void>()

function emit(patch: Partial<OllamaPullSnapshot>) {
  snapshot = { ...snapshot, ...patch }
  for (const listener of listeners) {
    listener(snapshot)
  }
}

export function getOllamaPullSnapshot(): OllamaPullSnapshot {
  return snapshot
}

export function subscribeOllamaPull(listener: (next: OllamaPullSnapshot) => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function clearOllamaPullFeedback(): void {
  if (snapshot.error !== null || snapshot.completedModel !== null || snapshot.statusCode === 'failed') {
    emit({
      error: null,
      completedModel: null,
      ...(snapshot.statusCode === 'failed' ? { statusCode: null } : {}),
    })
  }
}

export function cancelOllamaPull(): void {
  const prev = abortController
  const prevReader = activeReader
  abortController = null
  activeReader = null
  prev?.abort()
  if (prevReader) {
    void prevReader.cancel().catch(() => {
      // ignore reader cancel errors on abort
    })
  }
  emit({ model: null, pct: null, statusText: '', statusCode: null, error: null })
}

export function startOllamaPull(opts: {
  model: string
  baseUrl?: string
  allowLan?: boolean
  initialStatusText?: string
  failedStatusText?: string
  pinnedIds?: string[]
  onSettingsUpdated?: (saved: AiSettingsResponse) => void
}): void {
  if (snapshot.model) return
  const controller = new AbortController()
  abortController = controller
  const isStale = () => abortController !== controller || controller.signal.aborted
  const failedFallback = opts.failedStatusText ?? 'Download failed'

  emit({
    model: opts.model,
    pct: 0,
    statusText: opts.initialStatusText ?? 'Downloading...',
    statusCode: 'downloading',
    error: null,
    completedModel: null,
  })

  void (async () => {
    let reader: ReadableStreamDefaultReader<Uint8Array> | null = null
    let streamDone = false
    try {
      const res = await api.pullOllamaModelStream(
        {
          model: opts.model,
          base_url: opts.baseUrl || undefined,
          allow_lan: opts.allowLan,
        },
        controller.signal,
      )
      if (isStale()) return
      if (!res.ok || !res.body) {
        throw new Error(`HTTP ${res.status}`)
      }
      reader = res.body.getReader()
      activeReader = reader
      const decoder = new TextDecoder()
      let buf = ''
      let pullErr: string | null = null
      while (true) {
        if (isStale()) return
        const { value, done } = await reader.read()
        if (done) {
          streamDone = true
          break
        }
        if (isStale()) return
        buf += decoder.decode(value, { stream: true })
        const events = buf.split('\n\n')
        buf = events.pop() ?? ''
        for (const rawEv of events) {
          let evType = 'message'
          let dataStr = ''
          for (const ln of rawEv.split('\n')) {
            if (ln.startsWith('event: ')) evType = ln.slice(7).trim()
            else if (ln.startsWith('data: ')) dataStr += ln.slice(6)
          }
          if (!dataStr) continue
          let payload: Record<string, unknown>
          try {
            const parsed: unknown = JSON.parse(dataStr)
            if (!parsed || typeof parsed !== 'object') continue
            payload = parsed as Record<string, unknown>
          } catch {
            continue
          }
          if (isStale()) return
          if (evType === 'progress') {
            const patch: Partial<OllamaPullSnapshot> = { statusCode: 'downloading' }
            if (typeof payload.pct === 'number') patch.pct = payload.pct
            if (payload.status) patch.statusText = String(payload.status)
            emit(patch)
          } else if (evType === 'error') {
            pullErr = String(payload.message ?? failedFallback)
          } else if (evType === 'done') {
            emit({ pct: 100 })
          }
        }
      }
      if (pullErr) throw new Error(pullErr)
      if (isStale()) return

      const live = await api.listAiModels(true, 'ollama')
      if (isStale()) return
      const installedSet = new Set(live.models.map((m) => m.id))
      const basePins = (opts.pinnedIds ?? []).filter((id) => installedSet.has(id))
      const nextPinned = Array.from(new Set([...basePins, opts.model]))
      const saved = await api.updateAiSettings({
        provider: 'ollama',
        set_active: true,
        model: opts.model,
        enabled_models: nextPinned,
      })
      if (isStale()) return
      opts.onSettingsUpdated?.(saved)
      abortController = null
      emit({
        model: null,
        pct: 100,
        statusText: '',
        statusCode: null,
        error: null,
        completedModel: opts.model,
        completedSeq: snapshot.completedSeq + 1,
      })
    } catch (err) {
      if (isStale()) return
      const aborted = err instanceof DOMException && err.name === 'AbortError'
      abortController = null
      if (aborted) {
        emit({ model: null, pct: null, statusText: '', statusCode: null, error: null })
      } else {
        emit({
          model: null,
          pct: null,
          statusText: '',
          statusCode: 'failed',
          error: err instanceof Error ? err.message : failedFallback,
        })
      }
    } finally {
      if (activeReader === reader) activeReader = null
      if (reader) {
        if (!streamDone) {
          await reader.cancel().catch(() => {
            // ignore reader cancel errors during cleanup
          })
        }
        try {
          reader.releaseLock()
        } catch {
          // ignore release errors if lock already released
        }
      }
    }
  })()
}
