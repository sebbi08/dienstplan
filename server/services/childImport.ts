import { eq } from 'drizzle-orm'
import { PARENT_LABELS, parentsText } from '../../shared/domain/childConsents'
import { PARENTS_STATUS_LABELS } from '../../shared/domain/children'
import { CONTACT_LIMITS, isEmailAddress } from '../../shared/domain/contacts'
import {
  CHILD_IMPORT_KEY_FIELDS, CHILD_IMPORT_LIMITS, INVALID, childImportFields, columnName, contactField, headingLooksLikeValue, contactGroupLabel,
  consentField, consentParentField, foldHeading, foldName, importSheetProblems, parseConsentAnswer, parseConsentTick, parseImportDate, parseImportField, parseImportGender, parseParentsStatus, parseYesNo, relationOfHeading,
  contactSheetKey, isContactSheetName, isRememberedKey, sheetMatchMode, splitFullName, splitNationalities, suggestChildImportMapping, missingImportFields,
  type ChildImportContactPart, type ChildImportField, type ChildImportFileDto, type ChildImportInput, type ChildImportPreviewDto,
  type ChildImportPersonDto, type ChildImportQuestion, type ChildImportResultDto, type ChildImportRowDto, type ChildImportSheetDto, type ChildImportSheetInput,
  type ChildImportSkippedRowDto, type ChildImportTableInput, type RememberedMapping,
} from '../../shared/domain/childImport'
import { todayIso } from '../../shared/domain/dates'
import { csvTable, decodeCsvBytes } from '../../shared/domain/schoolDistricts'
import type { IsoDate } from '../../shared/domain/types'
import type { ChildContactInput, ChildFamilyInput, ChildHealthSaveInput, ChildMasterInput, ConsentAnswerInput } from '../../shared/types/api'
import type { Db } from '../db/client'
import { children } from '../db/schema'
import type { ChildActor } from '../lib/childViewer'
import { ServiceError } from '../lib/errors'
import { isZip, readXlsxSheets, type XlsxRow, type XlsxSheet } from '../lib/xlsx'
import { readSetting, writeSetting } from './appSettings'
import { listCareTypes } from './careTypes'
import { addContact } from './childContacts'
import { consentQuestionsOf } from './childConsents'
import { updateChildFamily } from './childFamily'
import { createChild, updateChildConsents, updateChildHealth } from './children'
import { listGroups } from './groups'
import { getSchoolSettings, schoolLeavers } from './schoolChildren'

/**
 * „Kinder übernehmen“ (docs/BETRIEB.md; shared/domain/childImport.ts): an Excel list (.xlsx, every sheet) or a CSV file
 * read into tables – in memory only, the file is never stored –, the rows of the Hauptblatt checked as children with the
 * rows of the other ticked sheets merged in (the preview writes nothing), and then created in one transaction through
 * the services of „Kind anlegen“, the Bezugspersonen, Gesundheit and Einwilligungen (the same checks, the same
 * defaults: a contract child, section stamps of the person). The facility's last assignment is kept by sheet and
 * heading (app setting, no personal data).
 */

const L = CHILD_IMPORT_LIMITS
/** The start of an old Excel file (.xls) and of a password-protected .xlsx (both OLE compound files). */
const OLE_MAGIC = Buffer.from([0xD0, 0xCF, 0x11, 0xE0])
/** Rows above the headings of a sheet that may be title lines (plus the headings). */
const TITLE_ROWS = 6

// ---- reading the file -----------------------------------------------------------

/** The records of a CSV file as rows (their record number as the line), within the limits of the table. */
function csvRows(data: Buffer): XlsxRow[] {
  const { rows, truncated } = csvTable(decodeCsvBytes(data), L.maxRows + TITLE_ROWS)
  if (truncated) throw new ServiceError(413, 'child_import_too_many_rows', { max: L.maxRows })
  // Excel's „sep=;“ line names the separator; it is no heading.
  const start = rows.length > 0 && /^sep=.?$/i.test(rows[0]!.join('').trim()) ? 1 : 0
  return rows.slice(start).map((cells, index) => {
    let width = cells.length
    while (width > 0 && cells[width - 1]!.trim() === '') width--
    if (width > L.maxColumns) throw new ServiceError(413, 'child_import_too_many_columns', { max: L.maxColumns })
    const line = index + start + 1
    if (cells.some(cell => cell.length > L.maxCellChars)) throw new ServiceError(413, 'child_import_cell_too_long', { line, max: L.maxCellChars })
    return { line, cells: cells.slice(0, width) }
  })
}

type Table = Pick<ChildImportSheetDto, 'headings' | 'rows' | 'lines' | 'headingLine'>

/**
 * The table of a sheet's rows: the headings from the first row with at least two values among the first five (title
 * lines above it are left out), every column that holds a value (a heading left empty is named by its letter), the
 * rows below without the empty ones; null without a row below the headings, 413 when there are too many rows or columns.
 */
function tableOf(raw: XlsxRow[]): Table | null {
  const filled = (row: XlsxRow) => row.cells.filter(cell => cell.trim() !== '').length
  let headingAt = raw.slice(0, 5).findIndex(row => filled(row) >= 2)
  if (headingAt < 0) headingAt = 0
  const body = raw.slice(headingAt + 1).filter(row => filled(row) > 0)
  if (raw.length === 0 || body.length === 0) return null
  if (body.length > L.maxRows) throw new ServiceError(413, 'child_import_too_many_rows', { max: L.maxRows })
  const width = Math.max(...raw.slice(headingAt).map(row => row.cells.length))
  if (width > L.maxColumns) throw new ServiceError(413, 'child_import_too_many_columns', { max: L.maxColumns })
  // NFC: an „ü“ as „u“ plus two dots (Mac, some web tools) is stored and compared as the same „ü“.
  const cellsOf = (row: XlsxRow) => Array.from({ length: width }, (_, index) => (row.cells[index] ?? '').normalize('NFC').trim())
  const headings = cellsOf(raw[headingAt]!).map((cell, index) => cell.replace(/\s+/g, ' ') || `Spalte ${columnName(index)}`)
  return { headings, rows: body.map(cellsOf), lines: body.map(row => row.line), headingLine: raw[headingAt]!.line }
}

/** A limit of one sheet as the page says it (the sheet cannot be ticked). */
function sheetProblemText(code: string, details: Record<string, unknown>): string {
  if (code === 'child_import_too_many_rows') return `Zu viele Zeilen (höchstens ${L.maxRows})`
  if (code === 'child_import_too_many_columns') return `Zu viele Spalten (höchstens ${L.maxColumns})`
  return `In Zeile ${String(details.line ?? '?')} ist eine Zelle zu lang (höchstens ${L.maxCellChars} Zeichen)`
}

