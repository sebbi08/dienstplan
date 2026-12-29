import { eq } from 'drizzle-orm'
import { PARENTS_STATUSES, SIBLINGS_MAX } from '../../shared/domain/children'
import type { IsoDate } from '../../shared/domain/types'
import type { ChildFamilyInput } from '../../shared/types/api'
import type { Db } from '../db/client'
import { children } from '../db/schema'
import { loadEditableChild, sectionStamp, type ChildRow } from '../lib/childRecord'
import { seesRestrictedMaster, type ChildActor } from '../lib/childViewer'
import { ServiceError } from '../lib/errors'

/** The section „Familie“ as stored; sent only to those who see the restricted data (`getChild`). */
export function familyOf(row: ChildRow): ChildFamilyInput {
  return {
    parentsStatus: row.parentsStatus, siblingsTotal: row.siblingsTotal, siblingsHere: row.siblingsHere,
    parentFromAbroad: row.parentFromAbroad, familyNote: row.familyNote,
  }
}

function checkedCount(value: number | null): number | null {
  if (value !== null && (!Number.isInteger(value) || value < 0 || value > SIBLINGS_MAX)) throw new ServiceError(400, 'child_siblings_invalid')
  return value
}

/**
 * Saves the section „Familie“ (left out = as stored); only for Leitung and Träger in the office (403 forbidden for
 * everyone else, whatever the value). It is only information: it changes neither custody nor who may pick up.
 */
export function updateChildFamily(
  db: Db, actor: ChildActor, facilityId: number, id: number, input: Partial<ChildFamilyInput>, today: IsoDate, now: Date = new Date(),
): void {
  if (!seesRestrictedMaster(actor)) throw new ServiceError(403, 'forbidden')
  const row = loadEditableChild(db, actor, facilityId, id, today, now)
  const family: ChildFamilyInput = { ...familyOf(row), ...Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined)) }
  if (family.parentsStatus !== null && !(PARENTS_STATUSES as readonly string[]).includes(family.parentsStatus)) {
    throw new ServiceError(400, 'child_parents_status_invalid')
  }
  db.update(children).set({
    parentsStatus: family.parentsStatus, siblingsTotal: checkedCount(family.siblingsTotal), siblingsHere: checkedCount(family.siblingsHere),
    parentFromAbroad: family.parentFromAbroad, familyNote: family.familyNote.trim(), ...sectionStamp('family', actor.id, now),
  }).where(eq(children.id, id)).run()
}
