import { csvField, csvText, CSV_BOM } from './cashCsv'
import { isValidIsoDate, parseIsoDate } from './dates'
import type { PermissionKey } from './permissions'
import type { IsoDate } from './types'

/**
 * Mitarbeitende → „Listen“: lists of the facility's staff with columns chosen from the personnel file (e.g. for the
 * Betriebsarzt: Vorname, Nachname, Geburtsdatum, Geschlecht, Gruppe, Beruf, Eintrittsdatum, Telefon). A list keeps only
 * its definition (name, columns, who is on it, sorting); opened, printed or downloaded it shows the data of that moment.
 * Every column belongs to the category of the personnel file that shows it; a viewer only picks and only receives the
 * columns of the categories they may see there – the server builds the table per viewer (staffListTable), whatever the
 * saved list holds. Also: the new personnel file fields „Vorname“, „Nachname“ (splitName prefills them from the display
 * name) and „Geschlecht“.
 */

// --- Geschlecht -----------------------------------------------------------------------------------------------------

/** „Geschlecht“ of the personnel file; null = „keine Angabe“ (the default). */
export const GENDERS = ['female', 'male', 'diverse'] as const
export type Gender = typeof GENDERS[number]
export const GENDER_LABELS: Record<Gender, string> = { female: 'weiblich', male: 'männlich', diverse: 'divers' }
/** The text of „keine Angabe“ (the select's empty choice). */
export const GENDER_NONE_LABEL = 'keine Angabe'

export const isGender = (value: unknown): value is Gender => typeof value === 'string' && (GENDERS as readonly string[]).includes(value)

/** null (fine; null and undefined = keine Angabe) or the error code of a value that is no Geschlecht. */
export function genderError(value: unknown): 'gender_invalid' | null {
  return value == null || isGender(value) ? null : 'gender_invalid'
}

// --- Vorname / Nachname ---------------------------------------------------------------------------------------------

/**
 * Vorname and Nachname from a display name, split at the last space („Anna Maria Müller“ → „Anna Maria“ + „Müller“);
 * spaces at the ends and doubled ones (also tabs and line breaks) do not count. Without a space the whole name is the
 * Nachname (Vorname empty). The migration that added the fields (0164) prefilled them once by the same rule in SQL, and
 * a new employee gets them like this.
 */
export function splitName(name: string): { firstName: string; lastName: string } {
  const clean = name.replace(/[ \t\r\n]+/g, ' ').replace(/^ | $/g, '')
  const space = clean.lastIndexOf(' ')
  return space === -1 ? { firstName: '', lastName: clean } : { firstName: clean.slice(0, space), lastName: clean.slice(space + 1) }
}

/** splitName as stored: empty parts are null. */
export function namePartsOf(name: string): { firstName: string | null; lastName: string | null } {
  const { firstName, lastName } = splitName(name)
  return { firstName: firstName || null, lastName: lastName || null }
}

type NameParts = { firstName: string | null; lastName: string | null }
const sameParts = (a: NameParts, b: NameParts) => a.firstName === b.firstName && a.lastName === b.lastName

/**
 * Vorname and Nachname after the display name changed from `before.name` to `name`: split from the new name when the
 * stored parts are still the ones split from the old name (never changed by hand) and the update does not bring other
 * parts (`given`, the personal block's parts; left out or the stored ones = none); undefined = leave them. So „Anna
 * Müller“ → „Anna Schmidt“ also makes the Nachname „Schmidt“, while parts corrected by hand („von Berg“) stay.
 */
export function followedNameParts(
  before: NameParts & { name: string }, name: string, given: { firstName?: string | null; lastName?: string | null } = {},
): NameParts | undefined {
  const next = namePartsOf(name)
  const old = namePartsOf(before.name)
  if (sameParts(next, old) || !sameParts(before, old)) return undefined
  const brings = (value: string | null | undefined, stored: string | null) => value !== undefined && value !== stored
  if (brings(given.firstName, before.firstName) || brings(given.lastName, before.lastName)) return undefined
  return next
}

/**
 * Whether Vorname and Nachname still fit the display name: each one given is a part of it (spaces normalised, case
 * ignored). The personnel file shows a hint otherwise (e.g. after a change of name with parts corrected by hand).
 */
