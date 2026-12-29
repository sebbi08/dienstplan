import { PARENTS_STATUSES, type ChildGender, type ParentsStatus } from './children'
import { addDays, isValidIsoDate } from './dates'
import type { IsoDate } from './types'

/**
 * „Kinder übernehmen“ (docs/BETRIEB.md, Kinder aus einer Excel-Liste übernehmen): Leitung and Träger create many
 * children at once from an Excel list (.xlsx) or a CSV file, the first row of a sheet the headings. The file is read on
 * the server into one table per sheet (server/services/childImport.ts, server/lib/xlsx.ts) and never stored; the user
 * ticks the sheets to take, each column is assigned to a field of the record („wird zu …“). One sheet is the
 * **Hauptblatt**: each of its rows is a child. The rows of the other sheets (e.g. „Eltern“, „Gesundheit“) are matched to
 * their child by a Kind-Nummer or by name (and birth date) and merged into it; the children are checked (preview) and
 * then created in one go.
 * This module holds what both sides need: the limits, the fields with their names and the headings they are suggested
 * for, what each sheet's assignment needs, and the reading of the values (dates, ja/nein, Mädchen/Junge,
 * one or two Staatsangehörigkeiten, „Eltern sind“). The headings of another programme's export – „KNachname“ for the
 * child, „1EP Nachname“ for the first Erziehungsperson, the family and the bank – are known as well.
 */

export const CHILD_IMPORT_LIMITS = {
  /** The uploaded file (the request may be a little larger: the multipart frame). */
  maxFileBytes: 5 * 1024 * 1024,
  /** Rows below the headings of one sheet (the Hauptblatt: children). */
  maxRows: 2000,
  /** Sheets of a workbook (all listed in the workbook, also hidden and empty ones). */
  maxSheets: 20,
  /** Rows below the headings of all sheets together. */
  maxTotalRows: 10_000,
  /** Cells (rows × columns) of all sheets together. */
  maxTotalCells: 400_000,
  /** Columns with a heading or a value. */
  maxColumns: 100,
  /** Characters of one cell. */
  maxCellChars: 2000,
  /** Characters of all cells of all sheets together (the tables are sent back with the preview and the import). */
  maxTotalChars: 3_000_000,
  /** The JSON body of the preview and of the import (checked by Content-Length before it is read). */
  maxBodyBytes: 12 * 1024 * 1024,
  /** Files inside an .xlsx (a ZIP archive), the unpacked size of each one read and of all read together. */
  maxZipEntries: 2000,
  maxEntryBytes: 20 * 1024 * 1024,
  maxUnpackedBytes: 60 * 1024 * 1024,
  /** Bezugspersonen per row (the fields Bezugsperson 1–3). */
  maxContacts: 3,
  /** Bezugspersonen per child, from all its rows together (one more and the child is red). */
  maxContactsPerChild: 10,
  /** Rows of the other sheets per child (one more and the child is red; keeps the merging of one child small). */
  maxRowsPerChild: 50,
  /** Skipped rows of the other sheets listed in the preview (all are counted). */
  maxSkippedListed: 200,
  /** Headings kept of the last assignment of a facility. */
  maxRemembered: 300,
} as const

// ---- fields -------------------------------------------------------------------

export const CHILD_IMPORT_MASTER_FIELDS = [
  'firstName', 'lastName', 'fullName', 'birthDate', 'childNumber', 'birthPlace', 'gender', 'nationality', 'secondNationality', 'originCountry',
  'denomination', 'familyLanguage', 'secondFamilyLanguage', 'address', 'street', 'streetName', 'houseNumber', 'zip', 'city', 'cityDistrict',
  'livesWith', 'registeredOn', 'entryDate', 'leftOn', 'group', 'careType', 'careTime', 'careRequest', 'note',
] as const
/** The section „Familie“; `singleParent` is a yes/no column that fills „Eltern sind“ when nothing else does. */
export const CHILD_IMPORT_FAMILY_FIELDS = ['parentsStatus', 'singleParent', 'siblingsTotal', 'siblingsHere', 'parentFromAbroad', 'familyNote'] as const
/** The Bankdaten (children.bank only). */
export const CHILD_IMPORT_BANK_FIELDS = [
  'paymentMethod', 'accountHolder', 'iban', 'bic', 'bankName', 'debtorNumber', 'mandateReference', 'mandateValidFrom',
] as const
/**
 * The fields that say which child a row is – on the Hauptblatt the child's name and birth date (stored), on the other
 * sheets only to find the child (never merged into it). The Kind-Nummer is never stored.
 */
export const CHILD_IMPORT_KEY_FIELDS: readonly string[] = ['firstName', 'lastName', 'fullName', 'birthDate', 'childNumber']
export const CHILD_IMPORT_CONTACT_PARTS = [
  'name', 'firstName', 'lastName', 'relation', 'salutation', 'title', 'phoneHome', 'phoneMobile', 'phoneWork', 'email', 'mayPickUp', 'isGuardian',
  'address', 'street', 'streetName', 'houseNumber', 'zip', 'city', 'birthDate', 'denomination', 'nationality', 'occupation',
] as const
export const CHILD_IMPORT_HEALTH_FIELDS = [
  'allergies', 'healthNotes', 'pediatricianName', 'pediatricianPhone', 'healthInsurance', 'measlesProof', 'measlesProofDate', 'medications',
] as const
export type ChildImportMasterField = typeof CHILD_IMPORT_MASTER_FIELDS[number]
export type ChildImportFamilyField = typeof CHILD_IMPORT_FAMILY_FIELDS[number]
export type ChildImportBankField = typeof CHILD_IMPORT_BANK_FIELDS[number]
export type ChildImportContactPart = typeof CHILD_IMPORT_CONTACT_PARTS[number]
export type ChildImportHealthField = typeof CHILD_IMPORT_HEALTH_FIELDS[number]

/**
 * A field a column can become: a master, family, bank or health field, a part of Bezugsperson 1–3 (`contact2.phoneMobile`), a
 * consent question of the facility (`consent:<id>`) or, for a question with „Mama / Papa auswählen“, its tick for one
 * of the parents (`consent:<id>:mother`, `consent:<id>:father`).
 */
export type ChildImportField = string

export const contactField = (slot: number, part: ChildImportContactPart): ChildImportField => `contact${slot}.${part}`
export const consentField = (questionId: number): ChildImportField => `consent:${questionId}`
/** The tick „Mama“ or „Papa“ behind a ja of a question with parentsChoice. */
export type ConsentParent = 'mother' | 'father'
export const consentParentField = (questionId: number, parent: ConsentParent): ChildImportField => `consent:${questionId}:${parent}`
const PARENT_WORDS: Record<ConsentParent, string> = { mother: 'Mama', father: 'Papa' }

