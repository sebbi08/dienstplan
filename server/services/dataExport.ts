import { asc, eq, getTableColumns, getTableName, inArray, or, sql, type SQL } from 'drizzle-orm'
import { getTableConfig, type SQLiteColumn, type SQLiteTable } from 'drizzle-orm/sqlite-core'
import {
  CHILD_STATUS_LABELS, CONFIDENTIAL_FOLDER, DATA_EXPORT_KIND_LABELS, DATA_EXPORT_MARK_LABELS, DATA_FOLDER, DATA_JSON, DOCUMENT_FOLDER,
  DURATION_KEYS, EMPLOYEE_STATUS_LABELS, OVERVIEW_HTML, OVERVIEW_MAX_ROWS, OVERVIEW_MAX_TEXT, OVERVIEW_PDF, SECRET_NOT_SET, SECRET_SET,
  TIME_OF_DAY_KEYS, WEEKDAY_SHORT, WORKDAY_KEYS, dataExportColumnLabel, dataExportHints, dataExportValueLabel, readableFileName,
  type ChildExportStatus, type DataExportKind, type DataExportMark, type DataExportPerson, type EmployeeExportStatus,
} from '../../shared/domain/dataExport'
import { CSV_BOM, csvField, csvText } from '../../shared/domain/cashCsv'
import { answerableItems, answerOf, itemLabel } from '../../shared/domain/formHistory'
import { RATING_LEGEND, type FormAnswer, type FormContent, type FormItem } from '../../shared/domain/forms'
import { richTextToPlain } from '../../shared/domain/richText'
import { ROLE_LOG_LABELS } from '../../shared/domain/accessLog'
import type { IsoDate } from '../../shared/domain/types'
import type { SessionUser } from '../../shared/types/api'
import type { Db } from '../db/client'
import * as schema from '../db/schema'
import { ServiceError } from '../lib/errors'
import { zipStream, type ZipInput } from '../lib/zip'
import { accessActorOf, childSubject, employeeSubject, logAccess, userSubject } from './accessLog'
import {
  ACTOR_COLUMNS, CHILD_AREAS, EMPLOYEE_AREAS, EXCLUDED_COLUMNS, NOT_INCLUDED_NOTES, anyOf,
  type AreaSpec, type ExportContext, type ExportRow,
} from './dataExportAreas'

const {
  applicantVisits, bemProcesses, calendarEvents, childAttendanceDays, childMoves, childParentMeetings, children, employeeChildren, employees,
  facilities, mealVersions, staffTalks, teamMeetings, timeRecords, users,
} = schema

/**
 * „Datenauskunft“ (Art. 15/20 DSGVO; Mehr → Datenschutz & Löschen → Datenauskunft, the Träger): one ZIP for one child
 * (all its records, linked by moves, with its contacts) or one employee (with their accounts) or an account without an
 * employee, built on request and streamed, never stored:
 * - „Übersicht.pdf“: readable, by area with German headings and dates, the header (person, when, by whom), the marks and
 *   at the end the Hinweise (the two exceptions: secrets, data of others);
 * - „Daten/“: the whole data as one JSON (raw values, the names behind the ids under `verweise`) and a CSV per area
 *   (semicolon, UTF-8 with BOM, as shown in the Übersicht);
 * - „Dokumente/“: every stored file with a readable name (confidential ones in their own folder).
 * What is read comes from the inventory in dataExportAreas.ts (completeness: tests/services/dataExport.test.ts).
 * Writing the ZIP is logged in the Zugriffsprotokoll („Datenexport erstellt“, always), the log rows about the person are
 * part of it.
 */

export interface DataExportSubject { kind: DataExportKind; id: number }

/** One column of an exported area. */
export interface ExportColumn {
  key: string
  label: string
  /** The SQL name of the table an id column points to (its name is shown). */
  refTable?: string
  /** A secret: only „gesetzt“ / „nicht gesetzt“. */
  secret?: boolean
  /** A value computed for reading (the answers of a Bogen as text), not a stored column. */
  computed?: boolean
}

export interface CollectedArea {
  spec: AreaSpec
  table: string
  columns: ExportColumn[]
  rows: ExportRow[]
  marks: DataExportMark[][]
  /** The file of each row inside the ZIP (null: the row has none). */
  files: (string | null)[]
}

export interface ActorCount { what: string; count: number }

export interface CollectedExport {
  kind: DataExportKind
  person: { name: string; details: string[] }
  areas: CollectedArea[]
  actorCounts: ActorCount[]
  /** Names behind ids, per SQL table. */
  names: Map<string, Map<number, string>>
  /** Readable values by area (same order as rows/columns), for the CSV and the Übersicht. */
  shown: string[][][]
  files: { path: string; area: CollectedArea; rowIndex: number }[]
  createdAt: Date
  createdBy: string
}

