import { cellKey, shownCellEntries, type ShownCellEntry } from '#shared/domain/cells'
import type { EntryDto, MonthPlanDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { pendingChangeText, releasedChangeText } from './changes'
import { busyCellKeys, isMarker } from './helpOuts'
import { longAbsenceCells } from './longAbsence'
import { parentalLeaveCells } from './parentalLeave'

/**
 * What one cell of the team plan shows – shared by the table (PlanGrid) and the phone's day list (PlanDayList), so both
 * show the same to the same viewer. The server has already masked what the viewer may not see („abwesend“, no note).
 */
export interface PlanCellContent {
  key: string
  /** A helper's day in another plan („belegt“; editors only, from plan.admin). */
  busy: boolean
  /** A help-out in another facility: one read-only marker with its times; the cell's entries are then not shown. */
  marker: { facility: string; lines: string[] } | null
  /** The entries as chips (shownCellEntries), with the group a duty counts for when not the home group. */
  entries: { entry: ShownCellEntry<EntryDto>; groupName: string | null }[]
  /** All stored entries of the cell (the table's colour, hours and hints read them). */
  cellEntries: EntryDto[]
  /** „Elternzeit“ / „abwesend“ of a full Elternzeit without an entry. */
  parentalLeave: string | null
  /** The long absence's reason or „abwesend“ on a day without an entry. */
  longAbsence: string | null
  /** Changed since an earlier release (every viewer gets plan.changes). */
  changed: boolean
  /** Changed in the draft, not yet released (plan editors only). */
  pending: boolean
  /** „Noch nicht freigegeben: … → …“ and one line per release that changed the cell. */
  changeText: string | undefined
}

/** A reader for the cells of a plan: the plan's lookups are built once, each cell is then cheap. */
export function planCellReader(plan: MonthPlanDto): (employeeId: number, date: string) => PlanCellContent {
  const byCell = new Map<string, EntryDto[]>()
  for (const entry of plan.entries) {
    const key = cellKey(entry.employeeId, entry.date)
    byCell.set(key, [...(byCell.get(key) ?? []), entry])
  }
  const groupNames = new Map(plan.groups.map(group => [group.id, group.name]))
  const homeGroups = new Map(plan.employees.map(employee => [employee.id, employee.groupId ?? null]))
  const parental = parentalLeaveCells(plan)
  const longAbsence = longAbsenceCells(plan)
  const busy = busyCellKeys(plan)
  const groupTag = (entry: EntryDto): string | null => (entry.groupId === null || entry.groupId === homeGroups.get(entry.employeeId)
    ? null
    : groupNames.get(entry.groupId) ?? null)

  return (employeeId, date) => {
    const key = cellKey(employeeId, date)
    const cellEntries = byCell.get(key) ?? []
    const markers = cellEntries.filter(entry => isMarker(entry, plan.facilityId))
    const marker = markers.length
      ? {
          facility: plan.facilityNames[markers[0]!.helpFacilityId!] ?? '?',
          lines: markers.map(entry => (entry.kind === 'break' ? de.plan.breakEntry(entry.label.slice(1, -1)) : entry.label)),
        }
      : null
    const pending = plan.admin?.pendingChanges[key]
    return {
      key,
      busy: busy.has(key),
      marker,
      // A Fortbildung on a Schließtag shows only its time, the Schließtag only as the cell colour (shownCellEntries).
      entries: marker ? [] : shownCellEntries(cellEntries).map(entry => ({ entry, groupName: groupTag(entry) })),
      cellEntries,
      parentalLeave: parental.get(key) ?? null,
      longAbsence: longAbsence.get(key) ?? null,
      changed: Boolean(plan.changes[key]),
      pending: Boolean(pending),
      changeText: [pendingChangeText(pending), releasedChangeText(plan.changes[key])].filter(Boolean).join('\n') || undefined,
    }
  }
}

/** The orange frame of a changed cell (dashed while not yet released); on screen only. */
export function changeMarkClass(item: { pending: boolean; changed: boolean }): string {
  if (item.pending) return 'outline-2 -outline-offset-2 outline-dashed outline-orange-500 print:outline-none'
  return item.changed ? 'outline-2 -outline-offset-2 outline-orange-400 print:outline-none' : ''
}

/**
 * What a chip says about „Volle Dauer anrechnen“ (PlanEntryChip: the plan, its print, the phone's day list, „Mein
 * Dienstplan“, the tablet): for a full-credit Fortbildung the day really credits in full (fullCreditCounts, set by
 * shownCellEntries with creditsFullDuration – not when Urlaub, Krank or a whole Büro day decides the day) the small line
 * „(volle Dauer)“ under its time – also on a Schließtag, where the cell shows the time only – and the tooltip lines:
 * „Fortbildung an einem Schließtag (volle Dauer)“ there, then what the mark does. Null/empty otherwise.
 */
export function chipCreditNotes(
  entry: { closureDayTraining?: true; fullCreditCounts?: true; leaveReturned?: true },
): { mark: string | null; titleLines: string[] } {
  // „Urlaubstag zurückgeben“: the Urlaub stays in the plan with the small line „(zurückgegeben)“.
  if (entry.leaveReturned) return { mark: de.plan.leaveReturned, titleLines: [de.plan.leaveReturnedHint] }
  const full = entry.fullCreditCounts === true
  const closure = entry.closureDayTraining ? de.plan.closureDayTraining + (full ? ` ${de.plan.fullCredit}` : '') : null
  return {
    mark: full ? de.plan.fullCredit : null,
    titleLines: [closure, full ? de.plan.fullCreditHint : null].filter((line): line is string => line !== null),
  }
}
