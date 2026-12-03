import type { EntryYearLeave } from '#shared/domain/entryYearLeave'
import type { IsoDate } from '#shared/domain/types'

/**
 * „Davon im Eintrittsjahr“ in the create form: a value typed by hand, kept for the entry day it was typed for. A change of
 * „gültig ab“ (and so of the year) drops it, so the field never keeps a value meant for another date; a change of the
 * yearly value keeps it. `days` is what the number field holds (an emptied field gives '').
 */
export interface EntryYearHandEdit {
  days: unknown
  entryDay: string
}

const validDays = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100

/** Only a partial entry year gets the field (from 1 January, or when it comes to the yearly value, there is one value). */
export function entryYearFieldShown(leave: EntryYearLeave | null): leave is EntryYearLeave {
  return leave !== null && leave.basis !== 'full'
}

/** Whether the hand edit counts for the current „gültig ab“. */
export function entryYearEditApplies(edit: EntryYearHandEdit | null, entryDay: IsoDate): edit is EntryYearHandEdit {
  return edit !== null && edit.entryDay === entryDay
}

/** What the field shows: the hand edit for this entry day, else the computed value (null while there is none). */
export function entryYearFieldValue(leave: EntryYearLeave | null, edit: EntryYearHandEdit | null, entryDay: IsoDate): unknown {
  return entryYearEditApplies(edit, entryDay) ? edit.days : leave?.days ?? null
}

/**
 * What goes to the server as entryYearVacationDays: nothing without a partial entry year (one row, as before); the hand
 * value when it is a valid number of days (0–100, also above the yearly value), else the computed value.
 */
export function entryYearDaysToSend(leave: EntryYearLeave | null, edit: EntryYearHandEdit | null, entryDay: IsoDate): number | undefined {
  if (!entryYearFieldShown(leave)) return undefined
  const value = entryYearFieldValue(leave, edit, entryDay)
  return validDays(value) ? value : leave.days
}
