import { isValidIsoDate } from './dates'
import { isRichText, richTextLength, sanitizeRichText, type RichTextOptions } from './richText'
import type { IsoDate } from './types'

/**
 * Form kinds: „Mitarbeitergespräch“, „Kind“, „Teamsitzung“, „Unfall“ (an accident report about a child or an employee),
 * „Infogespräch“ and „Hospitation“ (the forms of an info visit or an applicant, server/services/visits.ts).
 */
export type FormKind = 'staff' | 'child' | 'team' | 'accident' | 'info' | 'applicant'
export const FORM_KINDS: readonly FormKind[] = ['staff', 'child', 'team', 'accident', 'info', 'applicant']

/** Whom an accident template (and the forms made from it) is about; null on the templates of the other kinds. */
export type FormSubject = 'child' | 'employee'
export const FORM_SUBJECTS: readonly FormSubject[] = ['child', 'employee']

/**
 * Prefill keys (optional `prefill` on text, date and choices items): when an accident form is made, such an item's
 * answer is filled from the app's data where it exists; afterwards it is an ordinary answer (editable, never filled
 * again). The key belongs to the item, so copies and edits of the starter keep it. Each key fits one item kind:
 * - facility (text): the facility's name and address („1 Name und Anschrift des Unternehmens“)
 * - personName (text): the person's name („4 Name, Vorname“; a child's first and last name)
 * - birthDate (date): the birth date („5“)
 * - address (text): the employee's street, postal code and city („6“)
 * - healthInsurer (text): the employee's health insurer („13“)
 * - homeOffice (choices): ticks the option „Ja“ when the employee had a home-office entry on the accident day („17“)
 * - workingTime (text): begin and end of the employee's stamped (else planned) working time on the accident day („23“)
 * - jobTitle (text): the employee's job title, else the qualification („24“)
 * - employedSince (date): „In der Einrichtung seit“ („25“)
 * - group (text): the person's group („26“)
 * - facilityPhone (text): the facility's phone number („29“)
 * What is filled also depends on what the acting person may read (see server/services/accidents.ts).
 */
export const PREFILL_KINDS = {
  facility: 'text', personName: 'text', birthDate: 'date', address: 'text', healthInsurer: 'text', homeOffice: 'choices',
  workingTime: 'text', jobTitle: 'text', employedSince: 'date', group: 'text', facilityPhone: 'text',
} as const satisfies Record<string, 'text' | 'date' | 'choices'>
export type PrefillKey = keyof typeof PREFILL_KINDS
export const PREFILL_KEYS = Object.keys(PREFILL_KINDS) as PrefillKey[]

export type ItemKind = 'note' | 'text' | 'choices' | 'rating' | 'milestone' | 'date' | 'table' | 'checkbox'
export const ITEM_KINDS: readonly ItemKind[] = ['note', 'text', 'choices', 'rating', 'milestone', 'date', 'table', 'checkbox']

export interface ChoiceOption { id: string; label: string }

/** What a column of a table takes: a short plain text, a tick („Kästchen“) or a date. */
export type TableColumnType = 'text' | 'checkbox' | 'date'
export const TABLE_COLUMN_TYPES: readonly TableColumnType[] = ['text', 'checkbox', 'date']
export interface TableColumn { id: string; heading: string; type: TableColumnType }
/** A fixed row of a table, its label in the first column. */
export interface TableRowLabel { id: string; label: string }

export type FormItem =
  | { id: string; kind: 'note'; text: string }
  | { id: string; kind: 'text'; question: string; prefill?: PrefillKey }
  /** `single`: at most one option may be ticked („nur eine Antwort“); absent = several („mehrere Antworten“). */
  | { id: string; kind: 'choices'; question: string; options: ChoiceOption[]; single?: true; prefill?: PrefillKey }
  | { id: string; kind: 'rating'; criterion: string }
  | { id: string; kind: 'milestone'; text: string; ageLabel: string }
  | { id: string; kind: 'date'; question: string; prefill?: PrefillKey }
  /**
   * „Tabelle“: an optional question above, 1–8 columns, and either fixed rows with labels (`freeRows` false) or rows
   * the person filling in adds and removes (`freeRows` true, `rows` empty).
   */
  | { id: string; kind: 'table'; question: string; columns: TableColumn[]; rows: TableRowLabel[]; freeRows: boolean }
  /** „Kästchen“: a single tick with its label, e.g. „Impfpass gesehen“. */
  | { id: string; kind: 'checkbox'; label: string }

