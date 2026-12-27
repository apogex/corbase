import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'

const FRONTEND_ROOT = path.resolve(process.cwd())
const SRC_DIR = path.join(FRONTEND_ROOT, 'src')
const INDEX_CSS_PATH = path.join(SRC_DIR, 'index.css')
const INDEX_HTML_PATH = path.join(FRONTEND_ROOT, 'index.html')

function walkSourceFiles(dir: string): string[] {
  const results: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      results.push(...walkSourceFiles(full))
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      results.push(full)
    }
  }
  return results.sort()
}

function relSrcPath(absPath: string): string {
  return path.relative(SRC_DIR, absPath).replace(/\\/g, '/')
}

function hexToRgb(hex: string): [number, number, number] {
  const cleaned = hex.replace('#', '').trim()
  assert.match(cleaned, /^[0-9a-fA-F]{6}$/, `Invalid 6-digit hex color: ${hex}`)
  return [
    parseInt(cleaned.slice(0, 2), 16),
    parseInt(cleaned.slice(2, 4), 16),
    parseInt(cleaned.slice(4, 6), 16),
  ]
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA)
  const l2 = relativeLuminance(hexB)
  const [lighter, darker] = l1 >= l2 ? [l1, l2] : [l2, l1]
  return (lighter + 0.05) / (darker + 0.05)
}

