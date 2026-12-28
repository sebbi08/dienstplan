import { eq } from 'drizzle-orm'
import type { SQLiteTable } from 'drizzle-orm/sqlite-core'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import {
  accessLog, balanceAdjustments, changeLog, childAttendanceChanges, childAttendanceDays, childAttendanceMeals, childAttendanceMonths,
  childAttendanceStays, childConsentChanges, childConsentQuestions, childNotes, childPickupAnnouncements, children, employees, entries, forms,
  earlySickLeaves, groupBookChanges, groupDayNotes, groupWeekNotes, meals, offlineStamps, teamMeetingParticipants, teamMeetings,
  timeDayCredits, timeDayNotes, timeRecordChanges, timeRecords, leaveEntitlements, vacationStampDays,
} from '../../server/db/schema'
import { getLeaveAccount } from '../../server/services/leave'
import { setTimeTrackingFrom } from '../../server/services/appSettings'
import { computeBalances } from '../../server/services/balances'
import { categoryHasData, deleteCategories } from '../../server/services/employeeDeletion'
import { moveEmployeeToFacility, setBalanceFrom } from '../../server/services/employees'
import { getMonthPlan } from '../../server/services/plan'
import { loadEmployees } from '../../server/services/queries'
import { getTimeMonth } from '../../server/services/timeTracking'
import { deleteDueItems, deleteRetentionItem, retentionOverview } from '../../server/services/retentionOverview'
import { getRetentionSettings, setRetentionSettings } from '../../server/services/retentionSettings'
import { addDays } from '../../shared/domain/dates'
import { addMonths } from '../../shared/domain/visits'
import type { RetentionItemDto, SessionUser } from '../../shared/types/api'
import { addChild, addEmployee, addFacility, addGroup, addUser, codeId, createTestDb, errorCodeOf } from '../helpers/fixtures'

let db: Db
let traeger: SessionUser
let hort: number