const pad = (value: number) => String(value).padStart(2, '0')
const germanDate = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`
const berlinTime = new Intl.DateTimeFormat('de-DE', {
  timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
})
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/
const YEAR_MONTH = /^\d{4}-\d{2}$/
const MONTH_DAY = /^\d{2}-\d{2}$/

/** A moment or a day as German text („14.12.2026 09:30“, „14.12.2026“). */
export function germanMoment(value: string): string {
  if (ISO_DATE.test(value)) return germanDate(value)
  if (ISO_INSTANT.test(value)) {
    const at = new Date(value)
    return Number.isNaN(at.getTime()) ? value : berlinTime.format(at).replace(',', '')
  }
  return value
}

const clockText = (minutes: number) => `${pad(Math.floor(minutes / 60) % 24)}:${pad(minutes % 60)}`
const durationText = (minutes: number) => `${minutes < 0 ? '-' : ''}${Math.floor(Math.abs(minutes) / 60)}:${pad(Math.abs(minutes) % 60)} Std.`
const workdaysText = (mask: number) => WEEKDAY_SHORT.filter((_, bit) => (mask & (1 << bit)) !== 0).join(', ')

// ---------------------------------------------------------------------------------------------------------------- people

/** Everyone the Träger can choose: every child record of every facility, every employee, every account without one. */
export function dataExportPeople(db: Db, today: IsoDate): { children: DataExportPerson[]; employees: DataExportPerson[] } {
  const facilityNames = new Map(db.select({ id: facilities.id, name: facilities.name }).from(facilities).all().map(row => [row.id, row.name]))
  const movedAway = new Set(db.select({ id: childMoves.fromChildId }).from(childMoves).all().map(row => row.id))
  const childRows = db.select({
    id: children.id, firstName: children.firstName, lastName: children.lastName, birthDate: children.birthDate, facilityId: children.facilityId,
    admissionStatus: children.admissionStatus, entryDate: children.entryDate, leftOn: children.leftOn,
  }).from(children).orderBy(asc(children.lastName), asc(children.firstName), asc(children.id)).all()
  const childStatus = (row: typeof childRows[number]): ChildExportStatus => {
    if (movedAway.has(row.id)) return 'moved'
    if (row.leftOn !== null && row.leftOn < today) return 'left'
    if (row.admissionStatus === 'waitlist') return 'waitlist'
    if (row.entryDate !== null && row.entryDate > today) return 'future'
    return 'active'
  }
  const kids = childRows.map(row => ({
    kind: 'child' as const, id: row.id, name: `${row.lastName}, ${row.firstName}`,
    detail: [`geb. ${germanDate(row.birthDate)}`, facilityNames.get(row.facilityId) ?? '', CHILD_STATUS_LABELS[childStatus(row)]].filter(Boolean).join(' · '),
  }))
  const staffRows = db.select({ id: employees.id, name: employees.name, facilityId: employees.facilityId, leftOn: employees.leftOn })
    .from(employees).orderBy(asc(employees.name), asc(employees.id)).all()
  const staff: DataExportPerson[] = staffRows.map((row) => {
    const status: EmployeeExportStatus = row.leftOn !== null && row.leftOn < today ? 'left' : 'active'
    return {
      kind: 'employee', id: row.id, name: row.name,
      detail: [facilityNames.get(row.facilityId) ?? '', EMPLOYEE_STATUS_LABELS[status]].filter(Boolean).join(' · '),
    }
  })
  // Accounts of nobody in the staff list (a Träger account, an account whose employee is gone); never the tablet.
  const accounts = db.select({ id: users.id, username: users.username, role: users.role }).from(users)
    .where(sql`${users.employeeId} IS NULL AND ${users.role} <> 'terminal'`).orderBy(asc(users.username)).all()
  for (const account of accounts) {
    staff.push({
      kind: 'user', id: account.id, name: account.username,
      detail: [ROLE_LOG_LABELS[account.role], EMPLOYEE_STATUS_LABELS.account].join(' · '),
    })
  }
  return { children: kids, employees: staff }
}

// --------------------------------------------------------------------------------------------------------------- subject

/** The child's records linked by moves (either direction, chains included), the chosen one first in id order. */
function linkedChildIds(db: Db, childId: number): number[] {
  const found = new Set<number>([childId])
  let frontier = [childId]
  while (frontier.length) {
    const moves = db.select({ from: childMoves.fromChildId, to: childMoves.toChildId }).from(childMoves)
      .where(or(inArray(childMoves.fromChildId, frontier), inArray(childMoves.toChildId, frontier))).all()
    frontier = []
    for (const move of moves) {
      for (const id of [move.from, move.to]) {
        if (id !== null && !found.has(id)) {
          found.add(id)
          frontier.push(id)
        }
      }
    }
  }
  return [...found].sort((a, b) => a - b)
}

/** Whole-word, case-insensitive search for the names (at least 3 letters each); null without one. */
export function namePattern(names: (string | null | undefined)[]): RegExp | null {
  const parts = [...new Set(names.map(name => name?.trim() ?? '').filter(name => name.length >= 3))]
  if (!parts.length) return null
  const escaped = parts.sort((a, b) => b.length - a.length).map(name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'))
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${escaped.join('|')})(?![\\p{L}\\p{N}])`, 'iu')
}

interface ResolvedSubject {
  /** The kind as exported: an account linked to an employee is exported as that employee. */
  kind: DataExportKind
  ctx: ExportContext
  person: { name: string; details: string[] }
  /** The person as the Zugriffsprotokoll names them. */
  logSubject: NonNullable<ReturnType<typeof childSubject>>
}

