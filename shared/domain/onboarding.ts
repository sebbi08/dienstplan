/**
 * „Einarbeitungs-Checkliste“ (docs/BETRIEB.md): a facility's Vorlagen are lists of steps, optionally under Abschnitte
 * („1. Woche“), each with a text and optionally a short hint. A checklist started for a person keeps its own copy of the
 * steps. A step is done when the new person AND whoever explained it have signed, or when the Leitung marked it
 * „entfällt“. Here: the limits, the editor's rows (an Abschnitt is a row of its own there), reading pasted text and the
 * tables of an Excel/CSV file into rows, and the state and progress of the steps.
 */

export const ONBOARDING_LIMITS = {
  name: 100, text: 300, hint: 300, section: 100, reason: 300,
  /** Steps of one Vorlage or checklist. */
  steps: 400,
  /** „Hinweis zur Nutzung“, the text of the Bestätigung, the Anmerkungen. */
  intro: 2000, confirmation: 1000, remarks: 4000,
  /** Vorlagen of a facility. */
  templates: 50,
  /** A drawn signature as PNG (the pad draws at most 800 pixels wide). */
  signatureBytes: 200 * 1024, signatureWidth: 1600, signatureHeight: 1200,
} as const

/** A step as stored in a Vorlage ('' = no Abschnitt, no hint). */
export interface OnboardingStep {
  section: string
  text: string
  hint: string
}

/** A row of the editor and of the preview: an Abschnitt heading, or a step below the last heading. */
export interface OnboardingRow {
  kind: 'section' | 'step'
  text: string
  hint: string
}

/** A sheet of a read Excel file (a CSV file is one sheet): its rows for the preview, or why it cannot be taken. */
export interface OnboardingSheet {
  name: string
  rows: OnboardingRow[]
  unusable: string | null
}

/** A paragraph with text or a table of a Word file, as server/lib/docxReader.mjs reads it (line breaks as „\n“). */
export type WordBlock =
  | { kind: 'text'; text: string; style: 'heading' | 'title' | 'list' | 'plain' }
  | { kind: 'table'; rows: { header: boolean; cells: string[] }[] }

/** What a Word file gives a Vorlage: its rows, and the title and texts it brings along ('' = none). */
export interface OnboardingDocument {
  title: string
  intro: string
  confirmation: string
  rows: OnboardingRow[]
}

export const ONBOARDING_STATUSES = ['running', 'done', 'stopped'] as const
export type OnboardingStatus = typeof ONBOARDING_STATUSES[number]

/** 'confirmation': the „Bestätigung“ at the very end, open for signing once every other step is done. */
export const ONBOARDING_STEP_KINDS = ['step', 'confirmation'] as const
export type OnboardingStepKind = typeof ONBOARDING_STEP_KINDS[number]

/** Who signs a step: the new person, or whoever explained it. */
export const ONBOARDING_ROLES = ['new', 'explainer'] as const
export type OnboardingRole = typeof ONBOARDING_ROLES[number]

/** The lines of a checklist's history. */
export const ONBOARDING_LOG_ACTIONS = [
  'started', 'headChanged', 'remarksChanged', 'stepAdded', 'stepChanged', 'skipped', 'unskipped', 'declined', 'signatureRemoved', 'completed', 'pdfFiled', 'reopened', 'stopped', 'moved',
] as const
export type OnboardingLogAction = typeof ONBOARDING_LOG_ACTIONS[number]

// ---- rows of the editor ↔ stored steps ------------------------------------------

/** The steps of a list as rows: a heading wherever the Abschnitt changes. */
export function onboardingRows(steps: readonly OnboardingStep[]): OnboardingRow[] {
  const rows: OnboardingRow[] = []
  let section = ''
  for (const step of steps) {
    if (step.section !== section) {
      section = step.section
      rows.push({ kind: 'section', text: section, hint: '' })
    }
    rows.push({ kind: 'step', text: step.text, hint: step.hint })
  }
  return rows
}

/** One line, without space at the ends. */
const oneLine = (value: string) => value.normalize('NFC').replace(/\s+/g, ' ').trim()

/** The rows as steps to store: empty rows are left out, an Abschnitt without a step goes, an empty heading ends one. */
export function onboardingSteps(rows: readonly OnboardingRow[]): OnboardingStep[] {
  const steps: OnboardingStep[] = []
  let section = ''
  for (const row of rows) {
    const text = oneLine(row.text)
    if (row.kind === 'section') section = text
    else if (text !== '') steps.push({ section, text, hint: oneLine(row.hint) })
  }
  return steps
}

