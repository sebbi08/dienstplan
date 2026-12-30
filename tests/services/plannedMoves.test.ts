import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../../server/db/client'
import {
  accessLog, childAttendanceDays, childAttendanceStays, childContacts, childDocuments, childGroupChanges, childMoves, childNotes, childPlannedMoves,
  children, facilities, groupAgeLimits, groups, users,
} from '../../server/db/schema'
import type { ChildViewer } from '../../server/lib/childViewer'
import { ageLimitCells, ageLimitWarnings } from '../../server/services/ageLimits'
import { capacityCells, capacityWarnings } from '../../server/services/capacityWarnings'
import { planGroupChange } from '../../server/services/childGroupChanges'
import { childMovePreview, moveChildToFacility } from '../../server/services/childMoves'
import { deleteChild, getChild, leaveChild, listPlanned } from '../../server/services/children'
import { runDaily } from '../../server/services/dailyRun'
import { deleteGroup, setGroupForSchoolChildren } from '../../server/services/groups'
import { occupancyTable, upcomingSchoolChildren } from '../../server/services/occupancy'
import {
  applyDuePlannedMoves, incomingChildren, plannedMoveForEdit, plannedMoveOf, removePlannedMove, savePlannedMove,
} from '../../server/services/plannedMoves'
import { listReminders } from '../../server/services/reminders'
import { occupancyChildren, schoolLeavers, setAutoLeave } from '../../server/services/schoolChildren'
import { staffingMonth } from '../../server/services/staffingReport'
import type { PlannedMoveInput } from '../../shared/domain/childMoves'
import { addDays } from '../../shared/domain/dates'
import type { OccupancyChild } from '../../shared/domain/occupancy'
import { addChild, addFacility, addGroup, addUser, asChildViewer, createTestDb, documentTypeId, errorCode } from '../helpers/fixtures'

const TODAY = '2026-10-13'
const NOW = new Date('2026-10-13T08:30:00.000Z')
const DAY = '2027-03-01'
const DAY_BEFORE = '2027-02-28'
/** Shortly after midnight in Berlin: the hourly run. */
const at = (day: string) => new Date(`${day}T03:10:00.000Z`)
const TRAEGER = { id: null, name: 'Frau Träger' }
const KEEP_ALL = { contacts: true, health: true, consents: true, documents: true, careType: true, keyEducator: true }
const NOTHING = { documentIds: [], formIds: [], meetingIds: [], pdfIds: [], blocks: [] }
/** Born on the default cutoff (30 June, six years): the school start is 1 September 2027. */
const SCHOOL_START = '2027-09-01'
const BORN_ON_CUTOFF = '2021-06-30'

let db: Db
let krippe: number
let mice: number
let beetles: number
let child: number
let traeger: ChildViewer
let leitung: ChildViewer

beforeEach(() => {
  db = createTestDb()
  krippe = addFacility(db, 'Krippe')
  mice = addGroup(db, 1, 'Mäuse')
  beetles = addGroup(db, krippe, 'Käfer')
  child = addChild(db, 1, { firstName: 'Mia', lastName: 'Sonne', groupId: mice })
  traeger = asChildViewer(addUser(db, 'traeger', 'provider'))
  leitung = asChildViewer(addUser(db, 'leitung', 'admin'))
})

const input = (more: Partial<PlannedMoveInput> = {}): PlannedMoveInput => ({ facilityId: krippe, date: DAY, groupId: null, selection: NOTHING, ...more })
const plan = (id: number, more: Partial<PlannedMoveInput> = {}, now = NOW) => savePlannedMove(db, id, input(more), TRAEGER, now)
const planOf = (id: number) => db.select().from(childPlannedMoves).where(eq(childPlannedMoves.childId, id)).get()
const rowOf = (id: number) => db.select().from(children).where(eq(children.id, id)).get()!
const movedOf = (id: number) => db.select().from(childMoves).where(eq(childMoves.fromChildId, id)).get()
const run = (day: string, now = at(day)) => applyDuePlannedMoves(db, day, now, { error: () => {} })
function addDocument(childId: number, type: string, title: string): number {
  return db.insert(childDocuments).values({
    childId, documentTypeId: documentTypeId(db, 1, type), title, mimeType: 'application/pdf', size: 4, data: Buffer.from('%PDF'), uploadedAt: 'x',
  }).returning({ id: childDocuments.id }).get().id
}
/** Stamped „Kommt“ on the day and not „Geht“. */
function stampIn(childId: number, date: string): number {
  const dayId = db.insert(childAttendanceDays).values({ childId, date }).returning({ id: childAttendanceDays.id }).get().id
  return db.insert(childAttendanceStays).values({ dayId, arrived: 480 }).returning({ id: childAttendanceStays.id }).get().id
}