export function namePartsFit(name: string, firstName: string | null | undefined, lastName: string | null | undefined): boolean {
  const normal = (value: string) => ` ${value.replace(/[ \t\r\n]+/g, ' ').trim().toLocaleLowerCase('de')} `
  const whole = normal(name)
  return [firstName, lastName].every(part => !part?.trim() || whole.includes(normal(part)))
}

// --- Spalten --------------------------------------------------------------------------------------------------------

/** The personnel file categories a column can belong to, with the key that shows them there. */
export const STAFF_LIST_CATEGORIES = ['view', 'personal', 'contract', 'sensitive'] as const
export type StaffListCategory = typeof STAFF_LIST_CATEGORIES[number]
export const CATEGORY_PERMISSION: Record<StaffListCategory, PermissionKey> = {
  view: 'employees.view',
  personal: 'employees.personal',
  contract: 'employees.contractView',
  sensitive: 'employees.sensitive',
}

export const STAFF_LIST_COLUMN_KEYS = [
  'name', 'firstName', 'lastName', 'shortName', 'gender', 'birthDate', 'birthday', 'street', 'postalCode', 'city', 'phone', 'email',
  'group', 'facility', 'qualification', 'weeklyHours', 'leftOn',
  'job', 'employedSince', 'personnelNumber', 'payGroup', 'fixedTermUntil', 'probationUntil',
  'nationality', 'disability', 'disabilityUntil',
] as const
export type StaffListColumnKey = typeof STAFF_LIST_COLUMN_KEYS[number]

export interface StaffListColumnDef {
  key: StaffListColumnKey
  label: string
  category: StaffListCategory
}

const column = (key: StaffListColumnKey, label: string, category: StaffListCategory): StaffListColumnDef => ({ key, label, category })

/**
 * The column catalogue in the order the editor offers it (the labels are the personnel file's; the server needs them for
 * the Excel file, so they live here and app/locales/de.ts refers to them).
 */
export const STAFF_LIST_COLUMNS: readonly StaffListColumnDef[] = [
  column('name', 'Name', 'view'),
  column('firstName', 'Vorname', 'personal'),
  column('lastName', 'Nachname', 'personal'),
  column('shortName', 'Kürzel', 'view'),
  column('gender', 'Geschlecht', 'personal'),
  column('birthDate', 'Geburtsdatum', 'personal'),
  column('birthday', 'Geburtstag (ohne Jahr)', 'view'),
  column('street', 'Straße und Hausnummer', 'personal'),
  column('postalCode', 'PLZ', 'personal'),
  column('city', 'Ort', 'personal'),
  column('phone', 'Telefon', 'personal'),
  column('email', 'E-Mail', 'personal'),
  column('group', 'Gruppe', 'view'),
  column('facility', 'Einrichtung', 'view'),
  column('qualification', 'Qualifikation', 'view'),
  column('weeklyHours', 'Wochenstunden', 'view'),
  column('leftOn', 'Ausgeschieden am', 'view'),
  column('job', 'Beruf', 'contract'),
  column('employedSince', 'Eintrittsdatum', 'contract'),
  column('personnelNumber', 'Personalnummer', 'contract'),
  column('payGroup', 'Entgeltgruppe und Stufe', 'contract'),
  column('fixedTermUntil', 'befristet bis', 'contract'),
  column('probationUntil', 'Probezeit bis', 'contract'),
  column('nationality', 'Staatsangehörigkeit', 'sensitive'),
  column('disability', 'Schwerbehinderung', 'sensitive'),
  column('disabilityUntil', 'Schwerbehinderung gültig bis', 'sensitive'),
]

const COLUMN_BY_KEY = new Map(STAFF_LIST_COLUMNS.map(def => [def.key, def]))

export const isStaffListColumnKey = (value: unknown): value is StaffListColumnKey =>
  typeof value === 'string' && COLUMN_BY_KEY.has(value as StaffListColumnKey)

export const columnDef = (key: StaffListColumnKey): StaffListColumnDef => COLUMN_BY_KEY.get(key)!

type Can = (key: PermissionKey) => boolean

/** Whether the viewer may see the column: the key of its category in the personnel file. */
export const mayViewColumn = (key: StaffListColumnKey, can: Can): boolean => can(CATEGORY_PERMISSION[columnDef(key).category])

/** The columns the viewer may pick, in catalogue order. */
export const allowedColumns = (can: Can): StaffListColumnDef[] => STAFF_LIST_COLUMNS.filter(def => mayViewColumn(def.key, can))

