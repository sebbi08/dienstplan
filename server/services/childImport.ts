import { eq } from 'drizzle-orm'
import { PARENT_LABELS, parentsText } from '../../shared/domain/childConsents'
import { PARENTS_STATUS_LABELS, SIBLINGS_MAX, normalizedLanguages } from '../../shared/domain/children'
import { CONTACT_LIMITS, isEmailAddress } from '../../shared/domain/contacts'
import {
  CHILD_IMPORT_BANK_FIELDS, CHILD_IMPORT_CONTACT_PARTS, CHILD_IMPORT_KEY_FIELDS, CHILD_IMPORT_LIMITS, INVALID, childImportFields, isBlankCell, mayImportField, namesLaterField, parseImportCount, columnName, contactField, headingLooksLikeValue, contactGroupLabel,
  consentField, consentParentField, foldHeading, foldName, importSheetProblems, parseConsentAnswer, parseConsentTick, parseImportDate, parseImportField, parseImportGender, parseParentsStatus, parseYesNo, relationOfHeading,
  contactSheetKey, isContactSheetName, isEmptyImportRow, isKnownHeading, isRememberedKey, saysNothingKnown, sheetMatchMode, splitFullName, splitNationalities, suggestChildImportMapping, missingImportFields,
  type ChildImportAccess, type ChildImportBankField, type ChildImportContactPart, type ChildImportField, type ChildImportFileDto, type ChildImportInput, type ChildImportPreviewDto,
  type ChildImportPersonDto, type ChildImportQuestion, type ChildImportResultDto, type ChildImportRowDto, type ChildImportSheetDto, type ChildImportSheetInput,
  type ChildImportSkippedRowDto, type ChildImportTableInput, type RememberedMapping,
} from '../../shared/domain/childImport'
import { todayIso } from '../../shared/domain/dates'
import { can } from '../../shared/domain/permissions'
import { ibanError, maskIban, normalizeIban } from '../../shared/domain/personnel'
import { csvTable, decodeCsvBytes } from '../../shared/domain/schoolDistricts'
import type { IsoDate } from '../../shared/domain/types'
import type { ChildBankInput, ChildContactInput, ChildFamilyInput, ChildHealthSaveInput, ChildMasterInput, ConsentAnswerInput } from '../../shared/types/api'
import type { Db } from '../db/client'
import { children } from '../db/schema'
import { seesRestrictedMaster, type ChildActor, type ChildViewer } from '../lib/childViewer'
import { ServiceError } from '../lib/errors'
import { isZip, readXlsxSheets, type XlsxRow, type XlsxSheet } from '../lib/xlsx'
import { readSetting, writeSetting } from './appSettings'
import { listCareTypes } from './careTypes'
import { seesBankDetails, setBankDetails } from './childBank'
import { addContact } from './childContacts'
import { consentQuestionsOf } from './childConsents'
import { updateChildFamily } from './childFamily'
import { createChild, leaveChild, updateChildConsents, updateChildHealth } from './children'
import { listGroups } from './groups'
import { getSchoolSettings, schoolLeavers } from './schoolChildren'

/**
 * „Kinder übernehmen“ (docs/BETRIEB.md; shared/domain/childImport.ts): an Excel list (.xlsx, every sheet) or a CSV file
 * read into tables – in memory only, the file is never stored –, the rows of the Hauptblatt checked as children with the
 * rows of the other ticked sheets merged in (the preview writes nothing), and then created in one transaction through
 * the services of „Kind anlegen“, the Bezugspersonen, Familie, Gesundheit, Einwilligungen and Bankdaten (the same checks,
 * the same defaults: a contract child, section stamps of the person). The protected fields are offered to and accepted
 * from only those who may see them in the record (`importAccess`). The facility's last assignment is kept by sheet and
 * heading (app setting, no personal data).
 */

const L = CHILD_IMPORT_LIMITS
/** The start of an old Excel file (.xls) and of a password-protected .xlsx (both OLE compound files). */
const OLE_MAGIC = Buffer.from([0xD0, 0xCF, 0x11, 0xE0])
/** Rows above the headings of a sheet that may be title lines (plus the headings). */
const TITLE_ROWS = 6

type ImportViewer = Pick<ChildViewer, 'permissions' | 'onTablet'>

