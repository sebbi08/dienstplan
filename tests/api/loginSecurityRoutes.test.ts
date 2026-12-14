import type { H3Event } from 'h3'
import { eq } from 'drizzle-orm'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../../server/db/client'
import { users } from '../../server/db/schema'
import { totpCode } from '../../server/lib/totp'
import { confirmTwoFactorSetup, startTwoFactorSetup } from '../../server/services/twoFactor'
import { BACKGROUND_HEADER } from '../../shared/domain/loginSecurity'
import type { SessionUser } from '../../shared/types/api'
import { resetLoginRateLimit } from '../../server/lib/loginRateLimit'
import { addEmployee, addUser, createTestDb, TEST_PASSWORD } from '../helpers/fixtures'

/**
 * „Anmeldung sicherer“ through the routes, called as Nitro would (the auto-imported helpers stubbed, the guards and session
 * helpers the real ones of server/utils/auth.ts): the sign-in with the second step, the forced setup, the idle logout with
 * the background header, the revocation of other sessions, and the reset by the Träger only.
 */
let db: Db
vi.stubGlobal('useDb', () => db)
vi.stubGlobal('defineServiceHandler', (handler: unknown) => handler)
vi.stubGlobal('requireUserSession', async (event: FakeEvent) => {
  if (!event.session.user) throw Object.assign(new Error('unauthorized'), { statusCode: 401, data: { code: 'unauthorized' } })
  return event.session
})
vi.stubGlobal('getUserSession', async (event: FakeEvent) => event.session)
vi.stubGlobal('clearUserSession', async (event: FakeEvent) => {
  event.session = {}
  event.cleared = true
})
vi.stubGlobal('setUserSession', async (event: FakeEvent, data: Record<string, unknown>) => {
  event.session = { ...event.session, ...data }
  event.writes++
})
// As h3 1.15 does it: after clearing, the update reads the cookie the browser sent again and merges into it (the id
// stays), so only the fields the new session names are replaced.
vi.stubGlobal('replaceUserSession', async (event: FakeEvent, data: Record<string, unknown>) => {
  event.session = { ...event.session, ...data }
  event.writes++
})
vi.stubGlobal('getHeader', (event: FakeEvent, name: string) => event.headers[name.toLowerCase()])
let proxyHops = 0
vi.stubGlobal('useRuntimeConfig', () => ({ trustedProxyHops: proxyHops }))
vi.stubGlobal('getValidatedRouterParams', async (event: FakeEvent, parse: (value: unknown) => unknown) => parse(event.params))
vi.stubGlobal('readValidatedBody', async (event: FakeEvent, parse: (value: unknown) => unknown) => parse(event.body))
vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string; data: { code: string } }) =>
  Object.assign(new Error(input.statusMessage), input))

interface FakeSession {
  id?: string
  user?: { id: number }
  loggedInAt?: string
  lastActiveAt?: string
  sessionVersion?: number
  secure?: { pendingLogin?: { userId: number; at: string } }
}
interface FakeEvent {
  node: { req: { socket: { remoteAddress?: string }; headers: Record<string, string> } }
  headers: Record<string, string>
  context: Record<string, unknown>
  session: FakeSession
  params: Record<string, string>
  body: unknown
  writes: number
  cleared?: boolean
}
type Handler = (event: H3Event) => Promise<unknown>

const routes: Record<string, Handler> = {}
beforeAll(async () => {
  const auth = await import('../../server/utils/auth')
  for (const name of ['requireUser', 'requirePermission', 'startUserSession', 'keepOwnSession', 'ownSessionId', 'loginAddress', 'loginFailed'] as const) {
    vi.stubGlobal(name, auth[name])
  }
  const files = {
    login: 'auth/login.post', loginCode: 'auth/login-code.post', password: 'auth/password.post', signOutOthers: 'auth/sign-out-others.post',
    state: 'auth/two-factor.get', setup: 'auth/two-factor/setup.post', confirm: 'auth/two-factor/confirm.post',
    recovery: 'auth/two-factor/recovery-codes.post', reset: 'users/[id]/two-factor-reset.post', notifications: 'my/notifications.get',
  }
  for (const [key, file] of Object.entries(files)) routes[key] = (await import(`../../server/api/${file}`)).default as Handler
}, 60_000)

