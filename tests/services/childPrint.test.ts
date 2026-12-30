import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import { children } from '../../server/db/schema'
import type { ChildActor } from '../../server/lib/childViewer'
import { createCareType } from '../../server/services/careTypes'
import { addContact } from '../../server/services/childContacts'
import { childPrintSheet } from '../../server/services/childPrint'
import { updateChildConsents, updateChildHealth } from '../../server/services/children'
import { createContact, listContacts } from '../../server/services/contacts'
import { CHILD_PRINT_SECTIONS, childPrintSearch, parseChildPrintSections } from '../../shared/domain/childPrint'
import type { ChildContactInput, ContactInput } from '../../shared/types/api'
import { answers, questionId } from '../helpers/consents'
import { addChild, addEmployee, addFacility, addGroup, addUser, asChildViewer, createTestDb, errorCode } from '../helpers/fixtures'

const TODAY = '2026-12-01'
const NOW = new Date('2026-12-01T09:30:00.000Z')
const ALL = [...CHILD_PRINT_SECTIONS]

const person = (overrides: Partial<ChildContactInput> = {}): ChildContactInput => ({
  name: 'Anna Meier', relation: 'Mutter', phoneHome: '', phoneMobile: '0170 1', phoneWork: '', isGuardian: true,
  mayPickUp: true, contactBan: false, contactBanNote: '', note: '', ...overrides,
})
const school = (overrides: Partial<ContactInput> = {}): ContactInput => ({
  organisation: 'Grundschule Süd', person: '', role: '', phone: '07141 1', mobile: '', email: 'gs@example.org', street: 'Schulweg 1',
  postalCode: '71634', city: 'Ludwigsburg', website: '', note: '', audience: ['admin', 'group_lead', 'staff', 'tablet'], ...overrides,
})

describe('parseChildPrintSections / childPrintSearch', () => {
  it('reads the chosen sections in the sheet\'s order, all when left out, null for anything unknown', () => {
    expect(parseChildPrintSections(undefined)).toEqual(ALL)
    expect(parseChildPrintSections('')).toEqual(ALL)
    expect(parseChildPrintSections('school,master')).toEqual(['master', 'school'])
    expect(parseChildPrintSections('contacts,contacts')).toEqual(['contacts'])
    expect(parseChildPrintSections('documents')).toBeNull()
    expect(parseChildPrintSections('master,')).toBeNull()
    expect(parseChildPrintSections('master;health')).toBeNull()
  })

  it('writes the plain address for all sections, else the chosen ones in order', () => {
    expect(childPrintSearch(ALL)).toBe('')
    expect(childPrintSearch(['school', 'master'])).toBe('?sections=master,school')
  })
})

