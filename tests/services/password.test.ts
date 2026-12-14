import { randomBytes, scryptSync } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { hashPassword, MIN_PASSWORD_LENGTH, needsRehash, verifyDummyPassword, verifyPassword } from '../../server/lib/password'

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
