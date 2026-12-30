import {
  CHILD_GENDER_LABELS, CHILD_GENDERS, PARENTS_STATUS_LABELS, PARENTS_STATUSES, ageOn, type ChildGender, type ParentsStatus,
} from '#shared/domain/children'
import {
  CALL_PHONES, PHONE_FIELD, calledBeforeParents, callPersons, nextRank, contactPhones, phonesWithRank, type CallOrderContact, type CallPhone,
} from '#shared/domain/callOrder'
import type { IsoDate } from '#shared/domain/types'
import { ibanError, maskIban } from '#shared/domain/personnel'
import { MAX_UPLOAD_BYTES } from '#shared/domain/uploads'
import type { ChildContactDetails, ChildContactDto, SectionStamp } from '#shared/types/api'
import { de } from '~/locales/de'
import { formatDate, formatDateTime } from '~/utils/format'
import { schoolStartToSave } from '~/utils/schoolStartForm'

/** `tel:` link target (digits and plus only, so spaces and slashes do not matter); undefined for text without a digit. */
export function telHref(phone: string): string | undefined {
  const number = phone.replace(/[^\d+]/g, '')
  return /\d/.test(number) ? `tel:${number}` : undefined
}

/** Per contact (id) the phone numbers that are filled in, with their label and their place in the call order (as in the box „Wichtig“; null = none). */
export const phonesByContact = (contacts: readonly ChildContactDto[]): Map<number, { label: string; number: string; position: number | null }[]> =>
  new Map(callPersons(contacts, { withBanned: true }).map(({ contact, phones }) => [
    contact.id, phones.map(({ phone, number, position }) => ({ label: de.children.fields[PHONE_FIELD[phone]], number, position })),
  ]))

type NamedContact = CallOrderContact & { name: string }
const nameOrThis = (contact: NamedContact): string => contact.name.trim() || de.children.thisPerson
/** „Mama“, „Mama und Papa“, „Mama, Papa und Oma“. */
const listed = (names: string[]): string => (names.length > 1 ? `${names.slice(0, -1).join(', ')} und ${names.at(-1)}` : names.join(''))

/**
 * „Oma wird vor Mama und Papa angerufen, weil dort „Anrufen als Nr.“ fehlt.“ (null = nobody is, see `calledBeforeParents`);
 * with `about` (the edited contact in the dialog) only when it is one of them. Without it (the saved record) a parent counts
 * only while none of their phones has a number: one left open on purpose („Mama – Arbeit“) would keep the hint there for good.
 */
export function beforeParentsText(contacts: readonly NamedContact[], about?: NamedContact): string | null {
  const found = calledBeforeParents(contacts)
  if (!found) return null
  const parents = about ? found.parents : found.parents.filter(entry => entry.phone === null)
  if (!parents.length || (about && !found.others.includes(about) && !parents.some(entry => entry.contact === about))) return null
  return de.children.calledBeforeParents(listed(found.others.map(nameOrThis)), found.others.length > 1,
    listed(parents.map(({ contact, phone }) => (phone === null ? nameOrThis(contact) : `${nameOrThis(contact)} – ${de.children.phoneNames[phone]}`))))
}

/**
 * What the dialog says about „Anrufen als Nr.“: per phone of the edited contact the other phones with the same number
 * („Nr. 2 ist schon vergeben: Papa – mobil.“, null = none; saving works anyway), and the number for the next phone at the end.
 */
export function callRankHints(
  edited: NamedContact, others: readonly NamedContact[],
): { taken: Record<CallPhone, string | null>; free: number | null } {
  const all = [...others, edited]
  const own = contactPhones(edited)
  const taken = (phone: CallPhone): string | null => {
    const rank = own.find(entry => entry.phone === phone)?.rank ?? null
    if (rank === null) return null
    const same = phonesWithRank(all, rank).filter(entry => entry.contact !== edited || entry.phone !== phone)
      .map(entry => `${nameOrThis(entry.contact)} – ${de.children.phoneNames[entry.phone]}`)
    return same.length ? de.children.callRankTaken(rank, same.join(', ')) : null
  }
  return { taken: Object.fromEntries(CALL_PHONES.map(phone => [phone, taken(phone)])) as Record<CallPhone, string | null>, free: nextRank(all) }
}

/** "zuletzt geändert von … am …", or null while the section is untouched. */
export function stampText(stamp: SectionStamp): string | null {
  if (!stamp.updatedAt) return null
  return de.children.lastChanged(stamp.updatedBy ?? de.children.unknownUser, formatDateTime(stamp.updatedAt))
}

/** „keine Angabe“ of „Geschlecht“ in the form (a select item cannot have an empty value); saved as null. */
export const NO_CHILD_GENDER = 'none'
export type ChildGenderField = ChildGender | typeof NO_CHILD_GENDER

/** The choices of „Geschlecht“ in the master data: Mädchen, Junge, keine Angabe. */
export const childGenderItems = (): { label: string; value: ChildGenderField }[] => [
  ...CHILD_GENDERS.map(gender => ({ label: CHILD_GENDER_LABELS[gender], value: gender })),
  { label: de.children.noSelection, value: NO_CHILD_GENDER },
]