beforeEach(() => {
  db = createTestDb()
  resetLoginRateLimit()
  proxyHops = 0
})

function event(
  session: FakeSession, body: unknown = {},
  options: { params?: Record<string, string>; headers?: Record<string, string>; address?: string } = {},
): FakeEvent {
  const headers = options.headers ?? {}
  return {
    node: { req: { socket: { remoteAddress: options.address ?? '192.0.2.1' }, headers } },
    headers, context: {}, session, params: options.params ?? {}, body, writes: 0,
  }
}

let sessionCount = 0
function sessionOf(user: SessionUser, extra: FakeSession = {}): FakeSession {
  const now = new Date().toISOString()
  // The account's current session version, as a session signed in now would carry it.
  const sessionVersion = db.select({ version: users.sessionVersion }).from(users).where(eq(users.id, user.id)).get()?.version ?? 0
  return { id: `sitzung-${++sessionCount}`, user: { id: user.id }, loggedInAt: now, lastActiveAt: now, sessionVersion, ...extra }
}

const call = (name: string, fake: FakeEvent) => routes[name]!(fake as unknown as H3Event)

async function refusal(run: () => Promise<unknown>): Promise<[number, string] | null> {
  try {
    await run()
    return null
  }
  catch (error) {
    const refused = error as { statusCode?: number; code?: string; data?: { code?: string } }
    return [refused.statusCode ?? 0, refused.code ?? refused.data?.code ?? 'unknown']
  }
}

function setUp(user: SessionUser): string {
  const { secret } = startTwoFactorSetup(db, user)
  confirmTwoFactorSetup(db, user, totpCode(secret, new Date(Date.now() - 60_000)), new Date(Date.now() - 60_000))
  return secret
}

describe('the sign-in with the second step', () => {
  it('signs an account without it in at once, with the activity time and the session version', async () => {
    const anna = addUser(db, 'anna', 'observer', addEmployee(db, 'Anna'))
    const fake = event({}, { username: 'anna', password: TEST_PASSWORD })
    const user = await call('login', fake) as { id: number }
    expect(user.id).toBe(anna.id)
    expect(fake.session).toMatchObject({ user: { id: anna.id }, sessionVersion: 0 })
    expect(fake.session.lastActiveAt).toBe(fake.session.loggedInAt)
  })

  it('asks for the code, keeps nobody signed in meanwhile, and signs in with the right code', async () => {
    const leitung = addUser(db, 'leitung', 'admin')
    const secret = setUp(leitung)
    const fake = event({}, { username: 'leitung', password: TEST_PASSWORD })
    expect(await call('login', fake)).toEqual({ twoFactor: true })
    expect(fake.session.user).toBeUndefined()
    expect(fake.session.secure?.pendingLogin?.userId).toBe(leitung.id)
    // No route opens with the waiting sign-in.
    expect(await refusal(() => call('notifications', fake))).toEqual([401, 'unauthorized'])

    fake.body = { code: '000000' }
    expect(await refusal(() => call('loginCode', fake))).toEqual([401, 'login_code_invalid'])
    fake.body = { code: totpCode(secret, new Date()) }
    const user = await call('loginCode', fake) as { id: number }
    expect(user.id).toBe(leitung.id)
    expect(fake.session.user).toMatchObject({ id: leitung.id })
    expect(fake.session.secure).toBeUndefined()
  })

  it('leaves nobody signed in while the code is asked, also in a browser that was signed in before', async () => {
    const anna = addUser(db, 'anna', 'observer', addEmployee(db, 'Anna'))
    const leitung = addUser(db, 'leitung', 'admin')
    const secret = setUp(leitung)
    const fake = event(sessionOf(anna, { secure: {} }), { username: 'leitung', password: TEST_PASSWORD })
    expect(await call('login', fake)).toEqual({ twoFactor: true })
    expect(fake.session).toMatchObject({ user: undefined, loggedInAt: undefined, lastActiveAt: undefined, sessionVersion: undefined })
    expect(await refusal(() => call('notifications', fake))).toEqual([401, 'unauthorized'])
    fake.body = { code: totpCode(secret, new Date()) }
    await call('loginCode', fake)
    expect(fake.session.user).toMatchObject({ id: leitung.id })
    expect(fake.session.secure).toBeUndefined()
  })

  it('refuses the code without a waiting sign-in', async () => {
    expect(await refusal(() => call('loginCode', event({}, { code: '123456' })))).toEqual([401, 'login_code_expired'])
  })
})

