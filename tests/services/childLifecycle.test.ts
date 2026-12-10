import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import { moveChildToFacility } from '../../server/services/childMoves'
import { childAttendanceDays, childAttendanceStays, childContacts, childDocuments, children, documentTypes, forms } from '../../server/db/schema'
import { DEFAULT_DOCUMENT_TYPES } from '../../server/db/seed'
import { getChildRetentionYears, setChildRetentionYears } from '../../server/services/appSettings'
import { createCareType } from '../../server/services/careTypes'
import { addContact } from '../../server/services/childContacts'
import {
  deleteChild, deleteChildRecord, getChild, leaveChild, listArchive, unleaveChild,
} from '../../server/services/children'
import { listDocumentTypes } from '../../server/services/documentTypes'
import type { ChildActor } from '../../server/lib/childViewer'
import {
  addChild, addEmployee, addFacility, addGroup, addUser, asChildViewer, createTestDb, documentTypeId, errorCode,
} from '../helpers/fixtures'

const TODAY = '2026-10-09'

function addDocument(db: Db, childId: number, typeId: number, title = 'Datei'): number {
  return db.insert(childDocuments).values({
    childId, documentTypeId: typeId, title, mimeType: 'application/pdf', size: 4, data: Buffer.from('%PDF'),
    uploadedAt: '2026-01-01T00:00:00.000Z',
  }).returning({ id: childDocuments.id }).get().id
}

function addRawContact(db: Db, childId: number): void {
  db.insert(childContacts).values({ childId, name: 'Anna', relation: 'Mutter' }).run()
}

