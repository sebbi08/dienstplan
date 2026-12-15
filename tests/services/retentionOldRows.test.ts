import { eq } from 'drizzle-orm'
import type { SQLiteTable } from 'drizzle-orm/sqlite-core'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import {
  accessLog, balanceAdjustments, changeLog, childAttendanceChanges, childAttendanceDays, childAttendanceMeals, childAttendanceMonths,
  childAttendanceStays, childConsentChanges, childConsentQuestions, childNotes, childPickupAnnouncements, children, entries, forms,
  groupBookChanges, groupDayNotes, groupWeekNotes, meals, offlineStamps, teamMeetingParticipants, teamMeetings, timeDayNotes,
  timeRecordChanges, timeRecords,
} from '../../server/db/schema'
import { setTimeTrackingFrom } from '../../server/services/appSettings'
import { computeBalances } from '../../server/services/balances'
import { loadEmployees } from '../../server/services/queries'
import { TIME_PURGE_REASON } from '../../server/services/retentionOldRows'
import { deleteDueItems, deleteRetentionItem, retentionOverview } from '../../server/services/retentionOverview'
import { getRetentionSettings, setRetentionSettings } from '../../server/services/retentionSettings'
import type { RetentionItemDto, SessionUser } from '../../shared/types/api'
import { addChild, addEmployee, addFacility, addGroup, addUser, createTestDb, errorCode } from '../helpers/fixtures'

let db: Db
let traeger: SessionUser
let hort: number

const AT = '2026-01-01T00:00:00.000Z'
const itemOf = (today: string, key: string): RetentionItemDto | undefined => retentionOverview(db, today).find(item => item.key === key)
const remove = (key: string, today: string) => deleteRetentionItem(db, traeger, key, today)
const count = (table: SQLiteTable) => db.select().from(table).all().length
const logRows = () => db.select().from(accessLog).all().filter(row => row.action !== 'access.login')

beforeEach(() => {
  db = createTestDb()
  traeger = addUser(db, 'traeger', 'provider')
  hort = addFacility(db, 'Hort')
})

/** A day of the attendance list with a stay (picked up by someone), an announced pick-up and a meal ticked by hand. */
function attendanceDay(childId: number, date: string): number {
  const day = db.insert(childAttendanceDays).values({ childId, date }).returning().get().id
  db.insert(childAttendanceStays).values({ dayId: day, arrived: 480, left: 900, pickedUpBy: 'Oma Erna' }).run()
  db.insert(childPickupAnnouncements).values({ dayId: day, name: 'Onkel Udo' }).run()
  const meal = db.insert(meals).values({ facilityId: 1 }).returning().get().id
  db.insert(childAttendanceMeals).values({ dayId: day, mealId: meal, value: true }).run()
  return day
}
const attendanceChange = (childId: number, date: string) => db.insert(childAttendanceChanges)
  .values({ childId, date, field: 'arrived', before: '', after: '08:00', changedAt: AT, changedByName: 'Lea' }).run()

