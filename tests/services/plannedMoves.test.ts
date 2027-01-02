import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../../server/db/client'
import {
  accessLog, childAttendanceDays, childAttendanceStays, childContacts, childDocuments, childGroupChanges, childMoves, childNotes, childPlannedMoves,
  children, facilities, forms, formTemplates, groupAgeLimits, groups, templateCategories, users,
} from '../../server/db/schema'
import type { ChildViewer } from '../../server/lib/childViewer'
import { ageLimitCells, ageLimitWarnings } from '../../server/services/ageLimits'
import { capacityCells, capacityWarnings } from '../../server/services/capacityWarnings'
import { planGroupChange } from '../../server/services/childGroupChanges'
import { childMovePreview, moveChildToFacility } from '../../server/services/childMoves'
import { deleteChild, getChild, leaveChild, listArchive, listPlanned, unleaveChild, updateChildMaster } from '../../server/services/children'
import { runDaily } from '../../server/services/dailyRun'
import { deleteGroup, setGroupForSchoolChildren } from '../../server/services/groups'
import { occupancyTable, upcomingSchoolChildren } from '../../server/services/occupancy'
import {
  applyDuePlannedMoves, dismissEndedMove, incomingChildren, plannedMoveForEdit, plannedMoveOf, removePlannedMove, savePlannedMove,
} from '../../server/services/plannedMoves'
import { moveDays } from '../../server/services/moveDays'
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

  it('refuses the own facility, unknown ones, a Vormerkung, a restricted child and one moved already', () => {
    expect(errorCode(() => plan(child, { facilityId: 1 }))).toBe('same_facility')
    expect(errorCode(() => plan(child, { facilityId: 999 }))).toBe('facility_not_found')
    expect(errorCode(() => plan(999))).toBe('child_not_found')
    expect(errorCode(() => plan(addChild(db, 1, { admissionStatus: 'waitlist', entryDate: null })))).toBe('planned_move_waitlist')
    db.update(children).set({ restrictedOn: '2026-10-01' }).where(eq(children.id, child)).run()
    expect(errorCode(() => plan(child))).toBe('child_restricted')
    moveChildToFacility(db, child, krippe, NOW)
    expect(errorCode(() => plan(child))).toBe('child_already_moved')
  })

  it('takes any day after the leaving day, with a gap too, and a child that has left already', () => {
    for (const leftOn of [DAY, DAY_BEFORE, '2027-01-31', TODAY, '2026-10-12', '2026-07-31']) {
      expect(errorCode(() => plan(addChild(db, 1, { leftOn }))), leftOn).toBeNull()
    }
    const restricted = addChild(db, 1, { leftOn: '2026-07-31' })
    db.update(children).set({ restrictedOn: '2026-10-01' }).where(eq(children.id, restricted)).run()
    expect(errorCode(() => plan(restricted))).toBe('child_restricted')
  })

  it('refuses a day after the automatic leaving of school children', () => {
    const schoolChild = addChild(db, 1, { birthDate: BORN_ON_CUTOFF, groupId: mice })
    expect(errorCode(() => plan(schoolChild, { date: '2027-09-02' }))).toBeNull()
    setAutoLeave(db, 1, true, TODAY, schoolLeavers(db, 1, TODAY))
    expect(errorCode(() => plan(schoolChild, { date: '2027-09-02' }))).toBe('planned_move_after_auto_leave')
    expect(errorCode(() => plan(schoolChild, { date: SCHOOL_START }))).toBeNull()
  })

  it('goes into a facility with automatic leaving on and after the school start too: it never takes the child there', () => {
    setAutoLeave(db, krippe, true, TODAY, [])
    const schoolChild = addChild(db, 1, { birthDate: BORN_ON_CUTOFF })
    plan(schoolChild, { date: SCHOOL_START })
    for (const day of [SCHOOL_START, '2027-09-02', '2028-09-01']) {
      expect(runDaily(db, day, { info: () => {}, error: () => {} }, at(day)), day).toMatchObject({ moved: day === SCHOOL_START ? 1 : 0, deregistered: 0 })
    }
    const movedId = movedOf(schoolChild)!.toChildId!
    expect(rowOf(movedId)).toMatchObject({ facilityId: krippe, facilitySince: SCHOOL_START, leftOn: null })
    expect(occupancyChildren(db, krippe).children).toMatchObject([{ id: movedId, start: SCHOOL_START, end: null }])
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

  it('is deleted by hand, with the child, and with an immediate move', () => {
    plan(child)
    removePlannedMove(db, child, TODAY)
    expect(errorCode(() => removePlannedMove(db, child, TODAY))).toBe('planned_move_not_found')
    expect(errorCode(() => removePlannedMove(db, 999, TODAY))).toBe('child_not_found')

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

  it('applies a planned group change up to and on the day, and drops a later one', () => {
    const bears = addGroup(db, 1, 'Bären')
    const change = (id: number, date: string) => planGroupChange(db, leitung, 1, id, { groupId: bears, date, keep: KEEP_ALL }, TODAY, NOW)
    const onTheDay = addChild(db, 1, { groupId: mice })
    const later = addChild(db, 1, { groupId: mice })
    change(child, DAY_BEFORE)
    change(onTheDay, DAY)
    change(later, addDays(DAY, 1))
    plan(child)
    plan(onTheDay)
    plan(later)
    expect(runDaily(db, DAY, { info: () => {}, error: () => {} }, at(DAY)).moved).toBe(3)
    expect(rowOf(child).groupId).toBe(bears)
    // Due on the move day: the daily run applied it just before, so the old record ends in that group.
    expect(rowOf(onTheDay)).toMatchObject({ groupId: bears, leftOn: DAY_BEFORE })
    expect(rowOf(later)).toMatchObject({ groupId: mice, leftOn: DAY_BEFORE })
    expect(db.select().from(childGroupChanges).all().filter(row => row.appliedAt === null)).toEqual([])
  })

  it('never takes a document or Bogen that was there and not ticked, wherever it is filed by then', () => {
    const category = (name: string) => db.insert(templateCategories).values({ facilityId: 1, name }).returning({ id: templateCategories.id }).get().id
    const [ticked, other] = [category('Beobachtung'), category('Vertrag')]
    const template = (categoryId: number) => db.insert(formTemplates)
      .values({ facilityId: 1, kind: 'observation', name: `Vorlage ${categoryId}`, categoryId, content: '{}', createdAt: 'x', updatedAt: 'x' }).returning({ id: formTemplates.id }).get().id
    const [tickedTemplate, otherTemplate] = [template(ticked), template(other)]
    const form = (title: string, templateId: number) => db.insert(forms).values({
      facilityId: 1, kind: 'observation', childId: child, title, templateId, formDate: '2026-10-01', content: '{}', createdAt: 'x', updatedAt: 'x',
    }).returning({ id: forms.id }).get().id
    const measles = addDocument(child, 'Masernnachweis', 'Impfpass')
    const left = addDocument(child, 'Ärztliches Attest', 'nicht angehakt')
    const taken = form('angehakt', tickedTemplate)
    form('nicht angehakt', otherTemplate)
    plan(child, { selection: { ...NOTHING, documentIds: [measles], formIds: [taken] } })

    // Both are filed under a ticked category before the day; what is new follows its category on the day.
    db.update(childDocuments).set({ documentTypeId: documentTypeId(db, 1, 'Masernnachweis') }).where(eq(childDocuments.id, left)).run()
    db.update(formTemplates).set({ categoryId: ticked }).where(eq(formTemplates.id, otherTemplate)).run()
    addDocument(child, 'Masernnachweis', 'neu')
    form('neu', otherTemplate)
    expect(plannedMoveForEdit(db, child, NOW).selection.documentIds).not.toContain(left)
    run(DAY)
    const newId = movedOf(child)!.toChildId!
    expect(db.select().from(childDocuments).where(eq(childDocuments.childId, newId)).all().map(doc => doc.title)).toEqual(['Impfpass', 'neu'])
    expect(db.select().from(forms).where(eq(forms.childId, newId)).all().map(row => row.title)).toEqual(['angehakt', 'neu'])
  })

  it('names the absences entered after the move day in the protocol, days only, and in the preview; likewise for today\'s move', () => {
    const absent = (id: number, date: string) => db.insert(childAttendanceDays).values({ childId: id, date, absence: 'sick' }).run()
    // Monday the move; Tuesday, Friday and the next Monday (one range over the weekend).
    for (const date of [DAY, '2027-03-02', '2027-03-05', '2027-03-08']) absent(child, date)
    expect(childMovePreview(db, child, krippe, NOW).absences).toEqual([DAY, '2027-03-02', '2027-03-05', '2027-03-08'])
    plan(child, { groupId: beetles })
    run(DAY)
    const todoOf = (id: number) => JSON.parse(movedOf(id)!.protocol).todo
    expect(todoOf(child)).toEqual([{ kind: 'enterAbsences', ranges: [{ from: '2027-03-02', to: '2027-03-02' }, { from: '2027-03-05', to: '2027-03-08' }] }])
    expect(movedOf(child)).toMatchObject({ arrivesNextDay: true })
    expect(db.select().from(childAttendanceDays).where(eq(childAttendanceDays.childId, movedOf(child)!.toChildId!)).all()).toEqual([])

    const second = addChild(db, 1)
    absent(second, '2026-10-14')
    moveChildToFacility(db, second, krippe, NOW)
    expect(todoOf(second)).toContainEqual({ kind: 'enterAbsences', ranges: [{ from: '2026-10-14', to: '2026-10-14' }] })
    const third = addChild(db, 1)
    absent(third, '2026-10-12')
    moveChildToFacility(db, third, krippe, NOW)
    expect(todoOf(third)).toEqual([{ kind: 'chooseGroup' }])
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

  it('refuses a child restricted since', () => {
    plan(child)
    db.update(children).set({ restrictedOn: '2027-01-01' }).where(eq(children.id, child)).run()
    expect(run(DAY)).toBe(0)
    expect(planOf(child)).toMatchObject({ failure: 'child_restricted', failedOn: DAY })
  })

  it('stays for a child the automatic leaving would take on that very day, over several runs, and moves it once it can', () => {
    const daily = (day: string) => runDaily(db, day, { info: () => {}, error: () => {} }, at(day))
    const [restricted, present] = ['Rana', 'Theo'].map(firstName => addChild(db, 1, { firstName, birthDate: BORN_ON_CUTOFF, groupId: mice }))
    setAutoLeave(db, 1, true, TODAY, schoolLeavers(db, 1, TODAY))
    plan(restricted!, { date: SCHOOL_START })
    plan(present!, { date: SCHOOL_START })
    // A Sperrvermerk for the one, the other is stamped in at every run.
    db.update(children).set({ restrictedOn: '2027-06-01' }).where(eq(children.id, restricted!)).run()
    for (const day of [SCHOOL_START, '2027-09-02', '2027-09-20']) stampIn(present!, day)
    for (const day of [SCHOOL_START, SCHOOL_START, '2027-09-02', '2027-09-20']) {
      expect(daily(day), day).toMatchObject({ moved: 0, deregistered: 0 })
      expect(planOf(restricted!), day).toMatchObject({ failure: 'child_restricted', failedOn: day })
      expect(planOf(present!), day).toMatchObject({ failure: 'child_present_today', failedOn: day })
      expect(rowOf(restricted!).leftOn).toBeNull()
      expect(schoolLeavers(db, 1, day)).toEqual([])
      expect(listReminders(db, traeger, day).filter(item => item.kind === 'plannedMove')).toHaveLength(2)
    }
    // Deleting the plan would hand the child to the next run, so it is refused like any such edit.
    expect(errorCode(() => removePlannedMove(db, present!, '2027-09-20'))).toBe('would_deregister')
    // Changing it to a later day than the leaving likewise.
    expect(errorCode(() => plan(present!, { date: '2027-10-01' }, at('2027-09-20')))).toBe('planned_move_after_auto_leave')
    // The way the refusal names for a child that really goes: deregister by hand, then delete the plan (it stays until then).
    const goes = addChild(db, 1, { firstName: 'Uli', birthDate: BORN_ON_CUTOFF, groupId: mice })
    db.insert(childPlannedMoves).values({ ...planOf(present!)!, id: undefined, childId: goes }).run()
    expect(errorCode(() => removePlannedMove(db, goes, '2027-09-20'))).toBe('would_deregister')
    leaveChild(db, 1, goes, '2027-09-20', '2027-09-20')
    expect(planOf(goes)).toMatchObject({ failure: 'child_present_today' })
    removePlannedMove(db, goes, '2027-09-20')
    expect(planOf(goes)).toBeUndefined()

    db.update(children).set({ restrictedOn: null }).where(eq(children.id, restricted!)).run()
    expect(daily('2027-09-21')).toMatchObject({ moved: 2, deregistered: 0 })
    expect(rowOf(present!).leftOn).toBe('2027-09-20')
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

})

describe('a planned move and a leaving', () => {
  const notices = (viewer: ChildViewer, day = TODAY) => listReminders(db, viewer, day).filter(item => item.kind === 'plannedMove')
  const daily = (day: string) => runDaily(db, day, { info: () => {}, error: () => {} }, at(day))

  it('stays when the child leaves by hand, before or after the move day, and when that is taken back', () => {
    plan(child, { groupId: beetles })
    for (const leftOn of ['2027-07-31', DAY_BEFORE, '2027-01-31']) {
      leaveChild(db, 1, child, leftOn, TODAY)
      expect(planOf(child), leftOn).toMatchObject({ date: DAY, failure: null })
    }
    expect(notices(traeger)).toEqual([])
    unleaveChild(db, 1, child, TODAY)
    expect(planOf(child)).toMatchObject({ date: DAY, failure: null })
    expect(occupancyChildren(db, 1).children).toMatchObject([{ id: child, end: DAY_BEFORE }])
  })

  it('moves the child on its day though it has left and is archived; the official leaving day stays, the new record has none', () => {
    plan(child, { groupId: beetles })
    leaveChild(db, 1, child, '2027-01-31', TODAY)
    expect(daily('2027-02-01').moved).toBe(0)
    // Visible, changeable and deletable in the archived record.
    const archived = getChild(db, traeger, child, '2027-02-10', at('2027-02-10'))
    expect(archived).toMatchObject({ status: 'archived', leftOn: '2027-01-31', plannedMove: { date: DAY, facilityName: 'Krippe' } })
    expect(plan(child, { groupId: beetles, date: '2027-03-02' }, at('2027-02-10'))).toBe(false)
    removePlannedMove(db, child, '2027-02-10')
    plan(child, { groupId: beetles }, at('2027-02-10'))

    expect(daily(DAY).moved).toBe(1)
    const newId = movedOf(child)!.toChildId!
    expect(rowOf(child)).toMatchObject({ leftOn: '2027-01-31' })
    expect(rowOf(newId)).toMatchObject({ facilityId: krippe, facilitySince: DAY, groupId: beetles, leftOn: null })
    expect(getChild(db, { ...traeger, facilityId: krippe }, newId, DAY, at(DAY))).toMatchObject({ status: 'active', canEdit: true })
    expect(listArchive(db, 1, DAY)).toMatchObject([{ id: child, leftOn: '2027-01-31', movedTo: { facilityName: 'Krippe', date: DAY } }])
  })

  it('brings the leaving forward to the day before when the move day is on or before it', () => {
    for (const leftOn of [DAY, '2027-07-31']) {
      const id = addChild(db, 1, { leftOn })
      plan(id)
      run(DAY)
      expect(rowOf(id).leftOn, leftOn).toBe(DAY_BEFORE)
      expect(rowOf(movedOf(id)!.toChildId!).leftOn, leftOn).toBeNull()
    }
  })

  it('tries a refused move of a child that has left again, like any other', () => {
    plan(child)
    leaveChild(db, 1, child, '2027-01-31', TODAY)
    db.update(children).set({ restrictedOn: '2027-02-01' }).where(eq(children.id, child)).run()
    expect(run(DAY)).toBe(0)
    expect(planOf(child)).toMatchObject({ failure: 'child_restricted', failedOn: DAY })
    db.update(children).set({ restrictedOn: null }).where(eq(children.id, child)).run()
    expect(run('2027-03-02')).toBe(1)
    expect(rowOf(child).leftOn).toBe('2027-01-31')
  })

  it('does not leave the move day to the old facility for an absence entered there after the leaving day', () => {
    db.insert(childAttendanceDays).values({ childId: child, date: DAY, absence: 'vacation' }).run()
    plan(child)
    leaveChild(db, 1, child, DAY_BEFORE, TODAY)
    run(DAY)
    expect(movedOf(child)).toMatchObject({ arrivesNextDay: false })
    expect(moveDays(db, [rowOf(child)], DAY, DAY).size).toBe(0)
  })

  it('names the planned move in the archive: with day and facility in the office, only that there is one at the tablet', () => {
    const left = addChild(db, 1, { leftOn: '2026-09-30' })
    expect(listArchive(db, 1, TODAY, { withMoves: true })[0]).not.toHaveProperty('movesAway')
    plan(left)
    expect(listArchive(db, 1, TODAY, { withMoves: true })).toMatchObject([{ id: left, movesAway: true, plannedMove: { date: DAY, facilityName: 'Krippe' } }])
    expect(listArchive(db, 1, TODAY, { withMoves: true })[0]!.plannedMove).not.toHaveProperty('failed')
    const atTablet = listArchive(db, 1, TODAY)[0]!
    expect(atTablet.movesAway).toBe(true)
    expect(atTablet).not.toHaveProperty('plannedMove')
    // Refused on its day: said so, until it works.
    db.update(childPlannedMoves).set({ failure: 'child_restricted', failedOn: DAY }).run()
    expect(listArchive(db, 1, DAY, { withMoves: true })[0]!.plannedMove).toEqual({ date: DAY, facilityName: 'Krippe', failed: true })
  })

  it('reads and dismisses a plan an earlier version of the app ended for a leaving by hand; it counts nowhere and is replaced by a new one', () => {
    const endedLeft = () => db.update(childPlannedMoves).set({ failure: 'ended_left', failedOn: DAY_BEFORE }).where(eq(childPlannedMoves.childId, child)).run()
    plan(child, { groupId: beetles })
    leaveChild(db, 1, child, DAY_BEFORE, TODAY)
    endedLeft()
    expect(occupancyChildren(db, krippe).children).toEqual([])
    expect(incomingChildren(db, { ...leitung, facilityId: krippe })).toEqual([])
    expect(plannedMoveOf(db, traeger, child)).toBeNull()
    expect(errorCode(() => plannedMoveForEdit(db, child, NOW))).toBe('planned_move_not_found')
    expect(errorCode(() => removePlannedMove(db, child, TODAY))).toBe('planned_move_not_found')
    expect(run(DAY)).toBe(0)
    expect(notices(traeger)).toMatchObject([{
      name: 'Mia Sonne', childId: child, date: DAY, state: 'today',
      plannedMove: { toFacility: 'Krippe', fromFacility: null, ended: { reason: 'ended_left', day: DAY_BEFORE, dismissId: child } },
    }])
    expect(notices({ ...traeger, facilityId: krippe })).toMatchObject([{ childId: null, plannedMove: { fromFacility: 'Kindergarten', ended: { dismissId: child } } }])
    expect(notices(leitung)).toEqual([])

    expect(plan(child, { date: '2027-04-01' })).toBe(true)
    expect(notices(traeger)).toEqual([])
    // „Erledigt“ of the old notice never deletes the new plan.
    expect(errorCode(() => dismissEndedMove(db, child))).toBe('planned_move_not_found')
    endedLeft()
    dismissEndedMove(db, child)
    expect(planOf(child)).toBeUndefined()
  })

  it('is ended and logged by the automatic leaving of school children', () => {
    const schoolChild = addChild(db, 1, { birthDate: BORN_ON_CUTOFF, groupId: mice })
    plan(schoolChild, { date: '2027-10-01' })
    setAutoLeave(db, 1, true, TODAY, [])
    expect(runDaily(db, SCHOOL_START, { info: () => {}, error: () => {} }, at(SCHOOL_START))).toMatchObject({ moved: 0, deregistered: 1 })
    expect(notices(traeger, SCHOOL_START)).toMatchObject([{ childId: schoolChild, plannedMove: { ended: { reason: 'ended_auto_leave', day: '2027-08-31' } } }])
    expect(db.select().from(accessLog).all()).toMatchObject([{ actorName: 'App', subjectId: schoolChild, detail: 'Geplantes Verschieben aufgehoben (automatische Abmeldung)' }])
  })

  it('is ended when the child becomes a Vormerkung again, and stays ended with the next contract', () => {
    // Only a child that has not started can become one.
    const later = addChild(db, 1, { entryDate: null, plannedEntryDate: '2027-01-01' })
    const save = (admissionStatus: 'waitlist' | 'contract') =>
      updateChildMaster(db, traeger, 1, later, { ...getChild(db, traeger, later, TODAY, NOW).master, admissionStatus }, TODAY, NOW)
    expect(save('waitlist')).toBe(false)
    save('contract')
    plan(later)
    expect(save('contract')).toBe(false)
    expect(planOf(later)).toMatchObject({ failure: null })
    expect(save('waitlist')).toBe(true)
    expect(planOf(later)).toMatchObject({ failure: 'ended_waitlist', failedOn: TODAY })
    expect(notices(traeger)).toMatchObject([{ childId: later, date: DAY, state: 'today', plannedMove: { ended: { reason: 'ended_waitlist', day: TODAY } } }])
    save('contract')
    expect(run(DAY)).toBe(0)
    expect(occupancyChildren(db, krippe).children).toEqual([])
    dismissEndedMove(db, later)
    expect(notices(traeger)).toEqual([])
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

  // The leaving day, and the days on which the child counts nowhere (from, to).
  it.each([
    ['none', null, null], ['the day before the move', DAY_BEFORE, null], ['the move day', DAY, null], ['in summer', '2027-07-31', null],
    ['a month before', '2027-01-31', ['2027-02-01', DAY_BEFORE]], ['long ago', '2026-09-30', ['2026-10-01', DAY_BEFORE]],
  ] as const)('counts a child at most once on every day, and after the move the months shown before it (leaving: %s)', (_, leftOn, gap) => {
    db.update(children).set({ leftOn }).where(eq(children.id, child)).run()
    plan(child, { groupId: beetles })
    const days = Array.from({ length: 400 }, (_, index) => addDays('2026-09-01', index))
    const expected = days.map(day => (gap !== null && day >= gap[0] && day <= gap[1] ? 0 : 1))
    const counted = (newId: number) => days.map(day => Number(inOf(old(), day))
      + Number(fresh().some(entry => entry.id === newId && entry.start! <= day && (entry.end === null || entry.end >= day))))
    const months = () => [1, krippe].map(facilityId => [2026, 2027].map(year =>
      occupancyTable(db, facilityId, year).rows.map(row => row.cells.map(cell => [cell.present.length, cell.fresh.length]))))
    const staffing = () => [1, krippe].map(facilityId => [1, 2, 3, 8].map(month => staffingMonth(db, facilityId, 2027, month).total.children.total))
    expect(counted(child)).toEqual(expected)
    expect(fresh()).toMatchObject([{ start: DAY, end: '2028-08-31' }])
    const before = { months: months(), staffing: staffing() }
    expect(run(DAY)).toBe(1)
    expect(counted(movedOf(child)!.toChildId!)).toEqual(expected)
    expect({ months: months(), staffing: staffing() }).toEqual(before)
  })

  it('counts a child that waits past its school start here until the day before the move, never in a gap', () => {
    child = addChild(db, 1, { firstName: 'Ole', birthDate: BORN_ON_CUTOFF, groupId: mice })
    const daily = (day: string) => runDaily(db, day, { info: () => {}, error: () => {} }, at(day))
    const once = () => expect(new Set(countedOn('2027-08-01', 200))).toEqual(new Set([1]))
    // Planned for a day after the school start: it is here until then.
    plan(child, { date: '2027-12-01' })
    expect(old().find(entry => entry.id === child)).toMatchObject({ end: '2027-11-30' })
    once()
    // With the automatic leaving on, that leaving will end the plan: the school start stays the end (the exception).
    setAutoLeave(db, 1, true, TODAY, [])
    expect(old().find(entry => entry.id === child)).toMatchObject({ end: '2027-08-31' })
    // Planned for the school start day, the leaving waits for the move, also while it does not work.
    plan(child, { date: SCHOOL_START })
    once()
    db.update(children).set({ restrictedOn: '2027-08-01' }).where(eq(children.id, child)).run()
    daily(SCHOOL_START)
    daily('2027-11-20')
    expect(old().find(entry => entry.id === child)).toMatchObject({ end: '2027-11-20' })
    once()
    // With Mia of the same group.
    expect(staffingMonth(db, 1, 2027, 10).total.children.total).toBe(2)
    const before = [1, krippe].map(facilityId => occupancyTable(db, facilityId, 2027).total.cells.map(cell => cell.present.length + cell.fresh.length))
    // The move changes nothing about the months counted.
    db.update(children).set({ restrictedOn: null }).where(eq(children.id, child)).run()
    expect(daily('2027-11-21')).toMatchObject({ moved: 1 })
    expect([1, krippe].map(facilityId => occupancyTable(db, facilityId, 2027).total.cells.map(cell => cell.present.length + cell.fresh.length))).toEqual(before)
  })

  it('counts a child the automatic leaving passes over here until its later move, though the move is after the school start', () => {
    child = addChild(db, 1, { firstName: 'Ole', birthDate: BORN_ON_CUTOFF, groupId: mice })
    setAutoLeave(db, 1, true, TODAY, [])
    // A further care contract after the school start: the leaving never takes it (schoolLeavers).
    db.insert(childGroupChanges).values({ childId: child, fromDate: '2027-10-01', groupId: mice, newContract: true, createdAt: 'x' }).run()
    expect(errorCode(() => plan(child, { date: '2027-12-01' }))).toBeNull()
    expect(new Set(countedOn('2027-08-01', 200))).toEqual(new Set([1]))
  })

  it('does not count a moved-in child whose contract start is on or after its school start by mistake: „bitte prüfen“', () => {
    const moved = moveChildToFacility(db, child, krippe, NOW)
    db.update(children).set({ entryDate: null, plannedEntryDate: '2029-09-01' }).where(eq(children.id, moved)).run()
    expect(occupancyChildren(db, krippe).inconsistent.map(entry => entry.id)).toEqual([moved])
    expect(occupancyTable(db, krippe, 2029).total.cells.every(cell => cell.present.length + cell.fresh.length === 0)).toBe(true)
    // The same while it is only planned to come.
    child = addChild(db, 1, { entryDate: null, plannedEntryDate: '2029-09-01' })
    plan(child)
    expect(new Set(countedOn('2029-08-01', 100))).toEqual(new Set([0]))
  })

  it('counts a child that comes on or after its school start without end, planned and moved alike, once on every day', () => {
    const hort = addGroup(db, 1, 'Hort')
    setGroupForSchoolChildren(db, hort, true)
    // In a group for school children here; its school start was 1 September 2026.
    child = addChild(db, 1, { firstName: 'Hanna', birthDate: '2020-06-30', groupId: hort })
    db.update(childGroupChanges).set({ groupId: hort }).where(eq(childGroupChanges.childId, child)).run()
    plan(child)
    expect(fresh()).toEqual([{ id: child, start: DAY, end: null, groups: [{ from: null, groupId: null }] }])
    expect(new Set(countedOn('2027-02-01', 400))).toEqual(new Set([1]))
    // One that starts there exactly on the school start day; the day before it still ends with the school start.
    const starter = addChild(db, 1, { firstName: 'Ole', birthDate: BORN_ON_CUTOFF })
    plan(starter, { date: SCHOOL_START })
    expect(fresh().find(entry => entry.id === starter)).toMatchObject({ start: SCHOOL_START, end: null })
    plan(starter, { date: '2027-08-31' })
    expect(fresh().find(entry => entry.id === starter)).toMatchObject({ start: '2027-08-31', end: '2027-08-31' })

    run(DAY)
    const movedId = movedOf(child)!.toChildId!
    expect(fresh().find(entry => entry.id === movedId)).toEqual({ id: movedId, start: DAY, end: null, groups: [{ from: null, groupId: null }] })
    expect(occupancyChildren(db, krippe).inconsistent).toEqual([])
    // Until it leaves.
    leaveChild(db, krippe, movedId, '2027-07-31', DAY)
    expect(fresh().find(entry => entry.id === movedId)).toMatchObject({ end: '2027-07-31' })
  })

  it('counts an arriving child with a Sperrvermerk without its name and origin', () => {
    plan(child)
    db.update(children).set({ restrictedOn: '2027-01-01' }).where(eq(children.id, child)).run()
    expect(names(krippe, 2026, MAR)).toEqual([{ id: null, name: '', from: DAY, to: '2028-08-31', comesFrom: '' }])
    expect(incomingChildren(db, { ...leitung, facilityId: krippe })).toEqual([])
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
    expect(listed).toEqual([{ name: 'Mia Sonne', birthDate: '2022-03-15', date: DAY, groupName: 'Käfer', fromFacility: 'Kindergarten', delayed: false }])
    // The day has come and the move did not work: only that, without the reason.
    db.update(childPlannedMoves).set({ failure: 'child_present_today', failedOn: DAY }).run()
    expect(incomingChildren(db, there)).toEqual([{ ...listed[0], delayed: true }])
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
    // The Leitung at the tablet can enter a leaving day: only that some move is planned.
    expect(getChild(db, { ...leitung, onTablet: true }, child, TODAY, NOW)).toMatchObject({ plannedMove: null, plannedMoveHint: true })
    expect(getChild(db, leitung, child, TODAY, NOW).plannedMoveHint).toBe(false)
    const lead = asChildViewer(addUser(db, 'gina', 'group_lead'))
    expect(getChild(db, lead, child, TODAY, NOW).plannedMove).toBeNull()
  })

  it('names the day in the list „Schulkinder zum 1.9.“ in the office: „abmelden“ keeps the planned move, and the question says so', () => {
    const schoolChild = addChild(db, 1, { birthDate: BORN_ON_CUTOFF })
    plan(schoolChild, { date: SCHOOL_START })
    expect(upcomingSchoolChildren(db, 1, '2027-04-01', { withMoves: true })).toMatchObject([{ id: schoolChild, movesOn: SCHOOL_START, movesAway: true }])
    // The tablet: that a move is planned, not when.
    const atTablet = upcomingSchoolChildren(db, 1, '2027-04-01')[0]!
    expect(atTablet).not.toHaveProperty('movesOn')
    expect(atTablet.movesAway).toBe(true)
    removePlannedMove(db, schoolChild, TODAY)
    expect(upcomingSchoolChildren(db, 1, '2027-04-01', { withMoves: true })[0]).not.toHaveProperty('movesAway')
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