function extractCssTokens(block: string): Record<string, string> {
  const out: Record<string, string> = {}
  const re = /(--(?:color|text-color|border-color|background-color)-[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*;/g
  let m: RegExpExecArray | null
  while ((m = re.exec(block)) !== null) {
    out[m[1]] = m[2].toLowerCase()
  }
  return out
}

// Existing ratchet ceiling for legacy text-[10.5px] usages; must remain 0.
const LEGACY_10_5PX_CEILING: Record<string, number> = {}

// Quiet Precision allows text-[10px] ONLY for <kbd> shortcuts and chart axis ticks.
const ALLOWED_10PX_FILES = new Set([
  'components/settings/ShortcutsTab.tsx',
  'components/Sidebar.tsx',
  'pages/SleepRhythmPage.tsx',
])

// Verified non-wash translucent orange usages (resize handles, chart bars, settings icon tile).
const ALLOWED_ORANGE_TRANSLUCENT: Record<string, RegExp[]> = {
  'components/AiDrawer.tsx': [/bg-orange-500\/80\b/],
  'components/Sidebar.tsx': [/bg-orange-500\/80\b/],
  'pages/summary/widgets/HeroWidgets.tsx': [/bg-orange-500\/85\b/],
  'components/settings/InterfaceTab.tsx': [/bg-orange-500\/15\b/],
}

// Allowed TSX files with hardcoded hex colors (charts, SVG/canvas series, QR quiet-zone, theme meta, status palette).
const ALLOWED_HEX_TSX_FILES = new Set([
  'components/CorbaseSyncQr.tsx',
  'components/MarathonCelebrationOverlay.tsx',
  'components/MetricChart.tsx',
  'components/RecoveryGauge.tsx',
  'components/Sparkline.tsx',
  'pages/SleepRhythmPage.tsx',
  'pages/TrainingPlanPage.tsx',
  'pages/summary/widgets/ExtraWidgets.tsx',
  'pages/summary/widgets/KpiWidgets.tsx',
  'theme/context.tsx',
])

const COLORED_FOCUS_BORDER_RE =
  /focus(?:-within)?:border-(sky|emerald|orange|cyan|amber|rose|indigo|violet|blue|green|red|purple|pink|teal)-/
const COLORED_FOCUS_RING_RE =
  /focus-visible:ring-(sky|emerald|orange|cyan|amber|rose|indigo|violet|blue|green|red|purple|pink|teal)-/
const SANCTIONED_ERROR_BORDER_RE =
  /border-rose-500\/70 focus(?:-within)?:border-rose-400/

test('Quiet Precision static invariants: no orange accents, colored focus rings, orange washes, or sub-11px text', () => {
  const files = walkSourceFiles(SRC_DIR)
  assert.ok(files.length > 0, 'Expected frontend/src files')

  const orangeAccentHits: string[] = []
  const coloredFocusHits: string[] = []
  const coloredFocusRingHits: string[] = []
  const orangeWashHits: string[] = []
  const text95Hits: string[] = []
  const text10Hits: string[] = []
  const text105Counts: Record<string, number> = {}
  const hexTsxHits: string[] = []

  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8')
    const rel = relSrcPath(file)
    const lines = content.split('\n')

    lines.forEach((line, idx) => {
      const loc = `${rel}:${idx + 1}`
      if (line.includes('accent="orange"')) orangeAccentHits.push(loc)
      if (COLORED_FOCUS_BORDER_RE.test(line) && !SANCTIONED_ERROR_BORDER_RE.test(line)) {
        coloredFocusHits.push(loc)
      }
      if (COLORED_FOCUS_RING_RE.test(line)) coloredFocusRingHits.push(loc)
      if (/bg-orange-500\/\d+/.test(line)) {
        const allowers = ALLOWED_ORANGE_TRANSLUCENT[rel] ?? []
        if (!allowers.some((re) => re.test(line))) {
          orangeWashHits.push(loc)
        }
      }
      if (line.includes('text-[9.5px]')) text95Hits.push(loc)
      if (line.includes('text-[10px]')) {
        const isAllowedKbd = ALLOWED_10PX_FILES.has(rel) && (/<kbd\b/.test(line) || rel === 'pages/SleepRhythmPage.tsx')
        if (!isAllowedKbd) text10Hits.push(loc)
      }
      const m105 = line.match(/text-\[10\.5px\]/g)
      if (m105) {
        text105Counts[rel] = (text105Counts[rel] ?? 0) + m105.length
      }
      if (rel.endsWith('.tsx') && !ALLOWED_HEX_TSX_FILES.has(rel) && /#[0-9a-fA-F]{3,8}\b/.test(line)) {
        hexTsxHits.push(loc)
      }
    })
  }

  assert.deepEqual(orangeAccentHits, [], `Forbidden accent="orange": ${orangeAccentHits.join(', ')}`)
  assert.deepEqual(coloredFocusHits, [], `Forbidden colored focus border: ${coloredFocusHits.join(', ')}`)
  assert.deepEqual(coloredFocusRingHits, [], `Forbidden colored focus ring: ${coloredFocusRingHits.join(', ')}`)
  assert.deepEqual(orangeWashHits, [], `Forbidden translucent bg-orange-500/* wash: ${orangeWashHits.join(', ')}`)
  assert.deepEqual(text95Hits, [], `Forbidden text-[9.5px]: ${text95Hits.join(', ')}`)
  assert.deepEqual(text10Hits, [], `Forbidden text-[10px] outside <kbd>/chart ticks: ${text10Hits.join(', ')}`)
  assert.deepEqual(hexTsxHits, [], `Forbidden hardcoded hex in TSX (use CSS tokens): ${hexTsxHits.join(', ')}`)

  for (const [rel, count] of Object.entries(text105Counts)) {
    const allowed = LEGACY_10_5PX_CEILING[rel] ?? 0
    assert.ok(
      count <= allowed,
      `New text-[10.5px] usage in ${rel}: found ${count}, ratchet ceiling is ${allowed}. Use text-[11px] or larger.`,
    )
  }
})

test('Quiet Precision WCAG contrast invariants hold in Dark and Light themes', () => {
  const css = fs.readFileSync(INDEX_CSS_PATH, 'utf8')
  const themeMatch = css.match(/@theme\s*\{([\s\S]*?)\}/)
  const lightMatch = css.match(/:root\[data-theme="light"\]\s*\{([\s\S]*?)\}/)
  assert.ok(themeMatch, 'Missing @theme block in index.css')
  assert.ok(lightMatch, 'Missing :root[data-theme="light"] block in index.css')

  const dark = extractCssTokens(themeMatch[1])
  const light = extractCssTokens(lightMatch[1])

  // Dark muted text on card surface >= 4.5:1
  assert.ok(
    contrastRatio(dark['--text-color-muted'], dark['--color-surface-card']) >= 4.5,
    `Dark --text-color-muted contrast too low: ${contrastRatio(dark['--text-color-muted'], dark['--color-surface-card']).toFixed(2)}`,
  )

  // Light muted text on white card >= 4.5:1
  assert.ok(
    contrastRatio(light['--text-color-muted'], light['--color-surface-card']) >= 4.5,
    `Light --text-color-muted contrast too low: ${contrastRatio(light['--text-color-muted'], light['--color-surface-card']).toFixed(2)}`,
  )

  // Light accent/semantic text tokens on both surface-card (#fff) and surface-canvas (#f3f5f8) >= 4.5:1
  for (const token of [
    '--color-orange-400',
    '--color-teal-400',
    '--color-emerald-400',
    '--color-amber-300',
    '--color-accent-text',
  ]) {
    for (const surface of ['--color-surface-card', '--color-surface-canvas']) {
      const ratio = contrastRatio(light[token], light[surface])
      assert.ok(
        ratio >= 4.5,
        `Light ${token} (${light[token]}) on ${surface} (${light[surface]}) contrast too low: ${ratio.toFixed(2)}`,
      )
    }
  }

  // danger-solid white text on Tailwind rose-600 (#e11d48) >= 4.5:1
  assert.ok(
    contrastRatio(dark['--color-on-danger'], '#e11d48') >= 4.5,
    `danger-solid contrast too low: ${contrastRatio(dark['--color-on-danger'], '#e11d48').toFixed(2)}`,
  )
  assert.ok(
    contrastRatio(light['--color-on-danger'], '#e11d48') >= 4.5,
    `Light danger-solid contrast too low: ${contrastRatio(light['--color-on-danger'], '#e11d48').toFixed(2)}`,
  )
})

test('UI-22 semantic token invariants: no zinc-* utilities, text-white, or Light-mode .text-white hack', () => {
  const files = [...walkSourceFiles(SRC_DIR), INDEX_HTML_PATH]
  const textWhiteHits: string[] = []
  const zincClassHits: string[] = []

  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8')
    const rel = file === INDEX_HTML_PATH ? 'index.html' : relSrcPath(file)
    content.split('\n').forEach((line, idx) => {
      const loc = `${rel}:${idx + 1}`
      if (/\btext-white\b/.test(line)) textWhiteHits.push(loc)
      if (/\b(?:text|bg|border(?:-[tblrxy])?|divide|ring|placeholder)-zinc-\d+\b/.test(line)) {
        zincClassHits.push(loc)
      }
    })
  }

  assert.deepEqual(textWhiteHits, [], `Forbidden text-white (use text-primary): ${textWhiteHits.join(', ')}`)
  assert.deepEqual(zincClassHits, [], `Forbidden zinc-* utility (use semantic tokens): ${zincClassHits.join(', ')}`)

  const css = fs.readFileSync(INDEX_CSS_PATH, 'utf8')
  assert.equal(css.includes('--color-zinc-'), false, 'index.css must not define or reference --color-zinc-*')
  assert.equal(css.includes('.text-white'), false, 'index.css must not contain .text-white Light-mode override')
})

