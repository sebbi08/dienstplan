/**
 * „Link zu euren Datenschutzhinweisen“ (Art. 12–14 DSGVO): the Träger enters the address of the privacy notice it
 * publishes (its website, a PDF there). When set, a small link „Datenschutzhinweise“ (or the text the Träger chose)
 * appears on the login page, the tablet's start page and in the menu of the app; it opens in a new tab. The app does
 * not host the text itself – for writing one there are the print templates (shared/domain/privacyTemplates.ts).
 */

/** The link text when the Träger chose none. */
export const DEFAULT_PRIVACY_NOTICE_LABEL = 'Datenschutzhinweise'
/** The longest address and link text accepted. */
export const PRIVACY_NOTICE_URL_MAX = 500
export const PRIVACY_NOTICE_LABEL_MAX = 60

/** What the login page, the tablet and the menu show: no link without an address. */
export interface PrivacyNotice {
  url: string | null
  /** The link text: the Träger's, else DEFAULT_PRIVACY_NOTICE_LABEL. */
  label: string
}

/** What the Träger stores (the label as entered; empty = the default). */
export interface PrivacyNoticeInput {
  url: string
  label: string
}

/** A domain error with a machine-readable code (the service answers it with 400). */
export class PrivacyNoticeError extends Error {
  constructor(public readonly code: 'privacy_notice_url_invalid' | 'privacy_notice_label_invalid') {
    super(code)
    this.name = 'PrivacyNoticeError'
  }
}

/**
 * The address as stored: empty (after trimming) = no link (null). Otherwise only an absolute https address with a host
 * and without user name or password (no http, no „javascript:“, no relative path), at most PRIVACY_NOTICE_URL_MAX
 * characters, no spaces or control characters; anything else is privacy_notice_url_invalid. Returned as the URL
 * parser writes it (so „HTTPS://Example.org“ becomes „https://example.org/“).
 */
export function checkPrivacyNoticeUrl(raw: string): string | null {
  const value = raw.trim()
  if (value === '') return null
  if (value.length > PRIVACY_NOTICE_URL_MAX || /[\s\u0000-\u001f\u007f]/.test(value)) throw new PrivacyNoticeError('privacy_notice_url_invalid')
  let url: URL
  try {
    url = new URL(value)
  }
  catch {
    throw new PrivacyNoticeError('privacy_notice_url_invalid')
  }
  if (url.protocol !== 'https:' || url.hostname === '' || url.username !== '' || url.password !== '') {
    throw new PrivacyNoticeError('privacy_notice_url_invalid')
  }
  if (url.href.length > PRIVACY_NOTICE_URL_MAX) throw new PrivacyNoticeError('privacy_notice_url_invalid')
  return url.href
}

/** The link text as stored: trimmed, spaces collapsed, at most PRIVACY_NOTICE_LABEL_MAX characters (else invalid); empty = default. */
export function checkPrivacyNoticeLabel(raw: string): string {
  const value = raw.replace(/\s+/g, ' ').trim()
  if (value.length > PRIVACY_NOTICE_LABEL_MAX || /[\u0000-\u001f\u007f]/.test(value)) throw new PrivacyNoticeError('privacy_notice_label_invalid')
  return value
}

/** What the pages show for a stored address and text. */
export function privacyNoticeOf(url: string | null | undefined, label: string | null | undefined): PrivacyNotice {
  return { url: url || null, label: label?.trim() || DEFAULT_PRIVACY_NOTICE_LABEL }
}