export type TableItem = Extract<FormItem, { kind: 'table' }>

/** An item as typed in the editor: no item id yet, options, columns and rows may lack ids. */
type Draft<T> = T extends { kind: 'choices' }
  ? Omit<T, 'id' | 'options'> & { options: { id?: string; label: string }[] }
  : T extends { kind: 'table' }
    ? Omit<T, 'id' | 'columns' | 'rows'> & { columns: (Omit<TableColumn, 'id'> & { id?: string })[]; rows: { id?: string; label: string }[] }
    : Omit<T, 'id'>
export type ItemDraft = FormItem extends infer T ? (T extends FormItem ? Draft<T> : never) : never
/** Items that take an answer (everything but notes). */
export type AnswerableItem = Exclude<FormItem, { kind: 'note' }>

export interface FormSection { id: string; title: string; hint: string; items: FormItem[] }
export interface FormContent { sections: FormSection[] }
export interface SectionDraft { title: string; hint: string }

export type FormAnswers = Record<string, unknown>
/** Plain text (stored before the formatting) or formatted text as sanitized HTML (shared/domain/richText.ts). */
export type TextAnswer = string
/** Ids of the ticked options, no duplicates. */
export type ChoicesAnswer = string[]
export type RatingValue = '+' | '~' | '-'
export interface RatingAnswer { value: RatingValue | null; remark: string }
export interface MilestoneAnswer { reached: boolean; remark: string }
export type DateAnswer = IsoDate | null
/** A cell of a table: a text ('' when empty), a tick (false when empty) or a date (null when empty). */
export type TableCell = string | boolean | null
/**
 * One row of a table's answer: a fixed row by the template row's id, a free row by an id of its own (made when it is
 * added, so the history follows it); `cells` by column id.
 */
export interface TableAnswerRow { id: string; cells: Record<string, TableCell> }
/** A table's rows: a fixed table every row of its template in order, a free one the rows added (at most 50). */
export type TableAnswer = TableAnswerRow[]
export type CheckboxAnswer = boolean
export type FormAnswer = TextAnswer | ChoicesAnswer | RatingAnswer | MilestoneAnswer | DateAnswer | TableAnswer | CheckboxAnswer

export const FORM_LIMITS = {
  sections: 60,
  itemsPerSection: 120,
  sectionTitle: 120,
  sectionHint: 1000,
  note: 1000,
  question: 300,
  options: 40,
  // 100: the official option „mit der Unternehmerin/dem Unternehmer in eingetragener Lebenspartnerschaft lebend“ (U 1000).
  optionLabel: 100,
  ageLabel: 20,
  /** Characters of a text answer (of a formatted one: see richTextLength). */
  textAnswer: 4000,
  /** The HTML of a formatted text answer, before and after sanitizing (room for lists and formatting). */
  textAnswerHtml: 40000,
  /** All formatted text answers of one save together, before sanitizing (bounds the work of one request). */
  answersHtml: 200000,
  ratingRemark: 500,
  milestoneRemark: 200,
  /** A table: the question above it, columns, a column's heading, fixed rows, a row's label, free rows, a text cell. */
  tableQuestion: 200,
  tableColumns: 8,
  tableHeading: 60,
  tableRows: 30,
  tableRowLabel: 80,
  tableFreeRows: 50,
  tableCell: 500,
  /** All text cells of one table answer together (bounds every save and every stored revision). */
  tableText: 50000,
  checkboxLabel: 200,
  templateName: 80,
  id: 100,
} as const

/**
 * The legend the forms show above every section with ratings (spec §2), from the Beurteilungsbogen; not part of any
 * template. `value` is the stored rating, `symbol` what the form shows.
 */
export const RATING_LEGEND = {
  intro: 'Bewertung: Pro Kriterium bitte genau eine Spalte (+, ~ oder −) markieren.',
  entries: [
    { value: '+', symbol: '+', label: 'Stärke / entspricht den Erwartungen' },
    { value: '~', symbol: '~', label: 'teilweise erfüllt / Entwicklung möglich' },
    { value: '-', symbol: '−', label: 'Entwicklungsbedarf' },
  ],
} as const satisfies { intro: string; entries: readonly { value: RatingValue; symbol: string; label: string }[] }

