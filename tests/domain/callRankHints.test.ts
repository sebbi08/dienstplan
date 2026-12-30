import { describe, expect, it } from 'vitest'
import type { CallOrderContact } from '../../shared/domain/callOrder'
import { de } from '../../app/locales/de'
import { callRankHints } from '../../app/utils/children'

const contact = (name: string, values: Partial<CallOrderContact> = {}) => ({
  name, isGuardian: false, contactBan: false, phoneMobile: '', phoneHome: '', phoneWork: '',
  callRankMobile: null, callRankHome: null, callRankWork: null, ...values,
})
const papa = contact('Papa', { phoneMobile: '2', callRankMobile: 2, phoneWork: '3', callRankWork: 3 })

describe('the hint at „Anrufen als Nr.“ in the dialog', () => {
  it('names the phone that already has the number and the next free one', () => {
    const hints = callRankHints(contact('Mama', { phoneMobile: '1', callRankMobile: 1, phoneHome: '4', callRankHome: 2 }), [papa])
    expect(hints).toEqual({ taken: { mobile: null, home: 'Nr. 2 ist schon vergeben: Papa – mobil.', work: null }, free: 4 })
  })

  it('also within the same person, still without a name for a new one', () => {
    const twice = { phoneMobile: '1', callRankMobile: 2, phoneWork: '4', callRankWork: 2 }
    expect(callRankHints(contact('Mama', twice), [papa]).taken).toEqual({
      mobile: 'Nr. 2 ist schon vergeben: Papa – mobil, Mama – Arbeit.', home: null, work: 'Nr. 2 ist schon vergeben: Papa – mobil, Mama – mobil.',
    })
    expect(callRankHints(contact(' ', twice), []).taken.work).toBe('Nr. 2 ist schon vergeben: diese Person – mobil.')
  })

  it('says nothing for an empty phone, and the help names no free number once all are taken', () => {
    expect(callRankHints(contact('Mama', { callRankMobile: 2 }), [papa])).toEqual({ taken: { mobile: null, home: null, work: null }, free: 1 })
    expect(de.children.callRankHelp(4)).toContain('nächste freie: 4')
    expect(de.children.callRankHelp(null)).not.toContain('nächste freie')
  })
})
