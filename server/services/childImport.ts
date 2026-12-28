import { eq } from 'drizzle-orm'
import {
  CHILD_IMPORT_LIMITS, INVALID, childImportFields, columnName, contactField, headingLooksLikeValue, contactGroupLabel, foldHeading, foldName, parseImportDate,
  parseImportField, parseImportGender, parseYesNo, relationOfHeading, splitFullName, suggestChildImportMapping,
  missingImportFields,
  type ChildImportField, type ChildImportFileDto, type ChildImportInput, type ChildImportPreviewDto, type ChildImportQuestion,
  type ChildImportResultDto, type ChildImportRowDto, type RememberedMapping,
} from '../../shared/domain/childImport'
import { todayIso } from '../../shared/domain/dates'
import { csvTable, decodeCsvBytes } from '../../shared/domain/schoolDistricts'
import type { IsoDate } from '../../shared/domain/types'
import type { ChildContactInput, ChildHealthSaveInput, ChildMasterInput, ConsentAnswerInput } from '../../shared/types/api'
import type { Db } from '../db/client'
import { children } from '../db/schema'
import type { ChildActor } from '../lib/childViewer'
import { ServiceError } from '../lib/errors'
import { isZip, readXlsxRows, type XlsxRow } from '../lib/xlsx'
import { readSetting, writeSetting } from './appSettings'
import { listCareTypes } from './careTypes'
import { addContact } from './childContacts'
import { consentQuestionsOf } from './childConsents'
import { createChild, updateChildConsents, updateChildHealth } from './children'
import { listGroups } from './groups'
import { getSchoolSettings, schoolLeavers } from './schoolChildren'

/**
 * „Kinder übernehmen“ (docs/BETRIEB.md; shared/domain/childImport.ts): an Excel list (.xlsx) or a CSV file read into a
 * table – in memory only, the file is never stored –, the rows checked against the assignment of the columns (the
 * preview writes nothing) and then created in one transaction through the services of „Kind anlegen“, the
 * Bezugspersonen, Gesundheit and Einwilligungen (the same checks, the same defaults: a contract child, section stamps
 * of the person). The facility's last assignment is kept by heading (app setting, no personal data).
 */

const L = CHILD_IMPORT_LIMITS
/** The start of an old Excel file (.xls) and of a password-protected .xlsx (both OLE compound files). */
const OLE_MAGIC = Buffer.from([0xD0, 0xCF, 0x11, 0xE0])

// ---- reading the file -----------------------------------------------------------

