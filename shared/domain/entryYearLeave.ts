import { parseIsoDate, toIsoDate } from './dates'
import { fullEmploymentMonths, statutoryMinimumLeave } from './statutoryLeave'
import { roundTvoedLeave } from './tvoed'
import type { IsoDate } from './types'

/** The entitlement of the entry year as the create form offers it (entryYearLeave). */
export interface EntryYearLeave {
  /** The year of the entry day. */
  year: number
  /** The yearly value it was computed from. */
  perYear: number
  /** Full months of employment in that year, counted from the entry day (1.12.–31.12. = 1, from 1 January = 12). */
  months: number
  /** yearly × months ÷ 12, rounded as the TVöD suggestion (a rest of at least half a day up, a smaller one dropped). */
  proRata: number
  /** The statutory minimum of the year (statutoryMinimumLeave, `inYear`: waiting period and § 5 BUrlG twelfths). */
  statutory: number
  /** The value for the entry year: the pro rata days, at least the statutory minimum, at most the yearly value. */
  days: number
  /** What decided: 'full' = the yearly value (nothing to split), 'proRata' or 'statutory'. */
  basis: 'full' | 'proRata' | 'statutory'
}

/**
 * The leave of the year someone joins in, from the yearly entitlement typed when creating them: the pro rata share of
 * the full months from the entry day on (counted as the statutory helper counts them), never below the statutory minimum
 * of that year and never above the yearly value. Only a suggestion for the create form; the server stores what is sent.
 */
export function entryYearLeave(perYear: number, entryDay: IsoDate, workdaysPerWeek: number, severeDisability = false): EntryYearLeave {
  const year = parseIsoDate(entryDay).year
  const months = fullEmploymentMonths(entryDay, toIsoDate(year, 12, 31))
  const proRata = months >= 12 ? perYear : roundTvoedLeave((perYear * months) / 12)
  const statutory = statutoryMinimumLeave({ workdaysPerWeek, year, employedFrom: entryDay, severeDisability }).inYear
  const days = Math.min(perYear, Math.max(proRata, statutory))
  const basis = days === perYear ? 'full' : days > proRata ? 'statutory' : 'proRata'
  return { year, perYear, months, proRata, statutory, days, basis }
}
