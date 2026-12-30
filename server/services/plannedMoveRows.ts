import { and, asc, eq, gt, gte, or } from 'drizzle-orm'
import { addDays } from '../../shared/domain/dates'
import type { IsoDate } from '../../shared/domain/types'
import type { Db } from '../db/client'
import { childPlannedMoves, children, facilities, groups } from '../db/schema'
import type { ChildRow } from '../lib/childRecord'

// The rows of the planned moves („Verschieben am …“): the one source for „the child counts here until / from“, read by the
// Belegung and what is built on it. No other service is imported, so all of them can use it (server/services/plannedMoves.ts
// plans and applies).

export type PlannedMoveRow = typeof childPlannedMoves.$inferSelect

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
    .innerJoin(children, eq(children.id, childPlannedMoves.childId)).where(eq(children.facilityId, facilityId)).all()
  return new Map(rows.map(({ move }) => [move.childId, effectiveMoveDay(move)]))
}

/** The planned day itself of each of the facility's children with a planned move, for a list. */
export function plannedMoveDays(db: Db, facilityId: number): Map<number, IsoDate> {
  return new Map(db.select({ childId: childPlannedMoves.childId, date: childPlannedMoves.date }).from(childPlannedMoves)
    .innerJoin(children, eq(children.id, childPlannedMoves.childId)).where(eq(children.facilityId, facilityId)).all()
    .map(row => [row.childId, row.date]))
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
    .where(and(eq(childPlannedMoves.toFacilityId, facilityId), eq(children.admissionStatus, 'contract')))
    .orderBy(asc(childPlannedMoves.date), asc(children.lastName), asc(children.firstName), asc(children.id)).all()
    .map(({ child, move, group, fromFacility }) => ({
      child, move, day: effectiveMoveDay(move), group: group === null ? null : { id: group.id, name: group.name }, fromFacility,
    }))
}

/** The child has no planned move any more: it was moved, it became a Vormerkung, or the Träger deleted it. */
export function deletePlannedMove(db: Db, childId: number): boolean {
  return db.delete(childPlannedMoves).where(eq(childPlannedMoves.childId, childId)).run().changes > 0
}

/** The child leaves on `leftOn`: a planned move after that day (or one whose next try would be) is deleted. */
export function dropPlannedMoveAfter(db: Db, childId: number, leftOn: IsoDate): void {
  db.delete(childPlannedMoves).where(and(
    eq(childPlannedMoves.childId, childId), or(gt(childPlannedMoves.date, leftOn), gte(childPlannedMoves.failedOn, leftOn)),
  )).run()
}