/** „Geschlecht“ as the record shows it (a record from before the field: keine Angabe). */
export const childGenderText = (gender: ChildGender | null | undefined): string =>
  (gender ? CHILD_GENDER_LABELS[gender] : de.children.noSelection)

/** „keine Angabe“ of „Eltern sind“ in the form; saved as null. */
export const NO_PARENTS_STATUS = 'none'
export type ParentsStatusField = ParentsStatus | typeof NO_PARENTS_STATUS

/** The choices of „Eltern sind“: keine Angabe first, then verheiratet … verwitwet. */
export const parentsStatusItems = (): { label: string; value: ParentsStatusField }[] => [
  { label: de.children.noSelection, value: NO_PARENTS_STATUS },
  ...PARENTS_STATUSES.map(status => ({ label: PARENTS_STATUS_LABELS[status], value: status })),
]

/** „Eltern sind“ as the record and its printout show it. */
export const parentsStatusText = (status: ParentsStatus | null | undefined): string =>
  (status ? PARENTS_STATUS_LABELS[status] : de.children.noSelection)

/** Several texts in one line („deutsch, türkisch“); none: keine Angabe. */
export const joinedText = (...texts: (string | undefined)[]): string => texts.filter(Boolean).join(', ') || de.children.noSelection

/** „Mindestens ein Elternteil mit ausländischem Herkunftsland“ as the record and its printout show it. */
export const parentFromAbroadText = (value: boolean | null): string => {
  const choices = de.children.parentFromAbroadChoices
  return value === null ? choices.open : value ? choices.yes : choices.no
}

/** The details of a Bezugsperson that are filled in, with their label (none for a viewer who does not get them). */
export function contactDetailRows(contact: Partial<ChildContactDetails>): { label: string; value: string }[] {
  const f = de.children.fields
  return [
    { label: f.salutation, value: contact.salutation ?? '' }, { label: f.title, value: contact.title ?? '' },
    { label: f.address, value: contact.address ?? '' }, { label: f.birthDate, value: contact.birthDate ? formatDate(contact.birthDate) : '' },
    { label: f.nationality, value: contact.nationality ?? '' }, { label: f.denomination, value: contact.denomination ?? '' },
    { label: f.occupation, value: contact.occupation ?? '' },
  ].filter(row => row.value !== '')
}

/**
 * Whether the name of an existing Bezugsperson was changed by more than its spelling (case, spaces): it may be meant for
 * another person, who would take over everything entered for the first one.
 */
export function renamesContact(before: string, now: string): boolean {
  const plain = (name: string) => name.toLocaleLowerCase('de').replace(/\s+/g, '')
  return plain(before) !== '' && plain(now) !== '' && plain(before) !== plain(now)
}

/** An example value of an import column: cut when long, an IBAN only masked – in its own column and in any other. */
export function importExample(value: string, ibanColumn: boolean): string {
  const shown = value.trim() !== '' && (ibanColumn || ibanError(value) === null) ? maskIban(value) : value
  return shown.length > 40 ? `${shown.slice(0, 40)} …` : shown
}

/** An empty date field means "no date". */
export const orNull = (value: string): string | null => (value === '' ? null : value)

/** The upload limit of a document (30 MB, shared/domain/uploads.ts; the server enforces the same). */
export const MAX_DOCUMENT_BYTES = MAX_UPLOAD_BYTES

/** Where the file of a document is served; `download` asks for an attachment instead of showing it. */
export const documentFileUrl = (id: number, download = false): string => `/api/child-documents/${id}/file${download ? '?download=1' : ''}`

/** Where the file of a PDF observation („Beobachtungen“, badge „PDF“) is served; `download` as for a document. */
export const formPdfFileUrl = (id: number, download = false): string => `/api/child-form-pdfs/${id}/file${download ? '?download=1' : ''}`

/** "812 KB", "2,4 MB". */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toLocaleString('de-DE', { maximumFractionDigits: 1 })} MB`
}

/** Age at the planned start as text ("2 J. 3 M."); "–" without a start or when the child is not born yet at that day. */
export function ageAtStartText(birthDate: IsoDate, start: IsoDate | null): string {
  if (!start || start < birthDate) return de.children.noValue
  const { years, months } = ageOn(birthDate, start)
  return de.children.age(years, months)
}

/**
 * The master data form's fields as they would be saved, for the check for unsaved edits: the school start as the save
 * stores it, so an untouched prefill of „Ändern“ (still automatic) is no edit.
 */
export function masterFieldsJson(form: { schoolStartDate: string }, schoolStartPrefill: string): string {
  return JSON.stringify({ ...form, schoolStartDate: schoolStartToSave({ value: form.schoolStartDate, prefill: schoolStartPrefill }) })
}

/** Whether the master data form has unsaved edits: it is open and its fields differ from what it was filled with. */
export const masterFormDirty = (editing: boolean, fieldsJson: string, filledJson: string): boolean =>
  editing && fieldsJson !== filledJson
