import type { H3Event } from 'h3'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../../server/db/client'
import { careFeeSettings, createCareFeeVersion } from '../../server/services/careFees'
import { createCareType, listCareTypes } from '../../server/services/careTypes'
import { unlockChildren } from '../../server/services/tabletUnlock'
import { setPin } from '../../server/services/terminal'
import type { CareFeeSettingsDto, CareFeeVersionDto, CareTypeDto, SessionUser } from '../../shared/types/api'
import { addEmployee, addFacility, addUser, createTestDb } from '../helpers/fixtures'

/**
 * „Betreuungsformen und Kosten“ in each facility's card (/api/facilities/[id]/care-…), called as Nitro would (the
 * auto-imported helpers stubbed, the guards the real ones of server/utils/auth.ts): the Träger in any facility (404 for
 * one that does not exist), the Leitung only in her own (403 for another, whatever the settings header says); a
 * Mitarbeiter account, a Gruppenleitung and the tablet (also unlocked by the Leitung) never. Items of another facility
 * are not found through the facility's address.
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
  body?: unknown
}
type Handler = (event: H3Event) => Promise<unknown>

const route = {} as Record<'listTypes' | 'createType' | 'updateType' | 'deleteType' | 'fees' | 'createFee' | 'updateFee' | 'deleteFee' | 'monthMode', Handler>
beforeAll(async () => {
  const auth = await import('../../server/utils/auth')
  for (const name of ['requirePermission', 'requireUser', 'childUnlockToken'] as const) vi.stubGlobal(name, auth[name])
  const handler = (module: { default: unknown }) => module.default as Handler
  route.listTypes = handler(await import('../../server/api/facilities/[id]/care-types.get'))
  route.createType = handler(await import('../../server/api/facilities/[id]/care-types.post'))
  route.updateType = handler(await import('../../server/api/facilities/[id]/care-types/[itemId].put'))
  route.deleteType = handler(await import('../../server/api/facilities/[id]/care-types/[itemId].delete'))
  route.fees = handler(await import('../../server/api/facilities/[id]/care-fees.get'))
  route.createFee = handler(await import('../../server/api/facilities/[id]/care-fees.post'))
  route.updateFee = handler(await import('../../server/api/facilities/[id]/care-fees/[itemId].put'))
  route.deleteFee = handler(await import('../../server/api/facilities/[id]/care-fees/[itemId].delete'))
  route.monthMode = handler(await import('../../server/api/facilities/[id]/care-fees/month-mode.put'))
}, 60_000)

function eventOf(
  user: SessionUser, facilityId: number,
  options: { itemId?: number; body?: unknown; token?: string; headers?: Record<string, string> } = {},
): H3Event {
  const event: FakeEvent = {
    headers: { cookie: 'session=abc', ...options.headers }, context: {},
    session: { user: { id: user.id }, loggedInAt: new Date().toISOString(), secure: options.token ? { childUnlock: options.token } : undefined },
    params: { id: String(facilityId), ...(options.itemId === undefined ? {} : { itemId: String(options.itemId) }) },
    query: {}, body: options.body,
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

const typeBody = { name: 'Halbtags', start: 450, end: 750, daysPerWeek: 5 }
const feeBody = { validFrom: '2027-01-01', parentFeeCents: 30000, mealFeeCents: 0, mealsIncluded: true }

describe('„Betreuungsformen und Kosten“ of a facility', () => {
  let provider: SessionUser
  let leitung: SessionUser
  let other: number
  let otherLeitung: SessionUser
  let ownTypeId: number
  let ownFeeId: number
  let otherTypeId: number
  let otherFeeId: number

  beforeEach(() => {
    db = createTestDb()
    provider = addUser(db, 'traeger', 'provider')
    leitung = addUser(db, 'leitung', 'admin')
    other = addFacility(db, 'Krippe')
    otherLeitung = addUser(db, 'leitung2', 'admin', null, other)
    ownTypeId = createCareType(db, 1, { name: 'Ganztags', start: 420, end: 1020 }).id
    ownFeeId = createCareFeeVersion(db, 1, ownTypeId, { validFrom: '2026-09-01', parentFeeCents: 50900, mealFeeCents: 10000, mealsIncluded: true }).id
    otherTypeId = createCareType(db, other, { name: 'Krippe ganztags', start: 450, end: 990 }).id
    otherFeeId = createCareFeeVersion(db, other, otherTypeId, { validFrom: '2026-09-01', parentFeeCents: 60000, mealFeeCents: 0, mealsIncluded: true }).id
  })

  it('lets the Träger read and change another facility’s than the active one', async () => {
    expect((await route.listTypes(eventOf(provider, other)) as CareTypeDto[]).map(type => type.name)).toEqual(['Krippe ganztags'])
    const created = await route.createType(eventOf(provider, other, { body: typeBody })) as CareTypeDto
    expect(listCareTypes(db, other).map(type => type.id)).toContain(created.id)
    expect(listCareTypes(db, 1).map(type => type.name)).toEqual(['Ganztags'])
    await route.updateType(eventOf(provider, other, { itemId: created.id, body: { ...typeBody, name: 'Vormittags' } }))
    expect(listCareTypes(db, other).find(type => type.id === created.id)?.name).toBe('Vormittags')

    const fee = await route.createFee(eventOf(provider, other, { body: { ...feeBody, careTypeId: created.id } })) as CareFeeVersionDto
    await route.updateFee(eventOf(provider, other, { itemId: fee.id, body: { ...feeBody, parentFeeCents: 31000 } }))
    expect(await route.monthMode(eventOf(provider, other, { body: { monthMode: 'daily' } }))).toEqual({ monthMode: 'daily' })
    const settings = await route.fees(eventOf(provider, other)) as CareFeeSettingsDto
    expect(settings.monthMode).toBe('daily')
    expect(settings.careTypes.find(type => type.id === created.id)?.versions.map(version => version.parentFeeCents)).toEqual([31000])
    // The active facility stays as it was.
    expect(careFeeSettings(db, 1).monthMode).toBe('full')

    expect(await route.deleteFee(eventOf(provider, other, { itemId: fee.id }))).toEqual({ ok: true })
    expect(await route.deleteType(eventOf(provider, other, { itemId: created.id }))).toEqual({ ok: true })
    expect(listCareTypes(db, other).map(type => type.name)).toEqual(['Krippe ganztags'])
  })

  it('answers the Träger 404 for a facility that does not exist', async () => {
    expect(await refusal(() => route.listTypes(eventOf(provider, 999)))).toEqual({ status: 404, code: 'facility_not_found' })
    expect(await refusal(() => route.createType(eventOf(provider, 999, { body: typeBody })))).toEqual({ status: 404, code: 'facility_not_found' })
  })

  it('lets the Leitung change her own facility’s', async () => {
    const created = await route.createType(eventOf(leitung, 1, { body: typeBody })) as CareTypeDto
    expect(listCareTypes(db, 1).map(type => type.name)).toEqual(['Ganztags', 'Halbtags'])
    await route.updateFee(eventOf(leitung, 1, { itemId: ownFeeId, body: { ...feeBody, validFrom: '2026-09-01', parentFeeCents: 52000 } }))
    expect(await route.monthMode(eventOf(leitung, 1, { body: { monthMode: 'half15' } }))).toEqual({ monthMode: 'half15' })
    const settings = await route.fees(eventOf(leitung, 1)) as CareFeeSettingsDto
    expect(settings).toMatchObject({ monthMode: 'half15' })
    expect(settings.careTypes.find(type => type.id === ownTypeId)?.versions.map(version => version.parentFeeCents)).toEqual([52000])
    expect(await route.deleteType(eventOf(leitung, 1, { itemId: created.id }))).toEqual({ ok: true })
  })

  it('refuses the Leitung another facility (also with the settings header of the Träger), and changes nothing there', async () => {
    const forbidden = { status: 403, code: 'forbidden' }
    const header = { headers: { 'x-settings-facility': String(other) } }
    for (const run of [
      () => route.listTypes(eventOf(leitung, other)),
      () => route.listTypes(eventOf(leitung, other, header)),
      () => route.createType(eventOf(leitung, other, { body: typeBody })),
      () => route.updateType(eventOf(leitung, other, { itemId: otherTypeId, body: typeBody })),
      () => route.deleteType(eventOf(leitung, other, { itemId: otherTypeId })),
      () => route.fees(eventOf(leitung, other)),
      () => route.createFee(eventOf(leitung, other, { body: { ...feeBody, careTypeId: otherTypeId } })),
      () => route.updateFee(eventOf(leitung, other, { itemId: otherFeeId, body: feeBody })),
      () => route.deleteFee(eventOf(leitung, other, { itemId: otherFeeId })),
      () => route.monthMode(eventOf(leitung, other, { body: { monthMode: 'daily' } })),
      () => route.listTypes(eventOf(otherLeitung, 1)),
    ]) expect(await refusal(run)).toEqual(forbidden)
    expect(listCareTypes(db, other).map(type => type.name)).toEqual(['Krippe ganztags'])
    expect(careFeeSettings(db, other)).toMatchObject({ monthMode: 'full', careTypes: [{ versions: [{ parentFeeCents: 60000 }] }] })
  })

  it('does not reach another facility’s items through the own facility’s address', async () => {
    expect(await refusal(() => route.updateType(eventOf(leitung, 1, { itemId: otherTypeId, body: typeBody })))).toEqual({ status: 404, code: 'care_type_not_found' })
    expect(await refusal(() => route.deleteType(eventOf(leitung, 1, { itemId: otherTypeId })))).toEqual({ status: 404, code: 'care_type_not_found' })
    expect(await refusal(() => route.createFee(eventOf(leitung, 1, { body: { ...feeBody, careTypeId: otherTypeId } })))).toEqual({ status: 404, code: 'care_type_not_found' })
    expect(await refusal(() => route.updateFee(eventOf(leitung, 1, { itemId: otherFeeId, body: feeBody })))).toEqual({ status: 404, code: 'care_fee_not_found' })
    expect(await refusal(() => route.deleteFee(eventOf(provider, 1, { itemId: otherFeeId })))).toEqual({ status: 404, code: 'care_fee_not_found' })
    expect(listCareTypes(db, other)).toHaveLength(1)
  })

  it('refuses a Mitarbeiter account and a Gruppenleitung, also in their own facility', async () => {
    const staff = addUser(db, 'mia', 'observer', addEmployee(db, 'Mia Mitarbeiterin'))
    const lead = addUser(db, 'gina', 'group_lead', addEmployee(db, 'Gina'))
    for (const user of [staff, lead]) {
      for (const run of [
        () => route.listTypes(eventOf(user, 1)),
        () => route.createType(eventOf(user, 1, { body: typeBody })),
        () => route.fees(eventOf(user, 1)),
        () => route.updateFee(eventOf(user, 1, { itemId: ownFeeId, body: feeBody })),
        () => route.monthMode(eventOf(user, 1, { body: { monthMode: 'daily' } })),
      ]) expect(await refusal(run)).toEqual({ status: 403, code: 'forbidden' })
    }
  })

  it('refuses the tablet, locked and also unlocked by a Leitung', async () => {
    const tablet = addUser(db, 'tablet', 'terminal')
    const lea = addEmployee(db, 'Lea')
    addUser(db, 'lea', 'admin', lea)
    setPin(db, 1, lea, '111111')
    const token = unlockChildren(db, { id: tablet.id, facilityId: 1 }, lea, '111111').token
    for (const token_ of [undefined, token]) {
      for (const run of [
        () => route.listTypes(eventOf(tablet, 1, { token: token_ })),
        () => route.createType(eventOf(tablet, 1, { token: token_, body: typeBody })),
        () => route.fees(eventOf(tablet, 1, { token: token_ })),
        () => route.monthMode(eventOf(tablet, 1, { token: token_, body: { monthMode: 'daily' } })),
      ]) expect(await refusal(run)).toEqual({ status: 403, code: 'forbidden' })
    }
    expect(listCareTypes(db, 1).map(type => type.name)).toEqual(['Ganztags'])
  })
})