/** A limit of one sheet as the refusal of the whole file (when no sheet is left to take). */
function sheetProblemError(code: string, details: Record<string, unknown>): ServiceError {
  if (code === 'child_import_too_many_rows') return new ServiceError(413, code, { max: L.maxRows })
  if (code === 'child_import_too_many_columns') return new ServiceError(413, code, { max: L.maxColumns })
  return new ServiceError(413, code, { line: details.line, max: L.maxCellChars })
}

const PER_SHEET = new Set(['child_import_too_many_rows', 'child_import_too_many_columns', 'child_import_cell_too_long'])

/**
 * Reads an uploaded Excel list (.xlsx: every sheet, in the order of the workbook) or CSV file (one sheet) into one table
 * per sheet for the assignment, with the facility's fields and the suggested assignment of each sheet; nothing is
 * stored. A sheet over a limit of its own (rows, columns, a long cell) is listed with the reason and without rows; when
 * no sheet has a child left, the file is refused (the first sheet's limit, else 422 child_import_no_rows). 413
 * child_import_file_too_large over 5 MB, child_import_too_big over the limits of all sheets together, 400
 * child_import_file_xls for an old Excel file or a password-protected one, 400 child_import_file_type for anything
 * else, plus the errors of the readers (server/lib/xlsx.ts).
 */
export async function readChildImportFile(
  db: Db, facilityId: number, file: { data: Buffer; filename: string }, now: Date = new Date(),
): Promise<ChildImportFileDto> {
  if (file.data.length > L.maxFileBytes) throw new ServiceError(413, 'child_import_file_too_large')
  const head = file.data.subarray(0, 1024)
  const fileName = file.filename.replace(/^.*[\\/]/, '').slice(0, 200)
  const workbook = isZip(file.data)
  let raw: XlsxSheet[]
  if (workbook) {
    raw = await readXlsxSheets(file.data, {
      maxZipEntries: L.maxZipEntries, maxEntryBytes: L.maxEntryBytes, maxUnpackedBytes: L.maxUnpackedBytes, maxSheets: L.maxSheets,
      // The headings, and title lines above them.
      maxRows: L.maxRows + TITLE_ROWS, maxColumns: L.maxColumns, maxCellChars: L.maxCellChars,
      // The tables' totals (checked below), plus the headings and title lines.
      maxTotalChars: L.maxTotalChars + TITLE_ROWS * L.maxColumns * L.maxCellChars,
      maxTotalRows: L.maxTotalRows + TITLE_ROWS * L.maxSheets,
      maxTotalCells: L.maxTotalCells + TITLE_ROWS * L.maxSheets * L.maxColumns,
    })
  }
  else if (head.subarray(0, 4).equals(OLE_MAGIC)) throw new ServiceError(400, 'child_import_file_xls')
  else if (/\.(csv|txt)$/i.test(file.filename) && !head.includes(0)) {
    raw = [{ name: fileName.replace(/\.[^.]*$/, '') || 'Liste', hidden: false, rows: csvRows(file.data), problem: null }]
  }
  else throw new ServiceError(400, 'child_import_file_type')

  let firstProblem: ServiceError | null = null
  const tables = raw.map((sheet): { sheet: XlsxSheet; table: Table | null; unusable: string | null } => {
    let problem = sheet.problem
    let table: Table | null = null
    if (!problem) {
      try {
        table = tableOf(sheet.rows)
      }
      catch (error) {
        // A CSV file is one sheet: its limits refuse the file as before.
        if (!workbook || !(error instanceof ServiceError) || !PER_SHEET.has(error.code)) throw error
        problem = { code: error.code, details: error.details ?? {} }
      }
    }
    if (problem) firstProblem ??= sheetProblemError(problem.code, problem.details)
    return { sheet, table, unusable: problem ? sheetProblemText(problem.code, problem.details) : null }
  })
  if (!tables.some(entry => entry.table)) throw firstProblem ?? new ServiceError(422, 'child_import_no_rows')
  let rows = 0
  let cells = 0
  let chars = 0
  for (const { table } of tables) {
    for (const row of table?.rows ?? []) {
      rows++
      cells += row.length
      for (const cell of row) chars += cell.length
    }
  }
  if (rows > L.maxTotalRows || cells > L.maxTotalCells || chars > L.maxTotalChars) throw new ServiceError(413, 'child_import_too_big')

  const questions = importQuestions(db, facilityId)
  const remembered = rememberedMapping(db, facilityId)
  const today = todayIso(now)
  // Whether a sheet sounds like Bezugspersonen counts only next to another sheet (alone it is the Hauptblatt).
  const several = tables.filter(entry => entry.table).length > 1
  return {
    fileName, workbook, fields: childImportFields(questions),
    sheets: tables.map(({ sheet, table, unusable }): ChildImportSheetDto => {
      const headings = table?.headings ?? []
      const suggestion = suggestChildImportMapping(headings, questions, remembered, workbook && several ? sheet.name : '')
      return {
        name: sheet.name, hidden: sheet.hidden, unusable, headings, rows: table?.rows ?? [], lines: table?.lines ?? [],
        headingLine: table?.headingLine ?? 1, mapping: suggestion.mapping, remembered: suggestion.remembered,
        headingsLookLikeData: headings.some(heading => headingLooksLikeValue(heading, today)),
      }
    }),
  }
}

/** The facility's consent questions the import offers: the visible ones (a hidden one can no longer be answered yes). */
function importQuestions(db: Db, facilityId: number): ChildImportQuestion[] {
  return consentQuestionsOf(db, facilityId).filter(question => !question.hidden)
    .map(question => ({ id: question.id, text: question.text, short: question.short, parentsChoice: question.parentsChoice }))
}

// ---- the remembered assignment --------------------------------------------------

const settingKey = (facilityId: number) => `child_import_mapping:${facilityId}`

/** A folded heading longer than this is not remembered (no heading is that long; a value might be). */
const MAX_REMEMBERED_KEY = 60

/** The stored pairs [key, field], oldest first (key: a folded heading, or contactSheetKey; others are dropped). */
function storedPairs(db: Db, facilityId: number): [string, ChildImportField | ''][] {
  const stored = readSetting(db, settingKey(facilityId))
  if (!stored) return []
  try {
    const parsed: unknown = JSON.parse(stored)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((pair): pair is [string, string] =>
      Array.isArray(pair) && pair.length === 2 && typeof pair[0] === 'string' && typeof pair[1] === 'string' && isRememberedKey(pair[0]))
  }
  catch {
    return []
  }
}

/** The facility's last assignment (key → field, '' for „nicht übernehmen“; see RememberedMapping); empty when there is none. */
export function rememberedMapping(db: Db, facilityId: number): RememberedMapping {
  return Object.fromEntries(storedPairs(db, facilityId))
}

