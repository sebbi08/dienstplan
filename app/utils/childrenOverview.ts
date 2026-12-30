// The columns of the Excel-like overview tables ("Übersicht" under "Kinder"): each tab of the facility lists its
// columns (consent questions and fixed fields, Einstellungen → Kinder → Reiter der Übersicht); the cells are rendered
// here. The texts are imported relative so a test can load this file.
import { callOrder, callPersons, type CallEntry, type CallPerson } from '#shared/domain/callOrder'
import { parentsText, shownParents, type DefaultColumnRef, type OverviewColumnRef, type OverviewFieldKey } from '#shared/domain/childConsents'
import { parseIsoDate } from '#shared/domain/dates'
import { formatTime } from '#shared/domain/time'
import type {
  ChildrenOverviewDto, ChildrenOverviewRowDto, ConsentQuestionDto, OverviewContactDto, OverviewFormDto, OverviewMeetingDto, OverviewSheetDto,
  TriState,
} from '#shared/types/api'
import { de } from '../locales/de'

/** A person in a cell: the name line, small lines below it (phone numbers, the note of a contact ban), red when banned. */
export interface OverviewLine {
  text: string
  details: string[]
  danger: boolean
}

/**
 * A cell: a yes / no / open answer (`date`: a text behind it – the date of the measles proof, or „Mama, Papa“ behind a
 * ja of a consent question with Mama / Papa), a text, or a list of persons.
 */
export type OverviewCell =
  | { kind: 'tri'; value: TriState; date: string }
  | { kind: 'text'; text: string }
  | { kind: 'lines'; lines: OverviewLine[] }

export interface OverviewColumn {
  key: string
  /** The short head. */
  label: string
  /** The full text, shown as hint on the head. */
  title: string
  cell: (row: ChildrenOverviewRowDto) => OverviewCell
  /** A free text that may be long (allergies, address): gets room on screen. Lists of persons always do. */
  wide?: boolean
}

const t = de.children.overview

/** ✓ yes, ✗ no, – open. */
export const triSymbol = (value: TriState): '✓' | '✗' | '–' => (value === true ? '✓' : value === false ? '✗' : '–')
/** "ja", "nein", "offen" (for screen readers next to the symbol). */
export const triText = (value: TriState): string =>
  value === true ? de.children.triState.yes : value === false ? de.children.triState.no : de.children.triState.open

const pad = (value: number) => String(value).padStart(2, '0')
const dateText = (iso: string | null): string => {
  if (!iso) return ''
  const { year, month, day } = parseIsoDate(iso)
  return `${pad(day)}.${pad(month)}.${year}`
}

/** "04.03.27" (the list of all meetings). */
const shortDateText = (iso: string): string => {
  const { year, month, day } = parseIsoDate(iso)
  return `${pad(day)}.${pad(month)}.${pad(year % 100)}`
}

const kindText = (meeting: OverviewMeetingDto): string => de.parentMeetings.kinds[meeting.kind]
/** The latest meeting that took place (the list is newest first). */
const lastMeeting = (row: ChildrenOverviewRowDto): OverviewMeetingDto | undefined => row.meetings.find(meeting => !meeting.planned)
/** The nearest planned meeting: the earliest of those ahead. */
const nextMeeting = (row: ChildrenOverviewRowDto): OverviewMeetingDto | undefined =>
  row.meetings.filter(meeting => meeting.planned).reduce<OverviewMeetingDto | undefined>((nearest, meeting) =>
    !nearest || meeting.date < nearest.date || (meeting.date === nearest.date && meeting.start < nearest.start) ? meeting : nearest, undefined)

/** "Erika Muster (Oma)", without the parentheses when the relation is empty. */
export const contactLabel = (contact: Pick<OverviewContactDto, 'name' | 'relation'>): string =>
  contact.relation.trim() ? `${contact.name} (${contact.relation.trim()})` : contact.name

/** The filled-in phone numbers with their place in the call order: "1. mobil …", "privat …" (not in it), "4. Arbeit …". */
const phoneLines = ({ phones }: CallPerson<OverviewContactDto>): string[] => phones.map(({ phone, number, position }) =>
  `${position === null ? '' : `${position}. `}${de.children.phoneNames[phone]} ${number}`)

