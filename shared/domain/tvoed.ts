import { addDays, isValidIsoDate, parseIsoDate, toIsoDate } from './dates'
import type { IsoDate } from './types'

/** Job titles of the social and educational service (TVöD SuE) used in a Kita; 'other' = free text. */
export const JOB_KEYS = [
  'childcare_worker', 'social_assistant', 'educator', 'educator_complex', 'curative_educator',
  'social_pedagogue', 'deputy_head', 'head', 'other',
] as const
export type JobKey = (typeof JOB_KEYS)[number]

/** The pay groups of the TVöD SuE table (S 10 left it on 01.05.2026; S 5 and S 6 are not in it either). */
export const PAY_GROUPS = [
  'S 2', 'S 3', 'S 4', 'S 7', 'S 8a', 'S 8b', 'S 9', 'S 11a', 'S 11b',
  'S 12', 'S 13', 'S 14', 'S 15', 'S 16', 'S 17', 'S 18',
] as const
export type PayGroup = (typeof PAY_GROUPS)[number]

/**
 * Pay groups that are no longer in the table but may still be stored for an employee: shown as stored („S 10 (nicht
 * mehr in der Tabelle)“) and kept on saving until the Träger picks another one; never offered for a new choice.
 */
export const LEGACY_PAY_GROUPS = ['S 10'] as const
export type LegacyPayGroup = (typeof LEGACY_PAY_GROUPS)[number]
/** What an employee's pay group may hold: one of the table, or an old one still stored. */
export type StoredPayGroup = PayGroup | LegacyPayGroup

export function isLegacyPayGroup(value: string | null): value is LegacyPayGroup {
  return (LEGACY_PAY_GROUPS as readonly string[]).includes(value ?? '')
}

/** A pay group may be saved: none, one of the table, or an old one that is the one stored already (kept unchanged). */
export function isAllowedPayGroup(value: string | null, stored: string | null): boolean {
  if (value === null || (PAY_GROUPS as readonly string[]).includes(value)) return true
  return isLegacyPayGroup(value) && value === stored
}

/**
 * Leave days per year for a 5-day week under the TVöD: 30, from 2027 on 31 (Tarifeinigung TVöD of 06.04.2025). Offered
 * as a suggestion only, whether or not the facility works under the TVöD („in Anlehnung“ is common).
 */
export function tvoedLeaveDaysPerYear(year: number): number {
  return year >= 2027 ? 31 : 30
}

/**
 * The TVöD leave suggestion for a full year and `workdaysPerWeek` working days: the days of a 5-day week converted to
 * the working days (§ 26 Abs. 1 TVöD); a remaining fraction of at least half a day is rounded up, a smaller one dropped.
 */
export function tvoedLeaveDays(year: number, workdaysPerWeek: number): number {
  return roundTvoedLeave(tvoedLeaveDaysPerYear(year) * workdaysPerWeek / 5)
}

/** Leave days rounded as the TVöD suggestion: a remaining fraction of at least half a day up, a smaller one dropped. */
export function roundTvoedLeave(days: number): number {
  const exact = Math.round(days * 1e6) / 1e6
  const whole = Math.floor(exact)
  return exact - whole >= 0.5 ? whole + 1 : whole
}

/**
 * Usual pay group per job title, offered as a suggestion only (the actual grouping depends on the tasks and,
 * for the management, on the size of the facility; it must be checked).
 */
export const SUGGESTED_PAY_GROUP: Record<JobKey, PayGroup | null> = {
  childcare_worker: 'S 3', social_assistant: 'S 3', educator: 'S 8a', educator_complex: 'S 8b',
  curative_educator: 'S 8a', social_pedagogue: 'S 11b', deputy_head: null, head: null, other: null,
}

/**
 * Years of service after which levels 2 to 6 are reached: TVöD SuE since 01.10.2024 (all S pay groups, as the general
 * TVöD-VKA): 1, +2, +3, +4, +5 years. Until 30.09.2024 it was 1, +3, +4, +4, +5.
 */
const LEVEL_AFTER_YEARS = [1, 3, 6, 10, 15]

function addYears(date: IsoDate, years: number): IsoDate {
  const { year, month, day } = parseIsoDate(date)
  // 29 February moves to 1 March in years without it.
  const target = toIsoDate(year + years, month, 1)
  return addDays(target, day - 1)
}

