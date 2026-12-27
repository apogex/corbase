import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import {
  moveWidgetToGroupEnd,
  reorderWidgets,
  type SummaryLayoutConfig,
  type SummaryWidgetGroup,
  type SummaryWidgetId,
} from '../../utils/summaryLayout'

export interface PointerDragState {
  id: SummaryWidgetId
  group: SummaryWidgetGroup
  startX: number
  startY: number
  offsetX: number
  offsetY: number
  width: number
  height: number
  x: number
  y: number
  active: boolean
}

export function useSummaryDrag(
  layout: SummaryLayoutConfig,
  editing: boolean,
  onSaveLayout: (next: SummaryLayoutConfig | null) => void,
) {
  const [draftLayout, setDraftLayout] = useState<SummaryLayoutConfig>(layout)
  const latestDraftRef = useRef<SummaryLayoutConfig>(layout)
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({})
  const endSlotRefs = useRef<Partial<Record<SummaryWidgetGroup, HTMLDivElement | null>>>({})
  const prevRectsRef = useRef<Map<string, DOMRect>>(new Map())
  const flipRafIdsRef = useRef<Set<number>>(new Set())
  const flipTimerIdsRef = useRef<Set<number>>(new Set())
  const lastHoverSwapRef = useRef<{ key: string; at: number } | null>(null)
  const [hoverEndGroup, setHoverEndGroup] = useState<SummaryWidgetGroup | null>(null)
  const [pointerDrag, setPointerDrag] = useState<PointerDragState | null>(null)
  const pointerDragRef = useRef(pointerDrag)
  pointerDragRef.current = pointerDrag
  const onSaveLayoutRef = useRef(onSaveLayout)
  onSaveLayoutRef.current = onSaveLayout
  const layoutPropRef = useRef(layout)
  layoutPropRef.current = layout

  const captureCardRects = useCallback(() => {
    const map = new Map<string, DOMRect>()
    for (const [wid, el] of Object.entries(cardRefs.current)) {
      if (el) map.set(wid, el.getBoundingClientRect())
    }
    prevRectsRef.current = map
  }, [])

  const commitLayout = useCallback(
    (next: SummaryLayoutConfig) => {
      captureCardRects()
      latestDraftRef.current = next
      setDraftLayout(next)
      onSaveLayoutRef.current(next)
    },
    [captureCardRects],
  )

  useEffect(() => {
    if (!pointerDragRef.current) {
      setDraftLayout(layout)
      latestDraftRef.current = layout
    }
  }, [layout])

  useEffect(() => {
    const rafIds = flipRafIdsRef.current
    const timerIds = flipTimerIdsRef.current
    return () => {
      for (const id of rafIds) window.cancelAnimationFrame(id)
      rafIds.clear()
      for (const id of timerIds) window.clearTimeout(id)
      timerIds.clear()
    }
  }, [])

  useLayoutEffect(() => {
    const prevMap = prevRectsRef.current
    if (prevMap.size === 0) return
    prevRectsRef.current = new Map()
    const draggedId = pointerDragRef.current?.active ? pointerDragRef.current.id : null
    for (const [wid, prev] of prevMap.entries()) {
      if (wid === draggedId) continue
      const el = cardRefs.current[wid]
      if (!el) continue
      const curr = el.getBoundingClientRect()
      const dx = prev.left - curr.left
      const dy = prev.top - curr.top
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
        el.style.transition = 'none'
        el.style.transform = `translate3d(${dx}px, ${dy}px, 0)`
        void el.getBoundingClientRect()
        const rafId = window.requestAnimationFrame(() => {
          flipRafIdsRef.current.delete(rafId)
          el.style.transition = 'transform 220ms cubic-bezier(0.2, 0.85, 0.25, 1)'
          el.style.transform = ''
          const timerId = window.setTimeout(() => {
            flipTimerIdsRef.current.delete(timerId)
            if (el.style.transform === '') {
              el.style.transition = ''
            }
          }, 240)
          flipTimerIdsRef.current.add(timerId)
        })
        flipRafIdsRef.current.add(rafId)
      }
    }
  }, [draftLayout])

  const isDraggingAny = pointerDrag !== null

  useEffect(() => {
    if (!isDraggingAny) return

    const handleMove = (e: PointerEvent) => {
      const cur = pointerDragRef.current
      if (!cur) return

      const dist = Math.hypot(e.clientX - cur.startX, e.clientY - cur.startY)
      const nowActive = cur.active || dist > 4
      if (nowActive && !cur.active) {
        document.body.style.userSelect = 'none'
        document.body.style.cursor = 'grabbing'
      }

      const nextX = e.clientX - cur.offsetX
      const nextY = e.clientY - cur.offsetY
      let nextGroup = cur.group

      if (nowActive) {
        const now = Date.now()
        let hit: { id: SummaryWidgetId; group: SummaryWidgetGroup } | null = null
        for (const [wid, el] of Object.entries(cardRefs.current)) {
          if (!el || wid === cur.id) continue
          const rect = el.getBoundingClientRect()
          if (
            e.clientX >= rect.left &&
            e.clientX <= rect.right &&
            e.clientY >= rect.top &&
            e.clientY <= rect.bottom
          ) {
            const targetGroup = el.dataset.widgetGroup as SummaryWidgetGroup | undefined
            if (targetGroup) {
              hit = { id: wid as SummaryWidgetId, group: targetGroup }
            }
            break
          }
        }

        const findGroupOf = (cfg: SummaryLayoutConfig, wid: SummaryWidgetId): SummaryWidgetGroup => {
          if (cfg.hero.includes(wid)) return 'hero'
          if (cfg.kpi.includes(wid)) return 'kpi'
          return 'extra'
        }

        if (hit) {
          setHoverEndGroup(null)
          const swapKey = `card:${hit.id}`
          const prevSwap = lastHoverSwapRef.current
          const cooledDown = !prevSwap || prevSwap.key !== swapKey || now - prevSwap.at > 90
          if (cooledDown) {
            const updated = reorderWidgets(
              latestDraftRef.current,
              cur.group,
              cur.id,
              hit.group,
              hit.id,
            )
            if (updated !== latestDraftRef.current) {
              captureCardRects()
              latestDraftRef.current = updated
              setDraftLayout(updated)
              nextGroup = findGroupOf(updated, cur.id)
              lastHoverSwapRef.current = { key: swapKey, at: now }
            }
          }
        } else {
          let endHit: SummaryWidgetGroup | null = null
          for (const grp of ['hero', 'kpi', 'extra'] as SummaryWidgetGroup[]) {
            const el = endSlotRefs.current[grp]
            if (!el) continue
            const rect = el.getBoundingClientRect()
            if (
              e.clientX >= rect.left &&
              e.clientX <= rect.right &&
              e.clientY >= rect.top &&
              e.clientY <= rect.bottom
            ) {
              endHit = grp
              break
            }
          }
          setHoverEndGroup(endHit)
          if (endHit) {
            const swapKey = `end:${endHit}`
            const prevSwap = lastHoverSwapRef.current
            const cooledDown = !prevSwap || prevSwap.key !== swapKey || now - prevSwap.at > 90
            if (cooledDown) {
              const updated = moveWidgetToGroupEnd(
                latestDraftRef.current,
                cur.group,
                cur.id,
                endHit,
              )
              if (updated !== latestDraftRef.current) {
                captureCardRects()
                latestDraftRef.current = updated
                setDraftLayout(updated)
                nextGroup = findGroupOf(updated, cur.id)
                lastHoverSwapRef.current = { key: swapKey, at: now }
              }
            }
          }
        }
      }

      setPointerDrag((prev) =>
        prev
          ? {
              ...prev,
              group: nextGroup,
              x: nextX,
              y: nextY,
              active: nowActive,
            }
          : null,
      )
    }

    const handleUp = () => {
      const cur = pointerDragRef.current
      document.body.style.userSelect = ''
      document.body.style.cursor = ''
      lastHoverSwapRef.current = null
      setHoverEndGroup(null)
      setPointerDrag(null)
      if (cur?.active && latestDraftRef.current !== layoutPropRef.current) {
        onSaveLayoutRef.current(latestDraftRef.current)
      }
    }

    window.addEventListener('pointermove', handleMove)
    window.addEventListener('pointerup', handleUp)
    window.addEventListener('pointercancel', handleUp)
    return () => {
      window.removeEventListener('pointermove', handleMove)
      window.removeEventListener('pointerup', handleUp)
      window.removeEventListener('pointercancel', handleUp)
      document.body.style.userSelect = ''
      document.body.style.cursor = ''
    }
  }, [isDraggingAny, captureCardRects])

  const handleCardPointerDown = (
    e: ReactPointerEvent<HTMLDivElement>,
    group: SummaryWidgetGroup,
    id: SummaryWidgetId,
  ) => {
    if (!editing || e.button !== 0) return
    if ((e.target as HTMLElement | null)?.closest('button')) return
    const rect = e.currentTarget.getBoundingClientRect()
    lastHoverSwapRef.current = null
    setPointerDrag({
      id,
      group,
      startX: e.clientX,
      startY: e.clientY,
      offsetX: e.clientX - rect.left,
      offsetY: e.clientY - rect.top,
      width: rect.width,
      height: rect.height,
      x: rect.left,
      y: rect.top,
      active: false,
    })
  }

  return {
    draftLayout,
    cardRefs,
    endSlotRefs,
    hoverEndGroup,
    pointerDrag,
    captureCardRects,
    commitLayout,
    handleCardPointerDown,
  }
}