describe('leaving, archive and automatic deletion of children', () => {
  let db: Db
  let admin: ChildActor
  beforeEach(() => {
    db = createTestDb()
    admin = asChildViewer(addUser(db, 'leitung', 'admin'))
  })

  const leftOnOf = (id: number) => db.select().from(children).where(eq(children.id, id)).get()!.leftOn

  describe('retention setting', () => {
    it('defaults to 3 years and stores whole years from 1 to 10', () => {
      expect(getChildRetentionYears(db)).toBe(3)
      setChildRetentionYears(db, 10)
      expect(getChildRetentionYears(db)).toBe(10)
      setChildRetentionYears(db, 1)
      expect(getChildRetentionYears(db)).toBe(1)
    })

    it.each([0, 11, 2.5, -3, Number.NaN])('refuses %s years', (years) => {
      setChildRetentionYears(db, 4)
      expect(errorCode(() => setChildRetentionYears(db, years))).toBe('invalid_retention')
      expect(getChildRetentionYears(db)).toBe(4)
    })
  })

  describe('leaving and the archive', () => {
    it('keeps the child active on the leaving day and archives it the day after', () => {
      const id = addChild(db, 1, { lastName: 'Meier', firstName: 'Lena' })
      leaveChild(db, 1, id, TODAY, TODAY)
      expect(getChild(db, admin, id, TODAY).status).toBe('active')
      expect(listArchive(db, 1, TODAY)).toEqual([])
      expect(getChild(db, admin, id, '2026-10-10').status).toBe('archived')
      expect(listArchive(db, 1, '2026-10-10')).toEqual([
        { id, name: 'Lena Meier', leftOn: TODAY, purgeOn: '2029-10-09', accidentHold: null, movedTo: null, movedBeforeStart: null, canUnleave: true },
      ])
    })

    it('shows the purge date to managers only, and only for a child who has left', () => {
      const id = addChild(db, 1)
      const staff = asChildViewer(addUser(db, 'anna', 'observer', addEmployee(db, 'Anna')))
      expect(getChild(db, admin, id, TODAY).purgeOn).toBeNull()
      leaveChild(db, 1, id, TODAY, TODAY)
      expect(getChild(db, admin, id, TODAY).purgeOn).toBe('2029-10-09')
      expect(getChild(db, staff, id, TODAY).purgeOn).toBeNull()
      setChildRetentionYears(db, 5)
      expect(getChild(db, admin, id, TODAY).purgeOn).toBe('2031-10-09')
    })

    it('lists the archive of the facility only, the latest leaving first', () => {
      const krippe = addFacility(db, 'Krippe')
      const older = addChild(db, 1, { lastName: 'Alt', firstName: 'Anna', leftOn: '2026-01-31' })
      const newer = addChild(db, 1, { lastName: 'Neu', firstName: 'Ben', leftOn: '2026-09-30' })
      addChild(db, 1, { lastName: 'Aktiv', firstName: 'Carl' })
      addChild(db, krippe, { lastName: 'Fremd', firstName: 'Dora', leftOn: '2026-01-31' })
      expect(listArchive(db, 1, TODAY).map(child => child.id)).toEqual([newer, older])
    })

    it('accepts a leaving date up to one year in the past, not earlier', () => {
      const id = addChild(db, 1)
      expect(errorCode(() => leaveChild(db, 1, id, '2025-10-08', TODAY))).toBe('left_on_too_early')
      expect(leftOnOf(id)).toBeNull()
      leaveChild(db, 1, id, '2025-10-09', TODAY)
      expect(leftOnOf(id)).toBe('2025-10-09')
      leaveChild(db, 1, id, '2027-03-31', TODAY)
      expect(leftOnOf(id)).toBe('2027-03-31')
    })

    it('refuses a leaving date before the entry (also before the move day of a record moved in), accepts the entry day', () => {
      const planned = addChild(db, 1, { entryDate: '2027-01-01' })
      const refused = () => {
        try {
          leaveChild(db, 1, planned, '2026-10-20', TODAY)
        } catch (error) {
          return error as { statusCode: number; code: string; details?: unknown }
        }
        return null
      }
      expect(refused()).toMatchObject({ statusCode: 400, code: 'left_on_before_entry', details: { entryDate: '2027-01-01', movedIn: false, started: false } })
      expect(errorCode(() => leaveChild(db, 1, planned, '2026-12-31', TODAY))).toBe('left_on_before_entry')
      expect(leftOnOf(planned)).toBeNull()
      leaveChild(db, 1, planned, '2027-01-01', TODAY)
      expect(leftOnOf(planned)).toBe('2027-01-01')
      // A started child: the entry day is the earliest; the year-back rule stays.
      const started = addChild(db, 1, { entryDate: '2026-09-01' })
      expect(errorCode(() => leaveChild(db, 1, started, '2026-08-31', TODAY))).toBe('left_on_before_entry')
      leaveChild(db, 1, started, '2026-09-01', TODAY)
      expect(leftOnOf(started)).toBe('2026-09-01')
      // Moved in on 1 October: not before that day, although the entry was earlier.
      const movedIn = addChild(db, 1, { entryDate: '2025-09-01' })
      db.update(children).set({ facilitySince: '2026-10-01' }).where(eq(children.id, movedIn)).run()
      expect(errorCode(() => leaveChild(db, 1, movedIn, '2026-09-30', TODAY))).toBe('left_on_before_entry')
      // The details tell the page which text fits: the move day, and for a started child no word about deleting.
      const detailsOf = (id: number, day: string) => {
        try {
          leaveChild(db, 1, id, day, TODAY)
        } catch (error) {
          return (error as { details?: unknown }).details
        }
        return null
      }
      expect(detailsOf(movedIn, '2026-09-30')).toEqual({ entryDate: '2026-10-01', movedIn: true, started: true })
      expect(detailsOf(started, '2026-08-31')).toEqual({ entryDate: '2026-09-01', movedIn: false, started: true })
      // The record names that first day for the form's earliest date.
      expect(getChild(db, admin, movedIn, TODAY).recordStart).toBe('2026-10-01')
      expect(getChild(db, admin, planned, TODAY).recordStart).toBe('2027-01-01')
      leaveChild(db, 1, movedIn, '2026-10-01', TODAY)
      // Without entry day only the year-back rule applies.
      const noEntry = addChild(db, 1, { entryDate: null })
      expect(getChild(db, admin, noEntry, TODAY).recordStart).toBeNull()
      leaveChild(db, 1, noEntry, '2026-01-01', TODAY)
      expect(leftOnOf(noEntry)).toBe('2026-01-01')
    })

    it('deletes a child that has not started („Kind löschen“) with everything „Sofort löschen“ removes; a started one is refused', () => {
      const planned = addChild(db, 1, { entryDate: '2027-01-01' })
      const started = addChild(db, 1, { entryDate: '2026-09-01' })
      for (const id of [planned, started]) {
        addRawContact(db, id)
        addDocument(db, id, documentTypeId(db, 1, 'Sonstiges'))
        db.insert(forms).values({
          facilityId: 1, kind: 'child', title: 'Bogen', content: '{"sections":[]}', childId: id, formDate: '2026-10-01', createdAt: 'x', updatedAt: 'x',
        }).run()
      }
      expect(errorCode(() => deleteChildRecord(db, admin, 1, started, TODAY))).toBe('child_delete_use_archive')
      deleteChildRecord(db, admin, 1, planned, TODAY)
      expect(db.select().from(children).all().map(row => row.id)).toEqual([started])
      for (const table of [childContacts, childDocuments, forms]) {
        expect(db.select().from(table).all().map(row => row.childId)).toEqual([started])
      }
    })

    it('refuses to delete a planned child with attendance: its entry day was moved into the future by mistake', () => {
      const attended = addChild(db, 1, { entryDate: '2027-09-01' })
      const day = db.insert(childAttendanceDays).values({ childId: attended, date: '2026-09-15' }).returning({ id: childAttendanceDays.id }).get().id
      db.insert(childAttendanceStays).values({ dayId: day, arrived: 480, left: 720 }).run()
      expect(getChild(db, admin, attended, TODAY).status).toBe('planned')
      const refused = (() => {
        try {
          deleteChildRecord(db, admin, 1, attended, TODAY)
        } catch (error) {
          return error
        }
        return null
      })()
      expect(refused).toMatchObject({ statusCode: 409, code: 'child_has_attendance' })
      expect(db.select().from(children).all().map(row => row.id)).toEqual([attended])
      // An absence day counts as well (it is a day of the attendance list).
      const absent = addChild(db, 1, { entryDate: '2027-09-01' })
      db.insert(childAttendanceDays).values({ childId: absent, date: '2026-09-16', absence: 'sick' }).run()
      expect(errorCode(() => deleteChildRecord(db, admin, 1, absent, TODAY))).toBe('child_has_attendance')
    })

    it('takes a leaving date back', () => {
      const id = addChild(db, 1, { leftOn: '2026-09-30' })
      expect(getChild(db, admin, id, TODAY).status).toBe('archived')
      unleaveChild(db, 1, id, TODAY)
      const record = getChild(db, admin, id, TODAY)
      expect(record.status).toBe('active')
      expect(record.leftOn).toBeNull()
      expect(record.purgeOn).toBeNull()
    })

    it('answers child_not_found for unknown children and those of another facility', () => {
      const krippe = addFacility(db, 'Krippe')
      const foreign = addChild(db, krippe, { leftOn: '2026-01-31' })
      expect(errorCode(() => leaveChild(db, 1, foreign, TODAY, TODAY))).toBe('child_not_found')
      expect(errorCode(() => unleaveChild(db, 1, foreign, TODAY))).toBe('child_not_found')
      expect(errorCode(() => deleteChild(db, 1, foreign))).toBe('child_not_found')
      expect(errorCode(() => leaveChild(db, 1, 999, TODAY, TODAY))).toBe('child_not_found')
      expect(leftOnOf(foreign)).toBe('2026-01-31')
    })

    it('deletes a child at once with its contacts and documents', () => {
      const id = addChild(db, 1, { leftOn: '2026-09-30' })
      const other = addChild(db, 1)
      addContact(db, admin, 1, id, {
        name: 'Anna', relation: 'Mutter', phoneHome: '', phoneMobile: '1', phoneWork: '', isGuardian: true,
        mayPickUp: true, emergencyRank: null, contactBan: false, contactBanNote: '', note: '',
      }, '2026-09-01')
      const sonstiges = documentTypeId(db, 1, 'Sonstiges')
      const kept = addDocument(db, other, sonstiges)
      addDocument(db, id, sonstiges)
      deleteChild(db, 1, id)
      expect(db.select().from(children).all().map(row => row.id)).toEqual([other])
      expect(db.select().from(childContacts).all()).toEqual([])
      expect(db.select().from(childDocuments).all().map(row => row.id)).toEqual([kept])
    })

    it('lets only the Träger delete an archived record; the Leitung deletes waitlist and planned children, no active one', () => {
      const provider = asChildViewer(addUser(db, 'traeger', 'provider'))
      const archived = addChild(db, 1, { leftOn: '2026-09-30' })
      const leavingToday = addChild(db, 1, { leftOn: TODAY })
      const waitlist = addChild(db, 1, { admissionStatus: 'waitlist', entryDate: null, waitlistedOn: '2026-05-01' })
      const planned = addChild(db, 1, { entryDate: '2026-12-01' })
      const active = addChild(db, 1)
      expect(errorCode(() => deleteChildRecord(db, admin, 1, archived, TODAY))).toBe('archived_child_provider_only')
      expect(leftOnOf(archived)).toBe('2026-09-30')
      // A child in care leaves first and goes through the archive, for the Träger too.
      for (const actor of [admin, provider]) {
        for (const id of [leavingToday, active]) expect(errorCode(() => deleteChildRecord(db, actor, 1, id, TODAY))).toBe('child_delete_use_archive')
      }
      for (const id of [waitlist, planned]) deleteChildRecord(db, admin, 1, id, TODAY)
      deleteChildRecord(db, provider, 1, archived, TODAY)
      expect(db.select().from(children).all().map(row => row.id)).toEqual([leavingToday, active])
      expect(errorCode(() => deleteChildRecord(db, admin, 1, 999, TODAY))).toBe('child_not_found')
    })

    it('refuses a planned child with accident reports (kept 5 years), and the archive names them for „Sofort löschen“', () => {
      const provider = asChildViewer(addUser(db, 'traeger', 'provider'))
      const accident = (childId: number, formDate: string) => db.insert(forms).values({
        facilityId: 1, kind: 'accident', title: 'Unfallanzeige', content: '{"sections":[]}', childId, formDate,
        createdAt: `${formDate}T10:00:00.000Z`, updatedAt: `${formDate}T10:00:00.000Z`,
      }).run()
      const planned = addChild(db, 1, { entryDate: '2026-12-01' })
      const noReport = addChild(db, 1, { firstName: 'Ida', entryDate: '2026-12-01' })
      accident(planned, '2026-10-01')
      expect(errorCode(() => deleteChildRecord(db, admin, 1, planned, TODAY))).toBe('child_has_accident_reports')
      // The record says so up front: the page offers leaving from the entry day on instead of „Kind löschen“.
      expect(getChild(db, admin, planned, TODAY)).toMatchObject({ status: 'planned', hasAccidentReports: true, recordStart: '2026-12-01' })
      expect(getChild(db, admin, noReport, TODAY).hasAccidentReports).toBe(false)
      leaveChild(db, 1, planned, '2026-12-01', TODAY)
      expect(leftOnOf(planned)).toBe('2026-12-01')
      const archived = addChild(db, 1, { firstName: 'Mia', leftOn: '2026-09-30' })
      accident(archived, '2020-05-01') // older than 5 years: not named
      accident(archived, '2025-03-01')
      accident(archived, '2026-02-01')
      const plain = addChild(db, 1, { firstName: 'Ole', leftOn: '2026-09-29' })
      expect(listArchive(db, 1, TODAY).map(row => [row.id, row.accidentHold])).toEqual([
        [archived, { reports: 2, until: '2031-02-01' }], [plain, null],
      ])
      // The record names the later purge day too (otherwise 3 years after leaving: 2029-09-30).
      expect(getChild(db, admin, archived, TODAY).purgeOn).toBe('2031-02-01')
      expect(getChild(db, admin, plain, TODAY).purgeOn).toBe('2029-09-29')
      // The Träger may still delete it at once (after the second question in the archive); the reports go with it.
      deleteChildRecord(db, provider, 1, archived, TODAY)
      expect(db.select().from(forms).where(eq(forms.childId, archived)).all()).toEqual([])
    })
  })

  describe('moving to another facility', () => {
    const customType = (facilityId: number) =>
      db.insert(documentTypes).values({ facilityId, name: 'Fotoerlaubnis', sortOrder: 9 }).returning().get().id
    const typeOf = (docId: number) => db.select().from(childDocuments).where(eq(childDocuments.id, docId)).get()!.documentTypeId
    /** The type of the new record's copy of the document with this title. */
    const copiedTypeOf = (childId: number, title: string) => db.select().from(childDocuments).where(eq(childDocuments.childId, childId)).all()
      .find(doc => doc.title === title)!.documentTypeId

    it('makes a new record without group and care type there, with the document types remapped; the old one keeps its own', () => {
      const krippe = addFacility(db, 'Krippe')
      const group = addGroup(db, 1, 'Mäuse')
      const careType = createCareType(db, 1, { name: 'Ganztag', start: 420, end: 960 }).id
      const id = addChild(db, 1, { groupId: group, careTypeId: careType })
      const measles = addDocument(db, id, documentTypeId(db, 1, 'Masernnachweis'), 'Masern')
      addDocument(db, id, customType(1), 'Foto')
      addRawContact(db, id)

      const newId = moveChildToFacility(db, id, krippe)

      const row = db.select().from(children).where(eq(children.id, newId)).get()!
      expect(row.facilityId).toBe(krippe)
      expect(row.groupId).toBeNull()
      expect(row.careTypeId).toBeNull()
      expect(copiedTypeOf(newId, 'Masern')).toBe(documentTypeId(db, krippe, 'Masernnachweis'))
      expect(copiedTypeOf(newId, 'Foto')).toBe(documentTypeId(db, krippe, 'Sonstiges'))
      expect(typeOf(measles)).toBe(documentTypeId(db, 1, 'Masernnachweis'))
      expect(db.select().from(childContacts).all()).toHaveLength(2)
      expect(listDocumentTypes(db, krippe)).toHaveLength(DEFAULT_DOCUMENT_TYPES.length)
      expect(db.select().from(children).where(eq(children.id, id)).get()).toMatchObject({ facilityId: 1, groupId: group, careTypeId: careType })
    })

    it('creates "Sonstiges" with the default flags in a facility that lacks it', () => {
      const krippe = addFacility(db, 'Krippe')
      db.delete(documentTypes).where(eq(documentTypes.id, documentTypeId(db, krippe, 'Sonstiges'))).run()
      const id = addChild(db, 1)
      addDocument(db, id, customType(1))

      const newId = moveChildToFacility(db, id, krippe)
      const doc = db.select().from(childDocuments).where(eq(childDocuments.childId, newId)).get()!.id

      const others = listDocumentTypes(db, krippe).filter(type => type.name !== 'Sonstiges')
      const created = listDocumentTypes(db, krippe).find(type => type.name === 'Sonstiges')!
      const defaults = DEFAULT_DOCUMENT_TYPES.find(type => type.name === 'Sonstiges')!
      expect(created).toMatchObject({
        important: defaults.important, required: defaults.required, confidentialDefault: defaults.confidentialDefault,
      })
      expect(created.sortOrder).toBe(Math.max(...others.map(type => type.sortOrder)) + 1)
      expect(typeOf(doc)).toBe(created.id)
    })

    it('creates no "Sonstiges" when no document needs it', () => {
      const krippe = addFacility(db, 'Krippe')
      db.delete(documentTypes).where(eq(documentTypes.id, documentTypeId(db, krippe, 'Sonstiges'))).run()
      const id = addChild(db, 1)
      addDocument(db, id, documentTypeId(db, 1, 'Masernnachweis'))
      moveChildToFacility(db, id, krippe)
      expect(listDocumentTypes(db, krippe).map(type => type.name)).not.toContain('Sonstiges')
    })

    it('does nothing when the child is already there and answers 404 for unknown ids', () => {
      const group = addGroup(db, 1, 'Mäuse')
      const id = addChild(db, 1, { groupId: group })
      expect(moveChildToFacility(db, id, 1)).toBe(id)
      expect(db.select().from(children).where(eq(children.id, id)).get()!.groupId).toBe(group)
      expect(errorCode(() => moveChildToFacility(db, 999, 1))).toBe('child_not_found')
      expect(errorCode(() => moveChildToFacility(db, id, 999))).toBe('facility_not_found')
    })
  })
})
