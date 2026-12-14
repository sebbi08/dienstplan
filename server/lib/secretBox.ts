import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'

/**
 * Encryption at rest for the secrets of the „Zweiter Anmeldeschritt“ (users.totp_secret): AES-256-GCM with a key derived
 * (HKDF-SHA-256) from the server's NUXT_APP_SECRET, the secret the session cookies are sealed with. A copy of the
 * database or of a backup alone then holds no usable secret. Without NUXT_APP_SECRET a fixed development key is used –
 * only in development and the tests: in production (NODE_ENV=production, as the Docker image sets it) the server
 * refuses to start without it (assertSecretConfigured, server/plugins/database.ts).
 *
 * Changing NUXT_APP_SECRET makes the stored secrets unreadable: every account then signs in with a
 * Wiederherstellungs-Code once and sets the step up again, or the Träger resets it (docs/BETRIEB.md).
 */

const PREFIX = 'v1'
const DEV_SECRET = 'dienstplan-development-only-secret'

/** The configured secret, or null without one. */
function configuredSecret(env: NodeJS.ProcessEnv): string | null {
  return env.NUXT_APP_SECRET || env.NUXT_SESSION_PASSWORD || null
}

/**
 * At the server's start: in production a missing NUXT_APP_SECRET is an error, so the secrets of the second step are never
 * sealed with the development key, which is in the public source.
 */
export function assertSecretConfigured(env: NodeJS.ProcessEnv = process.env): void {
  if (env.NODE_ENV === 'production' && !configuredSecret(env)) {
    throw new Error('NUXT_APP_SECRET is not set. The server does not start without it (docs/BETRIEB.md, section 2).')
  }
}

function key(): Buffer {
  assertSecretConfigured()
  const secret = configuredSecret(process.env) ?? DEV_SECRET
  return Buffer.from(hkdfSync('sha256', secret, 'dienstplan', 'two-factor-secret-v1', 32))
}

/** `v1:<iv>:<tag>:<ciphertext>` (base64url). */
export function sealSecret(plain: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key(), iv)
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return [PREFIX, iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), data.toString('base64url')].join(':')
}

/** The plain secret; null when the value is damaged or was sealed with another key (NUXT_APP_SECRET changed). */
export function openSecret(sealed: string): string | null {
  const [prefix, iv, tag, data] = sealed.split(':')
  if (prefix !== PREFIX || !iv || !tag || data === undefined) return null
  try {
    const decipher = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'))
    decipher.setAuthTag(Buffer.from(tag, 'base64url'))
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8')
  }
  catch {
    return null
  }
}
