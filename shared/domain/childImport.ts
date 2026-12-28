import type { ChildGender } from './children'
import { addDays, isValidIsoDate } from './dates'
import type { IsoDate } from './types'

/**
 * „Kinder übernehmen“ (docs/BETRIEB.md, Kinder aus einer Excel-Liste übernehmen): Leitung and Träger create many
 * children at once from an Excel list (.xlsx) or a CSV file, one row per child, the first row the headings. The file is
 * read on the server into a table (server/services/childImport.ts, server/lib/xlsx.ts) and never stored; each column is
 * assigned to a field of the record („wird zu …“), the rows are checked (preview) and then created in one go.
 * This module holds what both sides need: the limits, the fields with their names and the headings they are suggested
 * for, and the reading of the values (dates, ja/nein, Mädchen/Junge).
 */

export const CHILD_IMPORT_LIMITS = {
  /** The uploaded file (the request may be a little larger: the multipart frame). */
  maxFileBytes: 5 * 1024 * 1024,
  /** Children (rows below the headings). */
  maxRows: 2000,
  /** Columns with a heading or a value. */
  maxColumns: 100,
  /** Characters of one cell. */
  maxCellChars: 2000,
  /** Characters of all cells together (the table is sent back with the preview and the import). */
  maxTotalChars: 3_000_000,
  /** The JSON body of the preview and of the import (checked by Content-Length before it is read). */
  maxBodyBytes: 12 * 1024 * 1024,
  /** Files inside an .xlsx (a ZIP archive), the unpacked size of each one read and of all read together. */
  maxZipEntries: 2000,
  maxEntryBytes: 20 * 1024 * 1024,
  maxUnpackedBytes: 60 * 1024 * 1024,
  /** Bezugspersonen per child. */
  maxContacts: 3,
  /** Headings kept of the last assignment of a facility. */
  maxRemembered: 300,
} as const

// ---- fields -------------------------------------------------------------------

export const CHILD_IMPORT_MASTER_FIELDS = [
  'firstName', 'lastName', 'fullName', 'birthDate', 'gender', 'address', 'street', 'zip', 'city', 'entryDate', 'group',
  'careType', 'note',
] as const
export const CHILD_IMPORT_CONTACT_PARTS = [
  'name', 'relation', 'phoneHome', 'phoneMobile', 'phoneWork', 'email', 'mayPickUp', 'isGuardian',
] as const
export const CHILD_IMPORT_HEALTH_FIELDS = [
  'allergies', 'pediatricianName', 'pediatricianPhone', 'measlesProof', 'measlesProofDate', 'medications',
] as const
export type ChildImportMasterField = typeof CHILD_IMPORT_MASTER_FIELDS[number]
export type ChildImportContactPart = typeof CHILD_IMPORT_CONTACT_PARTS[number]
export type ChildImportHealthField = typeof CHILD_IMPORT_HEALTH_FIELDS[number]

/**
 * A field a column can become: a master or health field, a part of Bezugsperson 1–3 (`contact2.phoneMobile`) or a
 * consent question of the facility (`consent:<id>`).
 */
export type ChildImportField = string

export const contactField = (slot: number, part: ChildImportContactPart): ChildImportField => `contact${slot}.${part}`
export const consentField = (questionId: number): ChildImportField => `consent:${questionId}`

const MASTER_LABELS: Record<ChildImportMasterField, string> = {
  firstName: 'Vorname',
  lastName: 'Nachname',
  fullName: 'Name (Vor- und Nachname in einer Spalte)',
  birthDate: 'Geburtsdatum',
  gender: 'Geschlecht (Mädchen / Junge)',
  address: 'Adresse (ganz in einer Spalte)',
  street: 'Straße und Hausnummer',
  zip: 'PLZ',
  city: 'Ort',
  entryDate: 'Eintritt (erster Tag in der Kita)',
  group: 'Gruppe',
  careType: 'Betreuungsform',
  note: 'Notiz',
}
const CONTACT_LABELS: Record<ChildImportContactPart, string> = {
  name: 'Name',
  relation: 'Beziehung (z. B. Mutter)',
  phoneHome: 'Telefon',
  phoneMobile: 'Handy',
  phoneWork: 'Telefon Arbeit',
  // The contact has no e-mail field: the address goes into its note.
  email: 'E-Mail (kommt in die Notiz)',
  mayPickUp: 'Abholberechtigt (ja/nein)',
  isGuardian: 'Sorgeberechtigt (ja/nein)',
}
const HEALTH_LABELS: Record<ChildImportHealthField, string> = {
  allergies: 'Allergien',
  pediatricianName: 'Kinderarzt (Name)',
  pediatricianPhone: 'Kinderarzt (Telefon)',
  measlesProof: 'Masernschutz nachgewiesen (ja/nein)',
  measlesProofDate: 'Masernschutz: Datum des Nachweises',
  medications: 'Medikamente',
}

