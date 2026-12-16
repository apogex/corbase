import { isTauri as tauriCoreIsTauri } from '@tauri-apps/api/core'
import { open as openNativeDialog } from '@tauri-apps/plugin-dialog'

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

/** Open the native OS directory picker dialog when running inside Tauri. */
export async function pickNativeDirectory(
  options?: PickDirectoryOptions,
): Promise<string | null> {
  if (!isTauri()) return null

  const selected = await openNativeDialog({
    directory: true,
    multiple: false,
    title: options?.title,
    defaultPath: options?.defaultPath,
  })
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
