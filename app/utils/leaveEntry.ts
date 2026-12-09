import { addDays } from '#shared/domain/dates'
import type { LeaveEditResultDto, LeaveEntryResultDto } from '#shared/types/api'
import { de } from '~/locales/de'

/**
 * The toast after „Abwesenheit eintragen“ (`kind`: the kind inside a sentence, de.leaveEntry.kindNames). Something written
 * shows in green, with the kept absences if there are any. When nothing was written the toast is neutral: either the
 * period was already entered, or only kept absences remain.
 */
export function leaveEntryToast(result: LeaveEntryResultDto, kind: string): { title: string; color: 'success' | 'neutral' } {
  if (result.booked === 0 && result.reasonUpdated) return { title: de.specialLeave.reasonUpdated(result.reasonUpdated), color: 'success' }
  if (result.booked === 0) {
    return { title: result.keptAbsences ? de.leaveEntry.nothingKept(result.keptAbsences, kind) : de.leaveEntry.alreadyEntered, color: 'neutral' }
  }
  return {
    title: result.keptAbsences
      ? de.leaveEntry.bookedKept(result.booked, result.keptAbsences, kind)
      : de.leaveEntry.booked(result.booked, kind),
    color: 'success',
  }
}

/** „Ein Tag | Mehrere Tage“ above the dates of a leave form: one date „Am“, or „Von“ and „Bis“. */
export type DayMode = 'single' | 'range'
/** The dates of such a form: „Am“ (day) and „Von“/„Bis“; whatever the mode, all three are kept. */
export interface DayModeDates { day: string; from: string; to: string }

/** The switch's items (Nuxt UI radio group), „Ein Tag“ first. */
export const dayModeItems = (['single', 'range'] as const).map(mode => ({ label: de.dayMode[mode], value: mode }))

/** The period sent: „Ein Tag“ from = to = the day „Am“; „Mehrere Tage“ Von and Bis as typed. */
export function rangeFor(mode: DayMode, dates: DayModeDates): { from: string; to: string } {
  return mode === 'single' ? { from: dates.day, to: dates.day } : { from: dates.from, to: dates.to }
}

/**
 * The dates after switching to `mode`: to „Ein Tag“ the day „Am“ becomes Von; back to „Mehrere Tage“ Von and Bis both
 * become that day (empty stays empty).
 */
export function switchDayMode(mode: DayMode, dates: DayModeDates): DayModeDates {
  return mode === 'single' ? { ...dates, day: dates.from } : { day: dates.day, from: dates.day, to: dates.day }
}

/** The mode a stored period opens in (Bearbeiten): „Ein Tag“ when it is a single day. */
export function dayModeOf(from: string, to: string): DayMode {
  return from === to ? 'single' : 'range'
}

/**
 * The toast after „Bearbeiten“ (`kind`: the new kind inside a sentence): green when something was written or freed,
 * neutral when nothing changed.
 */
export function leaveEditToast(result: LeaveEditResultDto, kind: string): { title: string; color: 'success' | 'neutral' } {
  if (result.booked === 0 && result.freed === 0 && !result.reasonUpdated) {
    return { title: de.leaveEntry.editUnchanged(result.keptAbsences, kind), color: 'neutral' }
  }
  const saved = de.leaveEntry.editSaved(result.booked, result.freed, result.keptAbsences, kind)
  return { title: result.reasonUpdated ? `${saved} ${de.specialLeave.reasonUpdated(result.reasonUpdated)}` : saved, color: 'success' }
}

/** A listed period as „Bearbeiten“ changes it. */
interface Period { from: string; to: string; kind: string }

/**
 * Whether the change drops days before today from the old period (they are empty afterwards and may count as minus
 * hours): the old period's past part does not lie inside the new period of the same kind. A change of the kind alone
 * drops nothing (the days get the new kind).
 */
export function editDropsPastDays(old: Period, next: Period, today: string): boolean {
  if (old.from >= today) return false
  const lastPast = old.to < today ? old.to : addDays(today, -1)
  return old.from < next.from || lastPast > next.to
}

/** The question before saving a change that drops past days (null: no question, save right away). */
export function leaveEditQuestion(old: Period, next: Period, kind: string, today: string, format: (date: string) => string): string | null {
  return editDropsPastDays(old, next, today) ? de.leaveEntry.editPastConfirm(kind, format(old.from), format(old.to)) : null
}

/** The question before removing a period: one with days before today warns that empty past days count as minus hours. */
export function leaveRemovalQuestion(kind: string, from: string, to: string, today: string, format: (date: string) => string): string {
  return from < today
    ? de.leaveEntry.removePastConfirm(kind, format(from), format(to))
    : de.leaveEntry.removeConfirm(kind, format(from), format(to))
}
