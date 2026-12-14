import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import {
  calendarEvents, changeLog, dayNotes, employees, entries, longAbsences, weekTemplateEntries, weekTemplateInfos,
} from '../../server/db/schema'
import type { ServiceError } from '../../server/lib/errors'
import { createClosure } from '../../server/services/closures'
import { addHours } from '../../server/services/employees'
import { applyToCells, setDayNote } from '../../server/services/entries'
import { loadEntries } from '../../server/services/queries'
import { releaseMonth } from '../../server/services/release'
import {
  applyDayTemplate, applyWeekTemplate, createWeekTemplate, deleteWeekTemplate, getWeekTemplate, listWeekTemplates,
  renameWeekTemplate, replaceWeekTemplate, saveDayTemplate, saveWeekTemplate,
} from '../../server/services/weekTemplates'
import type { SessionUser, WeekTemplateEntryInput } from '../../shared/types/api'
import {
  addEmployee, addFacility, addGroup, addHelpOut, addUser, codeId, createTestDb, errorCode, templateId,
} from '../helpers/fixtures'

// 2026-10-05 is a Monday; the Teamsitzung days are Wednesdays (2026-10-07, 2026-10-14, 2026-10-21).
const source = '2026-10-05'
const day = '2026-10-14'

/** The Teamsitzung: 8:00–16:00 with a break 12:00–12:30, as a special shift. */
const meeting = (employeeId: number): WeekTemplateEntryInput => ({
  employeeId, weekday: 0, kind: 'special', start: 480, end: 960, breakStart: 720, breakEnd: 750, note: 'Teamsitzung',
})

