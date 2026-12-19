import type { AnchorHTMLAttributes, MouseEvent } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'

import { openExternalUrl } from '../../utils/platform'

const REMARK_PLUGINS = [remarkGfm]

function isExternalHttpUrl(href: string | undefined): href is string {
  if (!href) return false
  try {
    const parsed = new URL(href, window.location.href)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
  } catch {
    return false
  }
}

function SafeLink({ href, children, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement>) {
  const external = isExternalHttpUrl(href)
  const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
    // Never let markdown links navigate the app webview away from Corbase.
    event.preventDefault()
    event.stopPropagation()
    if (external) {
      void openExternalUrl(new URL(href, window.location.href).toString()).catch(() => {})
    }
  }
  return (
    <a
      {...rest}
      href={external ? href : undefined}
      onClick={onClick}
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
