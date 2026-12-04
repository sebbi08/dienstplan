// The label texts are imported relative so a test can load this file.
import { de } from '../locales/de'
import type { IsoDate } from '../../shared/domain/types'
import type { MyLeaveHint, MyPlanDayDto } from '../../shared/types/api'

/**
 * „Mein Dienstplan“ on phones: in the current month „Heute“ comes first (with the stamping), then tomorrow and the days
 * after it; the days before today sit behind „frühere Tage (n)“. Another month keeps every day in order (no „Heute“,
 * nothing aside).
 */
export interface MyPlanSplit<T> {
  past: T[]
  today: T | null
  upcoming: T[]
}

export function splitMyPlanDays<T extends { date: string }>(days: T[], today: IsoDate): MyPlanSplit<T> {
  const index = days.findIndex(day => day.date === today)
  if (index < 0) return { past: [], today: null, upcoming: days }
  return { past: days.slice(0, index), today: days[index]!, upcoming: days.slice(index + 1) }
}

/** One line of the phone's day list: a day (card or slim line), or a free weekend as one slim line „Sa/So frei“. */
export type MyPlanLine<T> = { kind: 'day'; day: T } | { kind: 'weekend'; days: [T, T] }

/** A weekend day with nothing on it and nothing to name (no holiday, closure, Elternzeit, absence or leave hint). */
function plainFreeWeekendDay(day: MyPlanDayDto, isCompact: (day: MyPlanDayDto) => boolean): boolean {
  return day.isWeekend && isCompact(day) && day.holidayKey === null && day.closureLabel === null
    && !day.parentalLeave && !day.longAbsence && !day.leaveHint
}

/**
 * The days as lines: a free Saturday directly followed by a free Sunday (plainFreeWeekendDay) become one line; every
 * other day stays its own (`isCompact` decides card or slim line where it is drawn).
 */
export function myPlanLines<T extends MyPlanDayDto>(days: T[], isCompact: (day: T) => boolean): MyPlanLine<T>[] {
  const compact = isCompact as (day: MyPlanDayDto) => boolean
  const lines: MyPlanLine<T>[] = []
  for (let index = 0; index < days.length; index++) {
    const day = days[index]!
    const next = days[index + 1]
    if (day.weekday === 5 && next?.weekday === 6 && plainFreeWeekendDay(day, compact) && plainFreeWeekendDay(next, compact)) {
      lines.push({ kind: 'weekend', days: [day, next] })
      index++
    }
    else {
      lines.push({ kind: 'day', day })
    }
  }
  return lines
}

/** „Urlaub beantragt“, „ÜF genehmigt – wird noch eingetragen“ … */
export function leaveHintText(hint: MyLeaveHint): string {
  return de.myPlan.leaveHint[hint.status][hint.kind]
}