/** A person in a list; a contact ban is named in the text ("… – Kontaktverbot"), not only shown in red. */
const person = (contact: OverviewContactDto, details: string[] = []): OverviewLine => ({
  text: contact.contactBan ? `${contactLabel(contact)} – ${de.children.contactBan}` : contactLabel(contact),
  details,
  danger: contact.contactBan,
})
const lines = (list: OverviewLine[]): OverviewCell => ({ kind: 'lines', lines: list })
const tri = (value: TriState, date = ''): OverviewCell => ({ kind: 'tri', value, date })
const text = (value: string): OverviewCell => ({ kind: 'text', text: value })

/** The Kinderarzt: the name with the phone below; only a phone is the line itself; nothing recorded is no line. */
const pediatricianLines = (row: ChildrenOverviewRowDto): OverviewLine[] => {
  const name = row.pediatricianName.trim()
  const phone = row.pediatricianPhone.trim()
  if (!name) return phone ? [{ text: phone, details: [], danger: false }] : []
  return [{ text: name, details: phone ? [phone] : [], danger: false }]
}

/**
 * A consent question: its short name on the head, the full question as hint, ja / nein / offen in the cells; behind a ja
 * of a question with Mama / Papa who of them („✓ Mama, Papa“; nothing when neither is ticked).
 */
const consent = (question: ConsentQuestionDto): OverviewColumn => ({
  key: `q${question.id}`, label: question.short, title: question.text,
  cell: (row) => {
    const value = row.consents[question.id] ?? null
    return tri(value, parentsText(shownParents(question, value, row.consentParents[question.id])))
  },
})

/** The sheet "Anruf-Reihenfolge": one place per number, as the "Wichtig" box. */
const callEntries = (row: ChildrenOverviewRowDto): CallEntry<OverviewContactDto>[] => callOrder(row.contacts)
/** A place in the call order: the person, below it which phone and the number. */
const callLine = ({ contact, phone, number }: CallEntry<OverviewContactDto>): OverviewLine =>
  person(contact, [phone === null ? de.children.noPhone : `${de.children.phoneNames[phone]} ${number}`])
/** So many places get a column of their own; what comes after stands together in the last one (A4 landscape holds no more). */
const CALL_COLUMNS_MAX = 8

/** The phone sheet: everyone by their first place in the call order, the contacts with a contact ban at the very end (marked red). */
const phoneContacts = (row: ChildrenOverviewRowDto): CallPerson<OverviewContactDto>[] => callPersons(row.contacts, { withBanned: true })

/** As many columns as the most a child has, at least one (so the sheet still shows its rows). */
const columnCount = (rows: ChildrenOverviewRowDto[], count: (row: ChildrenOverviewRowDto) => number): number =>
  Math.max(1, ...rows.map(count))

/** What the cells need beyond the row: the facility's questions and the listed groups (for the group's name). */
export interface OverviewContext {
  questions: readonly ConsentQuestionDto[]
  groups: ChildrenOverviewDto['groups']
}

/** „03.11.2026 Beobachtungsbogen U3“, a filled PDF template with „(PDF)“; '' without one. */
const formText = (form: OverviewFormDto | undefined, day: (iso: string) => string) =>
  form ? [form.date ? day(form.date) : '', form.title, ...(form.pdf ? [t.pdfMarker] : [])].filter(Boolean).join(' ') : ''

const meetingText = (meeting: OverviewMeetingDto | undefined, withTime: boolean) =>
  meeting ? [dateText(meeting.date), ...(withTime ? [formatTime(meeting.start)] : []), kindText(meeting)].join(' ') : ''

