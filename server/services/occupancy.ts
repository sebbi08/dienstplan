import { ageLimitViolations } from '../../shared/domain/ageLimits'
import { leavingEndsMove } from '../../shared/domain/childMoves'
import { recordStart } from '../../shared/domain/children'
import { addDays, toIsoDate } from '../../shared/domain/dates'
import { kitaYearLabel, kitaYearMonths, kitaYearOf } from '../../shared/domain/kitaYear'
import { cellState, facilityCell, groupCell, type OccupancyCell } from '../../shared/domain/occupancy'
import type { IsoDate } from '../../shared/domain/types'
import type { AgeLimitCountDto, OccupancyCellDto, OccupancyDto, OccupancyNameDto, UpcomingSchoolChildDto } from '../../shared/types/api'
import type { Db } from '../db/client'
import { ServiceError } from '../lib/errors'
import { ageLimitChildren, facilityAgeRules } from './ageLimits'
import { contactForFacility, schoolNames } from './contacts'
import { facilityCapacity } from './facilities'
import { listGroups } from './groups'
import { plannedMovesOf } from './plannedMoveRows'
import { schoolDistrictMatcher } from './schoolDistricts'
import { activeSchoolChildren, isSchoolStartDue, occupancyChildren } from './schoolChildren'

/** The places of the groups together, only when every group has a number of places (null otherwise, and without groups). */
function groupsCapacity(groups: { capacity: number | null }[]): number | null {
  if (groups.length === 0 || groups.some(group => group.capacity === null)) return null
  return groups.reduce((sum, group) => sum + group.capacity!, 0)
}

/**
 * The Kita year `startYear` (September to August) by group and month; 400 invalid_year outside 2000 to 2100. The total
 * ("Summe") is compared with the facility's Höchstzahl Kinder when the Träger set one (it may be lower than the places
 * of the groups), else with the places of the groups together when every group has some.
 *
 * A child planned to move here is named without an id (its record is in the other facility) and with that facility in
 * `comesFrom`; `hideIncoming` (the tablet) counts it without its name and facility, like one with a Sperrvermerk.
 */
export function occupancyTable(
  db: Db, facilityId: number, startYear: number, options: { hideIncoming?: boolean } = {},
): OccupancyDto {
  if (!Number.isInteger(startYear) || startYear < 2000 || startYear > 2100) throw new ServiceError(400, 'invalid_year')
  const { children, names, origins, undated, inconsistent } = occupancyChildren(db, facilityId)
  const groups = listGroups(db, facilityId)
  const months = kitaYearMonths(startYear)

  const nameOf = (entry: { childId: number; from: string; to: string | null }): OccupancyNameDto => {
    const { childId, from, to } = entry
    const origin = origins[childId]
    if (origin === undefined) return { id: childId, name: names[childId] ?? '', from, to }
    return options.hideIncoming ? { id: null, name: '', from, to, comesFrom: '' } : { id: null, name: names[childId] ?? '', from, to, comesFrom: origin }
  }
  const toDto = (cell: OccupancyCell, capacity: number | null, ageViolations: AgeLimitCountDto[] = []): OccupancyCellDto => ({
    present: cell.present.map(nameOf),
    fresh: cell.fresh.map(nameOf),
    ...cellState(cell.present.length + cell.fresh.length, capacity),
    ageViolations,
  })

  // The groups' age limits exceeded, by group and month (`<groupId>:<year>-<month>`), in the rules' order.
  const rules = facilityAgeRules(db, facilityId)
  const exceeded = new Map<string, AgeLimitCountDto[]>()
  if (rules.length > 0) {
    for (const { groupId, rule, year, month, count } of ageLimitViolations(ageLimitChildren(db, facilityId, children), rules, months)) {
      const key = `${groupId}:${year}-${month}`
      exceeded.set(key, [...exceeded.get(key) ?? [], { fromYears: rule.fromYears, toYears: rule.toYears, maxChildren: rule.maxChildren, count }])
    }
  }

  const rows: OccupancyDto['rows'] = groups.map(group => ({
    groupId: group.id,
    name: group.name,
    capacity: group.capacity,
    cells: months.map(({ year, month }) =>
      toDto(groupCell(children, group.id, year, month), group.capacity, exceeded.get(`${group.id}:${year}-${month}`))),
  }))
  const ungrouped = months.map(({ year, month }) => toDto(groupCell(children, null, year, month), null))
  if (ungrouped.some(cell => cell.present.length > 0 || cell.fresh.length > 0)) {
    // The client labels this row ("ohne Gruppe"); the name stays empty.
    rows.push({ groupId: null, name: '', capacity: null, cells: ungrouped })
  }

  const facilityMaximum = facilityCapacity(db, facilityId)
  const totalCapacity = facilityMaximum ?? groupsCapacity(groups)
  return {
    year: startYear,
    label: kitaYearLabel(startYear),
    months,
    rows,
    total: {
      capacity: totalCapacity,
      fromFacility: facilityMaximum !== null,
      cells: months.map(({ year, month }) => toDto(facilityCell(children, year, month), totalCapacity)),
    },
    undated,
    inconsistent,
  }
}