/** Which protected fields the viewer may take over: those of the record he sees, and the Bankdaten he may change. */
export function importAccess(viewer: ImportViewer): ChildImportAccess {
  return { restricted: seesRestrictedMaster(viewer), bank: seesBankDetails(viewer) && can(viewer.permissions, 'children.edit') }
}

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
export function sheetProblemText(code: string, details: Record<string, unknown>): string {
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
 * The sheets of an uploaded Excel list (.xlsx) or CSV file (one sheet) as rows of texts, within the limits of
 * CHILD_IMPORT_LIMITS; the errors are those of readChildImportFile. Also for the steps of an Einarbeitungs-Checkliste
 * (server/services/onboardingTemplates.ts).
 */
export async function readListFile(file: { data: Buffer; filename: string }): Promise<{ raw: XlsxSheet[]; workbook: boolean; fileName: string }> {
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
  return { raw, workbook, fileName }
}

/**
 * Reads an uploaded Excel list (.xlsx: every sheet, in the order of the workbook) or CSV file (one sheet) into one table
 * per sheet for the assignment, with the facility's fields the viewer may take over and the suggested assignment of each sheet; nothing is
 * stored. A sheet over a limit of its own (rows, columns, a long cell) is listed with the reason and without rows; when
 * no sheet has a child left, the file is refused (the first sheet's limit, else 422 child_import_no_rows). 413
 * child_import_file_too_large over 5 MB, child_import_too_big over the limits of all sheets together, 400
 * child_import_file_xls for an old Excel file or a password-protected one, 400 child_import_file_type for anything
 * else, plus the errors of the readers (server/lib/xlsx.ts).
 */
export async function readChildImportFile(
  db: Db, viewer: ImportViewer, facilityId: number, file: { data: Buffer; filename: string }, now: Date = new Date(),
): Promise<ChildImportFileDto> {
  const { raw, workbook, fileName } = await readListFile(file)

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
  const access = importAccess(viewer)
  tidyRememberedMapping(db, facilityId, questions)
  const remembered = rememberedMapping(db, facilityId)
  const today = todayIso(now)
  // Whether a sheet sounds like Bezugspersonen counts only next to another sheet (alone it is the Hauptblatt).
  const several = tables.filter(entry => entry.table).length > 1
  return {
    fileName, workbook, fields: childImportFields(questions, access),
    sheets: tables.map(({ sheet, table, unusable }): ChildImportSheetDto => {
      const headings = table?.headings ?? []
      const suggestion = suggestChildImportMapping(headings, questions, remembered, workbook && several ? sheet.name : '', access)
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

/**
 * „nicht übernehmen“ chosen although a field was suggested, as it is stored. An empty field is an entry from before that:
 * it was written for every column without a field, also for one the import had no field for yet.
 */
const SKIPPED = '-'

/**
 * The stored pairs [key, field], oldest first (key: a folded heading, or contactSheetKey, of words the import knows, see
 * `isKnownHeading`; others – earlier versions kept any heading, also a value – are dropped, as are the empty fields that
 * hold no decision, see `namesLaterField`).
 */
function storedPairs(db: Db, facilityId: number, questions: readonly ChildImportQuestion[]): [string, string][] {
  const stored = readSetting(db, settingKey(facilityId))
  if (!stored) return []
  try {
    const parsed: unknown = JSON.parse(stored)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((pair): pair is [string, string] =>
      Array.isArray(pair) && pair.length === 2 && typeof pair[0] === 'string' && typeof pair[1] === 'string' && isRememberedKey(pair[0])
      && isKnownHeading(pair[0], questions) && !(pair[1] === '' && namesLaterField(pair[0])))
  }
  catch {
    return []
  }
}

/** The facility's last assignment (key → field, '' for „nicht übernehmen“; see RememberedMapping); empty when there is none. */
export function rememberedMapping(db: Db, facilityId: number): RememberedMapping {
  return Object.fromEntries(storedPairs(db, facilityId, importQuestions(db, facilityId)).map(([key, field]) => [key, field === SKIPPED ? '' : field]))
}

/** Writes the remembered assignment without what `storedPairs` drops, so a value kept earlier leaves the database too. */
function tidyRememberedMapping(db: Db, facilityId: number, questions: readonly ChildImportQuestion[]): void {
  const stored = readSetting(db, settingKey(facilityId))
  if (!stored) return
  const tidy = JSON.stringify(storedPairs(db, facilityId, questions))
  if (tidy !== stored) writeSetting(db, settingKey(facilityId), tidy)
}

/**
 * Keeps the assignment of an import by heading – a sheet of Bezugspersonen besides the Hauptblatt (isContactSheetName)
 * under contactSheetKey, every other sheet by the heading alone, the Hauptblatt's last (it wins) – merged into the
 * earlier one, the newest last, at most maxRemembered keys (the oldest go first). Headings only – never a sheet's or
 * file's name and never a child's data: only headings of words the import knows (isKnownHeading) are kept, and none of a
 * sheet any of whose headings looks like a value (headingLooksLikeValue: a sheet without headings).
 * „nicht übernehmen“ is kept only when it was a decision, i.e. a field had been suggested for the column: a column the
 * import knows no field for today may have one after an update. What the actor may not take over (`access`) was neither
 * offered nor decided: the entry of somebody who may stays.
 */
function rememberMapping(db: Db, facilityId: number, input: ChildImportInput, today: IsoDate, access: ChildImportAccess): void {
  const questions = importQuestions(db, facilityId)
  tidyRememberedMapping(db, facilityId, questions)
  const stored = storedPairs(db, facilityId, questions)
  const before = new Map(stored)
  const offered = new Set(childImportFields(questions, access).map(option => option.key))
  const now = new Map<string, string>()
  /** Headings whose earlier entry goes without a new one. */
  const forgotten = new Set<string>()
  const order = [...input.sheets.keys()].filter(index => index !== input.main).concat(input.main)
  for (const index of order) {
    const sheet = input.sheets[index]!
    if (sheet.headings.some(heading => headingLooksLikeValue(heading, today))) continue
    const contacts = index !== input.main && isContactSheetName(sheet.name)
    const suggested = suggestChildImportMapping(sheet.headings, questions, {}, input.sheets.length > 1 ? sheet.name : '', access).mapping
    sheet.headings.forEach((heading, column) => {
      const folded = foldHeading(heading)
      if (folded.length > MAX_REMEMBERED_KEY || !isKnownHeading(folded, questions)) return
      const key = contacts ? contactSheetKey(heading) : folded
      const earlier = before.get(key)
      const field = sheet.mapping[column] ?? null
      if (field === null && earlier && earlier !== SKIPPED && parseImportField(earlier) && !offered.has(earlier)) return
      now.delete(key)
      forgotten.delete(key)
      if (field !== null) now.set(key, field)
      else if (suggested[column] || earlier === SKIPPED) now.set(key, SKIPPED)
      else forgotten.add(key)
    })
  }
  if (now.size === 0) return
  const kept = [...stored.filter(([key]) => !now.has(key) && !forgotten.has(key)), ...now].slice(-L.maxRemembered)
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
  bank: ChildBankInput | null
  /** The Entlassdatum after today: entered as the planned Abmeldung. */
  leftOn: IsoDate | null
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
 * (400 child_import_sheet_unmatched with the sheet's name), and no field the actor may not take over (403 forbidden); the rows must be as wide as the headings and the Hauptblatt
 * one of the sheets (400 invalid_input); all sheets together within the limits (413 child_import_too_big).
 */
function checkedInput(input: ChildImportInput, questions: readonly ChildImportQuestion[], access: ChildImportAccess): CheckedSheet[] {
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
      if (!mayImportField(field, access)) throw new ServiceError(403, 'forbidden')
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

const DATE_FIELDS = new Set<ChildImportField>(['birthDate', 'entryDate', 'leftOn', 'registeredOn', 'mandateValidFrom', 'measlesProofDate'])
const YES_NO_FIELDS = new Set<ChildImportField>(['measlesProof', 'singleParent', 'parentFromAbroad'])
const COUNT_FIELDS = new Set<ChildImportField>(['siblingsTotal', 'siblingsHere'])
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
  else if (kind === 'count') {
    const [x, y] = [parseImportCount(a, SIBLINGS_MAX), parseImportCount(b, SIBLINGS_MAX)]
    if (x !== INVALID && y !== INVALID) return x === y
  }
  else if (kind === 'account') return normalizeIban(a) === normalizeIban(b)
  return foldName(a) === foldName(b)
}

type ValueKind = 'date' | 'yesNo' | 'consent' | 'gender' | 'parentsStatus' | 'nationality' | 'count' | 'account' | 'text'

function valueKind(field: ChildImportField): ValueKind {
  if (DATE_FIELDS.has(field)) return 'date'
  const parsed = field.startsWith('consent:') ? parseImportField(field) : null
  if (parsed?.kind === 'consent') return 'consent'
  if (YES_NO_FIELDS.has(field) || parsed?.kind === 'consentParent') return 'yesNo'
  if (field === 'nationality' || field === 'secondNationality') return 'nationality'
  if (COUNT_FIELDS.has(field)) return 'count'
  if (field === 'iban' || field === 'bic') return 'account'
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
      const cell = column === undefined ? '' : (cells[column] ?? '').normalize('NFC').trim()
      // „-“ or „k. A.“ says nothing: as empty, so it neither is stored nor contradicts a value elsewhere.
      return isBlankCell(cell) ? '' : cell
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
 * the rows that named it but were skipped (`near`: same name with another birth date, its number with another name). Rows
 * without anything to take over (isEmptyImportRow) are left out silently, only counted (`emptyRows`, of all sheets).
 */
function matchRows(sheets: readonly CheckedSheet[], main: number, today: IsoDate): {
  matched: SheetRow[][]; overflow: number[]; near: string[][]; skipped: ChildImportSkippedRowDto[]; skippedCount: number; emptyRows: number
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
  let emptyRows = 0
  /** The Kind-Nummern of rows of the Hauptblatt that hold nothing else. */
  const emptyNumbers = new Set<string>()
  people.forEach((person, index) => {
    if (isEmptyImportRow(mainSheet.rows[index]!, mainSheet.mapping)) {
      emptyRows++
      if (person.number !== '') emptyNumbers.add(person.number)
      return
    }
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
    sheet.rows.forEach((cells, index) => {
      if (isEmptyImportRow(cells, sheet.mapping)) {
        emptyRows++
        return
      }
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
        if (candidates.length === 0) {
          return skip('none', () => `Kind-Nummer „${row.value('childNumber')}“ steht ${emptyNumbers.has(number) ? 'im Hauptblatt ohne weitere Angaben' : 'nicht im Hauptblatt'}`)
        }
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
  return { matched, overflow, near, skipped, skippedCount, emptyRows }
}

/** What the preview shows of a Bezugsperson besides name and relation. */
const PERSON_DETAILS = ['salutation', 'title', 'email', 'address', 'birthDate', 'denomination', 'nationality', 'occupation'] as const

/** Skipped rows that named a child, noted at the child. */
const NEAR_NOTES = 3

/** The fields of a Bezugsperson, with their names in the messages. */
const CONTACT_WORDS: Record<ChildImportContactPart, string> = {
  name: 'Name', relation: 'Beziehung', phoneHome: 'Telefon', phoneMobile: 'Handy', phoneWork: 'Telefon Arbeit', email: 'E-Mail',
  mayPickUp: 'Abholberechtigt', isGuardian: 'Sorgeberechtigt', firstName: 'Vorname', lastName: 'Nachname', salutation: 'Anrede', title: 'Titel',
  address: 'Anschrift', street: 'Straße', streetName: 'Straße', houseNumber: 'Hausnummer', zip: 'PLZ', city: 'Ort', birthDate: 'Geburtsdatum',
  denomination: 'Konfession', nationality: 'Staatsangehörigkeit', occupation: 'Beruf',
}
const CONTACT_PARTS = CHILD_IMPORT_CONTACT_PARTS
/** What another programme fills in for a person that is not there: no Bezugsperson without a name. */
const DEFAULT_PARTS = new Set<ChildImportContactPart>(['salutation', 'relation', 'address'])

/**
 * Street and house number: the column with both when it holds a value, else the column of the street – with the number
 * from its own column added unless the street ends with it already („Hauptstr. 12“ and „12 a“ say the same house: the
 * longer one counts; „Straße des 17. Juni“ and „Q7“ hold no house number) or names it with more behind it („Hauptstr. 12 a-c“,
 * „Hauptstr. 12, 2. OG“). A number without a street says nothing.
 */
function streetLine(combined: string, name: string, number: string): string {
  const street = combined || name
  if (street === '' || number === '') return street
  // „C 4“ is a street of Mannheim, its number is no house number; in the column with both it may be the whole address.
  const block = /^\p{L}{1,2}\s?\d+$/u.test(street)
  if (block && combined === '') return `${street} ${number}`
  // The number as a part of its own, however it is spaced; „17.“ before a word is a date.
  const spaced = [...number.replace(/\s+/g, '')].map(char => char.replace(/[\\^$.*+?()[\]{}|/]/, '\\$&')).join('\\s*')
  if (new RegExp(`(?<![\\p{L}\\d])${spaced}(?!\\d|\\.\\s*\\p{L})`, 'iu').test(street)) return street
  const ending = block ? '' : /\d+\s*\p{L}?(?:\s*[-/+]\s*\d+\s*\p{L}?)*$/u.exec(street)?.[0] ?? ''
  if (ending === '') return `${street} ${number}`
  const bare = (text: string) => text.toLocaleLowerCase('de').replace(/\s+/g, '')
  const extend = (long: string, short: string) => long.startsWith(short) && !/^\d/.test(long.slice(short.length))
  if (extend(bare(ending), bare(number))) return street
  if (extend(bare(number), bare(ending))) return street.slice(0, -ending.length) + number
  // Two different numbers: the column with both counts; „Weg 3“ alone is a street of that name.
  return combined === '' ? `${street} ${number}` : street
}

/** An address in one text: as given, else „Straße 1, 12345 Ort“ from its columns. */
const addressLine = (whole: string, street: string, zip: string, city: string) =>
  whole || [street, [zip, city].filter(Boolean).join(' ')].filter(Boolean).join(', ')

/** The cells of a Bezugsperson with first and last name joined to the name and the address to one text. */
function personValues(cells: Record<ChildImportContactPart, string>): Record<ChildImportContactPart, string> {
  const words = new Set(foldName(cells.name).split(/[\s,]+/))
  /** A first or last name the column with the whole name does not hold yet. */
  const missing = (part: string) => (foldName(part).split(' ').every(word => words.has(word)) ? '' : part)
  return {
    ...cells,
    name: [missing(cells.firstName), cells.name, missing(cells.lastName)].filter(Boolean).join(' '),
    address: addressLine(cells.address, streetLine(cells.street, cells.streetName, cells.houseNumber), cells.zip, cells.city),
    firstName: '', lastName: '', street: '', streetName: '', houseNumber: '', zip: '', city: '',
  }
}

/** „Feld: Wert“ for the preview, a long text cut; nothing for an empty value. */
function shownValue(label: string, value: string | number | null): string[] {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim()
  return text === '' ? [] : [`${label}: ${text.length > 80 ? `${text.slice(0, 80)} …` : text}`]
}
const germanDate = (date: IsoDate | null) => (date === null ? '' : date.split('-').reverse().join('.'))

const BANK_WORDS: Record<ChildImportBankField, string> = {
  paymentMethod: 'Zahlweg', accountHolder: 'Kontoinhaber', iban: 'IBAN', bic: 'BIC', bankName: 'Bank', debtorNumber: 'Debitorennummer',
  mandateReference: 'Mandatsreferenz', mandateValidFrom: 'Mandat gültig ab',
}
/** The longest text of each, as the form of the record takes it. */
const BANK_MAX = { paymentMethod: 100, accountHolder: 200, bic: 20, bankName: 200, debtorNumber: 100, mandateReference: 100 } as const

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

/**
 * Checks every row of the Hauptblatt with what the other sheets add (no writes): what would be created, or why not. A row
 * without anything to take over (isEmptyImportRow) is left out; when none is left: 422 child_import_only_numbers.
 */
function checkRows(db: Db, actor: ImportViewer, facilityId: number, raw: ChildImportInput, today: IsoDate): {
  rows: CheckedRow[]; skipped: ChildImportSkippedRowDto[]; skippedCount: number; emptyRows: number
} {
  const questions = importQuestions(db, facilityId)
  const sheets = checkedInput(raw, questions, importAccess(actor))
  const main = raw.main
  const mainSheet = sheets[main]!
  const groups = new Map(listGroups(db, facilityId).map(group => [foldName(group.name), group.id]))
  const careTypes = new Map(listCareTypes(db, facilityId).map(careType => [foldName(careType.name), careType.id]))
  const existing = new Set(db.select({ firstName: children.firstName, lastName: children.lastName, birthDate: children.birthDate })
    .from(children).where(eq(children.facilityId, facilityId)).all()
    .map(row => childKey(row.firstName, row.lastName, row.birthDate)))
  const seen = new Map<string, number>()
  const filledRows = mainSheet.rows.flatMap((cells, index) => (isEmptyImportRow(cells, mainSheet.mapping) ? [] : [index]))
  if (filledRows.length === 0) throw new ServiceError(422, 'child_import_only_numbers')
  const { matched, overflow, near, skipped, skippedCount, emptyRows } = matchRows(sheets, main, today)
  const labels = new Map(childImportFields(questions).map(option => [option.key, option.label]))
  const where = (source: Source) => `Blatt „${sheetName(sheets[source.sheet]!)}“, Zeile ${source.line}`

  const rows = filledRows.map((index): CheckedRow => {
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
          // An IBAN never leaves the check in full.
          const shown = (text: string) => (field === 'iban' ? maskIban(text) : text)
          problems.push(`${labels.get(field) ?? field}: „${shown(before.value)}“ (${where(before.from)}) und „${shown(value)}“ (${where({ sheet: row.sheet, line: row.line })}) sind verschieden`)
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
    const languages = normalizedLanguages(text('familyLanguage', 'Familiensprache', 100), text('secondFamilyLanguage', 'Zweite Familiensprache', 100))
    const originCountry = text('originCountry', 'Herkunftsland', 100)
    const denomination = text('denomination', 'Konfession', 100)
    const cityDistrict = text('cityDistrict', 'Stadtteil', 100)
    const livesWith = text('livesWith', 'Wohnhaft', 200)
    const registeredOn = date('registeredOn', 'Angemeldet am')
    const leftOn = date('leftOn', 'Entlassdatum')

    // Familie. A word that is none of the choices („ledig“, „ja“ for a number) does not hold the child up: it goes into the
    // comment.
    const yesNoValue = (field: ChildImportField, label: string): boolean | null => {
      const parsed = parseYesNo(value(field))
      if (parsed !== INVALID) return parsed
      problems.push(yesNo(label, value(field)) + at(field))
      return null
    }
    const countWords: { label: string; raw: string }[] = []
    const count = (field: ChildImportField, label: string): number | null => {
      const parsed = parseImportCount(value(field), SIBLINGS_MAX)
      if (parsed !== INVALID) return parsed
      if (!/^[-+]?\d+(?:[.,]\d+)?$/.test(value(field))) countWords.push({ label, raw: value(field) })
      else problems.push(`${label} „${value(field)}“: bitte eine Zahl von 0 bis ${SIBLINGS_MAX} oder leer lassen${at(field)}`)
      return null
    }
    const parentsRaw = value('parentsStatus')
    const readStatus = parseParentsStatus(parentsRaw)
    const singleParent = yesNoValue('singleParent', 'Alleinerziehend')
    const parentsStatus = readStatus === INVALID ? null : parentsRaw === '' && singleParent ? 'single_parent' : readStatus
    const siblingsTotal = count('siblingsTotal', 'Anzahl Geschwister')
    const siblingsHere = count('siblingsHere', 'Geschwister in der Kita')
    const parentFromAbroad = yesNoValue('parentFromAbroad', 'Elternteil mit ausländischem Herkunftsland')
    const familyNote = [
      value('familyNote'),
      readStatus === INVALID ? `Familienstand laut Liste: ${parentsRaw}${singleParent ? ' (alleinerziehend: ja)' : ''}` : '',
      ...countWords.map(({ label, raw }) => `${label} laut Liste: ${raw}`),
    ].filter(Boolean).join('\n')
    if (familyNote.length > 2000) problems.push(tooLong('Kommentar zur Familie', 2000) + at('familyNote'))
    const family: Partial<ChildFamilyInput> = {
      ...(parentsStatus !== null && { parentsStatus }), ...(siblingsTotal !== null && { siblingsTotal }), ...(siblingsHere !== null && { siblingsHere }),
      ...(parentFromAbroad !== null && { parentFromAbroad }), ...(familyNote !== '' && { familyNote }),
    }

    // Bankdaten: only when a field of it holds a value.
    let bank: ChildBankInput | null = null
    if (CHILD_IMPORT_BANK_FIELDS.some(field => value(field) !== '')) {
      const iban = value('iban')
      if (ibanError(iban)) problems.push(`IBAN „${maskIban(iban)}“ ist nicht gültig – bitte prüfen${at('iban')}`)
      const bankText = (field: keyof typeof BANK_MAX) => text(field, BANK_WORDS[field], BANK_MAX[field])
      bank = {
        paymentMethod: bankText('paymentMethod'), accountHolder: bankText('accountHolder'), iban, bic: bankText('bic'), bankName: bankText('bankName'),
        debtorNumber: bankText('debtorNumber'), mandateReference: bankText('mandateReference'), mandateValidFrom: date('mandateValidFrom', 'Mandat gültig ab'),
      }
    }

    const address = addressLine(value('address'), streetLine(value('street'), value('streetName'), value('houseNumber')), value('zip'), value('city'))
    if (address.length > 500) problems.push(tooLong('Adresse', 500))
    const entryDate = date('entryDate', 'Eintritt')
    const groupName = value('group')
    const groupId = groupName === '' ? null : groups.get(foldName(groupName)) ?? null
    if (groupName !== '' && groupId === null) problems.push(`Gruppe „${groupName}“ gibt es in dieser Einrichtung nicht${at('group')}`)
    const careTypeName = value('careType')
    // „Betreuungszeit“ is a Betreuungsform when the Kita has one of that name, else a text kept with the record.
    const careTime = value('careTime')
    const careTimeId = careTime === '' ? null : careTypes.get(foldName(careTime)) ?? null
    const careTypeId = careTypeName === '' ? careTimeId : careTypes.get(foldName(careTypeName)) ?? null
    const careTimeKept = careTime !== '' && (careTimeId === null || careTimeId !== careTypeId)
    const careRequest = [value('careRequest'), careTimeKept ? `Betreuungszeit laut Liste: ${careTime}` : ''].filter(Boolean).join('\n')
    if (careRequest.length > 2000) problems.push(tooLong('Kommentar zum Betreuungswunsch', 2000) + at('careRequest'))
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
        const values = personValues(Object.fromEntries(CONTACT_PARTS.map(part => [part, row.value(contactField(slot, part))])) as ContactDraft['values'])
        if (values.name === '' && CONTACT_PARTS.every(part => DEFAULT_PARTS.has(part) || values[part] === '')) continue
        const nameColumn = sheet.columns.get(contactField(slot, 'name')) ?? sheet.columns.get(contactField(slot, 'lastName'))
          ?? sheet.columns.get(contactField(slot, 'firstName'))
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
          else if (!sameValue(CONTACT_FLAGS.has(part) ? 'yesNo' : part === 'birthDate' ? 'date' : 'text', before, after, today)) {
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
      const email = limited('email', CONTACT_LIMITS.email)
      if (email !== '' && email.length <= CONTACT_LIMITS.email && !isEmailAddress(email)) {
        problems.push(`${label}: E-Mail „${email}“ ist keine gültige E-Mail-Adresse`)
      }
      const birthDate = parseImportDate(values.birthDate, today)
      if (birthDate === INVALID) problems.push(`${label}: Geburtsdatum „${values.birthDate}“ ist kein Datum`)
      else if (birthDate !== null && birthDate > today) problems.push(`${label}: Geburtsdatum liegt in der Zukunft`)
      const details = {
        salutation: limited('salutation', 50), title: limited('title', 100), address: limited('address', 500),
        birthDate: birthDate === INVALID ? null : birthDate, denomination: limited('denomination', 100),
        // „keine“ in that column is no Staatsangehörigkeit.
        nationality: splitNationalities(values.nationality).length > 0 ? limited('nationality', 200) : '', occupation: limited('occupation', 200),
      }
      return {
        ...Object.fromEntries(Object.entries(details).filter(([, detail]) => detail)),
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
    const healthFields = ['allergies', 'healthNotes', 'pediatricianName', 'pediatricianPhone', 'healthInsurance', 'measlesProof', 'measlesProofDate', 'medications'] as const
    if (healthFields.some(field => value(field) !== '' && !(field === 'healthNotes' && saysNothingKnown(value(field))))) {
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
        // „keine“ is no hint: it would stand in the box „Wichtig“.
        healthNotes: saysNothingKnown(value('healthNotes')) ? '' : text('healthNotes', 'Gesundheitshinweise', 2000),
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
      ...shownValue('Adresse', address), ...shownValue('Stadtteil', cityDistrict), ...shownValue('Wohnhaft', livesWith),
      ...shownValue('Geburtsort', birthPlace), ...shownValue('Staatsangehörigkeit', nationalities.join(', ')),
      ...shownValue('Herkunftsland', originCountry), ...shownValue('Konfession', denomination),
      ...shownValue('Familiensprache', [languages.familyLanguage, languages.secondFamilyLanguage].filter(Boolean).join(', ')),
      ...shownValue('Angemeldet am', germanDate(registeredOn)),
      ...(careTimeId !== null && careTimeId === careTypeId ? shownValue('Betreuungsform', careTime) : []),
      ...shownValue('Betreuungswunsch', careRequest),
      ...shownValue('Eltern sind', parentsStatus === null ? '' : PARENTS_STATUS_LABELS[parentsStatus]),
      ...shownValue('Geschwister', siblingsTotal), ...shownValue('Geschwister in der Kita', siblingsHere),
      ...(parentFromAbroad === null ? [] : shownValue('Elternteil mit ausländischem Herkunftsland', parentFromAbroad ? 'ja' : 'nein')),
      ...shownValue('Kommentar zur Familie', familyNote),
      ...(note ? ['Notiz'] : []),
      ...(health?.allergies ? ['Allergien'] : []), ...shownValue('Gesundheitshinweise', health?.healthNotes ?? ''), ...(health?.pediatricianName || health?.pediatricianPhone ? ['Kinderarzt'] : []),
      ...shownValue('Krankenkasse', health?.healthInsurance ?? ''),
      ...(health && health.measlesProof !== null ? ['Masernschutz'] : []), ...(health?.medications ? ['Medikamente'] : []),
      ...(consents.length > 0 ? [consents.length === 1 ? '1 Einwilligung' : `${consents.length} Einwilligungen`] : []),
      ...parentAnswers,
      ...(bank ? CHILD_IMPORT_BANK_FIELDS.flatMap(field => shownValue(BANK_WORDS[field],
        field === 'iban' ? maskIban(bank.iban) : field === 'mandateValidFrom' ? germanDate(bank.mandateValidFrom) : bank[field])) : []),
    ]
    const row: CheckedRow = {
      index, line, name: `${firstName} ${lastName}`.trim() || '(ohne Namen)', birthDate, group: groupName, contacts: contacts.length,
      people: drafts.map((draft, person): ChildImportPersonDto => ({
        name: draft.values.name.replace(/\s+/g, ' '), relation: draft.values.relation || draft.impliedRelation,
        details: PERSON_DETAILS.flatMap(part => shownValue(CONTACT_WORDS[part],
          part === 'birthDate' ? germanDate(contacts[person]!.birthDate ?? null) : contacts[person]![part] ?? '')),
        sources: draft.sources.map(where),
      })),
      filled, sheets: [...new Set(others.map(other => sheetName(sheets[other.sheet]!)))],
      status: problems.length > 0 ? 'error' : 'ok', problems, notes: [], planned: null,
    }
    // Already gone: nothing to put right in the row, the child is only left out (two different dates stay a mistake).
    if (leftOn !== null && leftOn <= today && !conflicts.has('leftOn')) {
      return { ...row, status: 'left', problems: [`schon entlassen am ${germanDate(leftOn)} – wird nicht angelegt`] }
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
    if (leftOn !== null) row.notes.push(`Abmeldung zum ${germanDate(leftOn)} wird eingetragen`)
    if (readStatus === INVALID) row.notes.push(`Familienstand „${parentsRaw}“ passt zu keiner Auswahl – steht im Kommentar zur Familie`)
    for (const { label, raw } of countWords) row.notes.push(`${label} „${raw}“ ist keine Zahl – steht im Kommentar zur Familie`)
    if (siblingsTotal !== null && siblingsHere !== null && siblingsHere > siblingsTotal) {
      row.notes.push(`Mehr Geschwister in der Kita (${siblingsHere}) als insgesamt (${siblingsTotal}) – bitte prüfen`)
    }
    if (careTime !== '' && careTimeId === null) {
      row.notes.push(`Betreuungszeit „${careTime}“ ist keine Betreuungsform dieser Einrichtung – steht im „Kommentar zum Betreuungswunsch“`)
    }
    row.notes.push(...near[index]!)
    row.planned = {
      master: {
        lastName, firstName, birthDate: birthDate!, gender: gender === INVALID ? null : gender, address, groupId, careTypeId,
        birthPlace, nationality: nationalities[0] ?? '', secondNationality: nationalities[1] ?? '', ...languages,
        originCountry, denomination, cityDistrict, livesWith, registeredOn, careRequest,
        entryDate, plannedEntryDate: null, admissionStatus: 'contract', waitlistedOn: null, infoMeetingDate: null,
        schoolStartDate: null, primarySchool: '', schoolDistrict: '', keyEducatorId: null, note, futureSchoolContactId: null,
      },
      contacts, health, consents, family: Object.keys(family).length > 0 ? family : null, bank, leftOn,
    }
    return row
  })
  return { rows, skipped, skippedCount, emptyRows }
}

// ---- creating -------------------------------------------------------------------

/** Why a service refused a row, as the preview says it. */
const SERVICE_REASONS: Record<string, string> = {
  left_on_before_entry: 'Das Entlassdatum liegt vor dem Eintritt',
  iban_invalid: 'Die IBAN ist nicht gültig',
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
 * Creates one child with its Bezugspersonen, Familie, Gesundheit, Einwilligungen, Bankdaten and planned Abmeldung through
 * the services of the record. The automatic leaving is checked by the caller, once for all rows (`leavingRows`).
 */
function createPlanned(db: Db, actor: ChildActor, facilityId: number, planned: PlannedChild, today: IsoDate, now: Date): number {
  const id = createChild(db, actor, facilityId, planned.master, now, { leavingChecked: true })
  for (const contact of planned.contacts) addContact(db, actor, facilityId, id, contact, today, now)
  if (planned.family) updateChildFamily(db, actor, facilityId, id, planned.family, today, now)
  if (planned.health) updateChildHealth(db, actor, facilityId, id, planned.health, today, now)
  if (planned.consents.length > 0) updateChildConsents(db, actor, facilityId, id, planned.consents, today, now)
  if (planned.bank) setBankDetails(db, actor, facilityId, id, planned.bank, today, now)
  if (planned.leftOn) leaveChild(db, facilityId, id, planned.leftOn, today)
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
 * the other sheets that match no child or several; `emptyRows`: how many rows hold nothing to take over.
 */
export function previewChildImport(
  db: Db, actor: ChildActor, facilityId: number, input: ChildImportInput | ChildImportTableInput, now: Date = new Date(),
): ChildImportPreviewDto {
  const today = todayIso(now)
  const { rows, skipped, skippedCount, emptyRows } = checkRows(db, actor, facilityId, sheetsOf(input), today)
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
  return { rows: rows.map(({ planned: _, ...row }) => (row.status === 'ok' ? row : { ...row, notes: [] })), skipped, skippedCount, emptyRows }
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
  onCreated?: (tx: Db, created: number, withBank: number) => void,
): ChildImportResultDto {
  const today = todayIso(now)
  const input = sheetsOf(body)
  const include = new Set(body.include)
  if (include.size === 0) throw new ServiceError(400, 'child_import_nothing')
  const mainRows = input.sheets[input.main]?.rows.length ?? 0
  if ([...include].some(index => !Number.isInteger(index) || index < 0 || index >= mainRows)) throw new ServiceError(400, 'invalid_input')
  const rows = checkRows(db, actor, facilityId, input, today).rows.filter(row => include.has(row.index))
  // A row without anything to take over is no child of the preview.
  if (rows.length !== include.size) throw new ServiceError(400, 'invalid_input')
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
    rememberMapping(tx, facilityId, input, today, importAccess(actor))
    onCreated?.(tx, created.size, rows.filter(row => row.planned!.bank).length)
    const without = (missing: (child: PlannedChild) => boolean) => rows.filter(row => missing(row.planned!)).length
    return {
      created: created.size, planned: without(child => child.master.entryDate === null), withoutGroup: without(child => child.master.groupId === null),
      withoutGuardian: without(child => !child.contacts.some(contact => contact.isGuardian)),
      withoutPickUp: without(child => !child.contacts.some(contact => contact.mayPickUp)),
    }
  })
}
