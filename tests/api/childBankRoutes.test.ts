import type { H3Event } from 'h3'
import { eq } from 'drizzle-orm'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChildBankDto, ChildBankInput, SessionUser } from '../../shared/types/api'
import type { Db } from '../../server/db/client'
import { accessLog, childBankDetails, children } from '../../server/db/schema'
import { setTimeTrackingFrom } from '../../server/services/appSettings'
import { moveChildToFacility } from '../../server/services/childMoves'
import { childPrintSheet } from '../../server/services/childPrint'
import { childMovesOf } from '../../server/services/childMoves'
import { saveRoleRights, saveUserRights } from '../../server/services/rights'
import { unlockChildren } from '../../server/services/tabletUnlock'
import { setPin } from '../../server/services/terminal'
import { CHILD_PRINT_SECTIONS } from '../../shared/domain/childPrint'
import { addChild, addEmployee, addFacility, addUser, asChildViewer, createTestDb } from '../helpers/fixtures'

/**
 * „Bankdaten“ (GET/PUT /api/children/:id/bank, GET …/bank/iban) called as Nitro would, with the real guards: only
 * children.bank in the office; the IBAN masked but for the logged reveal; the record never holds any of it.
 */
let db: Db
vi.stubGlobal('useDb', () => db)
vi.stubGlobal('useSqlite', () => ({}))
vi.stubGlobal('defineServiceHandler', (handler: unknown) => handler)
vi.stubGlobal('requireUserSession', async (event: FakeEvent) => event.session)
vi.stubGlobal('getUserSession', async (event: FakeEvent) => event.session)
vi.stubGlobal('clearUserSession', async () => {})
vi.stubGlobal('setUserSession', async () => {})
vi.stubGlobal('getHeader', () => undefined)
vi.stubGlobal('getQuery', () => ({}))
vi.stubGlobal('getValidatedRouterParams', async (event: FakeEvent, parse: (value: unknown) => unknown) => parse(event.params))
vi.stubGlobal('readValidatedBody', async (event: FakeEvent, parse: (value: unknown) => unknown) => parse(event.body))
vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string; data: { code: string } }) =>
  Object.assign(new Error(input.statusMessage), input))
const checkpoint = vi.hoisted(() => vi.fn())
vi.mock('../../server/db/client', async original => ({ ...await original<object>(), checkpointWal: checkpoint }))

interface FakeEvent {
  context: Record<string, unknown>
  session: { user: { id: number }; loggedInAt: string; secure?: { childUnlock?: string } }
  params: Record<string, string>
  body: unknown
}
type Handler = (event: H3Event) => Promise<unknown>
let read: Handler
let reveal: Handler
let write: Handler
let record: Handler
beforeAll(async () => {
  const auth = await import('../../server/utils/auth')
  for (const name of ['requireChildPermission', 'requireUser', 'childUnlockToken'] as const) vi.stubGlobal(name, auth[name])
  read = (await import('../../server/api/children/[id]/bank/index.get')).default as Handler
  reveal = (await import('../../server/api/children/[id]/bank/iban.get')).default as Handler
  write = (await import('../../server/api/children/[id]/bank/index.put')).default as Handler
  record = (await import('../../server/api/children/[id].get')).default as Handler
}, 60_000)

const IBAN = 'DE89370400440532013000'
const bank = (overrides: Partial<ChildBankInput> = {}): ChildBankInput => ({
  paymentMethod: 'Lastschrift', accountHolder: ' GEHEIM Anna Sonne ', iban: 'de89 3704 0044 0532 0130 00', bic: 'cobadeffxxx', bankName: 'GEHEIM-Bank',
  debtorNumber: 'GEHEIM-4711', mandateReference: 'GEHEIM-M1', mandateValidFrom: '2026-01-01', ...overrides,
})