describe('planning a move', () => {
  it('stores one row per child and changes nothing on the record; saving again changes it', () => {
    const before = rowOf(child)
    expect(plan(child, { groupId: beetles })).toBe(true)
    expect(rowOf(child)).toEqual(before)
    expect(planOf(child)).toMatchObject({ toFacilityId: krippe, toGroupId: beetles, date: DAY, plannedByName: 'Frau Träger', failure: null, failedOn: null })
    expect(plan(child, { date: '2027-04-01' })).toBe(false)
    expect(db.select().from(childPlannedMoves).all()).toMatchObject([{ childId: child, date: '2027-04-01', toGroupId: null }])
  })

  it('takes a day from tomorrow to two years ahead', () => {
    expect(errorCode(() => plan(child, { date: '2026-10-12' }))).toBe('planned_move_day')
    expect(errorCode(() => plan(child, { date: TODAY }))).toBe('planned_move_day')
    expect(errorCode(() => plan(child, { date: '2026-10-14' }))).toBeNull()
    expect(errorCode(() => plan(child, { date: '2028-10-13' }))).toBeNull()
    expect(errorCode(() => plan(child, { date: '2028-10-14' }))).toBe('planned_move_too_late')
    expect(errorCode(() => plan(child, { date: '2027-02-30' }))).toBe('invalid_date')
  })

  it('refuses the own facility, unknown ones, a Vormerkung, an archived and a restricted child', () => {
    expect(errorCode(() => plan(child, { facilityId: 1 }))).toBe('same_facility')
    expect(errorCode(() => plan(child, { facilityId: 999 }))).toBe('facility_not_found')
    expect(errorCode(() => plan(999))).toBe('child_not_found')
    expect(errorCode(() => plan(addChild(db, 1, { admissionStatus: 'waitlist', entryDate: null })))).toBe('planned_move_waitlist')
    expect(errorCode(() => plan(addChild(db, 1, { leftOn: '2026-10-12' })))).toBe('child_archived')
    db.update(children).set({ restrictedOn: '2026-10-01' }).where(eq(children.id, child)).run()
    expect(errorCode(() => plan(child))).toBe('child_restricted')
    moveChildToFacility(db, child, krippe, NOW)
    expect(errorCode(() => plan(child))).toBe('child_already_moved')
  })

  it('refuses a day after the child has left, by its leaving day or by the automatic leaving of school children', () => {
    expect(errorCode(() => plan(addChild(db, 1, { leftOn: DAY_BEFORE })))).toBe('planned_move_after_leaving')
    expect(errorCode(() => plan(addChild(db, 1, { leftOn: DAY })))).toBeNull()
    const schoolChild = addChild(db, 1, { birthDate: BORN_ON_CUTOFF, groupId: mice })
    expect(errorCode(() => plan(schoolChild, { date: '2027-09-02' }))).toBeNull()
    setAutoLeave(db, 1, true, TODAY, schoolLeavers(db, 1, TODAY))
    expect(errorCode(() => plan(schoolChild, { date: '2027-09-02' }))).toBe('planned_move_after_auto_leave')
    expect(errorCode(() => plan(schoolChild, { date: SCHOOL_START }))).toBeNull()
  })

  it('refuses a facility whose automatic leaving would take the child on that day', () => {
    setAutoLeave(db, krippe, true, TODAY, [])
    const schoolChild = addChild(db, 1, { birthDate: BORN_ON_CUTOFF })
    expect(errorCode(() => plan(schoolChild, { date: SCHOOL_START }))).toBe('school_start_reached')
    expect(errorCode(() => plan(schoolChild, { date: '2027-08-31' }))).toBeNull()
  })

  it('takes only a group of the new facility, none for school children; the preview offers exactly those', () => {
    const hort = addGroup(db, krippe, 'Hort')
    setGroupForSchoolChildren(db, hort, true)
    expect(errorCode(() => plan(child, { groupId: mice }))).toBe('group_not_found')
    expect(errorCode(() => plan(child, { groupId: hort }))).toBe('move_school_group')
    expect(childMovePreview(db, child, krippe, NOW).groups).toEqual([{ id: beetles, name: 'Käfer' }])
    // The immediate move likewise, and nothing is moved.
    expect(errorCode(() => moveChildToFacility(db, child, krippe, NOW, { groupId: mice }))).toBe('group_not_found')
    expect(errorCode(() => moveChildToFacility(db, child, krippe, NOW, { groupId: hort }))).toBe('move_school_group')
    expect(rowOf(child).leftOn).toBeNull()
  })

  it('is deleted by hand, with the child, by a leaving day before it, and with an immediate move', () => {
    plan(child)
    removePlannedMove(db, child)
    expect(errorCode(() => removePlannedMove(db, child))).toBe('planned_move_not_found')
    expect(errorCode(() => removePlannedMove(db, 999))).toBe('child_not_found')

    plan(child)
    leaveChild(db, 1, child, DAY, TODAY)
    expect(planOf(child)).toBeDefined()
    leaveChild(db, 1, child, DAY_BEFORE, TODAY)
    expect(planOf(child)).toBeUndefined()

    const second = addChild(db, 1, { groupId: mice })
    plan(second)
    moveChildToFacility(db, second, krippe, NOW)
    expect(planOf(second)).toBeUndefined()

    const third = addChild(db, 1, { entryDate: null, plannedEntryDate: '2027-01-01' })
    plan(third)
    deleteChild(db, 1, third)
    expect(planOf(third)).toBeUndefined()
  })

  it('goes with the target facility; the group only empties the choice', () => {
    plan(child, { groupId: beetles })
    deleteGroup(db, krippe, beetles, TODAY)
    expect(planOf(child)).toMatchObject({ toGroupId: null })
    const other = db.insert(facilities).values({ name: 'Hort Nord' }).returning({ id: facilities.id }).get().id
    plan(child, { facilityId: other })
    db.delete(facilities).where(eq(facilities.id, other)).run()
    expect(planOf(child)).toBeUndefined()
    expect(rowOf(child).facilityId).toBe(1)
  })

  it('gives the dialog back what was ticked, as it stands now', () => {
    const measles = addDocument(child, 'Masernnachweis', 'Impfpass')
    addDocument(child, 'Ärztliches Attest', 'Attest A')
    plan(child, { groupId: beetles, selection: { ...NOTHING, documentIds: [measles], blocks: ['notes'] } })
    const later = addDocument(child, 'Masernnachweis', 'Zweite Impfung')
    expect(plannedMoveForEdit(db, child, NOW)).toEqual({
      facilityId: krippe, date: DAY, groupId: beetles, selection: { ...NOTHING, documentIds: [measles, later], blocks: ['notes'] },
    })
    expect(errorCode(() => plannedMoveForEdit(db, addChild(db, 1), NOW))).toBe('planned_move_not_found')
  })
})

