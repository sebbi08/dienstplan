// The order in which a child's contacts (Bezugspersonen) are called, by their single phone numbers („Anrufen als Nr.“
// at each of mobil, privat, Arbeit): the "Wichtig" box of the record, the overview sheets "Anruf-Reihenfolge" and
// "Telefonnummern" and the printout of the record. The record itself keeps its own order (the arrows).

/** The phones of a contact in the order they count without a number (or with the same one). */
export const CALL_PHONES = ['mobile', 'home', 'work'] as const
export type CallPhone = typeof CALL_PHONES[number]

/** Where a contact keeps the number and the "Anrufen als Nr." of each phone. */
export const PHONE_FIELD = { mobile: 'phoneMobile', home: 'phoneHome', work: 'phoneWork' } as const
export const CALL_RANK_FIELD = { mobile: 'callRankMobile', home: 'callRankHome', work: 'callRankWork' } as const

/** The highest "Anrufen als Nr.". */
export const CALL_RANK_MAX = 99

/** "Anrufen als Nr." of each phone (1 = call first); null = none. */
export interface CallRanks {
  callRankMobile: number | null
  callRankHome: number | null
  callRankWork: number | null
}

/** What the order needs of a contact. */
export interface CallOrderContact extends CallRanks {
  isGuardian: boolean
  contactBan: boolean
  phoneMobile: string
  phoneHome: string
  phoneWork: string
}

export interface ContactPhone {
  phone: CallPhone
  number: string
  /** The entered "Anrufen als Nr."; never one with a contact ban. */
  rank: number | null
}

/** The filled-in phones of a contact: mobil, privat, Arbeit. */
export const contactPhones = (contact: CallOrderContact): ContactPhone[] => CALL_PHONES
  .map(phone => ({ phone, number: contact[PHONE_FIELD[phone]].trim(), rank: contact.contactBan ? null : contact[CALL_RANK_FIELD[phone]] }))
  .filter(({ number }) => number !== '')

/** One place in the call order; `phone` null (number ''): a parent without any phone number. */
export interface CallEntry<T> {
  contact: T
  phone: CallPhone | null
  number: string
}

/**
 * Whom to call on which number, one after the other; the place shown is the place in this list (1., 2., …). The contacts
 * are given in the record's order (sort order, then id, as the server sends them):
 * 1. the phones with "Anrufen als Nr.", by that number, whoever they belong to;
 * 2. the parents' (sorgeberechtigt) phones without one;
 * 3. the parents without any phone number, so nobody of them is missing.
 * Equal numbers and the phones without one keep the record's order, then mobil, privat, Arbeit. A contact with a contact
 * ban is never in it.
 */
export function callOrder<T extends CallOrderContact>(contacts: readonly T[]): CallEntry<T>[] {
  const callable = contacts.filter(contact => !contact.contactBan)
  const phones = callable.flatMap(contact => contactPhones(contact).map(phone => ({ contact, ...phone })))
  // The sort is stable: equal numbers stay as they are.
  const ranked = phones.filter(entry => entry.rank !== null).sort((a, b) => a.rank! - b.rank!)
  const parents = phones.filter(entry => entry.rank === null && entry.contact.isGuardian)
  const withoutPhone = callable.filter(contact => contact.isGuardian && contactPhones(contact).length === 0)
  return [
    ...[...ranked, ...parents].map(({ contact, phone, number }) => ({ contact, phone, number })),
    ...withoutPhone.map(contact => ({ contact, phone: null, number: '' })),
  ]
}

/** A contact with all phone numbers; `position`: the place of the number in the call order, null = not in it. */
export interface CallPerson<T> {
  contact: T
  phones: { phone: CallPhone; number: string; position: number | null }[]
}

/**
 * Every contact once: by the first place in the call order, then those who are not in it in the record's order. The
 * contacts with a contact ban come at the very end, only with `withBanned` (the phone sheet marks them red).
 */
