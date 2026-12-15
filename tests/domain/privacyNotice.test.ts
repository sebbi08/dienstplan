import { describe, expect, it } from 'vitest'
import {
  checkPrivacyNoticeLabel, checkPrivacyNoticeUrl, DEFAULT_PRIVACY_NOTICE_LABEL, PRIVACY_NOTICE_LABEL_MAX, PRIVACY_NOTICE_URL_MAX,
  privacyNoticeOf,
} from '../../shared/domain/privacyNotice'

/** „Link zu euren Datenschutzhinweisen“: only an https address, no link without one. */
describe('the link to the privacy notice', () => {
  it('takes an https address as the URL parser writes it', () => {
    expect(checkPrivacyNoticeUrl('https://kita-traeger.de/datenschutz')).toBe('https://kita-traeger.de/datenschutz')
    expect(checkPrivacyNoticeUrl('  HTTPS://Kita-Traeger.de  ')).toBe('https://kita-traeger.de/')
    expect(checkPrivacyNoticeUrl('https://example.org/info.pdf?v=2#seite-3')).toBe('https://example.org/info.pdf?v=2#seite-3')
  })

  it('stores no link for an empty address', () => {
    expect(checkPrivacyNoticeUrl('')).toBeNull()
    expect(checkPrivacyNoticeUrl('   ')).toBeNull()
  })

  it('refuses everything but https: http, script, data, relative, credentials, spaces, too long', () => {
    for (const bad of [
      'http://kita-traeger.de/datenschutz', 'javascript:alert(1)', 'data:text/html,<b>x</b>', '/datenschutz', 'kita-traeger.de',
      'https://user:pass@kita-traeger.de/', 'https://kita traeger.de/', 'https://kita-traeger.de/\nx', 'ftp://kita-traeger.de/',
      `https://kita-traeger.de/${'a'.repeat(PRIVACY_NOTICE_URL_MAX)}`, 'https://',
    ]) {
      expect(() => checkPrivacyNoticeUrl(bad), bad).toThrow('privacy_notice_url_invalid')
    }
  })

  it('takes a short link text and falls back to „Datenschutzhinweise“', () => {
    expect(checkPrivacyNoticeLabel('  Datenschutz   bei uns ')).toBe('Datenschutz bei uns')
    expect(checkPrivacyNoticeLabel('')).toBe('')
    expect(() => checkPrivacyNoticeLabel('x'.repeat(PRIVACY_NOTICE_LABEL_MAX + 1))).toThrow('privacy_notice_label_invalid')
    expect(privacyNoticeOf('https://a.de/', '')).toEqual({ url: 'https://a.de/', label: DEFAULT_PRIVACY_NOTICE_LABEL })
    expect(privacyNoticeOf(undefined, 'Datenschutz')).toEqual({ url: null, label: 'Datenschutz' })
    expect(privacyNoticeOf('', undefined)).toEqual({ url: null, label: 'Datenschutzhinweise' })
  })
})
