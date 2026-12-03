import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import { calendarEvents, changeLog, earlySickLeaves, entries } from '../../server/db/schema'
import { createClosure } from '../../server/services/closures'
import { applyToCells } from '../../server/services/entries'
import { releaseMonth } from '../../server/services/release'
import type { CellRef, SessionUser } from '../../shared/types/api'
import { addEmployee, addFacility, addGroup, addHelpOut, addUser, codeId, createTestDb, errorCode, templateId } from '../helpers/fixtures'

// „Nur Dienste löschen“ (user decision 2026-12-03): the plan's duties go, every absence and appointment stays.
// 2026-10-05 is a Monday.
const monday = '2026-10-05'
const tuesday = '2026-10-06'

let db: Db
let leitung: SessionUser
let anna: number
let ben: number

beforeEach(() => {
  db = createTestDb()
  leitung = addUser(db, 'leitung', 'admin')
  anna = addEmployee(db, 'Anna')
  ben = addEmployee(db, 'Ben')
})

type Row = Partial<typeof entries.$inferInsert>
/** An entry written straight into the table (no overlap rules: every kind side by side in one cell). */
const put = (employeeId: number, date: string, values: Row) =>
  db.insert(entries).values({ employeeId, date, kind: 'code', updatedAt: '2026-09-01T00:00:00.000Z', ...values })
    .returning({ id: entries.id }).get().id
const code = (key: string, values: Row = {}): Row => ({ kind: 'code', absenceCodeId: codeId(db, key), ...values })
const dayOf = (employeeId: number, date: string) =>
  db.select().from(entries).where(eq(entries.employeeId, employeeId)).all().filter(entry => entry.date === date)
const clearDuties = (actor: SessionUser, facilityId: number, cells: CellRef[]) =>
  applyToCells(db, actor, facilityId, cells, 'clear_duties', null)