/** The records of a CSV file as rows (their record number as the line), within the limits of the table. */
function csvRows(data: Buffer): XlsxRow[] {
  const { rows, truncated } = csvTable(decodeCsvBytes(data), L.maxRows + 6)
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

/**
 * The table of the rows: the headings from the first row with at least two values among the first five (title lines
 * above it are left out), every column that holds a value (a heading left empty is named by its letter), the rows
 * below without the empty ones; 422 child_import_no_rows without a child, 413 when there are too many or too much text.
 */
function tableOf(raw: XlsxRow[]): Pick<ChildImportFileDto, 'headings' | 'rows' | 'lines' | 'headingLine'> {
  const filled = (row: XlsxRow) => row.cells.filter(cell => cell.trim() !== '').length
  let headingAt = raw.slice(0, 5).findIndex(row => filled(row) >= 2)
  if (headingAt < 0) headingAt = 0
  const body = raw.slice(headingAt + 1).filter(row => filled(row) > 0)
  if (raw.length === 0 || body.length === 0) throw new ServiceError(422, 'child_import_no_rows')
  if (body.length > L.maxRows) throw new ServiceError(413, 'child_import_too_many_rows', { max: L.maxRows })
  const width = Math.max(...raw.slice(headingAt).map(row => row.cells.length))
  if (width > L.maxColumns) throw new ServiceError(413, 'child_import_too_many_columns', { max: L.maxColumns })
  // NFC: an „ü“ as „u“ plus two dots (Mac, some web tools) is stored and compared as the same „ü“.
  const cellsOf = (row: XlsxRow) => Array.from({ length: width }, (_, index) => (row.cells[index] ?? '').normalize('NFC').trim())
  const headings = cellsOf(raw[headingAt]!).map((cell, index) => cell.replace(/\s+/g, ' ') || `Spalte ${columnName(index)}`)
  const rows = body.map(cellsOf)
  let total = 0
  for (const row of rows) for (const cell of row) total += cell.length
  if (total > L.maxTotalChars) throw new ServiceError(413, 'child_import_too_big')
  return { headings, rows, lines: body.map(row => row.line), headingLine: raw[headingAt]!.line }
}

/**
 * Reads an uploaded Excel list (.xlsx) or CSV file into the table for the assignment, with the facility's fields and the
 * suggested assignment; nothing is stored. 413 child_import_file_too_large over 5 MB, 400 child_import_file_xls for an
 * old Excel file or a password-protected one, 400 child_import_file_type for anything else, plus the errors of the
 * readers (server/lib/xlsx.ts).
 */
export async function readChildImportFile(
  db: Db, facilityId: number, file: { data: Buffer; filename: string }, now: Date = new Date(),
): Promise<ChildImportFileDto> {
  if (file.data.length > L.maxFileBytes) throw new ServiceError(413, 'child_import_file_too_large')
  const head = file.data.subarray(0, 1024)
  let raw: XlsxRow[]
  if (isZip(file.data)) {
    try {
      raw = await readXlsxRows(file.data, {
        maxZipEntries: L.maxZipEntries, maxEntryBytes: L.maxEntryBytes, maxUnpackedBytes: L.maxUnpackedBytes,
        // The headings, and title lines above them.
        maxRows: L.maxRows + 6, maxColumns: L.maxColumns, maxCellChars: L.maxCellChars,
        // The table's total (tableOf), plus the headings and title lines.
        maxTotalChars: L.maxTotalChars + 6 * L.maxColumns * L.maxCellChars,
      })
    }
    catch (error) {
      // The message names the children allowed, not the sheet's rows.
      if (error instanceof ServiceError && error.code === 'child_import_too_many_rows') {
        throw new ServiceError(413, 'child_import_too_many_rows', { max: L.maxRows })
      }
      throw error
    }
  }
  else if (head.subarray(0, 4).equals(OLE_MAGIC)) throw new ServiceError(400, 'child_import_file_xls')
  else if (/\.(csv|txt)$/i.test(file.filename) && !head.includes(0)) raw = csvRows(file.data)
  else throw new ServiceError(400, 'child_import_file_type')
  const table = tableOf(raw)
  const questions = importQuestions(db, facilityId)
  const { mapping, remembered } = suggestChildImportMapping(table.headings, questions, rememberedMapping(db, facilityId))
  return {
    fileName: file.filename.replace(/^.*[\\/]/, '').slice(0, 200), ...table, fields: childImportFields(questions), mapping,
    remembered, headingsLookLikeData: table.headings.some(heading => headingLooksLikeValue(heading, todayIso(now))),
  }
}

/** The facility's consent questions the import offers: the visible ones (a hidden one can no longer be answered yes). */
function importQuestions(db: Db, facilityId: number): ChildImportQuestion[] {
  return consentQuestionsOf(db, facilityId).filter(question => !question.hidden)
    .map(question => ({ id: question.id, text: question.text, short: question.short }))
}

// ---- the remembered assignment --------------------------------------------------

const settingKey = (facilityId: number) => `child_import_mapping:${facilityId}`

/** A folded heading longer than this is not remembered (no heading is that long; a value might be). */
const MAX_REMEMBERED_KEY = 60

/** The stored pairs [folded heading, field], oldest first. */
function storedPairs(db: Db, facilityId: number): [string, ChildImportField | ''][] {
  const stored = readSetting(db, settingKey(facilityId))
  if (!stored) return []
  try {
    const parsed: unknown = JSON.parse(stored)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((pair): pair is [string, string] =>
      Array.isArray(pair) && pair.length === 2 && typeof pair[0] === 'string' && typeof pair[1] === 'string')
  }
  catch {
    return []
  }
}

/** The facility's last assignment (folded heading → field, '' for „nicht übernehmen“); empty when there is none. */
export function rememberedMapping(db: Db, facilityId: number): RememberedMapping {
  return Object.fromEntries(storedPairs(db, facilityId))
}

/**
 * Keeps the assignment of an import by heading: merged into the earlier one, the newest last, at most maxRemembered
 * headings (the oldest go first). Headings only – never a child's data: when any heading looks like a value
 * (headingLooksLikeValue: a file without headings), nothing is kept; overlong headings are left out.
 */
function rememberMapping(
  db: Db, facilityId: number, headings: readonly string[], mapping: readonly (ChildImportField | null)[], today: IsoDate,
): void {
  if (headings.some(heading => headingLooksLikeValue(heading, today))) return
  const now = new Map<string, ChildImportField | ''>()
  headings.forEach((heading, index) => {
    const key = foldHeading(heading)
    // The names given to columns without heading („Spalte C“) say nothing about the next file.
    if (key && key.length <= MAX_REMEMBERED_KEY && !/^Spalte [A-Z]+$/.test(heading)) now.set(key, mapping[index] ?? '')
  })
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
}

interface CheckedRow extends ChildImportRowDto {
  planned: PlannedChild | null
}

/**
 * The assignment must name a known field per column at most once (400 child_import_mapping_invalid) and a name and the
 * birth date (400 child_import_mapping_incomplete); the rows must be as wide as the headings (400 invalid_input).
 */
function checkedInput(input: ChildImportInput, questions: readonly ChildImportQuestion[]): Map<ChildImportField, number> {
  if (input.mapping.length !== input.headings.length || input.rows.some(row => row.length !== input.headings.length)
    || (input.lines !== undefined && input.lines.length !== input.rows.length)) {
    throw new ServiceError(400, 'invalid_input')
  }
  const questionIds = new Set(questions.map(question => question.id))
  const columns = new Map<ChildImportField, number>()
  input.mapping.forEach((field, index) => {
    if (field === null) return
    const parsed = parseImportField(field)
    if (!parsed || (parsed.kind === 'consent' && !questionIds.has(parsed.questionId)) || columns.has(field)) {
      throw new ServiceError(400, 'child_import_mapping_invalid')
    }
    columns.set(field, index)
  })
  if (missingImportFields(input.mapping).length > 0) throw new ServiceError(400, 'child_import_mapping_incomplete')
  return columns
}

/** A child without an entry date is created as a planned contract child. */
const NO_ENTRY_NOTE = 'Ohne Eintritt: steht danach unter „Planung“, noch nicht in der Kinderliste'

const tooLong = (label: string, max: number) => `${label}: zu lang (höchstens ${max} Zeichen)`
const yesNo = (label: string, raw: string) => `${label} „${raw}“: bitte ja oder nein`

/** The duplicate key of a child: name and birth date, compared as names are. */
const childKey = (firstName: string, lastName: string, birthDate: IsoDate) => `${foldName(firstName)}|${foldName(lastName)}|${birthDate}`

/** Checks every row (no writes): what would be created, or why not (errors, duplicates). */
function checkRows(db: Db, facilityId: number, input: ChildImportInput, today: IsoDate): CheckedRow[] {
  const questions = importQuestions(db, facilityId)
  const columns = checkedInput(input, questions)
  const groups = new Map(listGroups(db, facilityId).map(group => [foldName(group.name), group.id]))
  const careTypes = new Map(listCareTypes(db, facilityId).map(careType => [foldName(careType.name), careType.id]))
  const existing = new Set(db.select({ firstName: children.firstName, lastName: children.lastName, birthDate: children.birthDate })
    .from(children).where(eq(children.facilityId, facilityId)).all()
    .map(row => childKey(row.firstName, row.lastName, row.birthDate)))
  const seen = new Map<string, number>()

  return input.rows.map((cells, index): CheckedRow => {
    const line = input.lines?.[index] ?? index + 2
    const problems: string[] = []
    const value = (field: ChildImportField) => {
      const column = columns.get(field)
      return column === undefined ? '' : (cells[column] ?? '').normalize('NFC').trim()
    }
    const text = (field: ChildImportField, label: string, max: number) => {
      const result = value(field)
      if (result.length > max) problems.push(tooLong(label, max))
      return result
    }
    const date = (field: ChildImportField, label: string) => {
      const raw = value(field)
      const parsed = parseImportDate(raw, today)
      if (parsed === INVALID) {
        problems.push(`${label} „${raw}“ ist kein Datum`)
        return null
      }
      return parsed
    }

    // Stammdaten.
    const split = splitFullName(value('fullName'))
    const firstName = (columns.has('firstName') ? value('firstName') : split.firstName).replace(/\s+/g, ' ')
    const lastName = (columns.has('lastName') ? value('lastName') : split.lastName).replace(/\s+/g, ' ')
    if (firstName === '') problems.push('Vorname fehlt')
    else if (firstName.length > 100) problems.push(tooLong('Vorname', 100))
    if (lastName === '') problems.push('Nachname fehlt')
    else if (lastName.length > 100) problems.push(tooLong('Nachname', 100))
    const birthDate = date('birthDate', 'Geburtsdatum')
    if (birthDate === null && value('birthDate') === '') problems.push('Geburtsdatum fehlt')
    if (birthDate !== null && birthDate > today) problems.push('Geburtsdatum liegt in der Zukunft')
    const genderRaw = value('gender')
    const gender = parseImportGender(genderRaw)
    if (gender === INVALID) problems.push(`Geschlecht „${genderRaw}“: bitte Mädchen oder Junge (auch w oder m) oder leer lassen`)
    const place = [value('zip'), value('city')].filter(Boolean).join(' ')
    const address = value('address') || [value('street'), place].filter(Boolean).join(', ')
    if (address.length > 500) problems.push(tooLong('Adresse', 500))
    const entryDate = date('entryDate', 'Eintritt')
    const groupName = value('group')
    const groupId = groupName === '' ? null : groups.get(foldName(groupName)) ?? null
    if (groupName !== '' && groupId === null) problems.push(`Gruppe „${groupName}“ gibt es in dieser Einrichtung nicht`)
    const careTypeName = value('careType')
    const careTypeId = careTypeName === '' ? null : careTypes.get(foldName(careTypeName)) ?? null
    if (careTypeName !== '' && careTypeId === null) problems.push(`Betreuungsform „${careTypeName}“ gibt es in dieser Einrichtung nicht`)
    const note = text('note', 'Notiz', 2000)

    // Bezugspersonen: one for each slot with any value.
    const contacts: ChildContactInput[] = []
    for (let slot = 1; slot <= L.maxContacts; slot++) {
      const label = contactGroupLabel(slot)
      const part = (name: Parameters<typeof contactField>[1]) => contactField(slot, name)
      const parts = ['name', 'relation', 'phoneHome', 'phoneMobile', 'phoneWork', 'email', 'mayPickUp', 'isGuardian'] as const
      if (parts.every(name => value(part(name)) === '')) continue
      const name = text(part('name'), `${label}: Name`, 100).replace(/\s+/g, ' ')
      if (name === '') problems.push(`${label}: Name fehlt`)
      const nameColumn = columns.get(part('name'))
      const relation = text(part('relation'), `${label}: Beziehung`, 100)
        || (nameColumn === undefined ? '' : relationOfHeading(input.headings[nameColumn] ?? ''))
      const flag = (name: 'mayPickUp' | 'isGuardian', word: string) => {
        const raw = value(part(name))
        const parsed = parseYesNo(raw)
        if (parsed === INVALID) problems.push(yesNo(`${label}: ${word}`, raw))
        return parsed === true
      }
      const email = value(part('email'))
      const contactNote = email === '' ? '' : `E-Mail: ${email}`
      if (contactNote.length > 1000) problems.push(tooLong(`${label}: E-Mail`, 1000 - 'E-Mail: '.length))
      contacts.push({
        name, relation,
        phoneHome: text(part('phoneHome'), `${label}: Telefon`, 50),
        phoneMobile: text(part('phoneMobile'), `${label}: Handy`, 50),
        phoneWork: text(part('phoneWork'), `${label}: Telefon Arbeit`, 50),
        isGuardian: flag('isGuardian', 'Sorgeberechtigt'),
        mayPickUp: flag('mayPickUp', 'Abholberechtigt'),
        emergencyRank: null, contactBan: false, contactBanNote: '', note: contactNote,
      })
    }

    // Gesundheit: only when a column of it holds a value.
    let health: ChildHealthSaveInput | null = null
    const healthFields = ['allergies', 'pediatricianName', 'pediatricianPhone', 'measlesProof', 'measlesProofDate', 'medications'] as const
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
          problems.push(yesNo('Masernschutz', proofRaw))
          measlesProof = null
        }
      }
      if (measlesProof === null && measlesProofDate !== null) measlesProof = true
      health = {
        measlesProof, measlesProofDate, infectionBriefingDate: null,
        allergies: text('allergies', 'Allergien', 2000),
        pediatricianName: text('pediatricianName', 'Kinderarzt', 200),
        pediatricianPhone: text('pediatricianPhone', 'Kinderarzt (Telefon)', 50),
        medications: text('medications', 'Medikamente', 2000),
      }
    }

    // Einwilligungen: ja/nein per question; empty = keine Angabe.
    const consents: ConsentAnswerInput[] = []
    for (const question of questions) {
      const raw = value(`consent:${question.id}`)
      const parsed = parseYesNo(raw)
      if (parsed === INVALID) problems.push(yesNo(`Einwilligung „${question.short.trim() || question.text.trim()}“`, raw))
      else if (parsed !== null) consents.push({ questionId: question.id, value: parsed })
    }

    const row: CheckedRow = {
      index, line, name: `${firstName} ${lastName}`.trim() || '(ohne Namen)', birthDate, group: groupName, contacts: contacts.length,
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
    row.planned = {
      master: {
        lastName, firstName, birthDate: birthDate!, gender: gender === INVALID ? null : gender, address, groupId, careTypeId,
        entryDate, plannedEntryDate: null, admissionStatus: 'contract', waitlistedOn: null, infoMeetingDate: null,
        schoolStartDate: null, primarySchool: '', schoolDistrict: '', keyEducatorId: null, note, futureSchoolContactId: null,
      },
      contacts, health, consents,
    }
    return row
  })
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
 * The preview: every row checked, then the creatable ones created in a transaction that is always rolled back (a
 * trial run through the real services, so the preview finds what „Übernehmen“ would refuse – e.g. a child whose
 * school start has passed). Nothing is kept.
 */
