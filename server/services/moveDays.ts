import { and, asc, gte, inArray, lte } from 'drizzle-orm'
import type { IsoDate } from '../../shared/domain/types'
import type { Db } from '../db/client'
import { childAttendanceDays, childAttendanceStays, childMoves, children } from '../db/schema'

/** Wide enough for every move (`moveDays` over a record's whole life). */
export const ALL_DAYS = { from: '0000-01-01', to: '9999-12-31' } as const

/**
 * The move day of records that moved to another facility within `[from, to]`, when the record still shows up on it: the
 * move ended the record (left before the move day) and the record has an entry of that day – a stay (the move waits for
 * „Geht“) or an absence. Such a record has left, yet its facility keeps listing the child on that day, read-only, with
 * „gewechselt in ‹Einrichtung›“ (day list, month table, their prints, „Kinder heute“): the stay of the move day is
 * counted once, there, and the new record only shows up from the next day (`hiddenArrivals`). Also for a record moved
 * on again on the day it was moved in (A→B→C): B shows its own stay of that day. Keyed by the record's id.
 */
export function moveDays(
  db: Db, rows: { id: number; leftOn: IsoDate | null }[], from: IsoDate, to: IsoDate,
): Map<number, { date: IsoDate; facilityName: string }> {
  const left = new Map(rows.filter(row => row.leftOn !== null && row.leftOn < to).map(row => [row.id, row.leftOn!]))
  const found = new Map<number, { date: IsoDate; facilityName: string }>()
  if (left.size === 0) return found
  // Oldest first, so the latest move that ended the record wins (a move undone and done again).
  for (const move of db.select({ childId: childMoves.fromChildId, date: childMoves.date, facilityName: childMoves.toFacilityName })
    .from(childMoves)
    .where(and(inArray(childMoves.fromChildId, [...left.keys()]), gte(childMoves.date, from), lte(childMoves.date, to)))
    .orderBy(asc(childMoves.date), asc(childMoves.id)).all()) {
    if (left.get(move.childId!)! < move.date) found.set(move.childId!, { date: move.date, facilityName: move.facilityName })
  }
  if (found.size === 0) return found
  const days = db.select({ id: childAttendanceDays.id, childId: childAttendanceDays.childId, date: childAttendanceDays.date, absence: childAttendanceDays.absence })
    .from(childAttendanceDays)
    .where(and(inArray(childAttendanceDays.childId, [...found.keys()]), gte(childAttendanceDays.date, from), lte(childAttendanceDays.date, to)))
    .all().filter(day => found.get(day.childId)!.date === day.date)
  const withStay = new Set(days.length === 0 ? [] : db.selectDistinct({ dayId: childAttendanceStays.dayId }).from(childAttendanceStays)
    .where(inArray(childAttendanceStays.dayId, days.map(day => day.id))).all().map(stay => stay.dayId))
  const shown = new Set(days.filter(day => day.absence !== null || withStay.has(day.id)).map(day => day.childId))
  for (const id of found.keys()) if (!shown.has(id)) found.delete(id)
  return found
}

/**
 * New records of a move whose first day here (the move day, `facilitySince`, within `[from, to]`) is still the old
 * facility's: the old record shows the child on that day (`moveDays`). The new facility then has the child from the next
 * day on – not listed on the move day (no „noch nicht da“, never „unentschuldigt“), no stamping or absence there that
 * day. Keyed by the new record's id, the value is that move day. Without an entry of the old record that day the new
 * record counts from the move day as usual.
 */
export function hiddenArrivals(
  db: Db, rows: { id: number; facilitySince: IsoDate | null }[], from: IsoDate, to: IsoDate,
): Map<number, IsoDate> {
  const since = new Map(rows.filter(row => row.facilitySince !== null && row.facilitySince >= from && row.facilitySince <= to)
    .map(row => [row.id, row.facilitySince!]))
  const hidden = new Map<number, IsoDate>()
  if (since.size === 0) return hidden
  const moves = db.select({ fromChildId: childMoves.fromChildId, toChildId: childMoves.toChildId, date: childMoves.date })
    .from(childMoves).where(inArray(childMoves.toChildId, [...since.keys()])).all()
    .filter(move => move.fromChildId !== null && since.get(move.toChildId!) === move.date)
  if (moves.length === 0) return hidden
  const olds = db.select({ id: children.id, leftOn: children.leftOn }).from(children)
    .where(inArray(children.id, moves.map(move => move.fromChildId!))).all()
  const shown = moveDays(db, olds, from, to)
  for (const move of moves) if (shown.get(move.fromChildId!)?.date === move.date) hidden.set(move.toChildId!, move.date)
  return hidden
}
