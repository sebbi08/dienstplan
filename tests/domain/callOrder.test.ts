import { describe, expect, it } from 'vitest'
import {
  type CallEntry, type CallOrderContact, calledBeforeParents, callOrder, callPersons, carriedRank, contactPhones, droppedRanks, firstCallNumber, leavesCallOrder,
  nextRank, phonesWithRank,
} from '../../shared/domain/callOrder'

type Contact = CallOrderContact & { name: string }
const contact = (name: string, values: Partial<CallOrderContact> = {}): Contact => ({
  name, isGuardian: false, contactBan: false, phoneMobile: '', phoneHome: '', phoneWork: '',
  callRankMobile: null, callRankHome: null, callRankWork: null, ...values,
})
const list = (entries: CallEntry<Contact>[]) => entries.map(entry => `${entry.contact.name} ${entry.phone ?? 'ohne'} ${entry.number}`.trim())

describe('callOrder', () => {
  it('goes by the entered numbers alone, whoever the phone belongs to', () => {
    expect(list(callOrder([
      contact('Oma', { phoneHome: '7', callRankHome: 3 }),
      contact('Mama', { isGuardian: true, phoneMobile: '1', phoneWork: '3', callRankMobile: 1, callRankWork: 4 }),
      contact('Papa', { isGuardian: true, phoneMobile: '2', callRankMobile: 2 }),
    ]))).toEqual(['Mama mobile 1', 'Papa mobile 2', 'Oma home 7', 'Mama work 3'])
  })

  it('puts the parents\' phones without a number at the end, those of the others not at all', () => {
    expect(list(callOrder([
      contact('Oma', { phoneMobile: '6', phoneHome: '7', callRankHome: 5 }),
      contact('Papa', { isGuardian: true, phoneWork: '5', phoneHome: '4' }),
      contact('Mama', { isGuardian: true, phoneMobile: '1', phoneHome: '2', callRankHome: 9 }),
      contact('Nachbarin', { phoneMobile: '8' }),
    ]))).toEqual(['Oma home 7', 'Mama home 2', 'Papa home 4', 'Papa work 5', 'Mama mobile 1'])
  })

  it('keeps the record\'s order at equal numbers, then mobil, privat, Arbeit', () => {
    const same = { phoneWork: '3', phoneHome: '2', phoneMobile: '1', callRankMobile: 1, callRankHome: 1, callRankWork: 1 }
    expect(list(callOrder([contact('Opa', same), contact('Mama', { ...same, isGuardian: true })]))).toEqual([
      'Opa mobile 1', 'Opa home 2', 'Opa work 3', 'Mama mobile 1', 'Mama home 2', 'Mama work 3',
    ])
  })

  it('keeps a parent without any phone number at the very end; a number at an empty phone counts nothing', () => {
    expect(list(callOrder([
      contact('Papa', { isGuardian: true, phoneMobile: '  ', callRankMobile: 1 }),
      contact('Mama', { isGuardian: true, phoneMobile: '1' }),
      contact('Oma', { callRankHome: 2 }),
    ]))).toEqual(['Mama mobile 1', 'Papa ohne'])
  })

  it('never lists a contact with a contact ban, not even a parent or one with a number', () => {
    expect(list(callOrder([
      contact('Vater', { isGuardian: true, contactBan: true, phoneMobile: '9', callRankMobile: 1 }),
      contact('Mutter', { isGuardian: true, phoneMobile: '1' }),
    ]))).toEqual(['Mutter mobile 1'])
    expect(callOrder([])).toEqual([])
  })
})

