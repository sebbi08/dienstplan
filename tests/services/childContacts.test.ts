import { beforeEach, describe, expect, it } from 'vitest'
import type { ChildContactInput } from '../../shared/types/api'
import type { Db } from '../../server/db/client'
import { addContact, deleteContact, reorderContacts, updateContact } from '../../server/services/childContacts'
import { childContactSchema } from '../../server/schemas'
import { getChild } from '../../server/services/children'
import type { ChildActor } from '../../server/lib/childViewer'
import { addChild, addEmployee, addFacility, addUser, asChildViewer, createTestDb, errorCode } from '../helpers/fixtures'

const TODAY = '2026-10-09'
const NOW = new Date('2026-10-09T08:30:00.000Z')

const contact = (overrides: Partial<ChildContactInput> = {}): ChildContactInput => ({
  name: 'Anna Meier', relation: 'Mutter', phoneHome: '', phoneMobile: '0170 1', phoneWork: '', isGuardian: true,
  mayPickUp: true, contactBan: false, contactBanNote: '', note: '', ...overrides,
})

/** The leaders-only details of a contact without any. */
const NO_DETAILS = { salutation: '', title: '', address: '', birthDate: null, denomination: '', nationality: '', occupation: '' }
const NO_RANKS = { callRankMobile: null, callRankHome: null, callRankWork: null }