/**
 * Keeps the assignment of an import by heading – a sheet of Bezugspersonen besides the Hauptblatt (isContactSheetName)
 * under contactSheetKey, every other sheet by the heading alone, the Hauptblatt's last (it wins) – merged into the
 * earlier one, the newest last, at most maxRemembered keys (the oldest go first). Headings only – never a sheet's or
 * file's name and never a child's data: a sheet any of whose headings looks like a value (headingLooksLikeValue: a
 * sheet without headings) is not kept; overlong headings and the names given to columns without one are left out.
 */
function rememberMapping(db: Db, facilityId: number, input: ChildImportInput, today: IsoDate): void {
  const now = new Map<string, ChildImportField | ''>()
  const order = [...input.sheets.keys()].filter(index => index !== input.main).concat(input.main)
  for (const index of order) {
    const sheet = input.sheets[index]!
    if (sheet.headings.some(heading => headingLooksLikeValue(heading, today))) continue
    const contacts = index !== input.main && isContactSheetName(sheet.name)
    sheet.headings.forEach((heading, column) => {
      const folded = foldHeading(heading)
      // The names given to columns without heading („Spalte C“) say nothing about the next file.
      if (!folded || folded.length > MAX_REMEMBERED_KEY || /^Spalte [A-Z]+$/.test(heading)) return
      const key = contacts ? contactSheetKey(heading) : folded
      now.delete(key)
      now.set(key, sheet.mapping[column] ?? '')
    })
  }
  if (now.size === 0) return
  const kept = [...storedPairs(db, facilityId).filter(([key]) => !now.has(key)), ...now].slice(-L.maxRemembered)
  writeSetting(db, settingKey(facilityId), JSON.stringify(kept))
}

// ---- checking the rows ------------------------------------------------------------

/** A child as it will be created. */
interface PlannedChild {
  master: ChildMasterInput
  contacts: ChildContactInput[]
  health: ChildHealthSaveInput | null
  consents: ConsentAnswerInput[]
  family: Partial<ChildFamilyInput> | null
}

interface CheckedRow extends ChildImportRowDto {
  planned: PlannedChild | null
}

/** A sheet checked: its table, the column of each field. */
interface CheckedSheet extends ChildImportSheetInput {
  columns: Map<ChildImportField, number>
}

/**
 * The input of a page before the sheets (one table) as one sheet, the Hauptblatt. Temporary, for a page still open
 * across the update: goes with the bare table of the schemas (server/schemas.ts) in the release after that.
 */
function sheetsOf(input: ChildImportInput | ChildImportTableInput): ChildImportInput {
  return 'sheets' in input ? input : { sheets: [{ name: '', ...input }], main: 0 }
}

/**
 * Every sheet's assignment must name a known field per column at most once (400 child_import_mapping_invalid), the
 * Hauptblatt a name and the birth date (400 child_import_mapping_incomplete), every other sheet a way to its child
 * (400 child_import_sheet_unmatched with the sheet's name); the rows must be as wide as the headings and the Hauptblatt
 * one of the sheets (400 invalid_input); all sheets together within the limits (413 child_import_too_big).
 */
function checkedInput(input: ChildImportInput, questions: readonly ChildImportQuestion[]): CheckedSheet[] {
  if (input.sheets.length === 0 || input.sheets.length > L.maxSheets || !Number.isInteger(input.main) || input.main < 0
    || input.main >= input.sheets.length) {
    throw new ServiceError(400, 'invalid_input')
  }
  const questionIds = new Set(questions.map(question => question.id))
  const parentQuestionIds = new Set(questions.filter(question => question.parentsChoice).map(question => question.id))
  let rows = 0
  let cells = 0
  const sheets = input.sheets.map((sheet): CheckedSheet => {
    if (sheet.mapping.length !== sheet.headings.length || sheet.rows.some(row => row.length !== sheet.headings.length)
      || (sheet.lines !== undefined && sheet.lines.length !== sheet.rows.length)) {
      throw new ServiceError(400, 'invalid_input')
    }
    rows += sheet.rows.length
    cells += sheet.rows.length * sheet.headings.length
    const columns = new Map<ChildImportField, number>()
    sheet.mapping.forEach((field, index) => {
      if (field === null) return
      const parsed = parseImportField(field)
      if (!parsed || (parsed.kind === 'consent' && !questionIds.has(parsed.questionId))
        || (parsed.kind === 'consentParent' && !parentQuestionIds.has(parsed.questionId)) || columns.has(field)) {
        throw new ServiceError(400, 'child_import_mapping_invalid')
      }
      columns.set(field, index)
    })
    return { ...sheet, columns }
  })
  if (rows > L.maxTotalRows || cells > L.maxTotalCells) throw new ServiceError(413, 'child_import_too_big')
  if (missingImportFields(input.sheets[input.main]!.mapping).length > 0) throw new ServiceError(400, 'child_import_mapping_incomplete')
  const unmatched = importSheetProblems(input.sheets, input.main)[0]
  if (unmatched) throw new ServiceError(400, 'child_import_sheet_unmatched', { sheet: sheetName(input.sheets[unmatched.sheet]!) })
  return sheets
}

/** A child without an entry date is created as a planned contract child. */
const NO_ENTRY_NOTE = 'Ohne Eintritt: steht danach unter „Planung“, noch nicht in der Kinderliste'

const tooLong = (label: string, max: number) => `${label}: zu lang (höchstens ${max} Zeichen)`
/** A value with a question mark is a doubt, not an answer: said so in front of what to write. */
const unclear = (raw: string) => (raw.includes('?') ? 'unklar – ' : '')
const yesNo = (label: string, raw: string) => `${label} „${raw}“: ${unclear(raw)}bitte ja oder nein`

/** The duplicate key of a child: name and birth date, compared as names are. */
const childKey = (firstName: string, lastName: string, birthDate: IsoDate) => `${foldName(firstName)}|${foldName(lastName)}|${birthDate}`
const nameKey = (firstName: string, lastName: string) => `${foldName(firstName)}|${foldName(lastName)}`

/** A Kind-Nummer as compared: like a name, and „007“ the same as „7“ (Excel drops the zeros of a number). */
function numberKey(text: string): string {
  const folded = foldName(text)
  return /^\d+$/.test(folded) ? folded.replace(/^0+(?=\d)/, '') : folded
}

const sheetName = (sheet: { name: string }) => sheet.name || 'Liste'

/** Where a value comes from: a sheet (its index) and the row in it. */
interface Source {
  sheet: number
  line: number
}

const DATE_FIELDS = new Set<ChildImportField>(['birthDate', 'entryDate', 'measlesProofDate'])
const YES_NO_FIELDS = new Set<ChildImportField>(['measlesProof'])
const CONTACT_FLAGS = new Set<ChildImportContactPart>(['mayPickUp', 'isGuardian'])

/**
 * Whether two values of a field say the same: dates and ja/nein as read (03.05.2021 = 2021-05-03, x = ja), Mädchen/
 * Junge and „Eltern sind“ as read (w = Mädchen, verh. = verheiratet), Staatsangehörigkeiten in any order, anything else as names are compared (case and spaces ignored).
 */