/** Level 1–6 by years of service since `since`, and when the next level is due (null at level 6). */
export function levelBySeniority(since: IsoDate, today: IsoDate): { level: number; nextLevel: number | null; nextOn: IsoDate | null } {
  const reached = LEVEL_AFTER_YEARS.filter(years => addYears(since, years) <= today).length
  const level = 1 + reached
  const next = LEVEL_AFTER_YEARS[reached]
  return next === undefined ? { level, nextLevel: null, nextOn: null } : { level, nextLevel: level + 1, nextOn: addYears(since, next) }
}

/**
 * The day the level years start (the `since` of levelBySeniority and nextLevelStep). Training or studies in the facility
 * (until `trainingUntil`) give no level years: they start the day after. When the recognition year counts as level 1,
 * they start one year earlier (the first year after the training is then level 2), but never before the employment.
 * Without a training end, or with one before the employment start, they start with the employment.
 */
export function levelStart(employedSince: IsoDate, trainingUntil: IsoDate | null, recognitionYearCounts: boolean): IsoDate {
  if (trainingUntil === null || trainingUntil < employedSince) return employedSince
  const after = addDays(trainingUntil, 1)
  if (!recognitionYearCounts) return after
  const { year, month, day } = parseIsoDate(after)
  // A year back from 29 February is 28 February, so that day already reaches level 2.
  const yearBefore = toIsoDate(year - 1, month, month === 2 && day === 29 ? 28 : day)
  return yearBefore < employedSince ? employedSince : yearBefore
}

/** The contract fields that decide when the level years start. */
export interface LevelYearsContract {
  employedSince: IsoDate | null
  trainingUntil: IsoDate | null
  recognitionYearCounts: boolean
  levelOneSince: IsoDate | null
}

/**
 * The day the level years of a contract start: „Stufe 1 beginnt am“ when it is entered (e.g. full-time work during the
 * studies, or credited time before the employment; training end and recognition year then have no say), otherwise
 * levelStart. Null without either date.
 */
export function levelYearsStart(contract: LevelYearsContract): IsoDate | null {
  if (contract.levelOneSince !== null) return contract.levelOneSince
  return contract.employedSince === null ? null : levelStart(contract.employedSince, contract.trainingUntil, contract.recognitionYearCounts)
}

/**
 * „Ausbildung/Studium hier bis“ and „Stufe 1 beginnt am“ are plausible: a real ISO date from 01.01.1970 up to a year
 * after `today` (checked by the server, and by the contract form before it asks about the recognition year).
 */
export function isPlausibleTrainingUntil(date: string, today: IsoDate): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !isValidIsoDate(date)) return false
  // A year ahead by the calendar; for 29 February the string compare still ends on 28 February of the next year.
  const latest = `${parseIsoDate(today).year + 1}${today.slice(4)}`
  return date >= '1970-01-01' && date <= latest
}

/** Completed years and months between `since` and `today` (0 when `since` lies in the future). */
export function seniority(since: IsoDate, today: IsoDate): { years: number; months: number } {
  if (since > today) return { years: 0, months: 0 }
  const from = parseIsoDate(since)
  const to = parseIsoDate(today)
  let months = (to.year - from.year) * 12 + (to.month - from.month)
  if (to.day < from.day) months -= 1
  return { years: Math.floor(months / 12), months: months % 12 }
}

/** Days before a level step from which it is announced. */
export const LEVEL_UP_NOTICE_DAYS = 30

/** The next level step after `payLevel` and the day it is reached (null at level 6 or without a level), however far away. */
export function nextLevelStep(since: IsoDate, payLevel: number | null): { level: number; on: IsoDate } | null {
  if (payLevel === null || payLevel >= 6) return null
  return { level: payLevel + 1, on: addYears(since, LEVEL_AFTER_YEARS[payLevel - 1]!) }
}

/** overdue: the day has passed; soon: within LEVEL_UP_NOTICE_DAYS (the day itself included); later: further away. */
export type LevelStepState = 'later' | 'soon' | 'overdue'

export function levelStepState(on: IsoDate, today: IsoDate): LevelStepState {
  if (on < today) return 'overdue'
  return on <= addDays(today, LEVEL_UP_NOTICE_DAYS) ? 'soon' : 'later'
}
