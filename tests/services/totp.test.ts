import { describe, expect, it } from 'vitest'
import {
  base32Decode, base32Encode, groupSecret, hotp, newTotpSecret, normalizeTotpInput, otpauthUrl, totpCode, totpStep, verifyTotp,
} from '../../server/lib/totp'

/** „Zweiter Anmeldeschritt“: base32, HOTP and TOTP against the RFCs' own test vectors (server/lib/totp.ts). */

describe('base32 (RFC 4648, section 10, without padding)', () => {
  const vectors: [string, string][] = [
    ['', ''], ['f', 'MY'], ['fo', 'MZXQ'], ['foo', 'MZXW6'], ['foob', 'MZXW6YQ'], ['fooba', 'MZXW6YTB'], ['foobar', 'MZXW6YTBOI'],
  ]
  it.each(vectors)('encodes %j as %s and back', (plain, encoded) => {
    expect(base32Encode(Buffer.from(plain))).toBe(encoded)
    expect(base32Decode(encoded)!.toString()).toBe(plain)
  })

  it('reads what people type: lower case, spaces, dashes and padding', () => {
    expect(base32Decode('mzxw 6ytb-oi======')!.toString()).toBe('foobar')
  })

  it('refuses characters outside the alphabet', () => {
    expect(base32Decode('MZXW1')).toBeNull()
    expect(base32Decode('MZXW8')).toBeNull()
  })

  it('round-trips random secrets of 20 bytes as 32 characters', () => {
    for (let i = 0; i < 20; i++) {
      const secret = newTotpSecret()
      expect(secret).toMatch(/^[A-Z2-7]{32}$/)
      expect(base32Encode(base32Decode(secret)!)).toBe(secret)
    }
    expect(newTotpSecret()).not.toBe(newTotpSecret())
  })
})

describe('HOTP (RFC 4226, appendix D)', () => {
  const key = Buffer.from('12345678901234567890')
  const expected = ['755224', '287082', '359152', '969429', '338314', '254676', '287922', '162583', '399871', '520489']
  it('gives the RFC values for the counters 0 to 9', () => {
    expect(expected.map((_, counter) => hotp(key, counter))).toEqual(expected)
  })
})

describe('TOTP (RFC 6238, appendix B)', () => {
  const keys = {
    sha1: Buffer.from('12345678901234567890'),
    sha256: Buffer.from('12345678901234567890123456789012'),
    sha512: Buffer.from('1234567890123456789012345678901234567890123456789012345678901234'),
  }
  const vectors: [number, string, string, string][] = [
    [59, '94287082', '46119246', '90693936'],
    [1111111109, '07081804', '68084774', '25091201'],
    [1111111111, '14050471', '67062674', '99943326'],
    [1234567890, '89005924', '91819424', '93441116'],
    [2000000000, '69279037', '90698825', '38618901'],
    [20000000000, '65353130', '77737706', '47863826'],
  ]
  it.each(vectors)('at %i s gives %s (SHA-1), %s (SHA-256), %s (SHA-512)', (seconds, sha1, sha256, sha512) => {
    const step = totpStep(new Date(seconds * 1000))
    expect(hotp(keys.sha1, step, 8)).toBe(sha1)
    expect(hotp(keys.sha256, step, 8, 'sha256')).toBe(sha256)
    expect(hotp(keys.sha512, step, 8, 'sha512')).toBe(sha512)
  })

  it('makes the 6-digit codes of the apps from a base32 secret (the last six digits of the SHA-1 vectors)', () => {
    const secret = base32Encode(keys.sha1)
    expect(totpCode(secret, new Date(59_000))).toBe('287082')
    expect(totpCode(secret, new Date(1111111109_000))).toBe('081804')
  })
})

describe('verifyTotp', () => {
  const secret = base32Encode(Buffer.from('12345678901234567890'))
  const now = new Date(1111111109_000)
  const step = totpStep(now)
  const codeAt = (offset: number) => totpCode(secret, new Date(now.getTime() + offset * 30_000))

  it('accepts the current code and the ones of one step before and after, and returns the step', () => {
    expect(verifyTotp(secret, codeAt(0), now)).toBe(step)
    expect(verifyTotp(secret, codeAt(-1), now)).toBe(step - 1)
    expect(verifyTotp(secret, codeAt(1), now)).toBe(step + 1)
  })

  it('refuses codes two steps away, wrong codes and anything that is no 6-digit code', () => {
    expect(verifyTotp(secret, codeAt(-2), now)).toBeNull()
    expect(verifyTotp(secret, codeAt(2), now)).toBeNull()
    const wrong = String((Number(codeAt(0)) + 1) % 1_000_000).padStart(6, '0')
    expect([codeAt(-1), codeAt(1)]).not.toContain(wrong)
    expect(verifyTotp(secret, wrong, now)).toBeNull()
    expect(verifyTotp(secret, '12345', now)).toBeNull()
    expect(verifyTotp(secret, 'abcdef', now)).toBeNull()
    expect(verifyTotp('not base32 !', codeAt(0), now)).toBeNull()
  })

  it('never accepts a step at or before the last one used (no second use of a code)', () => {
    expect(verifyTotp(secret, codeAt(0), now, step)).toBeNull()
    expect(verifyTotp(secret, codeAt(-1), now, step)).toBeNull()
    expect(verifyTotp(secret, codeAt(1), now, step)).toBe(step + 1)
    expect(verifyTotp(secret, codeAt(0), now, step - 1)).toBe(step)
  })

  it('takes the code as people type it', () => {
    const code = codeAt(0)
    expect(verifyTotp(secret, `${code.slice(0, 3)} ${code.slice(3)}`, now)).toBe(step)
    expect(normalizeTotpInput(' 123-456 ')).toBe('123456')
    expect(normalizeTotpInput('1234567')).toBeNull()
  })
})

describe('the link for the app', () => {
  it('names the issuer and the user name and carries the secret', () => {
    expect(otpauthUrl('anna', 'JBSWY3DPEHPK3PXP')).toBe('otpauth://totp/Dienstplan:anna?secret=JBSWY3DPEHPK3PXP&issuer=Dienstplan')
    expect(otpauthUrl('anna müller', 'AB')).toBe('otpauth://totp/Dienstplan:anna%20m%C3%BCller?secret=AB&issuer=Dienstplan')
  })

  it('groups the secret by four for typing', () => {
    expect(groupSecret('JBSWY3DPEHPK3PXP')).toBe('JBSW Y3DP EHPK 3PXP')
    expect(groupSecret('ABCDE')).toBe('ABCD E')
  })
})