/** Domain error with a machine-readable code; services map it to a 400. */
export class FormError extends Error {
  constructor(public readonly code: string) {
    super(code)
    this.name = 'FormError'
  }
}

// ---- content -------------------------------------------------------------

type Raw = Record<string, unknown>

const isObject = (value: unknown): value is Raw =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function invalidContent(): never {
  throw new FormError('form_content_invalid')
}

function text(value: unknown, min: number, max: number): string {
  if (typeof value !== 'string') invalidContent()
  const trimmed = value.trim()
  if (trimmed.length < min || trimmed.length > max) invalidContent()
  return trimmed
}

/** Ids become answer keys; these would clash with object internals. */
const RESERVED_IDS = new Set(['__proto__', 'constructor', 'prototype'])

function id(value: unknown, seen: Set<string>): string {
  if (
    typeof value !== 'string' || value.length === 0 || value.length > FORM_LIMITS.id
    || RESERVED_IDS.has(value) || seen.has(value)
  ) {
    invalidContent()
  }
  seen.add(value)
  return value
}

/** The item's prefill key as `{ prefill }` to spread (nothing without one); a key unknown or for another kind is invalid. */
function prefillOf(raw: Raw, kind: 'text' | 'date' | 'choices'): { prefill?: PrefillKey } {
  if (raw.prefill === undefined || raw.prefill === null) return {}
  const key = raw.prefill
  if (typeof key !== 'string' || !Object.hasOwn(PREFILL_KINDS, key) || PREFILL_KINDS[key as PrefillKey] !== kind) {
    invalidContent()
  }
  return { prefill: key as PrefillKey }
}

function checkItem(raw: unknown, seen: Set<string>): FormItem {
  if (!isObject(raw)) invalidContent()
  const itemId = id(raw.id, seen)
  const L = FORM_LIMITS
  switch (raw.kind) {
    case 'note': return { id: itemId, kind: 'note', text: text(raw.text, 1, L.note) }
    case 'text': return { id: itemId, kind: 'text', question: text(raw.question, 1, L.question), ...prefillOf(raw, 'text') }
    case 'choices': {
      const question = text(raw.question ?? '', 0, L.question)
      const options = raw.options
      if (!Array.isArray(options) || options.length < 1 || options.length > L.options) invalidContent()
      if (raw.single !== undefined && raw.single !== null && typeof raw.single !== 'boolean') invalidContent()
      return {
        id: itemId, kind: 'choices', question,
        options: options.map((option: unknown) => {
          if (!isObject(option)) invalidContent()
          return { id: id(option.id, seen), label: text(option.label, 1, L.optionLabel) }
        }),
        // Stored only when set, so the lists from before stay exactly as they were („mehrere Antworten“).
        ...(raw.single === true ? { single: true as const } : {}),
        ...prefillOf(raw, 'choices'),
      }
    }
    case 'rating': return { id: itemId, kind: 'rating', criterion: text(raw.criterion, 1, L.question) }
    case 'milestone': return {
      id: itemId, kind: 'milestone', text: text(raw.text, 1, L.question), ageLabel: text(raw.ageLabel, 1, L.ageLabel),
    }
    case 'date': return { id: itemId, kind: 'date', question: text(raw.question, 1, L.question), ...prefillOf(raw, 'date') }
    case 'table': {
      const question = text(raw.question ?? '', 0, L.tableQuestion)
      const { columns, rows, freeRows } = raw
      if (!Array.isArray(columns) || columns.length < 1 || columns.length > L.tableColumns) invalidContent()
      if (typeof freeRows !== 'boolean' || !Array.isArray(rows)) invalidContent()
      // A free table has no rows of its own, a fixed one 1–30.
      if (freeRows ? rows.length !== 0 : rows.length < 1 || rows.length > L.tableRows) invalidContent()
      return {
        id: itemId, kind: 'table', question,
        columns: columns.map((column: unknown) => {
          if (!isObject(column) || !TABLE_COLUMN_TYPES.includes(column.type as TableColumnType)) invalidContent()
          return { id: id(column.id, seen), heading: text(column.heading, 1, L.tableHeading), type: column.type as TableColumnType }
        }),
        rows: rows.map((row: unknown) => {
          if (!isObject(row)) invalidContent()
          return { id: id(row.id, seen), label: text(row.label, 1, L.tableRowLabel) }
        }),
        freeRows,
      }
    }
    case 'checkbox': return { id: itemId, kind: 'checkbox', label: text(raw.label, 1, L.checkboxLabel) }
    default: return invalidContent()
  }
}

