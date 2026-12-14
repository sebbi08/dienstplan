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
 * 2. a Fortbildung entered by hand on a Schließtag that is just like a Pflichttermin's for a participant (time, break,
 *    „volle Dauer“, no note) becomes that Termin's own, as saving the Termin now does (linkHandTraining) – so the day
 *    looks like everybody else's and follows the Termin from now on.
 * Days before today stay as they were (the record). Changes in a released month are logged as by the app itself.
 * Returns what was done.
 */
export function healClosureTraining(db: Db, today: IsoDate, now: Date = new Date()): { booked: number; linked: number } {
  const stamp = now.toISOString()
  return db.transaction((tx) => {
    const rows = tx.select({ employeeId: entries.employeeId, date: entries.date, updatedBy: entries.updatedBy, facilityId: employees.facilityId })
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
    for (const facility of tx.select({ id: facilities.id }).from(facilities).all()) linked += linkHandTraining(tx, facility.id, today)
    return { booked, linked }
  })
}

/** Runs healClosureTraining once after the update 0168 (its mark in app_settings), then removes the mark. */
export function runClosureTrainingHeal(db: Db, today: IsoDate, now: Date = new Date()): { booked: number; linked: number } | null {
  const due = db.select().from(appSettings).where(eq(appSettings.key, CLOSURE_TRAINING_HEAL_KEY)).get()
  if (!due) return null
  const result = healClosureTraining(db, today, now)
  db.delete(appSettings).where(eq(appSettings.key, CLOSURE_TRAINING_HEAL_KEY)).run()
  return result
}
