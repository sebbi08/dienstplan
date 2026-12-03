import { cellKey } from '#shared/domain/cells'
import { isClearableDuty } from '#shared/domain/clearDuties'
import type { IsoDate } from '#shared/domain/types'
import type { CellRef, EntryDto, MonthPlanDto } from '#shared/types/api'
import { busyCellKeys, isMarker } from '~/utils/helpOuts'

/** What „Nur Dienste löschen“ would remove: the cells to send, the number of duties and how many of them lie before today. */
export interface DutyClearing {
  cells: CellRef[]
  count: number
  past: number
}

/**
 * The duties (isClearableDuty) in the cells as the plan shows them. Left out like the server does (server/services/
 * entries.ts, clearDuties): a day planned elsewhere (help-out marker, a helper's day in another plan) and a day shown as
 * „abwesend“ (a private code the viewer may not see: never touched, never counted).
 */
export function dutiesInCells(plan: MonthPlanDto, cells: CellRef[], today: IsoDate): DutyClearing {
  const byCell = new Map<string, EntryDto[]>()
  for (const entry of plan.entries) {
    const key = cellKey(entry.employeeId, entry.date)
    byCell.set(key, [...(byCell.get(key) ?? []), entry])
  }
  const busy = busyCellKeys(plan)
  const result: DutyClearing = { cells: [], count: 0, past: 0 }
  const seen = new Set<string>()
  for (const cell of cells) {
    const key = cellKey(cell.employeeId, cell.date)
    if (seen.has(key) || busy.has(key)) continue
    seen.add(key)
    const list = byCell.get(key) ?? []
    if (list.some(entry => isMarker(entry, plan.facilityId) || (entry.kind === 'code' && entry.codeKey === null))) continue
    const count = list.filter(isClearableDuty).length
    if (count === 0) continue
    result.cells.push({ employeeId: cell.employeeId, date: cell.date })
    result.count += count
    if (cell.date < today) result.past += count
  }
  return result
}

/**
 * Every cell of the shown month, for „Nur Dienste löschen“ without a selection: all columns of the plan as given (the
 * grid's plan, without the persons taken out for a long absence); with a chosen group only its members (not the
 * Springer or the helpers shown beside them, whose duties do not belong to the group).
 */
export function monthCells(plan: MonthPlanDto, groupId: number | null): CellRef[] {
  const people = groupId === null ? plan.employees : plan.employees.filter(employee => !employee.helpFrom && employee.groupId === groupId)
  return people.flatMap(employee => plan.days.map(day => ({ employeeId: employee.id, date: day.date })))
}