function resolveSubject(db: Db, subject: DataExportSubject): ResolvedSubject {
  const base = { db, memo: new Map<string, unknown>() }
  if (subject.kind === 'child') {
    const log = childSubject(db, subject.id)
    const child = db.select().from(children).where(eq(children.id, subject.id)).get()
    if (!log || !child) throw new ServiceError(404, 'not_found')
    const childIds = linkedChildIds(db, subject.id)
    const records = db.select({ id: children.id, facility: facilities.name }).from(children)
      .innerJoin(facilities, eq(facilities.id, children.facilityId)).where(inArray(children.id, childIds)).all()
    return {
      ctx: {
        ...base, kind: 'child', childIds, employeeId: null, userIds: [], personName: log.label,
        namePattern: namePattern([child.firstName, `${child.firstName} ${child.lastName}`]),
      },
      person: {
        name: `${child.firstName} ${child.lastName}`,
        details: [
          `geboren am ${germanDate(child.birthDate)}`,
          records.length > 1
            ? `Kinderakten in: ${records.map(record => record.facility).join(', ')} (durch Wechsel der Einrichtung verbunden)`
            : `Einrichtung: ${records[0]?.facility ?? ''}`,
        ],
      },
      kind: 'child', logSubject: log,
    }
  }
  if (subject.kind === 'employee') {
    const log = employeeSubject(db, subject.id)
    const employee = db.select().from(employees).where(eq(employees.id, subject.id)).get()
    if (!log || !employee) throw new ServiceError(404, 'not_found')
    const userIds = db.select({ id: users.id }).from(users).where(eq(users.employeeId, subject.id)).all().map(row => row.id)
    const facility = db.select({ name: facilities.name }).from(facilities).where(eq(facilities.id, employee.facilityId)).get()?.name ?? ''
    return {
      ctx: {
        ...base, kind: 'employee', childIds: [], employeeId: subject.id, userIds, personName: employee.name,
        namePattern: namePattern([employee.name, employee.firstName ?? employee.name.split(/\s+/)[0],
          employee.firstName && employee.lastName ? `${employee.firstName} ${employee.lastName}` : null]),
      },
      person: {
        name: employee.name,
        details: [`Einrichtung: ${facility}`, employee.leftOn ? `ausgeschieden am ${germanDate(employee.leftOn)}` : ''].filter(Boolean),
      },
      kind: 'employee', logSubject: log,
    }
  }
  const log = userSubject(db, subject.id)
  const account = db.select().from(users).where(eq(users.id, subject.id)).get()
  if (!log || !account || account.role === 'terminal') throw new ServiceError(404, 'not_found')
  if (account.employeeId !== null) return resolveSubject(db, { kind: 'employee', id: account.employeeId })
  return {
    ctx: { ...base, kind: 'employee', childIds: [], employeeId: null, userIds: [account.id], personName: account.username, namePattern: null },
    person: { name: account.username, details: [`Zugang (${ROLE_LOG_LABELS[account.role]}) ohne Mitarbeiter-Eintrag`] },
    kind: 'user', logSubject: log,
  }
}

// ---------------------------------------------------------------------------------------------------------------- reading

const TABLES_BY_NAME = new Map<string, SQLiteTable>(
  (Object.values(schema) as unknown[]).filter((value): value is SQLiteTable => typeof value === 'object' && value !== null && getTableNameSafe(value) !== null)
    .map(table => [getTableName(table), table]),
)
function getTableNameSafe(value: object): string | null {
  try {
    const name = getTableName(value as SQLiteTable)
    return typeof name === 'string' && name ? name : null
  }
  catch {
    return null
  }
}

/** The column keys of a table that point to another table, with that table's SQL name. */
export function foreignKeysOf(table: SQLiteTable): Map<string, { table: string; column: SQLiteColumn }> {
  const byColumn = new Map<SQLiteColumn, string>(Object.entries(getTableColumns(table)).map(([key, column]) => [column as SQLiteColumn, key]))
  const found = new Map<string, { table: string; column: SQLiteColumn }>()
  for (const fk of getTableConfig(table).foreignKeys) {
    const reference = fk.reference()
    const key = byColumn.get(reference.columns[0] as SQLiteColumn)
    const target = reference.foreignColumns[0] as SQLiteColumn | undefined
    if (key && target && reference.columns.length === 1) found.set(key, { table: getTableName(target.table as SQLiteTable), column: target })
  }
  return found
}

/** Reads the rows of an area: every column but files (a flag says whether a row has one); secrets only as set/not set. */
function readArea(spec: AreaSpec, ctx: ExportContext): { columns: ExportColumn[]; rows: ExportRow[]; hasFile: boolean[] } {
  const table = spec.table
  const tableName = getTableName(table)
  const all = getTableColumns(table) as Record<string, SQLiteColumn>
  const refs = foreignKeysOf(table)
  const selection: Record<string, SQLiteColumn | SQL> = {}
  const columns: ExportColumn[] = []
  for (const [key, column] of Object.entries(all)) {
    if (column.dataType === 'buffer') continue
    selection[key] = column
    columns.push({
      key, label: dataExportColumnLabel(tableName, key) ?? key, refTable: refs.get(key)?.table,
      secret: spec.secret?.includes(key) || undefined,
    })
  }
  if (spec.files) selection.__hasFile = sql<number>`(${all[spec.files.blob]} IS NOT NULL)`
  const where = spec.where(ctx)
  if (where === null) return { columns, rows: [], hasFile: [] }
  const order = spec.orderBy ?? (all.id ? [all.id] : [])
  let rows = ctx.db.select(selection).from(table).where(where).orderBy(...order.map(column => asc(column))).all() as ExportRow[]
  if (spec.filter) rows = rows.filter(row => spec.filter!(row, ctx))
  const hasFile = rows.map((row) => {
    const flag = row.__hasFile === 1 || row.__hasFile === true
    delete row.__hasFile
    for (const key of spec.secret ?? []) row[key] = row[key] === null || row[key] === undefined || row[key] === '' ? SECRET_NOT_SET : SECRET_SET
    return flag
  })
  return { columns, rows, hasFile }
}

