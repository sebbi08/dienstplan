import { describe, expect, it } from 'vitest'
import { type CallEntry, type CallOrderContact, callOrder, callPersons, contactPhones, nextFreeRank, phonesWithRank } from '../../shared/domain/callOrder'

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

  it('names the lowest free one; an empty phone and a contact ban take none', () => {
    expect(nextFreeRank(contacts)).toBe(3)
    expect(nextFreeRank([])).toBe(1)
    expect(nextFreeRank([contact('Oma', { phoneHome: '1', callRankHome: 2 })])).toBe(1)
    const all = Array.from({ length: 99 }, (_, index) => contact('x', { phoneMobile: '1', callRankMobile: index + 1 }))
    expect(nextFreeRank(all)).toBeNull()
  })

  it('lists the filled-in phones with their number, trimmed', () => {
    expect(contactPhones(contact('Oma', { phoneHome: ' 07141 2 ', callRankHome: 4, phoneWork: ' ' })))
      .toEqual([{ phone: 'home', number: '07141 2', rank: 4 }])
  })
})
