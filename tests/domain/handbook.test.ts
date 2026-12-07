import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { describe, expect, it } from 'vitest'
import { handbookPageAccess, handbookPagePath, normalizeHandbookPath } from '../../shared/domain/handbookAccess'
import { de } from '../../app/locales/de'
import {
  buildChapter, chapterToc, handbookAnchors, handbookSections, helpLinkTarget, helpMenu, HELP_TOPICS, originalIndexOf, searchFold, searchHandbook,
  type HandbookChapter, type HelpTopic,
} from '../../app/utils/handbook'
import { HANDBOOK_CHAPTERS, STAFF_GUIDE } from '../../app/utils/handbookContent'
import {
  handbookSlug, inlineText, parseHandbookMarkdown, parseInlines, safeHandbookHref, type HandbookBlock, type HandbookInline,
} from '../../app/utils/handbookMarkdown'
import { navMenu, type NavViewer } from '../../app/utils/navMenu'
import { CHILDREN_TABS } from '../../app/utils/childrenAreas'
import { AREA_SECTIONS, SETTINGS_AREAS } from '../../app/utils/settingsAreas'
import { effectivePermissions } from '../../shared/domain/permissionBundles'
import type { Role } from '../../shared/types/api'

/**
 * The handbook (Mehr → Handbuch) and the staff guide (Meins → Anleitung): the Markdown reader renders no HTML, every
 * chapter file is in the table of contents, every „?“ and every link leads to an anchor that exists, the search finds
 * what it should, and the menu paths the texts quote („Einstellungen → Dienstplan → Pflichtdienste“) exist in the app.
 */

const CONTENT_DIR = join(process.cwd(), 'content', 'handbuch')
const chapters = HANDBOOK_CHAPTERS.map(buildChapter)
const guide = buildChapter(STAFF_GUIDE)
const handbookIds = handbookAnchors(chapters)
const guideIds = handbookAnchors([guide])

function inlinesOf(blocks: readonly HandbookBlock[]): HandbookInline[][] {
  return blocks.flatMap((block) => {
    if (block.kind === 'paragraph') return [block.inlines]
    if (block.kind === 'list') return block.items
    if (block.kind === 'note') return block.paragraphs
    return []
  })
}
function walk(parts: readonly HandbookInline[], visit: (part: HandbookInline) => void) {
  for (const part of parts) {
    visit(part)
    if (part.kind !== 'text') walk(part.children, visit)
  }
}
const linksOf = (chapter: HandbookChapter) => {
  const links: string[] = []
  for (const parts of inlinesOf(chapter.blocks)) walk(parts, part => part.kind === 'link' && links.push(part.href))
  return links
}
const boldOf = (chapter: HandbookChapter) => {
  const bold: string[] = []
  for (const parts of inlinesOf(chapter.blocks)) walk(parts, part => part.kind === 'strong' && bold.push(inlineText(part.children)))
  return bold
}

