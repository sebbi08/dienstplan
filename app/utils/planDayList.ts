import { noteKey, type ShownCellEntry } from '#shared/domain/cells'
import { addDays, parseIsoDate } from '#shared/domain/dates'
import type { EntryDto, MonthPlanDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { pendingChangeText, releasedChangeText } from './changes'
import { planBlocks } from './groups'
import { dayHoursText } from './openingHours'
import { type PlanCellContent, planCellReader } from './planCells'
import { dayInfoLines } from './planCompact'

/**
 * The team plan on phones as a list of one day („Tagesliste“): who works that day, by group (the viewer's own group
 * first), each person with the cell's contents exactly as the table (PlanGrid) shows them to the same viewer – both read
 * the cell through planCellReader (planCells.ts); the server masks what the viewer may not see („abwesend“).
 */

/** What a person's line shows: an entry chip (as in the table), a plain text, or a help-out elsewhere. */
export type DayListItem =
  | { kind: 'entry'; entry: ShownCellEntry<EntryDto>; groupName: string | null }
  | { kind: 'text'; text: string }
  | { kind: 'marker'; facility: string; lines: string[] }

export interface DayListPerson {
  employeeId: number
  name: string
  /** The viewer. */
  own: boolean
  items: DayListItem[]
  /** Nothing in the cell: the line is greyed („frei“). */
  off: boolean
  /** The table's orange frame: changed since an earlier release / (editors) changed in the draft. */
  changed: boolean
  pending: boolean
  /** What changed („Freigabe … : vorher → jetzt“) – the table's tooltip, written out on phones. */
  changeText: string | undefined
}

export interface DayListGroup {
  key: string
  /** null without groups. */
  label: string | null
  /** The viewer's home group (shown first). */
  own: boolean
  /**
   * The group's „anwesend“ count of the day as the table's column shows it: null for Springer, helpers and without
   * groups, and on a free day (weekend, holiday, Schließtag) nobody works – the table leaves that cell empty too.
   */
  present: number | null
  people: DayListPerson[]
}

export interface DayList {
  date: string
  weekday: number | null
  /** Holiday or Schließtag of the day. */
  dayLabel: string | null
  /** The facility's opening hours of the day. */
  hours: string | null
  /** Info 1, the appointments, the automatic events, Info 2 (as the Info columns hold them). */
  info: string[]
  /** Info 1 or Info 2 changed (the table frames the Info cell): the box gets the frame, the text says what changed. */
  infoChange: { changed: boolean; pending: boolean; text: string | undefined }
  groups: DayListGroup[]
}

/** The items of a person's line, in a table cell's order: „belegt“, the help-out, Elternzeit, long absence, the entries. */
export function dayListItems(cell: PlanCellContent): DayListItem[] {
  return [
    ...(cell.busy ? [{ kind: 'text' as const, text: de.plan.helperBusy }] : []),
    ...(cell.marker ? [{ kind: 'marker' as const, ...cell.marker }] : []),
    ...(cell.parentalLeave ? [{ kind: 'text' as const, text: cell.parentalLeave }] : []),
    ...(cell.longAbsence ? [{ kind: 'text' as const, text: cell.longAbsence }] : []),
    ...cell.entries.map(({ entry, groupName }) => ({ kind: 'entry' as const, entry, groupName })),
  ]
}

/** The earliest start of a person's timed items (for the order within a group); null without one. */
function firstStart(cell: PlanCellContent): number | null {
  const starts = cell.marker ? [] : cell.cellEntries.filter(entry => entry.kind !== 'break' && entry.start !== null).map(entry => entry.start!)
  return starts.length ? Math.min(...starts) : null
}

export function planDayList(
  plan: MonthPlanDto, date: string, options: { groupId?: number | null; ownEmployeeId: number | null },
): DayList {
  const day = plan.days.find(candidate => candidate.date === date)
  if (!day) return { date, weekday: null, dayLabel: null, hours: null, info: [], infoChange: { changed: false, pending: false, text: undefined }, groups: [] }
  const own = options.ownEmployeeId
  const ownGroup = plan.employees.find(employee => employee.id === own)?.groupId ?? null
  const read = planCellReader(plan)
  const freeDay = day.isWeekend || Boolean(day.holidayKey) || Boolean(day.closureLabel)

  const groups = planBlocks(plan, options.groupId ?? null).map((block): DayListGroup => {
    const people = block.employees.map((employee, index) => {
      const cell = read(employee.id, date)
      const items = dayListItems(cell)
      return {
        person: {
          employeeId: employee.id, name: employee.name, own: employee.id === own, items, off: items.length === 0,
          changed: cell.changed, pending: cell.pending, changeText: cell.changeText,
        },
        start: firstStart(cell),
        index,
      }
    })
    // Timed duties by their start, then the rest of the cells with something, then the free ones (each in the plan's order).
    const rank = (row: (typeof people)[number]) => (row.start !== null ? 0 : row.person.off ? 2 : 1)
    people.sort((a, b) => rank(a) - rank(b) || (a.start ?? 0) - (b.start ?? 0) || a.index - b.index)
    const count = block.groupId === null ? null : plan.attendance[block.groupId]?.[date] ?? 0
    return {
      key: block.key, label: block.label, own: block.groupId !== null && block.groupId === ownGroup,
      present: count === 0 && freeDay ? null : count,
      people: people.map(row => row.person),
    }
  })
  groups.sort((a, b) => Number(b.own) - Number(a.own))

  const noteKeys = [noteKey('info1', date), noteKey('info2', date)]
  const infoChange = {
    changed: noteKeys.some(key => Boolean(plan.changes[key])),
    pending: noteKeys.some(key => Boolean(plan.admin?.pendingChanges[key])),
    text: noteKeys.flatMap(key => [pendingChangeText(plan.admin?.pendingChanges[key]), releasedChangeText(plan.changes[key])])
      .filter(Boolean).join('\n') || undefined,
  }

  return {
    date,
    weekday: day.weekday,
    dayLabel: day.holidayKey ? de.holidays[day.holidayKey] : day.closureLabel,
    hours: dayHoursText(day.opening),
    info: dayInfoLines(day),
    infoChange,
    groups,
  }
}

/** The day before or after `date`; at a month's end the first or last day of the neighbouring month. */
export function dayStep(date: string, delta: 1 | -1): { year: number; month: number; date: string } {
  const next = addDays(date, delta)
  const { year, month } = parseIsoDate(next)
  return { year, month, date: next }
}

/** A finished touch move: clearly sideways to the left = next day (1), to the right = previous day (-1), else 0. */
export function swipeStep(dx: number, dy: number): 1 | -1 | 0 {
  if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5) return 0
  return dx < 0 ? 1 : -1
}

/**
 * A touch starting this close to the screen's left or right edge is the browser's back/forward gesture (iOS Safari), not a
 * day change: it is ignored.
 */
export function startsAtScreenEdge(x: number, screenWidth: number, edge = 24): boolean {
  return x < edge || x > screenWidth - edge
}

export type PlanView = 'list' | 'table'

/** On a phone: the chosen view, else the list for readers and the table for plan editors. */
export function planViewMode(stored: string | null, editor: boolean): PlanView {
  if (stored === 'list' || stored === 'table') return stored
  return editor ? 'table' : 'list'
}

const VIEW_KEY = 'dienstplan.planPhoneView'

/** „Tagesliste / Tabelle“, remembered per device (storage may be unavailable or throw: then nothing is kept). */
export function readPlanView(): PlanView | null {
  try {
    const value = localStorage.getItem(VIEW_KEY)
    return value === 'list' || value === 'table' ? value : null
  }
  catch {
    return null
  }
}

export function writePlanView(view: PlanView): void {
  try {
    localStorage.setItem(VIEW_KEY, view)
  }
  catch {
    // Not remembered; the toggle still works on this page.
  }
}
