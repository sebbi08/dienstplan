import { cellKey, shownCellEntries } from '#shared/domain/cells'
import { addDays, parseIsoDate } from '#shared/domain/dates'
import type { EntryDto, MonthPlanDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { planBlocks } from './groups'
import { busyCellKeys, isMarker } from './helpOuts'
import { longAbsenceCells } from './longAbsence'
import { dayHoursText } from './openingHours'
import { parentalLeaveCells } from './parentalLeave'
import { dayInfoLines } from './planCompact'

/**
 * The team plan on phones as a list of one day („Tagesliste“): who works that day, by group (the viewer's own group
 * first), each person with the cell's contents exactly as the table (PlanGrid) shows them to the same viewer – the server
 * masks what the viewer may not see („abwesend“), the list uses the same helpers for Elternzeit, long absences, help-outs
 * elsewhere and „belegt“.
 */

/** What a person's line shows: an entry chip (as in the table), a plain text, or a help-out elsewhere. */
export type DayListItem =
  | { kind: 'entry'; entry: EntryDto & { closureDayTraining?: true }; groupName: string | null }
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
}

export interface DayListGroup {
  key: string
  /** null without groups. */
  label: string | null
  /** The viewer's home group (shown first). */
  own: boolean
  /** The group's „anwesend“ count of the day (as the table's column); null for Springer, helpers and without groups. */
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
  groups: DayListGroup[]
}

/** The earliest start of a person's timed items (for the order within a group); null without one. */
function firstStart(cellEntries: EntryDto[]): number | null {
  const starts = cellEntries.filter(entry => entry.kind !== 'break' && entry.start !== null).map(entry => entry.start!)
  return starts.length ? Math.min(...starts) : null
}

export function planDayList(
  plan: MonthPlanDto, date: string, options: { groupId?: number | null; ownEmployeeId: number | null },
): DayList {
  const day = plan.days.find(candidate => candidate.date === date)
  if (!day) return { date, weekday: null, dayLabel: null, hours: null, info: [], groups: [] }
  const own = options.ownEmployeeId
  const ownGroup = plan.employees.find(employee => employee.id === own)?.groupId ?? null
  const groupNames = new Map(plan.groups.map(group => [group.id, group.name]))
  const homeGroups = new Map(plan.employees.map(employee => [employee.id, employee.groupId ?? null]))
  const parental = parentalLeaveCells(plan)
  const longAbsence = longAbsenceCells(plan)
  const busy = busyCellKeys(plan)
  const byEmployee = new Map<number, EntryDto[]>()
  for (const entry of plan.entries) {
    if (entry.date === date) byEmployee.set(entry.employeeId, [...(byEmployee.get(entry.employeeId) ?? []), entry])
  }

  const groups = planBlocks(plan, options.groupId ?? null).map((block): DayListGroup => {
    const people = block.employees.map((employee, index) => {
      const key = cellKey(employee.id, date)
      const cellEntries = byEmployee.get(employee.id) ?? []
      const markers = cellEntries.filter(entry => isMarker(entry, plan.facilityId))
      const items: DayListItem[] = []
      // The same order as a table cell: „belegt“, the help-out, Elternzeit, long absence, then the entries.
      if (busy.has(key)) items.push({ kind: 'text', text: de.plan.helperBusy })
      if (markers.length) {
        items.push({
          kind: 'marker', facility: plan.facilityNames[markers[0]!.helpFacilityId!] ?? '?',
          lines: markers.map(entry => (entry.kind === 'break' ? de.plan.breakEntry(entry.label.slice(1, -1)) : entry.label)),
        })
      }
      if (parental.has(key)) items.push({ kind: 'text', text: parental.get(key)! })
      if (longAbsence.has(key)) items.push({ kind: 'text', text: longAbsence.get(key)! })
      if (!markers.length) {
        for (const entry of shownCellEntries(cellEntries)) {
          const tagged = entry.groupId !== null && entry.groupId !== homeGroups.get(entry.employeeId)
          items.push({ kind: 'entry', entry, groupName: tagged ? groupNames.get(entry.groupId!) ?? null : null })
        }
      }
      const start = markers.length ? null : firstStart(cellEntries)
      return { person: { employeeId: employee.id, name: employee.name, own: employee.id === own, items, off: items.length === 0 }, start, index }
    })
    // Timed duties by their start, then the rest of the cells with something, then the free ones (each in the plan's order).
    const rank = (row: (typeof people)[number]) => (row.start !== null ? 0 : row.person.off ? 2 : 1)
    people.sort((a, b) => rank(a) - rank(b) || (a.start ?? 0) - (b.start ?? 0) || a.index - b.index)
    return {
      key: block.key, label: block.label, own: block.groupId !== null && block.groupId === ownGroup,
      present: block.groupId === null ? null : plan.attendance[block.groupId]?.[date] ?? 0,
      people: people.map(row => row.person),
    }
  })
  groups.sort((a, b) => Number(b.own) - Number(a.own))

  return {
    date,
    weekday: day.weekday,
    dayLabel: day.holidayKey ? de.holidays[day.holidayKey] : day.closureLabel,
    hours: dayHoursText(day.opening),
    info: dayInfoLines(day),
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
