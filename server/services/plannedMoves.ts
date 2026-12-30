import { and, asc, eq, isNotNull, lte } from 'drizzle-orm'
import {
  fullSelection, plannedMoveChoice, PLANNED_MOVE_ENDED, PLANNED_MOVE_MAX_YEARS, selectionOfChoice, type IncomingChildDto, type PlannedMoveChoice,
  type PlannedMoveDto, type PlannedMoveEditDto, type PlannedMoveInput,
} from '../../shared/domain/childMoves'
import { childStatus, purgeDate } from '../../shared/domain/children'
import { addDays, isValidIsoDate, todayIso } from '../../shared/domain/dates'
import { can } from '../../shared/domain/permissions'
import { effectiveSchoolStart } from '../../shared/domain/schoolStart'
import type { IsoDate } from '../../shared/domain/types'
import type { ReminderDto } from '../../shared/types/api'
import type { Db } from '../db/client'
import { childPlannedMoves, children, facilities, groups } from '../db/schema'
import type { ChildRow } from '../lib/childRecord'
import type { ChildViewer } from '../lib/childViewer'
import { ServiceError } from '../lib/errors'
import { childSubject, logAccess, type AccessActor } from './accessLog'
import { settleDue } from './childGroupChanges'
import { assertMoveGroup, facilityName, moveChildToFacility, movableItemsOf, moveSource, type MoveActor } from './childMoves'
import { deletePlannedMove, incomingMoves, isLiveMove } from './plannedMoveRows'
import { getSchoolSettings, guardAgainstLeaving, leavesAtNextRun, schoolCutoffOf } from './schoolChildren'

// „Verschieben am …“ (docs/BETRIEB.md, Kinder): the Träger plans a move for a later day; until then the child stays in its
// facility like any other. On the day the daily run moves it through moveChildToFacility, the one code path of a move.

/** The failure of a try that ended with anything but one of the app's own refusals. */
export const UNEXPECTED_FAILURE = 'unexpected'

/**
 * The facility the child moves to deregisters school children automatically and would take it on the move day (as
 * `schoolLeavers` selects: active, no leaving day, its school start reached after it started, no group for school children).
 */
function wouldLeaveThere(db: Db, targetFacilityId: number, child: ChildRow, date: IsoDate): boolean {
  if (!getSchoolSettings(db, targetFacilityId).autoLeave || child.leftOn !== null) return false
  if (child.entryDate === null || child.entryDate > date) return false
  const schoolStart = effectiveSchoolStart(child.schoolStartDate, child.birthDate, schoolCutoffOf(db, targetFacilityId))
  return schoolStart <= date && addDays(schoolStart, -1) >= child.entryDate
}

/**
 * The rules of a planned move: a contract child that has not left (400 planned_move_waitlist, 409 child_archived) and has
 * no Sperrvermerk (409 child_restricted), a day from tomorrow (400 planned_move_day; today is the immediate move) to two
 * years ahead (400 planned_move_too_late), not after the child has left by then: by its leaving day
 * (400 planned_move_after_leaving) or by the automatic leaving of school children (400 planned_move_after_auto_leave); and
 * not one the target's automatic leaving would undo at once (409 planned_move_school_start).
 */
function assertPlannable(db: Db, child: ChildRow, input: PlannedMoveInput, today: IsoDate): void {
  if (child.facilityId === input.facilityId) throw new ServiceError(400, 'same_facility')
  if (!isValidIsoDate(input.date)) throw new ServiceError(400, 'invalid_date')
  if (input.date <= today) throw new ServiceError(400, 'planned_move_day')
  if (input.date > purgeDate(today, PLANNED_MOVE_MAX_YEARS)) throw new ServiceError(400, 'planned_move_too_late')
  if (child.admissionStatus === 'waitlist') throw new ServiceError(400, 'planned_move_waitlist')
  if (childStatus(child, today) === 'archived') throw new ServiceError(409, 'child_archived')
  if (child.restrictedOn !== null) throw new ServiceError(409, 'child_restricted')
  if (child.leftOn !== null && child.leftOn < input.date) throw new ServiceError(400, 'planned_move_after_leaving')
  if (leavesAtNextRun(db, child.facilityId, child.id, addDays(input.date, -1), true)) throw new ServiceError(400, 'planned_move_after_auto_leave')
  assertMoveGroup(db, input.facilityId, input.groupId)
  if (wouldLeaveThere(db, input.facilityId, child, input.date)) throw new ServiceError(409, 'planned_move_school_start')
}

/**
 * Plans the child's move, or changes the planned one (a child has at most one; the last failure is cleared). Stored with
 * whoever saved it last: the move and its protocol name them. It takes the place of one that a leaving ended. The ticked items become the stored choice
 * (`plannedMoveChoice`), judged on the record as it is now. Returns whether it is a new plan.
 */
