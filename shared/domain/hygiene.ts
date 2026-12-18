import { addDays, daysInMonth, isoWeekNumber, parseIsoDate, toIsoDate, weekStart } from './dates'
import { HYGIENE_IDLE_MINUTES } from './tablet'
import type { IsoDate } from './types'

export { HYGIENE_IDLE_MINUTES }

/**
 * Hygieneplan (approved 2026-12-17): per facility its Bereiche (Gruppe, Küche …) with their tasks, each with a
 * Häufigkeit. At the tablet a person of its list ticks a task as done with name and PIN (server/services/hygiene.ts);
 * the office sees the month like the facility's paper form (one row per task, one column per day) and prints it. One
 * list for all groups of the facility (user decision), no list per group.
 */

/** How often a task is due; „nach Bedarf“ (also „nach Benutzung“) is never open and may be ticked any number of times. */
export const HYGIENE_FREQUENCIES = ['daily', 'weekly', 'monthly', 'quarterly', 'halfYearly', 'asNeeded'] as const
export type HygieneFrequency = typeof HYGIENE_FREQUENCIES[number]

export function isHygieneFrequency(value: unknown): value is HygieneFrequency {
  return typeof value === 'string' && (HYGIENE_FREQUENCIES as readonly string[]).includes(value)
}

/** The longest name of a Bereich and text of a task (the paper form's longest task has about 130 characters). */
export const HYGIENE_AREA_NAME_MAX = 60
export const HYGIENE_TASK_TEXT_MAX = 300

/** However much it is used: this many minutes after the PIN the server wants the PIN again. */
export const HYGIENE_SESSION_MAX_MINUTES = 15