describe('Anwesenheiten of children still there', () => {
  let kim: number
  let archived: number
  beforeEach(() => {
    kim = addChild(db, 1, { firstName: 'Kim', entryDate: '2022-09-01' })
    archived = addChild(db, 1, { firstName: 'Ole', entryDate: '2019-09-01', leftOn: '2021-07-31' })
    attendanceDay(kim, '2023-11-30')
    attendanceDay(kim, '2023-12-01')
    attendanceChange(kim, '2023-11-15')
    attendanceChange(kim, '2023-12-02')
    db.insert(childAttendanceMonths).values([{ childId: kim, month: '2023-11', remark: 'Kur' }, { childId: kim, month: '2023-12', remark: 'x' }]).run()
    // An archived record keeps its attendance until the record goes (its own period).
    attendanceDay(archived, '2020-03-02')
  })

  it('becomes due on the first day after the month ended + 3 years, not the day before', () => {
    expect(itemOf('2026-11-30', 'attendance:1')).toBeUndefined()
    expect(itemOf('2026-12-01', 'attendance:1')).toEqual<RetentionItemDto>({
      key: 'attendance:1', kind: 'attendance', category: null, facilityId: 1, facilityName: expect.any(String), name: '',
      deletableFrom: '2026-12-01', oldRows: { count: 3, before: '2023-12-01', years: 3 }, due: true,
    })
    expect(errorCode(() => remove('attendance:1', '2026-11-30'))).toBe('retention_item_not_found')
  })

  it('deletes exactly the due rows with their stays, pick-ups and meals, nothing of later months or archived records', () => {
    expect(remove('attendance:1', '2026-12-01')).toBe(3)
    expect(db.select({ date: childAttendanceDays.date }).from(childAttendanceDays).all().map(row => row.date).sort()).toEqual(['2020-03-02', '2023-12-01'])
    // The stays, announcements and meals of the deleted day went with it; those of the later day stay.
    expect([count(childAttendanceStays), count(childPickupAnnouncements), count(childAttendanceMeals)]).toEqual([2, 2, 2])
    expect(db.select({ date: childAttendanceChanges.date }).from(childAttendanceChanges).all()).toEqual([{ date: '2023-12-02' }])
    expect(db.select({ month: childAttendanceMonths.month }).from(childAttendanceMonths).all()).toEqual([{ month: '2023-12' }])
    expect(itemOf('2026-12-01', 'attendance:1')).toBeUndefined()
    // In the Zugriffsprotokoll: who, the facility and how many – no child named.
    expect(logRows()).toMatchObject([{
      action: 'child.deleteOld', subjectKind: 'system', subjectId: null, subjectLabel: 'Anwesenheiten', facilityId: 1,
      detail: 'nach Löschfrist: Anwesenheiten vor dem 01.12.2023, 3 Einträge',
    }])
  })

  it('takes the next month once it is due', () => {
    expect(itemOf('2027-01-01', 'attendance:1')?.oldRows).toEqual({ count: 6, before: '2024-01-01', years: 3 })
    expect(remove('attendance:1', '2027-01-01')).toBe(6)
    expect(db.select({ childId: childAttendanceDays.childId }).from(childAttendanceDays).all()).toEqual([{ childId: archived }])
  })

  it('follows each facility\'s own years', () => {
    const lena = addChild(db, hort, { firstName: 'Lena', entryDate: '2022-09-01' })
    attendanceDay(lena, '2024-11-29')
    setRetentionSettings(db, hort, { ...getRetentionSettings(db, hort), attendanceYears: 2 })
    expect(itemOf('2026-11-30', `attendance:${hort}`)).toBeUndefined()
    expect(itemOf('2026-12-01', `attendance:${hort}`)).toMatchObject({ deletableFrom: '2026-12-01', oldRows: { count: 1, years: 2 } })
    // Facility 1 still counts 3 years: its 2024 rows are not due.
    setRetentionSettings(db, 1, { ...getRetentionSettings(db, 1), attendanceYears: 4 })
    expect(itemOf('2026-12-01', 'attendance:1')).toBeUndefined()
    expect(remove(`attendance:${hort}`, '2026-12-01')).toBe(1)
    // Kim's two days and the archived one stay.
    expect(count(childAttendanceDays)).toBe(3)
  })
})

