import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import { closures, employees, hygieneAreas, hygieneSessions, hygieneTasks, hygieneTicks, users } from '../../server/db/schema'
import {
  archiveHygieneArea, archiveHygieneTask, backfillHygieneTick, createHygieneArea, createHygieneTask, getHygienePlan, hygieneMonth, lockTabletHygiene,
  moveHygieneArea, moveHygieneTask, openTabletHygiene, renameHygieneArea, seedHygienePlan, seedPendingHygienePlans, tabletHygienePerson, tabletHygieneView,
  tickHygieneTask, undoHygieneTick, undoTabletHygieneTick, updateHygieneTask,
} from '../../server/services/hygiene'
import { deleteOldMonth, oldRowsOf } from '../../server/services/retentionOldRows'
import { setPin } from '../../server/services/terminal'
import type { HygieneTabletDto } from '../../shared/types/api'
import { addEmployee, addFacility, addUser, createTestDb, errorCode } from '../helpers/fixtures'

// Thursday 2026-12-17, 9:40 in Berlin.
const NOW = new Date('2026-12-17T08:40:00.000Z')
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000)
const NEXT_DAY = new Date('2026-12-18T08:00:00.000Z')
/** 9:00 in Berlin on the day (winter time is enough: the tests do not depend on the hour). */
const at = (date: string) => new Date(`${date}T08:00:00.000Z`)

const taskOf = (view: HygieneTabletDto, text: string, area = 'Gruppe') =>
  view.areas.find(entry => entry.name === area)!.tasks.find(task => task.text === text)!
const taskId = (db: Db, text: string, facilityId = 1) =>
  db.select().from(hygieneTasks).where(eq(hygieneTasks.text, text)).all().find(task => task.facilityId === facilityId)!.id

describe('the default plan', () => {
  it('is given to every facility once: at startup and to a new facility', () => {
    const db = createTestDb()
    const plan = getHygienePlan(db, 1)
    expect(plan.areas.map(area => [area.name, area.tasks.length])).toEqual([['Gruppe', 24], ['Küche', 22]])
    expect(plan.areas[0]!.tasks[0]).toMatchObject({ text: 'Lichtschalter und Klingeln desinfizieren', frequency: 'daily' })
    const krippe = addFacility(db, 'Krippe')
    expect(getHygienePlan(db, krippe).areas.map(area => area.name)).toEqual(['Gruppe', 'Küche'])
    expect(seedHygienePlan(db, 1)).toBe(false)
    expect(seedPendingHygienePlans(db)).toBe(0)
  })

  it('does not come back after the facility removed its Bereiche', () => {
    const db = createTestDb()
    for (const area of getHygienePlan(db, 1).areas) archiveHygieneArea(db, 1, area.id)
    expect(seedPendingHygienePlans(db)).toBe(0)
    expect(getHygienePlan(db, 1).areas).toEqual([])
  })

  it('reaches facilities that had none (the startup step after the update)', () => {
    const db = createTestDb()
    db.delete(hygieneAreas).run()
    expect(seedPendingHygienePlans(db)).toBe(1)
    expect(getHygienePlan(db, 1).areas).toHaveLength(2)
  })
})