describe('the forced setup', () => {
  it('sends a Leitung without the step after the period to the setup only, which works through the routes', async () => {
    db.update(users).set({ twoFactorGrace: false }).run()
    const leitung = addUser(db, 'leitung', 'admin')
    db.update(users).set({ twoFactorGrace: false }).where(eq(users.id, leitung.id)).run()
    const fake = event(sessionOf(leitung))
    expect(await refusal(() => call('notifications', fake))).toEqual([403, 'two_factor_setup_required'])
    expect(await call('state', fake)).toMatchObject({ status: 'required' })
    const setup = await call('setup', fake) as { secret: string }
    fake.body = { code: totpCode(setup.secret, new Date()) }
    const { codes } = await call('confirm', fake) as { codes: string[] }
    expect(codes).toHaveLength(10)
    expect(await refusal(() => call('notifications', fake))).toBeNull()
  })

  it('asks for the password change first', async () => {
    const leitung = addUser(db, 'leitung', 'admin')
    db.update(users).set({ twoFactorGrace: false, mustChangePassword: true }).where(eq(users.id, leitung.id)).run()
    const fake = event(sessionOf(leitung), { currentPassword: TEST_PASSWORD, newPassword: 'ein-neues-passwort' })
    expect(await refusal(() => call('setup', fake))).toEqual([403, 'password_change_required'])
    expect(await refusal(() => call('password', fake))).toBeNull()
    expect(await call('state', fake)).toMatchObject({ status: 'required' })
  })

  it('never offers the step to the tablet', async () => {
    const tablet = addUser(db, 'tablet', 'terminal')
    expect(await refusal(() => call('setup', event(sessionOf(tablet))))).toEqual([403, 'forbidden'])
  })
})

describe('the sign-out after an hour without activity', () => {
  const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()

  it('ends the Leitung\'s session after an hour, with its own code, and clears the cookie', async () => {
    const leitung = addUser(db, 'leitung', 'admin')
    const fake = event(sessionOf(leitung, { loggedInAt: minutesAgo(120), lastActiveAt: minutesAgo(61) }))
    expect(await refusal(() => call('notifications', fake))).toEqual([401, 'session_idle'])
    expect(fake.cleared).toBe(true)
  })

  it('keeps a Mitarbeiter without records signed in (30 days only)', async () => {
    const anna = addUser(db, 'anna', 'observer', addEmployee(db, 'Anna'))
    const fake = event(sessionOf(anna, { loggedInAt: minutesAgo(600), lastActiveAt: minutesAgo(600) }))
    expect(await refusal(() => call('notifications', fake))).toBeNull()
    // Its activity is still written (should it gain the idle logout later, it counts from its last real activity).
    expect(fake.writes).toBe(1)
  })

  it('writes the activity of the person at most once a minute, never for background requests', async () => {
    const leitung = addUser(db, 'leitung', 'admin')
    const before = minutesAgo(30)
    const background = event(sessionOf(leitung, { loggedInAt: before, lastActiveAt: before }), {}, {
      headers: { [BACKGROUND_HEADER]: '1' },
    })
    await call('notifications', background)
    expect(background.writes).toBe(0)
    expect(background.session.lastActiveAt).toBe(before)

    const person = event(sessionOf(leitung, { loggedInAt: minutesAgo(30), lastActiveAt: minutesAgo(30) }))
    await call('notifications', person)
    expect(person.writes).toBe(1)
    const written = Date.parse(person.session.lastActiveAt!)
    expect(Date.now() - written).toBeLessThan(5_000)
    await call('notifications', person)
    expect(person.writes).toBe(1)
  })

  it('refuses a background request of an idle session like any other', async () => {
    const leitung = addUser(db, 'leitung', 'admin')
    const fake = event(sessionOf(leitung, { loggedInAt: minutesAgo(90), lastActiveAt: minutesAgo(61) }), {}, {
      headers: { [BACKGROUND_HEADER]: '1' },
    })
    expect(await refusal(() => call('notifications', fake))).toEqual([401, 'session_idle'])
  })

  it('counts loading a page in the browser as activity, but never revives an ended session', async () => {
    const { notePageActivity } = await import('../../server/utils/auth')
    const leitung = addUser(db, 'leitung', 'admin')
    const page = event(sessionOf(leitung, { loggedInAt: minutesAgo(30), lastActiveAt: minutesAgo(30) }))
    await notePageActivity(page as unknown as H3Event)
    expect(page.writes).toBe(1)
    expect(Date.now() - Date.parse(page.session.lastActiveAt!)).toBeLessThan(5_000)
    await notePageActivity(page as unknown as H3Event)
    expect(page.writes).toBe(1)

    const idle = event(sessionOf(leitung, { loggedInAt: minutesAgo(90), lastActiveAt: minutesAgo(61) }))
    await notePageActivity(idle as unknown as H3Event)
    expect(idle.writes).toBe(0)
    expect(idle.cleared).toBe(true)
    expect(idle.context.sessionEnded).toBe('session_idle')

    const nobody = event({})
    await notePageActivity(nobody as unknown as H3Event)
    expect(nobody.writes).toBe(0)
  })
})