function sameValue(kind: ValueKind, a: string, b: string, today: IsoDate): boolean {
  if (kind === 'date') {
    const [x, y] = [parseImportDate(a, today), parseImportDate(b, today)]
    if (x !== INVALID && y !== INVALID) return x === y
  }
  else if (kind === 'yesNo') {
    const [x, y] = [parseYesNo(a), parseYesNo(b)]
    // „Masernschutz“ may hold its date.
    if (x !== INVALID && y !== INVALID) return x === y
  }
  else if (kind === 'consent') {
    // „ja (Mama)“ = „x Mama“; „ja“ and „ja (Mama)“ are not the same answer.
    const x = parseConsentAnswer(a)
    const y = parseConsentAnswer(b)
    if (x !== INVALID && y !== INVALID) return x?.value === y?.value && x?.mother === y?.mother && x?.father === y?.father
  }
  else if (kind === 'gender') {
    const [x, y] = [parseImportGender(a), parseImportGender(b)]
    if (x !== INVALID && y !== INVALID) return x === y
  }
  else if (kind === 'parentsStatus') {
    const [x, y] = [parseParentsStatus(a), parseParentsStatus(b)]
    if (x !== INVALID && y !== INVALID) return x === y
  }
  else if (kind === 'nationality') {
    const key = (text: string) => splitNationalities(text).map(foldName).sort().join('|')
    return key(a) === key(b)
  }
  return foldName(a) === foldName(b)
}

type ValueKind = 'date' | 'yesNo' | 'consent' | 'gender' | 'parentsStatus' | 'nationality' | 'text'

function valueKind(field: ChildImportField): ValueKind {
  if (DATE_FIELDS.has(field)) return 'date'
  const parsed = field.startsWith('consent:') ? parseImportField(field) : null
  if (parsed?.kind === 'consent') return 'consent'
  if (YES_NO_FIELDS.has(field) || parsed?.kind === 'consentParent') return 'yesNo'
  if (field === 'nationality' || field === 'secondNationality') return 'nationality'
  return field === 'gender' || field === 'parentsStatus' ? field : 'text'
}

/** A row of a sheet: its cells by field. */
interface SheetRow {
  sheet: number
  line: number
  value: (field: ChildImportField) => string
}

function sheetRow(sheets: readonly CheckedSheet[], sheet: number, index: number): SheetRow {
  const { columns, rows, lines } = sheets[sheet]!
  const cells = rows[index]!
  return {
    sheet, line: lines?.[index] ?? index + 2,
    value: (field) => {
      const column = columns.get(field)
      return column === undefined ? '' : (cells[column] ?? '').normalize('NFC').trim()
    },
  }
}

/** The child a row names: first and last name (from „Name“ when there is no column of each). */
function rowNames(sheet: CheckedSheet, row: SheetRow): { firstName: string; lastName: string } {
  const split = splitFullName(row.value('fullName'))
  return {
    firstName: (sheet.columns.has('firstName') ? row.value('firstName') : split.firstName).replace(/\s+/g, ' '),
    lastName: (sheet.columns.has('lastName') ? row.value('lastName') : split.lastName).replace(/\s+/g, ' '),
  }
}

/**
 * Finds the child of every row of the sheets other than the Hauptblatt: by the Kind-Nummer when both sheets have the
 * column (and the row a number; a name in the row must then be the child's), else by first and last name – narrowed by
 * the birth date when the row has one. A row that matches no child or several is skipped (with the reason). Returns the
 * rows per child (index into the Hauptblatt's rows), in the order of the sheets and their rows – at most maxRowsPerChild
 * (`overflow`: how many more there were) –, the skipped rows (the first maxSkippedListed, and their count) and per child
 * the rows that named it but were skipped (`near`: same name with another birth date, its number with another name).
 */
function matchRows(sheets: readonly CheckedSheet[], main: number, today: IsoDate): {
  matched: SheetRow[][]; overflow: number[]; near: string[][]; skipped: ChildImportSkippedRowDto[]; skippedCount: number
} {
  const mainSheet = sheets[main]!
  const people = mainSheet.rows.map((_, index) => {
    const row = sheetRow(sheets, main, index)
    const names = rowNames(mainSheet, row)
    const birthDate = parseImportDate(row.value('birthDate'), today)
    return { ...names, birthDate: birthDate === INVALID ? null : birthDate, number: numberKey(row.value('childNumber')), line: row.line }
  })
  const byNumber = new Map<string, number[]>()
  const byName = new Map<string, number[]>()
  const add = (map: Map<string, number[]>, key: string, index: number) => {
    const list = map.get(key)
    if (list) list.push(index)
    else map.set(key, [index])
  }
  people.forEach((person, index) => {
    if (person.number !== '') add(byNumber, person.number, index)
    if (person.firstName !== '' && person.lastName !== '') add(byName, nameKey(person.firstName, person.lastName), index)
  })

  const matched: SheetRow[][] = people.map(() => [])
  const overflow = people.map(() => 0)
  const near: string[][] = people.map(() => [])
  const skipped: ChildImportSkippedRowDto[] = []
  let skippedCount = 0
  const where = (sheet: CheckedSheet, line: number) => `Blatt „${sheetName(sheet)}“, Zeile ${line}`
  /** A skipped row that named this child (a few per child, enough to see what is missing). */
  const nearly = (at: number, text: string) => {
    if (near[at]!.length < NEAR_NOTES) near[at]!.push(text)
  }
  sheets.forEach((sheet, sheetIndex) => {
    if (sheetIndex === main) return
    const mode = sheetMatchMode(sheet.mapping, mainSheet.mapping)
    const hasNames = sheet.columns.has('fullName') || (sheet.columns.has('firstName') && sheet.columns.has('lastName'))
    sheet.rows.forEach((_, index) => {
      const row = sheetRow(sheets, sheetIndex, index)
      // The reason is written only for the rows listed (a row of several children names all their lines).
      const skip = (kind: 'none' | 'several', reason: () => string) => {
        skippedCount++
        if (skipped.length < L.maxSkippedListed) skipped.push({ sheet: sheetName(sheet), line: row.line, kind, reason: reason() })
      }
      const { firstName, lastName } = hasNames ? rowNames(sheet, row) : { firstName: '', lastName: '' }
      const named = firstName !== '' && lastName !== ''
      const shown = `${firstName} ${lastName}`.trim()
      let candidates: number[]
      const number = mode === 'number' ? numberKey(row.value('childNumber')) : ''
      if (number !== '') {
        candidates = byNumber.get(number) ?? []
        if (candidates.length === 0) return skip('none', () => `Kind-Nummer „${row.value('childNumber')}“ steht nicht im Hauptblatt`)
        if (candidates.length === 1 && named && nameKey(firstName, lastName) !== nameKey(people[candidates[0]!]!.firstName, people[candidates[0]!]!.lastName)) {
          const person = people[candidates[0]!]!
          nearly(candidates[0]!, `${where(sheet, row.line)} hat die Kind-Nummer, aber den Namen ${shown} – nicht übernommen`)
          return skip('none', () => `Kind-Nummer „${row.value('childNumber')}“ ist im Hauptblatt ${person.firstName} ${person.lastName}, hier steht ${shown}`)
        }
      }
      else if (named) {
        const sameName = byName.get(nameKey(firstName, lastName)) ?? []
        const birthRaw = row.value('birthDate')
        const birthDate = parseImportDate(birthRaw, today)
        if (birthDate === INVALID) return skip('none', () => `Geburtsdatum „${birthRaw}“ ist kein Datum`)
        candidates = birthDate === null ? sameName : sameName.filter(at => people[at]!.birthDate === null || people[at]!.birthDate === birthDate)
        if (candidates.length === 0) {
          for (const at of sameName) nearly(at, `${where(sheet, row.line)} hat ein anderes Geburtsdatum – nicht übernommen`)
          return skip('none', () => sameName.length > 0 ? `${shown} steht im Hauptblatt mit einem anderen Geburtsdatum` : `${shown} steht nicht im Hauptblatt`)
        }
      }
      else {
        return skip('none', () => mode === 'number' ? 'Ohne Kind-Nummer und ohne Vor- und Nachnamen des Kindes' : 'Ohne Vor- und Nachnamen des Kindes')
      }
      if (candidates.length > 1) {
        return skip('several', () => {
          // At most a few lines named (many children of one name would make a long text).
          const lines = candidates.slice(0, 10).map(at => people[at]!.line).join(', ') + (candidates.length > 10 ? ' …' : '')
          return `Passt zu mehreren Kindern im Hauptblatt (Zeilen ${lines}) – bitte eine Kind-Nummer oder das Geburtsdatum dazunehmen`
        })
      }
      const child = candidates[0]!
      if (matched[child]!.length < L.maxRowsPerChild) matched[child]!.push(row)
      else overflow[child]!++
    })
  })
  return { matched, overflow, near, skipped, skippedCount }
}