/** A consent question of the facility as the import offers it (hidden questions are not offered). */
export interface ChildImportQuestion { id: number; text: string; short: string }

/** A field for the select „wird zu …“: its key, its name and the heading of its part of the list. */
export interface ChildImportFieldOption {
  key: ChildImportField
  label: string
  group: string
}

export const contactGroupLabel = (slot: number) => `Bezugsperson ${slot}`

/** Every field of the facility, in the order of the select. */
export function childImportFields(questions: readonly ChildImportQuestion[]): ChildImportFieldOption[] {
  const fields: ChildImportFieldOption[] = CHILD_IMPORT_MASTER_FIELDS.map(key => ({ key, label: MASTER_LABELS[key], group: 'Stammdaten' }))
  for (let slot = 1; slot <= CHILD_IMPORT_LIMITS.maxContacts; slot++) {
    for (const part of CHILD_IMPORT_CONTACT_PARTS) {
      fields.push({ key: contactField(slot, part), label: `${contactGroupLabel(slot)}: ${CONTACT_LABELS[part]}`, group: contactGroupLabel(slot) })
    }
  }
  for (const key of CHILD_IMPORT_HEALTH_FIELDS) fields.push({ key, label: HEALTH_LABELS[key], group: 'Gesundheit' })
  for (const question of questions) {
    fields.push({ key: consentField(question.id), label: `Einwilligung: ${questionName(question)}`, group: 'Einwilligungen' })
  }
  return fields
}

const questionName = (question: ChildImportQuestion) => question.short.trim() || question.text.trim()

/** The name of a field as the preview's messages use it („Bezugsperson 2: Handy“, „Einwilligung: Fotos“). */
export function childImportFieldLabel(field: ChildImportField, questions: readonly ChildImportQuestion[]): string {
  return childImportFields(questions).find(option => option.key === field)?.label ?? field
}

/** The field split into its kind: master, health, a contact's part or a consent question (null: no such field). */
export type ParsedImportField =
  | { kind: 'master'; key: ChildImportMasterField }
  | { kind: 'health'; key: ChildImportHealthField }
  | { kind: 'contact'; slot: number; part: ChildImportContactPart }
  | { kind: 'consent'; questionId: number }

export function parseImportField(field: string): ParsedImportField | null {
  if ((CHILD_IMPORT_MASTER_FIELDS as readonly string[]).includes(field)) return { kind: 'master', key: field as ChildImportMasterField }
  if ((CHILD_IMPORT_HEALTH_FIELDS as readonly string[]).includes(field)) return { kind: 'health', key: field as ChildImportHealthField }
  const contact = /^contact([1-9])\.([a-zA-Z]+)$/.exec(field)
  if (contact) {
    const slot = Number(contact[1])
    const part = contact[2] as ChildImportContactPart
    if (slot <= CHILD_IMPORT_LIMITS.maxContacts && CHILD_IMPORT_CONTACT_PARTS.includes(part)) return { kind: 'contact', slot, part }
    return null
  }
  const consent = /^consent:([1-9]\d{0,9})$/.exec(field)
  return consent ? { kind: 'consent', questionId: Number(consent[1]) } : null
}

// ---- suggestions --------------------------------------------------------------

/**
 * A heading as it is compared: lower case, umlauts as ae/oe/ue, ß as ss, everything but letters and digits removed –
 * „Geb.-Datum“, „geb datum“ and „GEBDATUM“ are the same.
 */
export function foldHeading(text: string): string {
  return text.toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .normalize('NFKD').replace(/[\u0300-\u036F]/g, '')
    .replace(/[^a-z0-9]/g, '')
}