/** The name behind an id of a table, for the ids given; ids without a name stay out (shown as „Nr. …“). */
function namesOf(db: Db, tableName: string, ids: number[]): Map<number, string> {
  const found = new Map<number, string>()
  if (!ids.length) return found
  const put = (rows: { id: number | null; name: string }[]) => { for (const row of rows) if (row.id !== null) found.set(row.id, row.name) }
  const dated = (label: string, value: string | null) => (value ? `${label} ${germanMoment(value)}` : label)
  for (let start = 0; start < ids.length; start += 500) {
    const chunk = ids.slice(start, start + 500)
    switch (tableName) {
      case 'users': {
        const rows = db.select({ id: users.id, username: users.username, employee: employees.name }).from(users)
          .leftJoin(employees, eq(employees.id, users.employeeId)).where(inArray(users.id, chunk)).all()
        put(rows.map(row => ({ id: row.id, name: row.employee ? `${row.employee} (${row.username})` : row.username })))
        break
      }
      case 'children':
        put(db.select({ id: children.id, name: sql<string>`${children.firstName} || ' ' || ${children.lastName}` }).from(children).where(inArray(children.id, chunk)).all())
        break
      case 'calendar_events':
        put(db.select({ id: calendarEvents.id, title: calendarEvents.title, date: calendarEvents.date }).from(calendarEvents)
          .where(inArray(calendarEvents.id, chunk)).all().map(row => ({ id: row.id, name: `${row.title} (${germanDate(row.date)})` })))
        break
      case 'meals': {
        // The meal's newest name.
        const rows = db.select({ id: mealVersions.mealId, name: mealVersions.name }).from(mealVersions)
          .where(inArray(mealVersions.mealId, chunk)).orderBy(asc(mealVersions.validFrom)).all()
        put(rows)
        break
      }
      case 'team_meetings':
        put(db.select({ id: teamMeetings.id, date: teamMeetings.date }).from(teamMeetings).where(inArray(teamMeetings.id, chunk)).all()
          .map(row => ({ id: row.id, name: dated('Teamsitzung vom', row.date) })))
        break
      case 'child_attendance_days':
        put(db.select({ id: childAttendanceDays.id, date: childAttendanceDays.date }).from(childAttendanceDays)
          .where(inArray(childAttendanceDays.id, chunk)).all().map(row => ({ id: row.id, name: germanDate(row.date) })))
        break
      case 'staff_talks':
        put(db.select({ id: staffTalks.id, date: staffTalks.date }).from(staffTalks).where(inArray(staffTalks.id, chunk)).all()
          .map(row => ({ id: row.id, name: dated('Gespräch vom', row.date) })))
        break
      case 'child_parent_meetings':
        put(db.select({ id: childParentMeetings.id, date: childParentMeetings.date }).from(childParentMeetings)
          .where(inArray(childParentMeetings.id, chunk)).all().map(row => ({ id: row.id, name: dated('Elterngespräch vom', row.date) })))
        break
      case 'employee_children':
        put(db.select({ id: employeeChildren.id, firstName: employeeChildren.firstName, birthDate: employeeChildren.birthDate })
          .from(employeeChildren).where(inArray(employeeChildren.id, chunk)).all()
          .map(row => ({ id: row.id, name: row.firstName || `Kind, geb. ${germanDate(row.birthDate)}` })))
        break
      case 'bem_processes':
        put(db.select({ id: bemProcesses.id, createdAt: bemProcesses.createdAt }).from(bemProcesses).where(inArray(bemProcesses.id, chunk)).all()
          .map(row => ({ id: row.id, name: dated('BEM vom', row.createdAt.slice(0, 10)) })))
        break
      case 'time_records':
        put(db.select({ id: timeRecords.id, date: timeRecords.date, start: timeRecords.start, end: timeRecords.end }).from(timeRecords)
          .where(inArray(timeRecords.id, chunk)).all()
          .map(row => ({ id: row.id, name: `${germanDate(row.date)} ${clockText(row.start)}–${row.end === null ? '' : clockText(row.end)}` })))
        break
      case 'applicant_visits':
        put(db.select({ id: applicantVisits.id, name: applicantVisits.name }).from(applicantVisits).where(inArray(applicantVisits.id, chunk)).all())
        break
      default: {
        const table = TABLES_BY_NAME.get(tableName)
        if (!table) break
        const columns = getTableColumns(table) as Record<string, SQLiteColumn>
        const nameKey = ['name', 'title', 'label', 'organisation', 'familyName', 'text', 'username'].find(key => columns[key])
        if (!nameKey || !columns.id) break
        put(db.select({ id: columns.id, name: columns[nameKey]! }).from(table).where(inArray(columns.id, chunk)).all() as { id: number; name: string }[])
      }
    }
  }
  return found
}

// --------------------------------------------------------------------------------------------------------- showing values

const RATING_TEXT: Record<string, string> = Object.fromEntries(RATING_LEGEND.entries.map(entry => [entry.value, `${entry.symbol} (${entry.label})`]))

function answerText(item: Exclude<FormItem, { kind: 'note' }>, value: FormAnswer): string {
  switch (item.kind) {
    case 'text': return typeof value === 'string' ? richTextToPlain(value) : ''
    case 'date': return typeof value === 'string' && value ? germanMoment(value) : ''
    case 'checkbox': return value === true ? 'ja' : 'nein'
    case 'choices': {
      const chosen: unknown[] = Array.isArray(value) ? value : []
      return item.options.filter(option => chosen.includes(option.id)).map(option => option.label).join(', ')
    }
    case 'rating': {
      const rating = (value ?? {}) as { value?: string | null; remark?: string }
      return [rating.value ? RATING_TEXT[rating.value] ?? rating.value : '', rating.remark ?? ''].filter(Boolean).join(' – ')
    }
    case 'milestone': {
      const milestone = (value ?? {}) as { reached?: boolean; remark?: string }
      return [milestone.reached ? 'erreicht' : 'nicht erreicht', milestone.remark ?? ''].filter(Boolean).join(' – ')
    }
    case 'table': {
      const rows = Array.isArray(value) ? value as { id: string; cells: Record<string, unknown> }[] : []
      return rows.map((row) => {
        const label = item.rows.find(entry => entry.id === row.id)?.label
        const cells = item.columns.map((column) => {
          const cell = row.cells?.[column.id]
          const text = cell === true ? 'ja' : cell === false || cell === null || cell === undefined ? '' : germanMoment(String(cell))
          return text ? `${column.heading}: ${text}` : ''
        }).filter(Boolean).join(', ')
        return [label, cells].filter(Boolean).join(': ')
      }).filter(Boolean).join(' | ')
    }
  }
}