/**
 * The job titles and qualifications in words: the same as app/locales/de.ts → contract.jobs and staffing.qualifications
 * (the server cannot read the app's texts; tests/domain/staffLists.test.ts compares them).
 */
export const STAFF_LIST_JOB_LABELS: Record<string, string> = {
  childcare_worker: 'Kinderpfleger/in', social_assistant: 'Sozialassistent/in', educator: 'Erzieher/in',
  educator_complex: 'Erzieher/in mit besonders schwierigen fachlichen Tätigkeiten', curative_educator: 'Heilerziehungspfleger/in',
  social_pedagogue: 'Sozialpädagoge/-pädagogin bzw. Kindheitspädagoge/-pädagogin', deputy_head: 'Ständige Vertretung der Leitung',
  head: 'Leitung', other: 'Sonstige',
}
export const STAFF_LIST_QUALIFICATION_LABELS: Record<string, string> = {
  fachkraft: 'Fachkraft', ergaenzung: 'Ergänzungs-/Zusatzkraft', azubi_1: 'Auszubildende/r (1. Jahr)',
  azubi_2: 'Auszubildende/r (2. Jahr)', azubi_3: 'Auszubildende/r (3. Jahr)',
  azubi_spa_1: 'Sozialpädagogische Assistenz praxisintegriert (1. Jahr)',
  azubi_spa_2: 'Sozialpädagogische Assistenz praxisintegriert (2. Jahr)',
  azubi_spa_3: 'Sozialpädagogische Assistenz praxisintegriert (3. Jahr)',
  studium_1: 'Studium praxisintegriert/dual (1. Studienjahr)', studium_2: 'Studium praxisintegriert/dual (2. Studienjahr)',
  studium_3: 'Studium praxisintegriert/dual (ab 3. Studienjahr)', praktikant: 'Berufspraktikant/in (Anerkennungsjahr)',
  haushalt: 'Haushaltskraft', none: 'keine pädagogische Kraft (z. B. Aushilfe, Werkstudent/in)',
}

// --- Die Liste --------------------------------------------------------------------------------------------------------

/** Who is on a list: everyone, only the groups chosen, or the persons ticked. */
export const STAFF_LIST_AUDIENCES = ['all', 'groups', 'persons'] as const
export type StaffListAudience = typeof STAFF_LIST_AUDIENCES[number]
/** The order of the rows: by Nachname (then Vorname), or by the first column of the list (then by Nachname). */
export const STAFF_LIST_SORTS = ['lastName', 'firstColumn'] as const
export type StaffListSort = typeof STAFF_LIST_SORTS[number]

/** „Springer“ (no group) among the groups of „nur Gruppen …“. */
export const SPRINGER_GROUP = 0

export const STAFF_LIST_LIMITS = { name: 100, columns: STAFF_LIST_COLUMN_KEYS.length, ids: 500 } as const

/** What a list keeps. */
export interface StaffListDefinition {
  name: string
  columns: StaffListColumnKey[]
  audience: StaffListAudience
  /** „nur Gruppen …“: the group ids, SPRINGER_GROUP (0) for the Springer. */
  groupIds: number[]
  /** „einzelne Personen“: the employee ids. */
  employeeIds: number[]
  /** „mit Ausgeschiedenen“: also who left before today. */
  withLeft: boolean
  sort: StaffListSort
}

/** One employee as the server reads them for a list (every field; staffListTable leaves out what the viewer may not see). */
export interface StaffListSource {
  id: number
  name: string
  shortName: string
  firstName: string | null
  lastName: string | null
  gender: string | null
  /** MM-DD. */
  birthday: string | null
  birthYear: number | null
  street: string | null
  postalCode: string | null
  city: string | null
  phone: string | null
  email: string | null
  groupId: number | null
  /** The group's name; null = Springer, '' = the facility has no groups (the column stays empty). */
  groupName: string | null
  facilityName: string
  qualification: string | null
  /** The weekly hours valid today (else the first ones), null without any. */
  weeklyMinutes: number | null
  leftOn: IsoDate | null
  jobKey: string | null
  jobOther: string | null
  employedSince: IsoDate | null
  personnelNumber: string | null
  payGroup: string | null
  payLevel: number | null
  fixedTermUntil: IsoDate | null
  probationUntil: IsoDate | null
  nationality: string | null
  disability: boolean
  disabilityDegree: number | null
  disabilityEqual: boolean
  disabilityUntil: IsoDate | null
}