const MASTER_LABELS: Record<ChildImportMasterField, string> = {
  firstName: 'Vorname',
  lastName: 'Nachname',
  fullName: 'Name (Vor- und Nachname in einer Spalte)',
  birthDate: 'Geburtsdatum',
  childNumber: 'Kind-Nummer (nur zum Zuordnen)',
  birthPlace: 'Geburtsort',
  gender: 'Geschlecht (Mädchen / Junge)',
  nationality: 'Staatsangehörigkeit (auch zwei in einer Spalte)',
  secondNationality: 'Zweite Staatsangehörigkeit',
  originCountry: 'Herkunftsland',
  denomination: 'Konfession',
  familyLanguage: 'Familiensprache',
  secondFamilyLanguage: 'Zweite Familiensprache',
  address: 'Adresse (ganz in einer Spalte)',
  street: 'Straße und Hausnummer (in einer Spalte)',
  streetName: 'Straße (ohne Hausnummer)',
  houseNumber: 'Hausnummer',
  zip: 'PLZ',
  city: 'Ort',
  cityDistrict: 'Stadtteil',
  livesWith: 'Wohnhaft',
  registeredOn: 'Angemeldet am',
  entryDate: 'Eintritt (erster Tag in der Kita)',
  leftOn: 'Entlassdatum / Austritt',
  group: 'Gruppe',
  careType: 'Betreuungsform',
  careTime: 'Betreuungszeit (Betreuungsform oder Text)',
  careRequest: 'Kommentar zum Betreuungswunsch',
  note: 'Notiz',
}
const FAMILY_LABELS: Record<ChildImportFamilyField, string> = {
  parentsStatus: 'Eltern sind (verheiratet, getrennt lebend …)',
  singleParent: 'Alleinerziehend (ja/nein)',
  siblingsTotal: 'Anzahl Geschwister',
  siblingsHere: 'Geschwister in der Kita (Anzahl)',
  parentFromAbroad: 'Ein Elternteil mit ausländischem Herkunftsland (ja/nein)',
  familyNote: 'Kommentar zur Familie',
}
const BANK_LABELS: Record<ChildImportBankField, string> = {
  paymentMethod: 'Zahlweg',
  accountHolder: 'Kontoinhaber',
  iban: 'IBAN',
  bic: 'BIC',
  bankName: 'Name der Bank',
  debtorNumber: 'Debitorennummer',
  mandateReference: 'Mandatsreferenz',
  mandateValidFrom: 'Mandat gültig ab',
}
const CONTACT_LABELS: Record<ChildImportContactPart, string> = {
  name: 'Name (ganz in einer Spalte)',
  firstName: 'Vorname',
  lastName: 'Nachname',
  relation: 'Beziehung (z. B. Mutter)',
  salutation: 'Anrede',
  title: 'Titel',
  phoneHome: 'Telefon',
  phoneMobile: 'Handy',
  phoneWork: 'Telefon Arbeit',
  email: 'E-Mail',
  mayPickUp: 'Abholberechtigt (ja/nein)',
  isGuardian: 'Sorgeberechtigt (ja/nein)',
  address: 'Anschrift (ganz in einer Spalte)',
  street: 'Straße und Hausnummer (in einer Spalte)',
  streetName: 'Straße (ohne Hausnummer)',
  houseNumber: 'Hausnummer',
  zip: 'PLZ',
  city: 'Ort',
  birthDate: 'Geburtsdatum',
  denomination: 'Konfession',
  nationality: 'Staatsangehörigkeit',
  occupation: 'Beruf',
}
const HEALTH_LABELS: Record<ChildImportHealthField, string> = {
  allergies: 'Allergien',
  healthNotes: 'Gesundheitshinweise',
  pediatricianName: 'Kinderarzt (Name)',
  pediatricianPhone: 'Kinderarzt (Telefon)',
  healthInsurance: 'Krankenkasse',
  measlesProof: 'Masernschutz nachgewiesen (ja/nein)',
  measlesProofDate: 'Masernschutz: Datum des Nachweises',
  medications: 'Medikamente',
}

/**
 * A consent question of the facility as the import offers it (hidden questions are not offered); `parentsChoice`: a
 * ja may say for whom of the parents it is given („Mama / Papa auswählen“).
 */
export interface ChildImportQuestion { id: number; text: string; short: string; parentsChoice?: boolean }

/** A field for the select „wird zu …“: its key, its name and the heading of its part of the list. */
export interface ChildImportFieldOption {
  key: ChildImportField
  label: string
  group: string
}

export const contactGroupLabel = (slot: number) => `Bezugsperson ${slot}`

/** Which protected fields somebody may take over: those only Leitung and Träger see in the record, and the Bankdaten. */
export interface ChildImportAccess { restricted: boolean; bank: boolean }
export const FULL_IMPORT_ACCESS: ChildImportAccess = { restricted: true, bank: true }

const RESTRICTED_FIELDS = new Set<string>([
  'birthPlace', 'nationality', 'secondNationality', 'originCountry', 'denomination', 'livesWith', 'registeredOn', 'careTime', 'careRequest',
  ...CHILD_IMPORT_FAMILY_FIELDS,
])
const RESTRICTED_PARTS = new Set<ChildImportContactPart>([
  'salutation', 'title', 'address', 'street', 'streetName', 'houseNumber', 'zip', 'city', 'birthDate', 'denomination', 'nationality', 'occupation',
])
const BANK_FIELDS = new Set<string>(CHILD_IMPORT_BANK_FIELDS)

/** Whether somebody with this access may take a field over (the server refuses the others, 403). */
export function mayImportField(field: ChildImportField, access: ChildImportAccess): boolean {
  if (BANK_FIELDS.has(field)) return access.bank
  if (access.restricted) return true
  const parsed = parseImportField(field)
  return !(parsed?.kind === 'contact' ? RESTRICTED_PARTS.has(parsed.part) : RESTRICTED_FIELDS.has(field))
}

/** Every field of the facility the access allows, in the order of the select. */
export function childImportFields(questions: readonly ChildImportQuestion[], access: ChildImportAccess = FULL_IMPORT_ACCESS): ChildImportFieldOption[] {
  const fields: ChildImportFieldOption[] = CHILD_IMPORT_MASTER_FIELDS.map(key => ({ key, label: MASTER_LABELS[key], group: 'Stammdaten' }))
  for (const key of CHILD_IMPORT_FAMILY_FIELDS) fields.push({ key, label: FAMILY_LABELS[key], group: 'Familie' })
  for (let slot = 1; slot <= CHILD_IMPORT_LIMITS.maxContacts; slot++) {
    for (const part of CHILD_IMPORT_CONTACT_PARTS) {
      fields.push({ key: contactField(slot, part), label: `${contactGroupLabel(slot)}: ${CONTACT_LABELS[part]}`, group: contactGroupLabel(slot) })
    }
  }
  for (const key of CHILD_IMPORT_HEALTH_FIELDS) fields.push({ key, label: HEALTH_LABELS[key], group: 'Gesundheit' })
  for (const key of CHILD_IMPORT_BANK_FIELDS) fields.push({ key, label: BANK_LABELS[key], group: 'Bankdaten' })
  for (const question of questions) {
    fields.push({ key: consentField(question.id), label: `Einwilligung: ${questionName(question)}`, group: 'Einwilligungen' })
    if (!question.parentsChoice) continue
    for (const parent of ['mother', 'father'] as const) {
      fields.push({
        key: consentParentField(question.id, parent), label: `Einwilligung: ${questionName(question)}: ${PARENT_WORDS[parent]}`, group: 'Einwilligungen',
      })
    }
  }
  return fields.filter(field => mayImportField(field.key, access))
}

const questionName = (question: ChildImportQuestion) => question.short.trim() || question.text.trim()

/** The name of a field as the preview's messages use it („Bezugsperson 2: Handy“, „Einwilligung: Fotos“). */
export function childImportFieldLabel(field: ChildImportField, questions: readonly ChildImportQuestion[]): string {
  return childImportFields(questions).find(option => option.key === field)?.label ?? field
}

/** The field split into its kind: master, family, bank, health, a contact's part or a consent question (null: no such field). */
export type ParsedImportField =
  | { kind: 'master'; key: ChildImportMasterField }
  | { kind: 'family'; key: ChildImportFamilyField }
  | { kind: 'bank'; key: ChildImportBankField }
  | { kind: 'health'; key: ChildImportHealthField }
  | { kind: 'contact'; slot: number; part: ChildImportContactPart }
  | { kind: 'consent'; questionId: number }
  | { kind: 'consentParent'; questionId: number; parent: ConsentParent }

