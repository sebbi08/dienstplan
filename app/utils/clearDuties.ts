import { cellKey } from '#shared/domain/cells'
import { dutiesToClear } from '#shared/domain/clearDuties'
import type { IsoDate } from '#shared/domain/types'
import type { CellRef, EntryDto, MonthPlanDto } from '#shared/types/api'
import { shownEmployees } from '~/utils/groups'
import { busyCellKeys, isMarker } from '~/utils/helpOuts'

/** What „Nur Dienste löschen“ would remove: the cells to send, the number of duties and how many of them lie before today. */
export interface DutyClearing {
  cells: CellRef[]
  count: number
  past: number
}

/**
 * The duties in the cells as the plan shows them, by the server's rule (dutiesToClear; with `groupId` only those
 * counting for that group). Left out like the server does (server/services/entries.ts, clearDuties): a day planned
 * elsewhere (help-out marker, a helper's day in another plan) and a day shown as „abwesend“ (a private code the viewer
 * may not see: never touched, never counted).
 */
export function dutiesInCells(plan: MonthPlanDto, cells: CellRef[], today: IsoDate, groupId: number | null = null): DutyClearing {
  const byCell = new Map<string, EntryDto[]>()
  for (const entry of plan.entries) {
    const key = cellKey(entry.employeeId, entry.date)
    byCell.set(key, [...(byCell.get(key) ?? []), entry])
  }
  // The home group of the own staff (helpers have none here), as the server reads it.
  const homeGroups = new Map(plan.employees.map(employee => [employee.id, employee.helpFrom ? null : employee.groupId ?? null]))
  const busy = busyCellKeys(plan)
  const result: DutyClearing = { cells: [], count: 0, past: 0 }
  const seen = new Set<string>()
  for (const cell of cells) {
    const key = cellKey(cell.employeeId, cell.date)
    if (seen.has(key) || busy.has(key)) continue
    seen.add(key)
    const list = byCell.get(key) ?? []
    if (list.some(entry => isMarker(entry, plan.facilityId) || (entry.kind === 'code' && entry.codeKey === null))) continue
    const count = dutiesToClear(list, homeGroups.get(cell.employeeId) ?? null, groupId).length
    if (count === 0) continue
    result.cells.push({ employeeId: cell.employeeId, date: cell.date })
    result.count += count
    if (cell.date < today) result.past += count
  }
  return result
}

/**
 * Every cell of the shown month, for „Nur Dienste löschen“ without a selection: the columns the grid shows (the grid's
 * plan, without the persons taken out for a long absence) – with a chosen group its block, the Springer and the helpers
 * (shownEmployees); the server then removes only the duties counting for that group.
 */
export function monthCells(plan: MonthPlanDto, groupId: number | null): CellRef[] {
  return shownEmployees(plan, groupId).flatMap(employee => plan.days.map(day => ({ employeeId: employee.id, date: day.date })))
}