/** Skipped rows that named a child, noted at the child. */
const NEAR_NOTES = 3

/** The fields of a Bezugsperson, with their names in the messages. */
const CONTACT_WORDS: Record<ChildImportContactPart, string> = {
  name: 'Name', relation: 'Beziehung', phoneHome: 'Telefon', phoneMobile: 'Handy', phoneWork: 'Telefon Arbeit', email: 'E-Mail',
  mayPickUp: 'Abholberechtigt', isGuardian: 'Sorgeberechtigt',
}
const CONTACT_PARTS = Object.keys(CONTACT_WORDS) as ChildImportContactPart[]

/** A Bezugsperson as read from one row (a slot of it) – or several with the same full name –, before it is checked. */
interface ContactDraft {
  label: string
  values: Record<ChildImportContactPart, string>
  /** The relation the heading of the name column implies („Mutter“). */
  impliedRelation: string
  from: Source
  /** Every row it is read from (`from` first). */
  sources: Source[]
}

/**
 * The key under which two Bezugspersonen are one: the folded name when it has a first name and a surname (at least two
 * words); null for one word („Sonne“, „Mama“) or none – such a person is never merged with another.
 */
function personKey(name: string): string | null {
  const folded = foldName(name)
  return folded.split(/[\s,]+/).filter(Boolean).length >= 2 ? folded : null
}

