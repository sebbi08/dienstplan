import { inlineText, parseHandbookMarkdown, type HandbookBlock } from './handbookMarkdown'
import { HANDBOOK_PATH, STAFF_GUIDE_ID, STAFF_GUIDE_PATH } from '#shared/domain/handbookAccess'

/**
 * The handbook (Mehr → Handbuch, for Träger and Leitung) and the short guide for the staff (Meins → Anleitung): Markdown
 * files in content/handbuch, listed in app/utils/handbookContent.ts (the table of contents, in order). This file holds
 * what the pages do with them – chapters, sections, the search and the „?“ help links of other pages – without the files
 * themselves, so the tests can feed it any text.
 */

/** One file of the handbook as the table of contents lists it. */
export interface HandbookSource {
  /** The chapter's anchor and its address on the print page (/print/handbook/<id>). */
  id: string
  /** The file name below content/handbuch. */
  file: string
  source: string
}

export interface HandbookChapter {
  id: string
  title: string
  blocks: HandbookBlock[]
}

/** A part of a chapter the search finds and the table of contents lists: the chapter's start or one of its headings. */
export interface HandbookSection {
  chapterId: string
  chapterTitle: string
  /** The anchor (the chapter's id for its start). */
  id: string
  title: string
  level: 1 | 2 | 3
  text: string
}

/** The chapter of a file: its first heading („# …“) is the title and gets the chapter's id as its anchor. */
export function buildChapter(entry: Pick<HandbookSource, 'id' | 'source'>): HandbookChapter {
  const blocks = parseHandbookMarkdown(entry.source)
  const first = blocks.findIndex(block => block.kind === 'heading' && block.level === 1)
  let title = entry.id
  if (first !== -1) {
    const heading = blocks[first] as Extract<HandbookBlock, { kind: 'heading' }>
    title = heading.text
    blocks[first] = { ...heading, id: entry.id }
  }
  return { id: entry.id, title, blocks }
}

function blockText(block: HandbookBlock): string {
  switch (block.kind) {
    case 'heading': return block.text
    case 'paragraph': return inlineText(block.inlines)
    case 'list': return block.items.map(item => inlineText(item)).join(' ')
    case 'note': return block.paragraphs.map(part => inlineText(part)).join(' ')
  }
}

/** The sections of the chapters, in order: each heading starts one, the text up to the next heading belongs to it. */
export function handbookSections(chapters: readonly HandbookChapter[]): HandbookSection[] {
  const sections: HandbookSection[] = []
  for (const chapter of chapters) {
    let current: HandbookSection | null = null
    for (const block of chapter.blocks) {
      if (block.kind === 'heading') {
        current = { chapterId: chapter.id, chapterTitle: chapter.title, id: block.id, title: block.text, level: block.level, text: '' }
        sections.push(current)
        continue
      }
      if (!current) {
        current = { chapterId: chapter.id, chapterTitle: chapter.title, id: chapter.id, title: chapter.title, level: 1, text: '' }
        sections.push(current)
      }
      current.text = current.text ? `${current.text} ${blockText(block)}` : blockText(block)
    }
  }
  return sections
}

/** Every anchor of the chapters (chapter starts and headings). */
export const handbookAnchors = (chapters: readonly HandbookChapter[]): string[] =>
  chapters.flatMap(chapter => chapter.blocks.flatMap(block => (block.kind === 'heading' ? [block.id] : [])))

/** The table of contents of one chapter: its headings „## …“. */
export const chapterToc = (chapter: HandbookChapter): { id: string; title: string }[] =>
  chapter.blocks.flatMap(block => (block.kind === 'heading' && block.level === 2 ? [{ id: block.id, title: block.text }] : []))

