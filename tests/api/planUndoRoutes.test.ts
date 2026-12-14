import type { H3Event } from 'h3'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../../server/db/client'
import { dayNotes, entries, helpOuts, planUndoSteps } from '../../server/db/schema'
import { setTimeTrackingFrom } from '../../server/services/appSettings'
import { applyToCells } from '../../server/services/entries'
import { unlockChildren } from '../../server/services/tabletUnlock'
import { setPin } from '../../server/services/terminal'
import { saveWeekTemplate } from '../../server/services/weekTemplates'
import { PLAN_UNDO_HEADER } from '../../shared/domain/planUndo'
import type { SessionUser } from '../../shared/types/api'
import { addEmployee, addFacility, addHelpoutPair, addUser, createTestDb, templateId } from '../helpers/fixtures'

/**
 * „Rückgängig“ / „Wiederholen“ called as Nitro would (the pattern of tabletPlanEdit.test.ts): a plan edit is remembered
 * only when the plan page sends PLAN_UNDO_HEADER, and only its maker undoes it – at the tablet only in the same
 * editing unlock.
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
  vi.stubGlobal('childUnlockToken', auth.childUnlockToken)
  routes['terminal/plan-edit'] = (await import('../../server/api/terminal/plan-edit.post')).default as Handler
  vi.stubGlobal('requireTerminal', auth.requireTerminal)
  routes.entries = (await import('../../server/api/entries/index.post')).default as Handler
  routes.times = (await import('../../server/api/entries/[id].put')).default as Handler
  routes.remove = (await import('../../server/api/entries/[id].delete')).default as Handler
  routes.note = (await import('../../server/api/day-notes/[date].put')).default as Handler
  routes.helper = (await import('../../server/api/help-outs/index.post')).default as Handler
  routes.week = (await import('../../server/api/week-templates/[id]/apply.post')).default as Handler
  routes.undo = (await import('../../server/api/plan/undo.post')).default as Handler
  routes.redo = (await import('../../server/api/plan/redo.post')).default as Handler
}, 60_000)

function call(
  name: string, user: SessionUser,
  request: { undo?: boolean; token?: string; params?: Record<string, string | number>; body?: unknown } = {},
) {
  const event: FakeEvent = {
    headers: request.undo ? { [PLAN_UNDO_HEADER]: '1' } : {}, context: {},
    session: { user: { id: user.id }, loggedInAt: new Date().toISOString(), secure: request.token ? { childUnlock: request.token } : undefined },
    params: Object.fromEntries(Object.entries(request.params ?? {}).map(([key, value]) => [key, String(value)])),
    query: {}, body: request.body,
  }
  return routes[name]!(event as unknown as H3Event)
}

async function refusal(run: () => Promise<unknown>): Promise<string | null> {
  try {
    await run()
    return null
  }
  catch (error) {
    const failed = error as { code?: string; data?: { code?: string } }
    return failed.data?.code ?? failed.code ?? 'unknown'
  }
}

describe('the plan routes and „Rückgängig“', () => {
  let lena: number
  let mia: number
  let leitung: SessionUser
  let zweite: SessionUser
  let tablet: SessionUser
  const cell = () => ({ employeeId: mia, date: '2027-01-18' })
  const writeBody = (short = 'F1') => ({ cells: [cell()], mode: 'replace', entry: { kind: 'shift', templateId: templateId(db, short) } })
  const miaRows = () => db.select().from(entries).all().filter(row => row.employeeId === mia)

  beforeEach(() => {
    db = createTestDb()
    lena = addEmployee(db, 'Lena')
    mia = addEmployee(db, 'Mia')
    setTimeTrackingFrom(db, 1, '2026-01-01')
    setPin(db, 1, lena, '111111')
    leitung = addUser(db, 'lena', 'admin', lena)
    zweite = addUser(db, 'zweite', 'admin')
    tablet = addUser(db, 'tablet', 'terminal')
  })

  it('remembers an edit only when the plan page asks for it, and answers the step', async () => {
    expect(await call('entries', leitung, { body: writeBody() })).toEqual({ ok: true, skippedAbsent: false })
    expect(db.select().from(planUndoSteps).all()).toEqual([])
    const answer = await call('entries', leitung, { undo: true, body: writeBody('S') }) as { undoStep: { id: number; label: unknown } }
    expect(answer.undoStep.label).toEqual({ kind: 'cells', count: 1, name: 'Mia', date: '2027-01-18' })
    expect(await call('undo', leitung, { body: { ids: [answer.undoStep.id] } })).toMatchObject({ ok: true, steps: [{ id: answer.undoStep.id }] })
    expect(miaRows().map(row => row.shiftTemplateId)).toEqual([templateId(db, 'F1')])
    expect(await call('redo', leitung, { body: { ids: [answer.undoStep.id] } })).toMatchObject({ ok: true })
    expect(miaRows().map(row => row.shiftTemplateId)).toEqual([templateId(db, 'S')])
  })

  it('covers the chip routes, the Info fields, help-outs and „Vorlage einsetzen“', async () => {
    type Answer = { undoStep: { id: number; label: Record<string, unknown> } }
    const steps: number[] = []
    const remembered = async (name: string, request: Parameters<typeof call>[2]) => {
      const answer = await call(name, leitung, { ...request, undo: true }) as Answer
      steps.push(answer.undoStep.id)
      return answer.undoStep.label
    }
    await remembered('entries', { body: writeBody() })
    const id = miaRows()[0]!.id
    expect(await remembered('times', { params: { id }, body: { start: 420, end: 900, breakStart: null, breakEnd: null } }))
      .toMatchObject({ kind: 'cells', name: 'Mia' })
    expect(await remembered('remove', { params: { id } })).toMatchObject({ kind: 'cells', count: 1 })
    expect(await remembered('note', { params: { date: '2027-01-19' }, body: { field: 'info2', value: 'Ausflug' } }))
      .toEqual({ kind: 'note', field: 'info2', date: '2027-01-19' })
    const hort = addFacility(db, 'Hort')
    const hanna = addEmployee(db, 'Hanna', { facilityId: hort })
    addHelpoutPair(db, 1, hort)
    expect(await remembered('helper', { body: { employeeId: hanna, year: 2027, month: 1 } }))
      .toEqual({ kind: 'helper_add', name: 'Hanna', year: 2027, month: 1 })
    applyToCells(db, leitung, 1, [{ employeeId: lena, date: '2027-01-11' }], 'replace', { kind: 'shift', templateId: templateId(db, 'F1') })
    const template = saveWeekTemplate(db, 1, { name: 'A-Woche', weekStart: '2027-01-11' }, new Date())
    expect(await remembered('week', { params: { id: template.id }, body: { weekStart: '2027-01-25', mode: 'replace' } }))
      .toEqual({ kind: 'week_template', name: 'A-Woche', weekStart: '2027-01-25' })
    // Everything undone, newest first: the plan is as before the first edit.
    for (const step of steps.toReversed()) await call('undo', leitung, { body: { ids: [step] } })
    expect(miaRows()).toEqual([])
    expect(db.select().from(entries).all().map(row => row.date)).toEqual(['2027-01-11'])
    expect(db.select().from(dayNotes).all()).toEqual([])
    expect(db.select().from(helpOuts).all()).toEqual([])
  })

  it('lets only the maker undo, and at the tablet only within the same editing unlock', async () => {
    const step = (await call('entries', leitung, { undo: true, body: writeBody() }) as { undoStep: { id: number } }).undoStep.id
    expect(await refusal(() => call('undo', zweite, { body: { ids: [step] } }))).toBe('undo_step_not_found')
    // At the tablet Lena edits with her account: the office's step is not the tablet's.
    const token = unlockChildren(db, { id: tablet.id, facilityId: 1 }, lena, '111111').token
    await call('terminal/plan-edit', tablet, { token })
    expect(await refusal(() => call('undo', tablet, { token, body: { ids: [step] } }))).toBe('undo_step_not_found')
    const atTablet = (await call('entries', tablet, { undo: true, token, body: writeBody('S') }) as { undoStep: { id: number } }).undoStep.id
    expect(await refusal(() => call('undo', leitung, { body: { ids: [atTablet] } }))).toBe('undo_step_not_found')
    expect(await call('undo', tablet, { token, body: { ids: [atTablet] } })).toMatchObject({ ok: true })
    expect(await call('undo', leitung, { body: { ids: [step] } })).toMatchObject({ ok: true })
    expect(miaRows()).toEqual([])
  })
})