describe('Zeiterfassung of employees still there', () => {
  let anna: number
  let gone: number
  const stamp = (employeeId: number, date: string, start = 480, end = 960) =>
    db.insert(timeRecords).values({ employeeId, date, start, end, source: 'terminal', createdAt: AT }).returning().get().id

  beforeEach(() => {
    anna = addEmployee(db, 'Anna', { validFrom: '2018-01-01' })
    gone = addEmployee(db, 'Gerd', { validFrom: '2018-01-01', leftOn: '2026-06-30' })
    for (const employeeId of [anna, gone]) {
      const record = stamp(employeeId, '2018-11-30')
      stamp(employeeId, '2018-12-03')
      db.insert(timeRecordChanges).values({ employeeId, date: '2018-11-30', recordId: record, before: '{}', after: '{}', at: AT }).run()
      db.insert(timeDayNotes).values([{ employeeId, date: '2018-11-30', note: 'Arzt' }, { employeeId, date: '2018-12-03', note: 'Zug' }]).run()
      db.insert(offlineStamps).values({ clientId: `c${employeeId}`, facilityId: 1, employeeId, action: 'in', stampedAt: AT, date: '2018-11-30', minutes: 480, status: 'recorded', receivedAt: AT }).run()
      db.insert(changeLog).values({ facilityId: 1, date: '2018-11-30', employeeId, field: 'entry', before: '', after: 'F1', changedAt: AT }).run()
      db.insert(entries).values({ employeeId, date: '2018-11-30', kind: 'shift', start: 480, end: 960, updatedAt: AT }).run()
    }
    // A stamp of a person the tablet did not know, and a change of the day's note: the facility's.
    db.insert(offlineStamps).values({ clientId: 'unknown', facilityId: 1, employeeId: null, action: 'in', stampedAt: AT, date: '2018-11-29', minutes: 480, status: 'review', receivedAt: AT }).run()
    db.insert(changeLog).values({ facilityId: 1, date: '2018-11-29', employeeId: null, field: 'info1', before: '', after: 'Fest', changedAt: AT }).run()
  })

  it('becomes due 8 years after the month, not the day before', () => {
    expect(itemOf('2026-11-30', 'staffTime:1')).toBeUndefined()
    // Anna's stamp, correction, note, offline stamp and change log row; the unknown stamp and the note change.
    expect(itemOf('2026-12-01', 'staffTime:1')).toMatchObject({ kind: 'staffTime', deletableFrom: '2026-12-01', oldRows: { count: 7, before: '2018-12-01', years: 8 }, due: true })
  })

  it('deletes stamps, corrections, notes, offline stamps and the change log of the due months only; the plan and those who left stay', () => {
    expect(remove('staffTime:1', '2026-12-01')).toBe(7)
    expect(db.select({ employeeId: timeRecords.employeeId, date: timeRecords.date }).from(timeRecords).all())
      .toEqual(expect.arrayContaining([{ employeeId: anna, date: '2018-12-03' }, { employeeId: gone, date: '2018-11-30' }, { employeeId: gone, date: '2018-12-03' }]))
    expect(count(timeRecords)).toBe(3)
    expect(db.select({ employeeId: timeRecordChanges.employeeId }).from(timeRecordChanges).all()).toEqual([{ employeeId: gone }])
    expect(count(timeDayNotes)).toBe(3)
    expect(db.select({ employeeId: offlineStamps.employeeId }).from(offlineStamps).all()).toEqual([{ employeeId: gone }])
    expect(db.select({ employeeId: changeLog.employeeId }).from(changeLog).all()).toEqual([{ employeeId: gone }])
    // The plan entries stay: they make the hours and the leave account.
    expect(count(entries)).toBe(2)
    expect(logRows()).toMatchObject([{ action: 'employee.deleteOld', subjectLabel: 'Zeiterfassung', detail: 'nach Löschfrist: Zeiterfassung vor dem 01.12.2018, 7 Einträge' }])
  })

  it('keeps the hours account while the time tracking counts the stamps: one booking per person, added up', () => {
    setTimeTrackingFrom(db, 1, '2018-01-01')
    const today = '2026-12-01'
    const balanceOf = () => computeBalances(db, 1, loadEmployees(db, 1).filter(e => e.id === anna), today, today)[0]!.today
    const before = balanceOf()
    remove('staffTime:1', today)
    expect(balanceOf()).toBe(before)
    // The stamp counted 8 hours on 30.11.2018 (the plan alone credits nothing while stamps count).
    expect(db.select().from(balanceAdjustments).all()).toEqual([
      { id: expect.any(Number), employeeId: anna, date: '2018-11-30', minutes: 480, reason: TIME_PURGE_REASON, paidOut: false },
    ])
    // A month later the next month goes: the same booking grows and moves to that month's end.
    const january = '2027-01-01'
    const beforeJanuary = computeBalances(db, 1, loadEmployees(db, 1).filter(e => e.id === anna), january, january)[0]!.today
    remove('staffTime:1', january)
    expect(computeBalances(db, 1, loadEmployees(db, 1).filter(e => e.id === anna), january, january)[0]!.today).toBe(beforeJanuary)
    expect(db.select({ date: balanceAdjustments.date, minutes: balanceAdjustments.minutes }).from(balanceAdjustments).all())
      .toEqual([{ date: '2018-12-31', minutes: 960 }])
  })

  it('books nothing without the time tracking', () => {
    remove('staffTime:1', '2026-12-01')
    expect(count(balanceAdjustments)).toBe(0)
  })
})