/**
 * Validates a template's (or form snapshot's) structure and returns a clean copy with trimmed
 * texts. Ids of sections, items and options must be unique across the whole content.
 */
export function checkContent(content: unknown): FormContent {
  if (!isObject(content) || !Array.isArray(content.sections)) invalidContent()
  if (content.sections.length > FORM_LIMITS.sections) invalidContent()
  const seen = new Set<string>()
  return {
    sections: content.sections.map((section: unknown) => {
      if (!isObject(section)) invalidContent()
      const sectionId = id(section.id, seen)
      const title = text(section.title, 1, FORM_LIMITS.sectionTitle)
      const hint = text(section.hint ?? '', 0, FORM_LIMITS.sectionHint)
      if (!Array.isArray(section.items) || section.items.length > FORM_LIMITS.itemsPerSection) invalidContent()
      return { id: sectionId, title, hint, items: section.items.map((item: unknown) => checkItem(item, seen)) }
    }),
  }
}

// ---- answers -------------------------------------------------------------

function invalidAnswer(): never {
  throw new FormError('form_answer_invalid')
}

function hasExactKeys(value: unknown, keys: string[]): value is Raw {
  if (!isObject(value)) return false
  const own = Object.keys(value)
  return own.length === keys.length && keys.every((key) => own.includes(key))
}

function remark(value: unknown, max: number): string {
  if (typeof value !== 'string' || value.length > max) invalidAnswer()
  return value
}

/**
 * A text answer: formatted text (HTML, see isRichText) is sanitized to the allowed subset on every save — huge input is
 * refused before parsing, then the text (richTextLength) and the HTML are limited (400 form_answer_too_long). Plain
 * text (answers from before the formatting, never read as HTML) keeps its old limit (form_answer_invalid). Task lists
 * („Abhakliste“) stay only with `options.taskList` (team meetings); elsewhere they become bullet lists.
 */
function checkTextAnswer(value: unknown, options: RichTextOptions): TextAnswer {
  if (typeof value !== 'string') invalidAnswer()
  if (!isRichText(value)) {
    if (value.length > FORM_LIMITS.textAnswer) invalidAnswer()
    return value
  }
  if (value.length > FORM_LIMITS.textAnswerHtml) throw new FormError('form_answer_too_long')
  const html = sanitizeRichText(value, options)
  if (html.length > FORM_LIMITS.textAnswerHtml || richTextLength(html) > FORM_LIMITS.textAnswer) {
    throw new FormError('form_answer_too_long')
  }
  return html
}

/** A cell's empty value: '' for a text, false for a tick, null for a date. */
export function emptyTableCell(type: TableColumnType): TableCell {
  return type === 'text' ? '' : type === 'checkbox' ? false : null
}

/** Every column of the table with its empty value. */
export const emptyTableCells = (columns: readonly TableColumn[]): Record<string, TableCell> =>
  Object.fromEntries(columns.map((column) => [column.id, emptyTableCell(column.type)]))

function checkCell(column: TableColumn, value: unknown): TableCell {
  switch (column.type) {
    case 'text':
      if (typeof value !== 'string' || value.length > FORM_LIMITS.tableCell) invalidAnswer()
      return value
    case 'checkbox':
      if (typeof value !== 'boolean') invalidAnswer()
      return value
    case 'date':
      if (value === null) return null
      if (typeof value !== 'string' || !isValidIsoDate(value)) invalidAnswer()
      return value
  }
}

/**
 * A table's rows, each `{ id, cells }` with the cells by column id (a missing column counts as empty), each cell of its
 * column's type (plain text of at most 500 characters, true/false, an ISO date or null). A fixed table takes only its own
 * row ids, each once, and is stored with every row in the template's order; a free one takes at most 50 rows with ids
 * of their own (1–100 characters, each once), stored in the order given. The text cells of one table together may hold
 * at most FORM_LIMITS.tableText characters (form_table_too_long).
 */