/** What is wrong with steps to store, null when fine: none, too many, or a text over its limit (`step`: its number). */
export function onboardingStepsProblem(steps: readonly OnboardingStep[]):
  { code: 'onboarding_steps_required' | 'onboarding_too_many_steps' | 'onboarding_step_too_long'; step?: number } | null {
  if (steps.length === 0) return { code: 'onboarding_steps_required' }
  if (steps.length > ONBOARDING_LIMITS.steps) return { code: 'onboarding_too_many_steps' }
  const long = steps.findIndex(step => step.text.length > ONBOARDING_LIMITS.text || step.hint.length > ONBOARDING_LIMITS.hint
    || step.section.length > ONBOARDING_LIMITS.section)
  return long < 0 ? null : { code: 'onboarding_step_too_long', step: long + 1 }
}

// ---- pasted text ----------------------------------------------------------------

/** Signs of a list in front of a line: „-“, „•“, a tick box, „[ ]“. */
const BULLET = /^(?:[-–—*+•·∙▪▫■□●○◦‣➢➤✓✔☐☑☒]|\[[ xX]?\]|o(?=\s{2}))\s*/u
/** A number in front of a line: „1.“, „2)“, „(3)“, „a)“, „1.2“ – not „24.12.“ or „10.30 Uhr“. */
const NUMBER = /^(?:\(?\d{1,3}\)|\d{1,3}\.(?=\s)|[a-z]\)|\d{1,2}(?:\.\d{1,2})+\)?(?=\s+(?!Uhr\b)))\s*/u
/** „1. Woche“, „2. Tag“: the number belongs to the text. */
const ORDINAL = /^\d{1,3}\.\s*(?:und \d{1,3}\.\s*)?(?:Arbeits|Kalender|Einarbeitungs|Probe)?(?:woche|tag|monat|quartal|halbjahr|jahr|schritt|phase|abschnitt|teil)/iu

/** A pasted line without its bullet, tick box or number. */
export function withoutListSign(line: string): string {
  let text = line.trim()
  // „- 1. Text“: a bullet, then a number.
  const bullet = text.replace(BULLET, '')
  if (bullet !== '' || text.length === 1) text = bullet
  if (!ORDINAL.test(text)) {
    const plain = text.replace(NUMBER, '')
    if (plain !== '') text = plain
  }
  return text.trim()
}

/**
 * Pasted text as rows, one step per line. A line ending with „:“ or marked with „#“ is an Abschnitt; bullets and numbers
 * in front go; empty lines are left out. Text copied from a table (cells separated by tabs) is read like one.
 */
export function parseOnboardingText(value: string): OnboardingRow[] {
  const lines = value.split(/\r\n|\r|\n/)
  if (lines.some(line => line.trim().includes('\t'))) return onboardingTableRows(lines.map(line => line.split('\t')))
  return lines.flatMap(line => rowOf(line))
}

function rowOf(line: string, hint = ''): OnboardingRow[] {
  const trimmed = line.trim()
  if (trimmed === '') return []
  const marked = /^#+\s*/.exec(trimmed)
  const text = oneLine(withoutListSign(marked ? trimmed.slice(marked[0].length) : trimmed))
  if (text === '' || /^[-_=*.\s]+$/.test(text)) return []
  if (marked || /:$/.test(text)) {
    const heading = text.replace(/\s*:$/, '')
    return heading === '' ? [] : [{ kind: 'section', text: heading, hint: '' }]
  }
  return [{ kind: 'step', text, hint: oneLine(hint) }]
}

// ---- tables (Excel, CSV) --------------------------------------------------------

type TableColumn = 'section' | 'text' | 'hint' | 'other'