describe('Tagesvorlagen (day templates)', () => {
  let db: Db
  let admin: SessionUser
  let anna: number
  let berta: number
  let carl: number
  let dora: number
  beforeEach(() => {
    db = createTestDb()
    admin = addUser(db, 'leitung', 'admin')
    anna = addEmployee(db, 'Anna')
    berta = addEmployee(db, 'Berta')
    carl = addEmployee(db, 'Carl')
    dora = addEmployee(db, 'Dora')
  })
  const shift = (employeeId: number, date: string, label: string) =>
    applyToCells(db, admin, 1, [{ employeeId, date }], 'replace', { kind: 'shift', templateId: templateId(db, label) })
  const code = (employeeId: number, date: string, key: string, start?: number, end?: number) =>
    applyToCells(db, admin, 1, [{ employeeId, date }], 'add', { kind: 'code', codeId: codeId(db, key), start, end })
  const addBreak = (employeeId: number, date: string, start: number, end: number) =>
    applyToCells(db, admin, 1, [{ employeeId, date }], 'add', { kind: 'break', start, end })
  const cell = (employeeId: number, date: string) => loadEntries(db, { employeeId, from: date, to: date }).map(e => e.shortLabel ?? e.label)
  const teamsitzung = (entries: WeekTemplateEntryInput[] = [meeting(anna), meeting(berta), meeting(carl), meeting(dora)]) =>
    createWeekTemplate(db, 1, { name: 'Teamsitzung', kind: 'day', groupId: null, entries, infos: [{ weekday: 0, info1: 'Teamsitzung 8–16 Uhr', info2: '' }] })
  const note = (date: string) => db.select().from(dayNotes).all().find(row => row.date === date)

  it('creates a day template in the editor: one day (weekday 0), listed apart from the week templates', () => {
    shift(anna, source, 'F1')
    saveWeekTemplate(db, 1, { name: 'Woche A', weekStart: source })
    const created = teamsitzung()
    expect(created.kind).toBe('day')
    expect(created.infos).toEqual([{ weekday: 0, info1: 'Teamsitzung 8–16 Uhr', info2: '' }])
    expect(created.entries.map(entry => [entry.employeeId, entry.weekday, entry.label])).toEqual([anna, berta, carl, dora].map(id => [id, 0, '8:00–16:00']))
    expect(getWeekTemplate(db, 1, created.id).kind).toBe('day')
    // Week templates and day templates are listed apart; a day template's preview has one day.
    expect(listWeekTemplates(db, 1).map(t => [t.name, t.kind])).toEqual([['Woche A', 'week']])
    expect(listWeekTemplates(db, 1, 'day').map(t => [t.name, t.kind, t.rows[0]!.days])).toEqual([['Teamsitzung', 'day', ['8:00–16:00']]])
    // Only weekday 0, for entries and infos.
    expect(errorCode(() => createWeekTemplate(db, 1, { name: 'X', kind: 'day', groupId: null, entries: [{ ...meeting(anna), weekday: 1 }] })))
      .toBe('invalid_weekday')
    expect(errorCode(() => createWeekTemplate(db, 1, {
      name: 'X', kind: 'day', groupId: null, entries: [meeting(anna)], infos: [{ weekday: 2, info1: 'x', info2: '' }],
    }))).toBe('invalid_weekday')
    // Urlaub never goes in, as in a week template; the name is shared with the week templates.
    expect(errorCode(() => createWeekTemplate(db, 1, {
      name: 'X', kind: 'day', groupId: null, entries: [{ employeeId: anna, weekday: 0, kind: 'code', codeId: codeId(db, 'vacation') }],
    }))).toBe('template_entry_not_allowed')
    expect(errorCode(() => createWeekTemplate(db, 1, { name: 'Woche A', kind: 'day', groupId: null, entries: [meeting(anna)] }))).toBe('name_taken')
    // A refused cell says it is a Tagesvorlage's, so the message names „Tag“ instead of „Montag“.
    const refused = (() => {
      try {
        createWeekTemplate(db, 1, { name: 'X', kind: 'day', groupId: null, entries: [meeting(anna), { ...meeting(anna), start: 600, end: 700, breakStart: null, breakEnd: null }] })
      }
      catch (error) {
        return error as ServiceError
      }
    })()
    expect(refused).toMatchObject({ code: 'entries_overlap', details: { employeeId: anna, weekday: 0, name: 'Anna', kind: 'day' } })
  })

  it('edits, renames and deletes a day template like a week template; it stays a day template', () => {
    const created = teamsitzung()
    const replaced = replaceWeekTemplate(db, 1, created.id, { name: 'Teamtag', groupId: null, entries: [meeting(anna)] })
    expect(replaced.kind).toBe('day')
    expect(replaced.entries.map(entry => entry.employeeId)).toEqual([anna])
    expect(errorCode(() => replaceWeekTemplate(db, 1, created.id, { name: 'Teamtag', groupId: null, entries: [{ ...meeting(anna), weekday: 3 }] })))
      .toBe('invalid_weekday')
    renameWeekTemplate(db, 1, created.id, 'Teamsitzung November')
    expect(listWeekTemplates(db, 1, 'day').map(t => t.name)).toEqual(['Teamsitzung November'])
    deleteWeekTemplate(db, 1, created.id)
    expect(listWeekTemplates(db, 1, 'day')).toEqual([])
  })

  it('saves a plan day as a day template: its duties and Info 1 / Info 2, without absences', () => {
    shift(anna, '2026-10-07', 'F1')
    addBreak(anna, '2026-10-07', 600, 615)
    code(berta, '2026-10-07', 'prep_time', 450, 570)
    shift(berta, '2026-10-07', 'S')
    code(carl, '2026-10-07', 'vacation')
    code(dora, '2026-10-07', 'doctor', 480, 540)
    shift(anna, '2026-10-08', 'M') // another day: not taken
    setDayNote(db, admin, 1, '2026-10-07', 'info1', 'Teamsitzung')
    const saved = saveDayTemplate(db, 1, { name: ' Teamsitzung ', date: '2026-10-07' })
    expect(saved).toMatchObject({ name: 'Teamsitzung', kind: 'day' })
    expect(saved.rows).toEqual([
      { employeeId: anna, name: 'Anna', days: ['F1 + [10:00–10:15]'] },
      { employeeId: berta, name: 'Berta', days: ['VZ 7:30–9:30 + S'] },
    ])
    expect(db.select().from(weekTemplateEntries).all().every(row => row.weekday === 0)).toBe(true)
    expect(db.select().from(weekTemplateInfos).all()).toEqual([{ weekTemplateId: saved.id, weekday: 0, info1: 'Teamsitzung', info2: '' }])

    // Saved again under its name: replaced; a week template's name is taken, and a week cannot take a day's name.
    shift(anna, '2026-10-21', 'M')
    expect(saveDayTemplate(db, 1, { name: 'Teamsitzung', date: '2026-10-21' })).toMatchObject({ id: saved.id, rows: [{ employeeId: anna, days: ['M'] }] })
    expect(db.select().from(weekTemplateInfos).all()).toEqual([])
    shift(anna, source, 'F1')
    saveWeekTemplate(db, 1, { name: 'Woche A', weekStart: source })
    expect(errorCode(() => saveDayTemplate(db, 1, { name: 'Woche A', date: '2026-10-07' }))).toBe('name_taken')
    expect(errorCode(() => saveWeekTemplate(db, 1, { name: 'Teamsitzung', weekStart: source }))).toBe('name_taken')
    // Nothing to save, no name, no date.
    expect(errorCode(() => saveDayTemplate(db, 1, { name: 'Leer', date: '2026-10-09' }))).toBe('empty_day')
    expect(errorCode(() => saveDayTemplate(db, 1, { name: ' ', date: '2026-10-07' }))).toBe('name_required')
    expect(errorCode(() => saveDayTemplate(db, 1, { name: 'X', date: '2026-02-30' }))).toBe('invalid_date')
  })

  it('„Nur leere Felder füllen“ fills only empty working days and says whom it skipped and why', () => {
    const template = teamsitzung()
    shift(anna, day, 'F1') // filled already
    code(berta, day, 'vacation') // absent
    addHours(db, 1, carl, { weeklyMinutes: 1200, validFrom: '2026-10-01', workdays: 0b00011 }, admin) // Carl: Mo–Di only
    const result = applyDayTemplate(db, admin, 1, template.id, day, 'fill')
    expect(cell(anna, day)).toEqual(['F1'])
    expect(cell(berta, day)).toEqual(['Urlaub'])
    expect(cell(carl, day)).toEqual([])
    expect(cell(dora, day)).toEqual(['8:00–16:00'])
    expect(loadEntries(db, { employeeId: dora, from: day, to: day })[0]).toMatchObject({ kind: 'special', breakStart: 720, breakEnd: 750, note: 'Teamsitzung' })
    expect(result).toEqual({
      filled: 1, unchanged: 0, infosKept: false,
      skipped: [
        { employeeId: anna, name: 'Anna', reason: 'occupied' },
        { employeeId: berta, name: 'Berta', reason: 'absent' },
        { employeeId: carl, name: 'Carl', reason: 'day_off' },
      ],
    })
    expect(note(day)).toMatchObject({ info1: 'Teamsitzung 8–16 Uhr', info2: '' })
  })

  it('„Dienste ersetzen“ replaces the duties, keeps whole-day absences and skips an Arzt inside the new duty', () => {
    const template = teamsitzung()
    shift(anna, day, 'F1')
    code(anna, day, 'office', 840, 900) // Büro: a duty, replaced too
    code(berta, day, 'vacation')
    shift(carl, day, 'S')
    addBreak(carl, day, 780, 800)
    shift(dora, day, 'F1')
    code(dora, day, 'doctor', 900, 960) // Arzt 15:00–16:00 lies inside the Teamsitzung 8:00–16:00: no cutting, Dora stays
    const result = applyDayTemplate(db, admin, 1, template.id, day, 'replace')
    expect(cell(anna, day)).toEqual(['8:00–16:00'])
    expect(cell(berta, day)).toEqual(['Urlaub'])
    expect(cell(carl, day)).toEqual(['8:00–16:00'])
    expect(cell(dora, day)).toEqual(['F1', 'Arzt 15:00–16:00'])
    expect(result).toEqual({
      filled: 2, unchanged: 0, infosKept: false,
      skipped: [{ employeeId: berta, name: 'Berta', reason: 'absent' }, { employeeId: dora, name: 'Dora', reason: 'doctor_overlap' }],
    })
  })

  it('„Dienste ersetzen“ keeps a timed Arzt or Termin outside the new duty and replaces the duties around it', () => {
    const short = (employeeId: number): WeekTemplateEntryInput => ({ employeeId, weekday: 0, kind: 'special', start: 480, end: 720 })
    const template = teamsitzung([short(anna), short(berta), short(carl), short(dora)])
    shift(anna, day, 'F1')
    code(anna, day, 'doctor', 840, 900) // Arzt 14:00–15:00 after the Teamsitzung 8:00–12:00: stays, F1 goes
    code(berta, day, 'training') // a whole day Fortbildung: absent
    code(carl, day, 'sick') // Krank: always absent, never touched
    // What a Termin entered (a Fortbildung 13:00–14:00, locked like in „Nur Dienste löschen“) stays beside the Teamsitzung.
    const event = db.insert(calendarEvents).values({ date: day, title: 'Erste Hilfe' }).returning().get()
    shift(dora, day, 'S')
    db.insert(entries).values({
      employeeId: dora, date: day, kind: 'code', absenceCodeId: codeId(db, 'training'), start: 780, end: 840,
      calendarEventId: event.id, updatedAt: 'x',
    }).run()
    const result = applyDayTemplate(db, admin, 1, template.id, day, 'replace')
    expect(cell(anna, day)).toEqual(['8:00–12:00', 'Arzt 14:00–15:00'])
    expect(cell(berta, day)).toEqual(['Fortbildung'])
    expect(cell(carl, day)).toEqual(['Krank'])
    expect(cell(dora, day)).toEqual(['8:00–12:00', 'Fortbildung 13:00–14:00'])
    expect(result).toEqual({
      filled: 2, unchanged: 0, infosKept: false,
      skipped: [{ employeeId: berta, name: 'Berta', reason: 'absent' }, { employeeId: carl, name: 'Carl', reason: 'absent' }],
    })
    // A Termin inside the new duty: the person is left alone with a reason, nothing is cut.
    const later = '2026-10-21'
    shift(dora, later, 'S')
    db.insert(entries).values({
      employeeId: dora, date: later, kind: 'code', absenceCodeId: codeId(db, 'training'), start: 600, end: 660,
      calendarEventId: event.id, updatedAt: 'x',
    }).run()
    expect(applyDayTemplate(db, admin, 1, template.id, later, 'replace').skipped)
      .toEqual([{ employeeId: dora, name: 'Dora', reason: 'entry_overlap' }])
    expect(cell(dora, later)).toEqual(['S', 'Fortbildung 10:00–11:00'])
    // „Nur leere Felder füllen“ still leaves a day with an Arzt alone.
    expect(applyDayTemplate(db, admin, 1, template.id, day, 'fill').skipped.find(item => item.employeeId === anna)?.reason).toBe('occupied')
  })

  it('fills Saturday and Sunday like a week template: anyone employed, a whole Büro/VZ day only on a contract day', () => {
    const saturday = '2026-10-10'
    const template = createWeekTemplate(db, 1, {
      name: 'Sommerfest', kind: 'day', groupId: null,
      entries: [meeting(anna), { employeeId: berta, weekday: 0, kind: 'code', codeId: codeId(db, 'office') }],
    })
    expect(applyDayTemplate(db, admin, 1, template.id, saturday, 'fill')).toEqual({
      filled: 1, unchanged: 0, infosKept: false, skipped: [{ employeeId: berta, name: 'Berta', reason: 'day_off' }],
    })
    expect(cell(anna, saturday)).toEqual(['8:00–16:00'])
  })

  it('skips public holidays, closures, long absences and people who left – in both modes', () => {
    const template = teamsitzung([meeting(anna), meeting(berta)])
    for (const mode of ['fill', 'replace'] as const) {
      expect(applyDayTemplate(db, admin, 1, template.id, '2026-12-25', mode).skipped.map(item => item.reason)).toEqual(['day_off', 'day_off'])
    }
    createClosure(db, admin, 1, { startDate: '2026-10-21', endDate: '2026-10-21', label: 'Konzeptionstag', mode: 'closure_day' })
    expect(applyDayTemplate(db, admin, 1, template.id, '2026-10-21', 'replace').skipped.map(item => item.reason)).toEqual(['closure', 'closure'])
    expect(cell(anna, '2026-10-21')).toEqual(['Schließtag'])
    db.insert(longAbsences).values({ employeeId: anna, reason: 'sick', start: '2026-10-26', end: null, createdAt: 'x', updatedAt: 'x' }).run()
    expect(applyDayTemplate(db, admin, 1, template.id, '2026-10-28', 'fill')).toMatchObject({
      filled: 1, skipped: [{ employeeId: anna, reason: 'absent' }],
    })
    expect(cell(anna, '2026-10-28')).toEqual([])
    expect(cell(berta, '2026-10-28')).toEqual(['8:00–16:00'])
  })

  it('writes Info 1 / Info 2 only into empty fields', () => {
    const template = createWeekTemplate(db, 1, {
      name: 'Teamsitzung', kind: 'day', groupId: null, entries: [meeting(anna)], infos: [{ weekday: 0, info1: 'Teamsitzung', info2: 'Kita zu ab 14 Uhr' }],
    })
    setDayNote(db, admin, 1, day, 'info2', 'Ausflug')
    expect(applyDayTemplate(db, admin, 1, template.id, day, 'replace').infosKept).toBe(true)
    expect(note(day)).toMatchObject({ info1: 'Teamsitzung', info2: 'Ausflug' })
    // A day without duties to write still gets the infos (as a week template does on a holiday).
    expect(applyDayTemplate(db, admin, 1, template.id, '2026-12-25', 'fill')).toEqual({
      filled: 0, unchanged: 0, infosKept: false, skipped: [{ employeeId: anna, name: 'Anna', reason: 'day_off' }],
    })
    expect(note('2026-12-25')).toMatchObject({ info1: 'Teamsitzung', info2: 'Kita zu ab 14 Uhr' })
  })

  it('logs every changed day in a released month (shown as „geändert“)', () => {
    const template = teamsitzung([meeting(anna), meeting(berta)])
    shift(anna, day, 'F1')
    releaseMonth(db, admin, 1, 2026, 10)
    const before = db.select().from(changeLog).all().length
    applyDayTemplate(db, admin, 1, template.id, day, 'replace')
    const logged = db.select().from(changeLog).all().slice(before)
    expect(logged.map(row => [row.employeeId, row.field, row.before, row.after])).toEqual([
      [anna, 'entry', 'F1 7:00–13:15', '8:00–16:00 [12:00–12:30] · Teamsitzung'],
      [berta, 'entry', '—', '8:00–16:00 [12:00–12:30] · Teamsitzung'],
      [null, 'info1', '', 'Teamsitzung 8–16 Uhr'],
    ])
  })

  it('keeps day and week templates apart when applying and checks its input', () => {
    shift(anna, source, 'F1')
    const week = saveWeekTemplate(db, 1, { name: 'Woche A', weekStart: source })
    const template = teamsitzung()
    expect(errorCode(() => applyWeekTemplate(db, admin, 1, template.id, '2026-10-12'))).toBe('week_template_not_found')
    expect(errorCode(() => applyDayTemplate(db, admin, 1, week.id, day, 'fill'))).toBe('day_template_not_found')
    expect(errorCode(() => applyDayTemplate(db, admin, 1, 999, day, 'fill'))).toBe('day_template_not_found')
    expect(errorCode(() => applyDayTemplate(db, admin, 1, template.id, '2026-13-01', 'fill'))).toBe('invalid_date')
  })
})