function checkTableAnswer(item: TableItem, value: unknown): TableAnswer {
  if (!Array.isArray(value)) invalidAnswer()
  if (value.length > (item.freeRows ? FORM_LIMITS.tableFreeRows : item.rows.length)) invalidAnswer()
  const columns = new Map(item.columns.map((column) => [column.id, column]))
  const fixed = new Set(item.rows.map((row) => row.id))
  const given = new Map<string, TableAnswerRow>()
  for (const row of value) {
    if (!hasExactKeys(row, ['id', 'cells']) || !isObject(row.cells)) invalidAnswer()
    const rowId = row.id
    if (typeof rowId !== 'string' || rowId.length === 0 || rowId.length > FORM_LIMITS.id || given.has(rowId)) invalidAnswer()
    if (!item.freeRows && !fixed.has(rowId)) invalidAnswer()
    const cells = emptyTableCells(item.columns)
    for (const [key, cell] of Object.entries(row.cells)) {
      const column = columns.get(key)
      if (!column) invalidAnswer()
      cells[key] = checkCell(column, cell)
    }
    given.set(rowId, { id: rowId, cells })
  }
  let text = 0
  for (const row of given.values()) {
    for (const column of item.columns) {
      const cell = row.cells[column.id]
      if (column.type === 'text' && typeof cell === 'string') text += cell.length
    }
  }
  if (text > FORM_LIMITS.tableText) throw new FormError('form_table_too_long')
  if (item.freeRows) return [...given.values()]
  return item.rows.map((row) => given.get(row.id) ?? { id: row.id, cells: emptyTableCells(item.columns) })
}

/**
 * A table's answer as the views read it (tolerant of whatever is stored): a fixed table with every template row in
 * order, a free one with its stored rows; every cell of its column's type, else empty.
 */
export function tableRowsOf(item: TableItem, value: unknown): TableAnswer {
  const stored = Array.isArray(value)
    ? value.filter((row): row is TableAnswerRow => isObject(row) && typeof row.id === 'string')
    : []
  const cellsOf = (row: TableAnswerRow | undefined): Record<string, TableCell> => Object.fromEntries(item.columns.map((column) => {
    const cell: unknown = row && isObject(row.cells) ? row.cells[column.id] : undefined
    const fits = column.type === 'checkbox' ? typeof cell === 'boolean'
      : column.type === 'date' ? typeof cell === 'string' && isValidIsoDate(cell)
        : typeof cell === 'string'
    return [column.id, fits ? cell as TableCell : emptyTableCell(column.type)]
  }))
  if (item.freeRows) return stored.map((row) => ({ id: row.id, cells: cellsOf(row) }))
  return item.rows.map((row) => ({ id: row.id, cells: cellsOf(stored.find((entry) => entry.id === row.id)) }))
}

/** Whether a cell says nothing: no text (or white space only), no tick, no date. */
export const isEmptyTableCell = (cell: TableCell): boolean =>
  cell === null || cell === false || (typeof cell === 'string' && cell.trim() === '')

/** Whether a row of a table says nothing (every cell empty). */
export const isEmptyTableRow = (row: TableAnswerRow): boolean => Object.values(row.cells).every(isEmptyTableCell)

function checkAnswer(item: FormItem, value: unknown, options: RichTextOptions): FormAnswer {
  switch (item.kind) {
    case 'note': return invalidAnswer()
    case 'text': return checkTextAnswer(value, options)
    case 'choices': {
      if (!Array.isArray(value)) invalidAnswer()
      const allowed = new Set(item.options.map((option) => option.id))
      const picked = new Set<string>()
      for (const entry of value) {
        if (typeof entry !== 'string' || !allowed.has(entry) || picked.has(entry)) invalidAnswer()
        picked.add(entry)
      }
      // „nur eine Antwort“: at most one ticked.
      if (item.single && picked.size > 1) invalidAnswer()
      return [...picked]
    }
    case 'rating': {
      if (!hasExactKeys(value, ['value', 'remark'])) invalidAnswer()
      const rating = value.value
      if (rating !== null && rating !== '+' && rating !== '~' && rating !== '-') invalidAnswer()
      return { value: rating, remark: remark(value.remark, FORM_LIMITS.ratingRemark) }
    }
    case 'milestone':
      if (!hasExactKeys(value, ['reached', 'remark']) || typeof value.reached !== 'boolean') invalidAnswer()
      return { reached: value.reached, remark: remark(value.remark, FORM_LIMITS.milestoneRemark) }
    case 'date':
      if (value === null) return null
      if (typeof value !== 'string' || !isValidIsoDate(value)) invalidAnswer()
      return value
    case 'table': return checkTableAnswer(item, value)
    case 'checkbox':
      if (typeof value !== 'boolean') invalidAnswer()
      return value
  }
}

