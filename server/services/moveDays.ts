import { and, asc, eq, gte, inArray, lte } from 'drizzle-orm'
import type { ChildMoveProtocol } from '../../shared/domain/childMoves'
import type { IsoDate } from '../../shared/domain/types'
import type { Db } from '../db/client'
import { childAttendanceDays, childAttendanceStays, childMoves } from '../db/schema'

/** Longest same-day chain followed for the „gewechselt in“ label (A→B→C is 2; a loop cannot run forever). */
const MAX_CHAIN = 10

/**
 * The records among `pairs` that have an entry of their day – a stay or an absence (a day row with only a note or a
 * planned pickup is none); with `staysOnly` a stay. Point lookups by record and day.
 */
export function entriesOn(db: Db, pairs: { childId: number; date: IsoDate }[], staysOnly = false): Set<number> {
  if (pairs.length === 0) return new Set()
  const wanted = new Map(pairs.map(pair => [pair.childId, pair.date]))
  const days = db.select({ id: childAttendanceDays.id, childId: childAttendanceDays.childId, date: childAttendanceDays.date, absence: childAttendanceDays.absence })
    .from(childAttendanceDays)
    .where(and(inArray(childAttendanceDays.childId, [...wanted.keys()]), inArray(childAttendanceDays.date, [...new Set(wanted.values())])))
    .all().filter(day => wanted.get(day.childId) === day.date)
  const withStay = new Set(days.length === 0 ? [] : db.selectDistinct({ dayId: childAttendanceStays.dayId }).from(childAttendanceStays)
    .where(inArray(childAttendanceStays.dayId, days.map(day => day.id))).all().map(stay => stay.dayId))
  return new Set(days.filter(day => (!staysOnly && day.absence !== null) || withStay.has(day.id)).map(day => day.childId))
}

/**
 * Whether the child left before today and its only entry of today is an absence: entered before the leaving, it says
 * nothing about a day on which the child was not in the facility any more. A stay counts always, it really happened.
 */
export function onlyLateAbsence(db: Db, child: { id: number; leftOn: IsoDate | null }, today: IsoDate): boolean {
  const pair = [{ childId: child.id, date: today }]
  return child.leftOn !== null && child.leftOn < today && entriesOn(db, pair).has(child.id) && !entriesOn(db, pair, true).has(child.id)
}

/**
 * Whether a move of the child today keeps the day in its old facility (child_moves.arrives_next_day, decided once in the
 * move): the record has an entry today (not `onlyLateAbsence`), or it is itself the new record of such a move today (a
 * same-day chain).
 */
export function keepsMoveDay(db: Db, child: { id: number; leftOn: IsoDate | null }, today: IsoDate): boolean {
  const childId = child.id
  if (entriesOn(db, [{ childId, date: today }]).has(childId) && !onlyLateAbsence(db, child, today)) return true
  return db.select({ id: childMoves.id }).from(childMoves)
    .where(and(eq(childMoves.toChildId, childId), eq(childMoves.date, today), eq(childMoves.arrivesNextDay, true))).get() !== undefined
}

/**
 * The move day of records that moved to another facility within `[from, to]`, when the record still shows up on it: the
 * move ended the record (left before the move day) and the record has an entry of that day (`entriesOn`), unless the move
 * noted that it is no more than an absence from before an earlier leaving (`onlyLateAbsence`; protocol.ignoresAbsence).
 * Not asked of arrives_next_day: 0166 left it off for earlier moves with entries on both sides, which stay visible in both
 * facilities. Such a record has left, yet its facility keeps listing the child on that day, read-only, with „gewechselt in
 * ‹Einrichtung›“ (day list, month table, their prints, „Kinder heute“): the day is counted once, there, and the new record only shows up
 * from the next day (`hiddenArrivals`). The facility named is where the child ended up that day: a same-day chain
 * (A→B→C, X→Y→X) is followed to its last move; `back` when that is the record's own facility again (X→Y→X: moved and
 * back the same day). Keyed by the record's id.
 */
