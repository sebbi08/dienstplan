import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import { changeLog, longAbsences } from '../../server/db/schema'
import { weekTemplateApplySchema } from '../../server/schemas'
import { createClosure } from '../../server/services/closures'
import { applyToCells } from '../../server/services/entries'
import { loadEntries } from '../../server/services/queries'
import { releaseMonth } from '../../server/services/release'
import {
  applyWeekTemplate, createWeekTemplate, weekTemplateNames, weekTemplateUsesOf,
} from '../../server/services/weekTemplates'
import type { SessionUser, WeekTemplateEntryInput } from '../../shared/types/api'
import { addEmployee, addFacility, addGroup, addHelpOut, addUser, codeId, createTestDb, templateId } from '../helpers/fixtures'

// 2026-10-12 is a Monday.
const monday = '2026-10-12'
const tuesday = '2026-10-13'
const wednesday = '2026-10-14'
const thursday = '2026-10-15'
const friday = '2026-10-16'

/** A special shift of the template on the weekday (0 = Monday), start and end in minutes. */
const special = (employeeId: number, weekday: number, start: number, end: number): WeekTemplateEntryInput =>
  ({ employeeId, weekday, kind: 'special', start, end })

describe('„Vorlage einsetzen“ with „Dienste ersetzen“', () => {
  let db: Db
  let admin: SessionUser
  let anna: number
  let berta: number
  let carl: number
  beforeEach(() => {
    db = createTestDb()
    admin = addUser(db, 'leitung', 'admin')
    anna = addEmployee(db, 'Anna')
    berta = addEmployee(db, 'Berta')
    carl = addEmployee(db, 'Carl')
  })
  const shift = (employeeId: number, date: string, label: string) =>
    applyToCells(db, admin, 1, [{ employeeId, date }], 'replace', { kind: 'shift', templateId: templateId(db, label) })
  const code = (employeeId: number, date: string, key: string, start?: number, end?: number) =>
    applyToCells(db, admin, 1, [{ employeeId, date }], 'add', { kind: 'code', codeId: codeId(db, key), start, end })
  const addBreak = (employeeId: number, date: string, start: number, end: number) =>
    applyToCells(db, admin, 1, [{ employeeId, date }], 'add', { kind: 'break', start, end })
  const cell = (employeeId: number, date: string) => loadEntries(db, { employeeId, from: date, to: date }).map(e => e.shortLabel ?? e.label)
  const template = (entries: WeekTemplateEntryInput[], name = 'Woche A') =>
    createWeekTemplate(db, 1, { name, groupId: null, entries })

  /** Anna: Monday 8–16, Tuesday 8–12; Berta: Monday 9–15; Carl is not in the template. A full plan around it. */
  const fullWeek = () => {
    const made = template([special(anna, 0, 480, 960), special(anna, 1, 480, 720), special(berta, 0, 540, 900)])
    shift(anna, monday, 'F1')
    addBreak(anna, monday, 600, 615)
    code(anna, monday, 'office', 840, 900) // Büro 14–15: a duty, replaced too
    shift(anna, tuesday, 'F1')
    code(anna, tuesday, 'doctor', 840, 900) // Arzt 14–15, after the template's 8–12: stays
    shift(anna, wednesday, 'S') // nothing in the template on Wednesday: untouched
    shift(carl, monday, 'S') // not in the template: untouched
    return made
  }

  it('replaces the duties of the template\'s people on its days and leaves other days and people alone', () => {
    const made = fullWeek()
    const result = applyWeekTemplate(db, admin, 1, made.id, monday, 'replace')
    expect(cell(anna, monday)).toEqual(['8:00–16:00'])
    expect(cell(anna, tuesday)).toEqual(['8:00–12:00', 'Arzt 14:00–15:00'])
    expect(cell(anna, wednesday)).toEqual(['S'])
    expect(cell(berta, monday)).toEqual(['9:00–15:00'])
    expect(cell(carl, monday)).toEqual(['S'])
    expect(result).toEqual({ filled: 3, replaced: 2, skipped: 0, skippedDays: [], infosKept: [] })
    // The week is marked with the template, and the apply itself is no change since („– danach angepasst“).
    expect(Object.fromEntries(weekTemplateNames(db, 1, monday, monday))).toEqual({ [monday]: { 0: 'Woche A' } })
    expect(weekTemplateUsesOf(db, 1, monday, monday).get(monday)).toMatchObject({ changedSince: false })
    shift(anna, wednesday, 'M')
    expect(weekTemplateUsesOf(db, 1, monday, monday).get(monday)).toMatchObject({ changedSince: true })
  })

  it('„Nur leere Felder füllen“ (the default) still fills only empty days and names the occupied ones', () => {
    const made = fullWeek()
    const result = applyWeekTemplate(db, admin, 1, made.id, monday)
    expect(cell(anna, monday)).toEqual(['F1', '[10:00–10:15]', 'Büro 14:00–15:00'])
    expect(cell(anna, tuesday)).toEqual(['F1', 'Arzt 14:00–15:00'])
    expect(cell(berta, monday)).toEqual(['9:00–15:00'])
    expect(result).toEqual({
      filled: 1, replaced: 0, skipped: 2, infosKept: [],
      skippedDays: [
        { employeeId: anna, name: 'Anna', date: monday, reason: 'occupied' },
        { employeeId: anna, name: 'Anna', date: tuesday, reason: 'occupied' },
      ],
    })
  })

  it('always keeps absences, closures, help-outs and long absences, and leaves a day with an Arzt or Termin in the time alone', () => {
    const krippe = addFacility(db, 'Krippe')
    const leitungKrippe = addUser(db, 'krippe', 'admin', null, krippe)
    addHelpOut(db, berta, krippe, 2026, 10)
    const made = template([0, 1, 2, 3, 4].flatMap(day => [special(anna, day, 480, 720), special(berta, day, 480, 720)]))
    code(anna, monday, 'vacation') // Urlaub
    code(berta, monday, 'sick') // Krank
    code(anna, tuesday, 'doctor', 540, 600) // only an Arzt 9–10, inside 8–12
    code(berta, tuesday, 'training', 600, 660) // only a Fortbildung 10–11 with times, inside 8–12
    createClosure(db, admin, 1, { startDate: wednesday, endDate: wednesday, label: 'Konzeptionstag', mode: 'closure_day' })
    shift(anna, thursday, 'F1')
    code(anna, thursday, 'doctor', 840, 900) // Arzt 14–15 after 8–12: stays, F1 goes
    applyToCells(db, leitungKrippe, krippe, [{ employeeId: berta, date: thursday }], 'replace', { kind: 'shift', templateId: templateId(db, 'F1', krippe) })
    db.insert(longAbsences).values({ employeeId: anna, reason: 'sick', start: friday, end: friday, createdAt: 'x', updatedAt: 'x' }).run()
    shift(berta, friday, 'S')

    const result = applyWeekTemplate(db, admin, 1, made.id, monday, 'replace')
    expect(cell(anna, monday)).toEqual(['Urlaub'])
    expect(cell(berta, monday)).toEqual(['Krank'])
    expect(cell(anna, tuesday)).toEqual(['Arzt 9:00–10:00'])
    expect(cell(berta, tuesday)).toEqual(['Fortbildung 10:00–11:00'])
    expect(cell(anna, wednesday)).toEqual(['Schließtag'])
    expect(cell(anna, thursday)).toEqual(['8:00–12:00', 'Arzt 14:00–15:00'])
    expect(cell(berta, thursday)).toEqual(['F1'])
    expect(cell(anna, friday)).toEqual([])
    expect(cell(berta, friday)).toEqual(['8:00–12:00'])
    const skipped = (employeeId: number, name: string, date: string, reason: string) => ({ employeeId, name, date, reason })
    expect(result).toEqual({
      filled: 2, replaced: 2, skipped: 8, infosKept: [],
      skippedDays: [
        skipped(anna, 'Anna', monday, 'absent'),
        skipped(anna, 'Anna', tuesday, 'doctor_overlap'),
        skipped(anna, 'Anna', wednesday, 'closure'),
        skipped(anna, 'Anna', friday, 'absent'),
        skipped(berta, 'Berta', monday, 'absent'),
        skipped(berta, 'Berta', tuesday, 'entry_overlap'),
        skipped(berta, 'Berta', wednesday, 'closure'),
        skipped(berta, 'Berta', thursday, 'elsewhere'),
      ],
    })
  })

  it('skips public holidays (no day to fill)', () => {
    const made = template([special(anna, 4, 480, 720)])
    // 2026-12-25 (1. Weihnachtstag) is the Friday of the week from 2026-12-21.
    expect(applyWeekTemplate(db, admin, 1, made.id, '2026-12-21', 'replace')).toMatchObject({
      filled: 0, replaced: 0, skippedDays: [{ employeeId: anna, date: '2026-12-25', reason: 'day_off' }],
    })
    expect(cell(anna, '2026-12-25')).toEqual([])
  })

  it('logs every replaced day in a released month', () => {
    const made = template([special(anna, 0, 480, 960), special(berta, 0, 480, 960)])
    shift(anna, monday, 'F1')
    releaseMonth(db, admin, 1, 2026, 10)
    const before = db.select().from(changeLog).all().length
    applyWeekTemplate(db, admin, 1, made.id, monday, 'replace')
    expect(db.select().from(changeLog).all().slice(before).map(row => [row.employeeId, row.date, row.field, row.before, row.after])).toEqual([
      [anna, monday, 'entry', 'F1 7:00–13:15', '8:00–16:00'],
      [berta, monday, 'entry', '—', '8:00–16:00'],
    ])
  })
})