const MASTER_SYNONYMS: Record<ChildImportMasterField, readonly string[]> = {
  firstName: ['vorname', 'vornamen', 'vornamekind', 'vornamedeskindes', 'kindvorname', 'rufname'],
  lastName: ['nachname', 'familienname', 'zuname', 'nachnamekind', 'nachnamedeskindes', 'kindnachname'],
  fullName: [
    'name', 'namekind', 'namedeskindes', 'kind', 'kindname', 'nameeskind', 'vornameundnachname', 'vorundnachname',
    'vornamenachname', 'nachnamevorname', 'nameundvorname', 'nachnameundvorname',
  ],
  birthDate: [
    'geburtsdatum', 'gebdatum', 'geburtstag', 'geboren', 'geborenam', 'geb', 'gebam', 'datumdergeburt', 'geburtsdatumkind',
    'birthday', 'dateofbirth',
  ],
  gender: ['geschlecht', 'mw', 'wm', 'mwd', 'jungemaedchen', 'maedchenjunge', 'junge', 'maedchen'],
  address: ['adresse', 'anschrift', 'wohnadresse', 'anschriftkind', 'adressekind', 'wohnanschrift'],
  street: ['strasse', 'str', 'strassehausnummer', 'strasseundhausnummer', 'strassenr', 'strassehausnr', 'strassenrhausnr'],
  zip: ['plz', 'postleitzahl'],
  city: ['ort', 'wohnort', 'stadt', 'gemeinde'],
  entryDate: [
    'eintritt', 'eintrittsdatum', 'aufnahme', 'aufnahmedatum', 'aufnahmeam', 'beginn', 'betreuungsbeginn', 'startdatum',
    'kitastart', 'vertragsbeginn', 'eintrittam',
  ],
  group: ['gruppe', 'gruppenname', 'kitagruppe', 'stammgruppe'],
  careType: ['betreuungsform', 'betreuungsart', 'betreuungszeit', 'betreuungsumfang', 'buchungszeit', 'betreuung', 'modul'],
  note: ['notiz', 'notizen', 'bemerkung', 'bemerkungen', 'anmerkung', 'anmerkungen', 'hinweis', 'hinweise', 'sonstiges'],
}

const HEALTH_SYNONYMS: Record<ChildImportHealthField, readonly string[]> = {
  allergies: ['allergien', 'allergie', 'unvertraeglichkeiten', 'allergienunvertraeglichkeiten', 'lebensmittelallergien'],
  pediatricianName: ['kinderarzt', 'kinderaerztin', 'arzt', 'aerztin', 'hausarzt', 'kinderarztname', 'namekinderarzt', 'kinderarztin'],
  pediatricianPhone: [
    'telkinderarzt', 'telefonkinderarzt', 'kinderarzttelefon', 'kinderarzttel', 'arzttelefon', 'telarzt', 'telefonarzt',
    'kinderarztnummer', 'telefonnummerkinderarzt',
  ],
  measlesProof: ['masern', 'masernschutz', 'masernimpfung', 'masernnachweis', 'masernschutznachweis', 'masernimpfungnachweis'],
  measlesProofDate: [
    'masernschutzdatum', 'masernnachweisdatum', 'datummasernschutz', 'datummasernnachweis', 'masernimpfungdatum',
    'datummasernimpfung', 'masernschutzvom', 'masernnachweisvom',
  ],
  medications: ['medikamente', 'medikament', 'medikation', 'dauermedikation', 'medikamentengabe'],
}

/** Words that name a Bezugsperson; Mutter and Vater are Bezugsperson 1 and 2, the others take their number. */
const PARENT_SLOTS: readonly [RegExp, number][] = [[/mutter|mama/, 1], [/vater|papa/, 2]]
const PERSON_WORDS = /bezugsperson|kontaktperson|kontakt|elternteil|erziehungsberechtigter?|sorgeberechtigter?|abholperson|ansprechpartner(in)?|notfallkontakt|person/

/** The Bezugsperson field a heading names („Tel. Mutter“, „Handy Vater“, „Bezugsperson 3 E-Mail“), or null. */
function contactSuggestion(heading: string): ChildImportField | null {
  let slot = 0
  let rest = heading
  for (const [word, number] of PARENT_SLOTS) {
    if (word.test(rest)) {
      slot = number
      rest = rest.replace(word, '')
      break
    }
  }
  if (slot === 0) {
    const person = PERSON_WORDS.exec(rest)
    const digit = /[1-9]/.exec(rest)
    if (!person || !digit || Number(digit[0]) > CHILD_IMPORT_LIMITS.maxContacts) return null
    slot = Number(digit[0])
    rest = rest.replace(person[0], '').replace(digit[0], '')
  }
  const part: ChildImportContactPart | null = /mail/.test(rest) ? 'email'
    : /handy|mobil/.test(rest) ? 'phoneMobile'
      : /(tel|fon|phone|nummer|nr)/.test(rest) && /arbeit|dienst|geschaeft|buero|beruf|firma/.test(rest) ? 'phoneWork'
        : /tel|fon|phone|nummer/.test(rest) ? 'phoneHome'
          : /abhol/.test(rest) ? 'mayPickUp'
            : /sorge|erziehungsber/.test(rest) ? 'isGuardian'
              : /beziehung|verhaeltnis|rolle|relation|verwandtschaft/.test(rest) ? 'relation'
                : rest === '' || /^(vor|nach|voll)?name(n)?$|^(vorundnach|vornameund|nachnameund)name$/.test(rest) ? 'name'
                  : null
  return part ? contactField(slot, part) : null
}