export function parseImportField(field: string): ParsedImportField | null {
  if ((CHILD_IMPORT_MASTER_FIELDS as readonly string[]).includes(field)) return { kind: 'master', key: field as ChildImportMasterField }
  if ((CHILD_IMPORT_FAMILY_FIELDS as readonly string[]).includes(field)) return { kind: 'family', key: field as ChildImportFamilyField }
  if ((CHILD_IMPORT_BANK_FIELDS as readonly string[]).includes(field)) return { kind: 'bank', key: field as ChildImportBankField }
  if ((CHILD_IMPORT_HEALTH_FIELDS as readonly string[]).includes(field)) return { kind: 'health', key: field as ChildImportHealthField }
  const contact = /^contact([1-9])\.([a-zA-Z]+)$/.exec(field)
  if (contact) {
    const slot = Number(contact[1])
    const part = contact[2] as ChildImportContactPart
    if (slot <= CHILD_IMPORT_LIMITS.maxContacts && CHILD_IMPORT_CONTACT_PARTS.includes(part)) return { kind: 'contact', slot, part }
    return null
  }
  const consent = /^consent:([1-9]\d{0,9})(?::(mother|father))?$/.exec(field)
  if (!consent) return null
  return consent[2]
    ? { kind: 'consentParent', questionId: Number(consent[1]), parent: consent[2] as ConsentParent }
    : { kind: 'consent', questionId: Number(consent[1]) }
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

/** One column with street and house number („Straße/Hnr.“). */
const COMBINED_STREET = [
  'strassehausnummer', 'strasseundhausnummer', 'strassenr', 'strassehausnr', 'strasseundhausnr', 'strassenrhausnr', 'strassehnr', 'strassenundhausnummer',
]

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
  childNumber: [
    'kindnummer', 'kindnr', 'kindernummer', 'kindernr', 'nummerkind', 'nrkind', 'kindid', 'idkind', 'kinderid', 'nummerdeskindes',
  ],
  birthPlace: ['geburtsort', 'geburtsortkind', 'geburtsortdeskindes', 'gebort', 'ortdergeburt'],
  // „Herkunftsland“ is none of these: it says where somebody comes from, not the nationality (its own field).
  nationality: [
    'nationalitaet', 'nationalitaeten', 'staatsangehoerigkeit', 'staatsangehoerigkeiten', 'staatsbuergerschaft', 'staatsbuergerschaften',
    'nationalitaetkind', 'nationalitaetdeskindes', 'staatsangehoerigkeitkind', 'staatsangehoerigkeitdeskindes', 'staatsbuergerschaftkind',
    'nationalitaetggf2staatsangehoerigkeit', 'staatsangehoerigkeitggf2staatsangehoerigkeit', 'nationalitaet2staatsangehoerigkeit',
    '1staatsangehoerigkeit', '1nationalitaet', '1staatsbuergerschaft', 'erstestaatsangehoerigkeit',
    'staatsangeh', 'nationalitaet1', 'staatsangehoerigkeit1', 'nationalitaetstaatsangehoerigkeit', 'staatsangehoerigkeitnationalitaet',
  ],
  secondNationality: [
    '2staatsangehoerigkeit', '2nationalitaet', '2staatsbuergerschaft', 'ggf2staatsangehoerigkeit', 'zweitestaatsangehoerigkeit',
    'zweitenationalitaet', 'zweitestaatsbuergerschaft', 'weiterestaatsangehoerigkeit', 'staatsangehoerigkeit2', 'nationalitaet2',
  ],
  familyLanguage: [
    'familiensprache', 'vorrangigefamiliensprache', 'muttersprache', 'muttersprachekind', 'muttersprachedeskindes', 'sprache', 'sprachekind',
    'erstsprache', 'familiensprache1', '1familiensprache',
  ],
  secondFamilyLanguage: [
    'familiensprache2', '2familiensprache', 'zweitefamiliensprache', 'weiterefamiliensprache', 'muttersprache2', '2muttersprache',
    'zweitemuttersprache', 'zweitsprache', 'sprache2', '2sprache',
  ],
  originCountry: ['herkunftsland', 'herkunftslandkind', 'herkunftslanddeskindes'],
  denomination: ['konfession', 'religion', 'religionszugehoerigkeit', 'konfessionkind', 'religionkind'],
  gender: ['geschlecht', 'mw', 'wm', 'mwd', 'jungemaedchen', 'maedchenjunge', 'junge', 'maedchen'],
  address: ['adresse', 'anschrift', 'wohnadresse', 'anschriftkind', 'adressekind', 'wohnanschrift'],
  // A bare „Straße“ becomes streetName beside a „Hausnr.“ or a „Straße/Hnr.“ (see suggestChildImportMapping).
  street: ['strasse', 'str', ...COMBINED_STREET],
  streetName: ['strasseohnehausnummer', 'strassenname'],
  houseNumber: ['hausnr', 'hausnummer', 'hnr'],
  zip: ['plz', 'postleitzahl'],
  city: ['ort', 'wohnort', 'stadt', 'gemeinde'],
  cityDistrict: ['stadtteil', 'ortsteil', 'stadtteilkind'],
  livesWith: ['wohnhaft', 'wohnhaftbei', 'lebtbei', 'wohntbei', 'kindlebtbei', 'kindwohntbei'],
  registeredOn: ['anmeldung', 'anmeldedatum', 'angemeldetam', 'anmeldungam', 'datumderanmeldung', 'anmeldungvom'],
  entryDate: [
    'eintritt', 'eintrittsdatum', 'aufnahme', 'aufnahmedatum', 'aufnahmeam', 'beginn', 'betreuungsbeginn', 'startdatum',
    'kitastart', 'vertragsbeginn', 'eintrittam',
  ],
  leftOn: ['entlassdatum', 'entlassung', 'entlassungsdatum', 'entlassenam', 'austritt', 'austrittsdatum', 'abmeldedatum', 'abgemeldetam', 'abgemeldetzum'],
  group: ['gruppe', 'gruppenname', 'kitagruppe', 'stammgruppe'],
  careType: ['betreuungsform', 'betreuungsart', 'betreuung', 'modul'],
  careTime: ['betreuungszeit', 'betreuungszeiten', 'betreuungsumfang', 'buchungszeit'],
  careRequest: ['kommentarzumbetreuungswunsch', 'kommentarbetreuungswunsch', 'betreuungswunsch', 'gewuenschtebetreuungszeit'],
  note: ['notiz', 'notizen', 'bemerkung', 'bemerkungen', 'anmerkung', 'anmerkungen', 'hinweis', 'hinweise', 'sonstiges'],
}

const FAMILY_SYNONYMS: Record<ChildImportFamilyField, readonly string[]> = {
  // Only the parents' together: „Familienstand Mutter“ is one parent's.
  parentsStatus: ['familienstand', 'familienstanddereltern', 'familienstandeltern', 'elternfamilienstand', 'famfamilienstand'],
  singleParent: ['alleinerziehend', 'famalleinerziehend', 'alleinerziehende', 'alleinerziehendjanein'],
  // „Geschwister“ alone is none: such a column often holds names.
  siblingsTotal: ['geschwisteranzahl', 'anzahlgeschwister', 'anzahldergeschwister', 'geschwisterzahl'],
  siblingsHere: ['geschwisterkita', 'geschwisterinderkita', 'geschwisterinkita', 'anzahlgeschwisterinderkita', 'anzahlgeschwisterkita', 'geschwisteranzahlkita'],
  parentFromAbroad: ['famherkunftslandausland', 'herkunftslandausland', 'herkunftslanderelternausland', 'elternherkunftslandausland'],
  familyNote: ['famkommentar', 'kommentarfamilie', 'familiekommentar', 'familienkommentar', 'kommentarzurfamilie'],
}