/** A filled Bogen as readable text: „Abschnitt“ headings, then „Frage: Antwort“ per line (empty answers left out). */
export function formText(contentJson: unknown, answersJson: unknown): string {
  try {
    const content = JSON.parse(String(contentJson)) as FormContent
    const answers = JSON.parse(String(answersJson ?? '{}')) as Record<string, unknown>
    const lines: string[] = []
    for (const section of content.sections ?? []) {
      const items = answerableItems({ sections: [section] })
      const answered = items.map(item => [itemLabel(item, section.title), answerText(item, answerOf(item, answers))] as const)
        .filter(([, text]) => text !== '' && text !== 'nein' && text !== 'nicht erreicht')
      if (!answered.length) continue
      if (section.title) lines.push(`■ ${section.title}`)
      for (const [label, text] of answered) lines.push(`${label}: ${text}`)
    }
    return lines.join('\n')
  }
  catch {
    return ''
  }
}

/** A stored value as the Übersicht and the CSV show it. */
function showValue(table: string, column: ExportColumn, value: unknown, names: Map<string, Map<number, string>>): string {
  if (value === null || value === undefined) return ''
  if (column.secret || column.computed) return String(value)
  if (column.refTable && typeof value === 'number') return names.get(column.refTable)?.get(value) ?? `Nr. ${value}`
  const tableKey = `${table}.${column.key}`
  if (typeof value === 'boolean') return value ? 'ja' : 'nein'
  if (typeof value === 'number') {
    if (TIME_OF_DAY_KEYS.has(tableKey) || (TIME_OF_DAY_KEYS.has(column.key) && Number.isInteger(value))) return clockText(value)
    if (DURATION_KEYS.has(tableKey) || DURATION_KEYS.has(column.key)) return durationText(value)
    if (WORKDAY_KEYS.has(column.key)) return workdaysText(value)
    if (column.key === 'weekday') return WEEKDAY_SHORT[value] ?? String(value)
    return Number.isInteger(value) ? String(value) : String(value).replace('.', ',')
  }
  if (Array.isArray(value)) return value.join(', ')
  if (typeof value === 'object') return JSON.stringify(value)
  const text = String(value)
  const word = dataExportValueLabel(table, column.key, text)
  if (word !== undefined) return word
  if (ISO_DATE.test(text) || ISO_INSTANT.test(text)) return germanMoment(text)
  if (YEAR_MONTH.test(text)) return `${text.slice(5, 7)}.${text.slice(0, 4)}`
  if (MONTH_DAY.test(text) && column.key === 'birthday') return `${text.slice(3, 5)}.${text.slice(0, 2)}.`
  return text
}

// --------------------------------------------------------------------------------------------------------------- collect

const EXTENSIONS: Record<string, string> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' }

/** Reads everything about the person (no files yet: those are read one by one while the ZIP is written). */
export function collectDataExport(db: Db, subject: DataExportSubject, actor: SessionUser, now: Date = new Date()): CollectedExport & { logSubject: ResolvedSubject['logSubject'] } {
  const resolved = resolveSubject(db, subject)
  const { ctx } = resolved
  const specs = ctx.kind === 'child' ? CHILD_AREAS : EMPLOYEE_AREAS
  const areas: CollectedArea[] = []
  const pendingFiles: { area: CollectedArea; rowIndex: number }[] = []
  for (const spec of specs) {
    const { columns, rows, hasFile } = readArea(spec, ctx)
    const table = getTableName(spec.table)
    if (table === 'forms') columns.push({ key: '__text', label: 'Inhalt (lesbar)', computed: true })
    if (table === 'forms') for (const row of rows) row.__text = formText(row.content, row.answers)
    const area: CollectedArea = {
      spec, table, columns, rows,
      marks: rows.map(row => [...new Set([spec.mark, spec.rowMark?.(row)].filter((mark): mark is DataExportMark => !!mark))]),
      files: rows.map(() => null),
    }
    areas.push(area)
    hasFile.forEach((has, rowIndex) => { if (has) pendingFiles.push({ area, rowIndex }) })
  }

  // The names behind the ids, table by table.
  const wanted = new Map<string, Set<number>>()
  for (const area of areas) {
    for (const column of area.columns) {
      if (!column.refTable) continue
      const set = wanted.get(column.refTable) ?? new Set<number>()
      for (const row of area.rows) if (typeof row[column.key] === 'number') set.add(row[column.key] as number)
      wanted.set(column.refTable, set)
    }
  }
  const names = new Map<string, Map<number, string>>()
  for (const [table, idSet] of wanted) names.set(table, namesOf(db, table, [...idSet].sort((a, b) => a - b)))

  const shown = areas.map(area => area.rows.map(row => area.columns.map(column => showValue(area.table, column, row[column.key], names))))

  // Readable, unique file names.
  const used = new Set<string>()
  const files: CollectedExport['files'] = []
  for (const { area, rowIndex } of pendingFiles) {
    const spec = area.spec.files!
    const row = area.rows[rowIndex]!
    const show = (key: string) => {
      const index = area.columns.findIndex(column => column.key === key)
      return index === -1 ? '' : shown[areas.indexOf(area)]![rowIndex]![index]!
    }
    const extension = EXTENSIONS[spec.mime(row)] ?? 'bin'
    const base = readableFileName(spec.name(row, show).replace(new RegExp(`\\.${extension}$|\\.jpeg$`, 'i'), ''))
    const folder = [DOCUMENT_FOLDER, ...(area.marks[rowIndex]!.includes('confidential') ? [CONFIDENTIAL_FOLDER] : []), readableFileName(area.spec.title, 80)]
    let path = `${folder.join('/')}/${base}.${extension}`
    for (let n = 2; used.has(path.toLowerCase()); n++) path = `${folder.join('/')}/${base} (${n}).${extension}`
    used.add(path.toLowerCase())
    area.files[rowIndex] = path
    files.push({ path, area, rowIndex })
  }

  // „Als Bearbeiter erfasst“: counts only.
  const actorCounts: ActorCount[] = []
  if (ctx.kind === 'employee') {
    for (const entry of ACTOR_COLUMNS) {
      const column = (getTableColumns(entry.table) as Record<string, SQLiteColumn>)[entry.column]!
      const where = entry.target === 'user' ? (ctx.userIds.length ? anyOf(column, ctx.userIds) : null)
        : ctx.employeeId === null ? null : eq(column, ctx.employeeId)
      if (where === null) continue
      const count = db.select({ n: sql<number>`count(*)` }).from(entry.table).where(where).get()?.n ?? 0
      if (count > 0) actorCounts.push({ what: entry.what, count })
    }
  }

  const createdBy = accessActorOf(db, actor).name
  return {
    kind: resolved.kind, person: resolved.person, areas, actorCounts, names, shown, files, createdAt: now,
    createdBy: createdBy === actor.username ? createdBy : `${createdBy} (${actor.username})`, logSubject: resolved.logSubject,
  }
}