describe('the day of a planned move', () => {
  it('moves the child in the daily run on that day, not before, into the chosen group, with the planner as mover', () => {
    const planner = addUser(db, 'planerin', 'provider')
    savePlannedMove(db, child, input({ groupId: beetles }), { id: planner.id, name: 'Paula Planerin' }, NOW)
    expect(runDaily(db, DAY_BEFORE, { info: () => {}, error: () => {} }, at(DAY_BEFORE)).moved).toBe(0)
    expect(rowOf(child).leftOn).toBeNull()

    expect(runDaily(db, DAY, { info: () => {}, error: () => {} }, at(DAY)).moved).toBe(1)
    const move = movedOf(child)!
    expect(move).toMatchObject({ date: DAY, toFacilityId: krippe, movedByUserId: planner.id, movedByName: 'Paula Planerin' })
    expect(rowOf(child)).toMatchObject({ facilityId: 1, leftOn: DAY_BEFORE })
    expect(rowOf(move.toChildId!)).toMatchObject({ facilityId: krippe, facilitySince: DAY, groupId: beetles, leftOn: null })
    expect(db.select().from(childGroupChanges).where(eq(childGroupChanges.childId, move.toChildId!)).all()).toMatchObject([{ fromDate: null, groupId: beetles }])
    expect(JSON.parse(move.protocol).todo).not.toContainEqual({ kind: 'chooseGroup' })
    expect(planOf(child)).toBeUndefined()
    // The app acts at night, so the entry names it and who planned the move.
    expect(db.select().from(accessLog).where(eq(accessLog.action, 'child.move')).all()).toMatchObject([{
      actorUserId: null, actorName: 'App (geplant von Paula Planerin)', device: 'office', facilityId: 1, subjectId: child, objectId: move.toChildId,
      detail: 'nach Krippe (geplant)',
    }])
    // Once more: nothing.
    expect(run(DAY)).toBe(0)
  })

  it('takes what was added until then in the ticked categories, and nothing of the others', () => {
    addDocument(child, 'Masernnachweis', 'Impfpass')
    const attest = addDocument(child, 'Ärztliches Attest', 'Attest A')
    addDocument(child, 'Ärztliches Attest', 'Attest B')
    const measles = db.select().from(childDocuments).all().find(doc => doc.title === 'Impfpass')!.id
    plan(child, { selection: { ...NOTHING, documentIds: [measles, attest, 9999], blocks: ['notes'] } })
    addDocument(child, 'Masernnachweis', 'Zweite Impfung')
    addDocument(child, 'Ärztliches Attest', 'Attest C')
    addDocument(child, 'Betreuungsvertrag', 'Vertrag')
    db.insert(childNotes).values({ childId: child, date: '2027-01-05', text: 'neu', createdAt: 'x', createdByName: 'Eva' }).run()
    db.insert(childContacts).values([{ childId: child, name: 'Oma' }, { childId: child, name: 'Bernd', contactBan: true }]).run()

    run(DAY)
    const newId = movedOf(child)!.toChildId!
    const titles = db.select({ title: childDocuments.title }).from(childDocuments).where(eq(childDocuments.childId, newId)).all().map(doc => doc.title)
    expect(titles).toEqual(['Impfpass', 'Attest A', 'Zweite Impfung'])
    expect(db.select().from(childNotes).where(eq(childNotes.childId, newId)).all()).toHaveLength(1)
    // The contacts were not ticked; a contact ban goes along always.
    expect(db.select().from(childContacts).where(eq(childContacts.childId, newId)).all().map(contact => contact.name)).toEqual(['Bernd'])
  })

  it('moves without a group when the chosen one is for school children by then', () => {
    plan(child, { groupId: beetles })
    db.update(groups).set({ forSchoolChildren: true }).where(eq(groups.id, beetles)).run()
    expect(run(DAY)).toBe(1)
    const move = movedOf(child)!
    expect(rowOf(move.toChildId!).groupId).toBeNull()
    expect(JSON.parse(move.protocol).todo).toContainEqual({ kind: 'chooseGroup' })
  })

  it('moves on the day the server is back when it was off, with that day', () => {
    plan(child)
    expect(run('2027-03-05')).toBe(1)
    expect(rowOf(child).leftOn).toBe('2027-03-04')
    expect(movedOf(child)).toMatchObject({ date: '2027-03-05' })
  })

  it('applies a planned group change before the day and drops one from the day on', () => {
    const bears = addGroup(db, 1, 'Bären')
    const change = (id: number, date: string) => planGroupChange(db, leitung, 1, id, { groupId: bears, date, keep: KEEP_ALL }, TODAY, NOW)
    const later = addChild(db, 1, { groupId: mice })
    change(child, DAY_BEFORE)
    change(later, DAY)
    plan(child)
    plan(later)
    expect(runDaily(db, DAY, { info: () => {}, error: () => {} }, at(DAY)).moved).toBe(2)
    expect(rowOf(child).groupId).toBe(bears)
    // Due on the move day: the daily run applied it just before, so the old record ends in that group.
    expect(rowOf(later)).toMatchObject({ leftOn: DAY_BEFORE })
    expect(db.select().from(childGroupChanges).where(eq(childGroupChanges.childId, later)).all().every(row => row.appliedAt !== null)).toBe(true)
  })

  it('moves a child on its school start day before the automatic leaving takes it', () => {
    const schoolChild = addChild(db, 1, { birthDate: BORN_ON_CUTOFF, groupId: mice })
    setAutoLeave(db, 1, true, TODAY, schoolLeavers(db, 1, TODAY))
    plan(schoolChild, { date: SCHOOL_START })
    expect(runDaily(db, SCHOOL_START, { info: () => {}, error: () => {} }, at(SCHOOL_START))).toMatchObject({ moved: 1, deregistered: 0 })
    expect(rowOf(schoolChild).leftOn).toBe('2027-08-31')
  })
})