describe('Teamsitzungen and Gruppenbuch', () => {
  const CONTENT = '{"sections":[]}'
  function meeting(facilityId: number, date: string): number {
    const form = db.insert(forms).values({ facilityId, kind: 'team', title: 'Teamsitzung', content: CONTENT, createdAt: AT, updatedAt: AT }).returning().get()
    const id = db.insert(teamMeetings).values({ facilityId, formId: form.id, date, createdAt: AT }).returning().get().id
    db.insert(teamMeetingParticipants).values({ meetingId: id, employeeId: null, name: 'Anna', sortOrder: 0 }).run()
    return id
  }

  it('deletes meetings with their minutes and participants from 3 years after the month', () => {
    meeting(1, '2023-11-30')
    const kept = meeting(1, '2023-12-01')
    meeting(hort, '2023-11-15')
    expect(itemOf('2026-11-30', 'teamMeetings:1')).toBeUndefined()
    expect(itemOf('2026-12-01', 'teamMeetings:1')).toMatchObject({ oldRows: { count: 1, before: '2023-12-01', years: 3 } })
    expect(remove('teamMeetings:1', '2026-12-01')).toBe(1)
    expect(db.select({ id: teamMeetings.id, facilityId: teamMeetings.facilityId }).from(teamMeetings).all())
      .toEqual(expect.arrayContaining([{ id: kept, facilityId: 1 }, { id: expect.any(Number), facilityId: hort }]))
    expect(count(teamMeetings)).toBe(2)
    expect(count(teamMeetingParticipants)).toBe(2)
    expect(db.select().from(forms).where(eq(forms.kind, 'team')).all()).toHaveLength(2)
    expect(logRows()).toMatchObject([{ action: 'employee.deleteOld', subjectLabel: 'Teamsitzungen' }])
  })

  it('deletes the group book of the facility\'s groups by the week\'s Monday or the day', () => {
    const group = addGroup(db, 1, 'Bären')
    const other = addGroup(db, hort, 'Füchse')
    for (const groupId of [group, other]) {
      db.insert(groupWeekNotes).values([
        { groupId, weekStart: '2023-11-27', text: 'Herbst', updatedAt: AT, updatedByName: 'Lea' },
        { groupId, weekStart: '2023-12-04', text: 'Advent', updatedAt: AT, updatedByName: 'Lea' },
      ]).run()
      db.insert(groupDayNotes).values({ groupId, date: '2023-11-30', text: 'Wald', updatedAt: AT, updatedByName: 'Lea' }).run()
      db.insert(groupBookChanges).values({ groupId, field: 'day', date: '2023-11-30', before: '', after: 'Wald', changedAt: AT, changedByName: 'Lea' }).run()
    }
    expect(itemOf('2026-11-30', 'groupBook:1')).toBeUndefined()
    expect(itemOf('2026-12-01', 'groupBook:1')).toMatchObject({ oldRows: { count: 3, years: 3 } })
    expect(remove('groupBook:1', '2026-12-01')).toBe(3)
    expect(db.select({ groupId: groupWeekNotes.groupId, weekStart: groupWeekNotes.weekStart }).from(groupWeekNotes).all())
      .toEqual(expect.arrayContaining([{ groupId: group, weekStart: '2023-12-04' }, { groupId: other, weekStart: '2023-11-27' }]))
    expect(count(groupWeekNotes)).toBe(3)
    expect(db.select({ groupId: groupDayNotes.groupId }).from(groupDayNotes).all()).toEqual([{ groupId: other }])
    expect(db.select({ groupId: groupBookChanges.groupId }).from(groupBookChanges).all()).toEqual([{ groupId: other }])
    expect(logRows()).toMatchObject([{ action: 'child.deleteOld', subjectLabel: 'Gruppenbuch' }])
  })
})

