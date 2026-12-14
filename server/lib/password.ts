import { createHmac, randomBytes, scrypt as scryptCallback, scryptSync, timingSafeEqual } from 'node:crypto'
import { ServiceError } from './errors'

/**
 * New passwords (set, changed, reset by the Leitung or the Träger) need at least this many characters; passwords set
 * before the minimum rose from 8 to 12 stay valid (only a new one is checked).
 */
export { MIN_PASSWORD_LENGTH } from '../../shared/domain/loginSecurity'
const KEY_LENGTH = 64

/** scrypt's cost for new password hashes: N = 2^17, r = 8, p = 1 (the OWASP recommendation), about a quarter second. */
export const SCRYPT_LOG_N = 17
/**
 * The tablet PINs keep N = 2^14 (the cost before): a 6-digit PIN is protected by the escalating lock, not by the hash
 * cost, and the tablet's offline queue checks several PINs in one request.
 */
export const PIN_LOG_N = 14
const SCRYPT_R = 8
const SCRYPT_P = 1
/** The hashes from before (Node's default N = 2^14, r = 8, p = 1), written without parameters: `scrypt$<salt>$<hash>`. */
const LEGACY_LOG_N = 14
/** The cost is read from the stored hash, so a crafted value must not make the server compute for minutes. */
const MAX_LOG_N = 20

export type SecretKind = 'password' | 'pin'
export interface ScryptParams { logN: number; r: number; p: number }

const PARAMS: Record<SecretKind, ScryptParams> = {
  password: { logN: SCRYPT_LOG_N, r: SCRYPT_R, p: SCRYPT_P },
  pin: { logN: PIN_LOG_N, r: SCRYPT_R, p: SCRYPT_P },
}

/** scrypt needs 128 · N · r bytes; Node refuses above 32 MiB by default, so the limit is set per call with room to spare. */
function options({ logN, r, p }: ScryptParams) {
  return { N: 2 ** logN, r, p, maxmem: 128 * 2 ** logN * r * 2 }
}

/**
 * How often scrypt ran on the event loop (the fallback below), and the most password-cost computations that ran in the
 * thread pool at once: for the tests, which show the routes never compute on the event loop and never more than
 * HEAVY_SCRYPT.parallel at a time.
 */
export const scryptStats = { sync: 0, heavyPeak: 0 }

function deriveSync(secret: string, salt: Buffer, length: number, params: ScryptParams): Buffer {
  scryptStats.sync++
  return scryptSync(secret, salt, length, options(params))
}

/**
 * A computation with the password cost (N = 2^17 and above) needs 128 MiB of memory. At most `parallel` of them run at
 * once (the thread pool alone would run four: half a GiB during sign-in attempts from many addresses); up to `queue`
 * more wait for their turn, further ones get 503 server_busy at once. Changeable for the tests only.
 */
export const HEAVY_SCRYPT = { parallel: 2, queue: 32 }
let heavyRunning = 0
const heavyWaiting: Array<() => void> = []

async function heavySlot(): Promise<() => void> {
  if (heavyRunning >= HEAVY_SCRYPT.parallel) {
    if (heavyWaiting.length >= HEAVY_SCRYPT.queue) throw new ServiceError(503, 'server_busy')
    // The finishing computation hands its slot over (heavyRunning stays as it is).
    await new Promise<void>(resolve => heavyWaiting.push(resolve))
  }
  else heavyRunning++
  scryptStats.heavyPeak = Math.max(scryptStats.heavyPeak, heavyRunning)
  return () => {
    const next = heavyWaiting.shift()
    if (next) next()
    else heavyRunning--
  }
}

/** scrypt in Node's thread pool: the event loop (every other request, the tablet) goes on meanwhile. */
async function deriveAsync(secret: string, salt: Buffer, length: number, params: ScryptParams): Promise<Buffer> {
  const release = params.logN >= SCRYPT_LOG_N ? await heavySlot() : null
  try {
    return await new Promise((resolve, reject) => {
      scryptCallback(secret, salt, length, options(params), (error, key) => (error ? reject(error) : resolve(key)))
    })
  }
  finally {
    release?.()
  }
}

