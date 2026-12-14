import { and, eq, gte, isNotNull, isNull } from 'drizzle-orm'
import { cellKey } from '../../shared/domain/cells'
import type { IsoDate } from '../../shared/domain/types'
import type { Db } from '../db/client'
import { absenceCodes, appSettings, employees, entries, facilities } from '../db/schema'
import { logChange } from './changeLog'
import { bookClosureDayBeside, closureDayBookingIds } from './closureBooking'
import { describeCellAt } from './entries'
import { linkHandTraining } from './eventTraining'
import { groupNames } from './groups'

/** The mark the update 0168 sets: the heal below is due once (removed when it ran). */
export const CLOSURE_TRAINING_HEAL_KEY = 'heal_closure_training'

/**
 * Update 0168 (user decision 2026-12-14): a Fortbildung with times on a Schließtag keeps the closure booking beside it
 * (entries.ts). Before, one entered by hand replaced the booking. Heals the days from `today` on:
 * 1. a day holding a Fortbildung with times (and nothing but such and breaks, own plan) whose booking of a closure in
 *    „Schließtag“ mode is missing gets it back where that closure books the person's day – as creating it would
 *    (bookClosureDayBeside: working day, not „Urlaub nur an Schließtagen“, no long absence, since moving in);
 * 2. a Fortbildung entered by hand on a Schließtag that a Pflichttermin would take over for a participant when saved
 *    (eventTraining.ts courseToTakeOver: on a day of the Termin's own Schließzeit one with its time, getting its break
 *    and „volle Dauer“, the note staying; elsewhere one just like it) becomes that Termin's own (linkHandTraining) – so
 *    the day looks like everybody else's and follows the Termin from now on.
 * Days before today stay as they were (the record). Changes in a released month are logged as by the app itself (the
 * month shows the cells as changed until it is released again).
 * Returns what was done.
 */
export function healClosureTraining(db: Db, today: IsoDate, now: Date = new Date()): { booked: number; linked: number } {
  const stamp = now.toISOString()
  return db.transaction((tx) => {
    const rows = tx.select({ employeeId: entries.employeeId, date: entries.date, facilityId: employees.facilityId })
      .from(entries).innerJoin(absenceCodes, eq(absenceCodes.id, entries.absenceCodeId))
      .innerJoin(employees, eq(employees.id, entries.employeeId))
      .where(and(
        eq(entries.kind, 'code'), eq(absenceCodes.key, 'training'), isNotNull(entries.start), isNotNull(entries.end),
        isNull(entries.helpFacilityId), gte(entries.date, today),
      )).all()
    const cells = new Map(rows.map(row => [cellKey(row.employeeId, row.date), row]))
    let booked = 0
    for (const cell of cells.values()) {
      if (closureDayBookingIds(tx, cell.employeeId, cell.date).size > 0) continue
      const names = groupNames(tx, cell.facilityId)
      const before = describeCellAt(tx, cell, names)
      if (!bookClosureDayBeside(tx, cell.employeeId, cell.date, null, stamp)) continue
      logChange(tx, {
        facilityId: cell.facilityId, date: cell.date, employeeId: cell.employeeId, field: 'entry', before,
        after: describeCellAt(tx, cell, names), actorId: null, now: stamp,
      })
      booked += 1
    }
    let linked = 0
    for (const facility of tx.select({ id: facilities.id }).from(facilities).all()) linked += linkHandTraining(tx, facility.id, today, now)
    return { booked, linked }
  })
}

/**
 * Runs healClosureTraining once after the update 0168 (its mark in app_settings), then removes the mark. Called at the
 * start (server/plugins/database.ts); it never stops the start: when the heal fails, its transaction is rolled back,
 * the error is logged and the mark stays, so it is tried again at the next start (a failure costs one log line per
 * start and changes nothing). Returns what was done, or null when nothing was due or it failed.
 */
export function runClosureTrainingHeal(
  db: Db, today: IsoDate, now: Date = new Date(), heal: typeof healClosureTraining = healClosureTraining,
): { booked: number; linked: number } | null {
  const due = db.select().from(appSettings).where(eq(appSettings.key, CLOSURE_TRAINING_HEAL_KEY)).get()
  if (!due) return null
  try {
    const result = heal(db, today, now)
    db.delete(appSettings).where(eq(appSettings.key, CLOSURE_TRAINING_HEAL_KEY)).run()
    return result
  }
  catch (error) {
    console.error('Update 0168: healing the Schließtage beside a Fortbildung failed; it is tried again at the next start', error)
    return null
  }
}
