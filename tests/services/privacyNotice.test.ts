import { describe, expect, it } from 'vitest'
import { getPrivacyNotice, privacyTemplateFacts, setPrivacyNotice } from '../../server/services/privacyNotice'
import { setChildRetentionYears } from '../../server/services/appSettings'
import { setRetentionSettings } from '../../server/services/retentionSettings'
import { RETENTION_DEFAULTS } from '../../shared/domain/retention'
import { addFacility, createTestDb, errorCode } from '../helpers/fixtures'

describe('the link to the Träger\'s privacy notice', () => {
  it('has no link until the Träger enters an address', () => {
    expect(getPrivacyNotice(createTestDb())).toEqual({ url: null, label: 'Datenschutzhinweise' })
  })

  it('stores an https address and a link text for all facilities, and removes the link with an empty address', () => {
    const db = createTestDb()
    expect(setPrivacyNotice(db, { url: 'https://traeger.de/datenschutz', label: '' }))
      .toEqual({ url: 'https://traeger.de/datenschutz', label: 'Datenschutzhinweise' })
    expect(setPrivacyNotice(db, { url: 'https://traeger.de/datenschutz', label: 'Datenschutz beim Träger' }))
      .toEqual({ url: 'https://traeger.de/datenschutz', label: 'Datenschutz beim Träger' })
    expect(getPrivacyNotice(db).label).toBe('Datenschutz beim Träger')
    expect(setPrivacyNotice(db, { url: '', label: 'Datenschutz beim Träger' }).url).toBeNull()
  })

  it('refuses an address that is not https and changes nothing', () => {
    const db = createTestDb()
    setPrivacyNotice(db, { url: 'https://traeger.de/datenschutz', label: '' })
    expect(errorCode(() => setPrivacyNotice(db, { url: 'http://traeger.de/datenschutz', label: '' }))).toBe('privacy_notice_url_invalid')
    expect(errorCode(() => setPrivacyNotice(db, { url: 'javascript:alert(1)', label: '' }))).toBe('privacy_notice_url_invalid')
    expect(errorCode(() => setPrivacyNotice(db, { url: 'https://traeger.de/', label: 'x'.repeat(61) }))).toBe('privacy_notice_label_invalid')
    expect(getPrivacyNotice(db).url).toBe('https://traeger.de/datenschutz')
  })
})

describe('what the print templates fill in', () => {
  it('reads the facility\'s name and periods, the child records\' period and the link', () => {
    const db = createTestDb()
    const other = addFacility(db, 'Kita Regenbogen')
    setChildRetentionYears(db, 5)
    setRetentionSettings(db, other, { ...RETENTION_DEFAULTS, applicantMonths: 3 })
    setPrivacyNotice(db, { url: 'https://traeger.de/ds', label: '' })
    const facts = privacyTemplateFacts(db, other)
    expect(facts).toMatchObject({ facilityName: 'Kita Regenbogen', childRetentionYears: 5, noticeUrl: 'https://traeger.de/ds' })
    expect(facts.retention.applicantMonths).toBe(3)
    expect(privacyTemplateFacts(db, 1).retention.applicantMonths).toBe(RETENTION_DEFAULTS.applicantMonths)
    expect(errorCode(() => privacyTemplateFacts(db, 999))).toBe('facility_not_found')
  })
})