const AT = '2026-01-01T00:00:00.000Z'
const itemOf = (today: string, key: string): RetentionItemDto | undefined => retentionOverview(db, today).find(item => item.key === key)
const remove = async (key: string, today: string) => (await deleteRetentionItem(db, traeger, key, today)).deleted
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

  it('becomes due on the first day after the month ended + 3 years, not the day before', async () => {
    expect(itemOf('2026-11-30', 'attendance:1')).toBeUndefined()
    expect(itemOf('2026-12-01', 'attendance:1')).toEqual<RetentionItemDto>({
      key: 'attendance:1', kind: 'attendance', category: null, facilityId: 1, facilityName: expect.any(String), name: '',
      deletableFrom: '2026-12-01', oldRows: { count: 3, before: '2023-12-01', years: 3 }, due: true,
    })
    expect(await errorCodeOf(() => remove('attendance:1', '2026-11-30'))).toBe('retention_item_not_found')
  })

  it('deletes exactly the due rows with their stays, pick-ups and meals, nothing of later months or archived records', async () => {
    expect(await remove('attendance:1', '2026-12-01')).toBe(3)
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

  it('takes the next month once it is due', async () => {
    expect(itemOf('2027-01-01', 'attendance:1')?.oldRows).toEqual({ count: 6, before: '2024-01-01', years: 3 })
    expect(await remove('attendance:1', '2027-01-01')).toBe(6)
    expect(db.select({ childId: childAttendanceDays.childId }).from(childAttendanceDays).all()).toEqual([{ childId: archived }])
  })

  it('follows each facility\'s own years', async () => {
    const lena = addChild(db, hort, { firstName: 'Lena', entryDate: '2022-09-01' })
    attendanceDay(lena, '2024-11-29')
    setRetentionSettings(db, hort, { ...getRetentionSettings(db, hort), attendanceYears: 2 })
    expect(itemOf('2026-11-30', `attendance:${hort}`)).toBeUndefined()
    expect(itemOf('2026-12-01', `attendance:${hort}`)).toMatchObject({ deletableFrom: '2026-12-01', oldRows: { count: 1, years: 2 } })
    // Facility 1 still counts 3 years: its 2024 rows are not due.
    setRetentionSettings(db, 1, { ...getRetentionSettings(db, 1), attendanceYears: 4 })
    expect(itemOf('2026-12-01', 'attendance:1')).toBeUndefined()
    expect(await remove(`attendance:${hort}`, '2026-12-01')).toBe(1)
    // Kim's two days and the archived one stay.
    expect(count(childAttendanceDays)).toBe(3)
  })

  it('leaves out a child with a Sperrvermerk: its rows are neither counted nor deleted until the mark is lifted', async () => {
    db.update(children).set({ restrictedOn: '2026-04-01', restrictedReason: 'Rechtsstreit', restrictedBy: 'Träger' }).where(eq(children.id, kim)).run()
    expect(itemOf('2026-12-01', 'attendance:1')).toBeUndefined()
    db.update(children).set({ restrictedOn: null }).where(eq(children.id, kim)).run()
    expect(itemOf('2026-12-01', 'attendance:1')?.oldRows?.count).toBe(3)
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

  it('deletes stamps, corrections, notes, offline stamps and the change log of the due months only; the plan and those who left stay', async () => {
    expect(await remove('staffTime:1', '2026-12-01')).toBe(7)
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

  it('keeps per person and day only the minutes the hours account counted – no times, notes or sources', async () => {
    setTimeTrackingFrom(db, 1, '2018-01-01')
    await remove('staffTime:1', '2026-12-01')
    // Anna's stamped day of November 2018 (8 hours); Gerd has left: his stamps go with his „Zeitdaten“.
    expect(db.select().from(timeDayCredits).all()).toEqual([{ employeeId: anna, date: '2018-11-30', minutes: 480 }])
    // Kept also without the time tracking: switched on later, the day counts as it would have with the stamps.
    expect(count(balanceAdjustments)).toBe(0)
  })

  it('leaves out an employee with a Sperrvermerk: her stamps, notes, offline stamps and change log stay', async () => {
    db.update(employees).set({ restrictedOn: '2026-04-01', restrictedReason: 'Rechtsstreit', restrictedBy: 'Träger' }).where(eq(employees.id, anna)).run()
    // Only the facility's unknown stamp and the note change are due.
    expect(itemOf('2026-12-01', 'staffTime:1')?.oldRows?.count).toBe(2)
    expect(await remove('staffTime:1', '2026-12-01')).toBe(2)
    expect(db.select({ employeeId: timeRecords.employeeId }).from(timeRecords).all().filter(row => row.employeeId === anna)).toHaveLength(2)
    expect(db.select().from(timeDayCredits).all()).toEqual([])
    expect(db.select({ employeeId: changeLog.employeeId }).from(changeLog).all().map(row => row.employeeId).sort()).toEqual([anna, gone].sort())
  })
})

describe('the hours account after old stamps went', () => {
  /**
   * Two databases with the same data: the stamps of November 2018 are deleted in `db` only, `control` keeps them. Every
   * view of the hours account must stay the same in both – also after „Zeiterfassung ab“, „Stundenkonto ab“ or the
   * home facility changed.
   */
  let control: Db
  let controlUser: SessionUser
  let anna: number
  const NOW = new Date('2026-12-01T10:00:00.000Z')
  function build(target: Db): { user: SessionUser; employee: number } {
    const user = addUser(target, 'traeger', 'provider')
    addFacility(target, 'Hort')
    const employee = addEmployee(target, 'Anna', { validFrom: '2018-01-01' })
    setTimeTrackingFrom(target, 1, '2018-01-01')
    setTimeTrackingFrom(target, 2, '2018-06-01')
    const shift = (date: string, start: number, end: number, homeOffice = false) => target.insert(entries)
      .values({ employeeId: employee, date, kind: 'shift', start, end, homeOffice, updatedAt: AT }).run()
    const stamp = (date: string, start: number, end: number) => target.insert(timeRecords)
      .values({ employeeId: employee, date, start, end, source: 'terminal', createdAt: AT }).run()
    shift('2018-11-26', 480, 960)
    stamp('2018-11-26', 470, 1000)
    // Fell ill during duty: the planned time counts, not the short stamp.
    shift('2018-11-27', 480, 960)
    stamp('2018-11-27', 480, 600)
    target.insert(earlySickLeaves).values({ employeeId: employee, date: '2018-11-27', leftAt: 600, createdAt: AT }).run()
    // Stamped in the house, then home office: both count.
    shift('2018-11-28', 480, 720)
    shift('2018-11-28', 780, 900, true)
    stamp('2018-11-28', 480, 720)
    // Planned, never stamped: nothing counts while the stamps do.
    shift('2018-11-29', 480, 960)
    stamp('2018-11-30', 480, 1000)
    shift('2018-12-03', 480, 960)
    stamp('2018-12-03', 480, 900)
    return { user, employee }
  }
  const lastDay = (month: string) => addDays(addMonths(`${month}-01`, 1), -1)
  function views(target: Db, facilityId: number, today: string) {
    const staff = loadEmployees(target, facilityId).filter(employee => employee.id === anna)
    return {
      balances: ['2018-10', '2018-11', '2018-12', '2019-06', today.slice(0, 7)]
        .map(month => computeBalances(target, facilityId, staff, lastDay(month), today)[0]),
      sheets: [11, 12].map(month => getTimeMonth(target, facilityId, anna, 2018, month, today, 600).days
        .map(day => ({ date: day.date, counted: day.counted, inBalance: day.inBalance }))),
    }
  }
  const same = (today = '2026-12-01', facilityId = 1) => expect(views(db, facilityId, today)).toEqual(views(control, facilityId, today))

  beforeEach(async () => {
    db = createTestDb()
    control = createTestDb()
    ;({ user: traeger, employee: anna } = build(db))
    controlUser = build(control).user
    same()
    await remove('staffTime:1', '2026-12-01')
    expect(db.select({ date: timeRecords.date }).from(timeRecords).all()).toEqual([{ date: '2018-12-03' }])
  })

  it('stays the same in every view: today, the months, the time sheet', () => {
    same()
    same('2027-03-15')
    expect(db.select({ date: timeDayCredits.date }).from(timeDayCredits).all().map(row => row.date))
      .toEqual(['2018-11-26', '2018-11-27', '2018-11-28', '2018-11-30'])
    // The plan's „Ist“ of those days too (without hints about the stamps that are gone).
    const planMinutes = (target: Db, user: SessionUser) => Object.fromEntries(Object.entries(getMonthPlan(target, user, 1, 2018, 11, '2026-12-01').admin!.actuals)
      .map(([key, cell]) => [key, cell.minutes]))
    expect(planMinutes(db, traeger)).toEqual(planMinutes(control, controlUser))
    expect(Object.keys(planMinutes(db, traeger))).toHaveLength(4)
  })

  it('stays the same after „Zeiterfassung ab“ or „Stundenkonto ab“ changed', () => {
    for (const from of ['2018-11-28', '2019-01-01', '2018-01-01']) {
      for (const target of [db, control]) setTimeTrackingFrom(target, 1, from)
      same()
    }
    for (const target of [db, control]) setBalanceFrom(target, 1, anna, '2018-11-27', undefined, '2026-12-01')
    same()
  })

  it('stays the same after the person moved to another facility', () => {
    moveEmployeeToFacility(db, traeger, anna, 2, NOW)
    moveEmployeeToFacility(control, controlUser, anna, 2, NOW)
    same('2026-12-01', 2)
  })

  it('adds a time entered later on such a day; the next month keeps its days too', async () => {
    for (const target of [db, control]) {
      target.insert(timeRecords).values({ employeeId: anna, date: '2018-11-26', start: 1100, end: 1160, source: 'admin', createdAt: AT }).run()
    }
    same()
    await remove('staffTime:1', '2027-01-01')
    same('2027-01-01')
    expect(count(timeRecords)).toBe(0)
  })

  it('goes with the person\'s „Zeitdaten“', () => {
    expect(categoryHasData(db, anna).time).toBe(true)
    deleteCategories(db, anna, ['time'])
    expect(count(timeDayCredits)).toBe(0)
  })
})

describe('the hours account of „Flexible Arbeitszeit“ after old stamps went', () => {
  /**
   * As above, for a flexible person: a stamped home-office day counts the stamps only, a stamped Urlaub day adds them on
   * top, a whole home-office day counts its stamps, and a day given back („Urlaubstag zurückgeben“) counts the stamps
   * and no leave. The kept day credits must give exactly the same balance and leave.
   */
  let control: Db
  let anna: number
  function build(target: Db): { user: SessionUser; employee: number } {
    const user = addUser(target, 'traeger', 'provider')
    const employee = addEmployee(target, 'Anna', { validFrom: '2018-01-01' })
    target.update(employees).set({ flexibleHours: true }).where(eq(employees.id, employee)).run()
    setTimeTrackingFrom(target, 1, '2018-01-01')
    target.insert(leaveEntitlements).values({ employeeId: employee, year: 2018, days: 30 }).run()
    const shift = (date: string, start: number, end: number) => target.insert(entries)
      .values({ employeeId: employee, date, kind: 'shift', start, end, homeOffice: true, updatedAt: AT }).run()
    const code = (date: string, key: string, homeOffice = false) => target.insert(entries)
      .values({ employeeId: employee, date, kind: 'code', absenceCodeId: codeId(target, key), homeOffice, updatedAt: AT }).run()
    const stamp = (date: string, start: number, end: number) => target.insert(timeRecords)
      .values({ employeeId: employee, date, start, end, source: 'terminal', createdAt: AT }).run()
    // Home office 8–12 planned, worked and stamped 13–17: the stamps count, not the home office.
    shift('2018-11-26', 480, 720)
    stamp('2018-11-26', 780, 1020)
    // Urlaub, worked 3:15: on top of the daily target.
    code('2018-11-27', 'vacation')
    stamp('2018-11-27', 480, 675)
    // A whole home-office day, stamped 5 hours: the stamps.
    code('2018-11-28', 'office', true)
    stamp('2018-11-28', 480, 780)
    // Urlaub given back: the stamps, and the leave day back.
    code('2018-11-29', 'vacation')
    stamp('2018-11-29', 480, 720)
    target.insert(vacationStampDays).values({ employeeId: employee, date: '2018-11-29', kind: 'returned', userName: 'Träger', at: AT }).run()
    return { user, employee }
  }
  function views(target: Db, today: string) {
    const staff = loadEmployees(target, 1).filter(employee => employee.id === anna)
    return {
      balances: ['2018-11', '2018-12', today.slice(0, 7)].map(month => computeBalances(target, 1, staff, addDays(addMonths(`${month}-01`, 1), -1), today)[0]),
      days: getTimeMonth(target, 1, anna, 2018, 11, today, 600).days
        .map(day => ({ date: day.date, counted: day.counted, extra: day.extraMinutes, returned: day.vacationStamp?.state ?? null })),
      leave: getLeaveAccount(target, anna, 2018, today).account,
      plan: getMonthPlan(target, traeger, 1, 2018, 11, today).entries.filter(entry => entry.leaveReturned).map(entry => entry.date),
    }
  }

  it('keeps exactly the credit each day had: balance, extra time, home office and leave stay the same', async () => {
    db = createTestDb()
    control = createTestDb()
    ;({ user: traeger, employee: anna } = build(db))
    build(control)
    const before = views(db, '2026-12-01')
    expect(before.days.find(day => day.date === '2018-11-26')!.counted).toBe(240)
    expect(before.days.find(day => day.date === '2018-11-27')!.extra).toBe(195)
    expect(before.days.find(day => day.date === '2018-11-28')!.counted).toBe(300)
    expect(before.days.find(day => day.date === '2018-11-29')).toMatchObject({ counted: 240, returned: 'returned' })
    expect(before.plan).toEqual(['2018-11-29'])
    await remove('staffTime:1', '2026-12-01')
    expect(count(timeRecords)).toBe(0)
    expect(views(db, '2026-12-01')).toEqual(before)
    expect(views(db, '2027-03-15')).toEqual(views(control, '2027-03-15'))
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

  it('deletes meetings with their minutes and participants from 3 years after the month', async () => {
    meeting(1, '2023-11-30')
    const kept = meeting(1, '2023-12-01')
    meeting(hort, '2023-11-15')
    expect(itemOf('2026-11-30', 'teamMeetings:1')).toBeUndefined()
    expect(itemOf('2026-12-01', 'teamMeetings:1')).toMatchObject({ oldRows: { count: 1, before: '2023-12-01', years: 3 } })
    expect(await remove('teamMeetings:1', '2026-12-01')).toBe(1)
    expect(db.select({ id: teamMeetings.id, facilityId: teamMeetings.facilityId }).from(teamMeetings).all())
      .toEqual(expect.arrayContaining([{ id: kept, facilityId: 1 }, { id: expect.any(Number), facilityId: hort }]))
    expect(count(teamMeetings)).toBe(2)
    expect(count(teamMeetingParticipants)).toBe(2)
    expect(db.select().from(forms).where(eq(forms.kind, 'team')).all()).toHaveLength(2)
    expect(logRows()).toMatchObject([{ action: 'employee.deleteOld', subjectLabel: 'Teamsitzungen' }])
  })

  it('deletes the group book of the facility\'s groups by the week\'s Monday or the day', async () => {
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
    expect(await remove('groupBook:1', '2026-12-01')).toBe(3)
    expect(db.select({ groupId: groupWeekNotes.groupId, weekStart: groupWeekNotes.weekStart }).from(groupWeekNotes).all())
      .toEqual(expect.arrayContaining([{ groupId: group, weekStart: '2023-12-04' }, { groupId: other, weekStart: '2023-11-27' }]))
    expect(count(groupWeekNotes)).toBe(3)
    expect(db.select({ groupId: groupDayNotes.groupId }).from(groupDayNotes).all()).toEqual([{ groupId: other }])
    expect(db.select({ groupId: groupBookChanges.groupId }).from(groupBookChanges).all()).toEqual([{ groupId: other }])
    expect(logRows()).toMatchObject([{ action: 'child.deleteOld', subjectLabel: 'Gruppenbuch' }])
  })
})

describe('Vormerkungen', () => {
  it('are due 12 months after the desired start, else the waitlist day, else the day created – not the day before', async () => {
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
    expect(await errorCodeOf(() => remove(`waitlist:${desired}`, '2026-07-31'))).toBe('retention_not_due')
  })

  it('follow each facility\'s months', () => {
    const lena = addChild(db, hort, { firstName: 'Lena', admissionStatus: 'waitlist', entryDate: null, plannedEntryDate: '2026-03-01' })
    setRetentionSettings(db, hort, { ...getRetentionSettings(db, hort), waitlistMonths: 6 })
    expect(itemOf('2026-08-31', `waitlist:${lena}`)?.due).toBe(false)
    expect(itemOf('2026-09-01', `waitlist:${lena}`)?.due).toBe(true)
  })

  it('delete the whole record with its consent history and confidential notes, written to the Zugriffsprotokoll', async () => {
    const mia = addChild(db, 1, { firstName: 'Mia', admissionStatus: 'waitlist', entryDate: null, plannedEntryDate: '2025-08-01' })
    const question = db.insert(childConsentQuestions).values({ facilityId: 1, text: 'Fotos?', short: 'Fotos', area: 'Datenschutz' }).returning().get().id
    db.insert(childConsentChanges).values({ childId: mia, questionId: question, before: null, after: true, changedAt: AT, changedByName: 'Lea' }).run()
    db.insert(childNotes).values({ childId: mia, date: '2025-06-01', text: 'vertraulich', createdAt: AT, confidential: true }).run()
    expect(await remove(`waitlist:${mia}`, '2026-08-01')).toBe(1)
    expect(db.select().from(children).where(eq(children.id, mia)).all()).toEqual([])
    expect([count(childConsentChanges), count(childNotes)]).toEqual([0, 0])
    expect(logRows()).toMatchObject([{ action: 'child.delete', subjectKind: 'child', subjectId: mia, subjectLabel: 'Mia Muster', detail: 'nach Löschfrist: Vormerkung' }])
    expect(await errorCodeOf(() => remove(`waitlist:${mia}`, '2026-08-01'))).toBe('retention_item_not_found')
  })

  it('a Vormerkung turned into a contract is no item any more', async () => {
    const mia = addChild(db, 1, { firstName: 'Mia', admissionStatus: 'waitlist', entryDate: null, plannedEntryDate: '2025-08-01' })
    db.update(children).set({ admissionStatus: 'contract', entryDate: '2026-08-01' }).where(eq(children.id, mia)).run()
    expect(itemOf('2026-12-01', `waitlist:${mia}`)).toBeUndefined()
    expect(await errorCodeOf(() => remove(`waitlist:${mia}`, '2026-12-01'))).toBe('retention_item_not_found')
  })
})

describe('keys and „Alle fälligen löschen“', () => {
  it('answers 404 for a facility without due rows or that does not exist, 400 for a malformed key', async () => {
    expect(await errorCodeOf(() => remove('attendance:1', '2026-12-01'))).toBe('retention_item_not_found')
    expect(await errorCodeOf(() => remove('groupBook:999', '2026-12-01'))).toBe('retention_item_not_found')
    expect(await errorCodeOf(() => remove('attendance:x', '2026-12-01'))).toBe('retention_key_invalid')
    expect(await errorCodeOf(() => remove('teamMeeting:1', '2026-12-01'))).toBe('retention_key_invalid')
  })

  it('deletes the due old rows and Vormerkungen with the rest; refuses the Leitung', async () => {
    const kim = addChild(db, 1, { firstName: 'Kim', entryDate: '2022-09-01' })
    attendanceDay(kim, '2023-11-30')
    const mia = addChild(db, 1, { firstName: 'Mia', admissionStatus: 'waitlist', entryDate: null, plannedEntryDate: '2025-08-01' })
    const keys = retentionOverview(db, '2026-12-01').filter(item => item.due).map(item => item.key)
    expect(keys).toEqual(expect.arrayContaining(['attendance:1', `waitlist:${mia}`]))
    const leitung = addUser(db, 'leitung', 'admin', addEmployee(db, 'Lea'))
    expect(await errorCodeOf(() => deleteDueItems(db, leitung, keys, '2026-12-01'))).toBe('forbidden')
    expect(await deleteDueItems(db, traeger, keys, '2026-12-01')).toEqual({ deleted: keys.length, skipped: [] })
    expect(count(childAttendanceDays)).toBe(0)
    expect(retentionOverview(db, '2026-12-01').filter(item => item.due)).toEqual([])
  })
})

describe('long runs', () => {
  let kim: number
  beforeEach(() => {
    kim = addChild(db, 1, { firstName: 'Kim', entryDate: '2022-09-01' })
    for (const date of ['2023-09-04', '2023-10-02', '2023-11-06']) attendanceDay(kim, date)
  })
  const days = () => count(childAttendanceDays)

  it('lets other requests through between two months', async () => {
    let done = false
    const run = remove('attendance:1', '2026-12-01').finally(() => {
      done = true
    })
    // Work queued meanwhile runs while the months are still being deleted.
    const seen: number[] = []
    while (!done) {
      await new Promise(resolve => setImmediate(resolve))
      seen.push(days())
    }
    expect(await run).toBe(3)
    expect(seen.some(left => left > 0)).toBe(true)
    expect(days()).toBe(0)
  })

  it('stops after the request\'s time with at least one month, logs the last month deleted, and goes on with the next click', async () => {
    expect(await deleteRetentionItem(db, traeger, 'attendance:1', '2026-12-01', new Date(), { budgetMs: 0 })).toEqual({ deleted: 1, remaining: true })
    expect(logRows()).toMatchObject([{ detail: 'nach Löschfrist: Anwesenheiten vor dem 01.10.2023, 1 Eintrag' }])
    expect(itemOf('2026-12-01', 'attendance:1')?.oldRows?.count).toBe(2)
    expect(await deleteRetentionItem(db, traeger, 'attendance:1', '2026-12-01')).toEqual({ deleted: 2 })
    expect(logRows().at(-1)).toMatchObject({ detail: 'nach Löschfrist: Anwesenheiten vor dem 01.12.2023, 2 Einträge' })
  })

  it('refuses old rows whose shown day moved on (a new month came due)', async () => {
    expect(await errorCodeOf(() => deleteRetentionItem(db, traeger, 'attendance:1', '2026-12-01', new Date(), { before: '2023-11-01' })))
      .toBe('retention_item_changed')
    expect(await deleteDueItems(db, traeger, ['attendance:1'], '2026-12-01', new Date(), { befores: { 'attendance:1': '2023-11-01' } }))
      .toEqual({ deleted: 0, skipped: ['attendance:1'] })
    expect(days()).toBe(3)
    expect(await deleteRetentionItem(db, traeger, 'attendance:1', '2026-12-01', new Date(), { before: '2023-12-01' })).toEqual({ deleted: 3 })
  })

  it('„Alle fälligen löschen“ deletes the old rows last and reports those left for the next click', async () => {
    const group = addGroup(db, 1, 'Bären')
    db.insert(groupDayNotes).values({ groupId: group, date: '2023-10-05', text: 'Wald', updatedAt: AT, updatedByName: 'Lea' }).run()
    const mia = addChild(db, 1, { firstName: 'Mia', admissionStatus: 'waitlist', entryDate: null, plannedEntryDate: '2025-08-01' })
    const keys = ['attendance:1', 'groupBook:1', `waitlist:${mia}`]
    expect(await deleteDueItems(db, traeger, keys, '2026-12-01', new Date(), { budgetMs: 0 }))
      .toEqual({ deleted: 2, skipped: [], remaining: ['attendance:1', 'groupBook:1'] })
    // The Vormerkung and the first month of attendance went; the group book waits.
    expect([days(), count(groupDayNotes), count(children)]).toEqual([2, 1, 1])
    expect(await deleteDueItems(db, traeger, keys.slice(0, 2), '2026-12-01')).toEqual({ deleted: 2, skipped: [] })
    expect([days(), count(groupDayNotes)]).toEqual([0, 0])
  })
})

describe('Vormerkungen with attendance or far off', () => {
  it('a Vormerkung with attendance is listed as not deletable with the reason, like the manual delete', async () => {
    const mia = addChild(db, 1, { firstName: 'Mia', admissionStatus: 'waitlist', entryDate: null, plannedEntryDate: '2025-08-01' })
    attendanceDay(mia, '2025-08-04')
    expect(itemOf('2026-12-01', `waitlist:${mia}`)).toMatchObject({ attendanceHold: true, due: false })
    expect(await errorCodeOf(() => remove(`waitlist:${mia}`, '2026-12-01'))).toBe('child_has_attendance')
    expect(await deleteDueItems(db, traeger, [`waitlist:${mia}`], '2026-12-01')).toEqual({ deleted: 0, skipped: [`waitlist:${mia}`] })
    expect(count(children)).toBe(1)
  })

  it('lists a Vormerkung not due yet only from 3 months before its day', async () => {
    const tom = addChild(db, 1, { firstName: 'Tom', admissionStatus: 'waitlist', entryDate: null, plannedEntryDate: '2026-04-01' })
    expect(itemOf('2026-12-31', `waitlist:${tom}`)).toBeUndefined()
    expect(itemOf('2027-01-01', `waitlist:${tom}`)).toMatchObject({ deletableFrom: '2027-04-01', due: false })
    expect(await errorCodeOf(() => remove(`waitlist:${tom}`, '2026-12-31'))).toBe('retention_not_due')
  })
})