/**
 * Validates answers against the form's own content (its snapshot). Keys must be ids of
 * answerable items; missing answers are fine. Anything invalid throws, nothing is dropped. Formatted text answers
 * together may hold at most FORM_LIMITS.answersHtml characters (form_answers_too_long, checked before any sanitizing).
 * `options` go to the sanitizer of the text answers (task lists only for team meetings).
 */
export function checkAnswers(content: FormContent, answers: unknown, options: RichTextOptions = {}): FormAnswers {
  if (!isObject(answers)) invalidAnswer()
  const items = new Map<string, FormItem>()
  for (const section of content.sections) for (const item of section.items) items.set(item.id, item)
  // Many text items must not add up to unbounded sanitizing work: the formatted ones together are limited first.
  let html = 0
  for (const value of Object.values(answers)) if (typeof value === 'string' && isRichText(value)) html += value.length
  if (html > FORM_LIMITS.answersHtml) throw new FormError('form_answers_too_long')
  const result: FormAnswers = Object.create(null)
  for (const [key, value] of Object.entries(answers)) {
    const item = items.get(key)
    if (!item) invalidAnswer()
    result[key] = checkAnswer(item, value, options)
  }
  return result
}

/** The answer an untouched item has. Notes take no answer, so callers skip them. */
export function emptyAnswer(item: AnswerableItem): FormAnswer {
  switch (item.kind) {
    case 'text': return ''
    case 'choices': return []
    case 'rating': return { value: null, remark: '' }
    case 'milestone': return { reached: false, remark: '' }
    case 'date': return null
    case 'table': return item.freeRows ? [] : item.rows.map((row) => ({ id: row.id, cells: emptyTableCells(item.columns) }))
    case 'checkbox': return false
  }
}

// ---- table structure -------------------------------------------------------

/**
 * Whether two copies of a table (e.g. in two Bögen of a template that changed in between) are built alike: the same
 * columns by id and type, both fixed or both free, and a fixed one with the same row ids. Headings and labels may differ.
 */
export function sameTableStructure(a: TableItem, b: TableItem): boolean {
  if (a.freeRows !== b.freeRows || a.columns.length !== b.columns.length || a.rows.length !== b.rows.length) return false
  const types = new Map(a.columns.map((column) => [column.id, column.type]))
  const rows = new Set(a.rows.map((row) => row.id))
  return b.columns.every((column) => types.get(column.id) === column.type) && b.rows.every((row) => rows.has(row.id))
}

/**
 * A template edit after Bögen were made from it: a kept column (same id in a kept table) keeps its type
 * (form_column_type_fixed), as a cell's old answers would no longer fit; new columns are fine.
 */
export function assertColumnTypesKept(before: FormContent, after: FormContent): void {
  const types = new Map<string, TableColumnType>()
  for (const item of before.sections.flatMap((section) => section.items)) {
    if (item.kind === 'table') for (const column of item.columns) types.set(column.id, column.type)
  }
  for (const item of after.sections.flatMap((section) => section.items)) {
    if (item.kind !== 'table') continue
    for (const column of item.columns) {
      const type = types.get(column.id)
      if (type !== undefined && type !== column.type) throw new FormError('form_column_type_fixed')
    }
  }
}

// ---- edit helpers (pure, never mutate) -----------------------------------

export type Direction = 'up' | 'down'

function sectionIndex(content: FormContent, sectionId: string): number {
  const index = content.sections.findIndex((section) => section.id === sectionId)
  if (index < 0) throw new FormError('form_section_not_found')
  return index
}

function itemPosition(content: FormContent, itemId: string): { section: number; item: number } {
  for (let section = 0; section < content.sections.length; section++) {
    const item = content.sections[section]!.items.findIndex((entry) => entry.id === itemId)
    if (item >= 0) return { section, item }
  }
  throw new FormError('form_item_not_found')
}

function withSections(content: FormContent, sections: FormSection[]): FormContent {
  return { ...content, sections }
}

function replaceSection(content: FormContent, index: number, section: FormSection): FormContent {
  return withSections(content, content.sections.map((entry, i) => (i === index ? section : entry)))
}