/** The later of two days (`other` null: `day`). */
const laterDay = (day: IsoDate, other: IsoDate | null): IsoDate => (other !== null && other > day ? other : day)

/**
 * The list "Schulkinder zum 1.9.",by school start and name, whether or not the facility deregisters automatically.
 * Of the facility's active contract children without a leaving day it holds
 * - from 1 March on those whose school start comes up to the coming 1 September, each with the group for school
 *   children it is in on that day, if any (so a deferral or the change into such a group is entered in time), and
 * - always those whose school start is reached and who are not in such a group: somebody still has to decide about
 *   them (the automatic leaving takes them, apart from the children `schoolLeavers` leaves out on purpose).
 * A child in a group for school children leaves the list once its school start is reached: it stays for good.
 * `leaveOn` is the leaving day „abmelden“ enters: the day before the school start, or the record's first day when that
 * is later (a child that started after its school start, or was moved in since); leaveChild refuses a day before it.
 * `leavingEndsMove`: „abmelden“ ends a planned move to another facility; `withMoves` (the office) adds the day of one.
 */
export function upcomingSchoolChildren(
  db: Db, facilityId: number, today: IsoDate, options: { withMoves?: boolean } = {},
): UpcomingSchoolChildDto[] {
  // The 1 September after today; today's own is a school start that is reached.
  const comingYear = kitaYearOf(today) + 1
  const coming = toIsoDate(comingYear, 9, 1)
  const listsComing = today >= toIsoDate(comingYear, 3, 1)
  const listed = activeSchoolChildren(db, facilityId, today)
    .filter(child => isSchoolStartDue(child, today) || (listsComing && child.schoolStart > today && child.schoolStart <= coming))
  const schools = schoolNames(db, listed.map(({ row }) => row.futureSchoolContactId))
  const districtOf = schoolDistrictMatcher(db, facilityId)
  const moves = plannedMovesOf(db, facilityId)
  return listed
    // The children come ordered by name; the sort is stable.
    .sort((a, b) => a.schoolStart.localeCompare(b.schoolStart))
    .map(({ row, schoolStart, schoolGroup }) => {
      const leaveOn = laterDay(addDays(schoolStart, -1), recordStart(row))
      const move = moves.get(row.id)
      return {
        id: row.id,
        name: `${row.firstName} ${row.lastName}`,
        groupId: row.groupId,
        schoolStart,
        leaveOn,
        pendingSchoolGroup: schoolGroup?.name ?? null,
        futureSchool: row.futureSchoolContactId === null ? null : schools.get(row.futureSchoolContactId) ?? null,
        futureSchoolOutOfScope: row.futureSchoolContactId !== null && !contactForFacility(db, facilityId, row.futureSchoolContactId),
        schoolDistrict: districtOf(row),
        ...(move && options.withMoves && { movesOn: move.date }),
        ...(move && leavingEndsMove(move, leaveOn) && { leavingEndsMove: true as const }),
      }
    })
}