/** Checks every row of the Hauptblatt with what the other sheets add (no writes): what would be created, or why not. */
function checkRows(db: Db, facilityId: number, raw: ChildImportInput, today: IsoDate): {
  rows: CheckedRow[]; skipped: ChildImportSkippedRowDto[]; skippedCount: number
} {
  const questions = importQuestions(db, facilityId)
  const sheets = checkedInput(raw, questions)
  const main = raw.main
  const mainSheet = sheets[main]!
  const groups = new Map(listGroups(db, facilityId).map(group => [foldName(group.name), group.id]))
  const careTypes = new Map(listCareTypes(db, facilityId).map(careType => [foldName(careType.name), careType.id]))
  const existing = new Set(db.select({ firstName: children.firstName, lastName: children.lastName, birthDate: children.birthDate })
    .from(children).where(eq(children.facilityId, facilityId)).all()
    .map(row => childKey(row.firstName, row.lastName, row.birthDate)))
  const seen = new Map<string, number>()
  const { matched, overflow, near, skipped, skippedCount } = matchRows(sheets, main, today)
  const labels = new Map(childImportFields(questions).map(option => [option.key, option.label]))
  const where = (source: Source) => `Blatt „${sheetName(sheets[source.sheet]!)}“, Zeile ${source.line}`

  const rows = mainSheet.rows.map((_, index): CheckedRow => {
    const own = sheetRow(sheets, main, index)
    const line = own.line
    const others = matched[index]!
    const problems: string[] = []
    if (overflow[index]! > 0) problems.push(`Mehr als ${L.maxRowsPerChild} Zeilen auf anderen Blättern gehören zu diesem Kind`)

    // One value per field: the Hauptblatt's, filled up from the other sheets; two different values are a conflict.
    const merged = new Map<ChildImportField, { value: string; from: Source }>()
    const conflicts = new Set<ChildImportField>()
    for (const row of [own, ...others]) {
      for (const [field] of sheets[row.sheet]!.columns) {
        if (field.startsWith('contact') || (row.sheet !== main && CHILD_IMPORT_KEY_FIELDS.includes(field))) continue
        const value = row.value(field)
        if (value === '') continue
        const before = merged.get(field)
        if (!before) merged.set(field, { value, from: { sheet: row.sheet, line: row.line } })
        else if (!conflicts.has(field) && !sameValue(valueKind(field), before.value, value, today)) {
          conflicts.add(field)
          problems.push(`${labels.get(field) ?? field}: „${before.value}“ (${where(before.from)}) und „${value}“ (${where({ sheet: row.sheet, line: row.line })}) sind verschieden`)
        }
      }
    }
    /** Where a value from another sheet comes from, for its message („ (Blatt „Gesundheit“, Zeile 4)“). */
    const at = (field: ChildImportField) => {
      const from = merged.get(field)?.from
      return from && from.sheet !== main ? ` (${where(from)})` : ''
    }
    const value = (field: ChildImportField) => merged.get(field)?.value ?? ''
    const text = (field: ChildImportField, label: string, max: number) => {
      const result = value(field)
      if (result.length > max) problems.push(tooLong(label, max) + at(field))
      return result
    }
    const date = (field: ChildImportField, label: string) => {
      const rawDate = value(field)
      const parsed = parseImportDate(rawDate, today)
      if (parsed === INVALID) {
        problems.push(`${label} „${rawDate}“ ist kein Datum${at(field)}`)
        return null
      }
      return parsed
    }

    // Stammdaten (name and birth date from the Hauptblatt only).
    const { firstName, lastName } = rowNames(mainSheet, own)
    if (firstName === '') problems.push('Vorname fehlt')
    else if (firstName.length > 100) problems.push(tooLong('Vorname', 100))
    if (lastName === '') problems.push('Nachname fehlt')
    else if (lastName.length > 100) problems.push(tooLong('Nachname', 100))
    const birthDate = date('birthDate', 'Geburtsdatum')
    if (birthDate === null && value('birthDate') === '') problems.push('Geburtsdatum fehlt')
    if (birthDate !== null && birthDate > today) problems.push('Geburtsdatum liegt in der Zukunft')
    const genderRaw = value('gender')
    const gender = parseImportGender(genderRaw)
    if (gender === INVALID) problems.push(`Geschlecht „${genderRaw}“: bitte Mädchen oder Junge (auch w oder m) oder leer lassen${at('gender')}`)
    const birthPlace = text('birthPlace', 'Geburtsort', 100)
    // One column may hold both („deutsch / türkisch“), a second column the other one.
    const nationalities = splitNationalities(`${value('nationality')}\n${value('secondNationality')}`)
    const nationalityFrom = value('nationality') ? at('nationality') : at('secondNationality')
    if (nationalities.length > 2) problems.push(`Staatsangehörigkeit „${nationalities.join(', ')}“: höchstens zwei${nationalityFrom}`)
    else if (nationalities.some(nationality => nationality.length > 100)) problems.push(tooLong('Staatsangehörigkeit', 100) + nationalityFrom)
    const familyLanguage = text('familyLanguage', 'Familiensprache', 100)
    const parentsRaw = value('parentsStatus')
    const parentsStatus = parseParentsStatus(parentsRaw)
    if (parentsStatus === INVALID) {
      problems.push(`Eltern sind „${parentsRaw}“: bitte ${Object.values(PARENTS_STATUS_LABELS).join(', ')} oder leer lassen${at('parentsStatus')}`)
    }
    const place = [value('zip'), value('city')].filter(Boolean).join(' ')
    const address = value('address') || [value('street'), place].filter(Boolean).join(', ')
    if (address.length > 500) problems.push(tooLong('Adresse', 500))
    const entryDate = date('entryDate', 'Eintritt')
    const groupName = value('group')
    const groupId = groupName === '' ? null : groups.get(foldName(groupName)) ?? null
    if (groupName !== '' && groupId === null) problems.push(`Gruppe „${groupName}“ gibt es in dieser Einrichtung nicht${at('group')}`)
    const careTypeName = value('careType')
    const careTypeId = careTypeName === '' ? null : careTypes.get(foldName(careTypeName)) ?? null
    if (careTypeName !== '' && careTypeId === null) problems.push(`Betreuungsform „${careTypeName}“ gibt es in dieser Einrichtung nicht${at('careType')}`)
    const note = text('note', 'Notiz', 2000)

    // Bezugspersonen: one for each slot of a row with any value – the Hauptblatt's first, then each row of the other
    // sheets; the same full name twice is one person (its values filled up, two different values a conflict). One
    // more than maxContactsPerChild and the child is red: the rest is not read.
    const drafts: ContactDraft[] = []
    const byPerson = new Map<string, ContactDraft>()
    collect: for (const row of [own, ...others]) {
      const sheet = sheets[row.sheet]!
      for (let slot = 1; slot <= L.maxContacts; slot++) {
        const values = Object.fromEntries(CONTACT_PARTS.map(part => [part, row.value(contactField(slot, part))])) as ContactDraft['values']
        if (CONTACT_PARTS.every(part => values[part] === '')) continue
        const nameColumn = sheet.columns.get(contactField(slot, 'name'))
        const from = { sheet: row.sheet, line: row.line }
        const impliedRelation = nameColumn === undefined ? '' : relationOfHeading(sheet.headings[nameColumn] ?? '')
        const key = personKey(values.name)
        const same = key === null ? undefined : byPerson.get(key)
        if (!same) {
          if (drafts.length === L.maxContactsPerChild) {
            problems.push(`Mehr als ${L.maxContactsPerChild} Bezugspersonen`)
            break collect
          }
          const label = row.sheet === main ? contactGroupLabel(slot) : `Bezugsperson (${where(from)})`
          const draft: ContactDraft = { label, values, impliedRelation, from, sources: [from] }
          drafts.push(draft)
          if (key !== null) byPerson.set(key, draft)
          continue
        }
        same.sources.push(from)
        for (const part of CONTACT_PARTS) {
          const next = values[part]
          // A relation the heading implies („Mutter“) counts as given, against a „Vater“ elsewhere.
          const before = part === 'relation' ? same.values.relation || same.impliedRelation : same.values[part]
          const after = part === 'relation' ? next || impliedRelation : next
          if (after === '') continue
          if (before === '') same.values[part] = after
          else if (!sameValue(CONTACT_FLAGS.has(part) ? 'yesNo' : 'text', before, after, today)) {
            problems.push(`Bezugsperson „${same.values.name}“: ${CONTACT_WORDS[part]} „${before}“ (${where(same.from)}) und „${after}“ (${where(from)}) sind verschieden`)
          }
        }
      }
    }
    const contacts: ChildContactInput[] = drafts.map(({ label, values, impliedRelation }) => {
      const limited = (part: ChildImportContactPart, max: number) => {
        if (values[part].length > max) problems.push(tooLong(`${label}: ${CONTACT_WORDS[part]}`, max))
        return values[part]
      }
      const name = limited('name', 100).replace(/\s+/g, ' ')
      if (name === '') problems.push(`${label}: Name fehlt`)
      const flag = (part: 'mayPickUp' | 'isGuardian') => {
        const parsed = parseYesNo(values[part])
        if (parsed === INVALID) problems.push(yesNo(`${label}: ${CONTACT_WORDS[part]}`, values[part]))
        return parsed === true
      }
      // „-“ is no address, as with the ja/nein columns.
      const email = /^[-–]$/.test(values.email) ? '' : limited('email', CONTACT_LIMITS.email)
      if (email !== '' && email.length <= CONTACT_LIMITS.email && !isEmailAddress(email)) {
        problems.push(`${label}: E-Mail „${email}“ ist keine gültige E-Mail-Adresse`)
      }
      return {
        name, relation: limited('relation', 100) || impliedRelation,
        phoneHome: limited('phoneHome', 50),
        phoneMobile: limited('phoneMobile', 50),
        phoneWork: limited('phoneWork', 50),
        email,
        isGuardian: flag('isGuardian'),
        mayPickUp: flag('mayPickUp'),
        emergencyRank: null, contactBan: false, contactBanNote: '', note: '',
      }
    })

    // Gesundheit: only when a field of it holds a value.
    let health: ChildHealthSaveInput | null = null
    const healthFields = ['allergies', 'pediatricianName', 'pediatricianPhone', 'healthInsurance', 'measlesProof', 'measlesProofDate', 'medications'] as const
    if (healthFields.some(field => value(field) !== '')) {
      const proofRaw = value('measlesProof')
      let measlesProof = parseYesNo(proofRaw)
      let measlesProofDate = date('measlesProofDate', 'Masernschutz: Datum')
      if (measlesProof === INVALID) {
        // A date in the column „Masernschutz“ is the proof with its date.
        const asDate = parseImportDate(proofRaw, today)
        if (asDate !== null && asDate !== INVALID) {
          measlesProof = true
          measlesProofDate ??= asDate
        }
        else {
          problems.push(yesNo('Masernschutz', proofRaw) + at('measlesProof'))
          measlesProof = null
        }
      }
      if (measlesProof === null && measlesProofDate !== null) measlesProof = true
      health = {
        measlesProof, measlesProofDate, infectionBriefingDate: null,
        allergies: text('allergies', 'Allergien', 2000),
        pediatricianName: text('pediatricianName', 'Kinderarzt', 200),
        pediatricianPhone: text('pediatricianPhone', 'Kinderarzt (Telefon)', 50),
        healthInsurance: text('healthInsurance', 'Krankenkasse', 200),
        medications: text('medications', 'Medikamente', 2000),
      }
    }

    // Einwilligungen: ja/nein per question; empty = keine Angabe. A question with „Mama / Papa auswählen“ takes the
    // parents from its column („ja (Mama)“, „beide“) and from a column per parent (ja/x = ticked); a tick makes an empty
    // answer a ja, but never a nein.
    const consents: ConsentAnswerInput[] = []
    const parentAnswers: string[] = []
    for (const question of questions) {
      const field = consentField(question.id)
      const name = question.short.trim() || question.text.trim()
      const rawAnswer = value(field)
      const parsed = parseConsentAnswer(rawAnswer)
      if (parsed === INVALID) {
        problems.push(`Einwilligung „${name}“ „${rawAnswer}“: ${unclear(rawAnswer)}bitte ja oder nein${question.parentsChoice ? ' (bei ja auch mit Mama / Papa)' : ''}${at(field)}`)
        continue
      }
      if (!question.parentsChoice) {
        if (parsed && (parsed.mother || parsed.father)) {
          problems.push(`Einwilligung „${name}“ „${rawAnswer}“: Mama / Papa wird bei dieser Frage nicht gefragt (einschaltbar unter Einstellungen → Kinder → Einwilligungen)${at(field)}`)
        }
        else if (parsed) consents.push({ questionId: question.id, value: parsed.value })
        continue
      }
      const ticks = { mother: parsed?.mother ?? false, father: parsed?.father ?? false }
      let tickProblem = false
      for (const parent of ['mother', 'father'] as const) {
        const tickField = consentParentField(question.id, parent)
        const rawTick = value(tickField)
        const tick = parseConsentTick(rawTick, parent)
        if (tick === INVALID) {
          problems.push(`${labels.get(tickField) ?? tickField} „${rawTick}“: ${unclear(rawTick)}bitte ja oder leer${at(tickField)}`)
          tickProblem = true
        }
        else if (tick === true) ticks[parent] = true
        else if (tick === false && parsed?.[parent]) {
          // „ja (Mama, Papa)“ and „nein“ in the column of Papa: a consent must be clear – never the „ja“ silently.
          problems.push(`Einwilligung „${name}“: ${PARENT_LABELS[parent]} „${rawTick}“ (${where(merged.get(tickField)!.from)}) und „${rawAnswer}“ (${where(merged.get(field)!.from)}) widersprechen sich`)
          tickProblem = true
        }
      }
      if (tickProblem) continue
      const ticked = ticks.mother || ticks.father
      if (parsed?.value === false && ticked) {
        problems.push(`Einwilligung „${name}“: Mama / Papa nur bei ja (hier steht „${rawAnswer}“)${at(field)}`)
        continue
      }
      if (parsed === null && !ticked) continue
      if (parsed?.value === false) {
        consents.push({ questionId: question.id, value: false })
        continue
      }
      consents.push({ questionId: question.id, value: true, mother: ticks.mother, father: ticks.father })
      parentAnswers.push(`${name}: ${ticked ? `ja (${parentsText(ticks)})` : 'ja'}`)
    }

    const filled = [
      ...(birthPlace ? ['Geburtsort'] : []), ...(nationalities.length > 0 ? ['Staatsangehörigkeit'] : []),
      ...(familyLanguage ? ['Familiensprache'] : []), ...(parentsRaw ? ['Eltern sind'] : []),
      ...(address ? ['Adresse'] : []), ...(note ? ['Notiz'] : []),
      ...(health?.allergies ? ['Allergien'] : []), ...(health?.pediatricianName || health?.pediatricianPhone ? ['Kinderarzt'] : []),
      ...(health?.healthInsurance ? ['Krankenkasse'] : []),
      ...(health && health.measlesProof !== null ? ['Masernschutz'] : []), ...(health?.medications ? ['Medikamente'] : []),
      ...(consents.length > 0 ? [consents.length === 1 ? '1 Einwilligung' : `${consents.length} Einwilligungen`] : []),
      ...parentAnswers,
    ]
    const row: CheckedRow = {
      index, line, name: `${firstName} ${lastName}`.trim() || '(ohne Namen)', birthDate, group: groupName, contacts: contacts.length,
      people: drafts.map((draft): ChildImportPersonDto => ({
        name: draft.values.name.replace(/\s+/g, ' '), relation: draft.values.relation || draft.impliedRelation,
        sources: draft.sources.map(where),
      })),
      filled, sheets: [...new Set(others.map(other => sheetName(sheets[other.sheet]!)))],
      status: problems.length > 0 ? 'error' : 'ok', problems, notes: [], planned: null,
    }
    if (row.status === 'error') return row
    const key = childKey(firstName, lastName, birthDate!)
    if (existing.has(key)) {
      return { ...row, status: 'duplicate', problems: ['Gibt es schon in dieser Einrichtung (gleicher Name und Geburtsdatum) – wird nicht angelegt'] }
    }
    const earlier = seen.get(key)
    if (earlier !== undefined) return { ...row, status: 'duplicate', problems: [`Steht schon in Zeile ${earlier} der Liste – wird nur einmal angelegt`] }
    seen.set(key, line)
    if (entryDate === null) row.notes.push(NO_ENTRY_NOTE)
    row.notes.push(...near[index]!)
    row.planned = {
      master: {
        lastName, firstName, birthDate: birthDate!, gender: gender === INVALID ? null : gender, address, groupId, careTypeId,
        birthPlace, nationality: nationalities[0] ?? '', secondNationality: nationalities[1] ?? '', familyLanguage,
        entryDate, plannedEntryDate: null, admissionStatus: 'contract', waitlistedOn: null, infoMeetingDate: null,
        schoolStartDate: null, primarySchool: '', schoolDistrict: '', keyEducatorId: null, note, futureSchoolContactId: null,
      },
      contacts, health, consents, family: parentsStatus && parentsStatus !== INVALID ? { parentsStatus } : null,
    }
    return row
  })
  return { rows, skipped, skippedCount }
}