/** Lower case, without accents, ß as ss and „…“ quotes ignored, so „Schliesstag“ finds „Schließtag“ and „ubersicht“ „Übersicht“. */
export function searchFold(text: string): string {
  return text.toLowerCase().replace(/ß/g, 'ss').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[„“”"‚‘’']/g, '')
}

export interface HandbookHit {
  section: HandbookSection
  /** A few words around the first match, with „…“ where the text was cut. */
  snippet: string
}

const SNIPPET = 160

/**
 * Where `word` (folded) first stands in the original `text`: folded character by character, so „ß“ (two letters folded)
 * and the dropped quotes do not shift the position. -1 when it is not there.
 */
export function originalIndexOf(text: string, word: string): number {
  let folded = ''
  const origin: number[] = []
  for (let index = 0; index < text.length; index++) {
    const part = searchFold(text[index]!)
    folded += part
    for (let count = 0; count < part.length; count++) origin.push(index)
  }
  const at = folded.indexOf(word)
  return at === -1 ? -1 : origin[at]!
}

function snippetOf(text: string, word: string): string {
  const at = originalIndexOf(text, word)
  if (at === -1 || text.length <= SNIPPET) return text.length <= SNIPPET ? text : `${text.slice(0, SNIPPET).trimEnd()} …`
  const start = Math.max(0, at - 50)
  const end = Math.min(text.length, start + SNIPPET)
  return `${start > 0 ? '… ' : ''}${text.slice(start, end).trim()}${end < text.length ? ' …' : ''}`
}

/**
 * The sections that contain every word of the query (at least 2 letters each), those with all words in the title first,
 * at most `limit`. Searching „Urlaub Schließtag“ finds „Urlaub nur an Schließtagen“.
 */
export function searchHandbook(sections: readonly HandbookSection[], query: string, limit = 20): HandbookHit[] {
  const words = searchFold(query).split(/[^a-z0-9§]+/).filter(word => word.length >= 2)
  if (!words.length) return []
  const hits: { hit: HandbookHit; inTitle: boolean }[] = []
  for (const section of sections) {
    const title = searchFold(section.title)
    const all = `${title} ${searchFold(section.chapterTitle)} ${searchFold(section.text)}`
    if (!words.every(word => all.includes(word))) continue
    const inTitle = words.every(word => title.includes(word))
    const textWord = words.find(word => searchFold(section.text).includes(word)) ?? words[0]!
    hits.push({ hit: { section, snippet: snippetOf(section.text, textWord) }, inTitle })
  }
  return [...hits.filter(entry => entry.inTitle), ...hits.filter(entry => !entry.inTitle)].slice(0, limit).map(entry => entry.hit)
}

/**
 * The page of the handbook, the staff guide, and the print page (/print/handbook/<chapter>, „alle“ for the whole
 * handbook); who opens them: shared/domain/handbookAccess.ts.
 */
export { HANDBOOK_PATH, STAFF_GUIDE_ID, STAFF_GUIDE_PATH }
export const HANDBOOK_PRINT_ALL = 'alle'
export const handbookPrintPath = (chapterId: string) => `/print/handbook/${chapterId}`

/**
 * The small „?“ of a page and where it leads: a chapter or heading of the handbook (Träger and Leitung) and/or of the
 * staff guide (everyone with a linked employee, and Träger/Leitung where the handbook has nothing). The test checks
 * that every anchor exists.
 */
export const HELP_TOPICS = {
  plan: { handbook: 'dienstplan', guide: 'team-dienstplan-und-kalender' },
  templates: { handbook: 'wochen-und-tagesvorlagen' },
  coverage: { handbook: 'pflichtdienste-und-oeffnungszeiten' },
  leavePlanning: { handbook: 'urlaubsantraege-entscheiden' },
  // „Kalender & Urlaub“ → „Kalender“ without the leave planning: the Termine (calendar.edit), else the notice on
  // remaining leave (the leave overview alone).
  calendar: { handbook: 'termin-eintragen' },
  leaveNotice: { handbook: 'urlaubsanspruch-und-zusatztage' },
  closures: { handbook: 'schliesszeiten' },
  time: { handbook: 'zeiterfassung' },
  childRecord: { handbook: 'die-kinderakte' },
  childImport: { handbook: 'kinder-uebernehmen' },
  rights: { handbook: 'rechte-und-rollen-einstellen' },
  myPlan: { guide: 'mein-dienstplan-heute-und-stempeln' },
  myLeave: { guide: 'urlaub-beantragen' },
} as const satisfies Record<string, { handbook?: string; guide?: string }>
export type HelpTopic = keyof typeof HELP_TOPICS

export interface HelpViewer {
  role: string
  employeeId: number | null
}

/** Where the „?“ of `topic` leads the viewer; null when it shows nothing (the tablet, or no part for them). */
export function helpLinkTarget(topic: HelpTopic, viewer: HelpViewer): string | null {
  const target: { handbook?: string; guide?: string } = HELP_TOPICS[topic]
  if (viewer.role === 'terminal') return null
  const manager = viewer.role === 'admin' || viewer.role === 'provider'
  if (manager && target.handbook) return `${HANDBOOK_PATH}#${target.handbook}`
  if (target.guide && (manager || viewer.employeeId !== null)) return `${STAFF_GUIDE_PATH}#${target.guide}`
  return null
}

/**
 * The menu's help entries, added by the layout like „Passwort ändern“: „Handbuch“ under „Mehr“ for Träger and Leitung,
 * „Anleitung“ under „Meins“ for every account with a linked employee. Never at the tablet.
 */
export function helpMenu(viewer: HelpViewer): { handbook: boolean; guide: boolean } {
  if (viewer.role === 'terminal') return { handbook: false, guide: false }
  return { handbook: viewer.role === 'admin' || viewer.role === 'provider', guide: viewer.employeeId !== null }
}
