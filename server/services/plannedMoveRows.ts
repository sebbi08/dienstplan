import { and, asc, eq, isNull, notInArray, or } from 'drizzle-orm'
import { leavingEndsMove, PLANNED_MOVE_ENDED, type PlannedMoveEnd } from '../../shared/domain/childMoves'
import { addDays } from '../../shared/domain/dates'
import type { IsoDate } from '../../shared/domain/types'
import type { Db } from '../db/client'
import { childPlannedMoves, children, facilities, groups } from '../db/schema'
import type { ChildRow } from '../lib/childRecord'

// The rows of the planned moves („Verschieben am …“): the one source for „the child counts here until / from“, read by the
// Belegung and what is built on it. No other service is imported, so all of them can use it (server/services/plannedMoves.ts
// plans and applies).

export type PlannedMoveRow = typeof childPlannedMoves.$inferSelect

/** A plan that is still to be done; one ended by a leaving is only a notice for the Träger (PLANNED_MOVE_ENDED). */
export const isLiveMove = or(isNull(childPlannedMoves.failure), notInArray(childPlannedMoves.failure, [...PLANNED_MOVE_ENDED]))

/**
 * The day from which the child counts in the new facility: the planned day, or after a refused try the day after that try
 * (the child is still in the old facility on it, and the next run tries again). The old facility counts it until the day
 * before, so the child counts exactly once on every day.
 */
export function effectiveMoveDay(row: Pick<PlannedMoveRow, 'date' | 'failedOn'>): IsoDate {
  return row.failedOn !== null && row.failedOn >= row.date ? addDays(row.failedOn, 1) : row.date
}

/** The children of the facility who are planned to move away, each with the first day in the new facility. */
export function outgoingMoveDays(db: Db, facilityId: number): Map<number, IsoDate> {
  const rows = db.select({ move: childPlannedMoves }).from(childPlannedMoves)
    .innerJoin(children, eq(children.id, childPlannedMoves.childId)).where(and(eq(children.facilityId, facilityId), isLiveMove)).all()
  return new Map(rows.map(({ move }) => [move.childId, effectiveMoveDay(move)]))
}

/** The planned move of each of the facility's children who has one, by child: the planned day itself and the last refused try. */
export function plannedMovesOf(db: Db, facilityId: number): Map<number, Pick<PlannedMoveRow, 'date' | 'failedOn'>> {
  return new Map(db.select({ childId: childPlannedMoves.childId, date: childPlannedMoves.date, failedOn: childPlannedMoves.failedOn })
    .from(childPlannedMoves).innerJoin(children, eq(children.id, childPlannedMoves.childId))
    .where(and(eq(children.facilityId, facilityId), isLiveMove)).all()
    .map(({ childId, ...move }) => [childId, move]))
}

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

/** The child has no planned move any more: it was moved, it became a Vormerkung, or the Träger deleted it. */
export function deletePlannedMove(db: Db, childId: number): boolean {
  return db.delete(childPlannedMoves).where(eq(childPlannedMoves.childId, childId)).run().changes > 0
}

/**
 * The child leaves on `leftOn`: a planned move that this ends (`leavingEndsMove`) is not deleted but kept as ended, for the
 * Träger to read. Taking the leaving back does not bring it back. Returns whether there was one (the caller logs it).
 */
export function endPlannedMoveAfter(db: Db, childId: number, leftOn: IsoDate, end: PlannedMoveEnd): boolean {
  const row = db.select().from(childPlannedMoves).where(and(eq(childPlannedMoves.childId, childId), isLiveMove)).get()
  if (!row || !leavingEndsMove(row, leftOn)) return false
  db.update(childPlannedMoves).set({ failure: end, failedOn: leftOn }).where(eq(childPlannedMoves.id, row.id)).run()
  return true
}
