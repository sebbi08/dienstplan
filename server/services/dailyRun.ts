import type { IsoDate } from '../../shared/domain/types'
import type { Db } from '../db/client'
import { purgeAccessLog } from './accessLog'
import { applyDueGroupChanges } from './childGroupChanges'
import { applyDuePlannedMoves } from './plannedMoves'
import { purgePlanUndoSteps } from './planUndo'
import { leaveSchoolChildren } from './schoolChildren'
import { deleteExpiredUnlocks } from './tabletUnlock'

/** Where the daily run reports: the console in the app. Only numbers and facility ids go there, never a name. */
export type DailyRunLog = Pick<Console, 'info' | 'error'>

export interface DailyRunResult {
  /** Planned group changes that were applied. */
  applied: number
  /** Children moved to another facility on their planned day. */
  moved: number
  /** School children that were deregistered. */
  deregistered: number
  /** Tablet unlocks of child records that ran out. */
  unlocksDeleted: number
  /** Entries of the Zugriffsprotokoll older than ACCESS_LOG_RETENTION_MONTHS (the caller checkpoints the WAL then). */
  accessLogDeleted: number
  /** Steps of „Rückgängig“ in the Dienstplan older than PLAN_UNDO_TTL_HOURS. */
  undoStepsDeleted: number
}

/**
 * The daily run for all facilities (the app tries it every hour; each part does its work once): the planned group
 * changes whose day has come, then the planned moves to another facility, then the school children who leave (a change
 * into a group for school children is applied by then, and a child moving on its school start day has moved), the tablet unlocks that ran out (as of `now`), last the entries of the Zugriffsprotokoll older than
 * twelve months (purgeAccessLog) and the steps of „Rückgängig“ in the Dienstplan older than 12 hours
 * (purgePlanUndoSteps) – the only data it deletes after a retention period: child records and the data of left employees
 * are only deleted by hand, by the Träger (spec Löschübersicht §3).
 *
 * `today` is the one day for all parts, so a run across midnight cannot apply changes for one day and deregister for
 * the next. No part depends on another one succeeding: one that fails is logged, counts as 0 and is tried again by the
 * next run.
 */
export function runDaily(db: Db, today: IsoDate, log: DailyRunLog = console, now: Date = new Date()): DailyRunResult {
  const part = (failure: string, run: () => number): number => {
    try {
      return run()
    }
    catch (error) {
      log.error(failure, error)
      return 0
    }
  }
  const applied = part('Applying planned group changes failed', () => applyDueGroupChanges(db, today))
  if (applied > 0) log.info(`Applied ${applied} group change(s).`)
  // A move that is refused stays planned with its reason; the service logs only an unexpected failure.
  const moved = part('Applying planned moves failed', () => applyDuePlannedMoves(db, today, now, log))
  if (moved > 0) log.info(`Moved ${moved} child(ren) to another facility.`)
  // A facility that fails is logged by the service and skipped.
  const deregistered = part('Deregistering school children failed', () => leaveSchoolChildren(db, today, log))
  if (deregistered > 0) log.info(`Deregistered ${deregistered} school child(ren).`)
  const unlocksDeleted = part('Deleting expired tablet unlocks failed', () => deleteExpiredUnlocks(db, now))
  if (unlocksDeleted > 0) log.info(`Deleted ${unlocksDeleted} expired tablet unlock(s).`)
  const accessLogDeleted = part('Deleting old access log entries failed', () => purgeAccessLog(db, now))
  if (accessLogDeleted > 0) log.info(`Deleted ${accessLogDeleted} access log entr${accessLogDeleted === 1 ? 'y' : 'ies'} older than 12 months.`)
  const undoStepsDeleted = part('Deleting old plan undo steps failed', () => purgePlanUndoSteps(db, now))
  if (undoStepsDeleted > 0) log.info(`Deleted ${undoStepsDeleted} plan undo step(s).`)
  return { applied, moved, deregistered, unlocksDeleted, accessLogDeleted, undoStepsDeleted }
}
