import type { H3Event } from 'h3'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../../server/db/client'
import { setTimeTrackingFrom } from '../../server/services/appSettings'
import { unlockChildren } from '../../server/services/tabletUnlock'
import { setPin } from '../../server/services/terminal'
import { accessLog, childPlannedMoves } from '../../server/db/schema'
import type { ChildMovePreviewDto, ChildMovesResponse } from '../../shared/domain/childMoves'
import { addDays, todayIso } from '../../shared/domain/dates'
import type { ChildRecordDto, OccupancyDto, SessionUser } from '../../shared/types/api'
import { addChild, addEmployee, addFacility, addGroup, addUser, createTestDb } from '../helpers/fixtures'

/**
 * „In andere Einrichtung verschieben“ through its routes, called as Nitro would (the auto-imported helpers stubbed, the
 * guards the real ones of server/utils/auth.ts): only the Träger previews and moves (a Leitung 403, the tablet never);
 * the „Verschiebe-Protokoll“ goes to whoever reads the record in the office (old record: like a child who left), never
 * to the tablet, never for a record of another facility.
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
vi.stubGlobal('readValidatedBody', async (event: FakeEvent, parse: (value: unknown) => unknown) => parse(event.body))
vi.stubGlobal('getQuery', (event: FakeEvent) => event.query)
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

let move: Handler
let preview: Handler
let moves: Handler
let plan: Handler
let planned: Handler
let unplan: Handler
let incoming: Handler
let record: Handler
let occupancy: Handler
let leave: Handler
let remove: Handler
let saveMaster: Handler
beforeAll(async () => {
  const auth = await import('../../server/utils/auth')
  for (const name of ['requireChildPermission', 'requirePermission', 'requireUser', 'childUnlockToken'] as const) vi.stubGlobal(name, auth[name])
  move = (await import('../../server/api/children/[id]/facility.put')).default as Handler
  preview = (await import('../../server/api/children/[id]/move-preview.get')).default as Handler
  moves = (await import('../../server/api/children/[id]/moves.get')).default as Handler
  plan = (await import('../../server/api/children/[id]/planned-move.put')).default as Handler
  planned = (await import('../../server/api/children/[id]/planned-move.get')).default as Handler
  unplan = (await import('../../server/api/children/[id]/planned-move.delete')).default as Handler
  incoming = (await import('../../server/api/children/incoming.get')).default as Handler
  record = (await import('../../server/api/children/[id].get')).default as Handler
  saveMaster = (await import('../../server/api/children/[id]/master.put')).default as Handler
  leave = (await import('../../server/api/children/[id]/leave.post')).default as Handler
  remove = (await import('../../server/api/children/[id].delete')).default as Handler
  occupancy = (await import('../../server/api/children/occupancy.get')).default as Handler
}, 60_000)

function eventOf(user: SessionUser, id: number, extra: { query?: Record<string, string>; body?: unknown; token?: string } = {}): H3Event {
  const event: FakeEvent = {
    headers: {}, context: {},
    session: { user: { id: user.id }, loggedInAt: new Date().toISOString(), secure: extra.token ? { childUnlock: extra.token } : undefined },
    params: { id: String(id) }, query: extra.query ?? {}, body: extra.body,
  }
  return event as unknown as H3Event
}

async function refusal(run: () => Promise<unknown>): Promise<{ status?: number; code: string } | null> {
  try {
    await run()
    return null
  }
  catch (error) {
    const refused = error as { statusCode?: number; code?: string; data?: { code?: string } }
    return { status: refused.statusCode, code: refused.code ?? refused.data?.code ?? 'unknown' }
  }
}

describe('the routes of „In andere Einrichtung verschieben“', () => {
  let traeger: SessionUser
  let leitung: SessionUser
  let tablet: SessionUser
  let krippe: number
  let childId: number

  beforeEach(() => {
    db = createTestDb()
    setTimeTrackingFrom(db, 1, '2026-01-01')
    krippe = addFacility(db, 'Krippe')
    traeger = addUser(db, 'traeger', 'provider')
    leitung = addUser(db, 'leitung', 'admin')
    tablet = addUser(db, 'tablet', 'terminal')
    childId = addChild(db, 1, { firstName: 'Mia', lastName: 'Sonne' })
  })

  it('lets the Träger preview and move with a selection; the answer names the new record', async () => {
    const shown = await preview(eventOf(traeger, childId, { query: { facilityId: String(krippe) } })) as ChildMovePreviewDto
    expect(shown).toMatchObject({ targetName: 'Krippe', documents: [], forms: [], meetings: [] })
    const answer = await move(eventOf(traeger, childId, {
      body: { facilityId: krippe, selection: { documentIds: [], formIds: [], meetingIds: [], blocks: ['health'] } },
    })) as { ok: boolean; childId: number }
    expect(answer.ok).toBe(true)
    expect(answer.childId).not.toBe(childId)
    // The protocol keeps the Träger's name; the Leitung of the old facility reads it in the archived record.
    const old = await moves(eventOf(leitung, childId)) as ChildMovesResponse
    expect(old.moves).toMatchObject([{ direction: 'out', toFacilityName: 'Krippe', movedByName: 'traeger' }])
    expect(old.viewerName).toBe('leitung')
  })

  it('refuses the Leitung and the tablet the preview and the move (403), and moves nothing then', async () => {
    const lea = addEmployee(db, 'Lea')
    addUser(db, 'lea', 'admin', lea)
    setPin(db, 1, lea, '111111')
    const token = unlockChildren(db, { id: tablet.id, facilityId: 1 }, lea, '111111').token
    const body = { facilityId: krippe }
    for (const user of [leitung, tablet]) {
      expect(await refusal(() => preview(eventOf(user, childId, { query: { facilityId: String(krippe) }, token }))), user.username).toMatchObject({ status: 403 })
      expect(await refusal(() => move(eventOf(user, childId, { body, token }))), user.username).toMatchObject({ status: 403 })
    }
    expect((await moves(eventOf(traeger, childId)) as ChildMovesResponse).moves).toEqual([])
  })

  it('never shows the protocol at the tablet, nor for a record of another facility, nor the archived one to a Gruppenleitung', async () => {
    const mice = addGroup(db, 1, 'Mäuse')
    const inGroup = addChild(db, 1, { groupId: mice })
    await move(eventOf(traeger, inGroup, { body: { facilityId: krippe } }))
    const lea = addEmployee(db, 'Lea')
    addUser(db, 'lea', 'admin', lea)
    setPin(db, 1, lea, '111111')
    const token = unlockChildren(db, { id: tablet.id, facilityId: 1 }, lea, '111111').token
    expect(await refusal(() => moves(eventOf(tablet, inGroup, { token })))).toEqual({ status: 403, code: 'forbidden' })
    const krippeLeitung = addUser(db, 'krippe-leitung', 'admin', null, krippe)
    expect(await refusal(() => moves(eventOf(krippeLeitung, inGroup)))).toEqual({ status: 404, code: 'child_not_found' })
    const lead = addUser(db, 'gina', 'group_lead', addEmployee(db, 'Gina', { groupId: mice }))
    expect(await refusal(() => moves(eventOf(lead, inGroup)))).toEqual({ status: 404, code: 'child_not_found' })
  })

  describe('„Verschieben am …“', () => {
    // The routes read the clock: fixed, so a day never depends on when the tests run.
    beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-13T08:30:00.000Z') }))
    afterEach(() => vi.useRealTimers())
    const DAY = '2027-03-01'
    const selection = { documentIds: [], formIds: [], meetingIds: [], pdfIds: [], blocks: ['health'] }
    /** The Leitung who unlocked the tablet of the facility. */
    const unlocked = (facilityId: number, name: string) => {
      const employee = addEmployee(db, name, { facilityId })
      addUser(db, name.toLowerCase(), 'admin', employee)
      setPin(db, facilityId, employee, '111111')
      const device = facilityId === 1 ? tablet : addUser(db, `tablet-${facilityId}`, 'terminal', null, facilityId)
      return { device, token: unlockChildren(db, { id: device.id, facilityId }, employee, '111111').token }
    }

    it('plans, shows, changes and deletes the move; every step is in the Zugriffsprotokoll', async () => {
      const beetles = addGroup(db, krippe, 'Käfer')
      const save = (body: object) => plan(eventOf(traeger, childId, { body }))
      expect(await save({ facilityId: krippe, date: DAY, groupId: beetles, selection })).toEqual({ ok: true, capacityWarnings: [], ageLimitWarnings: [] })
      expect(await planned(eventOf(traeger, childId))).toEqual({ facilityId: krippe, date: DAY, groupId: beetles, selection })
      expect((await record(eventOf(leitung, childId)) as ChildRecordDto).plannedMove).toEqual({
        date: DAY, facilityName: 'Krippe', groupName: 'Käfer', plannedByName: 'traeger', failure: null, failedOn: null,
      })
      await save({ facilityId: krippe, date: '2027-04-01', selection })
      expect(await planned(eventOf(traeger, childId))).toMatchObject({ date: '2027-04-01', groupId: null })
      expect(await unplan(eventOf(traeger, childId))).toEqual({ ok: true })
      expect(await refusal(() => planned(eventOf(traeger, childId)))).toEqual({ status: 404, code: 'planned_move_not_found' })
      expect(db.select().from(accessLog).all().filter(entry => entry.action === 'child.change').map(entry => [entry.actorName, entry.subjectId, entry.detail])).toEqual([
        ['traeger', childId, 'Verschieben geplant: am 01.03.2027 nach Krippe'],
        ['traeger', childId, 'Verschieben geändert: am 01.04.2027 nach Krippe'],
        ['traeger', childId, 'Geplantes Verschieben gelöscht'],
      ])
    })

    it('keeps the plan when the child leaves before it, also at the tablet; the archived record shows it, changes and deletes it', async () => {
      const body = { facilityId: krippe, date: DAY, selection }
      await plan(eventOf(traeger, childId, { body }))
      const { device, token } = unlocked(1, 'Lea')
      expect((await record(eventOf(device, childId, { token })) as ChildRecordDto).plannedMoveHint).toBe(true)
      await leave(eventOf(device, childId, { body: { leftOn: '2026-10-12' }, token }))
      expect(db.select().from(accessLog).all().filter(entry => entry.action === 'child.change').map(entry => entry.detail).slice(1)).toEqual(['abgemeldet'])
      expect(await record(eventOf(leitung, childId))).toMatchObject({ status: 'archived', plannedMove: { date: DAY, facilityName: 'Krippe' } })
      await plan(eventOf(traeger, childId, { body: { ...body, date: '2027-04-01' } }))
      expect(await planned(eventOf(traeger, childId))).toMatchObject({ date: '2027-04-01' })
      expect(await unplan(eventOf(traeger, childId))).toEqual({ ok: true })
      // Planned anew for the child that has left already.
      expect(await plan(eventOf(traeger, childId, { body }))).toMatchObject({ ok: true })
    })

    it('removes the Träger\'s notice of an ended plan with „Erledigt“, never a live plan', async () => {
      await plan(eventOf(traeger, childId, { body: { facilityId: krippe, date: DAY, selection } }))
      const dismiss = (user: SessionUser) => unplan(eventOf(user, childId, { query: { ended: 'true' } }))
      expect(await refusal(() => dismiss(traeger))).toEqual({ status: 404, code: 'planned_move_not_found' })
      db.update(childPlannedMoves).set({ failure: 'ended_auto_leave', failedOn: '2027-01-31' }).run()
      expect(await refusal(() => unplan(eventOf(traeger, childId)))).toEqual({ status: 404, code: 'planned_move_not_found' })
      expect(await refusal(() => dismiss(leitung))).toMatchObject({ status: 403 })
      expect(await dismiss(traeger)).toEqual({ ok: true })
      expect(db.select().from(childPlannedMoves).all()).toEqual([])
    })

    it('names a planned move that goes with the deleted archived record in the Zugriffsprotokoll', async () => {
      vi.stubGlobal('useSqlite', () => ({ pragma: () => [] }))
      const left = addChild(db, 1, { leftOn: '2026-09-30' })
      await plan(eventOf(traeger, left, { body: { facilityId: krippe, date: DAY, selection } }))
      await remove(eventOf(traeger, left))
      expect(db.select().from(childPlannedMoves).all()).toEqual([])
      expect(db.select().from(accessLog).all().at(-1)).toMatchObject({ action: 'child.delete', subjectId: left, detail: 'geplantes Verschieben am 01.03.2027 nach Krippe entfällt' })
    })

    it('ends the plan when the child becomes a Vormerkung again, and logs it beside the change of the master data', async () => {
      const later = addChild(db, 1, { entryDate: null, plannedEntryDate: '2099-01-01' })
      await plan(eventOf(traeger, later, { body: { facilityId: krippe, date: DAY, selection } }))
      const { master } = await record(eventOf(leitung, later)) as ChildRecordDto
      const save = (more: object) => saveMaster(eventOf(leitung, later, { body: { ...master, baseGroupId: master.groupId, ...more } }))
      const logged = () => db.select().from(accessLog).all().filter(entry => entry.action === 'child.change').map(entry => entry.detail)
      await save({ note: 'x' })
      await save({ admissionStatus: 'waitlist' })
      expect(logged()).toContain('Geplantes Verschieben aufgehoben (wieder Vormerkung)')
      expect(logged().filter(detail => detail?.includes('aufgehoben'))).toHaveLength(1)
      expect(db.select().from(childPlannedMoves).get()).toMatchObject({ failure: 'ended_waitlist' })
    })

    it('moves at once into the chosen group, and refuses to plan for today', async () => {
      const beetles = addGroup(db, krippe, 'Käfer')
      expect(await refusal(() => plan(eventOf(traeger, childId, { body: { facilityId: krippe, date: todayIso(), selection } })))).toEqual({ status: 400, code: 'planned_move_day' })
      const answer = await move(eventOf(traeger, childId, { body: { facilityId: krippe, selection, groupId: beetles } })) as { childId: number }
      expect(Object.keys(answer)).toEqual(['ok', 'childId'])
      const krippeLeitung = addUser(db, 'krippe-leitung', 'admin', null, krippe)
      expect((await record(eventOf(krippeLeitung, answer.childId)) as ChildRecordDto).master.groupId).toBe(beetles)
    })

    it('is the Träger\'s in the office: the Leitung and the tablet neither plan, read for the dialog nor delete (403)', async () => {
      const { device, token } = unlocked(1, 'Lea')
      await plan(eventOf(traeger, childId, { body: { facilityId: krippe, date: DAY, selection } }))
      for (const user of [leitung, device]) {
        expect(await refusal(() => plan(eventOf(user, childId, { body: { facilityId: krippe, date: addDays(DAY, 1), selection }, token })))).toMatchObject({ status: 403 })
        expect(await refusal(() => planned(eventOf(user, childId, { token })))).toMatchObject({ status: 403 })
        expect(await refusal(() => unplan(eventOf(user, childId, { token })))).toMatchObject({ status: 403 })
      }
      expect(await planned(eventOf(traeger, childId))).toMatchObject({ date: DAY })
      // The unlocked tablet opens the record without the planned move.
      expect((await record(eventOf(device, childId, { token })) as ChildRecordDto).plannedMove).toBeNull()
    })

    it('shows the new facility exactly name, birth date, day, group and origin – in the office, to Leitung and Träger', async () => {
      await plan(eventOf(traeger, childId, { body: { facilityId: krippe, date: DAY, selection } }))
      const krippeLeitung = addUser(db, 'krippe-leitung', 'admin', null, krippe)
      const listed = await incoming(eventOf(krippeLeitung, 0)) as object[]
      expect(listed).toEqual([{ name: 'Mia Sonne', birthDate: '2022-03-15', date: DAY, groupName: null, fromFacility: 'Kindergarten', delayed: false }])
      expect(Object.keys(listed[0]!).sort()).toEqual(['birthDate', 'date', 'delayed', 'fromFacility', 'groupName', 'name'])
      expect(await incoming(eventOf(leitung, 0))).toEqual([])
      expect(await refusal(() => record(eventOf(krippeLeitung, childId)))).toEqual({ status: 404, code: 'child_not_found' })

      const lead = addUser(db, 'gina', 'group_lead', addEmployee(db, 'Gina', { facilityId: krippe }))
      expect(await refusal(() => incoming(eventOf(lead, 0)))).toMatchObject({ status: 403 })
      const { device, token } = unlocked(krippe, 'Kim')
      expect(await refusal(() => incoming(eventOf(device, 0, { token })))).toMatchObject({ status: 403 })

      // The Belegung names the child in the office, without an id; at the tablet it only counts.
      const march = async (event: H3Event) => (await occupancy(event) as OccupancyDto).total.cells[6]!.fresh
      const query = { year: '2026' }
      expect(await march(eventOf(krippeLeitung, 0, { query }))).toEqual([{ id: null, name: 'Mia Sonne', from: DAY, to: '2028-08-31', comesFrom: 'Kindergarten' }])
      expect(await march(eventOf(device, 0, { query, token }))).toEqual([{ id: null, name: '', from: DAY, to: '2028-08-31', comesFrom: '' }])
    })
  })
})