describe('the handbook\'s Markdown reader', () => {
  it('reads headings, paragraphs, lists, notes, bold and links', () => {
    const blocks = parseHandbookMarkdown([
      '# Kapitel Eins', '', 'Ein **fetter** Satz mit [Link](#ziel)', 'über zwei Zeilen.', '',
      '## Urlaub nur an Schließtagen', '- erster Punkt', '  geht weiter', '- zweiter', '',
      '1. Schritt eins', '2. Schritt zwei', '', '> **Achtung:** Vorsicht', '>', '> zweiter Absatz', '',
      '> **Nur Träger:** Einstellungen', '', '> Ein Tipp', '', '### Eigene Marke {#marke}',
    ].join('\n'))
    expect(blocks.map(block => block.kind)).toEqual(['heading', 'paragraph', 'heading', 'list', 'list', 'note', 'note', 'note', 'heading'])
    expect(blocks[0]).toEqual({ kind: 'heading', level: 1, id: 'kapitel-eins', text: 'Kapitel Eins' })
    expect(blocks[1]).toEqual({
      kind: 'paragraph',
      inlines: [
        { kind: 'text', text: 'Ein ' }, { kind: 'strong', children: [{ kind: 'text', text: 'fetter' }] },
        { kind: 'text', text: ' Satz mit ' }, { kind: 'link', href: '#ziel', children: [{ kind: 'text', text: 'Link' }] },
        { kind: 'text', text: ' über zwei Zeilen.' },
      ],
    })
    expect(blocks[2]).toMatchObject({ level: 2, id: 'urlaub-nur-an-schliesstagen' })
    expect(blocks[3]).toMatchObject({ ordered: false, items: [[{ kind: 'text', text: 'erster Punkt geht weiter' }], [{ kind: 'text', text: 'zweiter' }]] })
    expect(blocks[4]).toMatchObject({ ordered: true })
    expect(blocks.filter(block => block.kind === 'note').map(block => block.kind === 'note' && [block.tone, block.paragraphs.length]))
      .toEqual([['warning', 2], ['provider', 1], ['tip', 1]])
    expect(blocks[8]).toMatchObject({ level: 3, id: 'marke', text: 'Eigene Marke' })
  })

  it('keeps HTML as plain text and links only inside the app (anchors and app addresses)', () => {
    const parts = parseInlines('<script>alert(1)</script> <b>x</b> [a](javascript:alert(1)) [b](https://example.com) [c](//evil.example) [d](/my/guide#urlaub-beantragen)')
    // The target ends at the first „)“: the rest of „alert(1))“ stays text, nothing leads anywhere.
    expect(inlineText(parts)).toBe('<script>alert(1)</script> <b>x</b> a) b c d')
    const links: string[] = []
    walk(parts, part => part.kind === 'link' && links.push(part.href))
    expect(links).toEqual(['/my/guide#urlaub-beantragen'])
    expect(safeHandbookHref('#x" onclick="y')).toBeNull()
    expect(safeHandbookHref('/handbook#dienstplan')).toBe('/handbook#dienstplan')
    const blocks = parseHandbookMarkdown('# <img src=x onerror=alert(1)>\n\n<div>Text</div>')
    expect(blocks[0]).toMatchObject({ kind: 'heading', text: '<img src=x onerror=alert(1)>', id: 'img-src-x-onerror-alert-1' })
    expect(blocks[1]).toEqual({ kind: 'paragraph', inlines: [{ kind: 'text', text: '<div>Text</div>' }] })
  })

  it('renders through Vue templates only (no v-html anywhere in the handbook components and pages)', () => {
    const files = ['app/components/handbook/HandbookContent.vue', 'app/components/handbook/HandbookInlines.vue', 'app/components/handbook/HandbookToc.vue',
      'app/pages/handbook.vue', 'app/pages/my/guide.vue', 'app/pages/print/handbook/[chapter].vue']
    for (const file of files) expect(readFileSync(join(process.cwd(), file), 'utf8'), file).not.toMatch(/v-html|\.innerHTML\b/)
  })

  it('makes anchors from headings with umlauts written out', () => {
    expect(handbookSlug('Öffnungszeiten eintragen')).toBe('oeffnungszeiten-eintragen')
    expect(handbookSlug('Mein Dienstplan: „Heute“ und Stempeln')).toBe('mein-dienstplan-heute-und-stempeln')
    expect(handbookSlug('Meldepflichtige Krankheit (§ 34 IfSG)')).toBe('meldepflichtige-krankheit-34-ifsg')
  })
})