describe('a planned move that does not work', () => {
  it('leaves the child where it is, keeps the reason and tries again; each child on its own', () => {
    const second = addChild(db, 1, { firstName: 'Ben', lastName: 'Kurz' })
    plan(child)
    plan(second)
    const stay = stampIn(child, DAY)
    expect(run(DAY)).toBe(1)
    expect(movedOf(second)).toBeDefined()
    expect(rowOf(child)).toMatchObject({ facilityId: 1, leftOn: null })
    expect(planOf(child)).toMatchObject({ failure: 'child_present_today', failedOn: DAY })
    expect(db.select().from(accessLog).all().filter(entry => entry.subjectId === child)).toEqual([])
    expect(plannedMoveOf(db, traeger, child)).toEqual({
      date: DAY, facilityName: 'Krippe', groupName: null, plannedByName: 'Frau Träger', failure: 'child_present_today', failedOn: DAY,
    })

    // „Geht“ was stamped: the next hourly run moves it.
    db.update(childAttendanceStays).set({ left: 900 }).where(eq(childAttendanceStays.id, stay)).run()
    expect(run(DAY)).toBe(1)
    expect(movedOf(child)).toMatchObject({ date: DAY, arrivesNextDay: true })
  })

  it('refuses a child restricted, archived or turned into a Vormerkung since', () => {
    plan(child)
    db.update(children).set({ restrictedOn: '2027-01-01' }).where(eq(children.id, child)).run()
    expect(run(DAY)).toBe(0)
    expect(planOf(child)).toMatchObject({ failure: 'child_restricted' })
    db.update(children).set({ restrictedOn: null, leftOn: DAY }).where(eq(children.id, child)).run()
    expect(run('2027-03-05')).toBe(0)
    expect(planOf(child)).toMatchObject({ failure: 'child_archived', failedOn: '2027-03-05' })
  })

  it('logs an unexpected error without the message (it could quote the record) and stores it as such', () => {
    plan(child)
    db.update(childPlannedMoves).set({ choice: 'Mia Sonne {' }).where(eq(childPlannedMoves.childId, child)).run()
    const error = vi.fn()
    expect(applyDuePlannedMoves(db, DAY, at(DAY), { error })).toBe(0)
    expect(planOf(child)).toMatchObject({ failure: 'unexpected', failedOn: DAY })
    expect(error).toHaveBeenCalledTimes(1)
    expect(error.mock.calls[0]!.join(' ')).toBe(`Planned move ${planOf(child)!.id} failed: SyntaxError`)
  })

  it('reminds the Träger in every facility, with a link only from the child\'s own; gone once changed or deleted', () => {
    plan(child)
    stampIn(child, DAY)
    const moves = (viewer: ChildViewer) => listReminders(db, viewer, DAY).filter(item => item.kind === 'plannedMove')
    expect(moves(traeger)).toEqual([])
    run(DAY)
    const base = { kind: 'plannedMove', date: DAY, state: 'overdue', name: 'Mia Sonne' }
    expect(moves(traeger)).toMatchObject([{ ...base, childId: child, plannedMove: { toFacility: 'Krippe', fromFacility: null, failure: 'child_present_today' } }])
    expect(moves({ ...traeger, facilityId: krippe })).toMatchObject([{ ...base, childId: null, plannedMove: { fromFacility: 'Kindergarten' } }])
    expect(moves(leitung)).toEqual([])
    expect(moves({ ...traeger, onTablet: true })).toEqual([])
    savePlannedMove(db, child, input({ date: '2027-03-08' }), TRAEGER, at(DAY))
    expect(moves(traeger)).toEqual([])
  })

  it('is deleted by a leaving day before its next try', () => {
    plan(child)
    stampIn(child, DAY)
    run(DAY)
    leaveChild(db, 1, child, '2027-03-02', DAY)
    expect(planOf(child)).toBeDefined()
    leaveChild(db, 1, child, DAY, DAY)
    expect(planOf(child)).toBeUndefined()
  })
})

