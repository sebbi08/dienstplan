import { randomBytes, scryptSync } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  hashPassword, hashPin, HEAVY_SCRYPT, MIN_PASSWORD_LENGTH, needsRehash, prepareDummyVerify, prepareHash, prepareVerify, scryptStats,
  verifyDummyPassword, verifyPassword,
} from '../../server/lib/password'

/** A hash as the app wrote it before the cost rose: Node's default scrypt (N = 2^14), no parameters in the text. */
function legacyHash(password: string): string {
  const salt = randomBytes(16)
  return `scrypt$${salt.toString('base64')}$${scryptSync(password, salt, 64).toString('base64')}`
}

describe('password hashing', () => {
  it('verifies the right password and rejects others', () => {
    const hash = hashPassword('correct horse')
    expect(hash.startsWith('scrypt$')).toBe(true)
    expect(verifyPassword('correct horse', hash)).toBe(true)
    expect(verifyPassword('wrong horse', hash)).toBe(false)
    expect(verifyPassword('correct horse', 'garbage')).toBe(false)
  })
  it('rejects stored hashes that do not decode to the full key length', () => {
    expect(verifyPassword('anything', 'scrypt$AA==$=')).toBe(false)
    expect(verifyPassword('anything', 'scrypt$ln=17,r=8,p=1$AA==$=')).toBe(false)
  })
  it('salts every hash', () => {
    expect(hashPassword('same')).not.toBe(hashPassword('same'))
  })
})

describe('scrypt cost (N = 2^17) and older hashes', () => {
  it('writes the parameters into new hashes', () => {
    expect(hashPassword('x')).toMatch(/^scrypt\$ln=17,r=8,p=1\$[^$]+\$[^$]+$/)
  })

  it('still verifies the hashes written before (N = 2^14 without parameters) and marks them for a new hash', () => {
    const old = legacyHash('altes Passwort')
    expect(verifyPassword('altes Passwort', old)).toBe(true)
    expect(verifyPassword('anderes Passwort', old)).toBe(false)
    expect(needsRehash(old)).toBe(true)
    expect(needsRehash(hashPassword('neu'))).toBe(false)
  })

  it('refuses parameters out of range instead of computing with them', () => {
    const salt = randomBytes(16).toString('base64')
    const hash = randomBytes(64).toString('base64')
    expect(verifyPassword('x', `scrypt$ln=30,r=8,p=1$${salt}$${hash}`)).toBe(false)
    expect(verifyPassword('x', `scrypt$ln=17,r=0,p=1$${salt}$${hash}`)).toBe(false)
    expect(verifyPassword('x', `scrypt$n=17$${salt}$${hash}`)).toBe(false)
    expect(needsRehash('garbage')).toBe(true)
  })
})

describe('the dummy check for unknown user names', () => {
  it('always says no, and costs about as much as a real check', () => {
    verifyDummyPassword('warm-up')
    const real = hashPassword('richtig')
    let start = performance.now()
    verifyPassword('falsch', real)
    const realMs = performance.now() - start
    start = performance.now()
    expect(verifyDummyPassword('falsch')).toBe(false)
    const dummyMs = performance.now() - start
    expect(dummyMs).toBeGreaterThan(realMs / 3)
  })
})

describe('the minimum length', () => {
  it('is 12 characters', () => {
    expect(MIN_PASSWORD_LENGTH).toBe(12)
  })
})