// ------------------------------------------------------------------------------------------------------------- the files

const csvLine = (fields: string[]) => fields.map(value => csvField(csvText(value))).join(';')

/** An area as CSV: the columns as shown, then „Hinweis“ (the marks) and, with files, „Datei“. */
export function areaCsv(data: CollectedExport, areaIndex: number): string {
  const area = data.areas[areaIndex]!
  const withFiles = !!area.spec.files
  const header = [...area.columns.map(column => column.label), 'Hinweis', ...(withFiles ? ['Datei'] : [])]
  const lines = [csvLine(header)]
  area.rows.forEach((_, rowIndex) => {
    lines.push(csvLine([
      ...data.shown[areaIndex]![rowIndex]!, area.marks[rowIndex]!.map(mark => DATA_EXPORT_MARK_LABELS[mark]).join('; '),
      ...(withFiles ? [area.files[rowIndex] ?? ''] : []),
    ]))
  })
  return `${CSV_BOM}${lines.join('\r\n')}\r\n`
}

/** The CSV file of an area inside the ZIP. */
export function areaCsvPath(data: CollectedExport, areaIndex: number): string {
  return `${DATA_FOLDER}/${pad(areaIndex + 1)} ${readableFileName(data.areas[areaIndex]!.spec.title, 90)}.csv`
}

const ACTOR_CSV = `${DATA_FOLDER}/Als Bearbeiter erfasst.csv`

/** Everything as one JSON document (raw values; the names behind the ids under `verweise`). */
export function dataJson(data: CollectedExport): string {
  const verweise: Record<string, Record<string, string>> = {}
  for (const [table, map] of data.names) if (map.size) verweise[table] = Object.fromEntries([...map].map(([id, name]) => [String(id), name]))
  return JSON.stringify({
    format: 'datenauskunft', version: 1,
    erstelltAm: data.createdAt.toISOString(), erstelltVon: data.createdBy,
    person: { art: DATA_EXPORT_KIND_LABELS[data.kind], name: data.person.name, angaben: data.person.details },
    hinweise: dataExportHints(data.kind),
    markierungen: DATA_EXPORT_MARK_LABELS,
    bereiche: data.areas.map((area, index) => ({
      schluessel: area.spec.key, titel: area.spec.title, abschnitt: area.spec.section, tabelle: area.table,
      csv: area.rows.length ? areaCsvPath(data, index) : null,
      spalten: area.columns.map(column => ({ schluessel: column.key, name: column.label, ...(column.refTable ? { verweisAuf: column.refTable } : {}) })),
      zeilen: area.rows.map((row, rowIndex) => ({
        ...row,
        ...(area.marks[rowIndex]!.length ? { _markierungen: area.marks[rowIndex]!.map(mark => DATA_EXPORT_MARK_LABELS[mark]) } : {}),
        ...(area.files[rowIndex] ? { _datei: area.files[rowIndex] } : {}),
      })),
    })),
    alsBearbeiterErfasst: data.actorCounts.map(entry => ({ was: entry.what, anzahl: entry.count })),
    verweise,
    nichtEnthalten: [...NOT_INCLUDED_NOTES, ...EXCLUDED_COLUMNS.map(entry => `${getTableName(entry.table)}.${entry.column}: ${entry.reason}`)],
  }, null, 2)
}

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!)
const cut = (text: string) => (text.length > OVERVIEW_MAX_TEXT ? `${text.slice(0, OVERVIEW_MAX_TEXT)} … (gekürzt, vollständig in „${DATA_FOLDER}“)` : text)
const cell = (text: string) => escapeHtml(cut(text)).replace(/\n/g, '<br>')

const MARK_CLASS: Record<DataExportMark, string> = { others: 'mark-others', confidential: 'mark-confidential', recipients: 'mark-recipients' }
const markBadges = (marks: readonly DataExportMark[]) =>
  marks.map(mark => `<span class="mark ${MARK_CLASS[mark]}">${escapeHtml(DATA_EXPORT_MARK_LABELS[mark])}</span>`).join(' ')

/** The columns the Übersicht shows of an area: not the ids, not the person's own id, not raw form JSON, not empty ones. */
function shownColumns(data: CollectedExport, areaIndex: number): number[] {
  const area = data.areas[areaIndex]!
  const hidden = new Set(['id', 'sortOrder', ...area.spec.via, ...(area.table === 'forms' ? ['content', 'answers'] : [])])
  return area.columns.map((column, index) => ({ column, index }))
    .filter(({ column, index }) => !hidden.has(column.key)
      && data.shown[areaIndex]!.some(row => row[index] !== '' && row[index] !== 'nein'))
    .map(({ index }) => index)
}