const BANK_SYNONYMS: Record<ChildImportBankField, readonly string[]> = {
  paymentMethod: ['zahlweg', 'zahlungsweg', 'zahlungsart', 'zahlungsweise', 'zahlart'],
  accountHolder: ['kontoinhaber', 'bankkontoinhaber', 'kontoinhaberin', 'namekontoinhaber'],
  iban: ['iban', 'bankiban', 'ibannummer', 'ibannr'],
  bic: ['bic', 'bankbic', 'bicswift', 'swift', 'swiftbic'],
  bankName: ['namebank', 'namederbank', 'bankname', 'bank', 'kreditinstitut', 'geldinstitut'],
  debtorNumber: ['debitorennummer', 'debitorennr', 'debitornummer', 'debitornr'],
  mandateReference: ['mandatsreferenznummer', 'mandatsreferenznr', 'mandatsreferenz', 'mandatsnummer', 'sepamandatsreferenz', 'mandatsref'],
  mandateValidFrom: ['mandatgueltigab', 'sepamandatgueltigab', 'mandatvom', 'mandatsdatum', 'mandatdatum'],
}

const HEALTH_SYNONYMS: Record<ChildImportHealthField, readonly string[]> = {
  healthNotes: ['gesundheit', 'gesundheitshinweis', 'gesundheitshinweise', 'gesundheitlichehinweise', 'gesundheitlichebesonderheiten', 'vorerkrankungen'],
  allergies: ['allergien', 'allergie', 'unvertraeglichkeiten', 'allergienunvertraeglichkeiten', 'lebensmittelallergien'],
  pediatricianName: ['kinderarzt', 'kinderaerztin', 'arzt', 'aerztin', 'hausarzt', 'kinderarztname', 'namekinderarzt', 'kinderarztin'],
  pediatricianPhone: [
    'telkinderarzt', 'telefonkinderarzt', 'kinderarzttelefon', 'kinderarzttel', 'arzttelefon', 'telarzt', 'telefonarzt',
    'kinderarztnummer', 'telefonnummerkinderarzt',
  ],
  healthInsurance: ['krankenkasse', 'krankenversicherung', 'kk', 'krankenkassekind', 'krankenkassedeskindes', 'krankenversicherungkind'],
  measlesProof: ['masern', 'masernschutz', 'masernimpfung', 'masernnachweis', 'masernschutznachweis', 'masernimpfungnachweis'],
  measlesProofDate: [
    'masernschutzdatum', 'masernnachweisdatum', 'datummasernschutz', 'datummasernnachweis', 'masernimpfungdatum',
    'datummasernimpfung', 'masernschutzvom', 'masernnachweisvom',
  ],
  medications: ['medikamente', 'medikament', 'medikation', 'dauermedikation', 'medikamentengabe'],
}

/** Words that name a Bezugsperson; Mutter and Vater are Bezugsperson 1 and 2, the others take their number. */
const PARENT_SLOTS: readonly [RegExp, number][] = [[/mutter|mama/, 1], [/vater|papa/, 2]]
const PERSON_WORDS = /bezugsperson|erziehungsperson|kontaktperson|kontakt|elternteil|erziehungsberechtigter?|sorgeberechtigter?|abholperson|ansprechpartner(in)?|notfallkontakt|person/

/**
 * „1EP Nachname“, „EP1 Nachname“, „1. EP Nachname“: the Erziehungsperson of another programme's export – its number and
 * the rest of the heading.
 */
const EP_HEADING = /^(?:([1-9])ep|ep([1-9]))(.*)$/

/** What the rest of a heading names once the person is known, word for word (before the looser patterns). */
const CONTACT_PART_SYNONYMS: Partial<Record<ChildImportContactPart, readonly string[]>> = {
  firstName: ['vorname', 'vornamen'],
  lastName: ['nachname', 'familienname', 'zuname'],
  salutation: ['anrede'],
  title: ['titel', 'akademischertitel'],
  address: ['adresse', 'anschrift', 'wohnadresse', 'wohnanschrift'],
  street: ['strasse', 'str', ...COMBINED_STREET],
  streetName: ['strasseohnehausnummer', 'strassenname'],
  houseNumber: ['hausnr', 'hausnummer', 'hnr'],
  zip: ['plz', 'postleitzahl'],
  city: ['ort', 'wohnort', 'stadt', 'gemeinde'],
  birthDate: ['geburtsdatum', 'gebdatum', 'geburtstag', 'geborenam'],
  denomination: ['konfession', 'religion'],
  nationality: ['nationalitaet', 'staatsangehoerigkeit', 'staatsbuergerschaft'],
  occupation: ['beruf', 'taetigkeit'],
}

/**
 * The Bezugsperson field a heading names („Tel. Mutter“, „Handy Vater“, „Bezugsperson 3 E-Mail“), or null. With
 * `defaultSlot` (a sheet of Bezugspersonen) a heading without a person's word is that slot's („Telefon“, „Name“).
 */
