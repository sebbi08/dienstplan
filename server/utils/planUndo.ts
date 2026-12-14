import { createHash } from 'node:crypto'
import type { H3Event } from 'h3'
import { PLAN_UNDO_HEADER } from '../../shared/domain/planUndo'
import type { UndoOwner } from '../services/planUndo'
import { childUnlockToken, type FacilityUser } from './auth'

/**
 * Where a plan edit is made, for „Rückgängig“ (server/services/planUndo.ts): at the tablet the editing unlock (a hash of
 * its token, never the token: another person's unlock cannot undo the steps), otherwise the own account ('web').
 */
export async function planUndoOrigin(event: H3Event): Promise<string> {
  const token = await childUnlockToken(event)
  return token ? `tablet:${createHash('sha256').update(token).digest('hex').slice(0, 32)}` : 'web'
}

/** The owner of the step a plan edit becomes – only when the plan page asks for it (PLAN_UNDO_HEADER); null otherwise. */
export async function planUndoOwner(event: H3Event, actor: FacilityUser): Promise<UndoOwner | null> {
  if (getHeader(event, PLAN_UNDO_HEADER) === undefined) return null
  return { userId: actor.id, facilityId: actor.facilityId, origin: await planUndoOrigin(event) }
}