describe('callPersons', () => {
  const contacts = [
    contact('Onkel', { contactBan: true, isGuardian: true, phoneMobile: '9', callRankMobile: 1 }),
    contact('Tante', { phoneMobile: '8' }),
    contact('Papa', { isGuardian: true, phoneMobile: '2' }),
    contact('Oma', { phoneMobile: '6', phoneHome: '7', callRankHome: 2 }),
    contact('Mama', { isGuardian: true, phoneMobile: '1', phoneWork: '3', callRankMobile: 1, callRankWork: 3 }),
  ]
  const shown = (persons: ReturnType<typeof callPersons<Contact>>) =>
    persons.map(({ contact, phones }) => [contact.name, ...phones.map(phone => `${phone.position ?? '–'} ${phone.phone}`)])

  it('lists every person once by their first place, then the others in the record\'s order', () => {
    expect(shown(callPersons(contacts))).toEqual([
      ['Mama', '1 mobile', '3 work'], ['Oma', '– mobile', '2 home'], ['Papa', '4 mobile'], ['Tante', '– mobile'],
    ])
  })

  it('adds the contacts with a contact ban at the very end, without a place, only when asked', () => {
    expect(shown(callPersons(contacts, { withBanned: true })).at(-1)).toEqual(['Onkel', '– mobile'])
    expect(callPersons(contacts, { withBanned: true })).toHaveLength(5)
  })
})

describe('the numbers already given', () => {
  const contacts = [
    contact('Mama', { phoneMobile: '1', phoneWork: '3', callRankMobile: 1, callRankWork: 2 }),
    contact('Papa', { phoneMobile: '2', callRankMobile: 2, callRankHome: 3 }),
    contact('Onkel', { contactBan: true, phoneMobile: '9', callRankMobile: 3 }),
  ]

  it('finds every phone with a number, also twice at one person', () => {
    expect(phonesWithRank(contacts, 2).map(entry => [entry.contact.name, entry.phone])).toEqual([['Mama', 'work'], ['Papa', 'mobile']])
    expect(phonesWithRank(contacts, 7)).toEqual([])
  })

  it('suggests the highest one + 1, never a gap; an empty phone and a contact ban count nothing', () => {
    expect(nextRank(contacts)).toBe(3)
    expect(nextRank([])).toBe(1)
    expect(nextRank([contact('Mama', { phoneMobile: '1', callRankMobile: 1 }), contact('Papa', { phoneHome: '1', callRankHome: 3 })])).toBe(4)
    expect(nextRank([contact('Mama', { phoneMobile: '1', callRankMobile: 98 })])).toBe(99)
    expect(nextRank([contact('Mama', { phoneMobile: '1', callRankMobile: 99 })])).toBeNull()
  })

  it('lists the filled-in phones with their number, trimmed', () => {
    expect(contactPhones(contact('Oma', { phoneHome: ' 07141 2 ', callRankHome: 4, phoneWork: ' ' })))
      .toEqual([{ phone: 'home', number: '07141 2', rank: 4 }])
  })
})

describe('calledBeforeParents', () => {
  const shown = (contacts: Contact[]) => {
    const found = calledBeforeParents(contacts)
    return found && { others: found.others.map(other => other.name), parents: found.parents.map(({ contact, phone }) => [contact.name, phone]) }
  }
  const oma = contact('Oma', { phoneHome: '7', callRankHome: 4 })

  it('names the others with a number and the parents\' phones without one', () => {
    expect(shown([
      contact('Mama', { isGuardian: true, phoneMobile: '1', phoneHome: '2' }), contact('Papa', { isGuardian: true, phoneMobile: '3' }), oma,
      contact('Opa', { phoneMobile: '8', phoneWork: '9', callRankMobile: 5, callRankWork: 6 }), contact('Tante', { phoneMobile: '5' }),
    ])).toEqual({ others: ['Oma', 'Opa'], parents: [['Mama', null], ['Papa', null]] })
    // Only one of the parent's phones is without: that phone.
    expect(shown([contact('Mama', { isGuardian: true, phoneMobile: '1', phoneWork: '2', callRankMobile: 1 }), oma]))
      .toEqual({ others: ['Oma'], parents: [['Mama', 'work']] })
  })

  it('says nothing without such a person, or when the parents have a number, no phone or a contact ban', () => {
    const mama = contact('Mama', { isGuardian: true, phoneMobile: '1' })
    expect(shown([mama, contact('Oma', { phoneHome: '7' })])).toBeNull()
    expect(shown([mama, contact('Papa', { isGuardian: true, phoneMobile: '2', callRankMobile: 1 })])).toBeNull()
    expect(shown([{ ...mama, callRankMobile: 9 }, oma])).toBeNull()
    expect(shown([contact('Mama', { isGuardian: true }), oma])).toBeNull()
    expect(shown([{ ...mama, contactBan: true }, oma])).toBeNull()
    expect(shown([mama, { ...oma, contactBan: true }])).toBeNull()
  })
})