describe('„Auf allen anderen Geräten abmelden“', () => {
  it('ends the other sessions and keeps this one', async () => {
    const anna = addUser(db, 'anna', 'observer', addEmployee(db, 'Anna'))
    const phone = event(sessionOf(anna, { sessionVersion: 0 }))
    const office = event(sessionOf(anna, { sessionVersion: 0 }))
    expect(await call('signOutOthers', office)).toEqual({ ok: true })
    expect(office.session.sessionVersion).toBe(1)
    expect(await refusal(() => call('notifications', office))).toBeNull()
    expect(await refusal(() => call('notifications', phone))).toEqual([401, 'session_revoked'])
  })

  it('happens with the own password change as well, the current session staying signed in', async () => {
    const anna = addUser(db, 'anna', 'observer', addEmployee(db, 'Anna'))
    const phone = event(sessionOf(anna))
    const office = event(sessionOf(anna), { currentPassword: TEST_PASSWORD, newPassword: 'ein-neues-passwort' })
    await call('password', office)
    expect(await refusal(() => call('notifications', office))).toBeNull()
    expect(await refusal(() => call('notifications', phone))).toEqual([401, 'session_revoked'])
  })
})

describe('resetting another account\'s second step', () => {
  it('is the Träger\'s only, and ends the sessions of the account', async () => {
    const provider = addUser(db, 'traeger', 'provider')
    const chef = addUser(db, 'chefin', 'admin')
    const leitung = addUser(db, 'leitung', 'admin')
    setUp(leitung)
    const leitungSession = event(sessionOf(leitung))
    const params = { id: String(leitung.id) }
    expect(await refusal(() => call('reset', event(sessionOf(chef), {}, { params })))).toEqual([403, 'forbidden'])
    expect(await call('reset', event(sessionOf(provider), {}, { params }))).toEqual({ ok: true })
    expect(await refusal(() => call('notifications', leitungSession))).toEqual([401, 'session_revoked'])
  })
})