/** The Übersicht as a self-contained HTML page (no scripts, no external resources), printed to PDF by Chromium. */
export function overviewHtml(data: CollectedExport): string {
  const filled = data.areas.map((area, index) => ({ area, index })).filter(({ area }) => area.rows.length > 0)
  const empty = data.areas.filter(area => area.rows.length === 0)
  const sections: string[] = []
  let currentSection = ''
  for (const { area, index } of filled) {
    if (area.spec.section !== currentSection) {
      currentSection = area.spec.section
      sections.push(`<h2>${escapeHtml(currentSection)}</h2>`)
    }
    const areaMarks = area.spec.mark ? [area.spec.mark] : []
    const columns = shownColumns(data, index)
    const rows = data.shown[index]!.slice(0, OVERVIEW_MAX_ROWS)
    const fileColumn = !!area.spec.files
    const parts = [`<section class="area"><h3>${escapeHtml(area.spec.title)} <span class="count">(${area.rows.length})</span></h3>`]
    if (areaMarks.length) parts.push(`<p>${markBadges(areaMarks)}</p>`)
    const rowMarks = (rowIndex: number) => area.marks[rowIndex]!.filter(mark => !areaMarks.includes(mark))
    if (rows.length <= 3 || columns.length > 7) {
      rows.forEach((values, rowIndex) => {
        const items = columns.map(columnIndex => `<dt>${escapeHtml(area.columns[columnIndex]!.label)}</dt><dd>${cell(values[columnIndex]!)}</dd>`)
        if (fileColumn && area.files[rowIndex]) items.push(`<dt>Datei</dt><dd>${cell(area.files[rowIndex]!)}</dd>`)
        const marks = rowMarks(rowIndex)
        parts.push(`<div class="record">${marks.length ? `<p>${markBadges(marks)}</p>` : ''}<dl>${items.join('')}</dl></div>`)
      })
    }
    else {
      const head = columns.map(columnIndex => `<th>${escapeHtml(area.columns[columnIndex]!.label)}</th>`).join('')
      const anyRowMarks = rows.some((_, rowIndex) => rowMarks(rowIndex).length > 0)
      const body = rows.map((values, rowIndex) => `<tr>${columns.map(columnIndex => `<td>${cell(values[columnIndex]!)}</td>`).join('')}`
        + `${fileColumn ? `<td>${cell(area.files[rowIndex] ?? '')}</td>` : ''}${anyRowMarks ? `<td>${markBadges(rowMarks(rowIndex))}</td>` : ''}</tr>`).join('')
      parts.push(`<table><thead><tr>${head}${fileColumn ? '<th>Datei</th>' : ''}${anyRowMarks ? '<th>Hinweis</th>' : ''}</tr></thead><tbody>${body}</tbody></table>`)
    }
    if (area.rows.length > OVERVIEW_MAX_ROWS) {
      parts.push(`<p class="more">… und ${area.rows.length - OVERVIEW_MAX_ROWS} weitere Einträge: vollständig in „${escapeHtml(areaCsvPath(data, index))}“.</p>`)
    }
    parts.push('</section>')
    sections.push(parts.join(''))
  }
  const contents = filled.map(({ area, index }) => `<tr><td>${escapeHtml(area.spec.title)}</td><td class="num">${area.rows.length}</td>`
    + `<td>${escapeHtml(areaCsvPath(data, index))}</td></tr>`).join('')
  const actorRows = data.actorCounts.map(entry => `<tr><td>${escapeHtml(entry.what)}</td><td class="num">${entry.count}</td></tr>`).join('')
  const hints = dataExportHints(data.kind).map(text => `<li>${escapeHtml(text)}</li>`).join('')
  const notIncluded = [...NOT_INCLUDED_NOTES, ...[...new Set(EXCLUDED_COLUMNS.map(entry => entry.reason))].map(reason => `Nicht enthalten: ${reason}.`)]
    .map(text => `<li>${escapeHtml(text)}</li>`).join('')
  return `<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><title>Datenauskunft ${escapeHtml(data.person.name)}</title><style>
@page { size: A4; margin: 14mm 12mm 16mm; }
body { font-family: Arial, Helvetica, sans-serif; font-size: 9pt; color: #111; }
h1 { font-size: 16pt; margin: 0 0 4pt; } h2 { font-size: 12pt; margin: 16pt 0 6pt; border-bottom: 1px solid #999; page-break-after: avoid; }
h3 { font-size: 10pt; margin: 10pt 0 4pt; page-break-after: avoid; } .count { font-weight: normal; color: #555; }
table { border-collapse: collapse; width: 100%; margin-bottom: 6pt; } th, td { border: 1px solid #bbb; padding: 2pt 3pt; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
th { background: #eee; } tr { page-break-inside: avoid; } .num { text-align: right; white-space: nowrap; }
.record { border: 1px solid #ccc; padding: 3pt 5pt; margin-bottom: 4pt; page-break-inside: avoid; }
dl { display: grid; grid-template-columns: 35% 65%; margin: 0; } dt { color: #444; padding: 1pt 0; } dd { margin: 0; padding: 1pt 0; overflow-wrap: anywhere; }
.mark { display: inline-block; padding: 0 4pt; border-radius: 3pt; font-size: 8pt; font-weight: bold; }
.mark-others { background: #fde68a; } .mark-confidential { background: #fecaca; } .mark-recipients { background: #bae6fd; }
.header p { margin: 1pt 0; } .more { color: #555; font-style: italic; } .warning { border: 2px solid #b45309; padding: 4pt 6pt; margin: 8pt 0; }
</style></head><body>
<div class="header"><h1>Datenauskunft nach Art. 15 DSGVO</h1>
<p><strong>${escapeHtml(DATA_EXPORT_KIND_LABELS[data.kind])}: ${escapeHtml(data.person.name)}</strong></p>
${data.person.details.map(detail => `<p>${escapeHtml(detail)}</p>`).join('')}
<p>Erstellt am ${escapeHtml(berlinTime.format(data.createdAt).replace(',', ''))} von ${escapeHtml(data.createdBy)}</p></div>
<p class="warning">Enthält besonders schützenswerte Daten. Nur sicher herausgeben (ausgedruckt oder auf einem verschlüsselten USB-Stick), nicht als gewöhnliche E-Mail. Markierte Einträge vor der Herausgabe prüfen (siehe „Hinweise“ am Ende).</p>
<h2>Inhalt</h2>
<table><thead><tr><th>Bereich</th><th class="num">Anzahl</th><th>Datei im Ordner „${DATA_FOLDER}“</th></tr></thead><tbody>${contents}</tbody></table>
<p>Ohne Einträge: ${escapeHtml(empty.map(area => area.spec.title).join(', ') || '–')}.</p>
<p>Gespeicherte Dateien: ${data.files.length} im Ordner „${DOCUMENT_FOLDER}“.</p>
${sections.join('\n')}
${data.files.length ? `<h2>Gespeicherte Dateien</h2><table><thead><tr><th>Datei</th><th>Bereich</th><th>Hinweis</th></tr></thead><tbody>${data.files
    .map(file => `<tr><td>${cell(file.path)}</td><td>${escapeHtml(file.area.spec.title)}</td><td>${markBadges(file.area.marks[file.rowIndex]!)}</td></tr>`).join('')}</tbody></table>` : ''}
${data.kind === 'child' ? '' : `<h2>Als Bearbeiter erfasst</h2><p>Wie oft die Person bei Daten anderer Personen als Bearbeiter eingetragen ist (nur die Anzahl).</p>${actorRows
    ? `<table><thead><tr><th>Was</th><th>Anzahl</th></tr></thead><tbody>${actorRows}</tbody></table>` : '<p>Keine Einträge.</p>'}`}
<h2>Hinweise</h2><ul>${hints}</ul>
<h3>Was die Auskunft nicht enthält</h3><ul>${notIncluded}</ul>
</body></html>`
}

