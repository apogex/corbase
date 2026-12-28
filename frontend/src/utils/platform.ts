import { invoke, isTauri as tauriCoreIsTauri } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { open as openNativeDialog } from '@tauri-apps/plugin-dialog'
import { openUrl } from '@tauri-apps/plugin-opener'

export const DEFAULT_WEBSITE_URL = 'https://corbase.app'
export const DEFAULT_GITHUB_URL = 'https://github.com/apogex/corbase'
export const DEFAULT_SUPPORT_URL = 'https://ko-fi.com/apogex'
export const DEFAULT_PRIVACY_URL = 'https://corbase.app/privacy/'
export const DEFAULT_PRIVACY_URL_RU = 'https://corbase.app/ru/privacy/'
export const DEFAULT_DOCS_URL = 'https://corbase.app/docs/'
export const DEFAULT_DOCS_URL_RU = 'https://corbase.app/ru/docs/'
export const DEFAULT_METHODOLOGY_URL = 'https://corbase.app/docs/methodology/'
export const DEFAULT_METHODOLOGY_URL_RU = 'https://corbase.app/ru/docs/methodology/'
export const DEFAULT_LICENSE_URL = 'https://github.com/apogex/corbase/blob/main/LICENSE'
export const CORBASE_SYNC_APP_STORE_URL = 'https://apps.apple.com/app/id6850810423'

export const IS_APPLE_OS =
  typeof navigator !== 'undefined' &&
  /mac|iphone|ipad|ipod/i.test(
    (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ||
      navigator.platform ||
      navigator.userAgent,
  )

export const MOD_KEY = IS_APPLE_OS ? '⌘' : 'Ctrl+'

export interface DesktopAppInfo {
  version: string
  platform: string
  dataDir: string
  configDir: string
  backupsDir: string
  githubUrl: string
}

export interface PickDirectoryOptions {
  title?: string
  defaultPath?: string
}

export interface SelectDirectoryOptions extends PickDirectoryOptions {
  fallbackPicker: () => void | Promise<void>
}

/** Return true when executing inside a Tauri desktop WebView. */
export function isTauri(): boolean {
  try {
    if (tauriCoreIsTauri()) return true
  } catch {
    // Ignore global access issues outside browser/webview contexts
  }
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

/** Return true when running inside the macOS Tauri desktop shell. */
export function isMacDesktop(): boolean {
  return IS_APPLE_OS && isTauri()
}

/** Query whether the native desktop window is currently in fullscreen mode (false on web). */
export async function getWindowIsFullscreen(): Promise<boolean> {
  if (!isTauri()) return false
  try {
    return await getCurrentWindow().isFullscreen()
  } catch {
    return false
  }
}

/** Subscribe to native desktop window fullscreen transitions (no-op in web mode). */
export async function subscribeWindowFullscreen(
  onChange: (fullscreen: boolean) => void,
): Promise<() => void> {
  if (!isTauri()) {
    return () => {}
  }
  const win = getCurrentWindow()
  let active = true
  let lastState: boolean | null = null
  let seq = 0
  let debounceTimer: ReturnType<typeof setTimeout> | null = null

  const sync = async () => {
    const reqId = ++seq
    try {
      const fs = await win.isFullscreen()
      if (!active || reqId !== seq) return
      if (fs !== lastState) {
        lastState = fs
        onChange(fs)
      }
    } catch {
      // ignore transient window query errors
    }
  }

  const scheduleSync = () => {
    if (!active) return
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer)
    }
    debounceTimer = setTimeout(() => {
      debounceTimer = null
      void sync()
    }, 60)
  }

  let unlisten: () => void
  try {
    unlisten = await win.onResized(() => {
      scheduleSync()
    })
  } catch (err) {
    active = false
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer)
      debounceTimer = null
    }
    throw err
  }

  void sync()

  return () => {
    active = false
    seq += 1
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer)
      debounceTimer = null
    }
    unlisten()
  }
}