describe('the handbook\'s files', () => {
  it('lists every chapter file of content/handbuch in the table of contents, the staff guide on its own', () => {
    const files = readdirSync(CONTENT_DIR).filter(file => file.endsWith('.md')).sort()
    expect([...HANDBOOK_CHAPTERS.map(chapter => chapter.file), STAFF_GUIDE.file].sort()).toEqual(files)
    for (const entry of [...HANDBOOK_CHAPTERS, STAFF_GUIDE]) {
      expect(entry.source.replace(/\r\n/g, '\n'), entry.file).toBe(readFileSync(join(CONTENT_DIR, entry.file), 'utf8').replace(/\r\n/g, '\n'))
    }
    // The files stay in their order (01-, 02- …), so the table of contents reads like the folder.
    expect(HANDBOOK_CHAPTERS.map(chapter => chapter.file)).toEqual([...HANDBOOK_CHAPTERS.map(chapter => chapter.file)].sort())
  })

  it('starts every chapter with its title and gives every heading its own anchor', () => {
    for (const chapter of [...chapters, guide]) {
      expect(chapter.blocks[0], chapter.id).toMatchObject({ kind: 'heading', level: 1, id: chapter.id })
      expect(chapterToc(chapter).length, chapter.id).toBeGreaterThan(2)
    }
    expect(new Set(handbookIds).size).toBe(handbookIds.length)
    expect(new Set(guideIds).size).toBe(guideIds.length)
  })

  it('links only to anchors that exist and to pages of the app', () => {
    const pagesDir = join(process.cwd(), 'app', 'pages')
    const pages = (readdirSync(pagesDir, { recursive: true }) as string[]).filter(file => file.endsWith('.vue'))
      .map(file => `/${relative(pagesDir, join(pagesDir, file)).split(sep).join('/').replace(/\.vue$/, '').replace(/(^|\/)index$/, '')}`)
    for (const [chapter, ids] of [...chapters.map(item => [item, handbookIds] as const), [guide, guideIds] as const]) {
      for (const href of linksOf(chapter)) {
        const [path, hash] = href.split('#') as [string, string | undefined]
        if (!path) expect(ids, `${chapter.id}: ${href}`).toContain(hash)
        else {
          expect(pages, `${chapter.id}: ${href}`).toContain(path)
          if (hash) expect(path === '/my/guide' ? guideIds : handbookIds, href).toContain(hash)
        }
      }
    }
  })

  it('stays plain: no code, no internal names, no raw HTML in the texts', () => {
    for (const entry of [...HANDBOOK_CHAPTERS, STAFF_GUIDE]) {
      expect(entry.source, entry.file).not.toMatch(/`|<[a-z/]|\/api\/|\.ts\b|\.vue\b/i)
      // The reader knows no nested lists: an indented item would run into the line above it.
      expect(entry.source, entry.file).not.toMatch(/^ +(?:[-*]|\d+\.) /m)
    }
  })
})

describe('the pages\' own guard (defence in depth)', () => {
  it('is declared by the handbook, the staff guide and the print page, each with its kind', () => {
    const pages: [string, string][] = [['app/pages/handbook.vue', 'handbook'], ['app/pages/my/guide.vue', 'guide'],
      ['app/pages/print/handbook/[chapter].vue', 'print']]
    for (const [file, kind] of pages) {
      expect(readFileSync(join(process.cwd(), file), 'utf8'), file).toMatch(new RegExp(`definePageMeta\\(\\{[^}]*handbook: '${kind}', middleware: 'handbook'`))
    }
    expect(readFileSync(join(process.cwd(), 'app/middleware/handbook.ts'), 'utf8')).toContain('handbookPageAccess(handbookPagePath(')
  })

  it('judges the matched page by its canonical address, the print page by its chapter in lower case', () => {
    expect(handbookPagePath('handbook')).toBe('/handbook')
    expect(handbookPagePath('guide')).toBe('/my/guide')
    expect(handbookPagePath('print', 'Mitarbeitende')).toBe('/print/handbook/mitarbeitende')
    expect(handbookPagePath('print', ['KINDER'])).toBe('/print/handbook/kinder')
    expect(handbookPagePath('print', undefined)).toBe('/print/handbook/alle')
    const observer = { role: 'observer', employeeId: 4 }
    expect(handbookPageAccess(handbookPagePath('print', 'Mitarbeitende'), observer)).toBe(true)
    expect(handbookPageAccess(handbookPagePath('print', 'Alle'), observer)).toBe(false)
    expect(handbookPageAccess(handbookPagePath('handbook'), { role: 'terminal', employeeId: null })).toBe(false)
    expect(normalizeHandbookPath('/Print//Handbook/ALLE/?x=1#y')).toBe('/print/handbook/alle')
    expect(normalizeHandbookPath('/%zz')).toBe('/%zz')
    expect(normalizeHandbookPath('/')).toBe('/')
  })
})

describe('the help links („?“)', () => {
  it('lead to anchors that exist: the handbook\'s for Träger and Leitung, the staff guide\'s for the staff', () => {
    for (const [topic, target] of Object.entries(HELP_TOPICS) as [HelpTopic, { handbook?: string; guide?: string }][]) {
      if (target.handbook) expect(handbookIds, topic).toContain(target.handbook)
      if (target.guide) expect(guideIds, topic).toContain(target.guide)
    }
  })

  it('are used by the key pages with known topics, and every topic by a page', () => {
    const appDir = join(process.cwd(), 'app')
    const files = (readdirSync(appDir, { recursive: true }) as string[]).filter(file => file.endsWith('.vue'))
    const used = files.flatMap(file => [...readFileSync(join(appDir, file), 'utf8').matchAll(/<HelpLink\s+topic="(\w+)"/g)].map(match => match[1]!))
    for (const topic of used) expect(Object.keys(HELP_TOPICS), topic).toContain(topic)
    expect([...new Set(used)].sort()).toEqual(Object.keys(HELP_TOPICS).sort())
  })

  it('show the handbook to Träger and Leitung, the staff guide to accounts with a linked employee, nothing at the tablet', () => {
    expect(helpLinkTarget('plan', { role: 'provider', employeeId: null })).toBe('/handbook#dienstplan')
    expect(helpLinkTarget('rights', { role: 'admin', employeeId: 3 })).toBe('/handbook#rechte-und-rollen-einstellen')
    expect(helpLinkTarget('plan', { role: 'observer', employeeId: 3 })).toBe('/my/guide#team-dienstplan-und-kalender')
    expect(helpLinkTarget('plan', { role: 'observer', employeeId: null })).toBeNull()
    expect(helpLinkTarget('time', { role: 'group_lead', employeeId: 3 })).toBeNull()
    expect(helpLinkTarget('myPlan', { role: 'admin', employeeId: 3 })).toBe('/my/guide#mein-dienstplan-heute-und-stempeln')
    for (const topic of Object.keys(HELP_TOPICS) as HelpTopic[]) expect(helpLinkTarget(topic, { role: 'terminal', employeeId: null })).toBeNull()
  })

  it('add „Handbuch“ for Träger and Leitung and „Anleitung“ for a linked employee to the menu, never at the tablet', () => {
    expect(helpMenu({ role: 'provider', employeeId: null })).toEqual({ handbook: true, guide: false })
    expect(helpMenu({ role: 'admin', employeeId: 2 })).toEqual({ handbook: true, guide: true })
    expect(helpMenu({ role: 'observer', employeeId: 2 })).toEqual({ handbook: false, guide: true })
    expect(helpMenu({ role: 'group_lead', employeeId: 2 })).toEqual({ handbook: false, guide: true })
    expect(helpMenu({ role: 'terminal', employeeId: null })).toEqual({ handbook: false, guide: false })
    expect([de.nav.handbook, de.nav.guide]).toEqual(['Handbuch', 'Anleitung'])
  })
})

describe('the handbook\'s search', () => {
  const sections = handbookSections(chapters)

  it('finds sections by every word, ignoring case, umlauts, ß and quotes, title hits first', () => {
    const hits = searchHandbook(sections, 'urlaub schliesstag')
    expect(hits[0]!.section.id).toBe('urlaub-nur-an-schliesstagen')
    expect(searchHandbook(sections, 'Gelesen verstanden').map(hit => hit.section.id)).toContain('wissen-mit-gelesen-und-verstanden')
    expect(searchHandbook(sections, 'PIN').length).toBeGreaterThan(0)
    expect(searchHandbook(sections, 'x')).toEqual([])
    expect(searchHandbook(sections, 'gibtesnichtimhandbuch')).toEqual([])
    expect(searchHandbook(sections, 'e', 5)).toEqual([])
    expect(searchHandbook(sections, 'die', 3)).toHaveLength(3)
    expect(searchFold('„Übersicht“ Schließtag')).toBe('ubersicht schliesstag')
  })

  it('gives a short snippet around the match', () => {
    const synthetic = handbookSections([buildChapter({ id: 'k', source: `# K\n\n## Teil\n\n${'Füllwort '.repeat(40)}Zielwort am Ende ${'mehr '.repeat(30)}` })])
    const [hit] = searchHandbook(synthetic, 'zielwort')
    expect(hit!.section).toMatchObject({ chapterId: 'k', id: 'teil', title: 'Teil' })
    expect(hit!.snippet.startsWith('… ')).toBe(true)
    expect(hit!.snippet.endsWith(' …')).toBe(true)
    expect(hit!.snippet).toContain('Zielwort')
    expect(hit!.snippet.length).toBeLessThan(180)
  })

  it('finds the match in the original text, also after many „ß“ and quotes (no drift)', () => {
    const before = '„Straße“ „Maß“ „Fuß“ '.repeat(30)
    const text = `${before}Zielwort danach ${'mehr '.repeat(30)}`
    expect(originalIndexOf(text, 'zielwort')).toBe(before.length)
    expect(originalIndexOf('Größe', 'grosse')).toBe(0)
    expect(originalIndexOf('Größe', 'nichts')).toBe(-1)
    const [hit] = searchHandbook(handbookSections([buildChapter({ id: 'k', source: `# K\n\n## Teil\n\n${text}` })]), 'zielwort')
    expect(hit!.snippet).toContain('Zielwort')
  })
})

/** The labels of the menu for the roles the handbook speaks to (without counts). */
function viewer(role: Role): NavViewer {
  const permissions = effectivePermissions({ role })
  return { role, can: key => permissions.has(key), employeeId: 9, isPlanner: true, openCount: 0, unread: 0, today: { year: 2026, month: 12 }, staffContacts: true }
}
const menus = (['provider', 'admin', 'group_lead', 'observer'] as const).map(role => navMenu(viewer(role)))
const labels = (pick: (menu: ReturnType<typeof navMenu>) => { label: string }[]) => new Set(menus.flatMap(menu => pick(menu).map(entry => entry.label)))
const MAIN = labels(menu => [...menu.main, ...menu.more, ...menu.mine])
const MORE = labels(menu => menu.more)
const MINE = labels(menu => menu.mine)
const CHILD_AREAS = new Set([de.children.areas.today, de.children.areas.children, de.children.areas.planning])
/**
 * The tabs of the page Kinder, read from its TAB_LABELS (app/pages/children/index.vue: `key: de.a.b`, resolved here), so
 * a renamed or new tab cannot drift from what the test accepts.
 */
const TAB_LABEL_REFS: [key: string, label: string][] = (() => {
  const page = readFileSync(join(process.cwd(), 'app', 'pages', 'children', 'index.vue'), 'utf8')
  const start = page.indexOf('const TAB_LABELS')
  const block = page.slice(start, page.indexOf('}', start))
  return [...block.matchAll(/\b(\w+): de\.([\w.]+)/g)].map(([, key, ref]) => [key!, ref!.split('.').reduce<unknown>(
    (node, part) => (node as Record<string, unknown>)[part], de) as string])
})()
const CHILD_TABS = new Set(TAB_LABEL_REFS.map(([, label]) => label))

/**
 * What is wrong with a quoted menu path („A → B → C“), or null when it exists in the app. The settings sit under „Mehr“
 * for Träger and Leitung, so the texts write „Mehr → Einstellungen → …“.
 */
function pathProblem(path: string): string | null {
  const parts = path.split('→').map(part => part.trim())
  if (parts[0] === 'Einstellungen') return 'write „Mehr → Einstellungen …“'
  const settings = parts[0] === 'Mehr' && parts[1] === de.nav.settings
  const [first, second, third] = settings ? parts.slice(1) : parts
  if (settings) {
    if (!MORE.has(de.nav.settings)) return '„Einstellungen“ not under Mehr'
    if (!second) return null
    const area = SETTINGS_AREAS.find(key => de.settingsAreas.areas[key] === second)
    if (!area) return `no settings area „${second}“`
    if (third && !AREA_SECTIONS[area].some(section => section.title === third)) return `no section „${third}“ in ${second}`
    return null
  }
  if (first === 'Mehr') return MORE.has(second!) || second === de.nav.handbook ? null : `„${second}“ not under Mehr`
  if (first === 'Meins') return MINE.has(second!) || second === de.nav.guide ? null : `„${second}“ not under Meins`
  if (first === 'Kinder' && second) {
    if (!CHILD_AREAS.has(second)) return `no children area „${second}“`
    return !third || CHILD_TABS.has(third) ? null : `no children tab „${third}“`
  }
  if (first === 'Dokumente' && second) return Object.values(de.documents.tabs).includes(second) ? null : `no tab „${second}“ in Dokumente`
  return MAIN.has(first!) ? null : `no menu entry „${first}“`
}

describe('the menu paths the texts quote', () => {
  it('check against the app (injected wrong paths are caught)', () => {
    expect(pathProblem('Mehr → Einstellungen → Dienstplan → Pflichtdienste')).toBeNull()
    expect(pathProblem('Mehr → Einstellungen')).toBeNull()
    expect(pathProblem('Mehr → Datenschutz & Löschen')).toBeNull()
    expect(pathProblem('Meins → Anleitung')).toBeNull()
    expect(pathProblem('Kinder → Planung → § 34 IfSG')).toBeNull()
    expect(pathProblem('Einstellungen → Dienstplan → Pflichtdienste')).not.toBeNull()
    expect(pathProblem('Mehr → Einstellungen → Dienstplan → Gibtsnicht')).not.toBeNull()
    expect(pathProblem('Mehr → Kinder')).not.toBeNull()
    expect(pathProblem('Mehr → Einstellungen → Personal')).not.toBeNull()
    expect(pathProblem('Kinder → Heute → Archivx')).not.toBeNull()
    expect(pathProblem('Verwaltung → Benutzer')).not.toBeNull()
  })

  it('know every tab of the page Kinder from the page itself', () => {
    expect(TAB_LABEL_REFS.map(([key]) => key).sort()).toEqual([...CHILDREN_TABS].sort())
    for (const [key, label] of TAB_LABEL_REFS) expect(typeof label === 'string' && label.length > 0, key).toBe(true)
    for (const tab of ['Anwesenheit', 'Bezugserzieher', 'Offen', 'Unfälle', '§ 34 IfSG', 'Archiv']) expect(CHILD_TABS, tab).toContain(tab)
  })

  it('exist in the menu, the settings and the tabs of the app', () => {
    const quoted = [...chapters, guide].flatMap(chapter => boldOf(chapter).filter(text => text.includes('→')).map(text => [chapter.id, text] as const))
    expect(quoted.length).toBeGreaterThan(25)
    for (const [chapter, text] of quoted) expect(pathProblem(text), `${chapter}: ${text}`).toBeNull()
  })
})