// ---- creating -------------------------------------------------------------------

/** Why a service refused a row, as the preview says it. */
const SERVICE_REASONS: Record<string, string> = {
  would_deregister: 'Würde sofort automatisch abgemeldet, weil der Schulstart schon erreicht ist',
  birth_date_in_future: 'Geburtsdatum liegt in der Zukunft',
  invalid_date: 'Ein Datum ist ungültig',
  name_required: 'Vor- oder Nachname fehlt',
  group_not_found: 'Gruppe nicht gefunden',
  group_read_only: 'In dieser Gruppe darfst du keine Kinder anlegen',
  care_type_not_found: 'Betreuungsform nicht gefunden',
  contact_name_required: 'Name einer Bezugsperson fehlt',
  consent_question_not_found: 'Eine Einwilligungsfrage gibt es nicht mehr',
  consent_question_hidden: 'Eine Einwilligungsfrage ist ausgeblendet',
}
const serviceReason = (error: ServiceError) => SERVICE_REASONS[error.code] ?? `Kann nicht angelegt werden (${error.code})`

/**
 * Creates one child with its Bezugspersonen, Gesundheit and Einwilligungen through the services of the record. The
 * automatic leaving is checked by the caller, once for all rows (`leavingRows`).
 */
function createPlanned(db: Db, actor: ChildActor, facilityId: number, planned: PlannedChild, today: IsoDate, now: Date): number {
  const id = createChild(db, actor, facilityId, planned.master, now, { leavingChecked: true })
  for (const contact of planned.contacts) addContact(db, actor, facilityId, id, contact, today, now)
  if (planned.family) updateChildFamily(db, actor, facilityId, id, planned.family, today, now)
  if (planned.health) updateChildHealth(db, actor, facilityId, id, planned.health, today, now)
  if (planned.consents.length > 0) updateChildConsents(db, actor, facilityId, id, planned.consents, today, now)
  return id
}