function contactSuggestion(heading: string, defaultSlot = 0): ChildImportField | null {
  let slot = 0
  let rest = heading
  const ep = EP_HEADING.exec(heading)
  if (ep) {
    slot = Number(ep[1] ?? ep[2])
    if (slot > CHILD_IMPORT_LIMITS.maxContacts) return null
    rest = ep[3]!
    // The export's „Status“ of a person is Mutter, Vater …
    if (rest === 'status') return contactField(slot, 'relation')
  }
  else for (const [word, number] of PARENT_SLOTS) {
    if (word.test(rest)) {
      slot = number
      rest = rest.replace(word, '')
      break
    }
  }
  if (slot === 0) {
    const person = PERSON_WORDS.exec(rest)
    const digit = /[1-9]/.exec(rest)
    if (person && digit && Number(digit[0]) <= CHILD_IMPORT_LIMITS.maxContacts) {
      slot = Number(digit[0])
      rest = rest.replace(person[0], '').replace(digit[0], '')
    }
    else if (defaultSlot > 0 && !digit) {
      slot = defaultSlot
      // „Sorgeberechtigt“ names the person and what it is: it stays the field.
      if (person && !/sorge|erziehungsber/.test(person[0])) rest = rest.replace(person[0], '')
    }
    else return null
  }
  for (const part of CHILD_IMPORT_CONTACT_PARTS) if (CONTACT_PART_SYNONYMS[part]?.includes(rest)) return contactField(slot, part)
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

/** Words of a heading that name one of the parents (for the ticks of a consent question). */
const PARENT_HEADING: readonly [RegExp, ConsentParent][] = [[/mama|mutter|mami|mutti/, 'mother'], [/papa|vater|papi|vati/, 'father']]

/**
 * The tick „Mama“ or „Papa“ a heading names („Fotos WhatsApp Mama“, „Kontakt WhatsApp (Papa)“): one parent's word and,
 * without it, exactly one question asking for the parents – its text, or every word of its short name in any order
 * („WhatsApp Kontakt“) – the tick's field, else `{ field: null }` (no guess: such a column holds ticks, not an answer;
 * „WhatsApp Mama“ names two questions); null when the heading names no parent.
 */
function consentParentSuggestion(heading: string, questions: readonly ChildImportQuestion[]): { field: ChildImportField | null } | null {
  const named = PARENT_HEADING.filter(([word]) => word.test(heading))
  if (named.length !== 1) return null
  const [word, parent] = named[0]!
  const rest = heading.replace(word, '').replace(/^fuer|fuer$/, '')
  if (rest === '') return null
  const asked = questions.filter((question) => {
    if (!question.parentsChoice) return false
    const words = question.short.split(/[\s\-/]+/).map(foldHeading).filter(part => part.length >= 3)
    return rest === foldHeading(question.text) || (words.length > 0 && words.every(part => rest.includes(part)))
  })
  return { field: asked.length === 1 ? consentParentField(asked[0]!.id, parent) : null }
}

/**
 * Fields that on a sheet of Bezugspersonen (one row per person) are a parent's own („Nationalität“, „Straße“, „Familienstand“,
 * „Krankenkasse“) unless the heading names the child or the parents together („Familienstand der Eltern“).
 */
const PERSONAL_FIELDS = new Set<ChildImportField>([
  'birthPlace', 'nationality', 'secondNationality', 'originCountry', 'denomination', 'familyLanguage', 'secondFamilyLanguage', 'livesWith',
  'healthNotes', 'healthInsurance', 'parentsStatus', 'singleParent',
  'address', 'street', 'streetName', 'houseNumber', 'zip', 'city', 'cityDistrict',
])

/** The child's own field a heading names word for word. */
function childSuggestion(heading: string): ChildImportField | null {
  for (const key of CHILD_IMPORT_MASTER_FIELDS) if (MASTER_SYNONYMS[key].includes(heading)) return key
  for (const key of CHILD_IMPORT_HEALTH_FIELDS) if (HEALTH_SYNONYMS[key].includes(heading)) return key
  return null
}

/**
 * „KNachname“, „KOrt“, „KKonfession“: another programme's export marks the child's columns with a K. The rest of the
 * heading, or null when it is no field of the child word for word („Konfession“, „Kontakt“, „Kinderarzt“ keep their K).
 */
function withoutChildPrefix(heading: string): string | null {
  return heading.startsWith('k') && childSuggestion(heading) === null && childSuggestion(heading.slice(1)) !== null ? heading.slice(1) : null
}

/** The field a heading would become by its words alone (null: none). */
function wordSuggestion(raw: string, questions: readonly ChildImportQuestion[], hasFirstName: boolean): ChildImportField | null {
  if (raw === '') return null
  const heading = withoutChildPrefix(raw) ?? raw
  // „Name“ beside a „Vorname“ is the last name; alone it holds both.
  if (hasFirstName && ['name', 'namekind', 'namedeskindes', 'kindname'].includes(heading)) return 'lastName'
  const child = childSuggestion(heading)
  if (child) return child
  for (const key of CHILD_IMPORT_FAMILY_FIELDS) if (FAMILY_SYNONYMS[key].includes(heading)) return key
  for (const key of CHILD_IMPORT_BANK_FIELDS) if (BANK_SYNONYMS[key].includes(heading)) return key
  const contact = contactSuggestion(heading)
  if (contact) return contact
  const tick = consentParentSuggestion(heading, questions)
  return tick ? tick.field : consentSuggestion(heading, questions)
}

/**
 * The field a heading would become without a remembered assignment (null: none). On a sheet of Bezugspersonen
 * (isContactSheetName: „Eltern“, „Kontakte“ …) a heading without a person's word is Bezugsperson 1's – „Name“,
 * „Telefon“, „Handy“, „Beziehung“ –, while the child's own columns („Vorname“, „Name Kind“, „Kind-Nr.“) stay the child's.
 * „Nationalität“, „Konfession“, „Straße“, „PLZ“ … there are the parent's; what a parent has no field for („Geburtsort“, „Sprache“,
 * „Stadtteil“, „Familienstand“) gets no suggestion („Familiensprache“ and „Familienstand der Eltern“ stay).
 */
function suggestionFor(heading: string, questions: readonly ChildImportQuestion[], hasFirstName: boolean, contactSheet: boolean): ChildImportField | null {
  const byWords = wordSuggestion(heading, questions, hasFirstName)
  if (contactSheet && byWords !== null && PERSONAL_FIELDS.has(byWords) && !/kind|eltern|familiensprache/.test(heading)
    && withoutChildPrefix(heading) === null) {
    return contactSuggestion(heading, 1)
  }
  if (contactSheet && heading !== '' && (byWords === null || (heading === 'name' && (byWords === 'fullName' || byWords === 'lastName')))) {
    return contactSuggestion(heading, 1) ?? byWords
  }
  return byWords
}

/** Whether a sheet's name says it lists Bezugspersonen (one row per person): „Eltern“, „Kontakte“, „Abholberechtigte“ … */
export function isContactSheetName(name: string): boolean {
  return /eltern|bezugsperson|kontakt|abhol|sorgeber|erziehungsber|notfall|familie|mutter|vater/.test(foldHeading(name))
}

/**
 * The key of a remembered heading of a sheet of Bezugspersonen (isContactSheetName) taken besides a Hauptblatt: a fixed
 * word and the folded heading („bezugspersonenblatt|telefon“) – never the sheet's own name, which may be a child's.
 */
export const contactSheetKey = (heading: string) => `${CONTACT_SHEET_KEY}|${foldHeading(heading)}`
const CONTACT_SHEET_KEY = 'bezugspersonenblatt'
/** Whether a stored key is one the remembered assignment writes (a folded heading, or contactSheetKey). */
export const isRememberedKey = (key: string) => !key.includes('|') || key.startsWith(`${CONTACT_SHEET_KEY}|`)

/**
 * The last assignment of a facility: field per folded heading (a CSV file, the Hauptblatt and the other sheets) and per
 * heading of a sheet of Bezugspersonen (contactSheetKey, „bezugspersonenblatt|name“, where „Name“ is a parent's, not
 * the child's) – '' = „nicht übernehmen“ was chosen. Headings only: no sheet name, file name or value.
 */
export type RememberedMapping = Record<string, ChildImportField | ''>

/** The running number of a list: of use only to match sheets, and only suggested where there is one sheet (see below). */
const RUNNING_NUMBER = ['lfdnummer', 'lfdnr', 'laufendenummer', 'laufendenr']

/** Words headings are put together from, besides the names of the fields („Tel. Mutter“, „Handynummer Vater“). */
const HEADING_PARTS = [
  'mutter', 'mama', 'mami', 'mutti', 'vater', 'papa', 'papi', 'vati', 'eltern', 'elternteil', 'bezugsperson', 'erziehungsperson', 'kontaktperson', 'kontakt',
  'erziehungsberechtigt', 'erziehungsberechtigte', 'erziehungsberechtigter', 'sorgeberechtigt', 'sorgeberechtigte', 'sorgeberechtigter', 'sorgerecht',
  'abholperson', 'abholberechtigt', 'abholberechtigte', 'abholberechtigter', 'abholberechtigung', 'abholen', 'abholung', 'darf', 'ansprechpartner',
  'ansprechpartnerin', 'notfallkontakt', 'person', 'kind', 'kindes', 'des', 'der', 'die', 'fuer', 'und', 'zum', 'zur', 'vor', 'nach', 'name', 'namen',
  'telefon', 'telefonnummer', 'telefonnr', 'tel', 'phone', 'privat', 'festnetz', 'handy', 'handynummer', 'handynr', 'mobil', 'mobilnummer', 'mobiltelefon',
  'mobilfunk', 'nummer', 'nr', 'arbeit', 'dienst', 'dienstlich', 'geschaeft', 'geschaeftlich', 'buero', 'beruflich', 'firma', 'email', 'mail',
  'emailadresse', 'mailadresse', 'beziehung', 'verhaeltnis', 'rolle', 'relation', 'verwandtschaft', 'verwandtschaftsverhaeltnis', 'status',
  'einwilligung', 'einverstaendnis', 'erlaubnis', 'zustimmung', ...'123456789',
]
const HEADING_WORDS = new Set<string>([
  MASTER_SYNONYMS, FAMILY_SYNONYMS, BANK_SYNONYMS, HEALTH_SYNONYMS, CONTACT_PART_SYNONYMS,
].flatMap(names => Object.values(names).flat()).concat(RUNNING_NUMBER, HEADING_PARTS))

/** Whether a folded text is put together from nothing but these words. */
function madeOfWords(text: string, words: readonly ReadonlySet<string>[]): boolean {
  const reached = [true, ...Array<boolean>(text.length).fill(false)]
  for (let end = 1; end <= text.length; end++) {
    for (let start = 0; start < end && !reached[end]; start++) reached[end] = reached[start]! && words.some(set => set.has(text.slice(start, end)))
  }
  return reached[text.length]!
}

/**
 * Whether a remembered key (a folded heading, or contactSheetKey) is a heading the import knows word for word: every part
 * of it a word of a field, of a person („Tel. Mutter“, „1EP Nachname“) or of one of the facility's consent questions.
 * Only such a heading is remembered, whatever the sheet looks like: any other text of a first row may be a child's data
 * (a name, an account holder) – the looser patterns of the suggestion would let „Anna Stelter“ through as „Tel“.
 */
export function isKnownHeading(key: string, questions: readonly ChildImportQuestion[]): boolean {
  const heading = key.slice(key.indexOf('|') + 1)
  if (heading === '') return false
  if (RUNNING_NUMBER.includes(heading)) return true
  const ep = EP_HEADING.exec(heading)
  const bare = ep ? ep[3]! : withoutChildPrefix(heading) ?? heading
  const asked = new Set(questions.flatMap(question => [question.short, question.text, ...question.short.split(/[^\p{L}\d]+/u), ...question.text.split(/[^\p{L}\d]+/u)])
    .map(foldHeading).filter(word => word.length >= 3))
  if (!madeOfWords(bare, [HEADING_WORDS, asked])) return false
  return suggestionFor(heading, questions, false, false) !== null || suggestionFor(heading, questions, false, true) !== null
    || consentParentSuggestion(heading, questions) !== null
}

/** The fields there were when „nicht übernehmen“ was remembered for every column without a field. */
const EARLY_FIELDS = new Set<string>([
  'firstName', 'lastName', 'fullName', 'birthDate', 'childNumber', 'gender', 'address', 'street', 'zip', 'city', 'entryDate', 'group', 'careType', 'note',
  'allergies', 'pediatricianName', 'pediatricianPhone', 'measlesProof', 'measlesProofDate', 'medications',
])
const EARLY_PARTS = new Set<ChildImportContactPart>(['name', 'relation', 'phoneHome', 'phoneMobile', 'phoneWork', 'mayPickUp', 'isGuardian'])

/**
 * Whether a remembered heading (its key) names a field or is written in a way the import did not know when it remembered
 * „nicht übernehmen“ for every column without a field: such an old entry says nothing and must not keep the suggestion back.
 */
export function namesLaterField(key: string): boolean {
  const heading = key.slice(key.indexOf('|') + 1)
  const field = suggestionFor(heading, [], false, key.includes('|'))
  if (RUNNING_NUMBER.includes(heading)) return true
  if (field === null) return false
  if (withoutChildPrefix(heading) !== null || EP_HEADING.test(heading)) return true
  const parsed = parseImportField(field)
  return parsed?.kind === 'contact' ? !EARLY_PARTS.has(parsed.part) : !EARLY_FIELDS.has(field)
}

/**
 * The field each column is suggested for: the facility's last assignment of the same heading (on a sheet of
 * Bezugspersonen: of the same heading on such a sheet, contactSheetKey), if that field still exists, then by the
 * heading's words. No field is suggested twice (the first column keeps it). `remembered` says whether a remembered
 * assignment was used. `sheet`: the sheet's name ('' for a CSV file or a workbook's only sheet) – only whether it sounds
 * like Bezugspersonen counts, and a running number („Lfd. Nummer“) is a Kind-Nummer only without other sheets, whose
 * rows may be numbered differently. `access`: only fields the user may take over.
 */
export function suggestChildImportMapping(
  headings: readonly string[], questions: readonly ChildImportQuestion[], remembered: RememberedMapping = {}, sheet = '',
  access: ChildImportAccess = FULL_IMPORT_ACCESS,
): { mapping: (ChildImportField | null)[]; remembered: boolean } {
  const folded = headings.map(foldHeading)
  const valid = new Set(childImportFields(questions, access).map(option => option.key))
  const taken = new Set<ChildImportField>()
  const mapping: (ChildImportField | null)[] = folded.map(() => null)
  const contactSheet = sheet !== '' && isContactSheetName(sheet)
  /** The remembered field of a heading (undefined: none). */
  const memory = (index: number): ChildImportField | '' | undefined => {
    const key = contactSheet ? contactSheetKey(headings[index]!) : folded[index]!
    return Object.hasOwn(remembered, key) ? remembered[key] : undefined
  }
  let used = false
  folded.forEach((_, index) => {
    const field = memory(index)
    if (field && valid.has(field) && !taken.has(field)) {
      mapping[index] = field
      taken.add(field)
      used = true
    }
  })
  const hasFirstName = folded.some(heading => MASTER_SYNONYMS.firstName.includes(withoutChildPrefix(heading) ?? heading))
  const wished = folded.map((heading, index) => mapping[index]
    ?? (sheet === '' && RUNNING_NUMBER.includes(heading) ? 'childNumber' : suggestionFor(heading, questions, hasFirstName, contactSheet)))
  const combined = (index: number) => /nr|nummer/.test(folded[index]!)
  folded.forEach((_, index) => {
    // A column the facility chose not to take over last time stays so.
    if (mapping[index] !== null || memory(index) === '') return
    let field = wished[index]!
    // „Straße“ beside a „Hausnr.“ or a „Straße/Hnr.“ of the same person holds the street alone.
    if (field && /^(contact\d\.)?street$/.test(field) && !combined(index)
      && wished.some((other, at) => other === field!.replace(/street$/, 'houseNumber') || (other === field && at !== index && combined(at)))) {
      field = field.replace(/street$/, 'streetName')
    }
    if (field && valid.has(field) && !taken.has(field)) {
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

const hasNames = (mapping: readonly (ChildImportField | null)[]) =>
  mapping.includes('fullName') || (mapping.includes('firstName') && mapping.includes('lastName'))

/**
 * How the rows of a sheet other than the Hauptblatt find their child: by the Kind-Nummer when both sheets have one,
 * else by name (plus the birth date when both have it); null when the sheet has neither.
 */
export function sheetMatchMode(mapping: readonly (ChildImportField | null)[], main: readonly (ChildImportField | null)[]): 'number' | 'name' | null {
  if (mapping.includes('childNumber') && main.includes('childNumber')) return 'number'
  return hasNames(mapping) ? 'name' : null
}

/** A sheet as its assignment is checked: its name and the field of each column. */
export interface ChildImportSheetMapping {
  name: string
  mapping: readonly (ChildImportField | null)[]
}

/**
 * What the assignment of each sheet still lacks (texts for the page; the server refuses the same): the Hauptblatt a
 * name and the birth date (missingImportFields), every other sheet a way to its child (sheetMatchMode). Empty when
 * every sheet is ready.
 */
export function importSheetProblems(sheets: readonly ChildImportSheetMapping[], main: number): { sheet: number; text: string }[] {
  const mainMapping = sheets[main]?.mapping ?? []
  const problems: { sheet: number; text: string }[] = []
  sheets.forEach((sheet, index) => {
    if (index === main) {
      const missing = missingImportFields(sheet.mapping)
      if (missing.length > 0) problems.push({ sheet: index, text: `Hauptblatt „${sheet.name}“ – noch zuordnen: ${missing.join(', ')}` })
      return
    }
    if (sheetMatchMode(sheet.mapping, mainMapping) !== null) return
    const has = (field: ChildImportField) => sheet.mapping.includes(field)
    const text = has('childNumber')
      ? 'die Kind-Nummer steht nur hier – bitte auch im Hauptblatt die Spalte „Kind-Nummer“ zuordnen oder hier Vorname und Nachname (oder „Name“)'
      : has('firstName') ? 'zum Vornamen fehlt der Nachname des Kindes (oder eine „Kind-Nummer“, die auch im Hauptblatt steht)'
        : has('lastName') ? 'zum Nachnamen fehlt der Vorname des Kindes (oder eine „Kind-Nummer“, die auch im Hauptblatt steht)'
          : 'bitte Vorname und Nachname des Kindes (oder „Name“) zuordnen oder eine „Kind-Nummer“, die auch im Hauptblatt steht'
    problems.push({ sheet: index, text: `Blatt „${sheet.name}“ – Zuordnung zum Kind fehlt: ${text}` })
  })
  return problems
}

/** The sheet suggested as the Hauptblatt: the first whose assignment has a name and the birth date, else the first. */
export function defaultMainSheet(mappings: readonly (readonly (ChildImportField | null)[])[]): number {
  const ready = mappings.findIndex(mapping => missingImportFields(mapping).length === 0)
  return ready < 0 ? 0 : ready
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

/** A cell that says nothing: empty, dashes, „k. A.“ or „keine Angabe“. */
export function isBlankCell(text: string): boolean {
  const value = text.trim()
  return /^[-–—]*$/.test(value) || /^k\.\s*a\.?$/i.test(value) || foldHeading(value) === 'keineangabe'
}

/** A whole number as lists write it („2“, „2,00“, „keine“ or „nein“ = 0), at most `max`; null when empty, INVALID otherwise. */
export function parseImportCount(text: string, max: number): number | null | typeof INVALID {
  if (isBlankCell(text)) return null
  if (/^(?:keine?[rs]?|nein)$/i.test(text.trim())) return 0
  const digits = /^(\d{1,4})(?:[.,]0+)?$/.exec(text.trim())
  return digits && Number(digits[1]) <= max ? Number(digits[1]) : INVALID
}

/**
 * Whether a row holds nothing to take over: every value stands in a column that is not taken over or in the Kind-Nummer
 * (lists come with numbered rows prepared for later). Such a row is left out without being a mistake.
 */
export const isEmptyImportRow = (cells: readonly string[], mapping: readonly (ChildImportField | null)[]): boolean =>
  mapping.every((field, column) => field === null || field === 'childNumber' || isBlankCell(cells[column] ?? ''))

const NOTHING_KNOWN = new Set(['keine', 'kein', 'keiner', 'nein', 'nichts', 'nichtsbekannt', 'keinebekannt', 'nichtbekannt'])
/** Whether „Gesundheitshinweise“ only says that there are none: nothing to show in the box „Wichtig“. */
export const saysNothingKnown = (text: string): boolean => NOTHING_KNOWN.has(foldHeading(text))

/** ja/nein (also x, 1/0, wahr/falsch, ✓/✗); null when empty or „-“; INVALID otherwise. */
export function parseYesNo(text: string): boolean | null | typeof INVALID {
  const value = text.trim()
  if (value === '' || value === '-' || value === '–') return null
  // „ja?“, „x ?“: a doubt, not an answer.
  if (value.includes('?')) return INVALID
  if (/^[✓✔☑]$/.test(value)) return true
  if (/^[✗✘☐]$/.test(value)) return false
  const folded = foldHeading(value)
  if (YES.has(folded)) return true
  if (NO.has(folded)) return false
  return INVALID
}

const MOTHER_WORDS = new Set(['mama', 'mutter', 'mami', 'mutti'])
const FATHER_WORDS = new Set(['papa', 'vater', 'papi', 'vati'])
const BOTH_WORDS = new Set(['beide', 'beiden', 'beides', 'eltern', 'beideeltern'])
const FILLER_WORDS = new Set(['und', 'fuer', 'gilt', 'nur'])

/**
 * A cell of the column of one parent's tick („Fotos WhatsApp Mama“): ja/x/1/✓ or that parent's own word („Mama“) =
 * ticked, nein = not (said), empty = not; anything else (also the other parent's word, „ja?“) INVALID.
 */
export function parseConsentTick(text: string, parent: 'mother' | 'father'): boolean | null | typeof INVALID {
  const plain = parseYesNo(text)
  if (plain !== INVALID || text.includes('?')) return plain
  return (parent === 'mother' ? MOTHER_WORDS : FATHER_WORDS).has(foldHeading(text)) ? true : INVALID
}

/** An answer of a consent column: ja/nein and, behind a ja, for whom of the parents. */
export interface ImportConsentAnswer { value: boolean; mother: boolean; father: boolean }

/**
 * A consent column's value: ja/nein as parseYesNo reads it, or a ja with the parents – „ja (Mama, Papa)“, „x Papa“,
 * „Mama“, „Papa“, „beide“, „Mama und Papa“ (a parent without ja is a ja). null when empty; INVALID otherwise (also
 * „nein (Mama)“).
 */
export function parseConsentAnswer(text: string): ImportConsentAnswer | null | typeof INVALID {
  const plain = parseYesNo(text)
  if (plain !== INVALID) return plain === null ? null : { value: plain, mother: false, father: false }
  if (text.includes('?')) return INVALID
  let mother = false
  let father = false
  for (const token of text.normalize('NFC').split(/[\s(),;/+&:.]+/).filter(Boolean)) {
    const word = foldHeading(token)
    if (MOTHER_WORDS.has(word)) mother = true
    else if (FATHER_WORDS.has(word)) father = true
    else if (BOTH_WORDS.has(word)) mother = father = true
    else if (!FILLER_WORDS.has(word) && parseYesNo(token) !== true) return INVALID
  }
  return mother || father ? { value: true, mother, father } : INVALID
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

/** Separates two Staatsangehörigkeiten: „und“, „u.“, „&“ or „+“ – not the one inside a country's name („Bosnien und Herzegowina“). */
const NATIONALITY_AND = new RegExp(
  '(?:(?<!\\S)(?:und|u\\.?)(?!\\S)|[&+])'
  + '(?!(?<=(?:bosnien|antigua|trinidad|tom[eé]|kitts|vincent|serbien|gro(?:ß|ss)britannien)\\s+(?:und|u\\.?|&|\\+))'
  + '\\s+(?:die\\s+)?(?:herzegowina|barbuda|tobago|pr[ií]ncipe|nevis|grenadinen|montenegro|nordirland))', 'iu')
/** The other separators; the comma of an official name („Syrien, Arabische Republik“, „China, Volksrepublik“) is none. */
const NATIONALITY_SEPARATOR = new RegExp(
  '[/;\\n]|,(?!\\s*(?:(?:(?:arabische|islamische|demokratische|vereinigte|bolivarische|sozialistische|föderative|ehemalige|jugoslawische)\\s+)*'
  + '(?:volks)?republik|plurinationaler\\s+staat|föderierte\\s+staaten(?:\\s+von)?)\\s*(?:$|[/;,&+\\n]|und\\s|u\\.?\\s))', 'iu')
/** Words of such a column that name no country. */
const NO_NATIONALITY = new Set(['', 'keine', 'kein', 'nein', 'keineangabe', 'ka', 'keineweitere', 'unbekannt', 'nichtbekannt'])

/**
 * The Staatsangehörigkeiten of a cell: separated by „/“, „;“, „,“, a line break, „und“, „&“ or „+“ („deutsch / türkisch“),
 * each once, as written; „-“, „keine“ and „nein“ are none. A country's own „und“ („Bosnien und Herzegowina“) and the
 * comma of an official name („Syrien, Arabische Republik“) do not separate.
 */
export function splitNationalities(text: string): string[] {
  const parts = text.split(NATIONALITY_SEPARATOR).flatMap(part => part.split(NATIONALITY_AND))
    .map(part => part.replace(/\s+/g, ' ').trim()).filter(part => !NO_NATIONALITY.has(foldHeading(part)))
  return parts.filter((part, index) => parts.findIndex(other => foldHeading(other) === foldHeading(part)) === index)
}

const PARENTS_STATUS_WORDS: Record<ParentsStatus, readonly string[]> = {
  married: ['verheiratet', 'verh', 'vh', 'verheiratetzusammenlebend', 'verheiratetundzusammenlebend', 'verhzusammenlebend'],
  cohabiting: [
    'zusammenlebend', 'lebenzusammen', 'zusammen', 'ledigzusammenlebend', 'ledigundzusammenlebend', 'unverheiratetzusammenlebend',
    'nichtverheiratetzusammenlebend', 'ledzusammenlebend', 'zusammenleb', 'lebensgemeinschaft', 'lg', 'nichtehelichelebensgemeinschaft', 'nichtehelichelg',
    'eheaehnlichegemeinschaft', 'eheaehnlichelebensgemeinschaft', 'inlebensgemeinschaft',
  ],
  separated: [
    'getrennt', 'getrenntlebend', 'lebengetrennt', 'verheiratetgetrenntlebend', 'verheiratetgetrennt', 'verhgetrenntlebend', 'verhgetrennt',
    'lediggetrenntlebend', 'ledigundgetrenntlebend', 'getr', 'getrlebend', 'getrlebd', 'getrenntleb', 'dauerndgetrenntlebend', 'verhgetrlebend',
    'ledgetrlebend', 'ledgetrenntlebend',
  ],
  divorced: ['geschieden', 'gesch', 'gs'],
  single_parent: ['alleinerziehend', 'alleinerz', 'ledigalleinerziehend', 'ledigundalleinerziehend', 'ledalleinerziehend', 'ledalleinerz'],
  widowed: ['verwitwet', 'verw', 'vw', 'witwe', 'witwer'],
}

/**
 * „Eltern sind“ as lists write it („verh.“, „getrennt“, „ledig, zusammenlebend“ …); null when empty, INVALID otherwise –
 * also „ledig“ alone, which does not say whether they live together, and two states with a „/“ („verheiratet / getrennt
 * lebend“; only „ledig / alleinerziehend“ is one).
 */
export function parseParentsStatus(text: string): ParentsStatus | null | typeof INVALID {
  const folded = foldHeading(text)
  if (folded === '') return null
  // „getrennt?“: a doubt, not an answer.
  if (text.includes('?')) return INVALID
  if (text.includes('/') && !/^\s*(led|unverh)/i.test(text)) return INVALID
  for (const status of PARENTS_STATUSES) if (PARENTS_STATUS_WORDS[status].includes(folded)) return status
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
 * Whether a heading looks like a value of a child rather than a heading: a date, an e-mail address, an IBAN, or a number or
 * phone number (four digits and more). Such a first row means the file has no headings: the page says so, and the assignment
 * is not remembered (it would keep the child's data).
 */
export function headingLooksLikeValue(heading: string, today: IsoDate): boolean {
  const value = heading.trim()
  if (value === '') return false
  if (value.includes('@') || /^[a-z]{2}\d{2}[a-z0-9]{8,}$/i.test(value.replace(/\s+/g, ''))) return true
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
 * „Die erste Zeile ist schon ein Kind“: the table of a sheet without headings – the row read as headings becomes the
 * first child (with its row number), the columns are named by their letters („Spalte A“). The assignment stays.
 */
export function withFirstRowAsChild(file: Pick<ChildImportSheetDto, 'headings' | 'rows' | 'lines' | 'headingLine'>): Pick<ChildImportSheetDto, 'headings' | 'rows' | 'lines'> {
  return {
    headings: file.headings.map((_, index) => `Spalte ${columnName(index)}`),
    rows: [file.headings.map(heading => (/^Spalte [A-Z]+$/.test(heading) ? '' : heading)), ...file.rows],
    lines: [file.headingLine, ...file.lines],
  }
}

// ---- results --------------------------------------------------------------------

/** One sheet of the file read into a table, with the suggested assignment of its columns. */
export interface ChildImportSheetDto {
  /** The sheet's name (unique in the file; a CSV file: its file name without the ending, only shown – the page sends ''). */
  name: string
  /** Hidden in Excel (often a list for drop-downs): offered, but not ticked. */
  hidden: boolean
  /** Why the sheet cannot be taken (too many rows, columns, a cell too long); it has no rows then. */
  unusable: string | null
  headings: string[]
  /** The rows below the headings, each as long as `headings` (none: an empty sheet). */
  rows: string[][]
  /** The row of each in the file (for the messages; Excel's row numbers). */
  lines: number[]
  mapping: (ChildImportField | null)[]
  /** The suggestion took (some of) the facility's last assignment. */
  remembered: boolean
  /** The row of the headings in the file. */
  headingLine: number
  /** Some heading looks like a child's value (headingLooksLikeValue): the sheet may have no headings. */
  headingsLookLikeData: boolean
}

/** The file read into one table per sheet (a CSV file: one), with the fields to choose. */
export interface ChildImportFileDto {
  fileName: string
  /** Whether the file is an Excel workbook (its sheets have names of their own). */
  workbook: boolean
  sheets: ChildImportSheetDto[]
  fields: ChildImportFieldOption[]
}

/** left: the list says the child has left already (its Entlassdatum is not in the future). */
export type ChildImportRowStatus = 'ok' | 'error' | 'duplicate' | 'left'

/** One child of the preview (a row of the Hauptblatt, with the rows of the other sheets merged in). */
export interface ChildImportRowDto {
  /** The index into the rows of the Hauptblatt. */
  index: number
  line: number
  name: string
  birthDate: IsoDate | null
  group: string
  contacts: number
  /** The Bezugspersonen by name (at most maxContactsPerChild + 1), where each comes from. */
  people: ChildImportPersonDto[]
  /**
   * What the child gets besides the master data, e.g. „Allergien“, „2 Einwilligungen“ – with the value as it will be stored
   * where it is short enough to check („Staatsangehörigkeit: deutsch, türkisch“; an IBAN only masked).
   */
  filled: string[]
  /** The other sheets with a row of this child. */
  sheets: string[]
  status: ChildImportRowStatus
  /** Why it is not created (error, duplicate, left); empty when it is. */
  problems: string[]
  /** What to know about a child that is created (e.g. without an entry date it is under „Planung“). */
  notes: string[]
}

/** A Bezugsperson of the preview: name, relation, the rows it is read from (several: merged into one person). */
export interface ChildImportPersonDto {
  name: string
  relation: string
  /** Its further details as they will be stored („Beruf: Ärztin“, „E-Mail: …“). */
  details: string[]
  /** „Blatt „Eltern“, Zeile 4“ per row it comes from, the Hauptblatt's included. */
  sources: string[]
}

/** A row of a sheet other than the Hauptblatt that is taken for no child. */
export interface ChildImportSkippedRowDto {
  sheet: string
  line: number
  /** none: it matches no child; several: it matches more than one. */
  kind: 'none' | 'several'
  reason: string
}

export interface ChildImportPreviewDto {
  rows: ChildImportRowDto[]
  /** The first maxSkippedListed skipped rows. */
  skipped: ChildImportSkippedRowDto[]
  /** All skipped rows. */
  skippedCount: number
  /** Rows of all sheets left out because they hold nothing to take over (isEmptyImportRow). */
  emptyRows: number
}

export interface ChildImportResultDto {
  created: number
  /** Of them without an entry date: they are under „Planung“, not yet in the list. */
  planned: number
  /** Of them without a group, without a Bezugsperson „sorgeberechtigt“ and without one who „darf abholen“: left to do by hand. */
  withoutGroup: number
  withoutGuardian: number
  withoutPickUp: number
}

/** One sheet's table and assignment as the page sends them for the preview and the import. */
export interface ChildImportSheetInput {
  /**
   * The sheet's name, for the messages only – never stored ('' for a CSV file: the page sends no name for it; whether
   * it sounds like Bezugspersonen decides which kind of remembered key the sheet's headings get).
   */
  name: string
  headings: string[]
  rows: string[][]
  lines?: number[]
  mapping: (ChildImportField | null)[]
}

/** The ticked sheets and which of them is the Hauptblatt (an index into `sheets`). */
export interface ChildImportInput {
  sheets: ChildImportSheetInput[]
  main: number
}

/** One table alone (as a page before the sheets sent it): the Hauptblatt of a file with one sheet. */
export type ChildImportTableInput = Omit<ChildImportSheetInput, 'name'>