export function savePlannedMove(db: Db, childId: number, input: PlannedMoveInput, plannedBy: MoveActor, now: Date = new Date()): boolean {
  const today = todayIso(now)
  moveSource(db, childId, input.facilityId)
  settleDue(db, childId, today, now)
  return db.transaction((tx) => {
    const child = moveSource(tx, childId, input.facilityId)
    assertPlannable(tx, child, input, today)
    const items = movableItemsOf(tx, child, input.facilityId, today)
    const choice = plannedMoveChoice(items, input.selection ?? fullSelection({
      documents: items.documents, forms: items.forms, meetings: items.meetingIds.map(id => ({ id })), pdfs: items.pdfIds.map(id => ({ id })),
    }))
    const live = tx.select({ id: childPlannedMoves.id }).from(childPlannedMoves).where(and(eq(childPlannedMoves.childId, childId), isLiveMove)).get()
    const values = {
      toFacilityId: input.facilityId, toGroupId: input.groupId, date: input.date, choice: JSON.stringify(choice),
      plannedByUserId: plannedBy.id, plannedByName: plannedBy.name, failure: null, failedOn: null,
    }
    if (live) {
      tx.update(childPlannedMoves).set(values).where(eq(childPlannedMoves.id, live.id)).run()
      return false
    }
    deletePlannedMove(tx, childId)
    tx.insert(childPlannedMoves).values({ ...values, childId, createdAt: now.toISOString() }).run()
    return true
  })
}

/** Whether the child has a planned move that is still to be done. */
const hasLiveMove = (db: Db, childId: number) =>
  db.select({ id: childPlannedMoves.id }).from(childPlannedMoves).where(and(eq(childPlannedMoves.childId, childId), isLiveMove)).get() !== undefined

/**
 * Deletes the child's planned move; the child stays where it is (404 child_not_found / planned_move_not_found). Refused
 * when only the waiting move keeps the automatic leaving from taking the child at its next run (409 would_deregister).
 */
export function removePlannedMove(db: Db, childId: number, today: IsoDate): void {
  const child = db.select({ facilityId: children.facilityId }).from(children).where(eq(children.id, childId)).get()
  if (!child) throw new ServiceError(404, 'child_not_found')
  if (!hasLiveMove(db, childId)) throw new ServiceError(404, 'planned_move_not_found')
  db.transaction((tx) => {
    const assertStays = guardAgainstLeaving(tx, child.facilityId, today, childId)
    deletePlannedMove(tx, childId)
    assertStays(childId)
  })
}

/** „Erledigt“: the Träger has read that a leaving ended the child's planned move (404 planned_move_not_found when there is no such notice). */
export function dismissEndedMove(db: Db, childId: number): void {
  if (hasLiveMove(db, childId) || !deletePlannedMove(db, childId)) throw new ServiceError(404, 'planned_move_not_found')
}

/** The planned move for the dialog, with what its choice takes of the record now (404 planned_move_not_found). */
export function plannedMoveForEdit(db: Db, childId: number, now: Date = new Date()): PlannedMoveEditDto {
  const row = db.select({ move: childPlannedMoves, child: children }).from(childPlannedMoves)
    .innerJoin(children, eq(children.id, childPlannedMoves.childId)).where(and(eq(childPlannedMoves.childId, childId), isLiveMove)).get()
  if (!row) throw new ServiceError(404, 'planned_move_not_found')
  const items = movableItemsOf(db, row.child, row.move.toFacilityId, todayIso(now))
  return {
    facilityId: row.move.toFacilityId, date: row.move.date, groupId: row.move.toGroupId,
    selection: selectionOfChoice(items, JSON.parse(row.move.choice) as PlannedMoveChoice),
  }
}

/** The planned move as the record shows it; null for everyone but Leitung and Träger in the office. */
export function plannedMoveOf(db: Db, viewer: ChildViewer, childId: number): PlannedMoveDto | null {
  if (viewer.onTablet || !can(viewer.permissions, 'children.manage')) return null
  const row = db.select({ move: childPlannedMoves, facilityName: facilities.name, groupName: groups.name }).from(childPlannedMoves)
    .innerJoin(facilities, eq(facilities.id, childPlannedMoves.toFacilityId))
    .leftJoin(groups, eq(groups.id, childPlannedMoves.toGroupId)).where(and(eq(childPlannedMoves.childId, childId), isLiveMove)).get()
  if (!row) return null
  return {
    date: row.move.date, facilityName: row.facilityName, groupName: row.groupName, plannedByName: row.move.plannedByName,
    failure: row.move.failure, failedOn: row.move.failedOn,
  }
}

/** At the tablet the Leitung can enter a leaving day too: only that some move is planned, which the leaving may end. */
export function hasPlannedMoveAtTablet(db: Db, viewer: ChildViewer, childId: number): boolean {
  return viewer.onTablet && can(viewer.permissions, 'children.manage') && hasLiveMove(db, childId)
}

/**
 * The children planned to move into the viewer's facility (Leitung and Träger, never at the tablet: 403 forbidden); one
 * with a Sperrvermerk is not named here.
 */
