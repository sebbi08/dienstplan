import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  ACTIVITY_WRITE_SECONDS, BACKGROUND_HEADERS, IDLE_LOGOUT_MINUTES, idleDeadline, MIN_PASSWORD_LENGTH, SESSION_END_CODES,
} from '../../shared/domain/loginSecurity'
import { de } from '~/locales/de'

const minute = 60_000
const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

describe('the warning before the sign-out after inactivity', () => {
  const at = Date.parse('2026-12-14T09:00:00.000Z')

  it('counts from the later of the session\'s activity and this page\'s last request, a write interval earlier', () => {
    expect(idleDeadline('2026-12-14T09:00:00.000Z', at - 30 * minute)).toBe(at + IDLE_LOGOUT_MINUTES * minute)
    expect(idleDeadline('2026-12-14T08:00:00.000Z', at)).toBe(at - ACTIVITY_WRITE_SECONDS * 1000 + IDLE_LOGOUT_MINUTES * minute)
    // Without a stored time (an old session) only the requests count.
    expect(idleDeadline(undefined, at)).toBe(at - ACTIVITY_WRITE_SECONDS * 1000 + IDLE_LOGOUT_MINUTES * minute)
    expect(idleDeadline('kaputt', at)).toBe(at - ACTIVITY_WRITE_SECONDS * 1000 + IDLE_LOGOUT_MINUTES * minute)
  })
})

describe('the pages of the stronger sign-in', () => {
  it('has a notice on the login page for every end of a session the server reports', () => {
    for (const code of SESSION_END_CODES) {
      expect(de.login.ended[code], code).toBeTruthy()
      expect(de.errors[code], code).toBeTruthy()
    }
    expect(de.login.ended.session_idle).toBe('Du wurdest nach 60 Minuten ohne Aktivität abgemeldet.')
  })

  it('says the password needs 12 characters wherever a new one is typed', () => {
    expect(de.errors.password_too_short).toContain('12 Zeichen')
    expect(de.password.next).toContain('12 Zeichen')
    expect(de.users.password).toContain('12 Zeichen')
    expect(de.users.newPassword).toContain('12 Zeichen')
    expect(MIN_PASSWORD_LENGTH).toBe(12)
  })

  it('lets the browser check the 12 characters in every field for a new password', () => {
    const files = ['app/components/employees/AccessSection.vue', 'app/pages/admin/users/index.vue', 'app/pages/account/password.vue']
    for (const file of files) {
      const fields = read(file).match(/<UInput[^>]*autocomplete="new-password"[^>]*>/g) ?? []
      expect(fields.length, file).toBeGreaterThan(0)
      for (const field of fields) expect(field, file).toContain(':minlength="MIN_PASSWORD_LENGTH"')
      expect(read(file), file).not.toMatch(/minlength="8"/)
    }
  })

  it('has a German text for every refusal of the sign-in and the setup', () => {
    for (const code of ['login_code_invalid', 'login_code_expired', 'two_factor_setup_required', 'two_factor_no_setup',
      'two_factor_on', 'two_factor_off', 'code_invalid', 'login_locked_hour', 'login_locked_day', 'login_rate_limited',
      'own_two_factor', 'server_busy'] as const) expect(de.errors[code], code).toBeTruthy()
    expect(de.twoFactor.lostPhoneProvider).toContain('einen anderen Träger-Zugang oder den Betreiber')
    expect(de.twoFactor.banner('28.12.2026')).toBe('Bitte richte bis 28.12.2026 den zweiten Anmeldeschritt ein.')
    expect(de.twoFactor.written).toBe('Ich habe die Codes aufgeschrieben.')
    expect(de.twoFactor.signOutOthers).toBe('Auf allen anderen Geräten abmelden')
    expect(de.idle.stay).toBe('Angemeldet bleiben')
  })

  it('marks the requests a page makes by itself as background requests', () => {
    expect(BACKGROUND_HEADERS).toEqual({ 'x-background': '1' })
    const polls: Record<string, string> = {
      'app/pages/terminal.vue': `'/api/terminal/status', {`,
      'app/components/terminal/TabletUnlockBar.vue': `'/api/terminal/children/status', { headers: BACKGROUND_HEADERS }`,
      'app/composables/useChildRights.ts': `'/api/terminal/children/status', { headers: BACKGROUND_HEADERS }`,
      'app/pages/children/today.vue': `'/api/terminal/children/counts', {`,
    }
    for (const [file, call] of Object.entries(polls)) {
      const source = read(file)
      expect(source, file).toContain(call)
      expect(source, file).toContain('headers: BACKGROUND_HEADERS')
    }
  })

  it('sends a session that the server ended to the login page with the reason', () => {
    const plugin = read('app/plugins/sessionEnd.client.ts')
    expect(plugin).toContain('SESSION_END_CODES.includes')
    expect(plugin).toContain(`query: { ende: code }`)
    expect(read('app/pages/login.vue')).toContain('route.query.ende')
    // Also after a full page load: the page request noted it (server/middleware/pageActivity.ts).
    expect(read('app/middleware/auth.global.ts')).toContain('context.sessionEnded')
    // Only what the server counts is activity for the warning (not the handbook's /api/_content).
    expect(plugin).toContain(`!path.startsWith('/api/_')`)
  })
})