test('FEAT-16 local QR SVG asset and HealthSave showcase removal invariants', () => {
  const qrPath = path.join(SRC_DIR, 'assets', 'corbase-sync-qr.svg')
  assert.ok(fs.existsSync(qrPath), 'Missing local static QR asset corbase-sync-qr.svg')
  const qrSvg = fs.readFileSync(qrPath, 'utf8')
  assert.ok(qrSvg.length < 10240, `QR SVG too large: ${qrSvg.length} bytes`)
  assert.equal(/<image|href=|https:\/\//i.test(qrSvg), false, 'QR SVG must not reference external resources')
  assert.equal(
    qrSvg.replace('xmlns="http://www.w3.org/2000/svg"', '').includes('http://'),
    false,
    'QR SVG must not contain external http URLs',
  )

  const platformSrc = fs.readFileSync(path.join(SRC_DIR, 'utils', 'platform.ts'), 'utf8')
  assert.ok(
    platformSrc.includes("export const CORBASE_SYNC_APP_STORE_URL = 'https://apps.apple.com/app/id6850810423'"),
    'CORBASE_SYNC_APP_STORE_URL must point directly to App Store id6850810423',
  )

  const files = walkSourceFiles(SRC_DIR)
  const hsUrlHits: string[] = []
  for (const f of files) {
    const txt = fs.readFileSync(f, 'utf8')
    if (/healthsave\.app/i.test(txt)) hsUrlHits.push(path.relative(SRC_DIR, f))
  }
  assert.deepEqual(hsUrlHits, [], `healthsave.app must not appear in frontend/src/: ${hsUrlHits.join(', ')}`)
})