describe('the Belegung with a planned move', () => {
  const inOf = (list: OccupancyChild[], day: string) =>
    list.some(entry => entry.id === child && entry.start !== null && entry.start <= day && (entry.end === null || entry.end >= day))
  const old = () => occupancyChildren(db, 1).children
  const fresh = () => occupancyChildren(db, krippe).children
  /** In how many facilities the child counts on each day of the window. */
  const countedOn = (from: string, days: number) => Array.from({ length: days }, (_, index) => addDays(from, index))
    .map(day => Number(inOf(old(), day)) + Number(inOf(fresh(), day)))
  const names = (facilityId: number, year: number, month: number, options = {}) => {
    const cell = occupancyTable(db, facilityId, year, options).total.cells[month]!
    return [...cell.present, ...cell.fresh]
  }
  const FEB = 5
  const MAR = 6

  it('counts the child once on every day: in the old facility until the day before, in the new one from the day', () => {
    plan(child, { groupId: beetles })
    expect(old().find(entry => entry.id === child)).toMatchObject({ end: DAY_BEFORE })
    expect(fresh()).toEqual([{ id: child, start: DAY, end: '2028-08-31', groups: [{ from: null, groupId: beetles }] }])
    expect(new Set(countedOn('2027-02-01', 60))).toEqual(new Set([1]))

    expect(names(1, 2026, FEB)).toMatchObject([{ id: child, name: 'Mia Sonne', to: DAY_BEFORE }])
    expect(names(1, 2026, MAR)).toEqual([])
    expect(names(krippe, 2026, FEB)).toEqual([])
    // Named with where it comes from, without its id (the record is not here).
    expect(names(krippe, 2026, MAR)).toEqual([{ id: null, name: 'Mia Sonne', from: DAY, to: '2028-08-31', comesFrom: 'Kindergarten' }])
    expect(names(krippe, 2026, MAR, { hideIncoming: true })).toEqual([{ id: null, name: '', from: DAY, to: '2028-08-31', comesFrom: '' }])
    expect(occupancyTable(db, krippe, 2026).rows.find(row => row.groupId === beetles)!.cells[MAR]!.fresh).toHaveLength(1)
  })

  it('shows the same after the move as before it', () => {
    plan(child, { groupId: beetles })
    const shown = () => [1, krippe].map(facilityId => occupancyTable(db, facilityId, 2026).rows.map(row => row.cells.map(cell => [cell.present.length, cell.fresh.length])))
    const before = shown()
    run(DAY)
    expect(shown()).toEqual(before)
  })

  it('counts a child whose move did not work in the old facility up to the last try, then in the new one', () => {
    plan(child)
    stampIn(child, DAY)
    run(DAY)
    expect(old().find(entry => entry.id === child)).toMatchObject({ end: DAY })
    expect(fresh()).toMatchObject([{ start: '2027-03-02', groups: [{ groupId: null }] }])
    expect(new Set(countedOn('2027-02-01', 60))).toEqual(new Set([1]))
  })

  it('counts a child that starts only after the move day never in the old facility', () => {
    const later = addChild(db, 1, { entryDate: null, plannedEntryDate: '2027-04-01' })
    plan(later)
    expect(old().map(entry => entry.id)).toEqual([child])
    expect(fresh()).toMatchObject([{ id: later, start: '2027-04-01' }])
    expect(occupancyTable(db, 1, 2026)).toMatchObject({ undated: [], inconsistent: [] })
    // Without a contract start it stays among the undated of its own facility only.
    const undated = addChild(db, 1, { entryDate: null })
    plan(undated)
    expect(occupancyTable(db, 1, 2026).undated.map(entry => entry.id)).toEqual([undated])
    expect(occupancyTable(db, krippe, 2026).undated).toEqual([])
  })

  it('keeps a later leaving day in the new facility and the school start of the old one', () => {
    db.update(children).set({ leftOn: '2027-07-31' }).where(eq(children.id, child)).run()
    plan(child)
    expect(fresh()).toMatchObject([{ start: DAY, end: '2027-07-31' }])
    const schoolChild = addChild(db, 1, { birthDate: BORN_ON_CUTOFF })
    plan(schoolChild, { date: '2027-12-01' })
    expect(old().find(entry => entry.id === schoolChild)).toMatchObject({ end: '2027-08-31' })
  })

  it('warns of the places and the age limits it takes over in the new facility, never in the old one', () => {
    db.update(groups).set({ capacity: 1 }).where(eq(groups.id, beetles)).run()
    db.insert(groupAgeLimits).values({ groupId: beetles, fromYears: 0, toYears: 7, maxChildren: 1 }).run()
    addChild(db, krippe, { groupId: beetles })
    const before = capacityCells(db, krippe, child, TODAY)
    const ageBefore = ageLimitCells(db, krippe, child, TODAY)
    plan(child, { groupId: beetles })
    expect(capacityWarnings(db, traeger, krippe, child, before, TODAY)).toMatchObject([{ kind: 'group', name: 'Käfer', count: 2, capacity: 1, year: 2027, month: 3 }])
    expect(ageLimitWarnings(db, traeger, krippe, child, ageBefore, TODAY)).toMatchObject([{ groupId: beetles, count: 2, year: 2027, month: 3 }])
  })

  it('counts in the Personalschlüssel as in the Belegung, without Betreuungsform', () => {
    plan(child, { groupId: beetles })
    expect(staffingMonth(db, 1, 2027, 3).total.children.total).toBe(0)
    expect(staffingMonth(db, krippe, 2027, 3).total).toMatchObject({ children: { total: 1 }, childrenWithoutCareType: 1 })
  })
})