describe('„Nur Dienste löschen“', () => {
  it('removes shifts, special shifts, breaks, VZ and Büro (also whole days and home office) and counts them', () => {
    put(anna, monday, { kind: 'shift', shiftTemplateId: templateId(db, 'M'), start: 480, end: 990 })
    put(anna, monday, { kind: 'special', start: 1000, end: 1100 })
    put(anna, monday, { kind: 'break', start: 700, end: 715 })
    put(anna, monday, code('prep_time', { start: 450, end: 480 }))
    put(anna, monday, code('office', { start: 990, end: 1000, homeOffice: true }))
    put(ben, monday, code('office'))
    put(ben, tuesday, code('prep_time'))
    const result = clearDuties(leitung, 1, [{ employeeId: anna, date: monday }, { employeeId: ben, date: monday }, { employeeId: ben, date: tuesday }])
    expect(result).toEqual({ skippedAbsent: false, deleted: 7 })
    expect(db.select().from(entries).all()).toEqual([])
  })

  it('keeps every absence, Arzt and the codes of the plan itself', () => {
    const kept = ['vacation', 'special_leave', 'sick', 'child_sick', 'maternity', 'employment_ban', 'training', 'school', 'other',
      'doctor', 'holiday', 'closure_day', 'overtime_off']
    kept.forEach((key, index) => put(anna, `2026-10-${String(index + 1).padStart(2, '0')}`, code(key, key === 'doctor' ? { start: 600, end: 660 } : {})))
    put(anna, '2026-10-12', { kind: 'shift', shiftTemplateId: templateId(db, 'F2'), start: 450, end: 945 })
    const cells = kept.map((_, index) => ({ employeeId: anna, date: `2026-10-${String(index + 1).padStart(2, '0')}` }))
    const result = clearDuties(leitung, 1, cells)
    expect(result.deleted).toBe(1)
    const left = db.select().from(entries).all()
    expect(left).toHaveLength(kept.length)
    expect(left.map(entry => entry.absenceCodeId)).toEqual(kept.map(key => codeId(db, key)))
  })

  it('keeps Arzt and Urlaub in a cell whose duties go', () => {
    put(anna, monday, { kind: 'shift', shiftTemplateId: templateId(db, 'F2'), start: 450, end: 600 })
    const doctor = put(anna, monday, code('doctor', { start: 600, end: 660 }))
    expect(clearDuties(leitung, 1, [{ employeeId: anna, date: monday }]).deleted).toBe(1)
    expect(dayOf(anna, monday).map(entry => entry.id)).toEqual([doctor])
  })

  it('keeps a closure booking whatever it is', () => {
    createClosure(db, leitung, 1, { startDate: monday, endDate: monday, label: 'Teamtag', mode: 'closure_day' })
    const closureId = dayOf(anna, monday)[0]!.closureId!
    // A booking that looks like a duty still stays: only the closure changes its bookings.
    const booked = put(ben, monday, { kind: 'special', start: 540, end: 600, closureId })
    const before = dayOf(ben, monday)
    expect(before.map(entry => entry.id)).toContain(booked)
    expect(clearDuties(leitung, 1, [{ employeeId: ben, date: monday }]).deleted).toBe(0)
    expect(dayOf(ben, monday)).toEqual(before)
  })

  it('keeps closure bookings and whatever an appointment entered', () => {
    createClosure(db, leitung, 1, { startDate: monday, endDate: monday, label: 'Teamtag', mode: 'closure_day' })
    const event = db.insert(calendarEvents).values({ date: tuesday, title: 'Erste Hilfe', facilityId: 1 })
      .returning({ id: calendarEvents.id }).get().id
    // Whatever an appointment wrote stays, even something that looks like a duty.
    const fromEvent = put(anna, tuesday, { kind: 'special', start: 540, end: 720, calendarEventId: event })
    const closureDay = dayOf(anna, monday)
    expect(closureDay).toHaveLength(1)
    const result = clearDuties(leitung, 1, [{ employeeId: anna, date: monday }, { employeeId: anna, date: tuesday }])
    expect(result.deleted).toBe(0)
    expect(dayOf(anna, monday)).toEqual(closureDay)
    expect(dayOf(anna, tuesday).map(entry => entry.id)).toEqual([fromEvent])
  })

  it('leaves a cell without duties alone: nothing logged in a released month', () => {
    put(anna, monday, code('vacation'))
    releaseMonth(db, leitung, 1, 2026, 10)
    expect(clearDuties(leitung, 1, [{ employeeId: anna, date: monday }, { employeeId: ben, date: monday }]).deleted).toBe(0)
    expect(db.select().from(changeLog).all()).toEqual([])
  })

  it('marks the change in a released month like „Leeren“', () => {
    applyToCells(db, leitung, 1, [{ employeeId: anna, date: monday }], 'replace', { kind: 'shift', templateId: templateId(db, 'F2') })
    applyToCells(db, leitung, 1, [{ employeeId: anna, date: monday }], 'add', { kind: 'code', codeId: codeId(db, 'doctor'), start: 960, end: 1020 })
    releaseMonth(db, leitung, 1, 2026, 10)
    clearDuties(leitung, 1, [{ employeeId: anna, date: monday }])
    expect(db.select().from(changeLog).all()).toEqual([
      expect.objectContaining({ date: monday, employeeId: anna, field: 'entry', before: expect.stringContaining('F2'), after: expect.not.stringContaining('F2'), changedBy: leitung.id }),
    ])
  })

  it('drops the „Im Dienst erkrankt“ marker of a day that has no duty left', () => {
    put(anna, monday, { kind: 'shift', shiftTemplateId: templateId(db, 'F2'), start: 450, end: 945 })
    db.insert(earlySickLeaves).values({ employeeId: anna, date: monday, leftAt: 600, createdAt: '2026-10-05T10:00:00.000Z', createdBy: leitung.id }).run()
    clearDuties(leitung, 1, [{ employeeId: anna, date: monday }])
    expect(db.select().from(earlySickLeaves).all()).toEqual([])
  })

  describe('help-outs', () => {
    let krippe: number
    let leitungKrippe: SessionUser
    let kim: number
    beforeEach(() => {
      krippe = addFacility(db, 'Krippe')
      leitungKrippe = addUser(db, 'leitung-krippe', 'admin', null, krippe)
      kim = addEmployee(db, 'Kim', { facilityId: krippe })
      addHelpOut(db, anna, krippe, 2026, 10)
      addHelpOut(db, kim, 1, 2026, 10)
    })

    it('leaves the own staff\'s help-out day in another plan alone, without refusing', () => {
      applyToCells(db, leitungKrippe, krippe, [{ employeeId: anna, date: tuesday }], 'replace', { kind: 'shift', templateId: templateId(db, 'F2', krippe) })
      const before = dayOf(anna, tuesday)
      expect(clearDuties(leitung, 1, [{ employeeId: anna, date: tuesday }]).deleted).toBe(0)
      expect(dayOf(anna, tuesday)).toEqual(before)
    })

    it('clears a helper\'s duties planned here, never the helper\'s home day', () => {
      applyToCells(db, leitung, 1, [{ employeeId: kim, date: monday }], 'replace', { kind: 'shift', templateId: templateId(db, 'F2') })
      applyToCells(db, leitungKrippe, krippe, [{ employeeId: kim, date: tuesday }], 'replace', { kind: 'shift', templateId: templateId(db, 'M', krippe) })
      const home = dayOf(kim, tuesday)
      expect(clearDuties(leitung, 1, [{ employeeId: kim, date: monday }, { employeeId: kim, date: tuesday }]).deleted).toBe(1)
      expect(dayOf(kim, monday)).toEqual([])
      expect(dayOf(kim, tuesday)).toEqual(home)
    })

    it('refuses a person who is neither staff nor helper', () => {
      const lea = addEmployee(db, 'Lea', { facilityId: krippe })
      expect(errorCode(() => clearDuties(leitung, 1, [{ employeeId: lea, date: monday }]))).toBe('employee_not_found')
    })
  })

  describe('with a chosen group (the month of one group view)', () => {
    const wednesday = '2026-10-07'
    let maeuse: number
    let baeren: number
    let mia: number
    let dora: number
    let kim: number
    beforeEach(() => {
      maeuse = addGroup(db, 1, 'Mäuse')
      baeren = addGroup(db, 1, 'Bären')
      mia = addEmployee(db, 'Mia', { groupId: maeuse })
      dora = addEmployee(db, 'Dora') // Springer
      const krippe = addFacility(db, 'Krippe')
      kim = addEmployee(db, 'Kim', { facilityId: krippe })
      addHelpOut(db, kim, 1, 2026, 10)
    })
    const shift = (values: Row = {}): Row => ({ kind: 'shift', shiftTemplateId: templateId(db, 'F2'), start: 450, end: 945, ...values })
    const clearGroup = (cells: CellRef[], groupId: number) => applyToCells(db, leitung, 1, cells, 'clear_duties', null, { dutiesOfGroup: groupId })

    it('removes exactly the duties counting for the group: members\' own ones, Springer\'s and helpers\' for it', () => {
      const keep = [
        put(mia, tuesday, { kind: 'special', start: 540, end: 900, groupId: baeren }),
        put(mia, wednesday, code('prep_time', { start: 960, end: 1020, groupId: baeren })),
        put(dora, tuesday, shift({ groupId: baeren })),
        put(kim, tuesday, shift({ helpFacilityId: 1 })),
      ]
      put(mia, monday, shift())
      put(mia, wednesday, shift())
      put(dora, monday, shift({ groupId: maeuse }))
      put(dora, monday, { kind: 'break', start: 960, end: 975 })
      put(kim, monday, shift({ groupId: maeuse, helpFacilityId: 1 }))
      const cells = [mia, dora, kim].flatMap(employeeId => [monday, tuesday, wednesday].map(date => ({ employeeId, date })))
      expect(clearGroup(cells, maeuse).deleted).toBe(5)
      expect(db.select({ id: entries.id }).from(entries).all().map(row => row.id).sort()).toEqual(keep.sort())
    })

    it('keeps a break while work for another group is left in the cell', () => {
      put(dora, monday, shift({ groupId: maeuse, end: 720, breakStart: null, breakEnd: null }))
      const other = put(dora, monday, { kind: 'special', start: 750, end: 960, groupId: baeren })
      const pause = put(dora, monday, { kind: 'break', start: 720, end: 750 })
      expect(clearGroup([{ employeeId: dora, date: monday }], maeuse).deleted).toBe(1)
      expect(dayOf(dora, monday).map(entry => entry.id)).toEqual([other, pause])
    })

    it('refuses a group of another facility', () => {
      const krippeGroup = addGroup(db, addFacility(db, 'Hort'), 'Füchse')
      expect(errorCode(() => clearGroup([{ employeeId: mia, date: monday }], krippeGroup))).toBe('group_not_found')
    })
  })

  describe('private days', () => {
    let editor: SessionUser
    beforeEach(() => {
      editor = { ...leitung, permissions: new Set([...leitung.permissions].filter(key => key !== 'employees.sickness')) } as SessionUser
      put(anna, monday, code('sick', { start: 450, end: 600 }))
      put(anna, monday, { kind: 'shift', shiftTemplateId: templateId(db, 'S'), start: 600, end: 1020 })
      put(ben, monday, { kind: 'shift', shiftTemplateId: templateId(db, 'S'), start: 600, end: 1020 })
    })

    it('without the sick days right leaves a private day untouched and uncounted, without refusing', () => {
      const result = clearDuties(editor, 1, [{ employeeId: anna, date: monday }, { employeeId: ben, date: monday }])
      expect(result).toEqual({ skippedAbsent: false, deleted: 1 })
      expect(dayOf(anna, monday)).toHaveLength(2)
      expect(dayOf(ben, monday)).toEqual([])
    })

    it('with the right removes the duty beside it and keeps the private code', () => {
      expect(clearDuties(leitung, 1, [{ employeeId: anna, date: monday }]).deleted).toBe(1)
      expect(dayOf(anna, monday).map(entry => entry.absenceCodeId)).toEqual([codeId(db, 'sick')])
    })
  })
})