describe('Tagesvorlagen per group', () => {
  let db: Db
  let admin: SessionUser
  let maeuse: number
  let baeren: number
  let anna: number
  let berta: number
  let carl: number
  beforeEach(() => {
    db = createTestDb()
    admin = addUser(db, 'leitung', 'admin')
    maeuse = addGroup(db, 1, 'Mäuse')
    baeren = addGroup(db, 1, 'Bären')
    anna = addEmployee(db, 'Anna', { groupId: maeuse })
    berta = addEmployee(db, 'Berta', { groupId: maeuse })
    carl = addEmployee(db, 'Carl', { groupId: baeren })
  })
  const shift = (employeeId: number, date: string, label: string, groupId: number | null = null) =>
    applyToCells(db, admin, 1, [{ employeeId, date }], 'replace', { kind: 'shift', templateId: templateId(db, label), groupId })
  const labels = (employeeId: number, date: string) => loadEntries(db, { employeeId, from: date, to: date }).map(e => e.shortLabel ?? e.label)

  it('saves only the duties of the group\'s members that count for the group, without the infos', () => {
    shift(anna, '2026-10-07', 'F1')
    shift(berta, '2026-10-07', 'S', baeren) // counts for the Bären
    shift(carl, '2026-10-07', 'M', maeuse) // no member
    shift(berta, '2026-10-08', 'F1') // another day
    shift(berta, '2026-10-09', 'S', baeren)
    db.insert(dayNotes).values({ facilityId: 1, date: '2026-10-07', info1: 'Teamsitzung', info2: '' }).run()
    expect(errorCode(() => saveDayTemplate(db, 1, { name: 'Mäuse', date: '2026-10-09', groupId: maeuse }))).toBe('empty_day')
    const saved = saveDayTemplate(db, 1, { name: 'Mäuse', date: '2026-10-07', groupId: maeuse })
    expect(saved).toMatchObject({ groupId: maeuse, rows: [{ employeeId: anna, days: ['F1'] }] })
    expect(db.select().from(weekTemplateInfos).all()).toEqual([])
  })

  it('replaces only the group\'s duties: a duty for another group stays, a clash skips the person', () => {
    const template = createWeekTemplate(db, 1, {
      name: 'Mäuse-Teamsitzung', kind: 'day', groupId: maeuse,
      entries: [
        { employeeId: anna, weekday: 0, kind: 'special', start: 480, end: 720 },
        { employeeId: berta, weekday: 0, kind: 'special', start: 900, end: 1020 },
      ],
    })
    shift(anna, day, 'F1', baeren) // 7:00–13:15 for the Bären: stays and clashes with 8:00–12:00
    applyToCells(db, admin, 1, [{ employeeId: anna, date: day }], 'add', { kind: 'code', codeId: codeId(db, 'prep_time'), start: 840, end: 900 })
    shift(berta, day, 'F1', baeren) // for the Bären: stays beside 15:00–17:00
    applyToCells(db, admin, 1, [{ employeeId: berta, date: day }], 'add', { kind: 'code', codeId: codeId(db, 'office'), start: 840, end: 900 })
    shift(carl, day, 'S') // no member: untouched
    const result = applyDayTemplate(db, admin, 1, template.id, day, 'replace')
    expect(labels(anna, day)).toEqual(['F1', 'VZ 14:00–15:00'])
    expect(labels(berta, day)).toEqual(['F1', '15:00–17:00'])
    expect(labels(carl, day)).toEqual(['S'])
    expect(result).toEqual({ filled: 1, unchanged: 0, infosKept: false, skipped: [{ employeeId: anna, name: 'Anna', reason: 'conflict' }] })
  })

  it('skips a day helping out in another facility and a member who moved to another group', () => {
    const krippe = addFacility(db, 'Krippe')
    const leitungKrippe = addUser(db, 'krippe', 'admin', null, krippe)
    addHelpOut(db, berta, krippe, 2026, 10)
    applyToCells(db, leitungKrippe, krippe, [{ employeeId: berta, date: day }], 'replace', { kind: 'shift', templateId: templateId(db, 'F1', krippe) })
    const template = createWeekTemplate(db, 1, {
      name: 'Mäuse', kind: 'day', groupId: maeuse,
      entries: [{ employeeId: anna, weekday: 0, kind: 'special', start: 480, end: 720 }, { employeeId: berta, weekday: 0, kind: 'special', start: 480, end: 720 }],
    })
    for (const mode of ['fill', 'replace'] as const) {
      expect(applyDayTemplate(db, admin, 1, template.id, day, mode).skipped).toEqual([{ employeeId: berta, name: 'Berta', reason: 'elsewhere' }])
    }
    expect(labels(berta, day)).toEqual(['F1'])
    db.update(employees).set({ groupId: baeren }).run()
    expect(applyDayTemplate(db, admin, 1, template.id, '2026-10-21', 'fill').skipped.map(item => item.reason)).toEqual(['gone', 'gone'])
  })
})