export function moveDays(
  db: Db, rows: { id: number; leftOn: IsoDate | null; facilityId: number }[], from: IsoDate, to: IsoDate,
): Map<number, { date: IsoDate; facilityName: string; back: boolean }> {
  const left = new Map(rows.filter(row => row.leftOn !== null && row.leftOn < to).map(row => [row.id, row.leftOn!]))
  const facilityOf = new Map(rows.map(row => [row.id, row.facilityId]))
  const found = new Map<number, ChainLink>()
  if (left.size === 0) return new Map()
  // Oldest first, so the latest move that ended the record wins (a move undone and done again).
  for (const move of db.select({
    childId: childMoves.fromChildId, toChildId: childMoves.toChildId, date: childMoves.date, facilityName: childMoves.toFacilityName,
    facilityId: childMoves.toFacilityId, protocol: childMoves.protocol,
  }).from(childMoves)
    .where(and(inArray(childMoves.fromChildId, [...left.keys()]), gte(childMoves.date, from), lte(childMoves.date, to)))
    .orderBy(asc(childMoves.date), asc(childMoves.id)).all()) {
    if (left.get(move.childId!)! >= move.date) continue
    if (ignoresAbsence(move.protocol)) found.delete(move.childId!)
    else {
      found.set(move.childId!, { date: move.date, facilityName: move.facilityName, facilityId: move.facilityId, toChildId: move.toChildId })
    }
  }
  const shown = entriesOn(db, [...found].map(([childId, move]) => ({ childId, date: move.date })))
  const result = new Map<number, { date: IsoDate; facilityName: string; back: boolean }>()
  for (const [childId, move] of found) {
    if (!shown.has(childId)) continue
    const last = lastOfDay(db, move)
    result.set(childId, { date: move.date, facilityName: last.facilityName, back: last.facilityId !== null && last.facilityId === facilityOf.get(childId) })
  }
  return result
}

/** See ChildMoveProtocol.ignoresAbsence; the stored text is only parsed when it can be in it. */
const ignoresAbsence = (protocol: string) =>
  protocol.includes('"ignoresAbsence"') && (JSON.parse(protocol) as ChildMoveProtocol).ignoresAbsence === true

/** A move of a same-day chain: its day, its target (name as stored, id while the facility exists) and its new record. */
interface ChainLink { date: IsoDate; facilityName: string; facilityId: number | null; toChildId: number | null }

/** Follows the same-day chain from a move (the new record moved on the same day, and so on) to its last move. */
function lastOfDay(db: Db, move: ChainLink): ChainLink {
  let current = move
  for (let step = 0; step < MAX_CHAIN && current.toChildId !== null; step += 1) {
    const next = db.select({ toChildId: childMoves.toChildId, facilityName: childMoves.toFacilityName, facilityId: childMoves.toFacilityId })
      .from(childMoves).where(and(eq(childMoves.fromChildId, current.toChildId), eq(childMoves.date, move.date)))
      .orderBy(asc(childMoves.id)).all().at(-1)
    if (!next) break
    current = { date: move.date, ...next }
  }
  return current
}

/**
 * New records whose move day (within `[from, to]`) is still the old facility's (child_moves.arrives_next_day, stored by
 * the move): the new facility has the child from the next day on – not listed on the move day (no „noch nicht da“,
 * never „unentschuldigt“), no stamping or absence there that day. Keyed by the new record's id, the value is that move
 * day. A move without the flag lets the new record count from the move day as usual.
 */
export function hiddenArrivals(
  db: Db, rows: { id: number; facilitySince: IsoDate | null }[], from: IsoDate, to: IsoDate,
): Map<number, IsoDate> {
  const ids = rows.filter(row => row.facilitySince !== null && row.facilitySince >= from && row.facilitySince <= to).map(row => row.id)
  if (ids.length === 0) return new Map()
  return new Map(db.select({ toChildId: childMoves.toChildId, date: childMoves.date }).from(childMoves)
    .where(and(inArray(childMoves.toChildId, ids), eq(childMoves.arrivesNextDay, true), gte(childMoves.date, from), lte(childMoves.date, to)))
    .all().map(move => [move.toChildId!, move.date]))
}