export function callPersons<T extends CallOrderContact>(
  contacts: readonly T[], { withBanned = false }: { withBanned?: boolean } = {},
): CallPerson<T>[] {
  const order = callOrder(contacts)
  const called = [...new Set(order.map(entry => entry.contact))]
  const others = contacts.filter(contact => !contact.contactBan && !called.includes(contact))
  const banned = withBanned ? contacts.filter(contact => contact.contactBan) : []
  return [...called, ...others, ...banned].map(contact => ({
    contact,
    phones: contactPhones(contact).map(({ phone, number }) => {
      const index = order.findIndex(entry => entry.contact === contact && entry.phone === phone)
      return { phone, number, position: index === -1 ? null : index + 1 }
    }),
  }))
}

/** The number to call first: the first of the call order, else that of the first contact who has one; never with a contact ban; '' = none. */
export const firstCallNumber = (contacts: readonly CallOrderContact[]): string =>
  (callOrder(contacts).find(entry => entry.phone !== null) ?? callPersons(contacts).flatMap(person => person.phones)[0])?.number ?? ''

/** The phones that already have this "Anrufen als Nr." (the hint in the dialog; saving works anyway). */
export const phonesWithRank = <T extends CallOrderContact>(contacts: readonly T[], rank: number): { contact: T; phone: CallPhone }[] =>
  contacts.flatMap(contact => contactPhones(contact).filter(entry => entry.rank === rank).map(({ phone }) => ({ contact, phone })))

/** The "Anrufen als Nr." for the next phone at the end: the highest + 1 (never a gap, that would be in between); null once 99 is taken. */
export function nextRank(contacts: readonly CallOrderContact[]): number | null {
  const next = Math.max(0, ...contacts.flatMap(contact => contactPhones(contact).map(entry => entry.rank ?? 0))) + 1
  return next > CALL_RANK_MAX ? null : next
}

/**
 * Who is no parent but called before parents, because these have a phone without "Anrufen als Nr." (the numbers alone
 * count); null when nobody is. `parents`: `phone` null = none of the parent's phones has a number, else the one without.
 */
export function calledBeforeParents<T extends CallOrderContact>(
  contacts: readonly T[],
): { others: T[]; parents: { contact: T; phone: CallPhone | null }[] } | null {
  const callable = contacts.filter(contact => !contact.contactBan)
  const others = callable.filter(contact => !contact.isGuardian && contactPhones(contact).some(entry => entry.rank !== null))
  const parents = callable.filter(contact => contact.isGuardian).flatMap((contact): { contact: T; phone: CallPhone | null }[] => {
    const phones = contactPhones(contact)
    const without = phones.filter(entry => entry.rank === null)
    return without.length > 0 && without.length === phones.length ? [{ contact, phone: null }] : without.map(({ phone }) => ({ contact, phone }))
  })
  return others.length > 0 && parents.length > 0 ? { others, parents } : null
}

/**
 * A phone number moved to another field takes its "Anrufen als Nr." along: from a field now empty to the one that now has
 * the number it had (`before`, compared by digits) and no entry of its own; null = nothing to carry. `ranks`: the entries as typed.
 */
export function carriedRank(
  before: Record<CallPhone, string>, now: Record<CallPhone, string>, ranks: Record<CallPhone, string>,
): { from: CallPhone; to: CallPhone } | null {
  const digits = (number: string) => number.replace(/\D/g, '')
  for (const from of CALL_PHONES) {
    if (now[from].trim() !== '' || ranks[from] === '' || digits(before[from]) === '') continue
    const to = CALL_PHONES.find(phone => digits(now[phone]) === digits(before[from]) && ranks[phone] === '')
    if (to) return { from, to }
  }
  return null
}

/**
 * The entries that get lost because their phone field was emptied (`ranks` as typed, the field keeps it until saving) and
 * no other phone of the person took the same number over.
 */
export const droppedRanks = (now: Record<CallPhone, string>, ranks: Record<CallPhone, string>): { phone: CallPhone; rank: string }[] =>
  CALL_PHONES.filter(phone => now[phone].trim() === '' && ranks[phone] !== ''
    && !CALL_PHONES.some(other => now[other].trim() !== '' && ranks[other] === ranks[phone]))
    .map(phone => ({ phone, rank: ranks[phone] }))

/** Whether a contact who was in the call order (`before`, null = a new one) no longer is – a contact ban aside, which says so itself. */
export const leavesCallOrder = (before: CallOrderContact | null, now: CallOrderContact): boolean =>
  before !== null && !now.contactBan && callOrder([before]).length > 0 && callOrder([now]).length === 0
