import type { H3Event } from 'h3'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../../server/db/client'
import { entries } from '../../server/db/schema'
import { createLongAbsence } from '../../server/services/longAbsence'
import { saveBundleOverride } from '../../server/services/permissions'
import { unlockChildren } from '../../server/services/tabletUnlock'
import { setPin } from '../../server/services/terminal'
import { PLAN_EDITOR_QUERY } from '../../shared/domain/tablet'
import type { MonthPlanDto, SessionUser } from '../../shared/types/api'
import { dayOverviewPeople } from '../../app/utils/longAbsence'
import { addEmployee, addUser, codeId, createTestDb } from '../helpers/fixtures'

/**
 * The plan's hours (balances, the weeks' Soll/Ist difference, the carry-over, recorded times, „noch … fehlt“) and the line
 * „Längere Abwesenheit“: only for whoever may edit the plan – also at the tablet while a person edits it there – and in
 * the print view (also the PDF) only with „Stunden mitdrucken“ (`&hours=1`). Called as Nitro would, with the real guards.
 */
let db: Db
vi.stubGlobal('useDb', () => db)
vi.stubGlobal('defineServiceHandler', (handler: unknown) => handler)
vi.stubGlobal('requireUserSession', async (event: FakeEvent) => event.session)
vi.stubGlobal('getUserSession', async (event: FakeEvent) => event.session)
vi.stubGlobal('clearUserSession', async () => {})
vi.stubGlobal('setUserSession', async () => {})
vi.stubGlobal('getHeader', (event: FakeEvent, name: string) => event.headers[name.toLowerCase()])
vi.stubGlobal('getValidatedRouterParams', async (event: FakeEvent, parse: (value: unknown) => unknown) => parse(event.params))
vi.stubGlobal('getValidatedQuery', async (event: FakeEvent, parse: (value: unknown) => unknown) => parse(event.query))
vi.stubGlobal('getQuery', (event: FakeEvent) => event.query)
vi.stubGlobal('readValidatedBody', async (event: FakeEvent, parse: (value: unknown) => unknown) => parse(event.body))
vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string; data: { code: string } }) =>
  Object.assign(new Error(input.statusMessage), input))

interface FakeEvent {
  headers: Record<string, string>
  context: Record<string, unknown>
  session: { user: { id: number }; loggedInAt: string; secure?: { childUnlock?: string } }
  params: Record<string, string>
  query: Record<string, string>
  body: unknown
}
type Handler = (event: H3Event) => Promise<unknown>

const routes: Record<string, Handler> = {}
beforeAll(async () => {
  const auth = await import('../../server/utils/auth')
  vi.stubGlobal('requirePermission', auth.requirePermission)
  vi.stubGlobal('requireTerminal', auth.requireTerminal)
  vi.stubGlobal('childUnlockToken', auth.childUnlockToken)
  vi.stubGlobal('planReader', auth.planReader)
  routes['terminal/plan-edit.post'] = (await import('../../server/api/terminal/plan-edit.post')).default as Handler
  routes['plan/[year]/[month].get'] = (await import('../../server/api/plan/[year]/[month].get')).default as Handler
  routes['release.post'] = (await import('../../server/api/plan/[year]/[month]/release.post')).default as Handler
})

function call(name: string, user: SessionUser, request: { token?: string; params?: Record<string, number>; query?: Record<string, string> } = {}) {
  const event: FakeEvent = {
    headers: {}, context: {},
    session: { user: { id: user.id }, loggedInAt: new Date().toISOString(), secure: request.token ? { childUnlock: request.token } : undefined },
    params: Object.fromEntries(Object.entries(request.params ?? {}).map(([key, value]) => [key, String(value)])),
    query: request.query ?? {}, body: undefined,
  }
  return routes[name]!(event as unknown as H3Event)
}