describe('scrypt off the event loop', () => {
  it('runs the prepared check in the thread pool: other work goes on meanwhile', async () => {
    const stored = hashPassword('richtiges Passwort')
    let ticks = 0
    const timer = setInterval(() => ticks++, 1)
    try {
      expect(await prepareVerify('richtiges Passwort', stored)).toBe(true)
    }
    finally {
      clearInterval(timer)
    }
    // A quarter second of scrypt: a blocked event loop would not have run the timer in between.
    expect(ticks).toBeGreaterThan(5)
  })

  it('lets the synchronous check take the prepared result once, without computing again', async () => {
    const stored = hashPassword('richtiges Passwort')
    await prepareVerify('richtiges Passwort', stored)
    await prepareVerify('falsches Passwort', stored)
    const before = scryptStats.sync
    expect(verifyPassword('richtiges Passwort', stored)).toBe(true)
    expect(verifyPassword('falsches Passwort', stored)).toBe(false)
    expect(scryptStats.sync).toBe(before)
    // Taken once: the next check computes again (and still gives the right answer).
    expect(verifyPassword('richtiges Passwort', stored)).toBe(true)
    expect(scryptStats.sync).toBe(before + 1)
  })

  it('lets hashPassword and hashPin take a prepared hash of the same secret, and verifyDummyPassword its check', async () => {
    await prepareHash('neues Passwort 12')
    await prepareHash('482913', 'pin')
    await prepareDummyVerify('irgendwas')
    const before = scryptStats.sync
    const hash = hashPassword('neues Passwort 12')
    const pin = hashPin('482913')
    expect(verifyDummyPassword('irgendwas')).toBe(false)
    expect(scryptStats.sync).toBe(before)
    expect(hash).toMatch(/^scrypt\$ln=17,/)
    expect(pin).toMatch(/^scrypt\$ln=14,/)
    expect(verifyPassword('neues Passwort 12', hash)).toBe(true)
    expect(verifyPassword('482913', pin)).toBe(true)
  })

  it('runs at most two checks of the password cost at once and turns more than the queue away with 503', async () => {
    scryptStats.heavyPeak = 0
    await Promise.all(Array.from({ length: 5 }, (_, index) => prepareHash(`Passwort Nummer ${index}`)))
    expect(scryptStats.heavyPeak).toBe(2)
    // The PIN cost (16 MiB) is not limited.
    scryptStats.heavyPeak = 0
    await Promise.all(Array.from({ length: 5 }, (_, index) => prepareHash(`48291${index}`, 'pin')))
    expect(scryptStats.heavyPeak).toBe(0)
    HEAVY_SCRYPT.queue = 1
    try {
      const results = await Promise.allSettled(Array.from({ length: 4 }, (_, index) => prepareHash(`Passwort Nummer ${index}`)))
      expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(3)
      const refused = results.find(result => result.status === 'rejected') as PromiseRejectedResult
      expect(refused.reason).toMatchObject({ statusCode: 503, code: 'server_busy' })
    }
    finally {
      HEAVY_SCRYPT.queue = 32
    }
    // The slots are all given back.
    scryptStats.heavyPeak = 0
    await Promise.all([prepareHash('noch ein Passwort 1'), prepareHash('noch ein Passwort 2')])
    expect(scryptStats.heavyPeak).toBe(2)
  })
})

describe('the prepared results', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.resetModules()
  })

  it('make the dummy hash once for requests that come at the same time', async () => {
    vi.resetModules()
    const fresh = await import('../../server/lib/password')
    await Promise.all([fresh.prepareDummyVerify('erster Name'), fresh.prepareDummyVerify('zweiter Name')])
    expect(fresh.verifyDummyPassword('erster Name')).toBe(false)
    expect(fresh.verifyDummyPassword('zweiter Name')).toBe(false)
    expect(fresh.scryptStats.sync).toBe(0)
  })

  it('are removed when nobody takes them within a minute, also without further sign-ins', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    vi.resetModules()
    const fresh = await import('../../server/lib/password')
    const stored = hashPassword('richtiges Passwort')
    await fresh.prepareVerify('richtiges Passwort', stored)
    await fresh.prepareHash('ein neues Passwort')
    expect(fresh.preparedCount()).toBe(2)
    vi.advanceTimersByTime(30_000)
    expect(fresh.preparedCount()).toBe(2)
    vi.advanceTimersByTime(32_000)
    expect(fresh.preparedCount()).toBe(0)
    // Too late to be taken: the check computes again (and still gives the right answer).
    expect(fresh.verifyPassword('richtiges Passwort', stored)).toBe(true)
    expect(fresh.scryptStats.sync).toBe(1)
  })
})