/**
 * scrypt of any length in the thread pool, in the same queue as the password checks (HEAVY_SCRYPT): the key of the
 * Sicherungs-Passwort (server/services/backupEncryption.ts).
 */
export function scryptInPool(secret: string, salt: Buffer, length: number, params: ScryptParams): Promise<Buffer> {
  return deriveAsync(secret, salt, length, params)
}

function format(params: ScryptParams, salt: Buffer, hash: Buffer): string {
  return `scrypt$ln=${params.logN},r=${params.r},p=${params.p}$${salt.toString('base64')}$${hash.toString('base64')}`
}

/** Salt, hash and parameters of a stored value in either format; null when it is none of them. */
function parse(stored: string): { params: ScryptParams; salt: Buffer; hash: Buffer } | null {
  const parts = stored.split('$')
  if (parts[0] !== 'scrypt') return null
  let params: ScryptParams
  let salt: string | undefined
  let hash: string | undefined
  if (parts.length === 3) {
    params = { logN: LEGACY_LOG_N, r: 8, p: 1 }
    salt = parts[1]
    hash = parts[2]
  }
  else {
    if (parts.length !== 4) return null
    const match = /^ln=(\d+),r=(\d+),p=(\d+)$/.exec(parts[1]!)
    if (!match) return null
    params = { logN: Number(match[1]), r: Number(match[2]), p: Number(match[3]) }
    salt = parts[2]
    hash = parts[3]
  }
  if (!salt || !hash) return null
  if (params.logN < 10 || params.logN > MAX_LOG_N || params.r < 1 || params.r > 32 || params.p < 1 || params.p > 16) return null
  const expected = Buffer.from(hash, 'base64')
  return expected.length === KEY_LENGTH ? { params, salt: Buffer.from(salt, 'base64'), hash: expected } : null
}

// ------------------------------------------------------------------------------------------- prepared off the event loop

/**
 * The services check passwords and PINs synchronously (inside their transactions). So that scrypt does not block the
 * event loop, the routes first run the same computation in the thread pool (prepareVerify, prepareHash); the
 * synchronous functions then take its result once instead of computing it again. Without a prepared result (the tests,
 * the start of the server) they compute it themselves. The results are kept for PREPARED_SECONDS under an HMAC of the
 * input with a key that exists only in this process (a copy of the memory does not allow guessing the secrets at the
 * speed of SHA-256); results nobody took (a wrong current password, a locked PIN) are removed when they are due.
 */
const PREPARED_SECONDS = 60
const PREPARED_MAX = 1000
const prepared = new Map<string, { at: number; value: boolean | string }>()
const PREPARED_KEY = randomBytes(32)
let sweepTimer: ReturnType<typeof setTimeout> | null = null

function keyOf(...parts: string[]): string {
  return createHmac('sha256', PREPARED_KEY).update(parts.join('\0')).digest('base64')
}

/** Removes the results older than PREPARED_SECONDS (oldest first, so the loop stops at the first fresh one). */
function sweep(now: number = Date.now()) {
  for (const [key, entry] of prepared) {
    if (now - entry.at <= PREPARED_SECONDS * 1000) break
    prepared.delete(key)
  }
}

/** Sweeps once the oldest result is due; never keeps the process alive. */
function scheduleSweep() {
  if (sweepTimer || !prepared.size) return
  sweepTimer = setTimeout(() => {
    sweepTimer = null
    sweep()
    scheduleSweep()
  }, PREPARED_SECONDS * 1000 + 1000)
  sweepTimer.unref?.()
}

function remember(key: string, value: boolean | string) {
  const now = Date.now()
  sweep(now)
  while (prepared.size >= PREPARED_MAX) prepared.delete(prepared.keys().next().value!)
  // A key set again moves to the end, so the map stays in the order of `at`.
  prepared.delete(key)
  prepared.set(key, { at: now, value })
  scheduleSweep()
}