describe('the plan\'s hours and the line „Längere Abwesenheit“', () => {
  const month = { year: 2026, month: 12 }
  const editorQuery = { [PLAN_EDITOR_QUERY]: '1' }
  const PRINT = { print: '1' }
  const PRINT_HOURS = { print: '1', hours: '1' }
  const NONE = { balances: 0, weeks: 0, weekTotals: 0, gaps: 0, line: 0 }
  let lena: number
  let mia: number
  let anna: number
  let leitung: SessionUser
  let mitarbeiterin: SessionUser
  let tablet: SessionUser
  const plan = async (user: SessionUser, query: Record<string, string> = {}, token?: string) =>
    await call('plan/[year]/[month].get', user, { token, params: month, query }) as MonthPlanDto

  /** Everything of the hours and the line the answer carries. */
  function hoursOf(answer: MonthPlanDto) {
    return {
      balances: answer.admin?.balances.length ?? 0,
      weeks: answer.admin?.weeks.length ?? 0,
      weekTotals: (answer.admin?.weeks ?? []).flatMap(week => week.totals).length,
      gaps: (answer.admin?.warnings ?? []).filter(warning => warning.type === 'target_gap').length,
      line: answer.longAbsence.people.length,
    }
  }
  /** What a viewer who gets no hours sees: nothing of them, nothing of the line, no ids of the persons taken out. */
  function expectNoHours(answer: MonthPlanDto) {
    expect(hoursOf(answer)).toEqual(NONE)
    expect(answer.admin?.actuals ?? {}).toEqual({})
    expect(JSON.stringify(answer)).not.toMatch(/Anna|previousMonthEnd|monthEnd/)
  }
  function expectHours(answer: MonthPlanDto) {
    const hours = hoursOf(answer)
    expect(hours.balances).toBeGreaterThan(0)
    expect(hours.weeks).toBeGreaterThan(0)
    expect(hours.weekTotals).toBeGreaterThan(0)
    expect(hours.gaps).toBeGreaterThan(0)
    expect(answer.longAbsence.people.map(item => item.name)).toEqual(['Anna'])
    expect(answer.longAbsence.hidden).toEqual([anna])
  }

  beforeEach(async () => {
    db = createTestDb()
    lena = addEmployee(db, 'Lena')
    mia = addEmployee(db, 'Mia')
    anna = addEmployee(db, 'Anna')
    setPin(db, 1, lena, '111111')
    setPin(db, 1, mia, '222222')
    leitung = addUser(db, 'lena', 'admin', lena)
    mitarbeiterin = addUser(db, 'mia', 'observer', mia)
    tablet = addUser(db, 'tablet', 'terminal')
    // Anna away the whole month (taken out of the plan, named in the line); Mia's short Büro time leaves „noch … fehlt“.
    createLongAbsence(db, leitung, { facilityId: 1, ownEmployeeId: lena }, anna, { reason: 'sick', start: '2026-11-02', end: null })
    db.insert(entries).values({
      employeeId: mia, date: '2026-12-01', kind: 'code', absenceCodeId: codeId(db, 'office'), start: 480, end: 600, updatedAt: '2026-11-01T00:00:00.000Z',
    }).run()
    await call('release.post', leitung, { params: month })
  })

  it('shows them to the plan editor on screen, and in the printout only with „Stunden mitdrucken“', async () => {
    expectHours(await plan(leitung))
    // `hours` alone (no print view) changes nothing.
    expectHours(await plan(leitung, { hours: '1' }))
    const printed = await plan(leitung, PRINT)
    // The draft stays the editor's (admin data), without the hours; the persons taken out are still left out of the grid.
    expect(printed.admin).not.toBeNull()
    expect(hoursOf(printed)).toEqual(NONE)
    expect(printed.admin!.actuals).toEqual({})
    expect(printed.longAbsence.hidden).toEqual([anna])
    expectHours(await plan(leitung, PRINT_HOURS))
    // Only `hours=1` asks for them.
    await expect(plan(leitung, { print: '1', hours: 'yes' })).rejects.toBeDefined()
  })

  it('never shows them to staff – on screen, printed, or asking for them', async () => {
    for (const query of [{}, PRINT, PRINT_HOURS, { hours: '1' }]) {
      const answer = await plan(mitarbeiterin, query)
      expect(answer.admin).toBeNull()
      expectNoHours(answer)
      expect(answer.longAbsence.hidden).toEqual([])
      // The duties stay.
      expect(answer.entries.some(entry => entry.employeeId === mia)).toBe(true)
    }
  })

  it('never shows them at the tablet\'s read-only view, also while an editing unlock holds', async () => {
    const token = unlockChildren(db, { id: tablet.id, facilityId: 1 }, lena, '111111').token
    await call('terminal/plan-edit.post', tablet, { token })
    for (const query of [{}, PRINT, PRINT_HOURS]) {
      expectNoHours(await plan(tablet, query))
      expectNoHours(await plan(tablet, query, token))
    }
  })

  it('shows them to the person editing the plan at the tablet (as that person), printed only with „Stunden mitdrucken“', async () => {
    const token = unlockChildren(db, { id: tablet.id, facilityId: 1 }, lena, '111111').token
    await call('terminal/plan-edit.post', tablet, { token })
    expectHours(await plan(tablet, editorQuery, token))
    expect(hoursOf(await plan(tablet, { ...editorQuery, ...PRINT }, token))).toEqual(NONE)
    expectHours(await plan(tablet, { ...editorQuery, ...PRINT_HOURS }, token))
  })

  it('keeps the day overview the same for staff: a person in a long absence is left out also on Urlaub, Fortbildung and Krank', async () => {
    // Cora away from 14.12. (the column stays); Urlaub, a Fortbildung and Krank inside the period, a duty before it.
    const cora = addEmployee(db, 'Cora')
    createLongAbsence(db, leitung, { facilityId: 1, ownEmployeeId: lena }, cora, { reason: 'sick', start: '2026-12-14', end: null })
    const code = (date: string, key: string) => db.insert(entries).values({
      employeeId: cora, date, kind: 'code', absenceCodeId: codeId(db, key), updatedAt: '2026-11-01T00:00:00.000Z',
    }).run()
    code('2026-12-15', 'vacation')
    code('2026-12-16', 'training')
    code('2026-12-17', 'sick')
    db.insert(entries).values({ employeeId: cora, date: '2026-12-11', kind: 'special', start: 480, end: 900, updatedAt: '2026-11-01T00:00:00.000Z' }).run()
    await call('release.post', leitung, { params: month })
    const listed = (answer: MonthPlanDto, date: string) =>
      dayOverviewPeople(answer, answer.employees.filter(employee => employee.id === cora), date).counted.length > 0
    const dates = ['2026-12-11', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17']
    const editorPlan = await plan(leitung)
    const staffPlan = await plan(mitarbeiterin)
    expect(dates.map(date => listed(editorPlan, date))).toEqual([true, false, false, false, false])
    expect(dates.map(date => listed(staffPlan, date))).toEqual([true, false, false, false, false])
    // Without a period or a reason for staff: only the days.
    expect(staffPlan.longAbsence.people).toEqual([])
    expect(staffPlan.longAbsence.away).toContain(`${cora}|2026-12-17`)
    expect(staffPlan.longAbsence.away).not.toContain(`${cora}|2026-12-11`)
    expect(JSON.stringify(staffPlan.longAbsence)).not.toMatch(/sick|rehab|other|"from"|"to"/)
  })

  it('goes with the right to edit the plan, not the role: a staff member with it sees them, at the tablet too', async () => {
    saveBundleOverride(db, mitarbeiterin.id, 'planEdit', 'grant')
    expectHours(await plan(mitarbeiterin))
    expect(hoursOf(await plan(mitarbeiterin, PRINT))).toEqual(NONE)
    const token = unlockChildren(db, { id: tablet.id, facilityId: 1 }, mia, '222222').token
    await call('terminal/plan-edit.post', tablet, { token })
    expectHours(await plan(tablet, editorQuery, token))
  })
})
