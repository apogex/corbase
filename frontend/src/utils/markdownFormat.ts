export const MAX_JOURNAL_NOTE_LENGTH = 16000

export type MarkdownAction =
  | 'bold'
  | 'italic'
  | 'h1'
  | 'h2'
  | 'h3'
  | 'link'
  | 'bullet'
  | 'ordered'
  | 'checklist'
  | 'quote'

export interface MarkdownEditResult {
  value: string
  selectionStart: number
  selectionEnd: number
}

function applyInlineWrap(
  text: string,
  selStart: number,
  selEnd: number,
  marker: string,
): MarkdownEditResult {
  const mLen = marker.length
  const selected = text.slice(selStart, selEnd)

  // Unwrap if marker immediately surrounds the selection
  if (
    selStart >= mLen &&
    text.slice(selStart - mLen, selStart) === marker &&
    text.slice(selEnd, selEnd + mLen) === marker
  ) {
    const value =
      text.slice(0, selStart - mLen) + selected + text.slice(selEnd + mLen)
    return {
      value,
      selectionStart: selStart - mLen,
      selectionEnd: selEnd - mLen,
    }
  }

  // Unwrap if selection itself includes leading and trailing markers
  if (
    selected.length >= mLen * 2 &&
    selected.startsWith(marker) &&
    selected.endsWith(marker)
  ) {
    const inner = selected.slice(mLen, selected.length - mLen)
    const value = text.slice(0, selStart) + inner + text.slice(selEnd)
    return {
      value,
      selectionStart: selStart,
      selectionEnd: selStart + inner.length,
    }
  }

  const value =
    text.slice(0, selStart) + marker + selected + marker + text.slice(selEnd)
  if (selStart === selEnd) {
    return {
      value,
      selectionStart: selStart + mLen,
      selectionEnd: selStart + mLen,
    }
  }
  return {
    value,
    selectionStart: selStart + mLen,
    selectionEnd: selEnd + mLen,
  }
}

function applyLink(
  text: string,
  selStart: number,
  selEnd: number,
): MarkdownEditResult {
  const selected = text.slice(selStart, selEnd)
  if (!selected) {
    const snippet = '[text](https://)'
    return {
      value: text.slice(0, selStart) + snippet + text.slice(selEnd),
      selectionStart: selStart + 1,
      selectionEnd: selStart + 5,
    }
  }
  if (/^https?:\/\/\S+$/i.test(selected.trim())) {
    const url = selected.trim()
    const snippet = `[link](${url})`
    return {
      value: text.slice(0, selStart) + snippet + text.slice(selEnd),
      selectionStart: selStart + 1,
      selectionEnd: selStart + 5,
    }
  }
  const snippet = `[${selected}](https://)`
  const urlStart = selStart + selected.length + 3
  return {
    value: text.slice(0, selStart) + snippet + text.slice(selEnd),
    selectionStart: urlStart,
    selectionEnd: urlStart + 8,
  }
}

function applyHeadingPrefix(
  text: string,
  selStart: number,
  selEnd: number,
  level: 1 | 2 | 3,
): MarkdownEditResult {
  const blockStart = text.lastIndexOf('\n', Math.max(0, selStart - 1)) + 1
  const nextNewline = text.indexOf('\n', selEnd)
  const blockEnd = nextNewline === -1 ? text.length : nextNewline

  const block = text.slice(blockStart, blockEnd)
  const lines = block.split('\n')

  const exactRegex = new RegExp(`^#{${level}}\\s+`)
  const anyHeadingRegex = /^#{1,6}\s+/
  const prefix = `${'#'.repeat(level)} `

  const nonEmptyLines = lines.filter((line) => line.trim().length > 0)
  const shouldRemove =
    nonEmptyLines.length > 0 && nonEmptyLines.every((line) => exactRegex.test(line))

  let firstDelta = 0
  let totalDelta = 0

  const updatedLines = lines.map((line, idx) => {
    let nextLine = line
    if (shouldRemove) {
      nextLine = line.replace(exactRegex, '')
    } else if (line.trim().length > 0 || lines.length === 1) {
      const stripped = line.replace(anyHeadingRegex, '')
      nextLine = prefix + stripped
    }
    const delta = nextLine.length - line.length
    if (idx === 0) firstDelta = delta
    totalDelta += delta
    return nextLine
  })

  const replacement = updatedLines.join('\n')
  const value = text.slice(0, blockStart) + replacement + text.slice(blockEnd)

  const nextStart = Math.max(blockStart, selStart + firstDelta)
  const nextEnd = Math.max(nextStart, selEnd + totalDelta)

  return {
    value,
    selectionStart: nextStart,
    selectionEnd: nextEnd,
  }
}

function applyLinePrefix(
  text: string,
  selStart: number,
  selEnd: number,
  kind: 'bullet' | 'ordered' | 'checklist' | 'quote',
): MarkdownEditResult {
  const blockStart = text.lastIndexOf('\n', Math.max(0, selStart - 1)) + 1
  const nextNewline = text.indexOf('\n', selEnd)
  const blockEnd = nextNewline === -1 ? text.length : nextNewline

  const block = text.slice(blockStart, blockEnd)
  const lines = block.split('\n')

  const matcher =
    kind === 'bullet'
      ? /^-\s+(?!\[[ xX]\])/
      : kind === 'ordered'
        ? /^\d+\.\s+/
        : kind === 'checklist'
          ? /^-\s+\[[ xX]\]\s+/
          : /^>\s?/

  const nonEmptyLines = lines.filter((line) => line.trim().length > 0)
  const shouldRemove =
    nonEmptyLines.length > 0 && nonEmptyLines.every((line) => matcher.test(line))

  let firstDelta = 0
  let totalDelta = 0

  const updatedLines = lines.map((line, idx) => {
    let nextLine = line
    if (shouldRemove) {
      nextLine = line.replace(matcher, '')
    } else if (line.trim().length > 0 || lines.length === 1) {
      const prefix =
        kind === 'bullet'
          ? '- '
          : kind === 'ordered'
            ? `${idx + 1}. `
            : kind === 'checklist'
              ? '- [ ] '
              : '> '
      nextLine = prefix + line
    }
    const delta = nextLine.length - line.length
    if (idx === 0) firstDelta = delta
    totalDelta += delta
    return nextLine
  })

  const replacement = updatedLines.join('\n')
  const value = text.slice(0, blockStart) + replacement + text.slice(blockEnd)

  const nextStart = Math.max(blockStart, selStart + firstDelta)
  const nextEnd = Math.max(nextStart, selEnd + totalDelta)

  return {
    value,
    selectionStart: nextStart,
    selectionEnd: nextEnd,
  }
}

/** Apply or toggle a Markdown formatting action on text and return updated text & selection. */
export function applyMarkdownAction(
  text: string,
  selectionStart: number,
  selectionEnd: number,
  action: MarkdownAction,
): MarkdownEditResult {
  const start = Math.max(0, Math.min(selectionStart, text.length))
  const end = Math.max(start, Math.min(selectionEnd, text.length))

  if (action === 'bold') return applyInlineWrap(text, start, end, '**')
  if (action === 'italic') return applyInlineWrap(text, start, end, '*')
  if (action === 'link') return applyLink(text, start, end)
  if (action === 'h1') return applyHeadingPrefix(text, start, end, 1)
  if (action === 'h2') return applyHeadingPrefix(text, start, end, 2)
  if (action === 'h3') return applyHeadingPrefix(text, start, end, 3)
  return applyLinePrefix(text, start, end, action)
}