describe('Bereiche and tasks', () => {
  let db: Db
  let krippe: number
  beforeEach(() => {
    db = createTestDb()
    krippe = addFacility(db, 'Krippe')
  })

  it('adds, renames, orders and removes Bereiche of the facility only', () => {
    const bad = createHygieneArea(db, 1, { name: '  Bad  ' })
    expect(getHygienePlan(db, 1).areas.map(area => area.name)).toEqual(['Gruppe', 'Küche', 'Bad'])
    renameHygieneArea(db, 1, bad, { name: 'Sanitär' })
    moveHygieneArea(db, 1, bad, 'up')
    expect(getHygienePlan(db, 1).areas.map(area => area.name)).toEqual(['Gruppe', 'Sanitär', 'Küche'])
    moveHygieneArea(db, 1, getHygienePlan(db, 1).areas[0]!.id, 'up')
    expect(getHygienePlan(db, 1).areas.map(area => area.name)).toEqual(['Gruppe', 'Sanitär', 'Küche'])
    expect(errorCode(() => renameHygieneArea(db, krippe, bad, { name: 'X' }))).toBe('hygiene_area_not_found')
    expect(errorCode(() => archiveHygieneArea(db, krippe, bad))).toBe('hygiene_area_not_found')
    expect(errorCode(() => createHygieneArea(db, 1, { name: '   ' }))).toBe('hygiene_name_required')
    expect(errorCode(() => createHygieneArea(db, 1, { name: 'x'.repeat(61) }))).toBe('hygiene_name_too_long')
    archiveHygieneArea(db, 1, bad)
    expect(getHygienePlan(db, 1).areas.map(area => area.name)).toEqual(['Gruppe', 'Küche'])
    expect(errorCode(() => renameHygieneArea(db, 1, bad, { name: 'Bad' }))).toBe('hygiene_area_not_found')
  })

  it('adds, changes, moves between Bereiche, orders and removes tasks', () => {
    const [gruppe, kueche] = getHygienePlan(db, 1).areas
    const id = createHygieneTask(db, 1, { areaId: gruppe!.id, text: 'Matten  waschen', frequency: 'monthly' })
    expect(getHygienePlan(db, 1).areas[0]!.tasks.at(-1)).toEqual({ id, areaId: gruppe!.id, text: 'Matten waschen', frequency: 'monthly' })
    moveHygieneTask(db, 1, id, 'up')
    expect(getHygienePlan(db, 1).areas[0]!.tasks.at(-2)!.id).toBe(id)
    updateHygieneTask(db, 1, id, { areaId: kueche!.id, text: 'Matten waschen', frequency: 'weekly' })
    const plan = getHygienePlan(db, 1)
    expect(plan.areas[0]!.tasks.some(task => task.id === id)).toBe(false)
    expect(plan.areas[1]!.tasks.at(-1)).toMatchObject({ id, frequency: 'weekly' })
    expect(errorCode(() => createHygieneTask(db, 1, { areaId: gruppe!.id, text: '', frequency: 'daily' }))).toBe('hygiene_text_required')
    expect(errorCode(() => createHygieneTask(db, 1, { areaId: gruppe!.id, text: 'x'.repeat(301), frequency: 'daily' }))).toBe('hygiene_text_too_long')
    expect(errorCode(() => createHygieneTask(db, 1, { areaId: gruppe!.id, text: 'x', frequency: 'yearly' }))).toBe('hygiene_frequency_invalid')
    const krippeArea = getHygienePlan(db, krippe).areas[0]!.id
    expect(errorCode(() => createHygieneTask(db, 1, { areaId: krippeArea, text: 'x', frequency: 'daily' }))).toBe('hygiene_area_not_found')
    expect(errorCode(() => updateHygieneTask(db, krippe, id, { areaId: krippeArea, text: 'x', frequency: 'daily' }))).toBe('hygiene_task_not_found')
    archiveHygieneTask(db, 1, id)
    expect(getHygienePlan(db, 1).areas[1]!.tasks.some(task => task.id === id)).toBe(false)
    expect(errorCode(() => archiveHygieneTask(db, 1, id))).toBe('hygiene_task_not_found')
  })
})