/** Whether the person left before `today` (the staff page lists them apart as well). */
export const hasLeft = (source: Pick<StaffListSource, 'leftOn'>, today: IsoDate): boolean => source.leftOn !== null && source.leftOn < today

/** The persons on the list: by „Wer steht drauf?“, without those who left before today unless „mit Ausgeschiedenen“. */
export function staffListMembers<T extends Pick<StaffListSource, 'id' | 'groupId' | 'leftOn'>>(
  sources: readonly T[], definition: Pick<StaffListDefinition, 'audience' | 'groupIds' | 'employeeIds' | 'withLeft'>, today: IsoDate,
): T[] {
  const groups = new Set(definition.groupIds)
  const persons = new Set(definition.employeeIds)
  return sources.filter((source) => {
    if (!definition.withLeft && hasLeft(source, today)) return false
    if (definition.audience === 'groups') return groups.has(source.groupId ?? SPRINGER_GROUP)
    if (definition.audience === 'persons') return persons.has(source.id)
    return true
  })
}

const pad = (value: number) => String(value).padStart(2, '0')

/** „TT.MM.JJJJ“ of an ISO date ('' for none). */
export function germanDate(iso: string | null): string {
  if (!iso || !isValidIsoDate(iso)) return ''
  const { year, month, day } = parseIsoDate(iso)
  return `${pad(day)}.${pad(month)}.${year}`
}

/** Hours with a comma, no trailing zeros: 2340 → „39“, 1170 → „19,5“, 1185 → „19,75“. */
function hoursText(minutes: number): string {
  return String(Math.round(minutes / 60 * 100) / 100).replace('.', ',')
}

/** The full birth date (ISO), when year and birthday form a real date. */
function birthDateOf(source: StaffListSource): IsoDate | null {
  if (source.birthYear === null || source.birthday === null) return null
  const date = `${source.birthYear}-${source.birthday}`
  return isValidIsoDate(date) ? date : null
}

/** A cell: the text shown and the value it sorts by (ISO dates, minutes as numbers). */
interface Cell { text: string; sort: string | number | null }

const textCell = (value: string | null | undefined): Cell => ({ text: value ?? '', sort: value || null })
const dateCell = (value: string | null): Cell => ({ text: germanDate(value), sort: value && isValidIsoDate(value) ? value : null })

function cellOf(key: StaffListColumnKey, source: StaffListSource): Cell {
  switch (key) {
    case 'name': return textCell(source.name)
    case 'firstName': return textCell(source.firstName)
    case 'lastName': return textCell(source.lastName)
    case 'shortName': return textCell(source.shortName)
    case 'gender': return textCell(isGender(source.gender) ? GENDER_LABELS[source.gender] : '')
    case 'birthDate': return dateCell(birthDateOf(source))
    case 'birthday': {
      const match = source.birthday ? /^(\d{2})-(\d{2})$/.exec(source.birthday) : null
      return match ? { text: `${match[2]}.${match[1]}.`, sort: source.birthday } : textCell(null)
    }
    case 'street': return textCell(source.street)
    case 'postalCode': return textCell(source.postalCode)
    case 'city': return textCell(source.city)
    case 'phone': return textCell(source.phone)
    case 'email': return textCell(source.email)
    case 'group': return textCell(source.groupName ?? 'Springer')
    case 'facility': return textCell(source.facilityName)
    case 'qualification': return textCell(source.qualification ? STAFF_LIST_QUALIFICATION_LABELS[source.qualification] ?? source.qualification : '')
    case 'weeklyHours': return source.weeklyMinutes === null ? textCell(null) : { text: hoursText(source.weeklyMinutes), sort: source.weeklyMinutes }
    case 'leftOn': return dateCell(source.leftOn)
    case 'job': {
      if (!source.jobKey) return textCell(null)
      return textCell(source.jobKey === 'other' && source.jobOther ? source.jobOther : STAFF_LIST_JOB_LABELS[source.jobKey] ?? source.jobKey)
    }
    case 'employedSince': return dateCell(source.employedSince)
    case 'personnelNumber': return textCell(source.personnelNumber)
    case 'payGroup': {
      const parts = [source.payGroup, source.payLevel === null ? null : `Stufe ${source.payLevel}`].filter(Boolean)
      return textCell(parts.join(', ') || null)
    }
    case 'fixedTermUntil': return dateCell(source.fixedTermUntil)
    case 'probationUntil': return dateCell(source.probationUntil)
    case 'nationality': return textCell(source.nationality)
    case 'disability': {
      if (!source.disability) return { text: 'nein', sort: 'nein' }
      const details = [source.disabilityDegree === null ? null : `GdB ${source.disabilityDegree}`, source.disabilityEqual ? 'gleichgestellt' : null]
        .filter(Boolean)
      const text = details.length ? `ja (${details.join(', ')})` : 'ja'
      return { text, sort: text }
    }
    case 'disabilityUntil': return dateCell(source.disabilityUntil)
  }
}