const HEADINGS: readonly [TableColumn, RegExp][] = [
  ['other', /^(?:lfd\.?\s*)?(?:nr|nummer|pos|position|#)\b\.?|datum|unterschrift|kürzel|erledigt|handzeichen|\bam\b|\bvon\b|\bwer\b/iu],
  // „Tätigkeit / Information“, „Aufgabe (Beschreibung)“.
  ['text', /^(?:tätigkeit|aufgabe|schritt|inhalt)/iu],
  ['section', /abschnitt|woche|phase|zeitraum|thema|bereich|kapitel|kategorie/iu],
  ['hint', /hinweis|erläuterung|erklärung|bemerkung|beschreibung|notiz|info/iu],
  ['text', /schritt|aufgabe|inhalt|punkt|tätigkeit|einarbeitung|text|\bwas\b/iu],
]
const headingOf = (cell: string): TableColumn | null =>
  (cell.trim() === '' || cell.length > 60 ? null : HEADINGS.find(([, words]) => words.test(cell.trim()))?.[0] ?? null)

/** A tick box, a number or a sign: says nothing as a step. */
const saysNothing = (cell: string) => !/\p{L}{2}/u.test(cell)

/**
 * The rows of a table: with a heading line („Abschnitt“, „Schritt“, „Hinweis“, …; „Nr.“, „Datum“ and „Unterschrift“ are
 * left out) its columns, else the column with the most text is the step. A line with only one cell filled in a table of
 * several columns, or one ending with „:“, is an Abschnitt.
 */
export function onboardingTableRows(table: readonly (readonly string[])[]): OnboardingRow[] {
  const width = Math.max(0, ...table.map(cells => cells.length))
  const headingAt = table.slice(0, 6).findIndex(cells => cells.some(cell => headingOf(cell) === 'text')
    && cells.filter(cell => headingOf(cell) !== null).length >= 2)
  const columns = Array.from({ length: width }, (_, index): TableColumn => (headingAt < 0 ? 'other' : headingOf(table[headingAt]![index] ?? '') ?? 'other'))
  const body = table.slice(headingAt + 1)
  if (headingAt < 0) {
    const length = (index: number) => body.reduce((sum, cells) => sum + (saysNothing(cells[index] ?? '') ? 0 : cells[index]!.trim().length), 0)
    const widest = columns.map((_, index) => index).reduce((best, index) => (length(index) > length(best) ? index : best), 0)
    if (width > 0) columns[widest] = 'text'
  }
  else {
    // Two columns named alike („Inhalt“, „Schritt“): the first is the step, the others its hint.
    const first = columns.indexOf('text')
    columns.forEach((column, index) => { if (column === 'text' && index !== first) columns[index] = 'hint' })
  }
  const several = columns.filter(column => column !== 'other').length > 1 || body.some(cells => cells.filter(cell => !saysNothing(cell)).length > 1)
  const rows: OnboardingRow[] = []
  let section = ''
  const heading = (value: string) => {
    const text = oneLine(value).replace(/\s*:$/, '')
    if (text === '' || text === section) return
    section = text
    rows.push({ kind: 'section', text, hint: '' })
  }
  for (const cells of body) {
    const of = (kind: TableColumn) => cells.filter((_, index) => columns[index] === kind).map(cell => cell.trim()).filter(cell => cell !== '')
    const sections = of('section')
    if (sections[0]) heading(sections[0])
    const text = of('text')[0] ?? ''
    const filled = cells.filter(cell => cell.trim() !== '')
    if (text === '') {
      if (sections.length === 0 && filled.length === 1 && !saysNothing(filled[0]!)) heading(filled[0]!)
      continue
    }
    // „1. Woche“ alone in its line, above rows with more cells.
    if (several && filled.length === 1 && sections.length === 0 && (ORDINAL.test(text) || /:$/.test(text))) { heading(text); continue }
    const [row] = rowOf(text, of('hint').join(' · '))
    if (!row || !/\p{L}{2}/u.test(row.text)) continue
    if (row.kind === 'section') heading(row.text)
    else rows.push(row)
  }
  return rows
}

// ---- Word files -------------------------------------------------------------------

/** A line to write on („_____“, „…..“), and the caption below one („Unterschrift Leitung / Datum“, „Ort, Datum“). */
const isBlankLine = (text: string) => /^[_.…\-–—\s]*$/u.test(text)
const isCaption = (text: string) => /^(?:ort\b|datum\b|unterschrift)/iu.test(text.trim()) && text.trim().length <= 80
/** Labels of the table to fill in at the top of a list („Name | ___ | Gruppe | ___“), and who signs below it. */
const PERSON = '(?:mitarbeiter(?:[*:/]?in|[*:]innen)?|mitarbeitende[rn]?|person|kolleg(?:[*:]?in|e))'
const NAME_LABEL = new RegExp(`^(?:vor- und (?:nach|zu)|vor|nach)?name(?:(?: der| des| neue(?:[*:]?[rsn])?)* ${PERSON})?$`, 'iu')
const HEAD_LABEL = new RegExp(`^(?:(?:neue(?:[*:]?r)? )?${PERSON}|gruppe|bereich|funktion|position|qualifikation|(?:eintritt|beginn|arbeitsbeginn)(?: am)?|eintrittsdatum|datum|einrichtung|`
  + 'leitung|gruppenleitung|ansprechperson|pat[*:/]?in|mentor[*:/]?in|(?:praxis)?anleitung|(?:geplantes )?(?:abschluss)?gespräch(?: am)?|abschlussgespräch geplant am)$', 'iu')
/** „Name:“, „Gruppe / Bereich:“, „Ansprechperson / Pat*in:“ – every part of it is one of the labels. */
const labelParts = (cell: string) => cell.replace(/:$/, '').split(/\s*(?:\/(?!in\b)|,)\s*/u).map(part => part.trim())
const isHeadLabel = (cell: string) => labelParts(cell).every(part => NAME_LABEL.test(part) || HEAD_LABEL.test(part))
const isNameLabel = (cell: string) => labelParts(cell).some(part => NAME_LABEL.test(part))
const SIGNER = /^(?:neue[r]?\s+)?(?:mitarbeiter(?:[*:/]?in)?|mitarbeitende[r]?|leitung|(?:kita|einrichtungs)-?leitung|pat[*:]?in|ansprechperson|anleitung|name|ort|datum|unterschrift)(?:\s*[,/]\s*(?:datum|unterschrift))?$/iu
/** The heading of a step column that stands alone („Tätigkeit“, „Aufgabe / Information“). */
const STEP_HEADING = /^(?:tätigkeit(?:en)?|aufgaben?|schritte?|inhalte?)(?:\s*\/\s*[\p{L} ]{1,30})?:?$/iu
const INTRO = /^hinweise?(?:\s+(?:zur|zum|für)\s+[^:]{1,60})?\s*:\s*/iu
const CONFIRMATION = /^bestätigung\s*:\s*/iu

/**
 * The steps of a table in a Word file: its header row is left out, the first column (or the one headed „Tätigkeit“,
 * „Aufgabe“, …) is the step, a row of one cell across the table is an Abschnitt. A table to fill in („Name: ___“) and
 * lines to sign on give none.
 */
function wordTableRows(rows: readonly { header: boolean; cells: readonly string[] }[]): OnboardingRow[] {
  const table = rows.map(row => ({ ...row, cells: row.cells.map(oneLine) })).filter(row => row.cells.some(cell => !isBlankLine(cell)))
  const headings = (cells: readonly string[]) => cells.map(headingOf)
  const named = table.findIndex(row => headings(row.cells).includes('text') && headings(row.cells).filter(kind => kind !== null).length >= 2)
  const width = Math.max(0, ...table.map(row => row.cells.length))
  // „Tätigkeit“ as the only heading, above other rows; one cell across several columns is an Abschnitt.
  const first = table[0]?.cells ?? []
  const lone = table.length > 1 && (first.length > 1 || width === 1) && first.some(cell => STEP_HEADING.test(cell)) && first.every(cell => isBlankLine(cell) || STEP_HEADING.test(cell))
  const headed = named < 0 && lone ? 0 : named
  // With an own column for the Abschnitt or the hint it is read like an Excel table.
  if (headed >= 0 && headings(table[headed]!.cells).some(kind => kind === 'section' || kind === 'hint')) return onboardingTableRows(table.map(row => row.cells))
  // Every row marked as a heading row says nothing about which one is.
  const allMarked = table.length > 1 && table.every(row => row.header)
  const body = table.filter((row, index) => (allMarked || !row.header) && index > headed)
  const filled = body.map(row => row.cells.filter(cell => !isBlankLine(cell)))
  // A table to fill in: only known labels („Erste Hilfe: | ___“ is a step), most of them with a line beside. Without colons
  // only when a „Name“ is among them; the same for the names below two lines to sign on.
  const isLabel = (cell: string) => cell.endsWith(':') && /\p{L}/u.test(cell)
  const toFill = body.filter(row => row.cells.some(isLabel) && row.cells.some(isBlankLine))
  if (headed < 0 && toFill.length * 2 > body.length && filled.every(cells => isHeadLabel(cells[0]!) && cells.filter(isLabel).every(isHeadLabel))) return []
  if (headed < 0 && filled.flat().some(isNameLabel) && filled.flat().every(isHeadLabel)) return []
  if (headed < 0 && filled.length <= 2 && filled.every(cells => cells.length > 1 && cells.every(cell => SIGNER.test(cell)))) return []
  const column = headed < 0 ? -1 : headings(table[headed]!.cells).indexOf('text')
  return body.flatMap((row): OnboardingRow[] => {
    // Across the whole table, between rows of several cells.
    if (width > 1 && row.cells.length === 1) return [{ kind: 'section', text: row.cells[0]!.replace(/\s*:$/, ''), hint: '' }]
    const text = column >= 0 ? row.cells[column] ?? '' : row.cells.find(cell => !saysNothing(cell)) ?? ''
    return saysNothing(text) || isCaption(text) ? [] : [{ kind: 'step', text: withoutListSign(text), hint: '' }]
  })
}

/**
 * A Word file as the rows of a Vorlage: headings, and a short paragraph right before a table or a list, become
 * Abschnitte (with their number, „1. Willkommen“); rows of tables and entries of lists („•“, „☐“, „1.“) become steps. Other
 * paragraphs are left out – unless the file has neither tables nor lists: then every line is one step, as in pasted
 * text. „Hinweis zur Nutzung: …“ and „Bestätigung: …“ come as texts of their own.
 */
export function onboardingDocument(blocks: readonly WordBlock[]): OnboardingDocument {
  const result: OnboardingDocument = { title: '', intro: '', confirmation: '', rows: [] }
  // Lines typed with a line break are paragraphs of their own.
  const parts = blocks.flatMap((block): WordBlock[] => (block.kind === 'text' && block.style === 'plain'
    ? block.text.split('\n').map(text => ({ ...block, text: oneLine(text) }))
    : [block.kind === 'text' ? { ...block, text: oneLine(block.text) } : block]))
    .filter(block => block.kind === 'table' || !isBlankLine(block.text))
  const lines: string[] = []
  let pending = ''
  type Text = 'intro' | 'confirmation'
  let wanted: Text | null = null
  const heading = (text: string) => { if (text !== '') result.rows.push({ kind: 'section', text, hint: '' }) }
  /** The paragraph right before a table or list – unless a heading stands there already. */
  const useParagraph = () => {
    if (result.rows.at(-1)?.kind !== 'section') heading(pending)
    pending = ''
  }
  for (const block of parts) {
    if (block.kind === 'table') {
      const steps = wordTableRows(block.rows)
      if (steps.length > 0) useParagraph()
      pending = ''
      result.rows.push(...steps)
      wanted = null
      continue
    }
    const { text, style } = block
    if (style === 'title') {
      if (result.title === '') result.title = text
      continue
    }
    // „Hinweis zur Nutzung:“ alone in its line: the text is the next paragraph.
    const own: Text | null = INTRO.test(text) ? 'intro' : CONFIRMATION.test(text) ? 'confirmation' : null
    const kind: Text | null = own ?? wanted
    if (kind) {
      const value: string = own ? text.replace(own === 'intro' ? INTRO : CONFIRMATION, '') : text
      if (result[kind] === '') result[kind] = value
      wanted = value === '' ? kind : null
      continue
    }
    if (style === 'heading') {
      pending = ''
      heading(text.replace(/\s*:$/, ''))
      continue
    }
    if (isCaption(text)) continue
    lines.push(text)
    if (style === 'list' || BULLET.test(text) || (NUMBER.test(text) && !ORDINAL.test(text) && !text.endsWith(':'))) {
      const entry = withoutListSign(text)
      if (saysNothing(entry)) continue
      useParagraph()
      result.rows.push({ kind: 'step', text: entry, hint: '' })
    }
    else pending = text.length <= ONBOARDING_LIMITS.section ? text.replace(/\s*:$/, '') : ''
  }
  if (!result.rows.some(row => row.kind === 'step')) result.rows = lines.flatMap(line => rowOf(line))
  // Headings without a step below them go.
  result.rows = result.rows.filter((row, index, all) => row.kind === 'step' || all[index + 1]?.kind === 'step')
  return result
}

/** The text suggested for the „Bestätigung“ of a Vorlage. */
export const ONBOARDING_CONFIRMATION_TEXT = 'Die oben aufgeführten Inhalte wurden – soweit für den Aufgabenbereich nötig – besprochen, erklärt oder praktisch gezeigt.'

/** „Einarbeitung: Fachkräfte“ – a name that says it already („Einarbeitung Fachkräfte“) stays as it is. */
export const onboardingTitle = (name: string): string => (/^einarbeitung/iu.test(name) ? name : `Einarbeitung: ${name}`)

// ---- state and progress ---------------------------------------------------------

/** What decides a step's state: whether each side signed and whether it is „entfällt“. */
export interface OnboardingStepSigns { newSigned: boolean; explainerSigned: boolean; skipped: boolean }

/** Done: both signed, or „entfällt“. */
export const onboardingStepDone = (step: OnboardingStepSigns): boolean => step.skipped || (step.newSigned && step.explainerSigned)

/** „7 von 20 erledigt“. */
export function onboardingProgress(steps: readonly OnboardingStepSigns[]): { done: number; total: number } {
  return { done: steps.filter(onboardingStepDone).length, total: steps.length }
}
