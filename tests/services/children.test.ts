import { beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_CONSENT_QUESTIONS } from '../../shared/domain/childConsents'
import type { ChildContactDetails, ChildFamilyInput, ChildMasterInput, ChildContactInput, ChildHealthInput } from '../../shared/types/api'
import type { Db } from '../../server/db/client'
import { createCareType } from '../../server/services/careTypes'
import { addContact, updateContact } from '../../server/services/childContacts'
import { updateChildFamily } from '../../server/services/childFamily'
import { setSchoolCutoff } from '../../server/services/schoolChildren'
import { computedSchoolStart } from '../../shared/domain/schoolStart'
import {
  childSchoolCutoff, createChild, getChild, listBirthdays, listChildren, updateChildConsents, updateChildHealth, updateChildMaster,
} from '../../server/services/children'
import type { ChildActor } from '../../server/lib/childViewer'
import { childContactSchema, childCreateSchema, childFamilySchema, childHealthSchema, childMasterSchema } from '../../server/schemas'
import { answers, questionId } from '../helpers/consents'
import { addChild, addEmployee, addFacility, addGroup, addUser, asChildViewer, createTestDb, errorCode } from '../helpers/fixtures'

const TODAY = '2026-10-09'
const NOW = new Date('2026-10-09T08:30:00.000Z')

const master = (overrides: Partial<ChildMasterInput> = {}): ChildMasterInput => ({
  lastName: 'Meier', firstName: 'Lena', birthDate: '2022-03-15', address: '', groupId: null, careTypeId: null,
  entryDate: '2025-09-01', plannedEntryDate: null, infoMeetingDate: null, schoolStartDate: null, primarySchool: '',
  schoolDistrict: '', keyEducatorId: null, note: '', admissionStatus: 'contract', waitlistedOn: null, ...overrides,
})

const contact = (overrides: Partial<ChildContactInput> = {}): ChildContactInput => ({
  name: 'Anna Meier', relation: 'Mutter', phoneHome: '', phoneMobile: '0170 1', phoneWork: '', isGuardian: true,
  mayPickUp: true, emergencyRank: null, contactBan: false, contactBanNote: '', note: '', ...overrides,
})

const EMPTY_HEALTH: ChildHealthInput = {
  measlesProof: null, measlesProofDate: null, infectionBriefingDate: null, allergies: '', healthNotes: '',
  pediatricianName: '', pediatricianPhone: '', healthInsurance: '', medications: '',
}