describe('childPrintSheet („Kinderakte drucken“)', () => {
  let db: Db
  let leitung: ChildActor
  let traeger: ChildActor
  let childId: number

  beforeEach(() => {
    db = createTestDb()
    traeger = asChildViewer(addUser(db, 'traeger', 'provider'))
    leitung = asChildViewer(addUser(db, 'leitung', 'admin'))
    childId = addChild(db, 1, { firstName: 'Mia', lastName: 'Sonne', birthDate: '2021-05-10', allergies: '' })
  })

  it('assembles the chosen sections from the record, with footer data', () => {
    const group = addGroup(db, 1, 'Bären')
    const care = createCareType(db, 1, { name: 'Ganztags', start: 450, end: 990 })
    const educator = addEmployee(db, 'Erika Muster')
    db.update(children).set({
      groupId: group, careTypeId: care.id, keyEducatorId: educator, address: 'Lindenweg 3', note: 'Braucht Mittagsschlaf.',
      schoolDistrict: 'Nord', primarySchool: 'GS Nord (Notiz)',
    }).where(eq(children.id, childId)).run()
    updateChildHealth(db, leitung, 1, childId, {
      measlesProof: true, measlesProofDate: '2025-02-01', infectionBriefingDate: null, allergies: 'Erdnüsse',
      pediatricianName: 'Dr. Sommer', pediatricianPhone: '0621 12345', healthInsurance: 'AOK', medications: 'Notfallspray bei Atemnot',
    }, TODAY, NOW)
    updateChildConsents(db, leitung, 1, childId, answers(db, 1, { photosDisplay: true, mayApplySunscreen: false }), TODAY, NOW)

    const sheet = childPrintSheet(db, leitung, childId, ALL, TODAY, NOW)
    expect(sheet).toMatchObject({
      firstName: 'Mia', lastName: 'Sonne', birthDate: '2021-05-10', status: 'active', sections: ALL, contactBans: [],
      printedAt: NOW.toISOString(), printedBy: 'leitung',
      master: {
        birthDate: '2021-05-10', address: 'Lindenweg 3', groupName: 'Bären', admissionStatus: 'contract', entryDate: '2025-09-01',
        careType: { name: 'Ganztags', start: 450, end: 990, daysPerWeek: 5 }, keyEducatorName: 'Erika Muster',
      },
      health: {
        measlesProof: true, measlesProofDate: '2025-02-01', infectionBriefingDate: null, allergies: 'Erdnüsse',
        pediatricianName: 'Dr. Sommer', pediatricianPhone: '0621 12345', healthInsurance: 'AOK', medications: 'Notfallspray bei Atemnot',
      },
      notes: 'Braucht Mittagsschlaf.',
      school: { primarySchool: 'GS Nord (Notiz)', schoolDistrict: 'Nord', schoolStartManual: false, futureSchool: null, districtMatch: null },
    })
    expect(sheet.facilityName).not.toBe('')
    expect(sheet.school!.schoolStart).toMatch(/^\d{4}-09-01$/)
    // Every question the record shows, with its answer (none = keine Angabe), and the section's stamp.
    const photos = sheet.consents!.questions.find(question => question.answer === true)
    expect(photos?.text).toBeTruthy()
    expect(sheet.consents!.questions.filter(question => question.answer === false)).toHaveLength(1)
    expect(sheet.consents!.questions.some(question => question.answer === null)).toBe(true)
    // With when and by whom each answer was given (none for keine Angabe).
    expect(photos?.since).toEqual({ at: NOW.toISOString(), by: expect.any(String) })
    expect(sheet.consents!.questions.filter(question => question.answer === null).every(question => question.since === null)).toBe(true)
    expect(sheet.consents!.updatedAt).toBe(NOW.toISOString())
    expect(questionId(db, 1, 'photosDisplay')).toBeGreaterThan(0)
  })

  it('prints the leaders-only values, „Familie“ and the details of the Bezugspersonen only for Leitung and Träger, the rest for everyone', () => {
    db.update(children).set({
      birthPlace: 'GEHEIM-Ort', nationality: 'GEHEIM-Land', secondNationality: 'türkisch', parentsStatus: 'widowed', familyLanguage: 'Türkisch',
      secondFamilyLanguage: 'Deutsch', cityDistrict: 'Neckarau', livesWith: 'GEHEIM-Vater', registeredOn: '2020-02-03', familyNote: 'GEHEIM-Familie',
      healthNotes: 'Brille',
    }).where(eq(children.id, childId)).run()
    addContact(db, leitung, 1, childId, person({ name: 'Mutter Anna', address: 'GEHEIM-Weg', birthDate: '1990-05-06' }), TODAY, NOW)
    for (const viewer of [leitung, traeger]) {
      const sheet = childPrintSheet(db, viewer, childId, ALL, TODAY, NOW)
      expect(sheet.master).toMatchObject({
        familyLanguages: ['Türkisch', 'Deutsch'], cityDistrict: 'Neckarau',
        restricted: { birthPlace: 'GEHEIM-Ort', nationalities: ['GEHEIM-Land', 'türkisch'], livesWith: 'GEHEIM-Vater', registeredOn: '2020-02-03' },
      })
      expect(sheet.family).toEqual({ parentsStatus: 'widowed', siblingsTotal: null, siblingsHere: null, parentFromAbroad: null, familyNote: 'GEHEIM-Familie' })
      expect(sheet.contacts!.find(contact => contact.name === 'Mutter Anna')!.details).toMatchObject({ address: 'GEHEIM-Weg', birthDate: '1990-05-06' })
      expect(childPrintSheet(db, viewer, childId, ['master'], TODAY, NOW).family).toBeNull()
    }
    const lead = asChildViewer(addUser(db, 'gina', 'group_lead', addEmployee(db, 'Gina')))
    const sheet = childPrintSheet(db, lead, childId, ALL, TODAY, NOW)
    expect(sheet.master).toMatchObject({ familyLanguages: ['Türkisch', 'Deutsch'], cityDistrict: 'Neckarau', restricted: null })
    expect(sheet.health).toMatchObject({ healthNotes: 'Brille' })
    expect(sheet.family).toBeNull()
    expect(sheet.contacts!.every(contact => contact.details === null)).toBe(true)
    for (const secret of ['GEHEIM', 'türkisch', 'widowed', '1990-05-06', '2020-02-03']) expect(JSON.stringify(sheet), secret).not.toContain(secret)
  })

  it('sends only the chosen sections (the others null), the contact bans always', () => {
    addContact(db, leitung, 1, childId, person({ name: 'Bernd Fremd', relation: 'Vater', isGuardian: false, mayPickUp: false, contactBan: true, contactBanNote: 'Gerichtsbeschluss', phoneMobile: '0160 999' }), TODAY, NOW)
    const sheet = childPrintSheet(db, leitung, childId, ['health'], TODAY, NOW)
    expect(sheet.sections).toEqual(['health'])
    // Name and birth date always, for the footer of every page.
    expect(sheet).toMatchObject({ firstName: 'Mia', lastName: 'Sonne', birthDate: '2021-05-10' })
    expect(sheet.contactBans).toEqual([{ name: 'Bernd Fremd', note: 'Gerichtsbeschluss' }])
    expect(sheet.master).toBeNull()
    expect(sheet.contacts).toBeNull()
    expect(sheet.consents).toBeNull()
    expect(sheet.notes).toBeNull()
    expect(sheet.school).toBeNull()
    expect(sheet.health).not.toBeNull()
    // The banned person's numbers are nowhere on the sheet.
    expect(JSON.stringify(sheet)).not.toContain('0160 999')
  })

  it('lists the contacts in call order, with the call list of the box „Wichtig“, and never a person with a contact ban', () => {
    addContact(db, leitung, 1, childId, person({ name: 'Oma Gerda', relation: 'Oma', isGuardian: false, callRankHome: 2, phoneMobile: '', phoneHome: '07141 2' }), TODAY, NOW)
    addContact(db, leitung, 1, childId, person({ name: 'Nachbar Paul', relation: 'Nachbar', isGuardian: false, mayPickUp: true }), TODAY, NOW)
    addContact(db, leitung, 1, childId, person({ name: 'Vater Tom', relation: 'Vater', phoneMobile: '0171 5', phoneWork: '0711 3', callRankWork: 3, email: 'tom@example.org' }), TODAY, NOW)
    addContact(db, leitung, 1, childId, person({ name: 'Mutter Anna', phoneMobile: '0170 1', callRankMobile: 1 }), TODAY, NOW)
    addContact(db, leitung, 1, childId, person({ name: 'Verboten', isGuardian: false, mayPickUp: false, contactBan: true, contactBanNote: 'kein Kontakt', phoneHome: '0999', email: 'verboten@example.org' }), TODAY, NOW)
    const sheet = childPrintSheet(db, leitung, childId, ['contacts'], TODAY, NOW)
    expect(sheet.callList).toEqual([
      { name: 'Mutter Anna', relation: 'Mutter', phone: 'mobile', number: '0170 1' },
      { name: 'Oma Gerda', relation: 'Oma', phone: 'home', number: '07141 2' },
      { name: 'Vater Tom', relation: 'Vater', phone: 'work', number: '0711 3' },
      { name: 'Vater Tom', relation: 'Vater', phone: 'mobile', number: '0171 5' },
    ])
    expect(sheet.contacts!.map(contact => contact.name)).toEqual(['Mutter Anna', 'Oma Gerda', 'Vater Tom', 'Nachbar Paul'])
    expect(sheet.contacts![3]!.phones.every(phone => phone.position === null)).toBe(true)
    expect(sheet.contacts![2]).toMatchObject({
      relation: 'Vater', isGuardian: true, mayPickUp: true, email: 'tom@example.org',
      phones: [{ phone: 'mobile', number: '0171 5', position: 4 }, { phone: 'work', number: '0711 3', position: 3 }],
    })
    expect(sheet.contactBans).toEqual([{ name: 'Verboten', note: 'kein Kontakt' }])
    expect(JSON.stringify(sheet)).not.toContain('0999')
    expect(JSON.stringify(sheet)).not.toContain('verboten@example.org')
  })

  it('never carries documents, parent meetings, observation forms or the dated notes', () => {
    const sheet = childPrintSheet(db, leitung, childId, ALL, TODAY, NOW) as unknown as Record<string, unknown>
    for (const key of ['documents', 'meetings', 'developmentDoc', 'forms', 'stamps']) expect(sheet, key).not.toHaveProperty(key)
    expect(Object.keys(sheet).sort()).toEqual([
      'birthDate', 'callList', 'consents', 'contactBans', 'contacts', 'facilityName', 'family', 'firstName', 'health', 'lastName', 'master', 'notes', 'printedAt',
      'printedBy', 'school', 'sections', 'status',
    ])
  })

  it('prints the future school\'s address and numbers only to whoever sees that contact under „Kontakte“', () => {
    const schools = listContacts(db, leitung).categories.find(category => category.name === 'Schulen')!.id
    const open = createContact(db, leitung, school({ categoryId: schools }), NOW)
    const forProvider = createContact(db, traeger, school({ organisation: 'Privatschule', scope: 'all', categoryName: 'Schulen', audience: [] }), NOW)

    db.update(children).set({ futureSchoolContactId: open }).where(eq(children.id, childId)).run()
    expect(childPrintSheet(db, leitung, childId, ['school'], TODAY, NOW).school!.futureSchool).toEqual({
      name: 'Grundschule Süd, Ludwigsburg', outOfScope: false,
      details: { street: 'Schulweg 1', postalCode: '71634', city: 'Ludwigsburg', phone: '07141 1', mobile: '', email: 'gs@example.org' },
    })

    db.update(children).set({ futureSchoolContactId: forProvider }).where(eq(children.id, childId)).run()
    // The Leitung reads the name as in the record, never the details of a contact for the Träger alone.
    expect(childPrintSheet(db, leitung, childId, ['school'], TODAY, NOW).school!.futureSchool).toMatchObject({ details: null })
    expect(JSON.stringify(childPrintSheet(db, leitung, childId, ALL, TODAY, NOW))).not.toContain('Schulweg 1')
    expect(childPrintSheet(db, traeger, childId, ['school'], TODAY, NOW).school!.futureSchool!.details).toMatchObject({ street: 'Schulweg 1' })

    // Without „Kontakte: ansehen“ (a switch since 2026-12-04) the name stays as in the record, the details do not come.
    db.update(children).set({ futureSchoolContactId: open }).where(eq(children.id, childId)).run()
    const withoutContacts = { ...leitung, permissions: new Set([...leitung.permissions].filter(key => !key.startsWith('contacts.'))) }
    expect(childPrintSheet(db, withoutContacts, childId, ['school'], TODAY, NOW).school!.futureSchool)
      .toEqual({ name: 'Grundschule Süd, Ludwigsburg', outOfScope: false, details: null })
  })

  it('reads the record as the record page does: other facility and hidden children 404, the tablet 403', () => {
    const other = addFacility(db, 'Krippe')
    const foreign = addChild(db, other)
    expect(errorCode(() => childPrintSheet(db, leitung, foreign, ALL, TODAY, NOW))).toBe('child_not_found')
    expect(errorCode(() => childPrintSheet(db, leitung, 9999, ALL, TODAY, NOW))).toBe('child_not_found')
    // At the tablet nothing is printed, also for a Leitung who unlocked it.
    expect(errorCode(() => childPrintSheet(db, { ...leitung, onTablet: true }, childId, ALL, TODAY, NOW))).toBe('forbidden')
    // An archived record only for children.manage, as in the record.
    db.update(children).set({ leftOn: '2026-07-31' }).where(eq(children.id, childId)).run()
    const lead = asChildViewer(addUser(db, 'gruppe', 'group_lead', addEmployee(db, 'Gina')), 1)
    expect(errorCode(() => childPrintSheet(db, lead, childId, ALL, TODAY, NOW))).toBe('child_not_found')
    expect(childPrintSheet(db, leitung, childId, ['master'], TODAY, NOW).status).toBe('archived')
  })

  it('keeps a group-scoped viewer to the groups they see', () => {
    const bears = addGroup(db, 1, 'Bären')
    const foxes = addGroup(db, 1, 'Füchse')
    db.update(children).set({ groupId: foxes }).where(eq(children.id, childId)).run()
    const lead = { ...asChildViewer(addUser(db, 'gruppe', 'group_lead', addEmployee(db, 'Gina', { groupId: bears })), 1), groups: { own: bears, readable: [] } }
    expect(errorCode(() => childPrintSheet(db, lead, childId, ALL, TODAY, NOW))).toBe('child_not_found')
    // A group it may only read: printed, as the record is read.
    expect(childPrintSheet(db, { ...lead, groups: { own: bears, readable: [foxes] } }, childId, ['master'], TODAY, NOW).master!.groupName).toBe('Füchse')
    db.update(children).set({ groupId: bears }).where(eq(children.id, childId)).run()
    expect(childPrintSheet(db, lead, childId, ['master'], TODAY, NOW).master!.groupName).toBe('Bären')
  })
})
