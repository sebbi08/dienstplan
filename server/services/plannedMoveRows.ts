import { and, asc, eq, isNull, notInArray, or } from 'drizzle-orm'
import { PLANNED_MOVE_ENDED, type PlannedMoveEnd } from '../../shared/domain/childMoves'
import { addDays } from '../../shared/domain/dates'
import type { IsoDate } from '../../shared/domain/types'
import type { Db } from '../db/client'
import { childPlannedMoves, children, facilities, groups } from '../db/schema'
import type { PlannedMoveTargetDto } from '../../shared/types/api'
import type { ChildRow } from '../lib/childRecord'

// The rows of the planned moves („Verschieben am …“): the one source for „the child counts here until / from“, read by the
// Belegung and what is built on it. No other service is imported, so all of them can use it (server/services/plannedMoves.ts
// plans and applies).

export type PlannedMoveRow = typeof childPlannedMoves.$inferSelect

/** A plan that is still to be done; an ended one is only a notice for the Träger (PLANNED_MOVE_ENDED). */
export const isLiveMove = or(isNull(childPlannedMoves.failure), notInArray(childPlannedMoves.failure, [...PLANNED_MOVE_ENDED]))

/**
 * The day from which the child counts in the new facility: the planned day, or after a refused try the day after that try
 * (the child is still in the old facility on it, and the next run tries again). The old facility counts it until the day
 * before, so the child counts exactly once on every day.
 */
export function effectiveMoveDay(row: Pick<PlannedMoveRow, 'date' | 'failedOn'>): IsoDate {
  return row.failedOn !== null && row.failedOn >= row.date ? addDays(row.failedOn, 1) : row.date
}

/** The planned move of each of the facility's children who has one, by child: the planned day itself and the last refused try. */
export function plannedMovesOf(db: Db, facilityId: number): Map<number, Pick<PlannedMoveRow, 'date' | 'failedOn'>> {
  return new Map(db.select({ childId: childPlannedMoves.childId, date: childPlannedMoves.date, failedOn: childPlannedMoves.failedOn })
    .from(childPlannedMoves).innerJoin(children, eq(children.id, childPlannedMoves.childId))
    .where(and(eq(children.facilityId, facilityId), isLiveMove)).all()
    .map(({ childId, ...move }) => [childId, move]))
}

/** Every planned move still to be done, by child: the day, the facility's name and whether the last try was refused. */
export function plannedMoveTargets(db: Db): Map<number, PlannedMoveTargetDto> {
  return new Map(db.select({ childId: childPlannedMoves.childId, date: childPlannedMoves.date, facilityName: facilities.name, failure: childPlannedMoves.failure })
    .from(childPlannedMoves).innerJoin(facilities, eq(facilities.id, childPlannedMoves.toFacilityId)).where(isLiveMove).all()
    .map(({ childId, failure, ...move }) => [childId, { ...move, ...(failure !== null && { failed: true as const }) }]))
}

/** The Zugriffsprotokoll of a deleted record: the planned move that goes with it. */
export const lostMoveDetail = (move: PlannedMoveTargetDto) =>
  `geplantes Verschieben am ${move.date.split('-').reverse().join('.')} nach ${move.facilityName} entfällt`

export interface IncomingMove {
  child: ChildRow
  move: PlannedMoveRow
  /** The first day in this facility (see `effectiveMoveDay`). */
  day: IsoDate
  /** The chosen group as the move would set it: none once it is for school children (see `assertMoveGroup`). */
  group: { id: number; name: string } | null
  fromFacility: string
}

/** The contract children who are planned to move into the facility, by day and name. */
export function incomingMoves(db: Db, facilityId: number): IncomingMove[] {
  return db.select({ child: children, move: childPlannedMoves, group: groups, fromFacility: facilities.name }).from(childPlannedMoves)
    .innerJoin(children, eq(children.id, childPlannedMoves.childId))
    .innerJoin(facilities, eq(facilities.id, children.facilityId))
    .leftJoin(groups, and(eq(groups.id, childPlannedMoves.toGroupId), eq(groups.facilityId, facilityId), eq(groups.forSchoolChildren, false)))
    .where(and(eq(childPlannedMoves.toFacilityId, facilityId), eq(children.admissionStatus, 'contract'), isLiveMove))
    .orderBy(asc(childPlannedMoves.date), asc(children.lastName), asc(children.firstName), asc(children.id)).all()
    .map(({ child, move, group, fromFacility }) => ({
      child, move, day: effectiveMoveDay(move), group: group === null ? null : { id: group.id, name: group.name }, fromFacility,
    }))
}

/** The child has no planned move any more: it was moved, or the Träger deleted it. */
export function deletePlannedMove(db: Db, childId: number): boolean {
  return db.delete(childPlannedMoves).where(eq(childPlannedMoves.childId, childId)).run().changes > 0
}

/**
 * Ends the child's planned move for `end` as of `day` (see PLANNED_MOVE_ENDED): not deleted but kept as ended, for the
 * Träger to read. Returns whether there was one (the caller logs it).
 */
export function endPlannedMove(db: Db, childId: number, end: Exclude<PlannedMoveEnd, 'ended_left'>, day: IsoDate): boolean {
  return db.update(childPlannedMoves).set({ failure: end, failedOn: day })
    .where(and(eq(childPlannedMoves.childId, childId), isLiveMove)).run().changes > 0
}