describe('a number moved to another field', () => {
  const none = { mobile: '', home: '', work: '' }

  it('takes its „Anrufen als Nr.“ along, compared by digits, in either order of typing', () => {
    expect(carriedRank({ ...none, mobile: '07141 / 22 23' }, { ...none, home: '07141 2223' }, { ...none, mobile: '2' })).toEqual({ from: 'mobile', to: 'home' })
  })

  it('stays where it is while the first field is filled, for another number, and never replaces an entry', () => {
    const before = { ...none, mobile: '07141 2223' }
    const ranks = { ...none, mobile: '2' }
    expect(carriedRank(before, { ...none, mobile: '07141 2223', home: '07141 2223' }, ranks)).toBeNull()
    expect(carriedRank(before, { ...none, home: '07141 222' }, ranks)).toBeNull()
    expect(carriedRank(before, none, ranks)).toBeNull()
    expect(carriedRank(before, { ...none, home: '07141 2223' }, { ...ranks, home: '5' })).toBeNull()
    expect(carriedRank(before, { ...none, home: '07141 2223' }, none)).toBeNull()
    expect(carriedRank({ ...none, mobile: '-' }, { ...none, home: '' }, ranks)).toBeNull()
  })
})

describe('droppedRanks', () => {
  const none = { mobile: '', home: '', work: '' }

  it('names the entry of an emptied phone, also when the new number is written differently', () => {
    expect(droppedRanks({ ...none, home: '+49 170 1' }, { ...none, mobile: '1' })).toEqual([{ phone: 'mobile', rank: '1' }])
  })

  it('nothing while the phone is there, without an entry, or when another phone has the same number now', () => {
    expect(droppedRanks({ ...none, mobile: '1' }, { ...none, mobile: '1' })).toEqual([])
    expect(droppedRanks(none, none)).toEqual([])
    expect(droppedRanks({ ...none, home: '+49 170 1' }, { ...none, mobile: '1', home: '1' })).toEqual([])
    expect(droppedRanks({ ...none, home: '+49 170 1' }, { ...none, mobile: '1', home: '3' })).toEqual([{ phone: 'mobile', rank: '1' }])
  })
})

describe('leavesCallOrder', () => {
  const oma = contact('Oma', { phoneMobile: '7', callRankMobile: 2 })

  it('tells when a person who was called no longer is', () => {
    expect(leavesCallOrder(oma, { ...oma, phoneMobile: '', phoneHome: '8' })).toBe(true)
    expect(leavesCallOrder(oma, { ...oma, callRankMobile: null })).toBe(true)
    // A parent no longer „sorgeberechtigt“ and without an entry.
    expect(leavesCallOrder(contact('Papa', { isGuardian: true, phoneMobile: '1' }), contact('Papa', { phoneMobile: '1' }))).toBe(true)
  })

  it('says nothing for a new person, who still is called, who never was, a parent, or with a contact ban', () => {
    expect(leavesCallOrder(null, contact('Oma'))).toBe(false)
    expect(leavesCallOrder(oma, { ...oma, callRankMobile: 5 })).toBe(false)
    expect(leavesCallOrder(contact('Oma', { phoneMobile: '7' }), contact('Oma'))).toBe(false)
    expect(leavesCallOrder({ ...oma, isGuardian: true }, contact('Oma', { isGuardian: true, phoneHome: '8' }))).toBe(false)
    expect(leavesCallOrder(oma, { ...oma, callRankMobile: null, contactBan: true })).toBe(false)
  })
})

describe('firstCallNumber', () => {
  it('is the first of the call order, else of whoever has one, never with a contact ban', () => {
    const banned = contact('Vater', { isGuardian: true, contactBan: true, phoneMobile: '9' })
    expect(firstCallNumber([banned])).toBe('')
    expect(firstCallNumber([banned, contact('Mama', { isGuardian: true }), contact('Tante', { phoneWork: '5' })])).toBe('5')
    expect(firstCallNumber([banned, contact('Tante', { phoneWork: '5' }), contact('Mama', { isGuardian: true, phoneHome: '2' })])).toBe('2')
  })
})
