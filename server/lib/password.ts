import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'

/**
 * New passwords (set, changed, reset by the Leitung or the Träger) need at least this many characters; passwords set
 * before the minimum rose from 8 to 12 stay valid (only a new one is checked).
 */
export const MIN_PASSWORD_LENGTH = 12
const KEY_LENGTH = 64

/** scrypt's cost for new hashes: N = 2^17, r = 8, p = 1 (the OWASP recommendation), about a quarter second per hash. */
export const SCRYPT_LOG_N = 17
const SCRYPT_R = 8
const SCRYPT_P = 1
/** The hashes from before (Node's default N = 2^14, r = 8, p = 1), written without parameters: `scrypt$<salt>$<hash>`. */
const LEGACY_LOG_N = 14
/** The cost is read from the stored hash, so a crafted value must not make the server compute for minutes. */
const MAX_LOG_N = 20

interface ScryptParams { logN: number; r: number; p: number }

/** scrypt needs 128 · N · r bytes; Node refuses above 32 MiB by default, so the limit is set per call with room to spare. */
function maxmem({ logN, r }: ScryptParams): number {
  return 128 * 2 ** logN * r * 2
}

function scrypt(secret: string, salt: Buffer, length: number, params: ScryptParams): Buffer {
  return scryptSync(secret, salt, length, { N: 2 ** params.logN, r: params.r, p: params.p, maxmem: maxmem(params) })
}

/**
 * Hashes a password or a PIN: `scrypt$ln=17,r=8,p=1$<salt>$<hash>` (base64, 16-byte salt, 64-byte key). The parameters
 * travel with the hash, so older hashes keep working after the cost rises (verifyPassword, needsRehash).
 */
export function hashPassword(password: string): string {
  const params = { logN: SCRYPT_LOG_N, r: SCRYPT_R, p: SCRYPT_P }
  const salt = randomBytes(16)
  const hash = scrypt(password, salt, KEY_LENGTH, params)
  return `scrypt$ln=${params.logN},r=${params.r},p=${params.p}$${salt.toString('base64')}$${hash.toString('base64')}`
}

/** Salt, hash and parameters of a stored value in either format; null when it is none of them. */
function parse(stored: string): { params: ScryptParams; salt: string; hash: string } | null {
  const parts = stored.split('$')
  if (parts[0] !== 'scrypt') return null
  if (parts.length === 3) {
    const [, salt, hash] = parts
    return salt && hash ? { params: { logN: LEGACY_LOG_N, r: 8, p: 1 }, salt, hash } : null
  }
  if (parts.length !== 4) return null
  const match = /^ln=(\d+),r=(\d+),p=(\d+)$/.exec(parts[1]!)
  const salt = parts[2]
  const hash = parts[3]
  if (!match || !salt || !hash) return null
  const params = { logN: Number(match[1]), r: Number(match[2]), p: Number(match[3]) }
  if (params.logN < 10 || params.logN > MAX_LOG_N || params.r < 1 || params.r > 32 || params.p < 1 || params.p > 16) return null
  return { params, salt, hash }
}

export function verifyPassword(password: string, stored: string): boolean {
  const parsed = parse(stored)
  if (!parsed) return false
  const expected = Buffer.from(parsed.hash, 'base64')
  if (expected.length !== KEY_LENGTH) return false
  const actual = scrypt(password, Buffer.from(parsed.salt, 'base64'), expected.length, parsed.params)
  return timingSafeEqual(actual, expected)
}

/** Whether a stored hash was made with less than today's cost (then it is replaced after the next right password). */
export function needsRehash(stored: string): boolean {
  const parsed = parse(stored)
  return !parsed || parsed.params.logN < SCRYPT_LOG_N || parsed.params.r !== SCRYPT_R || parsed.params.p !== SCRYPT_P
}

let dummyHash: string | undefined

/**
 * The same work as checking a real password, for a user name no account has (or a deactivated account): the answer
 * then takes as long as for a wrong password, so its time does not tell whether the name exists. Always false.
 */
export function verifyDummyPassword(password: string): false {
  dummyHash ??= hashPassword(randomBytes(16).toString('base64'))
  verifyPassword(password, dummyHash)
  return false
}
