import type { AnchorHTMLAttributes, MouseEvent } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'

import { openExternalUrl } from '../../utils/platform'

const REMARK_PLUGINS = [remarkGfm]

function parseExternalHttpUrl(href: string | undefined): string | null {
  if (!href) return null
  try {
    const parsed = new URL(href)
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString()
    }
    return null
  } catch {
    return null
  }
}

function SafeLink({ href, children, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement>) {
  const safeUrl = parseExternalHttpUrl(href)
  const openSafe = (event: MouseEvent<HTMLAnchorElement>) => {
    // Never let markdown links navigate the app webview away from Corbase.
    event.preventDefault()
    event.stopPropagation()
    if (safeUrl) {
      void openExternalUrl(safeUrl).catch(() => {})
    }
  }
  return (
    <a
      {...rest}
      href={safeUrl ?? undefined}
      title={safeUrl ?? rest.title}
      onClick={openSafe}
      onAuxClick={openSafe}
      target="_blank"
      rel="noopener noreferrer"
    >
      {children}
    </a>
  )
}

const COMPONENTS: Components = {
  a: ({ node: _node, ...props }) => <SafeLink {...props} />,
  // Remote images are blocked by CSP anyway; render alt text instead of a broken image.
  img: ({ alt }) => (alt ? <span>{alt}</span> : null),
}

/**
 * Markdown renderer for user notes and AI output: GFM, no raw HTML,
 * links open in the system browser instead of navigating the webview.
 */
export function SafeMarkdown({ children }: { children: string }) {
  return (
    <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={COMPONENTS}>
      {children}
    </ReactMarkdown>
  )
}