describe('the Bankdaten of a child', () => {
  let leitung: SessionUser
  let traeger: SessionUser
  let tablet: SessionUser
  let childId: number
  const eventOf = (user: SessionUser, body?: unknown, token?: string, id = childId) => ({
    context: {}, params: { id: String(id) }, body,
    session: { user: { id: user.id }, loggedInAt: new Date().toISOString(), secure: token ? { childUnlock: token } : undefined },
  }) as unknown as H3Event
  const refusal = async (run: Promise<unknown>) => run.then(() => null, (error: { statusCode?: number; code?: string; data?: { code?: string } }) =>
    `${error.statusCode} ${error.code ?? error.data?.code}`)
  const logged = () => db.select().from(accessLog).all().map(row => [row.action, row.detail])

  beforeEach(() => {
    db = createTestDb()
    setTimeTrackingFrom(db, 1, '2026-01-01')
    leitung = addUser(db, 'leitung', 'admin')
    traeger = addUser(db, 'traeger', 'provider')
    tablet = addUser(db, 'tablet', 'terminal')
    childId = addChild(db, 1, { firstName: 'Mia', lastName: 'Sonne' })
    checkpoint.mockClear()
  })

  it('stores them checked, answers the IBAN masked, reveals it apart, and logs every step without a value', async () => {
    expect(await read(eventOf(leitung))).toMatchObject({ paymentMethod: '', ibanMasked: '', mandateValidFrom: null, stamp: { updatedAt: null, updatedBy: null } })
    await write(eventOf(leitung, bank()))
    expect(checkpoint).toHaveBeenCalledTimes(1)
    const shown = await read(eventOf(traeger)) as ChildBankDto
    expect(shown).toMatchObject({
      paymentMethod: 'Lastschrift', accountHolder: 'GEHEIM Anna Sonne', ibanMasked: 'DE•• •••• •••• •••• •• 3000', bic: 'COBADEFFXXX',
      debtorNumber: 'GEHEIM-4711', mandateReference: 'GEHEIM-M1', mandateValidFrom: '2026-01-01', stamp: { updatedBy: 'leitung' },
    })
    expect(JSON.stringify(shown)).not.toContain('0532')
    expect(shown).not.toHaveProperty('iban')
    for (let turn = 0; turn < 2; turn++) expect(await reveal(eventOf(leitung))).toEqual({ iban: IBAN })
    await write(eventOf(leitung, bank({ paymentMethod: 'Bar' })))
    expect(logged()).toEqual([
      ['child.bank', ''], ['child.change', 'Bankdaten'], ['child.bank', ''], ['child.bank', 'IBAN angezeigt'], ['child.bank', 'IBAN angezeigt'],
      ['child.change', 'Bankdaten'],
    ])
    const log = JSON.stringify(db.select().from(accessLog).all())
    for (const secret of ['GEHEIM', '3000', 'Lastschrift']) expect(log, secret).not.toContain(secret)
    // Everything emptied: the row goes.
    await write(eventOf(leitung, bank({
      paymentMethod: ' ', accountHolder: '', iban: '', bic: '', bankName: '', debtorNumber: '', mandateReference: '', mandateValidFrom: null,
    })))
    expect(db.select().from(childBankDetails).all()).toEqual([])
  })

  it('refuses a wrong IBAN and a date that is none, and changes nothing', async () => {
    await write(eventOf(leitung, bank()))
    expect(await refusal(write(eventOf(leitung, bank({ iban: 'DE88370400440532013000' }))))).toBe('400 iban_invalid')
    expect(await refusal(write(eventOf(leitung, bank({ mandateValidFrom: '2026-02-30' }))))).not.toBeNull()
    expect(await reveal(eventOf(leitung))).toEqual({ iban: IBAN })
  })

  it('refuses everyone without the right and the tablet whoever unlocked it; the record holds none of it for anybody', async () => {
    await write(eventOf(leitung, bank()))
    const lead = addUser(db, 'gina', 'group_lead', addEmployee(db, 'Gina'))
    const lea = addEmployee(db, 'Lea')
    addUser(db, 'lea', 'admin', lea)
    setPin(db, 1, lea, '111111')
    const token = unlockChildren(db, { id: tablet.id, facilityId: 1 }, lea, '111111').token
    for (const event of [() => eventOf(lead, bank()), () => eventOf(tablet, bank(), token), () => eventOf(tablet, bank())]) {
      for (const handler of [read, reveal, write]) expect(await refusal(handler(event()))).toBe('403 forbidden')
    }
    for (const event of [eventOf(leitung), eventOf(traeger), eventOf(lead), eventOf(tablet, undefined, token)]) {
      const answer = JSON.stringify(await record(event))
      for (const secret of ['GEHEIM', '0532', '3000', 'Lastschrift']) expect(answer, secret).not.toContain(secret)
    }
    const today = new Date()
    expect(JSON.stringify(childPrintSheet(db, asChildViewer(leitung), childId, [...CHILD_PRINT_SECTIONS], today.toISOString().slice(0, 10), today))).not.toContain('GEHEIM')
    expect(db.select().from(childBankDetails).all()).toHaveLength(1)
  })

  it('can be taken from the Leitung by the Träger, and given for reading only', async () => {
    saveRoleRights(db, 'admin', [{ id: 'childrenBank', enabled: false }])
    for (const handler of [read, reveal, write]) expect(await refusal(handler(eventOf(leitung, bank())))).toBe('403 forbidden')
    expect((await record(eventOf(leitung)) as { family: unknown }).family).not.toBeNull()
    const office = addUser(db, 'buero', 'observer', addEmployee(db, 'Bea'))
    saveUserRights(db, traeger, office.id, [{ bundle: 'childrenOwnAccount', effect: 'grant' }, { bundle: 'childrenBank', effect: 'grant' }])
    expect(await refusal(read(eventOf(office)))).toBeNull()
    expect(await refusal(write(eventOf(office, bank())))).toBe('403 forbidden')
  })

  it('stays as it is in an archived record and answers 404 for another facility', async () => {
    await write(eventOf(leitung, bank()))
    const foreign = addChild(db, addFacility(db, 'Krippe'))
    for (const handler of [read, reveal, write]) expect(await refusal(handler(eventOf(leitung, bank(), undefined, foreign)))).toBe('404 child_not_found')
    db.update(children).set({ leftOn: '2026-01-31', entryDate: '2025-01-01' }).where(eq(children.id, childId)).run()
    expect(await refusal(write(eventOf(leitung, bank())))).toBe('409 child_archived')
    expect(await reveal(eventOf(leitung))).toEqual({ iban: IBAN })
  })

  it('goes along with a move when ticked; the protocol names it only to readers with the right', async () => {
    await write(eventOf(leitung, bank()))
    const krippe = addFacility(db, 'Krippe')
    const other = addChild(db, 1, { firstName: 'Ben', lastName: 'Mond' })
    await write(eventOf(leitung, bank({ iban: '' }), undefined, other))
    const taken = moveChildToFacility(db, childId, krippe, new Date())
    const left = moveChildToFacility(db, other, krippe, new Date(), { selection: { documentIds: [], formIds: [], meetingIds: [], blocks: [] } })
    expect(db.select().from(childBankDetails).all().map(row => [row.childId, row.iban]).sort()).toEqual([[childId, IBAN], [other, ''], [taken, IBAN]].sort())
    expect(left).not.toBe(other)
    const today = new Date().toISOString().slice(0, 10)
    const kinds = (viewer: ReturnType<typeof asChildViewer>) => childMovesOf(db, { ...viewer, facilityId: krippe }, taken, today)[0]!.protocol.taken.map(item => item.kind)
    expect(kinds(asChildViewer(traeger))).toContain('bank')
    expect(kinds(asChildViewer(addUser(db, 'gina', 'group_lead', addEmployee(db, 'Gina'))))).not.toContain('bank')
  })
})