describe('the Hygieneplan at the tablet', () => {
  let db: Db
  let anna: number
  let ben: number
  let lea: number
  let leaAccount: { id: number; username: string; employeeId: number | null }
  let tablet: { id: number; facilityId: number }
  beforeEach(() => {
    db = createTestDb()
    // The plan exists since January (the tests below set the day a task was made where it matters).
    db.update(hygieneTasks).set({ createdAt: '2026-01-05T08:00:00.000Z' }).run()
    anna = addEmployee(db, 'Anna Probe')
    ben = addEmployee(db, 'Ben Beispiel')
    lea = addEmployee(db, 'Lea Leitung')
    db.update(employees).set({ shortName: '' }).where(eq(employees.id, ben)).run()
    setPin(db, 1, anna, '123456')
    setPin(db, 1, ben, '654321')
    setPin(db, 1, lea, '111111')
    addUser(db, 'ben', 'observer', ben)
    leaAccount = addUser(db, 'lea', 'admin', lea)
    const account = addUser(db, 'tablet', 'terminal')
    tablet = { id: account.id, facilityId: account.facilityId! }
  })

  const tick = (employeeId: number, text: string, time: string | null = null, now = NOW) =>
    tickHygieneTask(db, tablet, employeeId, { taskId: taskId(db, text), time }, now)

  it('opens with name and PIN for a person on the tablet\'s list', () => {
    expect(errorCode(() => openTabletHygiene(db, tablet, anna, '000000', NOW))).toBe('pin_invalid')
    const stranger = addEmployee(db, 'Cora Krippe', { facilityId: addFacility(db, 'Krippe') })
    expect(errorCode(() => openTabletHygiene(db, tablet, stranger, '123456', NOW))).toBe('employee_not_found')
    const view = openTabletHygiene(db, tablet, anna, '123456', NOW).plan
    expect(view).toMatchObject({ name: 'Anna Probe', today: '2026-12-17' })
    expect(view.areas.map(area => area.name)).toEqual(['Gruppe', 'Küche'])
    expect(taskOf(view, 'Türgriffe desinfizieren')).toMatchObject({ frequency: 'daily', open: true, ticks: [] })
    expect(taskOf(view, 'Herd', 'Küche')).toMatchObject({ frequency: 'asNeeded', open: false })
  })

  it('wants the PIN again without a session, after closing, after 15 minutes and once the person left the list', () => {
    expect(errorCode(() => tabletHygienePerson(db, tablet, undefined, NOW))).toBe('hygiene_locked')
    expect(errorCode(() => tabletHygienePerson(db, tablet, false, NOW))).toBe('hygiene_locked')
    expect(errorCode(() => tabletHygienePerson(db, tablet, 'made-up', NOW))).toBe('hygiene_locked')
    const { token } = openTabletHygiene(db, tablet, anna, '123456', NOW)
    expect(tabletHygienePerson(db, tablet, token, later(14))).toBe(anna)
    expect(errorCode(() => tabletHygienePerson(db, { id: tablet.id, facilityId: addFacility(db, 'Hort') }, token, NOW))).toBe('hygiene_locked')
    const otherTablet = addUser(db, 'tablet-2', 'terminal')
    expect(errorCode(() => tabletHygienePerson(db, { id: otherTablet.id, facilityId: 1 }, token, NOW))).toBe('hygiene_locked')
    expect(errorCode(() => tabletHygienePerson(db, tablet, token, later(16)))).toBe('hygiene_locked')
    expect(db.select().from(hygieneSessions).all()).toEqual([])

    // Closing deletes the row: a copy of the session's token does not reopen it.
    const closed = openTabletHygiene(db, tablet, anna, '123456', NOW).token
    lockTabletHygiene(db, tablet, closed)
    expect(errorCode(() => tabletHygienePerson(db, tablet, closed, later(1)))).toBe('hygiene_locked')
    // A new PIN at the tablet replaces its open plan.
    const first = openTabletHygiene(db, tablet, anna, '123456', NOW).token
    const next = openTabletHygiene(db, tablet, ben, '654321', later(1)).token
    expect(errorCode(() => tabletHygienePerson(db, tablet, first, later(2)))).toBe('hygiene_locked')
    expect(tabletHygienePerson(db, tablet, next, later(2))).toBe(ben)
    // A new PIN of the person ends it, as it ends their unlocks.
    setPin(db, 1, ben, '222222')
    expect(errorCode(() => tabletHygienePerson(db, tablet, next, later(3)))).toBe('hygiene_locked')

    const leaving = openTabletHygiene(db, tablet, anna, '123456', NOW).token
    db.update(employees).set({ leftOn: '2026-12-01' }).where(eq(employees.id, anna)).run()
    expect(errorCode(() => tabletHygienePerson(db, tablet, leaving, later(1)))).toBe('hygiene_locked')
  })

  it('ticks a task once per period, now or at the time typed, keeping text and Kürzel as they were', () => {
    const view = tick(anna, 'Türgriffe desinfizieren')
    expect(taskOf(view, 'Türgriffe desinfizieren')).toMatchObject({
      open: false, ticks: [{ doneOn: '2026-12-17', doneAt: 9 * 60 + 40, name: 'Anna Probe', short: 'An', canUndo: true }],
    })
    expect(errorCode(() => tick(ben, 'Türgriffe desinfizieren'))).toBe('hygiene_already_done')
    // The weekly task done on Monday is done for the week; the time typed counts.
    expect(taskOf(tick(ben, 'Staub wischen', '7:15'), 'Staub wischen').ticks).toMatchObject([{ doneAt: 7 * 60 + 15, short: 'B.B.' }])
    expect(errorCode(() => tick(anna, 'Staub wischen'))).toBe('hygiene_already_done')
    expect(errorCode(() => tick(anna, 'Heizkörper', '10:00'))).toBe('hygiene_time_future')
    expect(errorCode(() => tick(anna, 'Heizkörper', 'neun'))).toBe('hygiene_time_invalid')
    // „Nach Bedarf“ any number of times, never open.
    tick(anna, 'Herd')
    const herd = taskOf(tick(ben, 'Herd'), 'Herd', 'Küche')
    expect(herd.open).toBe(false)
    expect(herd.ticks).toHaveLength(2)
    // The next day the daily task is open again.
    expect(taskOf(tabletHygieneView(db, tablet, anna, NEXT_DAY), 'Türgriffe desinfizieren')).toMatchObject({ open: true, ticks: [] })
    // A later change of the text leaves the tick's text as it was.
    const id = taskId(db, 'Heizkörper')
    tick(anna, 'Heizkörper')
    updateHygieneTask(db, 1, id, { areaId: getHygienePlan(db, 1).areas[0]!.id, text: 'Heizkörper abwischen', frequency: 'monthly' })
    expect(db.select({ text: hygieneTicks.taskText }).from(hygieneTicks).where(eq(hygieneTicks.taskId, id)).get()).toEqual({ text: 'Heizkörper' })
  })

  it('refuses another facility\'s task and a removed one', () => {
    const krippe = addFacility(db, 'Krippe')
    const foreign = taskId(db, 'Türgriffe desinfizieren', krippe)
    expect(errorCode(() => tickHygieneTask(db, tablet, anna, { taskId: foreign }, NOW))).toBe('hygiene_task_not_found')
    const removed = taskId(db, 'Heizkörper')
    archiveHygieneTask(db, 1, removed)
    expect(errorCode(() => tickHygieneTask(db, tablet, anna, { taskId: removed }, NOW))).toBe('hygiene_task_not_found')
    expect(taskOf(tabletHygieneView(db, tablet, anna, NOW), 'Heizkörper')).toBeUndefined()
  })

  it('lets the same person take a tick back on the same day, anyone with „Hygieneplan bearbeiten“ always', () => {
    const tickId = taskOf(tick(anna, 'Türgriffe desinfizieren'), 'Türgriffe desinfizieren').ticks[0]!.id
    expect(taskOf(tabletHygieneView(db, tablet, ben, NOW), 'Türgriffe desinfizieren').ticks[0]!.canUndo).toBe(false)
    expect(errorCode(() => undoTabletHygieneTick(db, tablet, ben, tickId, NOW))).toBe('hygiene_undo_forbidden')
    expect(taskOf(tabletHygieneView(db, tablet, lea, NOW), 'Türgriffe desinfizieren').ticks[0]!.canUndo).toBe(true)
    // As for editing the plan at the tablet: not while the account must set a new password first.
    db.update(users).set({ mustChangePassword: true }).where(eq(users.id, leaAccount.id)).run()
    expect(taskOf(tabletHygieneView(db, tablet, lea, NOW), 'Türgriffe desinfizieren').ticks[0]!.canUndo).toBe(false)
    db.update(users).set({ mustChangePassword: false }).where(eq(users.id, leaAccount.id)).run()
    expect(taskOf(undoTabletHygieneTick(db, tablet, anna, tickId, later(5)), 'Türgriffe desinfizieren')).toMatchObject({ open: true, ticks: [] })
    expect(errorCode(() => undoTabletHygieneTick(db, tablet, anna, tickId, later(6)))).toBe('hygiene_tick_not_found')
    // Taken back, the task can be ticked again.
    expect(taskOf(tick(ben, 'Türgriffe desinfizieren', null, later(7)), 'Türgriffe desinfizieren').ticks).toMatchObject([{ name: 'Ben Beispiel' }])

    const weekly = taskOf(tick(anna, 'Staub wischen'), 'Staub wischen').ticks[0]!.id
    expect(errorCode(() => undoTabletHygieneTick(db, tablet, anna, weekly, NEXT_DAY))).toBe('hygiene_undo_forbidden')
    undoTabletHygieneTick(db, tablet, lea, weekly, NEXT_DAY)
    // The rows stay as a trace: who took them back and when.
    const removed = db.select().from(hygieneTicks).all().filter(row => row.removedAt !== null)
    expect(removed.map(row => [row.employeeName, row.removedAt, row.removedByEmployeeId, row.removedByUserId, row.removedByName])).toEqual([
      ['Anna Probe', later(5).toISOString(), anna, null, 'Anna Probe'],
      ['Anna Probe', NEXT_DAY.toISOString(), lea, null, 'Lea Leitung'],
    ])
    // … and count nowhere: neither in the month nor in its legend.
    const december = hygieneMonth(db, 1, 2026, 12, NEXT_DAY)
    expect(december.legend).toEqual([{ short: 'B.B.', name: 'Ben Beispiel' }])
    const row = (text: string) => december.areas[0]!.rows.find(entry => entry.text === text)!
    expect(row('Staub wischen').cells).toEqual({})
    expect(row('Türgriffe desinfizieren').cells['2026-12-17']).toMatchObject([{ name: 'Ben Beispiel' }])
    // The page's cell details still name them, with who took them back and when.
    expect(row('Staub wischen').removed).toEqual({
      '2026-12-17': [{
        id: weekly, short: 'An', name: 'Anna Probe', doneAt: 580, taskText: 'Staub wischen', entered: null,
        removed: { by: 'Lea Leitung', on: '2026-12-18' },
      }],
    })
    expect(row('Türgriffe desinfizieren').removed['2026-12-17']).toMatchObject([{ id: tickId, removed: { by: 'Anna Probe', on: '2026-12-17' } }])
    expect(row('Staub wischen').done).toEqual([])
  })

  it('lets the office take back ticks of its own facility only, naming the account', () => {
    const tickId = taskOf(tick(anna, 'Türgriffe desinfizieren'), 'Türgriffe desinfizieren').ticks[0]!.id
    const krippe = addFacility(db, 'Krippe')
    expect(errorCode(() => undoHygieneTick(db, leaAccount, krippe, tickId, NOW))).toBe('hygiene_tick_not_found')
    undoHygieneTick(db, leaAccount, 1, tickId, later(1))
    expect(errorCode(() => undoHygieneTick(db, leaAccount, 1, tickId, later(2)))).toBe('hygiene_tick_not_found')
    expect(db.select().from(hygieneTicks).get()).toMatchObject({
      removedAt: later(1).toISOString(), removedByUserId: leaAccount.id, removedByEmployeeId: lea, removedByName: 'Lea Leitung',
    })
    // An account without an employee is named by its user name.
    const provider = addUser(db, 'traeger', 'provider')
    const again = taskOf(tick(anna, 'Türgriffe desinfizieren', null, later(3)), 'Türgriffe desinfizieren').ticks[0]!.id
    undoHygieneTick(db, provider, 1, again, later(4))
    expect(db.select().from(hygieneTicks).where(eq(hygieneTicks.id, again)).get()).toMatchObject({
      removedByUserId: provider.id, removedByEmployeeId: null, removedByName: 'traeger',
    })
    expect(taskOf(tabletHygieneView(db, tablet, anna, later(5)), 'Türgriffe desinfizieren')).toMatchObject({ open: true, ticks: [] })
  })

  it('shows the month like the paper form, with closed days grey and periods without a tick open', () => {
    tick(anna, 'Türgriffe desinfizieren')
    tick(ben, 'Staub wischen', '7:15')
    tick(anna, 'Fenster putzen')
    const removed = taskId(db, 'Heizkörper')
    tick(ben, 'Heizkörper')
    archiveHygieneTask(db, 1, removed)
    archiveHygieneTask(db, 1, taskId(db, 'Spielzeug und Schubladen reinigen'))
    const month = hygieneMonth(db, 1, 2026, 12, NOW)
    expect(month).toMatchObject({ year: 2026, month: 12, facilityName: expect.any(String) })
    expect(month.days).toHaveLength(31)
    const grey = month.days.filter(day => day.grey).map(day => Number(day.date.slice(8)))
    // Weekends, and the Christmas holidays.
    expect(grey).toEqual(expect.arrayContaining([5, 6, 12, 13, 19, 20, 25, 26, 27]))
    expect(grey).not.toContain(17)
    const gruppe = month.areas.find(area => area.name === 'Gruppe')!
    // Grouped by Häufigkeit: daily, weekly, monthly, quarterly.
    expect([...new Set(gruppe.rows.map(row => row.frequency))]).toEqual(['daily', 'weekly', 'monthly', 'quarterly'])
    const row = (text: string) => gruppe.rows.find(entry => entry.text === text)!
    expect(row('Türgriffe desinfizieren').cells['2026-12-17']).toEqual([
      { id: expect.any(Number), short: 'An', name: 'Anna Probe', doneAt: 580, taskText: 'Türgriffe desinfizieren', entered: null },
    ])
    // A daily task is never marked open; „Staub wischen“ is done in this week, open in the weeks before.
    expect(row('Türgriffe desinfizieren').open).toEqual([])
    expect(row('Staub wischen').open.map(period => period.label)).toEqual(['KW 49', 'KW 50'])
    expect(row('Decken beziehen').open.map(period => period.label)).toEqual(['KW 49', 'KW 50', 'KW 51'])
    expect(row('Turnmobiliar abwischen').open).toMatchObject([{ from: '2026-10-01', to: '2026-12-31', label: '4. Quartal' }])
    expect(row('Fenster putzen').open).toEqual([])
    // A removed task stays in the months it was ticked in, a removed one without ticks does not.
    expect(row('Heizkörper')).toMatchObject({ archived: true, open: [] })
    expect(gruppe.rows.some(entry => entry.text === 'Spielzeug und Schubladen reinigen')).toBe(false)
    expect(month.legend).toEqual([{ short: 'An', name: 'Anna Probe' }, { short: 'B.B.', name: 'Ben Beispiel' }])
    // Another month: nothing ticked, the periods of the future are not open.
    const january = hygieneMonth(db, 1, 2027, 1, NOW)
    expect(january.legend).toEqual([])
    expect(january.areas[0]!.rows.every(entry => entry.open.length === 0)).toBe(true)
  })

  it('lets the office tick after the fact: who did it, who entered it, on a day up to today, once per period', () => {
    const backfill = (input: { text: string; date: string; employeeId: number; time?: string | null }, now = NOW) =>
      backfillHygieneTick(db, leaAccount, 1, { taskId: taskId(db, input.text), date: input.date, employeeId: input.employeeId, time: input.time }, now)
    backfill({ text: 'Staub wischen', date: '2026-12-08', employeeId: anna })
    backfill({ text: 'Türgriffe desinfizieren', date: '2026-12-17', employeeId: anna, time: '8:00' })
    expect(errorCode(() => backfill({ text: 'Decken beziehen', date: '2026-12-17', employeeId: anna, time: '10:00' }))).toBe('hygiene_time_future')
    // An earlier day: any time of it.
    backfill({ text: 'Decken beziehen', date: '2026-12-16', employeeId: ben, time: '17:00' })
    expect(errorCode(() => backfill({ text: 'Staub wischen', date: '2026-12-09', employeeId: ben }))).toBe('hygiene_already_done')
    archiveHygieneTask(db, 1, taskId(db, 'Heizkörper'))
    expect(errorCode(() => backfill({ text: 'Heizkörper', date: '2026-12-16', employeeId: ben }))).toBe('hygiene_task_not_found')
    expect(errorCode(() => backfill({ text: 'Schuhschrank', date: '2026-12-18', employeeId: ben }))).toBe('hygiene_date_future')
    // Not older than the Löschfrist keeps (2 years after the month: from 1 December 2024).
    expect(errorCode(() => backfill({ text: 'Schuhschrank', date: '2024-11-30', employeeId: ben }))).toBe('hygiene_date_too_old')
    db.update(employees).set({ leftOn: '2026-12-10' }).where(eq(employees.id, ben)).run()
    expect(errorCode(() => backfill({ text: 'Schuhschrank', date: '2026-12-11', employeeId: ben }))).toBe('employee_not_employed')
    // The month shows them like ticks from the tablet, with who entered them; the week is done.
    const december = hygieneMonth(db, 1, 2026, 12, NOW)
    const row = (text: string) => december.areas[0]!.rows.find(entry => entry.text === text)!
    expect(row('Staub wischen').cells['2026-12-08']).toEqual([{
      id: expect.any(Number), short: 'An', name: 'Anna Probe', doneAt: null, taskText: 'Staub wischen', entered: { by: 'Lea Leitung', on: '2026-12-17' },
    }])
    expect(row('Staub wischen').open.map(period => period.label)).toEqual(['KW 49', 'KW 51'])
    // Where a tick is still possible: the days the Löschfrist keeps up to today, not in a week that is done.
    expect(december.backfill).toEqual({ from: '2024-12-01', to: '2026-12-17' })
    expect(row('Staub wischen').done).toEqual([{ from: '2026-12-07', to: '2026-12-13' }])
    expect(row('Decken beziehen').done).toEqual([{ from: '2026-12-14', to: '2026-12-20' }])
    expect(row('Türgriffe desinfizieren').done).toEqual([])
    expect(row('Decken beziehen').cells['2026-12-16']).toMatchObject([{ short: 'B.B.', doneAt: 17 * 60 }])
    // Ben left on 10 December: still employed in the month, still to be named for the days before.
    expect(december.staff.map(person => person.name)).toEqual(['Anna Probe', 'Ben Beispiel', 'Lea Leitung'])
    expect(hygieneMonth(db, 1, 2027, 1, NOW).staff.map(person => person.name)).toEqual(['Anna Probe', 'Lea Leitung'])
    // At the tablet the week is done; a tick entered in the office is not the person's own to take back.
    const view = tabletHygieneView(db, tablet, anna, NOW)
    expect(taskOf(view, 'Türgriffe desinfizieren')).toMatchObject({ open: false, ticks: [{ doneAt: 480, canUndo: false }] })
  })

  it('marks no period „offen“ before the task existed or older than the Löschfrist keeps', () => {
    // The plan arrives with the update on Thursday of KW 51: the weeks before are not „offen“, the running one is.
    db.update(hygieneTasks).set({ createdAt: '2026-12-17T07:00:00.000Z' }).run()
    const december = hygieneMonth(db, 1, 2026, 12, NOW).areas[0]!
    const row = (text: string) => december.rows.find(entry => entry.text === text)!
    expect(row('Staub wischen').open.map(period => period.label)).toEqual(['KW 51'])
    expect(row('Turnmobiliar abwischen').open.map(period => period.label)).toEqual(['4. Quartal'])
    // November: only the quarter and the half-year, which run on.
    expect(new Set(hygieneMonth(db, 1, 2026, 11, NOW).areas.flatMap(area => area.rows).flatMap(entry => entry.open.map(period => period.label))))
      .toEqual(new Set(['4. Quartal', '2. Halbjahr']))
    // A task added on Wednesday of KW 50 (the Berlin day: 0:30 on 9 December is still 8 December in UTC).
    db.update(hygieneTasks).set({ createdAt: '2026-12-08T23:30:00.000Z' }).where(eq(hygieneTasks.id, taskId(db, 'Staub wischen'))).run()
    expect(hygieneMonth(db, 1, 2026, 12, NOW).areas[0]!.rows.find(entry => entry.text === 'Staub wischen')!.open.map(period => period.label))
      .toEqual(['KW 50', 'KW 51'])
    // The Löschfrist (2 years after the month) deleted the ticks up to November 2024: no period begun before is „offen“
    // (not the week from 25 November 2024 either); December 2024's weeks still are.
    db.update(hygieneTasks).set({ createdAt: '2020-01-06T08:00:00.000Z' }).run()
    expect(hygieneMonth(db, 1, 2024, 11, NOW).areas.flatMap(area => area.rows).every(entry => entry.open.length === 0)).toBe(true)
    expect(hygieneMonth(db, 1, 2024, 12, NOW).areas[0]!.rows.find(entry => entry.text === 'Staub wischen')!.open.length).toBeGreaterThan(0)
  })

  it('marks no period „offen“ in which the facility was closed on every day', () => {
    db.insert(closures).values({ facilityId: 1, startDate: '2026-12-21', endDate: '2027-01-06', label: 'Weihnachten', mode: 'vacation' }).run()
    const now = at('2027-01-08')
    const weekly = (year: number, month: number) => hygieneMonth(db, 1, year, month, now).areas[0]!.rows
      .find(entry => entry.text === 'Staub wischen')!.open.map(period => period.label)
    // KW 52 and KW 53 closed throughout; KW 1 open from Thursday 7 January.
    expect(weekly(2026, 12)).toEqual(['KW 49', 'KW 50', 'KW 51'])
    expect(weekly(2027, 1)).toEqual(['KW 1'])
    const january = hygieneMonth(db, 1, 2027, 1, now).areas[0]!.rows
    expect(january.find(entry => entry.text === 'Turnmobiliar abwischen')!.open.map(period => period.label)).toEqual(['1. Quartal'])
  })

  it('counts the ticks of a week reaching into the previous half-year or year', () => {
    // Monday 28 June 2027 ticked; on Thursday 1 July (a new half-year) the week is done at the tablet.
    tick(anna, 'Staub wischen', null, at('2027-06-28'))
    expect(taskOf(tabletHygieneView(db, tablet, anna, at('2027-07-01')), 'Staub wischen')).toMatchObject({ open: false, ticks: [{ doneOn: '2027-06-28' }] })
    // A week ticked on Thursday 1 July is done in June's overview too.
    tick(ben, 'Decken beziehen', null, at('2027-07-01'))
    const june = hygieneMonth(db, 1, 2027, 6, at('2027-07-02')).areas[0]!.rows
    expect(june.find(entry => entry.text === 'Decken beziehen')!.open.map(period => period.label)).toEqual(['KW 22', 'KW 23', 'KW 24', 'KW 25'])
    // KW 53 of 2026, ticked on Tuesday 29 December, is done in January's overview.
    tick(anna, 'Schuhschrank', null, at('2026-12-29'))
    const january = hygieneMonth(db, 1, 2027, 1, at('2027-01-08')).areas[0]!.rows
    const labels = (text: string) => january.find(entry => entry.text === text)!.open.map(period => period.label)
    expect(labels('Schuhschrank')).toEqual(['KW 1'])
    expect(labels('Staub wischen')).toEqual(['KW 53', 'KW 1'])
  })

  it('keeps a removed Bereich in the months it has ticks in', () => {
    tick(anna, 'Spülbecken reinigen')
    const kueche = getHygienePlan(db, 1).areas[1]!.id
    archiveHygieneArea(db, 1, kueche)
    expect(hygieneMonth(db, 1, 2026, 12, NOW).areas.map(area => [area.name, area.archived, area.rows.length])).toEqual([
      ['Gruppe', false, 24], ['Küche', true, 1],
    ])
    expect(hygieneMonth(db, 1, 2026, 11, NOW).areas.map(area => area.name)).toEqual(['Gruppe'])
  })

  it('deletes old months after the retention period (Hygieneplan, 2 years by default)', () => {
    tick(anna, 'Türgriffe desinfizieren')
    tick(ben, 'Herd')
    expect(oldRowsOf(db, 'hygiene', 1, '2027-01-01', '2029-01-01')).toEqual({ count: 2, months: ['2026-12'] })
    expect(oldRowsOf(db, 'hygiene', 2, '2027-01-01', '2029-01-01').count).toBe(0)
    expect(deleteOldMonth(db, 'hygiene', 1, '2026-12', '2029-01-01')).toBe(2)
    expect(db.select().from(hygieneTicks).all()).toEqual([])
  })
})
