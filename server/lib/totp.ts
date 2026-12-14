import { createHmac, randomBytes } from 'node:crypto'

/**
 * „Zweiter Anmeldeschritt“: time-based one-time passwords as the authenticator apps (Google Authenticator, Microsoft
 * Authenticator …) make them – RFC 6238 with its defaults: HMAC-SHA-1, 6 digits, 30-second steps. Written here with
 * node:crypto (no package); tests/services/totp.test.ts checks it against the RFC's test vectors.
 */

export const TOTP_DIGITS = 6
export const TOTP_STEP_SECONDS = 30
/** Codes of one step before and after the current one count too (a phone clock a little off, a code typed slowly). */
export const TOTP_WINDOW = 1
/** 20 random bytes (160 bits), as RFC 4226 recommends for HMAC-SHA-1; 32 characters in base32. */
export const TOTP_SECRET_BYTES = 20
/** The name the authenticator app shows above the code („Dienstplan (anna)“). */
export const TOTP_ISSUER = 'Dienstplan'

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

/** RFC 4648 base32 without padding (what the apps expect in otpauth:// links). */
export function base32Encode(bytes: Uint8Array): string {
  let bits = 0
  let value = 0
  let out = ''
  for (const byte of bytes) {
    value = ((value << 8) | byte) & 0xffff
    bits += 8
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(value << (5 - bits)) & 31]
  return out
}

/**
 * Decodes base32 as people type it from the screen: case, spaces, dashes and padding do not matter. Null for any other
 * character.
 */
export function base32Decode(text: string): Buffer | null {
  const clean = text.toUpperCase().replace(/[\s=-]/g, '')
  let bits = 0
  let value = 0
  const out: number[] = []
  for (const char of clean) {
    const index = BASE32_ALPHABET.indexOf(char)
    if (index === -1) return null
    value = ((value << 5) | index) & 0xffff
    bits += 5
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  return Buffer.from(out)
}

/** A new random secret, base32 (32 characters). */
export function newTotpSecret(): string {
  return base32Encode(randomBytes(TOTP_SECRET_BYTES))
}

/** RFC 4226 HOTP of the counter, `digits` long (leading zeros kept); `algorithm` only for the RFC's own vectors. */
export function hotp(key: Uint8Array, counter: number, digits = TOTP_DIGITS, algorithm: 'sha1' | 'sha256' | 'sha512' = 'sha1'): string {
  const message = Buffer.alloc(8)
  message.writeBigUInt64BE(BigInt(counter))
  const hash = createHmac(algorithm, key).update(message).digest()
  const offset = hash[hash.length - 1]! & 0x0f
  const binary = ((hash[offset]! & 0x7f) << 24) | (hash[offset + 1]! << 16) | (hash[offset + 2]! << 8) | hash[offset + 3]!
  return String(binary % 10 ** digits).padStart(digits, '0')
}

/** The 30-second step of a moment (RFC 6238 T, with T0 = 0). */
export function totpStep(now: Date): number {
  return Math.floor(now.getTime() / 1000 / TOTP_STEP_SECONDS)
}

/** The code of the step `now` falls into. */
export function totpCode(secret: string, now: Date): string {
  const key = base32Decode(secret)
  if (!key) throw new Error('invalid TOTP secret')
  return hotp(key, totpStep(now))
}

/** What the person typed, digits only („123 456“ → „123456“); null when it cannot be a code. */
export function normalizeTotpInput(input: string): string | null {
  const digits = input.replace(/[\s-]/g, '')
  return new RegExp(`^\\d{${TOTP_DIGITS}}$`).test(digits) ? digits : null
}

/**
 * Checks a code against the steps around `now` (TOTP_WINDOW) and returns the step it belongs to, or null. A step at or
 * before `lastStep` (the step of the last code used) never counts again: a code seen by someone over the shoulder, or
 * sent twice, is no use a second time. Every candidate is compared, so the time does not tell which step matched.
 */
export function verifyTotp(secret: string, input: string, now: Date, lastStep: number | null = null): number | null {
  const code = normalizeTotpInput(input)
  const key = base32Decode(secret)
  if (code === null || !key || key.length === 0) return null
  const current = totpStep(now)
  let matched: number | null = null
  for (let step = current - TOTP_WINDOW; step <= current + TOTP_WINDOW; step++) {
    const fits = hotp(key, step) === code
    if (fits && (lastStep === null || step > lastStep) && matched === null) matched = step
  }
  return matched
}

/**
 * The link the authenticator app reads from the QR code: otpauth://totp/Dienstplan:<username>?secret=…&issuer=Dienstplan
 * (the parameters the apps assume by default – SHA-1, 6 digits, 30 seconds – are left out, as the apps prefer).
 */
export function otpauthUrl(username: string, secret: string): string {
  const label = `${encodeURIComponent(TOTP_ISSUER)}:${encodeURIComponent(username)}`
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(TOTP_ISSUER)}`
}

/** The secret in groups of four for typing it by hand („ABCD EFGH …“). */
export function groupSecret(secret: string): string {
  return secret.replace(/(.{4})(?=.)/g, '$1 ')
}
