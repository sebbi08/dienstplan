import type { ChildVisibility } from '../types/api'
import { daysInMonth, parseIsoDate, toIsoDate } from './dates'
import type { IsoDate } from './types'

export type ChildStatus = 'planned' | 'active' | 'archived'

/** Vormerkung (no contract yet) or a child with a contract. */
export type AdmissionStatus = 'waitlist' | 'contract'

/**
 * „Geschlecht“ in the child's master data (user decision 2026-12-28): Mädchen or Junge; null = keine Angabe (the default,
 * also for every record from before the field). The Betreuungskosten-Bescheinigung names the child by it.
 */
export const CHILD_GENDERS = ['girl', 'boy'] as const
export type ChildGender = typeof CHILD_GENDERS[number]
export const CHILD_GENDER_LABELS: Record<ChildGender, string> = { girl: 'Mädchen', boy: 'Junge' }

/**
 * „Eltern sind“ in the child's master data (user decision 2026-12-29); null = keine Angabe. Only information: it decides
 * nothing (custody and pick-up stay with the Bezugspersonen).
 */
export const PARENTS_STATUSES = ['married', 'cohabiting', 'separated', 'divorced', 'single_parent', 'widowed'] as const
export type ParentsStatus = typeof PARENTS_STATUSES[number]
export const PARENTS_STATUS_LABELS: Record<ParentsStatus, string> = {
  married: 'verheiratet', cohabiting: 'zusammenlebend', separated: 'getrennt lebend', divorced: 'geschieden',
  single_parent: 'alleinerziehend', widowed: 'verwitwet',
}

/** „Familie“: more siblings than this are a typing error. */
export const SIBLINGS_MAX = 30

/**
 * The Staatsangehörigkeiten as they are stored: trimmed, without the same one twice; a second one without a first
 * becomes the first.
 */
export function normalizedNationalities(first: string, second: string): { nationality: string; secondNationality: string } {
  const [nationality, secondNationality] = distinctPair(first, second)
  return { nationality, secondNationality }
}

/** The Familiensprachen as they are stored, by the same rule. */
export function normalizedLanguages(first: string, second: string): { familyLanguage: string; secondFamilyLanguage: string } {
  const [familyLanguage, secondFamilyLanguage] = distinctPair(first, second)
  return { familyLanguage, secondFamilyLanguage }
}

function distinctPair(first: string, second: string): [string, string] {
  const [a, b] = [first.trim(), second.trim()]
  if (a === '') return [b, '']
  return [a, a.toLowerCase() === b.toLowerCase() ? '' : b]
}

/**
 * A waitlist child is always planned. Otherwise archived the day after leaving; active from the entry day on; planned
 * with no or a future entry date.
 */
export function childStatus(
  child: { admissionStatus: AdmissionStatus; entryDate: IsoDate | null; leftOn: IsoDate | null }, today: IsoDate,
): ChildStatus {
  if (child.admissionStatus === 'waitlist') return 'planned'
  if (child.leftOn !== null && today > child.leftOn) return 'archived'
  if (child.entryDate !== null && child.entryDate <= today) return 'active'
  return 'planned'
}

/**
 * The first day of a child's record in its facility: the entry day, or the move day of a record moved in later
 * (`facilitySince`, when that is after the entry day); null without an entry day. A leaving day before it is refused.
 */
export function recordStart(child: { entryDate: IsoDate | null; facilitySince: IsoDate | null }): IsoDate | null {
  if (child.entryDate === null) return null
  return child.facilitySince !== null && child.facilitySince > child.entryDate ? child.facilitySince : child.entryDate
}

/**
 * The record's stay in its facility is empty: it left before its first day (recordStart). A child moved away before
 * it started, or a record moved on again on the day it was moved in (correcting a move into the wrong facility). Such
 * a record counts nowhere and is shown without a period; its leaving day still keys the purge.
 */
export function neverStarted(child: { entryDate: IsoDate | null; facilitySince: IsoDate | null; leftOn: IsoDate | null }): boolean {
  const start = recordStart(child)
  return child.leftOn !== null && start !== null && child.leftOn < start
}

/**
 * Whether the facility's tablet switches hide the child from this viewer (spec §5.1): a planned waitlist child while
 * the waitlist is off, a planned contract child (no entry date or a future one) while future contracts are off. Other
 * active and archived children are never hidden; `null` (managers) sees every child. A Sperrvermerk (Art. 18 DSGVO)
 * hides nothing: whoever looks after the child keeps reading its record (contacts, pick-up persons, health), only
 * changes are refused (loadEditableChild, server/middleware/restrictions.ts).
 */
export function hiddenFromViewer(
  child: { admissionStatus: AdmissionStatus; entryDate: IsoDate | null; leftOn: IsoDate | null },
  visibility: ChildVisibility | null, today: IsoDate,
): boolean {
  if (visibility === null) return false
  if (childStatus(child, today) !== 'planned') return false
  return child.admissionStatus === 'waitlist' ? !visibility.waitlist : !visibility.futureContracts
}

/** The same calendar day `year` of the given year; 29 February falls on 28 February in non-leap years. */
function inYear(date: IsoDate, year: number): IsoDate {
  const { month, day } = parseIsoDate(date)
  return toIsoDate(year, month, Math.min(day, daysInMonth(year, month)))
}

/** Day from which a record is purged: the leaving day plus whole years. */
export function purgeDate(leftOn: IsoDate, years: number): IsoDate {
  return inYear(leftOn, parseIsoDate(leftOn).year + years)
}

/**
 * Accident reports of a child are kept at least this many years after the accident (DGUV Vorschrift 1 § 24 Abs. 6:
 * first-aid records 5 years; DGUV Information 202-089 for Kitas: „fünf Jahre (besser 10 Jahre)“).
 */
export const CHILD_ACCIDENT_RETENTION_YEARS = 5

/**
 * Day from which a child's record (with its accident reports) may be deleted: purgeDate, but not before the newest
 * accident report (`lastAccident`, its accident day; null = none) is CHILD_ACCIDENT_RETENTION_YEARS old.
 */
export function childPurgeDate(leftOn: IsoDate, years: number, lastAccident: IsoDate | null): IsoDate {
  const record = purgeDate(leftOn, years)
  if (lastAccident === null) return record
  const accident = purgeDate(lastAccident, CHILD_ACCIDENT_RETENTION_YEARS)
  return accident > record ? accident : record
}

/**
 * Completed years and months on a day (a month counts once its day of month is reached). A birth day the month does
 * not have (29-31) counts on the month's last day, so a 29 February child turns a year older on 28 February in
 * non-leap years, as `nextBirthday` says.
 */
export function ageOn(birthDate: IsoDate, date: IsoDate): { years: number; months: number } {
  const birth = parseIsoDate(birthDate)
  const on = parseIsoDate(date)
  let total = (on.year - birth.year) * 12 + (on.month - birth.month)
  if (on.day < Math.min(birth.day, daysInMonth(on.year, on.month))) total -= 1
  return { years: Math.floor(total / 12), months: total % 12 }
}

/** The next birthday on or after today (today counts) and the age turned; 29 February becomes 28 February in non-leap years. */
export function nextBirthday(birthDate: IsoDate, today: IsoDate): { date: IsoDate; turns: number } {
  const birthYear = parseIsoDate(birthDate).year
  let year = parseIsoDate(today).year
  let date = inYear(birthDate, year)
  if (date < today) {
    year += 1
    date = inYear(birthDate, year)
  }
  return { date, turns: year - birthYear }
}