export function previewChildImport(db: Db, actor: ChildActor, facilityId: number, input: ChildImportInput, now: Date = new Date()): ChildImportPreviewDto {
  const today = todayIso(now)
  const rows = checkRows(db, facilityId, input, today)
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
  return { rows: rows.map(({ planned: _, ...row }) => (row.status === 'ok' ? row : { ...row, notes: [] })) }
}

/**
 * „Übernehmen“: the rows `include` names (indexes into the rows) are checked again and created in one transaction;
 * the facility's assignment is remembered and `onCreated` runs in the same transaction (the access log entry). A row
 * that is not creatable (any more) – an error, a duplicate, a refusal of a service – undoes the whole import (409
 * child_import_row_failed with its line and reason): nothing is created, the preview is to be checked again. Without a
 * row: 400 child_import_nothing.
 */
export function commitChildImport(
  db: Db, actor: ChildActor, facilityId: number, input: ChildImportInput & { include: number[] }, now: Date = new Date(),
  onCreated?: (tx: Db, created: number) => void,
): ChildImportResultDto {
  const today = todayIso(now)
  const include = new Set(input.include)
  if (include.size === 0) throw new ServiceError(400, 'child_import_nothing')
  if ([...include].some(index => !Number.isInteger(index) || index < 0 || index >= input.rows.length)) throw new ServiceError(400, 'invalid_input')
  const rows = checkRows(db, facilityId, input, today).filter(row => include.has(row.index))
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
    rememberMapping(tx, facilityId, input.headings, input.mapping, today)
    onCreated?.(tx, created.size)
    return { created: created.size, planned: rows.filter(row => row.planned!.master.entryDate === null).length }
  })
}