/** A task's text as stored: trimmed, line breaks and runs of spaces as one space. */
export function normalizeHygieneText(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/** A calendar period of a task: the day, the week (Monday to Sunday), the month, the quarter, the half-year. */
export interface HygienePeriod {
  from: IsoDate
  to: IsoDate
}

function monthEnd(year: number, month: number): IsoDate {
  return toIsoDate(year, month, daysInMonth(year, month))
}

/** The period of `date` a task of the frequency is due once in; null for „nach Bedarf“ (never due). */
export function hygienePeriod(frequency: HygieneFrequency, date: IsoDate): HygienePeriod | null {
  const { year, month } = parseIsoDate(date)
  switch (frequency) {
    case 'daily': return { from: date, to: date }
    case 'weekly': {
      const from = weekStart(date)
      return { from, to: addDays(from, 6) }
    }
    case 'monthly': return { from: toIsoDate(year, month, 1), to: monthEnd(year, month) }
    case 'quarterly': {
      const first = month - ((month - 1) % 3)
      return { from: toIsoDate(year, first, 1), to: monthEnd(year, first + 2) }
    }
    case 'halfYearly': {
      const first = month <= 6 ? 1 : 7
      return { from: toIsoDate(year, first, 1), to: monthEnd(year, first + 5) }
    }
    case 'asNeeded': return null
  }
}

/**
 * The periods of a task that touch the days `from`..`to` (inclusive), each whole (a week may start in the month
 * before); none for „nach Bedarf“.
 */
export function hygienePeriodsBetween(frequency: HygieneFrequency, from: IsoDate, to: IsoDate): HygienePeriod[] {
  const periods: HygienePeriod[] = []
  let day = from
  while (day <= to) {
    const period = hygienePeriod(frequency, day)
    if (!period) return []
    periods.push(period)
    day = addDays(period.to, 1)
  }
  return periods
}

/**
 * The days to load ticks for when looking at `from`..`to`: from the earliest start to the latest end of the periods of
 * every frequency that touch them. The widest is not always the half-year: a week (Monday to Sunday) may reach across
 * 30 June / 1 July and 31 December / 1 January.
 */
export function hygieneWidestRange(from: IsoDate, to: IsoDate): HygienePeriod {
  let first = from
  let last = to
  for (const frequency of HYGIENE_FREQUENCIES) {
    const start = hygienePeriod(frequency, from)
    const end = hygienePeriod(frequency, to)
    if (start && start.from < first) first = start.from
    if (end && end.to > last) last = end.to
  }
  return { from: first, to: last }
}

/**
 * Whether a task is „offen“ in a period: due (not „nach Bedarf“), the period has begun by `today`, and none of the days
 * it was done on lies in it.
 */
export function hygieneOpen(period: HygienePeriod, doneOn: readonly IsoDate[], today: IsoDate): boolean {
  return period.from <= today && !doneOn.some(date => date >= period.from && date <= period.to)
}

/**
 * The periods of a task touching `from`..`to` that the month overview marks „offen“: only tasks due once per week or
 * longer (a daily task is never marked: nobody cleans on a closed day), begun by `today`, without a tick in them, and
 * - not ended before `created`, the day the task was made (the running week of a new task is „offen“, the weeks before
 *   are not),
 * - not begun before `keptFrom`, the oldest day whose ticks the Löschfrist keeps (an older period may have lost its
 *   ticks),
 * - not closed on every day up to `today` (`closed`: weekend, holiday, Schließzeit – a week of the Christmas closure
 *   is not „offen“).
 */
export function hygieneOpenPeriods(
  frequency: HygieneFrequency, from: IsoDate, to: IsoDate, doneOn: readonly IsoDate[], today: IsoDate,
  options: { created: IsoDate; keptFrom: IsoDate; closed: (date: IsoDate) => boolean },
): HygienePeriod[] {
  if (frequency === 'daily' || frequency === 'asNeeded') return []
  return hygienePeriodsBetween(frequency, from, to).filter((period) => {
    if (period.to < options.created || period.from < options.keptFrom || !hygieneOpen(period, doneOn, today)) return false
    for (let day = period.from; day <= period.to && day <= today; day = addDays(day, 1)) {
      if (!options.closed(day)) return true
    }
    return false
  })
}

const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember']

/** A period as the month overview names it: „KW 3“, „Januar“, „1. Quartal“, „2. Halbjahr“, a day „5.1.“. */
export function hygienePeriodLabel(frequency: HygieneFrequency, period: HygienePeriod): string {
  const { month, day } = parseIsoDate(period.from)
  switch (frequency) {
    case 'weekly': return `KW ${isoWeekNumber(period.from)}`
    case 'monthly': return MONTHS[month - 1]!
    case 'quarterly': return `${Math.floor((month - 1) / 3) + 1}. Quartal`
    case 'halfYearly': return `${month <= 6 ? 1 : 2}. Halbjahr`
    default: return `${day}.${month}.`
  }
}

/**
 * The Kürzel shown for who ticked a task: the employee's own Kürzel when one is set, else the initials of the name
 * („Anna Berg“ → „A.B.“, „Anna-Lena Berg“ → „A.L.B.“).
 */
export function hygieneShort(name: string, shortName = ''): string {
  const own = shortName.trim()
  if (own) return own
  const parts = name.split(/[\s-]+/).map(part => part.trim()).filter(Boolean)
  return parts.map(part => `${part[0]!.toUpperCase()}.`).join('')
}

/** One task of the default plan. */
export interface HygieneDefaultTask {
  text: string
  frequency: HygieneFrequency
}

/**
 * What every facility starts with (server/services/hygiene.ts seedHygienePlan, once per facility): the two Bereiche
 * and tasks of the facility's paper form (Excel „Hygieneplan“, sheets „Gruppe“ and „Küche“), in its order. The texts
 * as written there, with the line breaks as spaces; „Vierteljährlich und nach Bedarf“ counts as vierteljährlich,
 * „nach Benutzung“ as nach Bedarf.
 */
export const DEFAULT_HYGIENE_PLAN: readonly { name: string; tasks: readonly HygieneDefaultTask[] }[] = [
  {
    name: 'Gruppe',
    tasks: [
      { text: 'Lichtschalter und Klingeln desinfizieren', frequency: 'daily' },
      { text: 'Türgriffe desinfizieren', frequency: 'daily' },
      { text: 'Geländer desinfizieren', frequency: 'daily' },
      { text: 'Sitzbänke Garderobe desinfizieren', frequency: 'daily' },
      { text: 'Sitzbänke Gruppenraum desinfizieren', frequency: 'daily' },
      { text: 'Fenstergriffe desinfizieren', frequency: 'daily' },
      { text: 'Möbelgriffe desinfizieren', frequency: 'daily' },
      { text: 'Tageswäsche waschen', frequency: 'daily' },
      {
        text: 'Hygieneartikel auffüllen (Seife, Desinfektionsmittel, Müllbeutel, Feuchttücher, Taschentücher, Handschuhe, Toilettenpapier)',
        frequency: 'daily',
      },
      { text: 'Tische und Stühle desinfizieren', frequency: 'daily' },
      { text: 'Gruppentüren desinfizieren', frequency: 'weekly' },
      { text: 'Schuhschrank', frequency: 'weekly' },
      { text: 'Decken und Kissen waschen', frequency: 'weekly' },
      { text: 'Decken beziehen', frequency: 'weekly' },
      { text: 'Spieleschrank unten auswischen', frequency: 'weekly' },
      { text: 'Staub wischen', frequency: 'weekly' },
      { text: 'Büro Mobiliar abwischen', frequency: 'weekly' },
      { text: 'Bilderleiste Flur abwischen', frequency: 'weekly' },
      { text: 'Desinfektionsspender Eingang reinigen', frequency: 'weekly' },
      { text: 'Schranktüren desinfizieren', frequency: 'weekly' },
      { text: 'Heizkörper', frequency: 'monthly' },
      { text: 'Spielzeug und Schubladen reinigen', frequency: 'monthly' },
      { text: 'Fenster putzen', frequency: 'quarterly' },
      { text: 'Turnmobiliar abwischen', frequency: 'quarterly' },
    ],
  },
  {
    name: 'Küche',
    tasks: [
      { text: 'Spülbecken reinigen', frequency: 'daily' },
      { text: 'Abfluss Spülbecken', frequency: 'daily' },
      { text: 'Türgriffe', frequency: 'daily' },
      { text: 'Lichtschalter', frequency: 'daily' },
      { text: 'Möbelgriffe', frequency: 'daily' },
      { text: 'Fenstergriffe', frequency: 'daily' },
      { text: 'Mülleimerschränke auswischen und desinfizieren', frequency: 'daily' },
      { text: 'Essensbehälter spülen', frequency: 'daily' },
      { text: 'Essenswagen reinigen (mit Reifen)', frequency: 'daily' },
      { text: 'Küchenzeile', frequency: 'daily' },
      { text: 'Dunstabzugshaube', frequency: 'weekly' },
      { text: 'Lebensmittel nach Ablaufdatum kontrollieren', frequency: 'weekly' },
      { text: 'Geschirrspülersieb reinigen', frequency: 'weekly' },
      { text: 'Schranktüren abwischen', frequency: 'weekly' },
      { text: 'Lebensmittelschränke auswischen', frequency: 'monthly' },
      { text: 'Gefrierschrank auswischen', frequency: 'halfYearly' },
      { text: 'Fenster putzen', frequency: 'quarterly' },
      { text: 'Schubladen und Fächer auswischen', frequency: 'quarterly' },
      { text: 'Herd', frequency: 'asNeeded' },
      { text: 'Mikrowelle', frequency: 'asNeeded' },
      { text: 'Backofen', frequency: 'asNeeded' },
      { text: 'Dunstabzugshaube', frequency: 'asNeeded' },
    ],
  },
]
