// The chips of the day's numbers: the attendance list's summary line and „Kinder heute“ („Nur Kinderzahlen“) show the
// same ones (ChildrenCountChips). The texts are imported relative so a test can load this file.
import { formatTime } from '#shared/domain/time'
import { de } from '../locales/de'

export type CountChipTone = 'present' | 'notYet' | 'absent' | 'gone' | 'meal'

export interface CountChip {
  key: string
  value: number
  label: string
  /** The meal's time ("12:30 Uhr") when asked for, else null. */
  hint: string | null
  tone: CountChipTone
  /** A 0: shown in grey, still readable. */
  dim: boolean
  /** What a screen reader says: "Da: 12", "Mittagessen 12:30 Uhr: 10". */
  ariaLabel: string
}

export interface CountChipGroups {
  attendance: CountChip[]
  meals: CountChip[]
}

export interface CountChipCounts {
  present: number
  notYet: number
  absent: number
  gone: number
}

export interface CountChipMeal {
  name: string
  /** Minutes after midnight. */
  time: number
  count: number
}

function chip(key: string, value: number, label: string, tone: CountChipTone, hint: string | null = null): CountChip {
  const t = de.attendance.countChips
  return { key, value, label, hint, tone, dim: value === 0, ariaLabel: t.item(hint ? `${label} ${hint}` : label, value) }
}

/**
 * The two groups of chips: „Anwesenheit“ – Da, Noch nicht da, Abwesend and Abgeholt (only once a child was picked up,
 * unless `alwaysShowGone`) – and „Essen“, every meal of the day by time (with its time if `withTimes`). The numbers are
 * the counts as given; nothing is counted here.
 */
export function countChipGroups(
  counts: CountChipCounts, meals: CountChipMeal[], options: { alwaysShowGone?: boolean; withTimes?: boolean } = {},
): CountChipGroups {
  const t = de.attendance.countChips
  return {
    attendance: [
      chip('present', counts.present, t.present, 'present'),
      chip('notYet', counts.notYet, t.notYet, 'notYet'),
      chip('absent', counts.absent, t.absent, 'absent'),
      ...(counts.gone || options.alwaysShowGone ? [chip('gone', counts.gone, t.gone, 'gone')] : []),
    ],
    meals: [...meals].sort((a, b) => a.time - b.time).map(meal => chip(
      `meal:${meal.name}:${meal.time}`, meal.count, meal.name, 'meal', options.withTimes ? t.time(formatTime(meal.time)) : null,
    )),
  }
}

/** A chip's colours by tone (as the badges: soft background, dark text, a ring); a 0 is grey whatever its tone. */
const TONE_CLASS: Record<CountChipTone, string> = {
  present: 'bg-green-50 text-green-900 ring-green-300',
  notYet: 'bg-gray-100 text-gray-900 ring-gray-300',
  absent: 'bg-amber-50 text-amber-900 ring-amber-300',
  gone: 'bg-sky-50 text-sky-900 ring-sky-300',
  meal: 'bg-white text-gray-900 ring-gray-300',
}
const DIM_CLASS = 'bg-white text-gray-500 ring-gray-200'

export function countChipClass(chip: Pick<CountChip, 'tone' | 'dim'>): string {
  return chip.dim ? DIM_CLASS : TONE_CLASS[chip.tone]
}