/** Open the native OS directory picker dialog when running inside Tauri. */
export async function pickNativeDirectory(
  options?: PickDirectoryOptions,
): Promise<string | null> {
  if (!isTauri()) return null

  const payload: { directory: true; multiple: false; title?: string; defaultPath?: string } = {
    directory: true,
    multiple: false,
  }
  const title = options?.title?.trim()
  if (title) payload.title = title
  const defaultPath = options?.defaultPath?.trim()
  if (defaultPath) payload.defaultPath = defaultPath

  const selected = await openNativeDialog(payload)
  if (Array.isArray(selected)) {
    return selected[0] ?? null
  }
  return selected ?? null
}

/**
 * Pick a directory using the native OS dialog in Tauri, or trigger the
 * existing web UI folder picker as a browser fallback.
 */
export async function selectDirectory(
  options: SelectDirectoryOptions,
): Promise<string | null> {
  if (isTauri()) {
    return pickNativeDirectory({
      title: options.title,
      defaultPath: options.defaultPath,
    })
  }
  await options.fallbackPicker()
  return null
}

/** Fetch desktop application version and native data/backups directories. */
export async function getDesktopAppInfo(): Promise<DesktopAppInfo> {
  if (!isTauri()) {
    return {
      version: '2.1.1',
      platform: 'web',
      dataDir: '',
      configDir: '',
      backupsDir: '',
      githubUrl: DEFAULT_GITHUB_URL,
    }
  }
  return invoke<DesktopAppInfo>('get_app_info')
}

/** Open the Corbase data directory (or a safe subfolder) in the OS file manager. */
export async function openDataFolder(
  subfolder?: 'backups' | 'config' | 'inbox',
): Promise<string | null> {
  if (!isTauri()) return null
  return invoke<string>('open_data_folder', { subfolder: subfolder ?? null })
}

/** Open bundled THIRD_PARTY_LICENSES.txt in the OS default text viewer (falls back to license URL on web). */
export async function openThirdPartyLicenses(): Promise<void> {
  if (isTauri()) {
    await invoke<string>('open_third_party_licenses')
    return
  }
  await openExternalUrl(DEFAULT_LICENSE_URL)
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]'])

/** Open an external https URL (or loopback http URL) using Tauri's opener plugin in desktop mode or window.open in web mode. */
export async function openExternalUrl(url: string): Promise<void> {
  const parsed = new URL(url)
  const isHttps = parsed.protocol === 'https:'
  const isLoopbackHttp = parsed.protocol === 'http:' && LOOPBACK_HOSTS.has(parsed.hostname)
  if (!isHttps && !isLoopbackHttp) {
    throw new Error(`Blocked unsupported URL scheme: ${parsed.protocol}`)
  }
  const safeUrl = parsed.toString()
  if (isTauri()) {
    await openUrl(safeUrl)
    return
  }
  if (typeof window !== 'undefined') {
    window.open(safeUrl, '_blank', 'noopener,noreferrer')
  }
}

/** Subscribe to the native macOS "About Corbase" menu event when running in Tauri. */
export async function subscribeAboutMenu(onOpen: () => void): Promise<() => void> {
  if (!isTauri()) {
    return () => {}
  }
  return listen('open-about', () => {
    onOpen()
  })
}

/** Subscribe to the native macOS "Settings..." menu event when running in Tauri. */
export async function subscribeSettingsMenu(onOpen: () => void): Promise<() => void> {
  if (!isTauri()) {
    return () => {}
  }
  return listen('open-settings', () => {
    onOpen()
  })
}

/** Fetch current desktop WebView zoom factor (1.0 = 100%). */
export async function getUiZoom(): Promise<number | null> {
  if (!isTauri()) return null
  return invoke<number>('get_ui_zoom')
}

/** Set desktop WebView zoom factor and persist the preference. */
export async function setUiZoom(zoom: number): Promise<number | null> {
  if (!isTauri()) return null
  return invoke<number>('set_ui_zoom', { zoom })
}

/** Increase desktop WebView zoom by one step and persist the preference. */
export async function zoomIn(): Promise<number | null> {
  if (!isTauri()) return null
  return invoke<number>('zoom_in')
}

/** Decrease desktop WebView zoom by one step and persist the preference. */
export async function zoomOut(): Promise<number | null> {
  if (!isTauri()) return null
  return invoke<number>('zoom_out')
}

/** Reset desktop WebView zoom to 100% (1.0) and persist the preference. */
export async function zoomReset(): Promise<number | null> {
  if (!isTauri()) return null
  return invoke<number>('zoom_reset')
}

