import { createHash, randomBytes, scrypt as scryptCallback, scryptSync, timingSafeEqual } from 'node:crypto'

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
interface ScryptParams { logN: number; r: number; p: number }

const PARAMS: Record<SecretKind, ScryptParams> = {
  password: { logN: SCRYPT_LOG_N, r: SCRYPT_R, p: SCRYPT_P },
  pin: { logN: PIN_LOG_N, r: SCRYPT_R, p: SCRYPT_P },
}

/** scrypt needs 128 · N · r bytes; Node refuses above 32 MiB by default, so the limit is set per call with room to spare. */
function options({ logN, r, p }: ScryptParams) {
  return { N: 2 ** logN, r, p, maxmem: 128 * 2 ** logN * r * 2 }
}

/** How often scrypt ran on the event loop (the fallback below): for the tests, which show the routes never do. */
export const scryptStats = { sync: 0 }

function deriveSync(secret: string, salt: Buffer, length: number, params: ScryptParams): Buffer {
  scryptStats.sync++
  return scryptSync(secret, salt, length, options(params))
}

/** scrypt in Node's thread pool: the event loop (every other request, the tablet) goes on meanwhile. */
function deriveAsync(secret: string, salt: Buffer, length: number, params: ScryptParams): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(secret, salt, length, options(params), (error, key) => (error ? reject(error) : resolve(key)))
  })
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
 * the start of the server) they compute it themselves. The results are kept under a hash of the input, for a short time.
 */
const PREPARED_SECONDS = 60
const PREPARED_MAX = 1000
const prepared = new Map<string, { at: number; value: boolean | string }>()

function keyOf(...parts: string[]): string {
  return createHash('sha256').update(parts.join('\0')).digest('base64')
}

function remember(key: string, value: boolean | string) {
  const now = Date.now()
  for (const [old, entry] of prepared) {
    if (now - entry.at <= PREPARED_SECONDS * 1000 && prepared.size < PREPARED_MAX) break
    prepared.delete(old)
  }
  prepared.set(key, { at: now, value })
}

function take(key: string): boolean | string | undefined {
  const entry = prepared.get(key)
  if (!entry) return undefined
  prepared.delete(key)
  return Date.now() - entry.at <= PREPARED_SECONDS * 1000 ? entry.value : undefined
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

/** A password hash nobody knows the password of, made once (in the thread pool when a route asks first). */
async function preparedDummy(): Promise<string> {
  if (!dummyHash) {
    const salt = randomBytes(16)
    const params = PARAMS.password
    dummyHash = format(params, salt, await deriveAsync(randomBytes(16).toString('base64'), salt, KEY_LENGTH, params))
  }
  return dummyHash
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