describe('contacts of a child', () => {
  let db: Db
  let admin: ChildActor
  let childId: number
  beforeEach(() => {
    db = createTestDb()
    admin = asChildViewer(addUser(db, 'leitung', 'admin'))
    childId = addChild(db, 1)
  })

  const contactsOf = (id = childId) => getChild(db, admin, id, TODAY).contacts

  it('appends contacts in order and stamps the contacts section with the actor', () => {
    const first = addContact(db, admin, 1, childId, contact({ name: '  Anna  ', callRankMobile: 1 }), TODAY, NOW)
    const second = addContact(db, admin, 1, childId, contact({ name: 'Bernd', relation: 'Vater' }), TODAY, NOW)
    const record = getChild(db, admin, childId, TODAY)
    expect(record.contacts).toEqual([
      { id: first, ...contact({ name: 'Anna' }), ...NO_RANKS, callRankMobile: 1, email: '', ...NO_DETAILS },
      { id: second, ...contact({ name: 'Bernd', relation: 'Vater' }), ...NO_RANKS, email: '', ...NO_DETAILS },
    ])
    expect(record.stamps.contacts).toEqual({ updatedAt: NOW.toISOString(), updatedBy: 'leitung' })
  })

  it('updates and deletes a contact', () => {
    const id = addContact(db, admin, 1, childId, contact(), TODAY, NOW)
    const keep = addContact(db, admin, 1, childId, contact({ name: 'Bernd' }), TODAY, NOW)
    const later = new Date('2026-10-10T07:00:00.000Z')
    updateContact(db, admin, 1, id, contact({ name: 'Anna Schulz', phoneWork: '030 1', callRankWork: 2 }), TODAY, later)
    expect(contactsOf()[0]).toMatchObject({ id, name: 'Anna Schulz', phoneWork: '030 1', callRankMobile: null, callRankWork: 2 })
    expect(getChild(db, admin, childId, TODAY).stamps.contacts.updatedAt).toBe(later.toISOString())
    deleteContact(db, admin, 1, id, TODAY, later)
    expect(contactsOf().map(item => item.id)).toEqual([keep])
  })

  it('reorders contacts, ids must be exactly the child\'s contacts', () => {
    const a = addContact(db, admin, 1, childId, contact({ name: 'A' }), TODAY, NOW)
    const b = addContact(db, admin, 1, childId, contact({ name: 'B' }), TODAY, NOW)
    const c = addContact(db, admin, 1, childId, contact({ name: 'C' }), TODAY, NOW)
    reorderContacts(db, admin, 1, childId, [c, a, b], TODAY, NOW)
    expect(contactsOf().map(item => item.name)).toEqual(['C', 'A', 'B'])
    const otherChild = addChild(db, 1)
    const foreign = addContact(db, admin, 1, otherChild, contact({ name: 'Fremd' }), TODAY, NOW)
    expect(errorCode(() => reorderContacts(db, admin, 1, childId, [c, a], TODAY, NOW))).toBe('invalid_order')
    expect(errorCode(() => reorderContacts(db, admin, 1, childId, [c, a, b, b], TODAY, NOW))).toBe('invalid_order')
    expect(errorCode(() => reorderContacts(db, admin, 1, childId, [c, a, foreign], TODAY, NOW))).toBe('invalid_order')
    expect(contactsOf().map(item => item.name)).toEqual(['C', 'A', 'B'])
  })

  it('appends after the last contact also when earlier ones were deleted', () => {
    const a = addContact(db, admin, 1, childId, contact({ name: 'A' }), TODAY, NOW)
    addContact(db, admin, 1, childId, contact({ name: 'B' }), TODAY, NOW)
    deleteContact(db, admin, 1, a, TODAY, NOW)
    addContact(db, admin, 1, childId, contact({ name: 'C' }), TODAY, NOW)
    expect(contactsOf().map(item => item.name)).toEqual(['B', 'C'])
  })

  it('stores an e-mail address: trimmed, checked, kept when a save leaves it out', () => {
    const id = addContact(db, admin, 1, childId, contact({ email: ' anna@example.org ' }), TODAY, NOW)
    expect(contactsOf()[0]!.email).toBe('anna@example.org')
    updateContact(db, admin, 1, id, contact({ note: 'alt' }), TODAY, NOW)
    expect(contactsOf()[0]).toMatchObject({ email: 'anna@example.org', note: 'alt' })
    for (const email of ['anna', 'anna@example', 'a b@example.org', 'anna@example.org?bcc=x@example.org']) {
      expect(errorCode(() => updateContact(db, admin, 1, id, contact({ email }), TODAY, NOW)), email).toBe('contact_email_invalid')
      expect(errorCode(() => addContact(db, admin, 1, childId, contact({ email }), TODAY, NOW)), email).toBe('contact_email_invalid')
    }
    updateContact(db, admin, 1, id, contact({ email: '' }), TODAY, NOW)
    expect(contactsOf()[0]!.email).toBe('')
  })

  it('stores „Anrufen als Nr.“ per phone, none at an empty phone', () => {
    const id = addContact(db, admin, 1, childId, contact({ phoneWork: '  ', callRankMobile: 2, callRankHome: 1, callRankWork: 3 }), TODAY, NOW)
    expect(contactsOf()[0]).toMatchObject({ callRankMobile: 2, callRankHome: null, callRankWork: null })
    // The same number twice is only a hint in the dialog.
    updateContact(db, admin, 1, id, contact({ phoneWork: '030 1', callRankMobile: 2, callRankWork: 2 }), TODAY, NOW)
    expect(contactsOf()[0]).toMatchObject({ callRankMobile: 2, callRankHome: null, callRankWork: 2 })
  })

  it('keeps the stored numbers when an older page leaves them out, except at an emptied phone or with a contact ban', () => {
    const id = addContact(db, admin, 1, childId, contact({ phoneWork: '030 1', callRankMobile: 1, callRankWork: 2 }), TODAY, NOW)
    updateContact(db, admin, 1, id, contact({ phoneWork: '030 1', note: 'alt' }), TODAY, NOW)
    expect(contactsOf()[0]).toMatchObject({ note: 'alt', callRankMobile: 1, callRankWork: 2 })
    updateContact(db, admin, 1, id, contact({ phoneWork: '' }), TODAY, NOW)
    expect(contactsOf()[0]).toMatchObject({ callRankMobile: 1, callRankWork: null })
    updateContact(db, admin, 1, id, contact({ mayPickUp: false, contactBan: true, contactBanNote: 'gerichtlich' }), TODAY, NOW)
    expect(contactsOf()[0]).toMatchObject({ contactBan: true, ...NO_RANKS })
  })

  it('asks a page from before the update to reload instead of losing its number for the whole person', () => {
    const old = (overrides: Partial<ChildContactInput>, emergencyRank: number | null) => childContactSchema.parse({ ...contact(overrides), emergencyRank })
    // Told with a code that page already knows the text of.
    expect(errorCode(() => addContact(db, admin, 1, childId, old({ name: 'Oma' }, 2), TODAY, NOW))).toBe('event_page_outdated')
    expect(contactsOf()).toEqual([])
    const id = addContact(db, admin, 1, childId, old({ name: 'Oma' }, null), TODAY, NOW)
    // No number is stored, so the one sent is new.
    expect(errorCode(() => updateContact(db, admin, 1, id, old({ name: 'Oma' }, 2), TODAY, NOW))).toBe('event_page_outdated')
    // Stored numbers: the one sent may be what the page was given; saved, and they stay …
    updateContact(db, admin, 1, id, contact({ name: 'Oma', callRankMobile: 3 }), TODAY, NOW)
    updateContact(db, admin, 1, id, old({ name: 'Oma', note: 'alt' }, 2), TODAY, NOW)
    expect(contactsOf()[0]).toMatchObject({ note: 'alt', callRankMobile: 3 })
    // … unless its phone moved to another field, which would lose it.
    expect(errorCode(() => updateContact(db, admin, 1, id, old({ name: 'Oma', phoneMobile: '', phoneHome: '0170 1' }, 2), TODAY, NOW))).toBe('event_page_outdated')
    // Today's page sends its own numbers, whatever else is in the body.
    updateContact(db, admin, 1, id, { ...old({ name: 'Oma' }, 2), callRankMobile: null, callRankHome: null, callRankWork: null }, TODAY, NOW)
    expect(contactsOf()[0]).toMatchObject(NO_RANKS)
  })

  it('accepts 1 to 99 per phone', () => {
    const body = contact({ callRankMobile: 99, callRankHome: null })
    expect(childContactSchema.parse(body)).toEqual(body)
    for (const callRankWork of [0, 100, 1.5]) expect(childContactSchema.safeParse({ ...body, callRankWork }).success, String(callRankWork)).toBe(false)
  })

  it('requires a name', () => {
    expect(errorCode(() => addContact(db, admin, 1, childId, contact({ name: '   ' }), TODAY, NOW)))
      .toBe('contact_name_required')
    const id = addContact(db, admin, 1, childId, contact(), TODAY, NOW)
    expect(errorCode(() => updateContact(db, admin, 1, id, contact({ name: '' }), TODAY, NOW))).toBe('contact_name_required')
  })

  it('rejects a contact ban together with pick-up permission or „Anrufen als Nr.“, and without a note', () => {
    const ban = { contactBan: true, contactBanNote: 'gerichtlich' }
    expect(errorCode(() => addContact(db, admin, 1, childId, contact({ ...ban, mayPickUp: true }), TODAY, NOW)))
      .toBe('contact_ban_conflict')
    expect(errorCode(() => addContact(db, admin, 1, childId, contact({ ...ban, mayPickUp: false, callRankMobile: 1 }), TODAY, NOW)))
      .toBe('contact_ban_conflict')
    expect(errorCode(() => addContact(db, admin, 1, childId, contact({ contactBan: true, mayPickUp: false, contactBanNote: '  ' }), TODAY, NOW)))
      .toBe('contact_ban_note_required')
    const id = addContact(db, admin, 1, childId, contact({ ...ban, mayPickUp: false }), TODAY, NOW)
    expect(contactsOf()[0]).toMatchObject({ id, contactBan: true, contactBanNote: 'gerichtlich' })
    expect(errorCode(() => updateContact(db, admin, 1, id, contact({ ...ban, mayPickUp: true }), TODAY, NOW)))
      .toBe('contact_ban_conflict')
  })

  it('answers not_found for contacts and children of another facility', () => {
    const other = addFacility(db, 'Andere Kita')
    const otherAdmin = asChildViewer(addUser(db, 'andere-leitung', 'admin', null, other))
    const foreignChild = addChild(db, other)
    const foreignContact = addContact(db, otherAdmin, other, foreignChild, contact(), TODAY, NOW)
    expect(errorCode(() => updateContact(db, admin, 1, foreignContact, contact(), TODAY, NOW))).toBe('contact_not_found')
    expect(errorCode(() => deleteContact(db, admin, 1, foreignContact, TODAY, NOW))).toBe('contact_not_found')
    expect(errorCode(() => updateContact(db, admin, 1, 9999, contact(), TODAY, NOW))).toBe('contact_not_found')
    expect(errorCode(() => addContact(db, admin, 1, foreignChild, contact(), TODAY, NOW))).toBe('child_not_found')
    expect(errorCode(() => reorderContacts(db, admin, 1, foreignChild, [foreignContact], TODAY, NOW))).toBe('child_not_found')
    expect(getChild(db, otherAdmin, foreignChild, TODAY).contacts).toHaveLength(1)
  })

  it('rejects every change for an archived child: child_archived for managers, not found for a Mitarbeiter (contact_not_found for an existing contact)', () => {
    const editor = asChildViewer({ ...addUser(db, 'editor', 'observer', addEmployee(db, 'Editor')), canEditChildren: true })
    const archived = addChild(db, 1, { leftOn: '2026-09-30' })
    expect(errorCode(() => addContact(db, admin, 1, archived, contact(), TODAY, NOW))).toBe('child_archived')
    expect(errorCode(() => reorderContacts(db, admin, 1, archived, [], TODAY, NOW))).toBe('child_archived')
    expect(errorCode(() => addContact(db, editor, 1, archived, contact(), TODAY, NOW))).toBe('child_not_found')
    expect(errorCode(() => reorderContacts(db, editor, 1, archived, [], TODAY, NOW))).toBe('child_not_found')
    // A child who was still active when the contact was added and has left since
    const left = addChild(db, 1, { leftOn: '2026-10-01' })
    const leftContact = addContact(db, admin, 1, left, contact(), '2026-10-01', NOW)
    expect(errorCode(() => updateContact(db, admin, 1, leftContact, contact(), TODAY, NOW))).toBe('child_archived')
    expect(errorCode(() => deleteContact(db, admin, 1, leftContact, TODAY, NOW))).toBe('child_archived')
    expect(errorCode(() => updateContact(db, editor, 1, leftContact, contact(), TODAY, NOW))).toBe('contact_not_found')
    expect(errorCode(() => deleteContact(db, editor, 1, leftContact, TODAY, NOW))).toBe('contact_not_found')
  })
})
