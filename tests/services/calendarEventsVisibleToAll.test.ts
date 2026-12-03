import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import { calendarEvents, employees } from '../../server/db/schema'
import {
  createCalendarEvent, eventAudienceFor, eventAudienceForPrint, eventAudienceOf, getMyYearCalendar, getStaffYearCalendar, getYearCalendar,
  listCalendarEvents, updateCalendarEvent, type CalendarEventInput,
} from '../../server/services/calendar'
import { getMonthPlan, getMyPlan } from '../../server/services/plan'
import { releaseMonth } from '../../server/services/release'
import { eventVisibleTo, PUBLIC_AUDIENCE } from '../../shared/domain/calendarEvents'
import type { CalendarEventDto, SessionUser } from '../../shared/types/api'
import { addEmployee, addGroup, addUser, createTestDb } from '../helpers/fixtures'

/**
 * „Für alle sichtbar“ on a Termin for „Bestimmte Personen“: everybody of the facility sees it like a Termin for „Alle“
 * (calendar, Terminliste, plan, Mein Dienstplan / Mein Kalender, tablet, printouts), while it still belongs to the chosen
 * people (their rows in the year calendar). Off: as before, only the chosen people and the managers.
 */
const TODAY = '2026-10-01'

const input = (changes: Partial<CalendarEventInput> = {}): CalendarEventInput => ({
  date: '2026-10-14', endDate: null, start: null, end: null, title: 'Termin', visibility: 'all', groupIds: [], employeeIds: [], ...changes,
})

let db: Db
let anna: number
let ben: number
let carla: number
let leitung: SessionUser
let annaUser: SessionUser
let benUser: SessionUser
let tablet: SessionUser

const titles = (events: { title: string }[]) => events.map(event => event.title)
const byTitle = (events: CalendarEventDto[], title: string) => events.find(event => event.title === title)

beforeEach(() => {
  db = createTestDb()
  const baeren = addGroup(db, 1, 'Bären')
  anna = addEmployee(db, 'Anna', { groupId: baeren })
  ben = addEmployee(db, 'Ben', { groupId: baeren })
  carla = addEmployee(db, 'Carla')
  leitung = addUser(db, 'leitung', 'admin')
  annaUser = addUser(db, 'anna', 'observer', anna)
  benUser = addUser(db, 'ben', 'observer', ben)
  tablet = addUser(db, 'tablet', 'terminal')
  createCalendarEvent(db, 1, input({ date: '2026-10-07', title: 'Gespräch Anna', visibility: 'employees', employeeIds: [anna, carla] }))
  createCalendarEvent(db, 1, input({
    date: '2026-10-08', endDate: '2026-10-09', title: 'Fortbildung Anna', visibility: 'employees', employeeIds: [anna, carla], visibleToAll: true,
  }))
})

describe('the shared rule', () => {
  const event = { visibility: 'employees' as const, groupIds: [], employeeIds: [1] }
  it('shows a Termin for persons to everyone only with „Für alle sichtbar“', () => {
    expect(eventVisibleTo({ ...event, visibleToAll: false }, { seesAll: false, employeeId: 2, groupId: null })).toBe(false)
    expect(eventVisibleTo({ ...event, visibleToAll: true }, { seesAll: false, employeeId: 2, groupId: null })).toBe(true)
    expect(eventVisibleTo({ ...event, visibleToAll: true }, PUBLIC_AUDIENCE)).toBe(true)
    expect(eventVisibleTo({ ...event, visibleToAll: false }, PUBLIC_AUDIENCE)).toBe(false)
  })

  it('ignores the flag on any other choice (never wider than chosen)', () => {
    expect(eventVisibleTo({ visibility: 'leaders', groupIds: [], employeeIds: [], visibleToAll: true }, PUBLIC_AUDIENCE)).toBe(false)
    expect(eventVisibleTo({ visibility: 'groups', groupIds: [3], employeeIds: [], visibleToAll: true }, PUBLIC_AUDIENCE)).toBe(false)
  })
})