function buildItem(draft: ItemDraft, itemId: string, newId: () => string): FormItem {
  if (draft.kind === 'table') {
    const given = [...draft.columns, ...draft.rows].flatMap((entry) => (entry.id === undefined ? [] : [entry.id]))
    if (new Set(given).size !== given.length) throw new FormError('form_option_duplicate')
    return {
      ...draft, id: itemId,
      columns: draft.columns.map((column) => ({ id: column.id ?? newId(), heading: column.heading, type: column.type })),
      rows: draft.freeRows ? [] : draft.rows.map((row) => ({ id: row.id ?? newId(), label: row.label })),
    }
  }
  if (draft.kind === 'choices') {
    const given = draft.options.flatMap((option) => (option.id === undefined ? [] : [option.id]))
    if (new Set(given).size !== given.length) throw new FormError('form_option_duplicate')
    return {
      ...draft, id: itemId,
      options: draft.options.map((option) => ({ id: option.id ?? newId(), label: option.label })),
    }
  }
  return { ...draft, id: itemId } as FormItem
}

function ensureRoom(section: FormSection): void {
  if (section.items.length >= FORM_LIMITS.itemsPerSection) throw new FormError('form_section_full')
}

export function addSection(content: FormContent, draft: SectionDraft, newId: () => string): FormContent {
  if (content.sections.length >= FORM_LIMITS.sections) throw new FormError('form_too_many_sections')
  return withSections(content, [...content.sections, { id: newId(), title: draft.title, hint: draft.hint, items: [] }])
}

export function updateSection(content: FormContent, sectionId: string, draft: SectionDraft): FormContent {
  const index = sectionIndex(content, sectionId)
  return replaceSection(content, index, { ...content.sections[index]!, title: draft.title, hint: draft.hint })
}

export function moveSection(content: FormContent, sectionId: string, direction: Direction): FormContent {
  const index = sectionIndex(content, sectionId)
  const target = direction === 'up' ? index - 1 : index + 1
  if (target < 0 || target >= content.sections.length) return content
  const sections = [...content.sections]
  ;[sections[index], sections[target]] = [sections[target]!, sections[index]!]
  return withSections(content, sections)
}

export function removeSection(content: FormContent, sectionId: string): FormContent {
  const index = sectionIndex(content, sectionId)
  return withSections(content, content.sections.filter((_, i) => i !== index))
}

export function addItem(content: FormContent, sectionId: string, draft: ItemDraft, newId: () => string): FormContent {
  const index = sectionIndex(content, sectionId)
  const section = content.sections[index]!
  ensureRoom(section)
  const item = buildItem(draft, newId(), newId)
  return replaceSection(content, index, { ...section, items: [...section.items, item] })
}

/** Changes an item's texts; its id stays, options keep their ids, new options get fresh ones. */
export function updateItem(content: FormContent, itemId: string, draft: ItemDraft, newId: () => string): FormContent {
  const at = itemPosition(content, itemId)
  const section = content.sections[at.section]!
  if (section.items[at.item]!.kind !== draft.kind) throw new FormError('form_item_kind_fixed')
  const item = buildItem(draft, itemId, newId)
  return replaceSection(content, at.section, {
    ...section, items: section.items.map((entry, i) => (i === at.item ? item : entry)),
  })
}

/**
 * Moves an item one step. At the first/last position of a section it moves to the end of the
 * previous / the start of the next section; at the very top or bottom nothing changes.
 */
export function moveItem(content: FormContent, itemId: string, direction: Direction): FormContent {
  const at = itemPosition(content, itemId)
  const sections = content.sections.map((section) => ({ ...section, items: [...section.items] }))
  const items = sections[at.section]!.items
  const target = direction === 'up' ? at.item - 1 : at.item + 1
  if (target >= 0 && target < items.length) {
    ;[items[at.item], items[target]] = [items[target]!, items[at.item]!]
    return withSections(content, sections)
  }
  const neighbour = direction === 'up' ? at.section - 1 : at.section + 1
  if (neighbour < 0 || neighbour >= sections.length) return content
  ensureRoom(sections[neighbour]!)
  const [item] = items.splice(at.item, 1)
  if (direction === 'up') sections[neighbour]!.items.push(item!)
  else sections[neighbour]!.items.unshift(item!)
  return withSections(content, sections)
}

export function removeItem(content: FormContent, itemId: string): FormContent {
  const at = itemPosition(content, itemId)
  const section = content.sections[at.section]!
  return replaceSection(content, at.section, { ...section, items: section.items.filter((_, i) => i !== at.item) })
}