describe('setting the second step up ends the sessions signed in with the password alone', () => {
  /** Signs in through the login route with the password only, as someone who learned it would. */
  async function signInWithPassword(username: string): Promise<FakeEvent> {
    const fake = event({}, { username, password: TEST_PASSWORD })
    const result = await call('login', fake) as { twoFactor?: unknown }
    expect(result.twoFactor).not.toBe(true)
    expect(fake.session.user).toBeDefined()
    return fake
  }

  /** The person's own session sets the step up through the routes. */
  async function setUpThroughRoutes(fake: FakeEvent) {
    const setup = await call('setup', fake) as { secret: string }
    fake.body = { code: totpCode(setup.secret, new Date()) }
    await call('confirm', fake)
  }

  it('while the setup is due (no transition period): the other session never becomes a full one', async () => {
    const leitung = addUser(db, 'leitung', 'admin')
    db.update(users).set({ twoFactorGrace: false }).where(eq(users.id, leitung.id)).run()
    const attacker = await signInWithPassword('leitung')
    expect(await refusal(() => call('notifications', attacker))).toEqual([403, 'two_factor_setup_required'])
    const person = event(sessionOf(leitung))
    await setUpThroughRoutes(person)
    expect(await refusal(() => call('notifications', person))).toBeNull()
    expect(await refusal(() => call('notifications', attacker))).toEqual([401, 'session_revoked'])
  })

  it('in the transition period: a session signed in with the password alone ends with the setup', async () => {
    const leitung = addUser(db, 'leitung', 'admin')
    const attacker = await signInWithPassword('leitung')
    expect(await refusal(() => call('notifications', attacker))).toBeNull()
    await setUpThroughRoutes(event(sessionOf(leitung)))
    expect(await refusal(() => call('notifications', attacker))).toEqual([401, 'session_revoked'])
  })

  it('after the Träger reset it: a session signed in meanwhile ends with the new setup', async () => {
    const provider = addUser(db, 'traeger', 'provider')
    const leitung = addUser(db, 'leitung', 'admin')
    setUp(leitung)
    await call('reset', event(sessionOf(provider), {}, { params: { id: String(leitung.id) } }))
    const attacker = await signInWithPassword('leitung')
    expect(await refusal(() => call('notifications', attacker))).toEqual([403, 'two_factor_setup_required'])
    const person = await signInWithPassword('leitung')
    await setUpThroughRoutes(person)
    expect(await refusal(() => call('notifications', person))).toBeNull()
    expect(await refusal(() => call('notifications', attacker))).toEqual([401, 'session_revoked'])
  })

  it('lets „Auf allen anderen Geräten abmelden“ work while the setup is due', async () => {
    const leitung = addUser(db, 'leitung', 'admin')
    db.update(users).set({ twoFactorGrace: false }).where(eq(users.id, leitung.id)).run()
    const attacker = await signInWithPassword('leitung')
    const person = event(sessionOf(leitung))
    expect(await call('signOutOthers', person)).toEqual({ ok: true })
    expect(await refusal(() => call('state', attacker))).toEqual([401, 'session_revoked'])
    expect(await call('state', person)).toMatchObject({ status: 'required' })
  })
})

describe('the own session after raising the version itself', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('stays valid when an older copy of its cookie comes back (a late answer), and gets the new version again', async () => {
    const anna = addUser(db, 'anna', 'observer', addEmployee(db, 'Anna'))
    const office = event(sessionOf(anna, { sessionVersion: 0 }))
    const oldCookie = { ...office.session }
    await call('signOutOthers', office)
    const late = event({ ...oldCookie })
    expect(await refusal(() => call('notifications', late))).toBeNull()
    expect(late.session.sessionVersion).toBe(1)
    // A copy of another session (another id) stays signed out.
    expect(await refusal(() => call('notifications', event({ ...oldCookie, id: 'andere' })))).toEqual([401, 'session_revoked'])
  })

  it('ends a copy of the old cookie used more than two minutes later (a stolen one), and one two versions back', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const anna = addUser(db, 'anna', 'observer', addEmployee(db, 'Anna'))
    const office = event(sessionOf(anna, { sessionVersion: 0 }))
    const stolen = { ...office.session }
    await call('signOutOthers', office)
    vi.setSystemTime(Date.now() + 3 * 60_000)
    expect(await refusal(() => call('notifications', event({ ...stolen })))).toEqual([401, 'session_revoked'])
    // The browser itself holds the new version and stays signed in.
    expect(await refusal(() => call('notifications', office))).toBeNull()
    // Raised twice: a copy from before the first raise is no late answer of the second.
    const beforeBoth = { ...office.session, sessionVersion: 0 }
    await call('signOutOthers', office)
    expect(office.session.sessionVersion).toBe(2)
    expect(await refusal(() => call('notifications', event({ ...beforeBoth })))).toEqual([401, 'session_revoked'])
    expect(await refusal(() => call('notifications', event({ ...beforeBoth, sessionVersion: 1 })))).toBeNull()
  })
})

