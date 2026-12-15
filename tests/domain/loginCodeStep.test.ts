import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * The login page opens the code step only for the answer `{ twoFactor: true }`. A successful sign-in answers with the
 * account, whose `twoFactor` is its status ('off', 'due', 'on', 'required'): a non-empty string that a plain truthiness
 * check took for „code follows“, so every sign-in showed the code page although the server had signed the person in.
 */
describe('the login page', () => {
  it('opens the code step only when the server answers twoFactor: true', () => {
    const source = readFileSync('app/pages/login.vue', 'utf8').replace(/\r\n/g, '\n')
    expect(source).toContain('if (result.twoFactor === true) {')
    expect(source).not.toMatch(/if \(result\.twoFactor\) \{/)
  })
})