describe('who sees a planned move', () => {
  it('the new facility: name, birth date, day, group and origin – nothing else, nobody below the Leitung, not the tablet', () => {
    plan(child, { groupId: beetles })
    const there = asChildViewer(addUser(db, 'krippe-leitung', 'admin', null, krippe), krippe)
    const listed = incomingChildren(db, there)
    expect(listed).toEqual([{ name: 'Mia Sonne', birthDate: '2022-03-15', date: DAY, groupName: 'Käfer', fromFacility: 'Kindergarten' }])
    expect(incomingChildren(db, leitung)).toEqual([])
    expect(errorCode(() => incomingChildren(db, { ...there, onTablet: true }))).toBe('forbidden')
    const lead = asChildViewer(addUser(db, 'gina', 'group_lead', null, krippe), krippe)
    expect(errorCode(() => incomingChildren(db, lead))).toBe('forbidden')
    // The record stays the other facility's, and the lists of the new one do not hold the child.
    expect(errorCode(() => getChild(db, there, child, TODAY, NOW))).toBe('child_not_found')
    expect(listPlanned(db, there, TODAY)).toMatchObject({ waitlist: [], contracted: [] })
  })

  it('the old facility: Leitung and Träger in the office; nobody else', () => {
    plan(child)
    expect(getChild(db, leitung, child, TODAY, NOW).plannedMove).toMatchObject({ date: DAY, facilityName: 'Krippe', failure: null })
    expect(getChild(db, traeger, child, TODAY, NOW).plannedMove).toMatchObject({ date: DAY })
    expect(getChild(db, { ...leitung, onTablet: true }, child, TODAY, NOW).plannedMove).toBeNull()
    const lead = asChildViewer(addUser(db, 'gina', 'group_lead'))
    expect(getChild(db, lead, child, TODAY, NOW).plannedMove).toBeNull()
  })

  it('names the day in the list „Schulkinder zum 1.9.“ in the office, because „abmelden“ deletes the planned move', () => {
    const schoolChild = addChild(db, 1, { birthDate: BORN_ON_CUTOFF })
    plan(schoolChild, { date: SCHOOL_START })
    expect(upcomingSchoolChildren(db, 1, '2027-04-01', { withMoves: true })).toMatchObject([{ id: schoolChild, movesOn: SCHOOL_START }])
    expect(upcomingSchoolChildren(db, 1, '2027-04-01')[0]).not.toHaveProperty('movesOn')
  })

  it('keeps the planner\'s name when the account goes', () => {
    const planner = addUser(db, 'planerin', 'provider')
    savePlannedMove(db, child, input(), { id: planner.id, name: 'Paula Planerin' }, NOW)
    db.delete(users).where(eq(users.id, planner.id)).run()
    expect(planOf(child)).toMatchObject({ plannedByUserId: null, plannedByName: 'Paula Planerin' })
    run(DAY)
    expect(movedOf(child)).toMatchObject({ movedByUserId: null, movedByName: 'Paula Planerin' })
  })
})