/** Subscribe to desktop WebView zoom updates emitted by native menus or commands. */
export async function subscribeZoomChanged(
  onChange: (zoom: number) => void,
): Promise<() => void> {
  if (!isTauri()) {
    return () => {}
  }
  return listen<number>('zoom-changed', (event) => {
    if (typeof event.payload === 'number' && Number.isFinite(event.payload)) {
      onChange(event.payload)
    }
  })
}

/** Sync native desktop window theme and initial background color when running inside Tauri. */
export async function setWindowTheme(theme: 'system' | 'dark' | 'light'): Promise<void> {
  if (!isTauri()) return
  try {
    await invoke('set_window_theme', { theme })
  } catch {
    // ignore native window theme errors outside desktop shell
  }
}

export type DesktopWindowMode =
  | 'hidden'
  | 'wizard-prepare'
  | 'wizard'
  | 'main'
  | 'main-maximized'

/** Switch native desktop window presentation (standalone wizard, main, or maximized main). */
export async function setWindowMode(mode: DesktopWindowMode): Promise<void> {
  if (!isTauri()) return
  try {
    await invoke('set_window_mode', { mode })
  } catch {
    // ignore native window mode errors outside desktop shell
  }
}

/** Resize the standalone onboarding wizard window to fit its measured content height. */
export async function fitWizardHeight(
  height: number,
  recenter = false,
  reveal = false,
): Promise<void> {
  if (!isTauri()) return
  try {
    await invoke('fit_wizard_height', { height, recenter, reveal })
  } catch {
    // ignore native resize errors outside desktop shell
  }
}

export type NativeDragDropEvent =
  | { type: 'enter'; paths: string[] }
  | { type: 'over' }
  | { type: 'drop'; paths: string[] }
  | { type: 'leave' }

/** Subscribe to native Tauri WebView file drag-and-drop events (no-op in web mode). */
export async function subscribeFileDrop(
  onEvent: (ev: NativeDragDropEvent) => void,
): Promise<() => void> {
  if (!isTauri()) {
    return () => {}
  }
  return getCurrentWebview().onDragDropEvent((event) => {
    const payload = event.payload
    if (payload.type === 'enter') {
      onEvent({ type: 'enter', paths: payload.paths })
    } else if (payload.type === 'over') {
      onEvent({ type: 'over' })
    } else if (payload.type === 'drop') {
      onEvent({ type: 'drop', paths: payload.paths })
    } else {
      onEvent({ type: 'leave' })
    }
  })
}

export interface UpdateCheckResult {
  status: 'up_to_date' | 'available'
  currentVersion: string
  latestVersion: string | null
  releaseNotes: string | null
  publishedAt: string | null
  releaseUrl: string
  canAutoInstall: boolean
  manualReason: 'readonly_bundle' | 'linux_package' | string | null
}

export interface UpdateProgressEvent {
  phase: 'downloading' | 'installing' | 'relaunching'
  downloaded: number
  total: number | null
}

/** Check GitHub Releases for a signed Corbase update (no-op returning null in web mode). */
export async function checkForUpdate(): Promise<UpdateCheckResult | null> {
  if (!isTauri()) {
    return null
  }
  return invoke<UpdateCheckResult>('check_for_update')
}

/** Download, verify signature, install the pending update, stop sidecar, and relaunch (no-op in web mode). */
export async function installUpdate(): Promise<void> {
  if (!isTauri()) {
    return
  }
  await invoke('install_update')
}

/** Subscribe to updater download/install progress events (no-op in web mode). */
export async function subscribeUpdateProgress(
  onProgress: (ev: UpdateProgressEvent) => void,
): Promise<() => void> {
  if (!isTauri()) {
    return () => {}
  }
  return listen<UpdateProgressEvent>('update-download-progress', (event) => {
    if (event.payload) {
      onProgress(event.payload)
    }
  })
}

/** Subscribe to the native macOS "Check for Updates..." menu event when running in Tauri. */
export async function subscribeCheckUpdatesMenu(onCheck: () => void): Promise<() => void> {
  if (!isTauri()) {
    return () => {}
  }
  return listen('check-updates', () => {
    onCheck()
  })
}