/** The column(s) of a fixed field; the call order expands to one column per place, the phone numbers to one per contact. */
function fieldColumns(key: OverviewFieldKey, rows: ChildrenOverviewRowDto[], context: OverviewContext): OverviewColumn[] {
  switch (key) {
    case 'birthday':
      return [{ key, label: t.short.birthday, title: t.birthdayTitle, cell: row => text(dateText(row.birthDate)) }]
    case 'group': {
      const names = new Map(context.groups.map(group => [group.id, group.name]))
      return [{
        key, label: t.short.group, title: t.groupTitle,
        cell: row => text(row.groupId === null ? de.children.noGroup : names.get(row.groupId) ?? ''),
      }]
    }
    case 'address':
      return [{ key, label: t.short.address, title: de.children.fields.address, cell: row => text(row.address), wide: true }]
    case 'school':
      return [{ key, label: t.short.school, title: t.schoolTitle, cell: row => text(row.school), wide: true }]
    case 'measlesProof':
      return [{ key, label: t.short.measlesProof, title: t.measlesTitle, cell: row => tri(row.measlesProof, dateText(row.measlesProofDate)) }]
    case 'infectionBriefingDate':
      return [{ key, label: t.short.infectionBriefingDate, title: t.infectionBriefingTitle, cell: row => text(dateText(row.infectionBriefingDate)) }]
    case 'allergies':
      return [{ key, label: t.short.allergies, title: de.children.fields.allergiesText, cell: row => text(row.allergies), wide: true }]
    case 'healthNotes':
      return [{ key, label: t.short.healthNotes, title: de.children.fields.healthNotes, cell: row => text(row.healthNotes), wide: true }]
    case 'pediatrician':
      return [{ key, label: t.short.pediatrician, title: t.pediatricianTitle, cell: row => lines(pediatricianLines(row)), wide: true }]
    case 'healthInsurance':
      return [{ key, label: t.short.healthInsurance, title: de.children.fields.healthInsurance, cell: row => text(row.healthInsurance), wide: true }]
    case 'medications':
      return [{ key, label: t.short.medications, title: de.children.fields.medications, cell: row => text(row.medications), wide: true }]
    case 'pickUp':
      return [{
        key, label: t.short.pickUp, title: t.pickUpTitle,
        cell: row => lines(row.contacts.filter(contact => contact.mayPickUp && !contact.contactBan).map(contact => person(contact))),
      }]
    case 'guardians':
      return [{ key, label: t.short.guardians, title: t.guardiansTitle, cell: row => lines(row.contacts.filter(contact => contact.isGuardian).map(contact => person(contact))) }]
    case 'contactBan':
      return [{
        key, label: t.short.contactBan, title: t.contactBanTitle,
        cell: row => lines(row.contacts.filter(contact => contact.contactBan).map(contact => ({
          text: contact.name, details: contact.contactBanNote.trim() ? [contact.contactBanNote.trim()] : [], danger: true,
        }))),
      }]
    case 'emergency': {
      const places = columnCount(rows, row => callEntries(row).length)
      return Array.from({ length: Math.min(places, CALL_COLUMNS_MAX) }, (_, index) => {
        const place = index + 1
        // More places than columns: the last one holds the rest, each with its place, so no number is missing.
        const rest = place === CALL_COLUMNS_MAX && places > CALL_COLUMNS_MAX
        return {
          key: `emergency${place}`,
          label: rest ? t.emergencyRestShort(place) : t.emergencyShort(place), title: rest ? t.emergencyRestTitle(place) : t.emergencyTitle(place),
          cell: (row: ChildrenOverviewRowDto) => rest
            ? lines(callEntries(row).slice(index).map(callLine).map((line, at) => ({ ...line, text: `${place + at}. ${line.text}` })))
            : lines(callEntries(row).slice(index, place).map(callLine)),
        }
      })
    }
    case 'phones':
      return Array.from({ length: columnCount(rows, row => phoneContacts(row).length) }, (_, index) => ({
        key: `contact${index + 1}`, label: t.contactShort(index + 1), title: t.contactTitle(index + 1),
        cell: (row: ChildrenOverviewRowDto) => {
          const entry = phoneContacts(row)[index]
          // With the e-mail address below the numbers (the call order stays short: numbers only).
          return lines(entry ? [person(entry.contact, [...phoneLines(entry), ...(entry.contact.email ? [entry.contact.email] : [])])] : [])
        },
      }))
    case 'lastMeeting':
      return [{ key, label: t.short.lastMeeting, title: t.lastMeetingTitle, cell: row => text(meetingText(lastMeeting(row), false)) }]
    case 'nextMeeting':
      return [{ key, label: t.short.nextMeeting, title: t.nextMeetingTitle, cell: row => text(meetingText(nextMeeting(row), true)) }]
    case 'allMeetings':
      return [{
        key, label: t.short.allMeetings, title: t.allMeetingsTitle,
        cell: row => lines(row.meetings.map(meeting => ({ text: `${shortDateText(meeting.date)} ${kindText(meeting)}`, details: [], danger: false }))),
      }]
    case 'meetingCount':
      return [{ key, label: t.short.meetingCount, title: t.meetingCountTitle, cell: row => text(String(row.meetings.length)) }]
    // The observations are newest first by their date (Bögen and filled PDF templates, the latter marked „PDF“).
    case 'lastForm':
      return [{ key, label: t.short.lastForm, title: t.lastFormTitle, cell: row => text(formText(row.forms[0], dateText)), wide: true }]
    case 'allForms':
      return [{
        key, label: t.short.allForms, title: t.allFormsTitle,
        cell: row => lines(row.forms.map(form => ({ text: formText(form, shortDateText), details: [], danger: false }))),
      }]
    case 'formCount':
      return [{ key, label: t.short.formCount, title: t.formCountTitle, cell: row => text(String(row.forms.length)) }]
  }
}

