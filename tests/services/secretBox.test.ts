import { afterEach, describe, expect, it } from 'vitest'
import { openSecret, sealSecret } from '../../server/lib/secretBox'

/** The TOTP secrets are stored encrypted with a key from NUXT_APP_SECRET (server/lib/secretBox.ts). */
describe('secretBox', () => {
  const before = process.env.NUXT_APP_SECRET
  afterEach(() => {
    if (before === undefined) delete process.env.NUXT_APP_SECRET
    else process.env.NUXT_APP_SECRET = before
  })

  it('opens what it sealed, and never stores the plain text', () => {
    process.env.NUXT_APP_SECRET = 'a-secret-of-the-server-at-least-32-chars'
    const sealed = sealSecret('JBSWY3DPEHPK3PXP')
    expect(sealed).not.toContain('JBSWY3DPEHPK3PXP')
    expect(sealed.startsWith('v1:')).toBe(true)
    expect(openSecret(sealed)).toBe('JBSWY3DPEHPK3PXP')
    expect(sealSecret('JBSWY3DPEHPK3PXP')).not.toBe(sealed)
  })

  it('cannot open a value sealed with another NUXT_APP_SECRET, nor a damaged one', () => {
    process.env.NUXT_APP_SECRET = 'first-secret-of-the-server-at-least-32'
    const sealed = sealSecret('JBSWY3DPEHPK3PXP')
    process.env.NUXT_APP_SECRET = 'other-secret-of-the-server-at-least-32'
    expect(openSecret(sealed)).toBeNull()
    process.env.NUXT_APP_SECRET = 'first-secret-of-the-server-at-least-32'
    const parts = sealed.split(':')
    expect(openSecret([parts[0], parts[1], parts[2], `${parts[3]}x`].join(':'))).toBeNull()
    expect(openSecret('JBSWY3DPEHPK3PXP')).toBeNull()
  })
})
