import { api, type AiSettingsResponse } from '../api/client'

export interface OllamaPullSnapshot {
  model: string | null
  pct: number | null
  statusText: string
  error: string | null
  completedModel: string | null
}

const INITIAL_SNAPSHOT: OllamaPullSnapshot = {
  model: null,
  pct: null,
  statusText: '',
  error: null,
  completedModel: null,
}

let snapshot: OllamaPullSnapshot = { ...INITIAL_SNAPSHOT }
let abortController: AbortController | null = null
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
  if (snapshot.error !== null || snapshot.completedModel !== null) {
    emit({ error: null, completedModel: null })
  }
}

export function cancelOllamaPull(): void {
  abortController?.abort()
  abortController = null
  emit({ model: null, pct: null, statusText: '', error: null })
}

export function startOllamaPull(opts: {
  model: string
  baseUrl?: string
  allowLan?: boolean
  initialStatusText?: string
  pinnedIds?: string[]
  onSettingsUpdated?: (saved: AiSettingsResponse) => void
}): void {
  if (snapshot.model) return
  const controller = new AbortController()
  abortController = controller
  emit({
    model: opts.model,
    pct: 0,
    statusText: opts.initialStatusText ?? 'Downloading…',
    error: null,
    completedModel: null,
  })

  void (async () => {
    try {
      const res = await api.pullOllamaModelStream(
        {
          model: opts.model,
          base_url: opts.baseUrl || undefined,
          allow_lan: opts.allowLan,
        },
        controller.signal,
      )
      if (!res.ok || !res.body) {
        throw new Error(`HTTP ${res.status}`)
      }
      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buf = ''
      let pullErr: string | null = null
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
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
          const payload = JSON.parse(dataStr)
          if (evType === 'progress') {
            const patch: Partial<OllamaPullSnapshot> = {}
            if (typeof payload.pct === 'number') patch.pct = payload.pct
            if (payload.status) patch.statusText = String(payload.status)
            if (Object.keys(patch).length > 0) emit(patch)
          } else if (evType === 'error') {
            pullErr = String(payload.message ?? 'Download failed')
          } else if (evType === 'done') {
            emit({ pct: 100 })
          }
        }
      }
      if (pullErr) throw new Error(pullErr)

      const live = await api.listAiModels(true, 'ollama')
      const installedSet = new Set(live.models.map((m) => m.id))
      const basePins = (opts.pinnedIds ?? []).filter((id) => installedSet.has(id))
      const nextPinned = Array.from(new Set([...basePins, opts.model]))
      const saved = await api.updateAiSettings({
        provider: 'ollama',
        set_active: true,
        model: opts.model,
        enabled_models: nextPinned,
      })
      opts.onSettingsUpdated?.(saved)
      abortController = null
      emit({ model: null, pct: 100, statusText: '', error: null, completedModel: opts.model })
    } catch (err) {
      const aborted = err instanceof DOMException && err.name === 'AbortError'
      abortController = null
      if (aborted) {
        emit({ model: null, pct: null, statusText: '', error: null })
      } else {
        emit({
          model: null,
          pct: null,
          statusText: '',
          error: err instanceof Error ? err.message : 'Download failed',
        })
      }
    }
  })()
}