describe('Vormerkungen', () => {
  it('are due 12 months after the desired start, else the waitlist day, else the day created – not the day before', () => {
    const desired = addChild(db, 1, { firstName: 'Mia', admissionStatus: 'waitlist', entryDate: null, plannedEntryDate: '2025-08-01', waitlistedOn: '2024-05-02' })
    const waiting = addChild(db, 1, { firstName: 'Ben', admissionStatus: 'waitlist', entryDate: null, waitlistedOn: '2025-10-10' })
    const bare = addChild(db, 1, { firstName: 'Tom', admissionStatus: 'waitlist', entryDate: null })
    // A child with a contract that has not started is no Vormerkung.
    addChild(db, 1, { firstName: 'Ida', entryDate: '2027-08-01' })
    expect(itemOf('2026-07-31', `waitlist:${desired}`)).toMatchObject({
      kind: 'waitlist', name: 'Mia Muster', deletableFrom: '2026-08-01', waitlist: { from: 'desiredStart', date: '2025-08-01' }, due: false,
    })
    expect(itemOf('2026-08-01', `waitlist:${desired}`)?.due).toBe(true)
    expect(itemOf('2026-10-09', `waitlist:${waiting}`)).toMatchObject({ deletableFrom: '2026-10-10', waitlist: { from: 'waitlisted' }, due: false })
    expect(itemOf('2026-10-10', `waitlist:${waiting}`)?.due).toBe(true)
    expect(itemOf('2026-12-31', `waitlist:${bare}`)).toMatchObject({ deletableFrom: '2027-01-01', waitlist: { from: 'created', date: '2026-01-01' }, due: false })
    expect(retentionOverview(db, '2026-12-31').filter(item => item.kind === 'waitlist')).toHaveLength(3)
    expect(errorCode(() => remove(`waitlist:${desired}`, '2026-07-31'))).toBe('retention_not_due')
  })

  it('follow each facility\'s months', () => {
    const lena = addChild(db, hort, { firstName: 'Lena', admissionStatus: 'waitlist', entryDate: null, plannedEntryDate: '2026-03-01' })
    setRetentionSettings(db, hort, { ...getRetentionSettings(db, hort), waitlistMonths: 6 })
    expect(itemOf('2026-08-31', `waitlist:${lena}`)?.due).toBe(false)
    expect(itemOf('2026-09-01', `waitlist:${lena}`)?.due).toBe(true)
  })

  it('delete the whole record with its consent history and confidential notes, written to the Zugriffsprotokoll', () => {
    const mia = addChild(db, 1, { firstName: 'Mia', admissionStatus: 'waitlist', entryDate: null, plannedEntryDate: '2025-08-01' })
    const question = db.insert(childConsentQuestions).values({ facilityId: 1, text: 'Fotos?', short: 'Fotos', area: 'Datenschutz' }).returning().get().id
    db.insert(childConsentChanges).values({ childId: mia, questionId: question, before: null, after: true, changedAt: AT, changedByName: 'Lea' }).run()
    db.insert(childNotes).values({ childId: mia, date: '2025-06-01', text: 'vertraulich', createdAt: AT, confidential: true }).run()
    expect(remove(`waitlist:${mia}`, '2026-08-01')).toBe(1)
    expect(db.select().from(children).where(eq(children.id, mia)).all()).toEqual([])
    expect([count(childConsentChanges), count(childNotes)]).toEqual([0, 0])
    expect(logRows()).toMatchObject([{ action: 'child.delete', subjectKind: 'child', subjectId: mia, subjectLabel: 'Mia Muster', detail: 'nach Löschfrist: Vormerkung' }])
    expect(errorCode(() => remove(`waitlist:${mia}`, '2026-08-01'))).toBe('retention_item_not_found')
  })

  it('a Vormerkung turned into a contract is no item any more', () => {
    const mia = addChild(db, 1, { firstName: 'Mia', admissionStatus: 'waitlist', entryDate: null, plannedEntryDate: '2025-08-01' })
    db.update(children).set({ admissionStatus: 'contract', entryDate: '2026-08-01' }).where(eq(children.id, mia)).run()
    expect(itemOf('2026-12-01', `waitlist:${mia}`)).toBeUndefined()
    expect(errorCode(() => remove(`waitlist:${mia}`, '2026-12-01'))).toBe('retention_item_not_found')
  })
})

describe('keys and „Alle fälligen löschen“', () => {
  it('answers 404 for a facility without due rows or that does not exist, 400 for a malformed key', () => {
    expect(errorCode(() => remove('attendance:1', '2026-12-01'))).toBe('retention_item_not_found')
    expect(errorCode(() => remove('groupBook:999', '2026-12-01'))).toBe('retention_item_not_found')
    expect(errorCode(() => remove('attendance:x', '2026-12-01'))).toBe('retention_key_invalid')
    expect(errorCode(() => remove('teamMeeting:1', '2026-12-01'))).toBe('retention_key_invalid')
  })

  it('deletes the due old rows and Vormerkungen with the rest; refuses the Leitung', () => {
    const kim = addChild(db, 1, { firstName: 'Kim', entryDate: '2022-09-01' })
    attendanceDay(kim, '2023-11-30')
    const mia = addChild(db, 1, { firstName: 'Mia', admissionStatus: 'waitlist', entryDate: null, plannedEntryDate: '2025-08-01' })
    const keys = retentionOverview(db, '2026-12-01').filter(item => item.due).map(item => item.key)
    expect(keys).toEqual(expect.arrayContaining(['attendance:1', `waitlist:${mia}`]))
    const leitung = addUser(db, 'leitung', 'admin', addEmployee(db, 'Lea'))
    expect(errorCode(() => deleteDueItems(db, leitung, keys, '2026-12-01'))).toBe('forbidden')
    expect(deleteDueItems(db, traeger, keys, '2026-12-01')).toEqual({ deleted: keys.length, skipped: [] })
    expect(count(childAttendanceDays)).toBe(0)
    expect(retentionOverview(db, '2026-12-01').filter(item => item.due)).toEqual([])
  })
})