describe('child records', () => {
  let db: Db
  let admin: ChildActor
  beforeEach(() => {
    db = createTestDb()
    admin = asChildViewer(addUser(db, 'leitung', 'admin'))
  })

  const names = (items: { lastName: string; firstName: string }[]) => items.map(item => `${item.lastName} ${item.firstName}`)

  describe('lists', () => {
    it('lists active children by group order, children without a group last, then by name', () => {
      const mice = addGroup(db, 1, 'Mäuse')
      const bears = addGroup(db, 1, 'Bären')
      addChild(db, 1, { lastName: 'Zander', firstName: 'Zoe', groupId: bears })
      addChild(db, 1, { lastName: 'Adler', firstName: 'Ben', groupId: bears })
      addChild(db, 1, { lastName: 'Berg', firstName: 'Mia', groupId: mice })
      addChild(db, 1, { lastName: 'Albers', firstName: 'Tom', groupId: null })
      expect(names(listChildren(db, 1, 'active', TODAY, null))).toEqual([
        'Berg Mia', 'Adler Ben', 'Zander Zoe', 'Albers Tom',
      ])
    })

    it('lists the oldest child of a group first, the same birthday by name', () => {
      const bears = addGroup(db, 1, 'Bären')
      const mice = addGroup(db, 1, 'Mäuse')
      addChild(db, 1, { lastName: 'Adler', firstName: 'Ben', groupId: bears, birthDate: '2023-05-01' })
      addChild(db, 1, { lastName: 'Zander', firstName: 'Zoe', groupId: bears, birthDate: '2021-02-10' })
      addChild(db, 1, { lastName: 'Berg', firstName: 'Mia', groupId: bears, birthDate: '2021-02-10' })
      addChild(db, 1, { lastName: 'Albers', firstName: 'Tom', groupId: mice, birthDate: '2020-01-01' })
      expect(names(listChildren(db, 1, 'active', TODAY, null))).toEqual([
        'Berg Mia', 'Zander Zoe', 'Adler Ben', 'Albers Tom',
      ])
    })

    it('keeps planned and archived children out of the active list and shows age, care type and entry', () => {
      const careType = createCareType(db, 1, { name: 'Ganztag', start: 420, end: 960, sortOrder: 0 })
      addChild(db, 1, { lastName: 'Aktiv', birthDate: '2022-03-15', careTypeId: careType.id })
      addChild(db, 1, { lastName: 'Zukunft', entryDate: '2026-11-01' })
      addChild(db, 1, { lastName: 'Ohne', entryDate: null })
      addChild(db, 1, { lastName: 'Weg', leftOn: '2026-10-08' })
      const [only, ...rest] = listChildren(db, 1, 'active', TODAY, null)
      expect(rest).toEqual([])
      expect(only).toMatchObject({
        lastName: 'Aktiv', age: { years: 4, months: 6 }, careTypeName: 'Ganztag', entryDate: '2025-09-01',
        plannedEntryDate: null, groupId: null, hasAllergies: false, hasMedications: false, contactBans: [],
      })
    })

    it('shows allergies and contact bans on the list item', () => {
      const id = addChild(db, 1, { allergies: 'Nüsse' })
      addContact(db, admin, 1, id, contact({ name: 'Karl', mayPickUp: false, contactBan: true, contactBanNote: 'gerichtlich' }), TODAY, NOW)
      addContact(db, admin, 1, id, contact({ name: 'Anna' }), TODAY, NOW)
      const [item] = listChildren(db, 1, 'active', TODAY, null)
      expect(item!.hasAllergies).toBe(true)
      expect(item!.hasMedications).toBe(false)
      expect(item!.contactBans).toEqual([{ name: 'Karl', note: 'gerichtlich' }])
    })

    it('marks children with medications on the list item; blanks are nothing', () => {
      const id = addChild(db, 1)
      updateChildHealth(db, admin, 1, id, { ...EMPTY_HEALTH, medications: 'Asthmaspray bei Bedarf' }, TODAY, NOW)
      addChild(db, 1, { lastName: 'Ohne', birthDate: '2022-01-01' })
      expect(listChildren(db, 1, 'active', TODAY, null).map(item => [item.lastName, item.hasMedications, item.hasAllergies]))
        .toEqual([['Ohne', false, false], ['Muster', true, false]])
      updateChildHealth(db, admin, 1, id, { ...EMPTY_HEALTH, medications: '  \n ' }, TODAY, NOW)
      expect(listChildren(db, 1, 'active', TODAY, null).every(item => !item.hasMedications)).toBe(true)
    })

    it('does not list children of another facility', () => {
      const other = addFacility(db, 'Andere Kita')
      addChild(db, other, { lastName: 'Fremd' })
      addChild(db, 1, { lastName: 'Eigen' })
      expect(names(listChildren(db, 1, 'active', TODAY, null))).toEqual(['Eigen Kind'])
      expect(names(listChildren(db, other, 'active', TODAY, null))).toEqual(['Fremd Kind'])
    })
  })

  describe('record', () => {
    it('creates a child, stamps the master section with the actor and returns the record', () => {
      const group = addGroup(db, 1, 'Mäuse')
      const careType = createCareType(db, 1, { name: 'Halbtag', start: 420, end: 780, sortOrder: 0 })
      const id = createChild(db, admin, 1, master({ groupId: group, careTypeId: careType.id, lastName: '  Meier ' }), NOW)
      const record = getChild(db, admin, id, TODAY)
      expect(record).toMatchObject({
        id, status: 'active', leftOn: null, purgeOn: null, canEdit: true, documents: [],
        master: { lastName: 'Meier', firstName: 'Lena', groupId: group, careTypeId: careType.id },
        health: { measlesProof: null, allergies: '', pediatricianName: '', pediatricianPhone: '', medications: '' },
        contacts: [],
      })
      expect(record.stamps.master).toEqual({ updatedAt: NOW.toISOString(), updatedBy: 'leitung' })
      expect(record.stamps.health).toEqual({ updatedAt: null, updatedBy: null })
      // The facility's questions in their order, nothing answered yet.
      expect(record.consentQuestions.map(question => question.builtinKey)).toEqual(DEFAULT_CONSENT_QUESTIONS.map(question => question.builtinKey))
      expect(record.consents).toEqual({})
    })

    it('rejects blank names, a birth date in the future, bad dates and foreign groups or care types', () => {
      const other = addFacility(db, 'Andere Kita')
      const foreignGroup = addGroup(db, other, 'Fremd')
      const foreignCare = createCareType(db, other, { name: 'Fremd', start: 420, end: 780, sortOrder: 0 })
      expect(errorCode(() => createChild(db, admin, 1, master({ lastName: '  ' }), NOW))).toBe('name_required')
      expect(errorCode(() => createChild(db, admin, 1, master({ firstName: '' }), NOW))).toBe('name_required')
      expect(errorCode(() => createChild(db, admin, 1, master({ birthDate: '2026-10-10' }), NOW))).toBe('birth_date_in_future')
      expect(errorCode(() => createChild(db, admin, 1, master({ birthDate: '2026-10-09' }), NOW))).toBeNull()
      expect(errorCode(() => createChild(db, admin, 1, master({ entryDate: '2026-02-30' }), NOW))).toBe('invalid_date')
      expect(errorCode(() => createChild(db, admin, 1, master({ schoolStartDate: 'morgen' }), NOW))).toBe('invalid_date')
      expect(errorCode(() => createChild(db, admin, 1, master({ groupId: foreignGroup }), NOW))).toBe('group_not_found')
      expect(errorCode(() => createChild(db, admin, 1, master({ careTypeId: foreignCare.id }), NOW))).toBe('care_type_not_found')
    })

    it('updates master data, health and consents and stamps each section', () => {
      const id = createChild(db, admin, 1, master(), NOW)
      const editor = asChildViewer(addUser(db, 'frau-k', 'observer', addEmployee(db, 'Frau K')))
      const later = new Date('2026-10-10T09:00:00.000Z')
      updateChildMaster(db, editor, 1, id, master({ firstName: 'Lea', address: 'Weg 1' }), TODAY, later)
      updateChildHealth(db, editor, 1, id, {
        measlesProof: true, measlesProofDate: '2025-05-01', infectionBriefingDate: '2025-06-01', allergies: 'Nüsse',
        pediatricianName: '  Dr. Sommer, Praxis am Park ', pediatricianPhone: ' 0621 12345 ', healthInsurance: ' AOK ', medications: ' Fiebersaft 5 ml ab 39 °C\n',
      }, TODAY, later)
      updateChildConsents(db, editor, 1, id, answers(db, 1, { artworkDisplay: true, photosDisplay: false, mayTakeTemperature: true, mayApplyPlaster: null }), TODAY, later)
      const record = getChild(db, admin, id, TODAY)
      expect(record.master).toMatchObject({ firstName: 'Lea', address: 'Weg 1' })
      expect(record.health).toEqual({
        measlesProof: true, measlesProofDate: '2025-05-01', infectionBriefingDate: '2025-06-01', allergies: 'Nüsse', healthNotes: '',
        pediatricianName: 'Dr. Sommer, Praxis am Park', pediatricianPhone: '0621 12345', healthInsurance: 'AOK', medications: 'Fiebersaft 5 ml ab 39 °C',
      })
      expect(record.consents).toEqual({
        [questionId(db, 1, 'artworkDisplay')]: true, [questionId(db, 1, 'photosDisplay')]: false, [questionId(db, 1, 'mayTakeTemperature')]: true,
      })
      for (const section of ['master', 'health', 'consents'] as const) {
        expect(record.stamps[section]).toEqual({ updatedAt: later.toISOString(), updatedBy: 'frau-k' })
      }
      expect(record.stamps.contacts).toEqual({ updatedAt: null, updatedBy: null })
    })

    it('stores „Geschlecht“: keine Angabe by default, kept when a save leaves it out, refused when unknown', () => {
      const unset = createChild(db, admin, 1, master(), NOW)
      expect(getChild(db, admin, unset, TODAY).master.gender).toBeNull()
      const id = createChild(db, admin, 1, master({ gender: 'girl' }), NOW)
      expect(getChild(db, admin, id, TODAY).master.gender).toBe('girl')
      // A page from before the field leaves it out (as `master()` does): the stored one stays.
      updateChildMaster(db, admin, 1, id, master({ note: 'alt' }), TODAY, NOW)
      expect(getChild(db, admin, id, TODAY).master).toMatchObject({ gender: 'girl', note: 'alt' })
      updateChildMaster(db, admin, 1, id, master({ gender: 'boy' }), TODAY, NOW)
      expect(getChild(db, admin, id, TODAY).master.gender).toBe('boy')
      updateChildMaster(db, admin, 1, id, master({ gender: null }), TODAY, NOW)
      expect(getChild(db, admin, id, TODAY).master.gender).toBeNull()
      const invalid = master({ gender: 'female' as never })
      expect(errorCode(() => createChild(db, admin, 1, invalid, NOW))).toBe('child_gender_invalid')
      expect(errorCode(() => updateChildMaster(db, admin, 1, id, invalid, TODAY, NOW))).toBe('child_gender_invalid')
      expect(getChild(db, admin, id, TODAY).master.gender).toBeNull()
      // The route's schema: optional, null or one of the two words.
      const body = { ...master(), baseGroupId: null }
      expect(childMasterSchema.parse(body).gender).toBeUndefined()
      expect(childMasterSchema.parse({ ...body, gender: 'girl' }).gender).toBe('girl')
      expect(childCreateSchema.parse({ ...master(), gender: null }).gender).toBeNull()
      for (const gender of ['female', 'Mädchen', '', 1]) expect(childMasterSchema.safeParse({ ...body, gender }).success, String(gender)).toBe(false)
    })

    describe('the voluntary data: Stammdaten, „Familie“ and the details of the Bezugspersonen', () => {
      const RESTRICTED = [
        'birthPlace', 'nationality', 'secondNationality', 'denomination', 'originCountry', 'livesWith', 'registeredOn', 'careRequest',
      ] as const
      const filled = (): Partial<ChildMasterInput> => ({
        birthPlace: ' Mannheim ', nationality: ' deutsch ', secondNationality: 'türkisch', familyLanguage: ' Türkisch ', secondFamilyLanguage: 'Deutsch',
        cityDistrict: ' Neckarau ', denomination: ' evangelisch ', originCountry: 'Türkei ', livesWith: ' beim Vater', registeredOn: '2025-02-03',
        careRequest: ' möglichst bis 15 Uhr ',
      })
      const family = (overrides: Partial<ChildFamilyInput> = {}): ChildFamilyInput => ({
        parentsStatus: 'separated', siblingsTotal: 2, siblingsHere: 1, parentFromAbroad: true, familyNote: ' Oma hilft ', ...overrides,
      })
      const details: ChildContactDetails = {
        salutation: 'Frau', title: 'Dr.', address: 'Weg 2\n68159 Mannheim', birthDate: '1990-05-06', denomination: 'evangelisch',
        nationality: 'deutsch', occupation: 'Ärztin',
      }
      /** The same person at the tablet (Leitung included). */
      const atTablet = (actor: ChildActor): ChildActor => ({ ...actor, onTablet: true })
      const staff = () => {
        const employee = addEmployee(db, 'Mia Mitarbeiterin')
        return asChildViewer({ ...addUser(db, 'mia', 'observer', employee), canEditChildren: true })
      }

      it('stores them trimmed, keine Angabe by default, and keeps what a save leaves out', () => {
        const unset = getChild(db, admin, createChild(db, admin, 1, master(), NOW), TODAY).master
        expect(unset).toMatchObject({
          birthPlace: '', nationality: '', secondNationality: '', familyLanguage: '', secondFamilyLanguage: '', cityDistrict: '', denomination: '',
          originCountry: '', livesWith: '', registeredOn: null, careRequest: '',
        })
        const id = createChild(db, admin, 1, master(filled()), NOW)
        const stored = {
          birthPlace: 'Mannheim', nationality: 'deutsch', secondNationality: 'türkisch', familyLanguage: 'Türkisch', secondFamilyLanguage: 'Deutsch',
          cityDistrict: 'Neckarau', denomination: 'evangelisch', originCountry: 'Türkei', livesWith: 'beim Vater', registeredOn: '2025-02-03',
          careRequest: 'möglichst bis 15 Uhr',
        }
        expect(getChild(db, admin, id, TODAY).master).toMatchObject(stored)
        updateChildMaster(db, admin, 1, id, master({ note: 'alt' }), TODAY, NOW)
        expect(getChild(db, admin, id, TODAY).master).toMatchObject({ ...stored, note: 'alt' })
        // Emptied on purpose: keine Angabe; the second Staatsangehörigkeit moves up, the same one twice is one.
        updateChildMaster(db, admin, 1, id, master({ birthPlace: '', nationality: ' ', familyLanguage: '', registeredOn: null, livesWith: '' }), TODAY, NOW)
        expect(getChild(db, admin, id, TODAY).master).toMatchObject({
          birthPlace: '', nationality: 'türkisch', secondNationality: '', familyLanguage: 'Deutsch', secondFamilyLanguage: '', registeredOn: null,
          livesWith: '', denomination: 'evangelisch',
        })
        updateChildMaster(db, admin, 1, id, master({ secondNationality: 'Türkisch' }), TODAY, NOW)
        expect(getChild(db, admin, id, TODAY).master).toMatchObject({ nationality: 'türkisch', secondNationality: '' })
        expect(errorCode(() => updateChildMaster(db, admin, 1, id, master({ registeredOn: '2026-02-30' }), TODAY, NOW))).toBe('invalid_date')
      })

      it('stores „Familie“ with its own stamp; left out stays, a wrong value is refused', () => {
        const id = createChild(db, admin, 1, master(), NOW)
        expect(getChild(db, admin, id, TODAY).family).toEqual({
          parentsStatus: null, siblingsTotal: null, siblingsHere: null, parentFromAbroad: null, familyNote: '', stamp: { updatedAt: null, updatedBy: null },
        })
        updateChildFamily(db, admin, 1, id, family(), TODAY, NOW)
        updateChildFamily(db, admin, 1, id, { siblingsTotal: 0 }, TODAY, NOW)
        expect(getChild(db, admin, id, TODAY).family).toEqual({
          ...family({ siblingsTotal: 0, familyNote: 'Oma hilft' }), stamp: { updatedAt: NOW.toISOString(), updatedBy: 'leitung' },
        })
        expect(errorCode(() => updateChildFamily(db, admin, 1, id, { parentsStatus: 'ledig' as never }, TODAY, NOW))).toBe('child_parents_status_invalid')
        for (const count of [-1, 31, 1.5]) {
          expect(errorCode(() => updateChildFamily(db, admin, 1, id, { siblingsHere: count }, TODAY, NOW)), String(count)).toBe('child_siblings_invalid')
        }
        expect(errorCode(() => updateChildFamily(db, admin, addFacility(db, 'Krippe'), id, family(), TODAY, NOW))).toBe('child_not_found')
      })

      it('stores the details of a Bezugsperson; left out they stay, wrong dates are refused', () => {
        const id = createChild(db, admin, 1, master(), NOW)
        const plain = addContact(db, admin, 1, id, contact(), TODAY, NOW)
        expect(getChild(db, admin, id, TODAY).contacts[0]).toMatchObject({ salutation: '', title: '', address: '', birthDate: null, occupation: '' })
        updateContact(db, admin, 1, plain, contact({ ...details, title: ' Dr. ' }), TODAY, NOW)
        updateContact(db, admin, 1, plain, contact({ phoneHome: '1' }), TODAY, NOW)
        expect(getChild(db, admin, id, TODAY).contacts[0]).toMatchObject({ ...details, phoneHome: '1' })
        expect(errorCode(() => updateContact(db, admin, 1, plain, contact({ birthDate: '1990-02-30' }), TODAY, NOW))).toBe('invalid_date')
        expect(errorCode(() => updateContact(db, admin, 1, plain, contact({ birthDate: '2026-10-10' }), TODAY, NOW))).toBe('birth_date_in_future')
      })

      it('changes nothing else: Bezugspersonen keep Sorgerecht and Abholen whatever „Eltern sind“ says', () => {
        const id = createChild(db, admin, 1, master(), NOW)
        addContact(db, admin, 1, id, contact(), TODAY, NOW)
        const before = getChild(db, admin, id, TODAY).contacts
        updateChildFamily(db, admin, 1, id, family({ parentsStatus: 'divorced' }), TODAY, NOW)
        expect(getChild(db, admin, id, TODAY).contacts).toEqual(before)
      })

      it('sends the restricted ones only to Leitung and Träger in the office – never to others, never at the tablet', () => {
        const id = createChild(db, admin, 1, master({
          ...filled(), birthPlace: 'GEHEIM-Ort', nationality: 'GEHEIM-Land', secondNationality: 'GEHEIM-Zwei', denomination: 'GEHEIM-Konfession',
          originCountry: 'GEHEIM-Herkunft', livesWith: 'GEHEIM-Vater', registeredOn: '2025-02-03', careRequest: 'GEHEIM-Wunsch',
        }), NOW)
        updateChildFamily(db, admin, 1, id, family({ familyNote: 'GEHEIM-Familie' }), TODAY, NOW)
        addContact(db, admin, 1, id, contact({
          salutation: 'GEHEIM-Anrede', title: 'GEHEIM-Titel', address: 'GEHEIM-Weg', birthDate: '1990-05-06', denomination: 'GEHEIM', nationality: 'GEHEIM',
          occupation: 'GEHEIM-Beruf',
        }), TODAY, NOW)
        const provider = asChildViewer(addUser(db, 'traeger', 'provider'))
        for (const viewer of [admin, provider]) {
          const record = getChild(db, viewer, id, TODAY)
          expect(record.master).toMatchObject({ nationality: 'GEHEIM-Land', livesWith: 'GEHEIM-Vater' })
          expect(record.family).toMatchObject({ parentsStatus: 'separated', familyNote: 'GEHEIM-Familie' })
          expect(record.contacts[0]).toMatchObject({ address: 'GEHEIM-Weg', birthDate: '1990-05-06' })
        }
        const lead = asChildViewer(addUser(db, 'gina', 'group_lead', addEmployee(db, 'Gina')))
        for (const viewer of [lead, staff(), atTablet(lead), atTablet(admin), atTablet(provider)]) {
          const record = getChild(db, viewer, id, TODAY)
          expect(record.master).toMatchObject({ familyLanguage: 'Türkisch', secondFamilyLanguage: 'Deutsch', cityDistrict: 'Neckarau' })
          for (const key of RESTRICTED) expect(record.master, key).not.toHaveProperty(key)
          expect(record.family).toBeNull()
          for (const key of Object.keys(details)) expect(record.contacts[0], key).not.toHaveProperty(key)
          const all = JSON.stringify([record, listChildren(db, 1, 'active', TODAY, viewer)])
          for (const secret of ['GEHEIM', 'separated', 'getrennt lebend', '2025-02-03', '1990-05-06', 'siblings']) expect(all, secret).not.toContain(secret)
        }
      })

      it('keeps them when somebody without the right saves, and refuses any value sent (nothing saved)', () => {
        const id = createChild(db, admin, 1, master(filled()), NOW)
        const before = getChild(db, admin, id, TODAY).master
        for (const actor of [staff(), atTablet(admin)]) {
          // As their form saves it: without the keys.
          updateChildMaster(db, actor, 1, id, master({ note: actor.name, familyLanguage: 'Kurdisch' }), TODAY, NOW)
          expect(getChild(db, admin, id, TODAY).master).toEqual({ ...before, note: actor.name, familyLanguage: 'Kurdisch' })
          // Also the stored value itself is refused: the answer never says whether a guess was right.
          const sent: Partial<ChildMasterInput>[] = [
            { birthPlace: 'Köln' }, { nationality: 'deutsch' }, { nationality: '' }, { secondNationality: '' }, { denomination: '' }, { originCountry: 'Türkei' },
            { livesWith: '' }, { registeredOn: null }, { registeredOn: '2025-02-03' }, { careRequest: '' },
          ]
          for (const values of sent) {
            expect(errorCode(() => updateChildMaster(db, actor, 1, id, master({ note: 'x', ...values }), TODAY, NOW)), JSON.stringify(values)).toBe('forbidden')
            expect(getChild(db, admin, id, TODAY).master).toEqual({ ...before, note: actor.name, familyLanguage: 'Kurdisch' })
          }
        }
      })

      it('keeps „Familie“ and the contact details likewise, and refuses them from everyone else', () => {
        const id = createChild(db, admin, 1, master(), NOW)
        updateChildFamily(db, admin, 1, id, family(), TODAY, NOW)
        const person = addContact(db, admin, 1, id, contact(details), TODAY, NOW)
        const before = getChild(db, admin, id, TODAY)
        for (const actor of [staff(), atTablet(admin)]) {
          expect(errorCode(() => updateChildFamily(db, actor, 1, id, family(), TODAY, NOW))).toBe('forbidden')
          updateContact(db, actor, 1, person, contact({ note: actor.name }), TODAY, NOW)
          expect(getChild(db, admin, id, TODAY).contacts[0]).toEqual({ ...before.contacts[0], note: actor.name })
          for (const values of [{ salutation: '' }, { address: 'Weg 2' }, { birthDate: null }, { occupation: 'x' }] as Partial<ChildContactDetails>[]) {
            expect(errorCode(() => updateContact(db, actor, 1, person, contact(values), TODAY, NOW)), JSON.stringify(values)).toBe('forbidden')
            expect(errorCode(() => addContact(db, actor, 1, id, contact(values), TODAY, NOW)), JSON.stringify(values)).toBe('forbidden')
          }
        }
        expect(getChild(db, admin, id, TODAY).family).toEqual(before.family)
        expect(getChild(db, admin, id, TODAY).contacts).toHaveLength(1)
      })

      it('is optional in the routes\' schemas and limited in length', () => {
        const body = { ...master(), baseGroupId: null }
        for (const key of [...RESTRICTED, 'familyLanguage', 'secondFamilyLanguage', 'cityDistrict'] as const) expect(childMasterSchema.parse(body)[key]).toBeUndefined()
        expect(childCreateSchema.parse({ ...master(), ...filled() })).toMatchObject({ nationality: ' deutsch ', registeredOn: '2025-02-03' })
        expect(childContactSchema.parse(contact())).not.toHaveProperty('address')
        for (const wrong of [{ parentsStatus: 'verheiratet' }, { siblingsTotal: 31 }, { siblingsHere: 1.5 }, { parentFromAbroad: 'ja' }]) {
          expect(childFamilySchema.safeParse({ ...family(), ...wrong }).success, JSON.stringify(wrong)).toBe(false)
        }
        for (const key of ['birthPlace', 'nationality', 'secondNationality', 'familyLanguage', 'secondFamilyLanguage', 'cityDistrict', 'denomination', 'originCountry']) {
          expect(childMasterSchema.safeParse({ ...body, [key]: 'x'.repeat(100) }).success, key).toBe(true)
          expect(childMasterSchema.safeParse({ ...body, [key]: 'x'.repeat(101) }).success, key).toBe(false)
        }
      })
    })

    it('changes only the answers it is given; keine Angabe removes one', () => {
      const id = createChild(db, admin, 1, master(), NOW)
      updateChildConsents(db, admin, 1, id, answers(db, 1, { signalPhotos: true, insectRepellent: false, whatsappPhotos: true }), TODAY, NOW)
      updateChildConsents(db, admin, 1, id, answers(db, 1, { whatsappPhotos: null, signalPhotos: false }), TODAY, NOW)
      expect(getChild(db, admin, id, TODAY).consents)
        .toEqual({ [questionId(db, 1, 'signalPhotos')]: false, [questionId(db, 1, 'insectRepellent')]: false })
    })

    it('stores the Krankenkasse for everyone who sees the Kinderarzt; a save from an older page leaves it alone', () => {
      const id = createChild(db, admin, 1, master(), NOW)
      updateChildHealth(db, admin, 1, id, { ...EMPTY_HEALTH, healthInsurance: ' AOK ' }, TODAY, NOW)
      const { healthInsurance: _, ...older } = EMPTY_HEALTH
      updateChildHealth(db, admin, 1, id, { ...older, allergies: 'Nüsse' }, TODAY, NOW)
      const staff = asChildViewer(addUser(db, 'mia', 'observer', addEmployee(db, 'Mia Mitarbeiterin')))
      for (const viewer of [admin, staff, { ...staff, onTablet: true }]) {
        expect(getChild(db, viewer, id, TODAY).health).toMatchObject({ healthInsurance: 'AOK', allergies: 'Nüsse' })
      }
    })

    it('stores the Gesundheitshinweise for everyone who sees the allergies; a save from an older page leaves them alone', () => {
      const id = createChild(db, admin, 1, master(), NOW)
      updateChildHealth(db, admin, 1, id, { ...EMPTY_HEALTH, healthNotes: ' Brille ' }, TODAY, NOW)
      const { healthNotes: _, ...older } = EMPTY_HEALTH
      updateChildHealth(db, admin, 1, id, older, TODAY, NOW)
      const staff = asChildViewer(addUser(db, 'mia', 'observer', addEmployee(db, 'Mia Mitarbeiterin')))
      for (const viewer of [admin, staff, { ...staff, onTablet: true }]) {
        expect(getChild(db, viewer, id, TODAY).health.healthNotes).toBe('Brille')
        expect(listChildren(db, 1, 'active', TODAY, viewer)).toMatchObject([{ hasHealthNotes: true, hasAllergies: false }])
      }
    })

    it('validates updates like creation', () => {
      const id = createChild(db, admin, 1, master(), NOW)
      expect(errorCode(() => updateChildMaster(db, admin, 1, id, master({ lastName: ' ' }), TODAY, NOW))).toBe('name_required')
      expect(errorCode(() => updateChildMaster(db, admin, 1, id, master({ birthDate: '2026-10-10' }), TODAY, NOW)))
        .toBe('birth_date_in_future')
      expect(errorCode(() => updateChildHealth(db, admin, 1, id, {
        measlesProof: null, measlesProofDate: '31.12.2025', infectionBriefingDate: null, allergies: '', pediatricianName: '', pediatricianPhone: '', medications: '',
      }, TODAY, NOW))).toBe('invalid_date')
    })

    it('accepts the Kinderarzt and the medications up to their length, and accepts a save without them', () => {
      const ok = (values: Partial<ChildHealthInput>) => childHealthSchema.safeParse({ ...EMPTY_HEALTH, ...values }).success
      expect(ok({ pediatricianName: 'x'.repeat(200), pediatricianPhone: '0'.repeat(50), medications: 'm'.repeat(2000) })).toBe(true)
      expect(ok({ pediatricianName: 'x'.repeat(201) })).toBe(false)
      expect(ok({ pediatricianPhone: '0'.repeat(51) })).toBe(false)
      expect(ok({ medications: 'm'.repeat(2001) })).toBe(false)
      // A page loaded before the update sends none of them: still valid.
      const { pediatricianName: _n, pediatricianPhone: _p, medications: _m, ...oldForm } = EMPTY_HEALTH
      expect(childHealthSchema.parse(oldForm)).toEqual(oldForm)
    })

    it('keeps the stored Kinderarzt and medications when a save leaves them out (a page from before the update)', () => {
      const id = createChild(db, admin, 1, master(), NOW)
      updateChildHealth(db, admin, 1, id, {
        ...EMPTY_HEALTH, pediatricianName: 'Dr. Sommer', pediatricianPhone: '0621 12345', medications: 'Notfallspray',
      }, TODAY, NOW)
      const { pediatricianName: _n, pediatricianPhone: _p, medications: _m, ...oldForm } = EMPTY_HEALTH
      updateChildHealth(db, admin, 1, id, { ...oldForm, allergies: ' Kiwi ' }, TODAY, NOW)
      expect(getChild(db, admin, id, TODAY).health).toMatchObject({
        allergies: 'Kiwi', pediatricianName: 'Dr. Sommer', pediatricianPhone: '0621 12345', medications: 'Notfallspray',
      })
      // Only the one given changes; an empty one clears.
      updateChildHealth(db, admin, 1, id, { ...oldForm, medications: '' }, TODAY, NOW)
      expect(getChild(db, admin, id, TODAY).health).toMatchObject({ pediatricianName: 'Dr. Sommer', medications: '' })
    })

    it('answers child_not_found for children of another facility and for unknown ids', () => {
      const other = addFacility(db, 'Andere Kita')
      const foreign = addChild(db, other)
      expect(errorCode(() => getChild(db, admin, foreign, TODAY))).toBe('child_not_found')
      expect(errorCode(() => getChild(db, admin, 9999, TODAY))).toBe('child_not_found')
      expect(errorCode(() => updateChildMaster(db, admin, 1, foreign, master(), TODAY, NOW))).toBe('child_not_found')
      expect(errorCode(() => updateChildHealth(db, admin, 1, foreign, {
        measlesProof: null, measlesProofDate: null, infectionBriefingDate: null, allergies: '', pediatricianName: '', pediatricianPhone: '', medications: '',
      }, TODAY, NOW))).toBe('child_not_found')
    })

    it('hides archived children from non-managers and shows managers a read-only record', () => {
      const id = addChild(db, 1, { leftOn: '2026-09-30' })
      const observer = asChildViewer(addUser(db, 'mitarbeiter', 'observer', addEmployee(db, 'Mit Arbeiter')))
      expect(errorCode(() => getChild(db, observer, id, TODAY))).toBe('child_not_found')
      const record = getChild(db, admin, id, TODAY)
      expect(record).toMatchObject({ status: 'archived', leftOn: '2026-09-30', canEdit: false })
    })

    it('rejects every update of an archived child: child_archived for managers, child_not_found for a Mitarbeiter', () => {
      const id = addChild(db, 1, { leftOn: '2026-09-30' })
      const editor = asChildViewer({ ...addUser(db, 'editor', 'observer', addEmployee(db, 'Editor')), canEditChildren: true })
      const health = {
        measlesProof: null, measlesProofDate: null, infectionBriefingDate: null, allergies: '', pediatricianName: '', pediatricianPhone: '', medications: '',
      }
      const consents = answers(db, 1, { artworkDisplay: true })
      expect(errorCode(() => updateChildMaster(db, admin, 1, id, master(), TODAY, NOW))).toBe('child_archived')
      expect(errorCode(() => updateChildHealth(db, admin, 1, id, health, TODAY, NOW))).toBe('child_archived')
      expect(errorCode(() => updateChildConsents(db, admin, 1, id, consents, TODAY, NOW))).toBe('child_archived')
      expect(errorCode(() => updateChildMaster(db, editor, 1, id, master(), TODAY, NOW))).toBe('child_not_found')
      expect(errorCode(() => updateChildHealth(db, editor, 1, id, health, TODAY, NOW))).toBe('child_not_found')
      expect(errorCode(() => updateChildConsents(db, editor, 1, id, consents, TODAY, NOW))).toBe('child_not_found')
    })

    it('lets only editors edit: canEdit follows the permission', () => {
      const id = addChild(db, 1)
      const plain = asChildViewer(addUser(db, 'plain', 'observer', addEmployee(db, 'Plain')))
      const allowed = asChildViewer({ ...addUser(db, 'allowed', 'observer', addEmployee(db, 'Allowed')), canEditChildren: true })
      expect(getChild(db, plain, id, TODAY).canEdit).toBe(false)
      expect(getChild(db, allowed, id, TODAY).canEdit).toBe(true)
      expect(getChild(db, admin, id, TODAY).canEdit).toBe(true)
    })

    it('returns the contacts of the record in their order and stores the leaving day', () => {
      const id = addChild(db, 1, { leftOn: '2026-12-31' })
      addContact(db, admin, 1, id, contact({ name: 'Erste' }), TODAY, NOW)
      addContact(db, admin, 1, id, contact({ name: 'Zweite' }), TODAY, NOW)
      const record = getChild(db, admin, id, TODAY)
      expect(record.status).toBe('active')
      expect(record.leftOn).toBe('2026-12-31')
      expect(record.contacts.map(item => item.name)).toEqual(['Erste', 'Zweite'])
    })
  })

  describe('birthdays', () => {
    it('lists the next birthday of active children sorted by date, with the age they turn', () => {
      addChild(db, 1, { lastName: 'Spaet', firstName: 'A', birthDate: '2021-12-24' })
      addChild(db, 1, { lastName: 'Heute', firstName: 'B', birthDate: '2022-10-09' })
      addChild(db, 1, { lastName: 'Schalt', firstName: 'C', birthDate: '2020-02-29' })
      addChild(db, 1, { lastName: 'Vorbei', firstName: 'D', birthDate: '2022-01-05' })
      const groupId = addGroup(db, 1, 'Mäuse')
      addChild(db, 1, { lastName: 'Gruppe', firstName: 'E', birthDate: '2023-10-12', groupId })
      addChild(db, 1, { lastName: 'Weg', firstName: 'F', birthDate: '2022-10-10', leftOn: '2026-09-01' })
      addChild(db, 1, { lastName: 'Neu', firstName: 'G', birthDate: '2022-10-11', entryDate: '2026-12-01' })
      addChild(db, addFacility(db, 'Andere Kita'), { lastName: 'Fremd', birthDate: '2022-10-10' })
      const result = listBirthdays(db, 1, TODAY, null)
      expect(result.map(item => [item.name, item.date, item.turns])).toEqual([
        ['B Heute', '2026-10-09', 4],
        ['E Gruppe', '2026-10-12', 3],
        ['A Spaet', '2026-12-24', 5],
        ['D Vorbei', '2027-01-05', 5],
        ['C Schalt', '2027-02-28', 7],
      ])
      expect(result[1]).toMatchObject({ groupId, birthDate: '2023-10-12' })
      expect(result[0]!.childId).toBeGreaterThan(0)
    })
  })

  describe('school start', () => {
    // Born 1 July 2021: with the default cutoff (30 June, 6 years) school starts on 1 September 2028.
    const BIRTH = '2021-07-01'
    let editor: ChildActor
    let provider: ChildActor
    beforeEach(() => {
      editor = asChildViewer({ ...addUser(db, 'editor', 'observer', addEmployee(db, 'Editor')), canEditChildren: true })
      provider = asChildViewer(addUser(db, 'traeger', 'provider'))
    })
    const stored = (id: number) => getChild(db, admin, id, TODAY).master.schoolStartDate

    it('refuses a school start from a Mitarbeiter when creating and stores nothing', () => {
      expect(errorCode(() => createChild(db, editor, 1, master({ birthDate: BIRTH, schoolStartDate: '2029-09-01' }), NOW)))
        .toBe('school_start_managers_only')
      expect(listChildren(db, 1, 'active', TODAY, null)).toEqual([])
    })

    it('keeps the school start of a child a Mitarbeiter creates automatic: nothing stored, the computed one counts', () => {
      const id = createChild(db, editor, 1, master({ birthDate: BIRTH }), NOW)
      const record = getChild(db, admin, id, TODAY)
      expect(record.master.schoolStartDate).toBeNull()
      expect(record.computedSchoolStart).toBe('2028-09-01')
      // It keeps following the cutoff.
      setSchoolCutoff(db, 1, { cutoffMonth: 7, cutoffDay: 1, ageYears: 6 })
      expect(getChild(db, admin, id, TODAY).computedSchoolStart).toBe('2027-09-01')
    })

    it('refuses a Mitarbeiter setting, changing or clearing the school start in the master data', () => {
      const automatic = createChild(db, admin, 1, master({ birthDate: BIRTH }), NOW)
      expect(errorCode(() => updateChildMaster(db, editor, 1, automatic, master({ birthDate: BIRTH, schoolStartDate: '2029-09-01' }), TODAY, NOW)))
        .toBe('school_start_managers_only')
      expect(stored(automatic)).toBeNull()
      const manual = createChild(db, admin, 1, master({ birthDate: BIRTH, schoolStartDate: '2029-09-01' }), NOW)
      expect(errorCode(() => updateChildMaster(db, editor, 1, manual, master({ birthDate: BIRTH, schoolStartDate: '2030-09-01' }), TODAY, NOW)))
        .toBe('school_start_managers_only')
      expect(errorCode(() => updateChildMaster(db, editor, 1, manual, master({ birthDate: BIRTH, schoolStartDate: null }), TODAY, NOW)))
        .toBe('school_start_managers_only')
      expect(stored(manual)).toBe('2029-09-01')
    })

    it('keeps a stored school start when a Mitarbeiter saves other master data', () => {
      const id = createChild(db, admin, 1, master({ birthDate: BIRTH, schoolStartDate: '2029-09-01' }), NOW)
      updateChildMaster(db, editor, 1, id, { ...getChild(db, editor, id, TODAY).master, note: 'neu' }, TODAY, NOW)
      expect(getChild(db, admin, id, TODAY).master).toMatchObject({ note: 'neu', schoolStartDate: '2029-09-01' })
    })

    it('keeps the stored school start when a Mitarbeiter leaves the field out, even one changed since their form was loaded', () => {
      const id = createChild(db, admin, 1, master({ birthDate: BIRTH }), NOW)
      const { schoolStartDate: _, ...loaded } = getChild(db, editor, id, TODAY).master
      updateChildMaster(db, admin, 1, id, master({ birthDate: BIRTH, schoolStartDate: '2029-09-01' }), TODAY, NOW)
      updateChildMaster(db, editor, 1, id, { ...loaded, note: 'neu' }, TODAY, NOW)
      expect(getChild(db, admin, id, TODAY).master).toMatchObject({ note: 'neu', schoolStartDate: '2029-09-01' })
    })

    it('lets Leitung and Träger set, change and clear the school start', () => {
      const id = createChild(db, admin, 1, master({ birthDate: BIRTH, schoolStartDate: '2029-09-01' }), NOW)
      expect(stored(id)).toBe('2029-09-01')
      updateChildMaster(db, provider, 1, id, master({ birthDate: BIRTH, schoolStartDate: '2030-09-01' }), TODAY, NOW)
      expect(stored(id)).toBe('2030-09-01')
      updateChildMaster(db, admin, 1, id, master({ birthDate: BIRTH, schoolStartDate: null }), TODAY, NOW)
      expect(stored(id)).toBeNull()
      expect(createChild(db, provider, 1, master({ birthDate: BIRTH, schoolStartDate: '2029-09-01' }), NOW)).toBeGreaterThan(0)
    })

    it('gives the child pages the cutoff the record computes the school start with', () => {
      setSchoolCutoff(db, 1, { cutoffMonth: 7, cutoffDay: 1, ageYears: 6 })
      const id = createChild(db, editor, 1, master({ birthDate: BIRTH }), NOW)
      const preview = computedSchoolStart(BIRTH, childSchoolCutoff(db, editor))
      expect(preview).toBe(getChild(db, editor, id, TODAY).computedSchoolStart)
      expect(preview).toBe('2027-09-01')
    })
  })
})