describe('„Dienste ersetzen“ with a group template', () => {
  it('replaces only the group\'s duties: a duty for another group stays, a clash leaves the person alone that day', () => {
    const db = createTestDb()
    const admin = addUser(db, 'leitung', 'admin')
    const maeuse = addGroup(db, 1, 'Mäuse')
    const baeren = addGroup(db, 1, 'Bären')
    const anna = addEmployee(db, 'Anna', { groupId: maeuse })
    const berta = addEmployee(db, 'Berta', { groupId: maeuse })
    const carl = addEmployee(db, 'Carl', { groupId: baeren })
    const shift = (employeeId: number, date: string, label: string, groupId: number | null = null) =>
      applyToCells(db, admin, 1, [{ employeeId, date }], 'replace', { kind: 'shift', templateId: templateId(db, label), groupId })
    const add = (employeeId: number, date: string, key: string, start: number, end: number) =>
      applyToCells(db, admin, 1, [{ employeeId, date }], 'add', { kind: 'code', codeId: codeId(db, key), start, end })
    const labels = (employeeId: number, date: string) => loadEntries(db, { employeeId, from: date, to: date }).map(e => e.shortLabel ?? e.label)
    const made = createWeekTemplate(db, 1, {
      name: 'Mäuse A', groupId: maeuse, entries: [special(anna, 0, 480, 720), special(berta, 0, 900, 1020), special(berta, 1, 480, 720)],
    })
    shift(anna, monday, 'F1', baeren) // 7:00–13:15 for the Bären: stays and clashes with 8:00–12:00
    add(anna, monday, 'prep_time', 840, 900)
    shift(berta, monday, 'F1', baeren) // for the Bären: stays beside 15:00–17:00
    add(berta, monday, 'office', 840, 900) // Büro counts for the Mäuse (home group): replaced
    shift(berta, tuesday, 'S') // home-group duty: replaced
    shift(anna, tuesday, 'M') // nothing in the template on Tuesday for Anna: untouched
    shift(carl, monday, 'S') // no member: untouched

    const result = applyWeekTemplate(db, admin, 1, made.id, monday, 'replace')
    expect(labels(anna, monday)).toEqual(['F1', 'VZ 14:00–15:00'])
    expect(labels(berta, monday)).toEqual(['F1', '15:00–17:00'])
    expect(labels(berta, tuesday)).toEqual(['8:00–12:00'])
    expect(labels(anna, tuesday)).toEqual(['M'])
    expect(labels(carl, monday)).toEqual(['S'])
    expect(result).toEqual({
      filled: 2, replaced: 2, skipped: 1, infosKept: [],
      skippedDays: [{ employeeId: anna, name: 'Anna', date: monday, reason: 'conflict' }],
    })
    expect(Object.fromEntries(weekTemplateNames(db, 1, monday, monday))).toEqual({ [monday]: { [maeuse]: 'Mäuse A' } })
  })
})

describe('the body of „Vorlage einsetzen“', () => {
  it('takes the mode, „Nur leere Felder füllen“ when left out', () => {
    expect(weekTemplateApplySchema.parse({ weekStart: monday })).toEqual({ weekStart: monday, mode: 'fill' })
    expect(weekTemplateApplySchema.parse({ weekStart: monday, mode: 'replace' })).toEqual({ weekStart: monday, mode: 'replace' })
    expect(weekTemplateApplySchema.safeParse({ weekStart: monday, mode: 'clear' }).success).toBe(false)
  })
})
