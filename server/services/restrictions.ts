import { and, eq } from 'drizzle-orm'
import { RESTRICTION_REASON_MAX, restrictionOf, type RestrictionDto } from '../../shared/domain/restriction'
import type { IsoDate } from '../../shared/domain/types'
import type { SessionUser } from '../../shared/types/api'
import type { Db } from '../db/client'
import { children, employees } from '../db/schema'
import { ServiceError } from '../lib/errors'
import { mayChangeRestricted } from '../lib/restriction'
import { actorName } from './warningAcks'

/** „Verarbeitung einschränken“: on with a reason, or off. */
export interface RestrictionInput {
  restricted: boolean
  reason: string
}

/** What happened, for the access log's detail. */
export type RestrictionChange = 'gesetzt' | 'geändert' | 'aufgehoben' | null

type Marked = { restrictedOn: string | null; restrictedReason: string; restrictedBy: string }

/**
 * The new columns of a Sperrvermerk: on needs a reason (400 restriction_reason_required, at most RESTRICTION_REASON_MAX
 * characters: 400 restriction_reason_too_long); its day stays when only the reason changes; off clears all three.
 */
function nextMark(row: Marked, input: RestrictionInput, by: string, today: IsoDate): { values: Marked; change: RestrictionChange } {
  if (!input.restricted) {
    return { values: { restrictedOn: null, restrictedReason: '', restrictedBy: '' }, change: row.restrictedOn === null ? null : 'aufgehoben' }
  }
  const reason = input.reason.trim()
  if (reason === '') throw new ServiceError(400, 'restriction_reason_required')
  if (reason.length > RESTRICTION_REASON_MAX) throw new ServiceError(400, 'restriction_reason_too_long')
  if (row.restrictedOn !== null) {
    return {
      values: { restrictedOn: row.restrictedOn, restrictedReason: reason, restrictedBy: by },
      change: reason === row.restrictedReason ? null : 'geändert',
    }
  }
  return { values: { restrictedOn: today, restrictedReason: reason, restrictedBy: by }, change: 'gesetzt' }
}

function assertProvider(actor: SessionUser): void {
  if (!mayChangeRestricted(actor.permissions)) throw new ServiceError(403, 'forbidden')
}

/**
 * The Träger sets, changes or lifts the Sperrvermerk of a child record of the facility (also an archived one; 404
 * child_not_found otherwise). Answers the mark as stored and what changed.
 */
export function setChildRestriction(
  db: Db, actor: SessionUser, facilityId: number, childId: number, input: RestrictionInput, today: IsoDate,
): { restriction: RestrictionDto | null; change: RestrictionChange } {
  assertProvider(actor)
  const row = db.select().from(children).where(and(eq(children.id, childId), eq(children.facilityId, facilityId))).get()
  if (!row) throw new ServiceError(404, 'child_not_found')
  const { values, change } = nextMark(row, input, actorName(db, actor), today)
  db.update(children).set(values).where(eq(children.id, childId)).run()
  return { restriction: restrictionOf(values), change }
}

/** The same for a personnel file of the facility (404 employee_not_found otherwise). */
export function setEmployeeRestriction(
  db: Db, actor: SessionUser, facilityId: number, employeeId: number, input: RestrictionInput, today: IsoDate,
): { restriction: RestrictionDto | null; change: RestrictionChange } {
  assertProvider(actor)
  const row = db.select().from(employees).where(and(eq(employees.id, employeeId), eq(employees.facilityId, facilityId))).get()
  if (!row) throw new ServiceError(404, 'employee_not_found')
  const { values, change } = nextMark(row, input, actorName(db, actor), today)
  db.update(employees).set(values).where(eq(employees.id, employeeId)).run()
  return { restriction: restrictionOf(values), change }
}

/** Whether the child or employee carries a Sperrvermerk (false when there is no such row). */
export function isRestricted(db: Db, kind: 'child' | 'employee', id: number): boolean {
  const table = kind === 'child' ? children : employees
  const row = db.select({ on: table.restrictedOn }).from(table).where(eq(table.id, id)).get()
  return row !== undefined && row.on !== null
}