/** The consent question a heading names: its short name or its text, with or without „Einwilligung“ in front. */
function consentSuggestion(heading: string, questions: readonly ChildImportQuestion[]): ChildImportField | null {
  const bare = heading.replace(/^(einwilligung|einverstaendnis|erlaubnis|zustimmung)/, '')
  for (const question of questions) {
    const short = foldHeading(question.short)
    const text = foldHeading(question.text)
    if ((short && (bare === short || heading === short)) || (text && (bare === text || heading === text))) return consentField(question.id)
  }
  if (bare.length < 4) return null
  // A part of a short name („Sonnen“ for „Sonnenschutz“) only when it names exactly one question.
  const candidates = questions.filter((question) => {
    const short = foldHeading(question.short)
    return short.length >= 4 && (bare.includes(short) || short.includes(bare))
  })
  return candidates.length === 1 ? consentField(candidates[0]!.id) : null
}

/** The field a heading would become without a remembered assignment (null: none). */
function suggestionFor(heading: string, questions: readonly ChildImportQuestion[], hasFirstName: boolean): ChildImportField | null {
  if (heading === '') return null
  // „Name“ beside a „Vorname“ is the last name; alone it holds both.
  if (hasFirstName && ['name', 'namekind', 'namedeskindes', 'kindname'].includes(heading)) return 'lastName'
  for (const key of CHILD_IMPORT_MASTER_FIELDS) if (MASTER_SYNONYMS[key].includes(heading)) return key
  for (const key of CHILD_IMPORT_HEALTH_FIELDS) if (HEALTH_SYNONYMS[key].includes(heading)) return key
  return contactSuggestion(heading) ?? consentSuggestion(heading, questions)
}

/** The last assignment of a facility: folded heading → field ('' = „nicht übernehmen“ was chosen). */
export type RememberedMapping = Record<string, ChildImportField | ''>

/**
 * The field each column is suggested for: the facility's last assignment of the same heading first (if that field
 * still exists), then by the heading's words. No field is suggested twice (the first column keeps it). `remembered`
 * says whether a remembered assignment was used.
 */
export function suggestChildImportMapping(
  headings: readonly string[], questions: readonly ChildImportQuestion[], remembered: RememberedMapping = {},
): { mapping: (ChildImportField | null)[]; remembered: boolean } {
  const folded = headings.map(foldHeading)
  const valid = new Set(childImportFields(questions).map(option => option.key))
  const taken = new Set<ChildImportField>()
  const mapping: (ChildImportField | null)[] = folded.map(() => null)
  let used = false
  folded.forEach((heading, index) => {
    const field = Object.hasOwn(remembered, heading) ? remembered[heading] : undefined
    if (field && valid.has(field) && !taken.has(field)) {
      mapping[index] = field
      taken.add(field)
      used = true
    }
  })
  const hasFirstName = folded.some(heading => MASTER_SYNONYMS.firstName.includes(heading))
  folded.forEach((heading, index) => {
    // A column the facility chose not to take over last time stays so.
    if (mapping[index] !== null || (Object.hasOwn(remembered, heading) && remembered[heading] === '')) return
    const field = suggestionFor(heading, questions, hasFirstName)
    if (field && !taken.has(field)) {
      mapping[index] = field
      taken.add(field)
    }
  })
  return { mapping, remembered: used }
}

/**
 * What an assignment still lacks for a child to be created (texts for the page): a name (Vorname and Nachname, or the
 * one column with both) and the birth date.
 */
export function missingImportFields(mapping: readonly (ChildImportField | null)[]): string[] {
  const has = (field: ChildImportField) => mapping.includes(field)
  const missing: string[] = []
  if (!has('fullName') && !(has('firstName') && has('lastName'))) {
    missing.push(has('firstName') ? MASTER_LABELS.lastName : has('lastName') ? MASTER_LABELS.firstName : 'Vorname und Nachname (oder „Name“)')
  }
  if (!has('birthDate')) missing.push(MASTER_LABELS.birthDate)
  return missing
}

