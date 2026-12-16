import type { CategoryGroup, MetricItem } from '../api/client'

export interface MetricsTreeCategoryGroup {
  cat: CategoryGroup
  catKey: string
  filteredMetrics: MetricItem[]
  isOpen: boolean
  canCollapse: boolean
}

export type MetricsTreeNode =
  | {
      kind: 'category'
      id: string
      catKey: string
      isOpen: boolean
      canCollapse: boolean
      firstChildId: string | null
    }
  | {
      kind: 'metric'
      id: string
      catKey: string
      parentId: string
      shortKey: string
    }

export type MetricsTreeKey = 'ArrowDown' | 'ArrowUp' | 'ArrowRight' | 'ArrowLeft' | 'Enter'

export type MetricsTreeNavAction =
  | { type: 'noop' }
  | { type: 'focus'; id: string }
  | { type: 'set-expanded'; catKey: string; expanded: boolean; focusId: string }
  | { type: 'select-metric'; shortKey: string; focusId: string }

export function categoryNodeId(catKey: string): string {
  return `cat:${catKey}`
}

export function metricNodeId(shortKey: string): string {
  return `metric:${shortKey}`
}

export function buildMetricsTree(
  categories: CategoryGroup[],
  opts: {
    query: string
    showEmpty: boolean
    expanded: Record<string, boolean>
  },
): {
  groups: MetricsTreeCategoryGroup[]
  nodes: MetricsTreeNode[]
} {
  const q = opts.query.trim().toLowerCase()
  const groups: MetricsTreeCategoryGroup[] = []
  const nodes: MetricsTreeNode[] = []

  for (const cat of categories) {
    const catKey = cat.key ?? cat.name
    const isVisibleCat = q
      ? cat.name.toLowerCase().includes(q) ||
        catKey.toLowerCase().includes(q) ||
        cat.metrics.some((m) => m.display_name.toLowerCase().includes(q))
      : opts.showEmpty || cat.has_data

    if (!isVisibleCat) continue

    const filteredMetrics = cat.metrics.filter((m) => {
      if (q) {
        return (
          m.display_name.toLowerCase().includes(q) ||
          cat.name.toLowerCase().includes(q) ||
          catKey.toLowerCase().includes(q)
        )
      }
      return opts.showEmpty || m.has_data
    })

    const isOpen = q ? true : Boolean(opts.expanded[catKey])
    const canCollapse = !q
    const catId = categoryNodeId(catKey)
    const firstChildId = filteredMetrics[0] ? metricNodeId(filteredMetrics[0].short_key) : null

    groups.push({
      cat,
      catKey,
      filteredMetrics,
      isOpen,
      canCollapse,
    })

    nodes.push({
      kind: 'category',
      id: catId,
      catKey,
      isOpen,
      canCollapse,
      firstChildId,
    })

    if (isOpen) {
      for (const m of filteredMetrics) {
        nodes.push({
          kind: 'metric',
          id: metricNodeId(m.short_key),
          catKey,
          parentId: catId,
          shortKey: m.short_key,
        })
      }
    }
  }

  return { groups, nodes }
}

export function resolveFallbackNodeId(
  nodes: MetricsTreeNode[],
  categories: CategoryGroup[],
  activeMetricShortKey: string | null,
): string | null {
  if (activeMetricShortKey) {
    const metricId = metricNodeId(activeMetricShortKey)
    if (nodes.some((n) => n.id === metricId)) {
      return metricId
    }
    for (const cat of categories) {
      if (cat.metrics.some((m) => m.short_key === activeMetricShortKey)) {
        const catId = categoryNodeId(cat.key ?? cat.name)
        if (nodes.some((n) => n.id === catId)) {
          return catId
        }
        break
      }
    }
  }
  return nodes[0]?.id ?? null
}

export function stepMetricsTreeNav(
  nodes: MetricsTreeNode[],
  currentId: string | null,
  key: MetricsTreeKey,
): MetricsTreeNavAction {
  if (nodes.length === 0) return { type: 'noop' }

  const idx = currentId ? nodes.findIndex((n) => n.id === currentId) : -1

  if (key === 'ArrowDown') {
    if (idx === -1) return { type: 'focus', id: nodes[0].id }
    return { type: 'focus', id: nodes[Math.min(nodes.length - 1, idx + 1)].id }
  }

  if (key === 'ArrowUp') {
    if (idx === -1) return { type: 'focus', id: nodes[0].id }
    return { type: 'focus', id: nodes[Math.max(0, idx - 1)].id }
  }

  if (key === 'ArrowRight') {
    if (idx === -1) return { type: 'focus', id: nodes[0].id }
    const node = nodes[idx]
    if (node.kind === 'category') {
      if (!node.isOpen) {
        return { type: 'set-expanded', catKey: node.catKey, expanded: true, focusId: node.id }
      }
      if (node.firstChildId) {
        return { type: 'focus', id: node.firstChildId }
      }
    }
    return { type: 'noop' }
  }

  if (key === 'ArrowLeft') {
    if (idx === -1) return { type: 'focus', id: nodes[0].id }
    const node = nodes[idx]
    if (node.kind === 'metric') {
      return { type: 'focus', id: node.parentId }
    }
    if (node.kind === 'category' && node.isOpen && node.canCollapse) {
      return { type: 'set-expanded', catKey: node.catKey, expanded: false, focusId: node.id }
    }
    return { type: 'noop' }
  }

  // Enter
  if (idx === -1) return { type: 'noop' }
  const node = nodes[idx]
  if (node.kind === 'metric') {
    return { type: 'select-metric', shortKey: node.shortKey, focusId: node.id }
  }
  if (node.kind === 'category' && node.canCollapse) {
    return { type: 'set-expanded', catKey: node.catKey, expanded: !node.isOpen, focusId: node.id }
  }
  return { type: 'noop' }
}