/**
 * The columns of a tab after the child's name, in the tab's order. The call order has one column per place (at most
 * CALL_COLUMNS_MAX), the phone field one per contact, as many as the most of the given children have (see `callOrder`,
 * `callPersons`). A question the facility no longer has is left out.
 */
export function overviewColumns(
  columns: readonly OverviewColumnRef[], rows: ChildrenOverviewRowDto[], context: OverviewContext,
): OverviewColumn[] {
  const questions = new Map(context.questions.map(question => [question.id, question]))
  return columns.flatMap((column) => {
    if (column.type === 'field') return fieldColumns(column.key, rows, context)
    const question = questions.get(column.questionId)
    return question ? [consent(question)] : []
  })
}

/**
 * The tab to show: the one asked for (address), else the one this device showed last, else the first; null without
 * tabs. Ids that are not (or no longer) the facility's tabs are passed over.
 */
export function chosenSheet(sheets: readonly OverviewSheetDto[], requested: unknown, remembered: unknown): OverviewSheetDto | null {
  const find = (value: unknown) => {
    const id = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value
    return sheets.find(sheet => sheet.id === id)
  }
  return find(requested) ?? find(remembered) ?? sheets[0] ?? null
}

/**
 * The print addresses before the tabs were the facility's named the fixed sheets (`/print/children/overview/privacy`):
 * each old key with a column typical of that sheet.
 */
const LEGACY_SHEETS: Record<string, DefaultColumnRef> = {
  privacy: { type: 'consent', builtinKey: 'artworkDisplay' }, messenger: { type: 'consent', builtinKey: 'whatsappContact' },
  health: { type: 'field', key: 'measlesProof' }, pickup: { type: 'field', key: 'pickUp' },
  guardians: { type: 'field', key: 'guardians' }, emergency: { type: 'field', key: 'emergency' },
  phones: { type: 'field', key: 'phones' }, meetings: { type: 'field', key: 'lastMeeting' },
}
export const isLegacySheetKey = (value: unknown): value is string => typeof value === 'string' && Object.hasOwn(LEGACY_SHEETS, value)

/** The facility's first tab with the typical column of an old sheet key (null: none has it, or no such key). */
export function legacySheet(
  sheets: readonly OverviewSheetDto[], questions: readonly ConsentQuestionDto[], key: string,
): OverviewSheetDto | null {
  if (!isLegacySheetKey(key)) return null
  const marker = LEGACY_SHEETS[key]!
  const matches = (column: OverviewColumnRef) => marker.type === 'field'
    ? column.type === 'field' && column.key === marker.key
    : column.type === 'consent' && questions.find(question => question.id === column.questionId)?.builtinKey === marker.builtinKey
  return sheets.find(sheet => sheet.columns.some(matches)) ?? null
}

export interface OverviewSection {
  key: string
  groupId: number | null
  /** The group's name, „ohne Gruppe“ for the children without group. */
  name: string
  rows: ChildrenOverviewRowDto[]
}

/**
 * The children by group in the order of the answer (groups' order, without group last). `groupFilter` as in the
 * child list: -1 = all groups, 0 = no group, otherwise the group id.
 */
export function overviewSections(dto: ChildrenOverviewDto, groupFilter: number): OverviewSection[] {
  return dto.groups
    .filter(group => groupFilter === -1 || (group.id ?? 0) === groupFilter)
    .map(group => ({
      key: String(group.id),
      groupId: group.id,
      name: group.id === null ? de.children.noGroup : group.name,
      rows: dto.children.filter(row => row.groupId === group.id),
    }))
    .filter(section => section.rows.length > 0)
}