// ---- values -------------------------------------------------------------------

/** A value that could not be read (the reason is the caller's). */
export const INVALID = Symbol('invalid')

/** Excel's day 0 of its 1900 date system is 30 December 1899 (with the 29 February 1900 Lotus counted). */
export function excelSerialToIso(serial: number, date1904 = false): IsoDate | null {
  if (!Number.isFinite(serial) || serial < 1 || serial > 2_958_465) return null
  const day = Math.floor(serial)
  if (date1904) return addDays('1904-01-01', day)
  // Serials before the fictitious 29 February 1900 (60) count from 31 December 1899.
  return day < 60 ? addDays('1899-12-31', day) : addDays('1899-12-30', day)
}

/**
 * A date as lists write it: 03.05.2021, 3.5.21, 2021-05-03, 03/05/2021 (day first), with a time after it, or an Excel
 * day number (a date cell Excel did not mark as one). Null when empty; INVALID when it is no date. A two-digit year
 * is this century up to ten years ahead, the last century before that.
 */
export function parseImportDate(text: string, today: IsoDate): IsoDate | null | typeof INVALID {
  const value = text.trim()
  if (value === '') return null
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(value)
  if (iso) return checkedDate(Number(iso[1]), Number(iso[2]), Number(iso[3]))
  const german = /^(\d{1,2})\s*[./-]\s*(\d{1,2})\s*[./-]\s*(\d{2}|\d{4})(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?$/.exec(value)
  if (german) {
    let year = Number(german[3])
    if (german[3]!.length === 2) {
      const century = Number(today.slice(0, 2)) * 100
      // Up to ten years ahead (a planned entry): this century, else the last one.
      year = century + year > Number(today.slice(0, 4)) + 10 ? century - 100 + year : century + year
    }
    return checkedDate(year, Number(german[2]), Number(german[1]))
  }
  if (/^\d{3,6}(?:[.,]\d+)?$/.test(value)) {
    const serial = Number(value.replace(',', '.'))
    // Day numbers from 1910 to 2119: anything else is more likely a typo than a date.
    if (serial >= 3654 && serial <= 80_000) return excelSerialToIso(serial) ?? INVALID
  }
  return INVALID
}

function checkedDate(year: number, month: number, day: number): IsoDate | typeof INVALID {
  const iso = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  return year >= 1900 && isValidIsoDate(iso) ? iso : INVALID
}

const YES = new Set(['ja', 'j', 'yes', 'y', 'x', 'wahr', 'true', '1', 'vorhanden', 'liegtvor', 'ok', 'erteilt', 'nachgewiesen'])
const NO = new Set(['nein', 'n', 'no', 'falsch', 'false', '0', 'fehlt', 'keine', 'kein', 'nichterteilt', 'nicht'])

/** ja/nein (also x, 1/0, wahr/falsch, ✓/✗); null when empty or „-“; INVALID otherwise. */
export function parseYesNo(text: string): boolean | null | typeof INVALID {
  const value = text.trim()
  if (value === '' || value === '-' || value === '–') return null
  if (/^[✓✔☑]$/.test(value)) return true
  if (/^[✗✘☐]$/.test(value)) return false
  const folded = foldHeading(value)
  if (YES.has(folded)) return true
  if (NO.has(folded)) return false
  return INVALID
}

const GIRL = new Set(['w', 'weiblich', 'maedchen', 'madchen', 'f', 'female', 'girl', 'tochter'])
const BOY = new Set(['m', 'maennlich', 'mannlich', 'junge', 'j', 'male', 'boy', 'sohn', 'bub'])

/** Mädchen/Junge as lists write it (w/m, weiblich/männlich …); null when empty, INVALID otherwise. */
export function parseImportGender(text: string): ChildGender | null | typeof INVALID {
  const folded = foldHeading(text)
  if (folded === '') return null
  if (GIRL.has(folded)) return 'girl'
  if (BOY.has(folded)) return 'boy'
  return INVALID
}

/** „Meier, Anna“ → Anna Meier; „Anna Lena Meier“ → Anna Lena / Meier (the last word is the last name). */
export function splitFullName(text: string): { firstName: string; lastName: string } {
  const value = text.replace(/\s+/g, ' ').trim()
  const comma = value.indexOf(',')
  if (comma >= 0) return { lastName: value.slice(0, comma).trim(), firstName: value.slice(comma + 1).trim() }
  const space = value.lastIndexOf(' ')
  if (space < 0) return { firstName: '', lastName: value }
  return { firstName: value.slice(0, space), lastName: value.slice(space + 1) }
}

/** The relation a Bezugsperson column's heading implies („Mutter“, „Tel. Vater“), '' for none. */
export function relationOfHeading(heading: string): string {
  const folded = foldHeading(heading)
  if (/mutter|mama/.test(folded)) return 'Mutter'
  if (/vater|papa/.test(folded)) return 'Vater'
  return ''
}

/**
 * A name as compared for groups, care types and duplicates: Unicode NFC (an „ü“ written as „u“ plus two dots, as Macs
 * and some web tools export it, is the same „ü“), trimmed, spaces collapsed, case ignored, ß as ss.
 */
export function foldName(text: string): string {
  return text.normalize('NFC').replace(/\s+/g, ' ').trim().toLocaleLowerCase('de').replace(/ß/g, 'ss')
}

/**
 * Whether a heading looks like a value of a child rather than a heading: a date, an e-mail address, or a number or phone
 * number (four digits and more). Such a first row means the file has no headings: the page says so, and the assignment
 * is not remembered (it would keep the child's data).
 */
export function headingLooksLikeValue(heading: string, today: IsoDate): boolean {
  const value = heading.trim()
  if (value === '') return false
  if (value.includes('@')) return true
  const date = parseImportDate(value, today)
  if (date !== null && date !== INVALID) return true
  return /^\+?[\d\s/().-]+$/.test(value) && (value.match(/\d/g)?.length ?? 0) >= 4
}

/** Column letters as Excel shows them (0 → A, 26 → AA). */
export function columnName(index: number): string {
  let name = ''
  for (let rest = index + 1; rest > 0; rest = Math.floor((rest - 1) / 26)) name = String.fromCharCode(65 + ((rest - 1) % 26)) + name
  return name
}

/**
 * „Die erste Zeile ist schon ein Kind“: the table of a file without headings – the row read as headings becomes the
 * first child (with its row number), the columns are named by their letters („Spalte A“). The assignment stays.
 */
export function withFirstRowAsChild(file: Pick<ChildImportFileDto, 'headings' | 'rows' | 'lines' | 'headingLine'>): Pick<ChildImportFileDto, 'headings' | 'rows' | 'lines'> {
  return {
    headings: file.headings.map((_, index) => `Spalte ${columnName(index)}`),
    rows: [file.headings.map(heading => (/^Spalte [A-Z]+$/.test(heading) ? '' : heading)), ...file.rows],
    lines: [file.headingLine, ...file.lines],
  }
}

// ---- results --------------------------------------------------------------------

/** The file read into a table, with the fields to choose and the suggested assignment. */
export interface ChildImportFileDto {
  fileName: string
  headings: string[]
  /** The rows below the headings, each as long as `headings`. */
  rows: string[][]
  /** The row of each in the file (for the messages; Excel's row numbers). */
  lines: number[]
  fields: ChildImportFieldOption[]
  mapping: (ChildImportField | null)[]
  /** The suggestion took (some of) the facility's last assignment. */
  remembered: boolean
  /** The row of the headings in the file. */
  headingLine: number
  /** Some heading looks like a child's value (headingLooksLikeValue): the file may have no headings. */
  headingsLookLikeData: boolean
}

export type ChildImportRowStatus = 'ok' | 'error' | 'duplicate'

/** One child of the preview. */
export interface ChildImportRowDto {
  /** The index into the sent rows. */
  index: number
  line: number
  name: string
  birthDate: IsoDate | null
  group: string
  contacts: number
  status: ChildImportRowStatus
  /** Why it is not created (error, duplicate); empty when it is. */
  problems: string[]
  /** What to know about a child that is created (e.g. without an entry date it is under „Planung“). */
  notes: string[]
}

export interface ChildImportPreviewDto {
  rows: ChildImportRowDto[]
}

export interface ChildImportResultDto {
  created: number
  /** Of them without an entry date: they are under „Planung“, not yet in the list. */
  planned: number
}

/** The table and the assignment as the page sends them for the preview and the import. */
export interface ChildImportInput {
  headings: string[]
  rows: string[][]
  lines?: number[]
  mapping: (ChildImportField | null)[]
}