/**
 * The rows whose new child the next run of the automatic leaving would deregister at once (`createChild` refuses such a
 * child one by one, 409 would_deregister): asked once after all children are written, inside the same transaction –
 * the leaving's selection of one child does not depend on the others, so this is the same answer as per child, without
 * reading all children of the facility again for every row. Empty while the switch is off.
 */
function leavingRows(db: Db, facilityId: number, created: Map<number, CheckedRow>, today: IsoDate): CheckedRow[] {
  if (created.size === 0 || !getSchoolSettings(db, facilityId).autoLeave) return []
  return schoolLeavers(db, facilityId, today).flatMap(leaver => created.get(leaver.id) ?? [])
    .sort((a, b) => a.index - b.index)
}

const WOULD_DEREGISTER = SERVICE_REASONS.would_deregister!

/** Thrown to roll the preview's trial run back. */
const TRIAL_RUN = Symbol('trial run')

/**
 * The preview: every child of the Hauptblatt checked with what the other sheets add, then the creatable ones created in
 * a transaction that is always rolled back (a trial run through the real services, so the preview finds what
 * „Übernehmen“ would refuse – e.g. a child whose school start has passed). Nothing is kept. `skipped`: the rows of
 * the other sheets that match no child or several.
 */
export function previewChildImport(
  db: Db, actor: ChildActor, facilityId: number, input: ChildImportInput | ChildImportTableInput, now: Date = new Date(),
): ChildImportPreviewDto {
  const today = todayIso(now)
  const { rows, skipped, skippedCount } = checkRows(db, facilityId, sheetsOf(input), today)
  try {
    db.transaction((tx) => {
      const created = new Map<number, CheckedRow>()
      for (const row of rows) {
        if (!row.planned) continue
        try {
          created.set(tx.transaction(savepoint => createPlanned(savepoint, actor, facilityId, row.planned!, today, now)), row)
        }
        catch (error) {
          if (!(error instanceof ServiceError)) throw error
          row.status = 'error'
          row.problems = [serviceReason(error)]
        }
      }
      for (const row of leavingRows(tx, facilityId, created, today)) {
        row.status = 'error'
        row.problems = [WOULD_DEREGISTER]
      }
      throw TRIAL_RUN
    })
  }
  catch (error) {
    if (error !== TRIAL_RUN) throw error
  }
  return { rows: rows.map(({ planned: _, ...row }) => (row.status === 'ok' ? row : { ...row, notes: [] })), skipped, skippedCount }
}

/**
 * „Übernehmen“: the children `include` names (indexes into the rows of the Hauptblatt) are checked again – with the rows
 * of the other sheets – and created in one transaction; the facility's assignment is remembered and `onCreated` runs in
 * the same transaction (the access log entry). A row that is not creatable (any more) – an error, a duplicate, a
 * refusal of a service – undoes the whole import (409 child_import_row_failed with its line and reason): nothing is
 * created, the preview is to be checked again. Without a row: 400 child_import_nothing.
 */
export function commitChildImport(
  db: Db, actor: ChildActor, facilityId: number, body: (ChildImportInput | ChildImportTableInput) & { include: number[] }, now: Date = new Date(),
  onCreated?: (tx: Db, created: number) => void,
): ChildImportResultDto {
  const today = todayIso(now)
  const input = sheetsOf(body)
  const include = new Set(body.include)
  if (include.size === 0) throw new ServiceError(400, 'child_import_nothing')
  const mainRows = input.sheets[input.main]?.rows.length ?? 0
  if ([...include].some(index => !Number.isInteger(index) || index < 0 || index >= mainRows)) throw new ServiceError(400, 'invalid_input')
  const rows = checkRows(db, facilityId, input, today).rows.filter(row => include.has(row.index))
  return db.transaction((tx) => {
    const created = new Map<number, CheckedRow>()
    for (const row of rows) {
      if (!row.planned) throw new ServiceError(409, 'child_import_row_failed', { line: row.line, reason: row.problems[0] ?? '' })
      try {
        created.set(createPlanned(tx, actor, facilityId, row.planned, today, now), row)
      }
      catch (error) {
        if (error instanceof ServiceError) throw new ServiceError(409, 'child_import_row_failed', { line: row.line, reason: serviceReason(error) })
        throw error
      }
    }
    const leaving = leavingRows(tx, facilityId, created, today)[0]
    if (leaving) throw new ServiceError(409, 'child_import_row_failed', { line: leaving.line, reason: WOULD_DEREGISTER })
    rememberMapping(tx, facilityId, input, today)
    onCreated?.(tx, created.size)
    return { created: created.size, planned: rows.filter(row => row.planned!.master.entryDate === null).length }
  })
}