describe('the limit of failed sign-in attempts per address', () => {
  const from = (address: string, password: string, headers: Record<string, string> = {}) =>
    event({}, { username: 'anna', password }, { address, headers })

  it('never counts successful sign-ins: a whole Kita behind one address signs in', async () => {
    addUser(db, 'anna', 'observer', addEmployee(db, 'Anna'))
    for (let attempt = 0; attempt < 30; attempt++) expect(await refusal(() => call('login', from('198.51.100.7', TEST_PASSWORD)))).toBeNull()
    for (let attempt = 0; attempt < 4; attempt++) {
      expect(await refusal(() => call('login', from('198.51.100.7', 'falsch')))).toEqual([401, 'login_invalid'])
    }
    expect(await refusal(() => call('login', from('198.51.100.7', TEST_PASSWORD)))).toBeNull()
  })

  it('refuses an address with 429 after 20 failures within a minute, the code step included', async () => {
    addUser(db, 'anna', 'observer', addEmployee(db, 'Anna'))
    for (let attempt = 0; attempt < 4; attempt++) {
      expect(await refusal(() => call('login', from('198.51.100.8', 'falsch')))).toEqual([401, 'login_invalid'])
    }
    // The account is locked after 5 wrong passwords; the address keeps counting.
    for (let attempt = 4; attempt < 19; attempt++) expect((await refusal(() => call('login', from('198.51.100.8', 'falsch'))))?.[0]).toBe(401)
    const code = event({}, { code: '123456' }, { address: '198.51.100.8' })
    expect(await refusal(() => call('loginCode', code))).toEqual([401, 'login_code_expired'])
    expect(await refusal(() => call('login', from('198.51.100.8', 'falsch')))).toEqual([429, 'login_rate_limited'])
    expect(await refusal(() => call('loginCode', code))).toEqual([429, 'login_rate_limited'])
    expect(await refusal(() => call('login', from('198.51.100.9', 'falsch')))).toEqual([401, 'login_locked'])
  })

  it('ignores X-Forwarded-For without a proxy (NUXT_TRUSTED_PROXY_HOPS=0): a forged one does not help', async () => {
    addUser(db, 'anna', 'observer', addEmployee(db, 'Anna'))
    for (let attempt = 0; attempt < 20; attempt++) {
      await refusal(() => call('login', from('192.168.1.20', 'falsch', { 'x-forwarded-for': `10.0.0.${attempt}` })))
    }
    expect(await refusal(() => call('login', from('192.168.1.20', 'falsch', { 'x-forwarded-for': '10.0.0.99' }))))
      .toEqual([429, 'login_rate_limited'])
  })

  it('behind the proxy (NUXT_TRUSTED_PROXY_HOPS=1) counts the address the proxy added, not what the client put in front', async () => {
    proxyHops = 1
    addUser(db, 'anna', 'observer', addEmployee(db, 'Anna'))
    const caddy = '172.18.0.3'
    for (let attempt = 0; attempt < 20; attempt++) {
      await refusal(() => call('login', from(caddy, 'falsch', { 'x-forwarded-for': `10.0.0.${attempt}, 203.0.113.5` })))
    }
    expect(await refusal(() => call('login', from(caddy, 'falsch', { 'x-forwarded-for': '10.0.0.99, 203.0.113.5' }))))
      .toEqual([429, 'login_rate_limited'])
    // Another client behind the same proxy is not affected.
    expect((await refusal(() => call('login', from(caddy, 'falsch', { 'x-forwarded-for': '203.0.113.6' }))))?.[1]).toBe('login_locked')
  })
})

describe('the Träger\'s own second step', () => {
  it('cannot be reset through the page', async () => {
    const provider = addUser(db, 'traeger', 'provider')
    setUp(provider)
    expect(await refusal(() => call('reset', event(sessionOf(provider), {}, { params: { id: String(provider.id) } })))).toEqual([409, 'own_two_factor'])
  })
})

describe('a page loaded after the session ended', () => {
  it('notes the reason for the login page and clears the cookie', async () => {
    const { notePageActivity } = await import('../../server/utils/auth')
    const leitung = addUser(db, 'leitung', 'admin')
    const old = new Date(Date.now() - 61 * 60_000).toISOString()
    const page = event(sessionOf(leitung, { loggedInAt: old, lastActiveAt: old }))
    await notePageActivity(page as unknown as H3Event)
    expect(page.context.sessionEnded).toBe('session_idle')
    expect(page.cleared).toBe(true)
  })
})