export function incomingChildren(db: Db, viewer: ChildViewer): IncomingChildDto[] {
  if (viewer.onTablet || !can(viewer.permissions, 'children.manage')) throw new ServiceError(403, 'forbidden')
  return incomingMoves(db, viewer.facilityId).filter(({ child }) => child.restrictedOn === null).map(({ child, move, group, fromFacility }) => ({
    name: `${child.firstName} ${child.lastName}`, birthDate: child.birthDate, date: move.date, groupName: group?.name ?? null, fromFacility,
    delayed: move.failure !== null,
  }))
}

/**
 * The daily run: moves every child whose planned day has come (also one whose day passed while the server was off, then on
 * `today`), each in its own transaction, with whoever planned it as „verschoben von“. A chosen group that is gone or for
 * school children now is left out: the record starts without one. A refused move changes nothing: its code and day are
 * stored (the Träger sees them in the record and in „Erinnerungen“) and the next runs try again. A child whose leaving day
 * has passed meanwhile can never move: its plan is ended like by a leaving before the day. Returns how many moved.
 */
export function applyDuePlannedMoves(db: Db, today: IsoDate, now: Date = new Date(), log: Pick<Console, 'error'> = console): number {
  const due = db.select().from(childPlannedMoves).where(and(lte(childPlannedMoves.date, today), isLiveMove))
    .orderBy(asc(childPlannedMoves.date), asc(childPlannedMoves.id)).all()
  let moved = 0
  for (const row of due) {
    try {
      const done = db.transaction((tx) => {
        const child = moveSource(tx, row.childId, row.toFacilityId)
        if (child.admissionStatus === 'waitlist') throw new ServiceError(400, 'planned_move_waitlist')
        // Nobody is signed in: the app acts for whoever planned it, so the entry is not theirs at this hour.
        const app: AccessActor = {
          userId: null, name: row.plannedByName ? `App (geplant von ${row.plannedByName})` : 'App', device: 'office', facilityId: child.facilityId,
        }
        const subject = childSubject(tx, row.childId)
        if (child.leftOn !== null && childStatus(child, today) === 'archived') {
          tx.update(childPlannedMoves).set({ failure: 'ended_left', failedOn: child.leftOn }).where(eq(childPlannedMoves.id, row.id)).run()
          logAccess(tx, app, { action: 'child.change', subject, detail: 'Geplantes Verschieben aufgehoben (Abmeldung)', always: true }, now)
          return false
        }
        if (child.restrictedOn !== null) throw new ServiceError(409, 'child_restricted')
        const group = incomingMoves(tx, row.toFacilityId).find(move => move.child.id === row.childId)?.group ?? null
        const newId = moveChildToFacility(tx, row.childId, row.toFacilityId, now, {
          choice: JSON.parse(row.choice) as PlannedMoveChoice, groupId: group?.id ?? null, today,
          movedBy: { id: row.plannedByUserId, name: row.plannedByName },
        })
        logAccess(tx, app, { action: 'child.move', subject, objectId: newId, detail: `nach ${facilityName(tx, row.toFacilityId)} (geplant)` }, now)
        return true
      })
      if (done) moved++
    }
    catch (error) {
      const code = error instanceof ServiceError ? error.code : UNEXPECTED_FAILURE
      // Only the row's id and the kind of error: a message could quote the record.
      if (code === UNEXPECTED_FAILURE) log.error(`Planned move ${row.id} failed: ${error instanceof Error ? error.name : 'unknown error'}`)
      db.update(childPlannedMoves).set({ failure: code, failedOn: today }).where(eq(childPlannedMoves.id, row.id)).run()
    }
  }
  return moved
}

/**
 * „Erinnerungen“ for the Träger in the office: every planned move that did not work or that a leaving ended, of all
 * facilities (the Träger works in one at a time and would miss it in the others). Only a child of the viewer's facility links to its record.
 */
export function plannedMoveReminders(db: Db, viewer: ChildViewer): ReminderDto[] {
  if (viewer.onTablet || !can(viewer.permissions, 'children.moveFacility')) return []
  return db.select({ move: childPlannedMoves, child: children, toFacility: facilities.name }).from(childPlannedMoves)
    .innerJoin(children, eq(children.id, childPlannedMoves.childId))
    .innerJoin(facilities, eq(facilities.id, childPlannedMoves.toFacilityId))
    .where(isNotNull(childPlannedMoves.failure)).orderBy(asc(childPlannedMoves.id)).all()
    .map(({ move, child, toFacility }) => {
      const here = child.facilityId === viewer.facilityId
      const ended = (PLANNED_MOVE_ENDED as readonly (string | null)[]).includes(move.failure)
      return {
        kind: 'plannedMove', date: move.date, state: ended ? 'today' : 'overdue', name: `${child.firstName} ${child.lastName}`, childId: here ? child.id : null,
        age: null, ownChild: false, canDone: false, time: null, meetingKind: null, count: null,
        plannedMove: {
          toFacility, fromFacility: here ? null : facilityName(db, child.facilityId), failure: move.failure!,
          ended: ended ? { leftOn: move.failedOn!, auto: move.failure === 'ended_auto_leave', dismissId: child.id } : null,
        },
      }
    })
}