function take(key: string): boolean | string | undefined {
  sweep()
  const entry = prepared.get(key)
  if (!entry) return undefined
  prepared.delete(key)
  return entry.value
}

/** How many prepared results are kept (for the tests). */
export function preparedCount(): number {
  return prepared.size
}

/** Checks `secret` against `stored` in the thread pool and keeps the result for verifyPassword; returns it as well. */
export async function prepareVerify(secret: string, stored: string): Promise<boolean> {
  const parsed = parse(stored)
  if (!parsed) return false
  const actual = await deriveAsync(secret, parsed.salt, KEY_LENGTH, parsed.params)
  const ok = timingSafeEqual(actual, parsed.hash)
  remember(keyOf('verify', stored, secret), ok)
  return ok
}

/** Hashes `secret` in the thread pool and keeps the hash for the next hashPassword / hashPin of the same secret. */
export async function prepareHash(secret: string, kind: SecretKind = 'password'): Promise<void> {
  const salt = randomBytes(16)
  const params = PARAMS[kind]
  remember(keyOf('hash', kind, secret), format(params, salt, await deriveAsync(secret, salt, KEY_LENGTH, params)))
}

function hashOf(secret: string, kind: SecretKind): string {
  const ready = take(keyOf('hash', kind, secret))
  if (typeof ready === 'string') return ready
  const params = PARAMS[kind]
  const salt = randomBytes(16)
  return format(params, salt, deriveSync(secret, salt, KEY_LENGTH, params))
}

/**
 * Hashes a password: `scrypt$ln=17,r=8,p=1$<salt>$<hash>` (base64, 16-byte salt, 64-byte key). The parameters travel
 * with the hash, so older hashes keep working after the cost rises (verifyPassword, needsRehash).
 */
export function hashPassword(password: string): string {
  return hashOf(password, 'password')
}

/** Hashes a tablet PIN with the PIN's cost (PIN_LOG_N). */
export function hashPin(pin: string): string {
  return hashOf(pin, 'pin')
}

/** Checks a password or a PIN against its stored hash (whatever its parameters). */
export function verifyPassword(password: string, stored: string): boolean {
  const ready = take(keyOf('verify', stored, password))
  if (typeof ready === 'boolean') return ready
  const parsed = parse(stored)
  if (!parsed) return false
  return timingSafeEqual(deriveSync(password, parsed.salt, KEY_LENGTH, parsed.params), parsed.hash)
}

/** Whether a stored password hash has other parameters than today's (then it is replaced after the next right one). */
export function needsRehash(stored: string, kind: SecretKind = 'password'): boolean {
  const parsed = parse(stored)
  const want = PARAMS[kind]
  return !parsed || parsed.params.logN !== want.logN || parsed.params.r !== want.r || parsed.params.p !== want.p
}

let dummyHash: string | undefined
let dummyMaking: Promise<string> | undefined

/**
 * A password hash nobody knows the password of, made once (in the thread pool when a route asks first). Requests that
 * come while it is being made wait for the same one, so they prepare against the hash verifyDummyPassword then uses.
 */
function preparedDummy(): Promise<string> {
  if (dummyHash) return Promise.resolve(dummyHash)
  dummyMaking ??= (async () => {
    const salt = randomBytes(16)
    const params = PARAMS.password
    const made = format(params, salt, await deriveAsync(randomBytes(16).toString('base64'), salt, KEY_LENGTH, params))
    dummyHash ??= made
    return dummyHash
  })().finally(() => {
    dummyMaking = undefined
  })
  return dummyMaking
}

/** Prepares verifyDummyPassword for `password` (see prepareVerify). */
export async function prepareDummyVerify(password: string): Promise<void> {
  await prepareVerify(password, await preparedDummy())
}

/**
 * The same work as checking a real password, for a user name no account has, a deactivated or a locked account: the
 * answer then takes as long as for a wrong password, so its time does not tell whether the name exists. Always false.
 */
export function verifyDummyPassword(password: string): false {
  dummyHash ??= hashPassword(randomBytes(16).toString('base64'))
  verifyPassword(password, dummyHash)
  return false
}