// ------------------------------------------------------------------------------------------------------------------ ZIP

export type HtmlPdfRenderer = (html: string) => Promise<Buffer>

export interface DataExportFile {
  filename: string
  /** The ZIP, chunk by chunk (files are read from the database one at a time while it is consumed). */
  chunks: AsyncGenerator<Buffer>
  /** Whether the Übersicht became a PDF (otherwise „Übersicht.html“). */
  pdf: boolean
  areas: number
  rows: number
  files: number
}

/** The file name of the download: „Datenauskunft-Mia-Müller-2026-12-14.zip“. */
function zipName(data: CollectedExport): string {
  const day = `${data.createdAt.getFullYear()}-${pad(data.createdAt.getMonth() + 1)}-${pad(data.createdAt.getDate())}`
  return `Datenauskunft-${readableFileName(data.person.name, 60).replace(/[\s,]+/g, '-')}-${day}.zip`
}

/** Reads one stored file (by the row's id) – only while the ZIP is written, one at a time. */
function readFile(db: Db, area: CollectedArea, row: ExportRow): Buffer | null {
  const columns = getTableColumns(area.spec.table) as Record<string, SQLiteColumn>
  const blob = columns[area.spec.files!.blob]!
  const found = db.select({ data: blob }).from(area.spec.table).where(eq(columns.id!, row.id as number)).get() as { data: Buffer | null } | undefined
  return found?.data ?? null
}

async function* zipEntries(db: Db, data: CollectedExport, overview: { name: string; data: Buffer }): AsyncGenerator<ZipInput> {
  yield { name: overview.name, data: overview.data, compress: overview.name.endsWith('.html') }
  yield { name: `${DATA_FOLDER}/${DATA_JSON}`, data: Buffer.from(dataJson(data), 'utf8') }
  for (let index = 0; index < data.areas.length; index++) {
    if (data.areas[index]!.rows.length) yield { name: areaCsvPath(data, index), data: Buffer.from(areaCsv(data, index), 'utf8') }
  }
  if (data.kind !== 'child') {
    const lines = [csvLine(['Was', 'Anzahl']), ...data.actorCounts.map(entry => csvLine([entry.what, String(entry.count)]))]
    yield { name: ACTOR_CSV, data: Buffer.from(`${CSV_BOM}${lines.join('\r\n')}\r\n`, 'utf8') }
  }
  for (const file of data.files) {
    const bytes = readFile(db, file.area, file.area.rows[file.rowIndex]!)
    // A file deleted meanwhile leaves its row in the data without the file.
    if (bytes) yield { name: file.path, data: bytes, compress: false }
  }
}

/**
 * Builds the Datenauskunft of one person for the Träger and writes „Datenexport erstellt“ into the Zugriffsprotokoll
 * (always, the person as subject). The Übersicht is printed to PDF by `renderPdf`; should that fail (no Chromium), the ZIP
 * holds it as „Übersicht.html“ instead – the data are complete either way.
 */
export async function createDataExport(
  db: Db, actor: SessionUser, subject: DataExportSubject, renderPdf: HtmlPdfRenderer, now: Date = new Date(),
): Promise<DataExportFile> {
  const data = collectDataExport(db, subject, actor, now)
  const html = overviewHtml(data)
  let overview: { name: string; data: Buffer }
  try {
    overview = { name: OVERVIEW_PDF, data: await renderPdf(html) }
  }
  catch (error) {
    console.warn('Datenauskunft: PDF der Übersicht nicht möglich, lege sie als HTML bei.', error)
    overview = { name: OVERVIEW_HTML, data: Buffer.from(html, 'utf8') }
  }
  const rows = data.areas.reduce((sum, area) => sum + area.rows.length, 0)
  logAccess(db, actor, {
    action: data.kind === 'child' ? 'child.export' : 'employee.export', subject: data.logSubject, always: true,
    detail: `Datenauskunft: ${data.areas.filter(area => area.rows.length).length} Bereiche, ${data.files.length} Dateien`,
  }, now)
  return {
    filename: zipName(data), chunks: zipStream(zipEntries(db, data, overview), now), pdf: overview.name === OVERVIEW_PDF,
    areas: data.areas.length, rows, files: data.files.length,
  }
}

