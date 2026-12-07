/**
 * A tiny reader for the handbook's Markdown files (content/handbuch/*.md): only the few things the handbook uses –
 * headings (#, ##, ###), paragraphs, lists (- and 1.), bold (**…**), links ([Text](/pfad) or [Text](#anker)) and notes
 * (lines starting with „>“). It returns plain data that the page renders with ordinary Vue templates, never as HTML:
 * whatever a file contains (<script>, HTML tags, other link targets) shows as text, so nothing can be injected.
 */

export type HandbookInline =
  | { kind: 'text'; text: string }
  | { kind: 'strong'; children: HandbookInline[] }
  | { kind: 'link'; href: string; children: HandbookInline[] }

/** A note box: „Tipp“ (the default), „Achtung“ or „Nur Träger“, by the bold word it starts with. */
export type NoteTone = 'tip' | 'warning' | 'provider'

export type HandbookBlock =
  | { kind: 'heading'; level: 1 | 2 | 3; id: string; text: string }
  | { kind: 'paragraph'; inlines: HandbookInline[] }
  | { kind: 'list'; ordered: boolean; items: HandbookInline[][] }
  | { kind: 'note'; tone: NoteTone; paragraphs: HandbookInline[][] }

/**
 * The anchor of a heading: lower case, umlauts written out (ä → ae, ß → ss), everything else but letters and digits a
 * dash – „Urlaub nur an Schließtagen“ → „urlaub-nur-an-schliesstagen“. A heading may set its own with „{#anker}“ at the
 * end.
 */
export function handbookSlug(text: string): string {
  return text.toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/** Links lead only inside the app: an anchor („#…“) or an address of the app („/…“, not „//…“). */
export function safeHandbookHref(href: string): string | null {
  const target = href.trim()
  if (/^#[\w-]+$/.test(target)) return target
  if (/^\/(?!\/)[\w\-/]*(?:#[\w-]+)?$/.test(target)) return target
  return null
}

/** The inline parts of one paragraph, list item or note line: bold and links, everything else text. */
export function parseInlines(source: string, inLink = false, inStrong = false): HandbookInline[] {
  const result: HandbookInline[] = []
  let text = ''
  const flush = () => {
    if (text) result.push({ kind: 'text', text })
    text = ''
  }
  let index = 0
  while (index < source.length) {
    if (!inStrong && source.startsWith('**', index)) {
      const end = source.indexOf('**', index + 2)
      if (end > index + 2) {
        flush()
        result.push({ kind: 'strong', children: parseInlines(source.slice(index + 2, end), inLink, true) })
        index = end + 2
        continue
      }
    }
    if (!inLink && source[index] === '[') {
      const close = source.indexOf('](', index + 1)
      const end = close === -1 ? -1 : source.indexOf(')', close + 2)
      if (close > index + 1 && end !== -1) {
        const label = source.slice(index + 1, close)
        const href = safeHandbookHref(source.slice(close + 2, end))
        flush()
        // An unsafe target keeps only its text: the reader sees the words, nothing leads outside the app.
        if (href) result.push({ kind: 'link', href, children: parseInlines(label, true, inStrong) })
        else result.push(...parseInlines(label, true, inStrong))
        index = end + 1
        continue
      }
    }
    text += source[index]
    index += 1
  }
  flush()
  return result
}

/** The plain text of inline parts (for the search and the table of contents). */
export function inlineText(inlines: readonly HandbookInline[]): string {
  return inlines.map(part => (part.kind === 'text' ? part.text : inlineText(part.children))).join('')
}

const LIST_ITEM = /^(\s*)(?:([-*])|(\d+)\.)\s+(.*)$/

function noteTone(first: string): NoteTone {
  if (/^\*\*Achtung/i.test(first)) return 'warning'
  if (/^\*\*Nur Träger/i.test(first)) return 'provider'
  return 'tip'
}

/** The blocks of a Markdown file, in order. */
export function parseHandbookMarkdown(source: string): HandbookBlock[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n')
  const blocks: HandbookBlock[] = []
  let index = 0
  while (index < lines.length) {
    const line = lines[index]!
    if (!line.trim()) {
      index += 1
      continue
    }
    const heading = /^(#{1,3})\s+(.+?)\s*$/.exec(line)
    if (heading) {
      const own = /^(.*?)\s*\{#([a-z0-9-]+)\}$/.exec(heading[2]!)
      const text = own ? own[1]! : heading[2]!
      blocks.push({ kind: 'heading', level: heading[1]!.length as 1 | 2 | 3, id: own ? own[2]! : handbookSlug(text), text })
      index += 1
      continue
    }
    if (line.startsWith('>')) {
      const paragraphs: string[][] = [[]]
      while (index < lines.length && lines[index]!.startsWith('>')) {
        const content = lines[index]!.replace(/^>\s?/, '')
        if (content.trim()) paragraphs.at(-1)!.push(content.trim())
        else if (paragraphs.at(-1)!.length) paragraphs.push([])
        index += 1
      }
      const texts = paragraphs.filter(part => part.length).map(part => part.join(' '))
      blocks.push({ kind: 'note', tone: noteTone(texts[0] ?? ''), paragraphs: texts.map(text => parseInlines(text)) })
      continue
    }
    const item = LIST_ITEM.exec(line)
    if (item) {
      const ordered = item[3] !== undefined
      const items: string[] = []
      while (index < lines.length) {
        const current = lines[index]!
        const next = LIST_ITEM.exec(current)
        if (next && (next[3] !== undefined) === ordered) items.push(next[4]!.trim())
        else if (current.trim() && /^\s+/.test(current) && items.length) items[items.length - 1] += ` ${current.trim()}`
        else break
        index += 1
      }
      blocks.push({ kind: 'list', ordered, items: items.map(text => parseInlines(text)) })
      continue
    }
    const paragraph: string[] = []
    while (index < lines.length) {
      const current = lines[index]!
      if (!current.trim() || /^#{1,3}\s/.test(current) || current.startsWith('>') || LIST_ITEM.test(current)) break
      paragraph.push(current.trim())
      index += 1
    }
    blocks.push({ kind: 'paragraph', inlines: parseInlines(paragraph.join(' ')) })
  }
  return blocks
}