/** The text of a cell the viewer may not see (never the data). */
export const HIDDEN_CELL = '—'

export interface StaffListTableColumn {
  key: StaffListColumnKey
  label: string
  /** The viewer may not see this column in the personnel file: every cell is HIDDEN_CELL. */
  hidden: boolean
}

export interface StaffListTable {
  columns: StaffListTableColumn[]
  rows: { id: number; left: boolean; cells: string[] }[]
}

const compareText = (a: string, b: string) => a.localeCompare(b, 'de', { sensitivity: 'base', numeric: true })

function compareSort(a: string | number | null, b: string | number | null): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1
  if (typeof a === 'number' && typeof b === 'number') return a - b
  return compareText(String(a), String(b))
}

/**
 * The table of a list for one viewer, with the data of `today`: the members (staffListMembers), one column per column of
 * the list – a column of a category the viewer may not see (CATEGORY_PERMISSION) stays as a column with only HIDDEN_CELL,
 * so the viewer learns that it is there but nothing of its data. Sorted by Nachname and Vorname (the stored ones when the
 * viewer sees the personal data, else as split from the display name), or by the first column the viewer sees (empty
 * cells last), then by Nachname.
 */
export function staffListTable(sources: readonly StaffListSource[], definition: StaffListDefinition, can: Can, today: IsoDate): StaffListTable {
  const columns = definition.columns.filter(isStaffListColumnKey)
    .map(key => ({ key, label: columnDef(key).label, hidden: !mayViewColumn(key, can) }))
  const personal = can(CATEGORY_PERMISSION.personal)
  const nameKey = (source: StaffListSource) => {
    const split = splitName(source.name)
    return personal && source.lastName
      ? [source.lastName, source.firstName ?? '', source.name]
      : [split.lastName, split.firstName, source.name]
  }
  const byName = (a: StaffListSource, b: StaffListSource) => {
    const [left, right] = [nameKey(a), nameKey(b)]
    for (let index = 0; index < left.length; index++) {
      const order = compareText(left[index]!, right[index]!)
      if (order !== 0) return order
    }
    return a.id - b.id
  }
  const first = definition.sort === 'firstColumn' ? columns.find(entry => !entry.hidden) : undefined
  const members = [...staffListMembers(sources, definition, today)].sort((a, b) =>
    (first ? compareSort(cellOf(first.key, a).sort, cellOf(first.key, b).sort) : 0) || byName(a, b))
  return {
    columns,
    rows: members.map(source => ({
      id: source.id,
      left: hasLeft(source, today),
      cells: columns.map(entry => (entry.hidden ? HIDDEN_CELL : cellOf(entry.key, source).text)),
    })),
  }
}

/** The Excel file name of a list: „Liste-<name>-<date>.csv“ (characters other than letters, digits, - and _ as _). */
export function staffListFileName(name: string, today: IsoDate): string {
  return `Liste-${name.replace(/[^A-Za-z0-9äöüÄÖÜß_-]/g, '_')}-${today}.csv`
}

/**
 * The Excel file (semicolon CSV, UTF-8 with BOM, CRLF – like the cash book's „Excel-Datei“): the list's name, „Stand“ and
 * who downloaded it, an empty line, the header and the rows as the table shows them (hidden columns with HIDDEN_CELL).
 */
export function staffListCsv(input: { name: string; table: StaffListTable; today: IsoDate; by: string }): string {
  const lines: string[][] = [
    ['Liste', csvText(input.name)],
    ['Stand', germanDate(input.today)],
    ['Erstellt von', csvText(input.by)],
    [],
    input.table.columns.map(entry => entry.label),
    ...input.table.rows.map(row => row.cells.map(csvText)),
  ]
  return `${CSV_BOM}${lines.map(line => line.map(csvField).join(';')).join('\r\n')}\r\n`
}