describe('saving „Für alle sichtbar“', () => {
  it('keeps it only with „Bestimmte Personen“, off by default, unchanged when left out', () => {
    expect(byTitle(listCalendarEvents(db, 1, 2026), 'Gespräch Anna')!.visibleToAll).toBe(false)
    expect(byTitle(listCalendarEvents(db, 1, 2026), 'Fortbildung Anna')!.visibleToAll).toBe(true)
    // Another choice: dropped.
    expect(createCalendarEvent(db, 1, input({ title: 'Alle', visibleToAll: true })).visibleToAll).toBe(false)
    const id = byTitle(listCalendarEvents(db, 1, 2026), 'Fortbildung Anna')!.id
    const stored = () => db.select({ v: calendarEvents.visibleToAll }).from(calendarEvents).where(eq(calendarEvents.id, id)).get()!.v
    // Left out on a change (e.g. the Schließzeit's save): as it was.
    updateCalendarEvent(db, 1, id, input({ date: '2026-10-08', title: 'Fortbildung Anna', visibility: 'employees', employeeIds: [anna] }))
    expect(stored()).toBe(true)
    updateCalendarEvent(db, 1, id, input({ title: 'Fortbildung Anna', visibility: 'employees', employeeIds: [anna], visibleToAll: false }))
    expect(stored()).toBe(false)
    updateCalendarEvent(db, 1, id, input({ title: 'Fortbildung Anna', visibility: 'employees', employeeIds: [anna], visibleToAll: true }))
    updateCalendarEvent(db, 1, id, input({ title: 'Fortbildung Anna', visibility: 'groups', groupIds: [addGroup(db, 1, 'Igel')] }))
    expect(stored()).toBe(false)
  })

  it('goes off when the list loses its last person (narrowed to „Nur Leitung und Träger“)', () => {
    const dora = addEmployee(db, 'Dora')
    const event = createCalendarEvent(db, 1, input({ title: 'Nur Dora', visibility: 'employees', employeeIds: [dora], visibleToAll: true }))
    db.delete(employees).where(eq(employees.id, dora)).run()
    expect(db.select({ visibility: calendarEvents.visibility, v: calendarEvents.visibleToAll }).from(calendarEvents)
      .where(eq(calendarEvents.id, event.id)).get()).toEqual({ visibility: 'leaders', v: false })
  })
})

describe('who sees it', () => {
  it('off: the chosen person and the managers, nobody else (no title, no count)', () => {
    expect(titles(getMyYearCalendar(db, annaUser, 2026).events)).toEqual(['Gespräch Anna', 'Fortbildung Anna'])
    expect(titles(getYearCalendar(db, 1, 2026, { eventAudience: eventAudienceOf(db, leitung) }).events)).toEqual(['Gespräch Anna', 'Fortbildung Anna'])
    const forBen = getMyYearCalendar(db, benUser, 2026)
    expect(titles(forBen.events)).toEqual(['Fortbildung Anna'])
    expect(JSON.stringify(forBen)).not.toContain('Gespräch Anna')
    releaseMonth(db, leitung, 1, 2026, 10, new Date('2026-09-25T10:00:00Z'))
    expect(JSON.stringify(getMonthPlan(db, benUser, 1, 2026, 10, TODAY))).not.toContain('Gespräch Anna')
  })

  it('on: everyone – year calendar, plan, Mein Dienstplan, tablet and printouts', () => {
    releaseMonth(db, leitung, 1, 2026, 10, new Date('2026-09-25T10:00:00Z'))
    const planDays = (viewer: SessionUser, audience = eventAudienceOf(db, viewer)) =>
      getMonthPlan(db, viewer, 1, 2026, 10, TODAY, audience).days.filter(day => day.events.some(event => event.title === 'Fortbildung Anna')).map(day => day.date)
    for (const viewer of [benUser, tablet, leitung]) expect(planDays(viewer)).toEqual(['2026-10-08', '2026-10-09'])
    expect(getMyPlan(db, benUser, 2026, 10, TODAY).days.filter(day => titles(day.events).includes('Fortbildung Anna')).length).toBe(2)
    expect(titles(getStaffYearCalendar(db, 1, 2026, null).events)).toEqual(['Fortbildung Anna'])
    // Printouts show it like „Alle“, for every viewer; the other one only internally.
    for (const viewer of [benUser, leitung, tablet]) expect(planDays(viewer, eventAudienceForPrint(db, viewer, false))).toEqual(['2026-10-08', '2026-10-09'])
    const printed = (viewer: SessionUser, internal: boolean) =>
      titles(getYearCalendar(db, 1, 2026, { eventAudience: eventAudienceFor(db, viewer, { print: true, internal }) }).events)
    expect(printed(leitung, false)).toEqual(['Fortbildung Anna'])
    expect(printed(leitung, true)).toEqual(['Gespräch Anna', 'Fortbildung Anna'])
  })
})

describe('person rows (the chosen people of what the viewer sees)', () => {
  it('managers get every chosen person', () => {
    const events = getYearCalendar(db, 1, 2026, { eventAudience: eventAudienceOf(db, leitung) }).events
    expect(byTitle(events, 'Gespräch Anna')!.employeeIds).toEqual([anna, carla])
  })

  it('„Für alle sichtbar“: everybody gets the chosen people, for their rows', () => {
    expect(byTitle(getMyYearCalendar(db, benUser, 2026).events, 'Fortbildung Anna')!.employeeIds).toEqual([anna, carla])
    expect(byTitle(getStaffYearCalendar(db, 1, 2026, null).events, 'Fortbildung Anna')!.employeeIds).toEqual([anna, carla])
  })

  it('off: the chosen person gets only themselves – whom else it is for stays hidden', () => {
    expect(byTitle(getMyYearCalendar(db, annaUser, 2026).events, 'Gespräch Anna')!.employeeIds).toEqual([anna])
  })
})
