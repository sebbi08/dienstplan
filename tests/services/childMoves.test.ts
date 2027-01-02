import { eq, inArray, sql } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import {
  childAttendanceDays, childAttendanceStays, childConsentAnswers, childContacts, childDevelopmentDocs, childDocuments, childGroupChanges, childIfsgCases, childMoves,
  childNotes, childParentMeetings, children, documentTypes, facilities, formAttachments, formRevisions, forms, formTemplates, templateCategories,
} from '../../server/db/schema'
import { childMovePreview, childMovesOf, moveChildToFacility } from '../../server/services/childMoves'
import { planGroupChange } from '../../server/services/childGroupChanges'
import { deleteChild, getChild, leaveChild, listArchive, unleaveChild, updateChildMaster } from '../../server/services/children'
import { createConsentQuestion, listConsentQuestions } from '../../server/services/childConsents'
import { setChildRetentionYears } from '../../server/services/appSettings'
import { occupancyTable } from '../../server/services/occupancy'
import { blockingIfsgCase, listIfsgCases } from '../../server/services/ifsg'
import { createIfsgCase } from '../../server/services/ifsgCases'
import { listAccidentOverview, listChildAccidents } from '../../server/services/accidents'
import type { ChildViewer } from '../../server/lib/childViewer'
import { CHILD_MOVE_BLOCKS, type ChildMoveSelection } from '../../shared/domain/childMoves'
import { occupancyChildren, schoolLeavers, setAutoLeave } from '../../server/services/schoolChildren'
import { arrive, attendanceHistory, getAttendanceDay, getAttendanceMonth, setAbsence } from '../../server/services/childAttendance'
import { childCountsToday } from '../../server/services/countsOnly'
import {
  addChild, addEmployee, addFacility, addGroup, addUser, asChildViewer, createTestDb, documentTypeId, errorCode,
} from '../helpers/fixtures'

const TODAY = '2026-10-13'
const YESTERDAY = '2026-10-12'
const NOW = new Date('2026-10-13T08:30:00.000Z')
const TRAEGER = { id: null, name: 'Frau Träger' }
const KEEP_ALL = { contacts: true, health: true, consents: true, documents: true, careType: true, keyEducator: true }

let db: Db
let krippe: number
let mice: number

function addDocument(childId: number, typeId: number, title: string, data = '%PDF-1.7 file'): number {
  return db.insert(childDocuments).values({
    childId, documentTypeId: typeId, title, mimeType: 'application/pdf', size: data.length, data: Buffer.from(data),
    documentDate: '2026-02-01', uploadedAt: '2026-02-01T00:00:00.000Z',
  }).returning({ id: childDocuments.id }).get().id
}

function addForm(childId: number, title: string, kind: 'child' | 'accident' = 'child', meetingId: number | null = null): number {
  const id = db.insert(forms).values({
    facilityId: 1, kind, title, content: '{"sections":[]}', answers: '{"a":"x"}', childId, parentMeetingId: meetingId,
    formDate: '2026-03-01', createdAt: 'x', updatedAt: 'x', updatedBy: 'Anna',
  }).returning({ id: forms.id }).get().id
  db.insert(formRevisions).values({ formId: id, savedAt: 'x', savedBy: 'Anna', answers: '{"a":"x"}' }).run()
  return id
}

function addAttachment(formId: number, data = 'PNGDATA'): void {
  db.insert(formAttachments).values({
    formId, fileName: 'knie.png', mimeType: 'image/png', size: data.length, data: Buffer.from(data), uploadedAt: 'x', uploadedByName: 'Anna',
  }).run()
}

function addMeeting(childId: number, date: string): number {
  return db.insert(childParentMeetings).values({ childId, date, start: 600, kind: 'development', note: 'vertraulich', createdAt: 'x' })
    .returning({ id: childParentMeetings.id }).get().id
}

/** What 0188 added to the record of a child. */
const LATER = {
  secondFamilyLanguage: 'Deutsch', cityDistrict: 'Neckarau', denomination: 'evangelisch', originCountry: 'Türkei', livesWith: 'beim Vater',
  registeredOn: '2025-02-03', careRequest: 'bis 15 Uhr', siblingsTotal: 2, siblingsHere: 1, parentFromAbroad: true, familyNote: 'Oma hilft',
  healthNotes: 'Brille',
}

/** A child of facility 1 with something in every part of its record. */
function fullChild() {
  const educator = addEmployee(db, 'Erzieherin Eva')
  const id = addChild(db, 1, {
    groupId: mice, keyEducatorId: educator, allergies: 'Nüsse', medications: 'Asthmaspray', entryDate: '2025-09-01', birthDate: '2023-01-01',
  })
  db.update(children).set({ address: 'Weg 1', note: 'Wichtig: Brille', gender: 'boy', birthPlace: 'Mannheim', nationality: 'deutsch', secondNationality: 'türkisch', parentsStatus: 'separated', familyLanguage: 'Türkisch', healthInsurance: 'AOK', ...LATER }).where(eq(children.id, id)).run()
  db.update(children).set({ familyUpdatedAt: '2026-01-02T00:00:00.000Z' }).where(eq(children.id, id)).run()
  db.insert(childContacts).values([
    { childId: id, name: 'Anna Mutter', relation: 'Mutter', phoneMobile: '0170 1', callRankMobile: 2, email: 'anna@example.org', isGuardian: true, mayPickUp: true, sortOrder: 0, address: 'Weg 2', birthDate: '1990-05-06', occupation: 'Ärztin' },
    { childId: id, name: 'Bernd Vater', relation: 'Vater', contactBan: true, contactBanNote: 'Beschluss AG', sortOrder: 1 },
  ]).run()
  const measles = addDocument(id, documentTypeId(db, 1, 'Masernnachweis'), 'Impfpass')
  const ownType = db.insert(documentTypes).values({ facilityId: 1, name: 'Hausbesuch' }).returning({ id: documentTypes.id }).get().id
  const visit = addDocument(id, ownType, 'Bericht Hausbesuch', '%PDF other')
  const meeting = addMeeting(id, '2026-03-01')
  const form = addForm(id, 'Entwicklungsbogen', 'child', meeting)
  const accident = addForm(id, 'Unfallanzeige', 'accident')
  addAttachment(accident)
  db.insert(childNotes).values({ childId: id, date: '2026-04-01', text: 'Hat gut gegessen', educatorEmployeeId: educator, createdAt: 'x', createdByEmployeeId: educator, createdByName: 'Eva' }).run()
  const swim = createConsentQuestion(db, 1, { text: 'Darf schwimmen gehen', short: 'Schwimmen', area: 'Ausflüge' })
  db.insert(childConsentAnswers).values({ childId: id, questionId: swim.id, value: true }).run()
  db.insert(childAttendanceDays).values({ childId: id, date: '2026-10-01' }).run()
  db.insert(childDevelopmentDocs).values({ childId: id, doneOn: '2026-05-01', doneByName: 'Eva', createdAt: 'x' }).run()
  return { id, educator, measles, visit, meeting, form, accident, swim: swim.id }
}

const rowOf = (id: number) => db.select().from(children).where(eq(children.id, id)).get()!
const countOf = (table: typeof childDocuments | typeof childNotes | typeof childContacts, childId: number) =>
  db.select().from(table).where(eq(table.childId, childId)).all().length
let accounts = 0
const traegerOf = (facilityId: number) => asChildViewer(addUser(db, `traeger${++accounts}`, 'provider', null, facilityId), facilityId)

beforeEach(() => {
  db = createTestDb()
  krippe = addFacility(db, 'Krippe')
  mice = addGroup(db, 1, 'Mäuse')
})

describe('the preview of the dialog', () => {
  it('lists documents, forms and meetings one by one with their hints, the blocks with counts, the fixed and cleared parts', () => {
    const child = fullChild()
    const bears = addGroup(db, 1, 'Bären')
    planGroupChange(db, asChildViewer(addUser(db, 'leitung', 'admin')), 1, child.id, { groupId: bears, date: '2026-11-01', keep: KEEP_ALL }, TODAY, NOW)
    db.insert(formTemplates).values({ facilityId: krippe, kind: 'child', name: 'Entwicklungsbogen', content: '{}', createdAt: 'x', updatedAt: 'x' }).run()

    const preview = childMovePreview(db, child.id, krippe, NOW)

    expect(preview.targetName).toBe('Krippe')
    expect(preview.documents).toEqual([
      { id: child.measles, title: 'Impfpass', typeName: 'Masernnachweis', date: '2026-02-01', otherType: false, confidential: false },
      { id: child.visit, title: 'Bericht Hausbesuch', typeName: 'Hausbesuch', date: '2026-02-01', otherType: true, confidential: false },
    ])
    expect(preview.forms).toEqual([{
      id: child.form, title: 'Entwicklungsbogen', date: '2026-03-01', noTemplate: false, info: false, category: null, categoryRank: Number.MAX_SAFE_INTEGER,
    }])
    expect(preview.meetings).toEqual([{ id: child.meeting, date: '2026-03-01', kind: 'development' }])
    expect(preview.blocks).toEqual([
      // The swimming question is not asked in the Krippe: its answer is kept under a hidden copy there.
      { key: 'consents', count: 1, hint: 'hiddenQuestions' },
      { key: 'notes', count: 1, hint: null },
      { key: 'accidents', count: 1, hint: null },
      { key: 'health', count: 4, hint: null },
      { key: 'contacts', count: 1, hint: null },
      { key: 'bank', count: 0, hint: null },
    ])
    expect(preview.contactBans).toEqual([{ name: 'Bernd Vater' }])
    expect(preview.cleared).toEqual([
      { kind: 'group', label: 'Mäuse' },
      { kind: 'keyEducator', label: 'Erzieherin Eva' },
      { kind: 'plannedGroupChange', date: '2026-11-01', label: 'Bären' },
    ])
    expect(preview.stays).toEqual(['attendance', 'groupHistory', 'developmentDocs'])
    expect(preview).toMatchObject({ ifsgOpen: 0, presentToday: false })
  })

  it('hints „keine passende Vorlage“ for a form without a like-named template there and refuses the own facility', () => {
    const child = fullChild()
    expect(childMovePreview(db, child.id, krippe, NOW).forms[0]!.noTemplate).toBe(true)
    expect(errorCode(() => childMovePreview(db, child.id, 1, NOW))).toBe('same_facility')
    expect(errorCode(() => childMovePreview(db, 9999, krippe, NOW))).toBe('child_not_found')
    expect(errorCode(() => childMovePreview(db, child.id, 9999, NOW))).toBe('facility_not_found')
  })

  it('names the category of each Bogen\'s template („Kategorie › Unterkategorie“) with its place in the tree, for the groups', () => {
    const child = fullChild()
    const category = (name: string, sortOrder: number, parentId: number | null = null) => db.insert(templateCategories)
      .values({ facilityId: 1, name, sortOrder: sortOrder - 100, parentId }).returning({ id: templateCategories.id }).get().id
    const development = category('Entwicklung', 0)
    const language = category('Sprache', 0, development)
    const watching = category('Beobachten', 1)
    const template = (name: string, categoryId: number | null) => db.insert(formTemplates)
      .values({ facilityId: 1, kind: 'child', name, categoryId, content: '{}', createdAt: 'x', updatedAt: 'x' }).returning({ id: formTemplates.id }).get().id
    const setTemplate = (formId: number, templateId: number) => db.update(forms).set({ templateId }).where(eq(forms.id, formId)).run()
    setTemplate(child.form, template('Sprachbogen', language))
    const watch = addForm(child.id, 'Beobachtungsbogen')
    setTemplate(watch, template('Beobachtungsbogen', watching))
    const loose = addForm(child.id, 'Ohne Kategorie')
    setTemplate(loose, template('Lose', null))

    const byId = new Map(childMovePreview(db, child.id, krippe, NOW).forms.map(form => [form.id, form]))
    expect(byId.get(child.form)!.category).toBe('Entwicklung › Sprache')
    expect(byId.get(watch)!.category).toBe('Beobachten')
    expect(byId.get(loose)).toMatchObject({ category: null, categoryRank: Number.MAX_SAFE_INTEGER })
    expect(byId.get(child.form)!.categoryRank).toBeLessThan(byId.get(watch)!.categoryRank)
  })
})

describe('moving a child with everything ticked', () => {
  it('makes a new record in the new facility with copies and leaves the old record complete, left the day before', () => {
    const child = fullChild()
    const before = {
      documents: countOf(childDocuments, child.id), notes: countOf(childNotes, child.id), contacts: countOf(childContacts, child.id),
    }

    const newId = moveChildToFacility(db, child.id, krippe, NOW, { movedBy: TRAEGER })

    expect(newId).not.toBe(child.id)
    const fresh = rowOf(newId)
    expect(fresh).toMatchObject({
      facilityId: krippe, facilitySince: TODAY, groupId: null, careTypeId: null, keyEducatorId: null, lastName: 'Muster', firstName: 'Kind',
      birthDate: '2023-01-01', gender: 'boy', address: 'Weg 1', note: 'Wichtig: Brille', entryDate: '2025-09-01', leftOn: null,
      birthPlace: 'Mannheim', nationality: 'deutsch', secondNationality: 'türkisch', parentsStatus: 'separated', familyLanguage: 'Türkisch',
      allergies: 'Nüsse', medications: 'Asthmaspray', healthInsurance: 'AOK', ...LATER, familyUpdatedAt: '2026-01-02T00:00:00.000Z',
    })
    expect(db.select().from(childContacts).where(eq(childContacts.childId, newId)).all().find(row => row.name === 'Anna Mutter'))
      .toMatchObject({ address: 'Weg 2', birthDate: '1990-05-06', occupation: 'Ärztin', phoneMobile: '0170 1', callRankMobile: 2 })
    // The group history of the new record starts without group.
    expect(db.select().from(childGroupChanges).where(eq(childGroupChanges.childId, newId)).all())
      .toMatchObject([{ fromDate: null, groupId: null }])

    // Documents: new rows with their own copy of the file, under the like-named type or „Sonstiges“.
    const docs = db.select().from(childDocuments).where(eq(childDocuments.childId, newId)).all()
    expect(docs.map(doc => [doc.title, doc.documentTypeId, doc.data.toString()])).toEqual([
      ['Impfpass', documentTypeId(db, krippe, 'Masernnachweis'), '%PDF-1.7 file'],
      ['Bericht Hausbesuch', documentTypeId(db, krippe, 'Sonstiges'), '%PDF other'],
    ])
    expect(docs.map(doc => doc.id)).not.toContain(child.measles)

    // Forms (with their history), the meeting, the accident report with its attachment.
    const copiedForms = db.select().from(forms).where(eq(forms.childId, newId)).all()
    expect(copiedForms.map(form => [form.kind, form.title, form.facilityId, form.templateId])).toEqual([
      ['child', 'Entwicklungsbogen', krippe, null], ['accident', 'Unfallanzeige', krippe, null],
    ])
    const meetings = db.select().from(childParentMeetings).where(eq(childParentMeetings.childId, newId)).all()
    expect(meetings).toHaveLength(1)
    expect(copiedForms[0]!.parentMeetingId).toBe(meetings[0]!.id)
    expect(db.select().from(formRevisions).where(eq(formRevisions.formId, copiedForms[0]!.id)).all()).toHaveLength(1)
    const attachments = db.select().from(formAttachments).where(eq(formAttachments.formId, copiedForms[1]!.id)).all()
    expect(attachments.map(row => row.data.toString())).toEqual(['PNGDATA'])

    // Notes keep no link to the old facility's employees; the names stay.
    expect(db.select().from(childNotes).where(eq(childNotes.childId, newId)).all())
      .toMatchObject([{ text: 'Hat gut gegessen', educatorEmployeeId: null, educatorName: 'Erzieherin Eva', createdByEmployeeId: null, createdByName: 'Eva' }])
    expect(db.select().from(childContacts).where(eq(childContacts.childId, newId)).all().map(row => [row.name, row.email, row.contactBan]))
      .toEqual([['Anna Mutter', 'anna@example.org', false], ['Bernd Vater', '', true]])
    // The answer under a hidden copy of the question in the Krippe.
    const copy = listConsentQuestions(db, krippe).find(question => question.text === 'Darf schwimmen gehen')!
    expect(copy).toMatchObject({ hidden: true, answerCount: 1 })
    // Attendance and development docs stay behind.
    expect(db.select().from(childAttendanceDays).where(eq(childAttendanceDays.childId, newId)).all()).toEqual([])
    expect(db.select().from(childDevelopmentDocs).where(eq(childDevelopmentDocs.childId, newId)).all()).toEqual([])

    // The old record: still in facility 1, complete, left the day before the move, with a visible note.
    const old = rowOf(child.id)
    expect(old).toMatchObject({ facilityId: 1, groupId: mice, keyEducatorId: child.educator, leftOn: YESTERDAY, allergies: 'Nüsse' })
    expect(old.note).toBe('Wichtig: Brille\nIn „Krippe“ gewechselt am 13.10.2026.')
    expect({ documents: countOf(childDocuments, child.id), notes: countOf(childNotes, child.id), contacts: countOf(childContacts, child.id) })
      .toEqual(before)
    expect(db.select().from(forms).where(eq(forms.childId, child.id)).all().map(form => form.facilityId)).toEqual([1, 1])
    expect(db.select().from(childConsentAnswers).where(eq(childConsentAnswers.childId, child.id)).all())
      .toEqual([{ childId: child.id, questionId: child.swim, value: true, changedAt: null, changedByUserId: null, changedByName: null, mother: false, father: false }])
    expect(db.select().from(childDocuments).where(eq(childDocuments.id, child.visit)).get()!.documentTypeId).not.toBe(documentTypeId(db, krippe, 'Sonstiges'))
  })

  it('stores the move with its protocol, and both records show it („gewechselt nach“ / „gekommen aus“)', () => {
    const child = fullChild()
    const newId = moveChildToFacility(db, child.id, krippe, NOW, { movedBy: TRAEGER })

    const stored = db.select().from(childMoves).all()
    expect(stored).toMatchObject([{
      fromChildId: child.id, toChildId: newId, fromFacilityId: 1, toFacilityId: krippe, date: TODAY, movedByName: 'Frau Träger',
      fromFacilityName: 'Kindergarten', toFacilityName: 'Krippe', childName: 'Kind Muster', birthDate: '2023-01-01',
    }])
    const [incoming] = childMovesOf(db, traegerOf(krippe), newId, TODAY)
    expect(incoming).toMatchObject({ direction: 'in', fromFacilityName: 'Kindergarten', toFacilityName: 'Krippe', date: TODAY })
    expect(incoming!.protocol.taken).toEqual([
      { kind: 'master' },
      { kind: 'contactBan', label: 'Bernd Vater' },
      { kind: 'document', label: 'Impfpass', date: '2026-02-01' },
      { kind: 'document', label: 'Bericht Hausbesuch', date: '2026-02-01', hint: 'otherType' },
      { kind: 'meeting', label: 'development', date: '2026-03-01' },
      { kind: 'form', label: 'Entwicklungsbogen', date: '2026-03-01', hint: 'noTemplate' },
      { kind: 'consents', count: 1, hint: 'hiddenQuestions' },
      { kind: 'notes', count: 1 },
      { kind: 'accidents', count: 1 },
      { kind: 'health', count: 4 },
      { kind: 'contacts', count: 1 },
    ])
    expect(incoming!.protocol.notTaken).toEqual([
      { kind: 'attendance', hint: 'staysOld' }, { kind: 'groupHistory', hint: 'staysOld' }, { kind: 'developmentDocs', hint: 'staysOld' },
    ])
    expect(incoming!.protocol.cleared).toEqual([{ kind: 'group', label: 'Mäuse' }, { kind: 'keyEducator', label: 'Erzieherin Eva' }])
    expect(incoming!.protocol.todo).toEqual([
      { kind: 'chooseGroup' }, { kind: 'chooseKeyEducator' },
      { kind: 'checkDocumentType', label: 'Bericht Hausbesuch' }, { kind: 'checkConsents' },
    ])
    // The old facility's Leitung sees it in the archived record, as „gewechselt nach“.
    const leitung = asChildViewer(addUser(db, 'leitung', 'admin'))
    expect(childMovesOf(db, leitung, child.id, TODAY)).toMatchObject([{ direction: 'out', protocol: incoming!.protocol }])
  })
})

describe('moving a child with some parts not ticked', () => {
  it('copies only the ticked parts; every contact ban goes along anyway; the rest stays only in the old record', () => {
    const child = fullChild()
    const selection: ChildMoveSelection = { documentIds: [child.measles], formIds: [], meetingIds: [child.meeting], blocks: ['notes'] }

    const newId = moveChildToFacility(db, child.id, krippe, NOW, { selection, movedBy: TRAEGER })

    expect(db.select().from(childDocuments).where(eq(childDocuments.childId, newId)).all().map(doc => doc.title)).toEqual(['Impfpass'])
    expect(db.select().from(forms).where(eq(forms.childId, newId)).all()).toEqual([])
    expect(db.select().from(childParentMeetings).where(eq(childParentMeetings.childId, newId)).all()).toHaveLength(1)
    expect(countOf(childNotes, newId)).toBe(1)
    // Only the contact ban, not the other contacts.
    expect(db.select().from(childContacts).where(eq(childContacts.childId, newId)).all().map(row => row.name)).toEqual(['Bernd Vater'])
    expect(rowOf(newId)).toMatchObject({ allergies: '', medications: '', measlesProof: null })
    expect(db.select().from(childConsentAnswers).where(eq(childConsentAnswers.childId, newId)).all()).toEqual([])
    expect(listConsentQuestions(db, krippe).some(question => question.text === 'Darf schwimmen gehen')).toBe(false)
    // The old record still has everything.
    expect(countOf(childDocuments, child.id)).toBe(2)
    expect(db.select().from(forms).where(eq(forms.childId, child.id)).all()).toHaveLength(2)

    const [move] = childMovesOf(db, traegerOf(krippe), newId, TODAY)
    expect(move!.protocol.notTaken).toEqual([
      { kind: 'document', label: 'Bericht Hausbesuch', date: '2026-02-01', hint: 'deselected' },
      { kind: 'form', label: 'Entwicklungsbogen', date: '2026-03-01', hint: 'deselected' },
      { kind: 'consents', count: 1, hint: 'deselected' },
      { kind: 'accidents', count: 1, hint: 'deselected' },
      { kind: 'health', count: 4, hint: 'deselected' },
      { kind: 'contacts', count: 1, hint: 'deselected' },
      { kind: 'attendance', hint: 'staysOld' }, { kind: 'groupHistory', hint: 'staysOld' }, { kind: 'developmentDocs', hint: 'staysOld' },
    ])
    expect(move!.protocol.todo).toEqual([{ kind: 'chooseGroup' }, { kind: 'chooseKeyEducator' }])
  })

  it('copies single documents and Bögen out of one category: exactly the ticked ids, not the whole category', () => {
    const child = fullChild()
    const measlesType = documentTypeId(db, 1, 'Masernnachweis')
    const second = addDocument(child.id, measlesType, 'Impfpass Seite 2')
    addDocument(child.id, measlesType, 'Impfpass Seite 3')
    const secondForm = addForm(child.id, 'Entwicklungsbogen 2')
    const selection: ChildMoveSelection = { documentIds: [second, child.visit], formIds: [secondForm], meetingIds: [], blocks: [] }

    const newId = moveChildToFacility(db, child.id, krippe, NOW, { selection, movedBy: TRAEGER })

    expect(db.select().from(childDocuments).where(eq(childDocuments.childId, newId)).all().map(doc => doc.title).sort())
      .toEqual(['Bericht Hausbesuch', 'Impfpass Seite 2'])
    expect(db.select().from(forms).where(eq(forms.childId, newId)).all().map(form => form.title)).toEqual(['Entwicklungsbogen 2'])
    const [move] = childMovesOf(db, traegerOf(krippe), newId, TODAY)
    expect(move!.protocol.notTaken.filter(item => item.kind === 'document' || item.kind === 'form').map(item => item.label))
      .toEqual(['Impfpass', 'Impfpass Seite 3', 'Entwicklungsbogen'])
    // The old record keeps all of them.
    expect(countOf(childDocuments, child.id)).toBe(4)
  })

  it('takes nothing but master data and contact bans with an empty selection, and ignores ids of other children', () => {
    const child = fullChild()
    const other = fullChild()
    const newId = moveChildToFacility(db, child.id, krippe, NOW, {
      selection: { documentIds: [other.measles], formIds: [other.form], meetingIds: [other.meeting], blocks: [] },
    })
    expect(countOf(childDocuments, newId)).toBe(0)
    expect(db.select().from(forms).where(eq(forms.childId, newId)).all()).toEqual([])
    expect(countOf(childContacts, newId)).toBe(1)
    expect(countOf(childDocuments, other.id)).toBe(2)
  })

  it('knows every block', () => {
    expect([...CHILD_MOVE_BLOCKS]).toEqual(['consents', 'notes', 'accidents', 'health', 'contacts', 'bank'])
  })
})

describe('the old record after the move', () => {
  it('is archived from the move day like a child who left: in the archive, deleted after the retention period', () => {
    setChildRetentionYears(db, 3)
    const child = fullChild()
    moveChildToFacility(db, child.id, krippe, NOW)
    const plain = addChild(db, 1)
    moveChildToFacility(db, plain, krippe, NOW)
    // The accident report of 1 March 2026 keeps the full record five years (DGUV), as for every child who left.
    expect(listArchive(db, 1, TODAY)).toMatchObject([
      { id: child.id, leftOn: YESTERDAY, purgeOn: '2031-03-01' }, { id: plain, leftOn: YESTERDAY, purgeOn: '2029-10-12' },
    ])
    const leitung = asChildViewer(addUser(db, 'leitung', 'admin'))
    expect(getChild(db, leitung, child.id, TODAY)).toMatchObject({ status: 'archived', leftOn: YESTERDAY, canEdit: false })
  })

  it('is counted in the old facility until the day before and in the new one from the move day, never twice', () => {
    const id = addChild(db, 1, { groupId: mice, entryDate: '2026-09-01', birthDate: '2024-01-01' })
    const newId = moveChildToFacility(db, id, krippe, NOW)
    const old = occupancyTable(db, 1, 2026).total.cells[1]!
    const fresh = occupancyTable(db, krippe, 2026).total.cells[1]!
    const all = [...old.present, ...old.fresh].filter(entry => entry.id === id)
    expect(all.map(entry => entry.to ?? null).every(to => to === null || to <= YESTERDAY)).toBe(true)
    expect([...fresh.present, ...fresh.fresh].filter(entry => entry.id === newId).map(entry => entry.from)).toEqual([TODAY])
  })

  it('keeps an earlier leaving day, and turns a Vormerkung into a left record (the new one stays a Vormerkung)', () => {
    const left = addChild(db, 1, { leftOn: '2026-09-30' })
    moveChildToFacility(db, left, krippe, NOW)
    expect(rowOf(left).leftOn).toBe('2026-09-30')

    const waiting = addChild(db, 1, { admissionStatus: 'waitlist', entryDate: null, waitlistedOn: '2026-05-01' })
    const newId = moveChildToFacility(db, waiting, krippe, NOW)
    expect(rowOf(waiting)).toMatchObject({ admissionStatus: 'contract', leftOn: YESTERDAY })
    expect(rowOf(newId)).toMatchObject({ admissionStatus: 'waitlist', waitlistedOn: '2026-05-01', leftOn: null })
  })

  it('cannot take its leaving back while the new record exists (409 child_moved_away), after deleting it again', () => {
    const child = fullChild()
    const newId = moveChildToFacility(db, child.id, krippe, NOW)
    expect(errorCode(() => unleaveChild(db, 1, child.id, TODAY, undefined, NOW))).toBe('child_moved_away')
    deleteChild(db, krippe, newId)
    expect(db.select().from(childMoves).get()).toMatchObject({ fromChildId: child.id, toChildId: null })
    unleaveChild(db, 1, child.id, TODAY, undefined, NOW)
    expect(rowOf(child.id).leftOn).toBeNull()
  })
})

describe('refusals', () => {
  it('moves a child past its school start, active or archived, into a facility with automatic leaving: it stays there', () => {
    const active = addChild(db, 1, { birthDate: '2020-03-01', entryDate: '2024-09-01', schoolStartDate: '2026-08-01' })
    const archived = addChild(db, 1, { birthDate: '2020-03-01', entryDate: '2024-09-01', leftOn: '2026-07-31' })
    setAutoLeave(db, krippe, true, TODAY, schoolLeavers(db, krippe, TODAY))
    const moved = [active, archived].map(id => moveChildToFacility(db, id, krippe, NOW))
    expect(schoolLeavers(db, krippe, TODAY)).toEqual([])
    expect(moved.map(id => rowOf(id))).toMatchObject([{ facilityId: krippe, leftOn: null }, { facilityId: krippe, leftOn: null }])
  })

  it('does not move an old record again while its new record exists (409 child_already_moved); the new record moves on', () => {
    const id = addChild(db, 1)
    const newId = moveChildToFacility(db, id, krippe, NOW)
    const third = addFacility(db, 'Hort')
    expect(errorCode(() => moveChildToFacility(db, id, third, NOW))).toBe('child_already_moved')
    expect(errorCode(() => childMovePreview(db, id, third, NOW))).toBe('child_already_moved')
    const again = moveChildToFacility(db, newId, third, NOW)
    expect(rowOf(again).facilityId).toBe(third)
    expect(childMovesOf(db, traegerOf(krippe), newId, TODAY).map(move => move.direction)).toEqual(['in', 'out'])
  })

  it('answers 404 for unknown ids and keeps a child already in the facility as it is', () => {
    const id = addChild(db, 1, { groupId: mice })
    expect(moveChildToFacility(db, id, 1, NOW)).toBe(id)
    expect(rowOf(id)).toMatchObject({ groupId: mice, leftOn: null })
    expect(errorCode(() => moveChildToFacility(db, 9999, krippe, NOW))).toBe('child_not_found')
    expect(errorCode(() => moveChildToFacility(db, id, 9999, NOW))).toBe('facility_not_found')
  })

  it('shows the protocol only to who may see the record: not to another facility, not the archived record to a Gruppenleitung', () => {
    const child = fullChild()
    const newId = moveChildToFacility(db, child.id, krippe, NOW)
    expect(errorCode(() => childMovesOf(db, traegerOf(krippe), child.id, TODAY))).toBe('child_not_found')
    const lead = addEmployee(db, 'Gruppenleitung', { groupId: mice })
    const groupLead = asChildViewer(addUser(db, 'gl', 'group_lead', lead))
    expect(errorCode(() => childMovesOf(db, groupLead, child.id, TODAY))).toBe('child_not_found')
    expect(childMovesOf(db, traegerOf(1), child.id, TODAY)).toHaveLength(1)
    // A record that was never moved has none.
    expect(childMovesOf(db, traegerOf(1), addChild(db, 1), TODAY)).toEqual([])
    expect(db.select().from(childMoves).where(inArray(childMoves.toChildId, [newId])).all()).toHaveLength(1)
  })
})

describe('fix round 1', () => {
  const addCase = (childId: number, extra: Partial<typeof childIfsgCases.$inferInsert> = {}) =>
    db.insert(childIfsgCases).values({
      childId, facilityId: 1, disease: 'masern', kind: 'sick', reportedOn: '2026-10-10', onsetDate: '2026-10-09', createdAt: 'x',
      createdByName: 'Leitung', ...extra,
    }).returning({ id: childIfsgCases.id }).get().id

  it('always takes an open § 34 IfSG case along: the new facility blocks „Kommt“, without a second health-office reminder', () => {
    const id = addChild(db, 1)
    addCase(id)
    addCase(id, { disease: 'windpocken', reportedOn: '2026-09-01', readmittedOn: '2026-09-10' })
    expect(childMovePreview(db, id, krippe, NOW)).toMatchObject({ ifsgOpen: 1, stays: ['groupHistory', 'ifsg'] })

    const newId = moveChildToFacility(db, id, krippe, NOW, { selection: { documentIds: [], formIds: [], meetingIds: [], blocks: [] } })

    const copies = db.select().from(childIfsgCases).where(eq(childIfsgCases.childId, newId)).all()
    expect(copies).toMatchObject([{ disease: 'masern', facilityId: krippe, readmittedOn: null, movedFrom: 'Kindergarten' }])
    expect(blockingIfsgCase(db, krippe, newId, '2026-10-14')?.id).toBe(copies[0]!.id)
    // The duty to notify stays with the old facility: no reminder in the Krippe, still one in the Kindergarten.
    expect(listIfsgCases(db, traegerOf(krippe), 2026).map(row => row.notifyDue)).toEqual([false])
    expect(listIfsgCases(db, traegerOf(1), 2026).find(row => row.disease === 'masern')!.notifyDue).toBe(true)
    // The protocol counts the case, never the disease.
    const [move] = childMovesOf(db, traegerOf(krippe), newId, TODAY)
    expect(move!.protocol.taken).toContainEqual({ kind: 'ifsgOpen', count: 1 })
    expect(move!.protocol.todo).toContainEqual({ kind: 'checkIfsg' })
    expect(JSON.stringify(move!.protocol)).not.toMatch(/masern|windpocken/i)
  })

  it('leaves out the labels of confidential documents and info-visit Bögen for readers who may not see them', () => {
    const id = addChild(db, 1)
    const secret = db.insert(childDocuments).values({
      childId: id, documentTypeId: documentTypeId(db, 1, 'Sonstiges'), title: 'Gefährdungseinschätzung', confidential: true,
      mimeType: 'application/pdf', size: 4, data: Buffer.from('%PDF'), uploadedAt: 'x',
    }).returning({ id: childDocuments.id }).get().id
    db.insert(forms).values({ facilityId: 1, kind: 'info', title: 'Infogespräch Notizen', content: '{}', childId: id, createdAt: 'x', updatedAt: 'x' }).run()
    const newId = moveChildToFacility(db, id, krippe, NOW, { selection: { documentIds: [secret], formIds: [], meetingIds: [], blocks: [] } })

    const reader = { ...traegerOf(krippe), permissions: new Set(['children.view', 'children.ownAccount']) } as unknown as ChildViewer
    const [limited] = childMovesOf(db, reader, newId, TODAY)
    expect(limited!.protocol.taken).toContainEqual({ kind: 'document', date: null, restricted: 'confidential' })
    expect(limited!.protocol.notTaken).toContainEqual({ kind: 'form', date: null, hint: 'deselected', restricted: 'infoForm' })
    expect(JSON.stringify(limited)).not.toMatch(/Gefährdung|Infogespräch Notizen/)
    // The Träger sees both titles.
    expect(JSON.stringify(childMovesOf(db, traegerOf(krippe), newId, TODAY))).toMatch(/Gefährdungseinschätzung.*Infogespräch Notizen/)
  })

  it('deletes the protocol with the second record, keeps it while one record exists', () => {
    const id = addChild(db, 1)
    const newId = moveChildToFacility(db, id, krippe, NOW)
    deleteChild(db, 1, id)
    expect(db.select().from(childMoves).all()).toMatchObject([{ fromChildId: null, toChildId: newId }])
    deleteChild(db, krippe, newId)
    expect(db.select().from(childMoves).all()).toEqual([])
  })

  it('refuses a child stamped „Kommt“ today without „Geht“ (409 child_present_today) and moves it after „Geht“', () => {
    const id = addChild(db, 1)
    const day = db.insert(childAttendanceDays).values({ childId: id, date: TODAY }).returning({ id: childAttendanceDays.id }).get().id
    const stay = db.insert(childAttendanceStays).values({ dayId: day, arrived: 480 }).returning({ id: childAttendanceStays.id }).get().id
    expect(childMovePreview(db, id, krippe, NOW).presentToday).toBe(true)
    expect(errorCode(() => moveChildToFacility(db, id, krippe, NOW))).toBe('child_present_today')
    expect(rowOf(id)).toMatchObject({ leftOn: null, facilityId: 1 })
    db.update(childAttendanceStays).set({ left: 600 }).where(eq(childAttendanceStays.id, stay)).run()
    expect(rowOf(moveChildToFacility(db, id, krippe, NOW)).facilityId).toBe(krippe)
  })

  it('applies a group change due before the move to the old record and clears only the later ones', () => {
    const bears = addGroup(db, 1, 'Bären')
    const owls = addGroup(db, 1, 'Eulen')
    const id = addChild(db, 1, { groupId: mice })
    db.insert(childGroupChanges).values({ childId: id, groupId: bears, fromDate: YESTERDAY, createdAt: 'x' }).run()
    db.insert(childGroupChanges).values({ childId: id, groupId: owls, fromDate: '2026-11-01', createdAt: 'x' }).run()
    const newId = moveChildToFacility(db, id, krippe, NOW)
    expect(rowOf(id).groupId).toBe(bears)
    const [move] = childMovesOf(db, traegerOf(krippe), newId, TODAY)
    expect(move!.protocol.cleared).toEqual([{ kind: 'group', label: 'Bären' }, { kind: 'plannedGroupChange', date: '2026-11-01', label: 'Eulen' }])
    expect(db.select().from(childGroupChanges).where(eq(childGroupChanges.childId, id)).all().map(row => row.fromDate)).toEqual([null, YESTERDAY])
  })

  it('keeps copied accident reports out of the new facility\'s overview and names where they were filed', () => {
    const child = fullChild()
    const newId = moveChildToFacility(db, child.id, krippe, NOW)
    const copy = db.select().from(forms).where(eq(forms.childId, newId)).all().find(form => form.kind === 'accident')!
    expect(copy.movedFrom).toBe('Kindergarten')
    const krippeTraeger = addUser(db, 'traeger-krippe', 'provider', null, krippe)
    expect(listAccidentOverview(db, krippeTraeger, krippe, traegerOf(krippe), 2026, NOW)).toEqual([])
    expect(listChildAccidents(db, traegerOf(krippe), newId, NOW).forms.map(report => report.movedFrom)).toEqual(['Kindergarten'])
    // The old facility still counts it.
    expect(listAccidentOverview(db, addUser(db, 'traeger-kiga', 'provider'), 1, traegerOf(1), 2026, NOW)).toHaveLength(1)
  })

  it('rolls the whole move back when it fails at the end, a „Sonstiges“ type it created included', () => {
    db.delete(documentTypes).where(eq(documentTypes.id, documentTypeId(db, krippe, 'Sonstiges'))).run()
    const own = db.insert(documentTypes).values({ facilityId: 1, name: 'Hausbesuch' }).returning({ id: documentTypes.id }).get().id
    const id = addChild(db, 1)
    addDocument(id, own, 'Bericht')
    const before = db.select().from(children).all()
    db.run(sql`CREATE TRIGGER move_fails BEFORE INSERT ON child_moves BEGIN SELECT RAISE(ABORT, 'no'); END`)
    expect(() => moveChildToFacility(db, id, krippe, NOW)).toThrow()
    expect(db.select().from(children).all()).toEqual(before)
    expect(db.select().from(documentTypes).where(eq(documentTypes.facilityId, krippe)).all().map(type => type.name)).not.toContain('Sonstiges')
  })

  it('moves an archived child without its old leaving day: the new record is active, the old one keeps its day', () => {
    const id = addChild(db, 1, { leftOn: '2026-07-31' })
    const newId = moveChildToFacility(db, id, krippe, NOW)
    expect(rowOf(id).leftOn).toBe('2026-07-31')
    expect(rowOf(newId)).toMatchObject({ leftOn: null, facilitySince: TODAY })
  })
})

describe('moving a child that left or has not started', () => {
  it('makes a deregistered child\'s new record active and editable; the old one stays archived and moved (scenario C)', () => {
    const id = addChild(db, 1, { firstName: 'Anna', lastName: 'Berta', entryDate: '2026-09-01' })
    leaveChild(db, 1, id, '2026-10-01', TODAY)
    const newId = moveChildToFacility(db, id, krippe, NOW)
    expect(rowOf(newId)).toMatchObject({ leftOn: null, facilityId: krippe, facilitySince: TODAY })
    expect(rowOf(id).leftOn).toBe('2026-10-01')
    const traeger = traegerOf(krippe)
    expect(getChild(db, traeger, newId, TODAY)).toMatchObject({ status: 'active', canEdit: true })
    const master = getChild(db, traeger, newId, TODAY).master
    updateChildMaster(db, traeger, krippe, newId, { ...master, note: 'neu' }, TODAY, NOW)
    expect(rowOf(newId).note).toBe('neu')
    expect(listArchive(db, krippe, TODAY)).toEqual([])
    expect(listArchive(db, 1, TODAY)).toMatchObject([
      { id, leftOn: '2026-10-01', movedTo: { facilityName: 'Krippe', date: TODAY }, canUnleave: false },
    ])
  })

  it('never gives the new record a leaving day: a later one of the old record becomes the day before the move', () => {
    for (const more of [
      { entryDate: '2026-09-01', leftOn: '2027-07-31' }, { entryDate: '2026-09-01', leftOn: TODAY },
      { entryDate: '2027-01-01', leftOn: '2026-12-01' }, { entryDate: '2027-01-01', leftOn: '2027-01-01' },
    ]) {
      const id = addChild(db, 1, more)
      const newId = moveChildToFacility(db, id, krippe, NOW)
      expect(rowOf(newId).leftOn, more.leftOn).toBeNull()
      expect(rowOf(id).leftOn, more.leftOn).toBe(YESTERDAY)
    }
  })

  it('takes back a leaving day an earlier version of the app carried along, future or past: the child counts on in the new facility', () => {
    const traeger = traegerOf(krippe)
    for (const leftOn of ['2026-10-31', '2026-10-10']) {
      const newId = moveChildToFacility(db, addChild(db, 1), krippe, new Date('2026-10-01T08:30:00.000Z'))
      db.update(children).set({ leftOn }).where(eq(children.id, newId)).run()
      expect(getChild(db, traeger, newId, TODAY), leftOn).toMatchObject({ status: leftOn < TODAY ? 'archived' : 'active', canUnleave: true })
      unleaveChild(db, krippe, newId, TODAY)
      expect(getChild(db, traeger, newId, TODAY), leftOn).toMatchObject({ status: 'active', leftOn: null, canEdit: true })
      expect(occupancyChildren(db, krippe).children.find(entry => entry.id === newId), leftOn).toMatchObject({ start: '2026-10-01', end: '2028-08-31' })
    }
  })

  it('tells the dialog the school start by the new facility\'s cutoff, the manual one first; none for a child it does not concern', () => {
    const startOf = (more: Parameters<typeof addChild>[2]) => childMovePreview(db, addChild(db, 1, more), krippe, NOW).schoolStart
    // Born on 30 June: school in 2027 by the default cutoff, a year later by an earlier one there.
    expect(startOf({ birthDate: '2021-06-30' })).toBe('2027-09-01')
    db.update(facilities).set({ schoolCutoffMonth: 5, schoolCutoffDay: 31 }).where(eq(facilities.id, krippe)).run()
    expect(startOf({ birthDate: '2021-06-30' })).toBe('2028-09-01')
    expect(startOf({ birthDate: '2021-06-30', schoolStartDate: '2027-08-15' })).toBe('2027-08-15')
    // A Vormerkung counts nowhere; a child that starts at school age only comes after it.
    expect(startOf({ birthDate: '2021-06-30', admissionStatus: 'waitlist', entryDate: null })).toBeNull()
    expect(startOf({ birthDate: '2021-06-30', entryDate: null, plannedEntryDate: '2028-09-01' })).toBeNull()
  })

  it('archives the old record of a child moved before it started from yesterday, before its entry: never planned twice', () => {
    const id = addChild(db, 1, { entryDate: '2027-01-01' })
    const newId = moveChildToFacility(db, id, krippe, NOW)
    expect(rowOf(id)).toMatchObject({ entryDate: '2027-01-01', leftOn: YESTERDAY })
    const traeger = traegerOf(1)
    expect(getChild(db, traeger, id, TODAY).status).toBe('archived')
    expect(getChild(db, traegerOf(krippe), newId, TODAY)).toMatchObject({ status: 'planned', leftOn: null })
    // Moved before start: the old facility's occupancy neither counts it nor asks to check its dates.
    const old = occupancyTable(db, 1, 2026)
    expect(old.inconsistent).toEqual([])
    expect(old.undated).toEqual([])
    expect(old.total.cells.every(cell => cell.present.length === 0 && cell.fresh.length === 0)).toBe(true)
    // Neither for a child without entry day (only a planned one): it has a leaving day and never came.
    const noEntry = addChild(db, 1, { entryDate: null, plannedEntryDate: '2027-03-01' })
    const undatedOnly = addChild(db, 1, { firstName: 'Ohne', entryDate: null, plannedEntryDate: null })
    expect(occupancyTable(db, 1, 2026).undated.map(child => child.id)).toEqual([undatedOnly])
    moveChildToFacility(db, noEntry, krippe, NOW)
    moveChildToFacility(db, undatedOnly, krippe, NOW)
    expect(occupancyTable(db, 1, 2026)).toMatchObject({ inconsistent: [], undated: [] })
  })

  it('offers „Abmeldung zurücknehmen“ in the archive again once the new record is deleted, still naming the move', () => {
    const id = addChild(db, 1)
    const newId = moveChildToFacility(db, id, krippe, NOW)
    expect(listArchive(db, 1, TODAY)).toMatchObject([{ id, movedTo: { facilityName: 'Krippe', date: TODAY }, canUnleave: false }])
    deleteChild(db, krippe, newId)
    expect(listArchive(db, 1, TODAY)).toMatchObject([{ id, movedTo: { facilityName: 'Krippe', date: TODAY }, canUnleave: true }])
    const plain = addChild(db, 1, { leftOn: '2026-09-30' })
    expect(listArchive(db, 1, TODAY).find(row => row.id === plain)).toMatchObject({ movedTo: null, canUnleave: true })
  })

  it('names the move on the old record too, without „Abmeldung zurücknehmen“ while the new record exists', () => {
    const id = addChild(db, 1)
    const newId = moveChildToFacility(db, id, krippe, NOW)
    const traeger = traegerOf(1)
    expect(getChild(db, traeger, id, TODAY)).toMatchObject({ movedTo: { facilityName: 'Krippe', date: TODAY }, canUnleave: false })
    expect(getChild(db, traegerOf(krippe), newId, TODAY)).toMatchObject({ movedTo: null, canUnleave: true })
    deleteChild(db, krippe, newId)
    expect(getChild(db, traeger, id, TODAY)).toMatchObject({ movedTo: { facilityName: 'Krippe', date: TODAY }, canUnleave: true })
  })

  it('moves a record on again the day it was moved in (A→B→C): B never ran, counts nowhere, shown as „am selben Tag weiter verschoben“', () => {
    setChildRetentionYears(db, 3)
    const hort = addFacility(db, 'Hort')
    const a = addChild(db, 1, { groupId: mice, entryDate: '2025-09-01', birthDate: '2023-01-01' })
    const b = moveChildToFacility(db, a, krippe, NOW)
    const c = moveChildToFacility(db, b, hort, NOW)
    expect(rowOf(b)).toMatchObject({ facilitySince: TODAY, leftOn: YESTERDAY })
    // Not in the Krippe's occupancy on any day, neither undated nor inconsistent; C counts from today in the Hort.
    for (const year of [2025, 2026]) {
      const krippeTable = occupancyTable(db, krippe, year)
      expect(krippeTable).toMatchObject({ inconsistent: [], undated: [] })
      expect(krippeTable.total.cells.every(cell => cell.present.length === 0 && cell.fresh.length === 0)).toBe(true)
    }
    const hortCell = occupancyTable(db, hort, 2026).total.cells[1]!
    expect([...hortCell.present, ...hortCell.fresh].map(entry => ({ id: entry.id, from: entry.from }))).toEqual([{ id: c, from: TODAY }])
    // The archive and the record name the move on, without a leaving day; the purge keys on the leaving day as usual.
    expect(listArchive(db, krippe, TODAY)).toEqual([expect.objectContaining({
      id: b, leftOn: YESTERDAY, purgeOn: '2029-10-12', movedTo: { facilityName: 'Hort', date: TODAY }, movedBeforeStart: 'sameDay',
    })])
    expect(getChild(db, traegerOf(krippe), b, TODAY)).toMatchObject({ status: 'archived', movedBeforeStart: 'sameDay', purgeOn: '2029-10-12' })
    expect(childMovesOf(db, traegerOf(krippe), b, TODAY).map(move => [move.direction, move.date])).toEqual([['in', TODAY], ['out', TODAY]])
    // An ordinary move stays as it was: A ran in its facility until yesterday.
    expect(listArchive(db, 1, TODAY)).toEqual([expect.objectContaining({ id: a, leftOn: YESTERDAY, movedBeforeStart: null })])
    expect(getChild(db, traegerOf(hort), c, TODAY)).toMatchObject({ status: 'active', leftOn: null, movedBeforeStart: null })
  })

  it('shows a record moved away on or before its entry day without a leaving day, as „vor Beginn verschoben“', () => {
    const movedTo = { facilityName: 'Krippe', date: TODAY }
    // Entry day today, moved today: it never ran here (left yesterday, before its first day).
    const onEntry = addChild(db, 1, { firstName: 'Heute', entryDate: TODAY })
    moveChildToFacility(db, onEntry, krippe, NOW)
    // A contract child starting later, moved now.
    const planned = addChild(db, 1, { firstName: 'Später', entryDate: '2027-01-01' })
    moveChildToFacility(db, planned, krippe, NOW)
    // A child that started yesterday ran here for a day: an ordinary move.
    const started = addChild(db, 1, { firstName: 'Gestern', entryDate: YESTERDAY })
    moveChildToFacility(db, started, krippe, NOW)
    // Without an entry day at all: a Vormerkung and a contract child with only a planned entry day.
    const waitlisted = addChild(db, 1, { firstName: 'Warte', entryDate: null, admissionStatus: 'waitlist', waitlistedOn: '2026-01-10' })
    moveChildToFacility(db, waitlisted, krippe, NOW)
    const undated = addChild(db, 1, { firstName: 'Vertrag', entryDate: null, plannedEntryDate: '2027-03-01' })
    moveChildToFacility(db, undated, krippe, NOW)
    const archive = new Map(listArchive(db, 1, TODAY).map(row => [row.id, row]))
    expect(archive.get(onEntry)).toMatchObject({ leftOn: YESTERDAY, movedTo, movedBeforeStart: 'beforeStart' })
    expect(archive.get(planned)).toMatchObject({ leftOn: YESTERDAY, movedTo, movedBeforeStart: 'beforeStart' })
    expect(archive.get(waitlisted)).toMatchObject({ leftOn: YESTERDAY, movedTo, movedBeforeStart: 'beforeStart' })
    expect(archive.get(undated)).toMatchObject({ leftOn: YESTERDAY, movedTo, movedBeforeStart: 'beforeStart' })
    expect(archive.get(started)).toMatchObject({ leftOn: YESTERDAY, movedTo, movedBeforeStart: null })
    expect(getChild(db, traegerOf(1), onEntry, TODAY)).toMatchObject({ movedTo, movedBeforeStart: 'beforeStart' })
    expect(getChild(db, traegerOf(1), waitlisted, TODAY)).toMatchObject({ movedTo, movedBeforeStart: 'beforeStart' })
  })

  describe('the move day in the attendance', () => {
    const stampedToday = (childId: number) => {
      const day = db.insert(childAttendanceDays).values({ childId, date: TODAY }).returning({ id: childAttendanceDays.id }).get().id
      db.insert(childAttendanceStays).values({ dayId: day, arrived: 480, left: 540 }).run()
    }
    const dayRow = (facilityId: number, childId: number) =>
      getAttendanceDay(db, traegerOf(facilityId), TODAY, NOW).children.find(child => child.childId === childId) ?? null
    const monthRow = (facilityId: number, childId: number) =>
      getAttendanceMonth(db, traegerOf(facilityId), 2026, 10, NOW).groups.flatMap(group => group.children.map(child => ({ group: group.id, ...child })))
        .find(child => child.childId === childId) ?? null

    it('keeps a stay of the move day in the old facility, read-only with „gewechselt in“, and not in the new one', () => {
      const a = addChild(db, 1, { firstName: 'Anna', groupId: mice })
      stampedToday(a)
      const a2 = moveChildToFacility(db, a, krippe, NOW)
      // Old facility: in its group as on the days before, with its times, nothing to write.
      expect(dayRow(1, a)).toMatchObject({
        groupId: mice, status: 'gone', stays: [{ arrived: 480, left: 540 }], own: false, ifsg: null, pickupOverdue: false,
        movedAway: { facilityName: 'Krippe' },
      })
      const month = monthRow(1, a)!
      expect(month).toMatchObject({ group: mice, movedAway: { date: TODAY, facilityName: 'Krippe' }, remarkEditable: true })
      expect(month.cells[TODAY]).toBe('present')
      expect(month.cells['2026-10-14']).toBeUndefined()
      expect(childCountsToday(db, 1, NOW).total).toMatchObject({ gone: 1, present: 0, notYet: 0 })
      expect(errorCode(() => arrive(db, traegerOf(1), { childId: a, date: TODAY, time: 600, plannedPickup: 900 }, NOW))).toBe('child_not_found')
      expect(attendanceHistory(db, traegerOf(1), a, TODAY)).toEqual([])
      // Not the day before: the record is listed as usual there, without the hint.
      expect(getAttendanceDay(db, traegerOf(1), YESTERDAY, NOW).children.find(child => child.childId === a)).toMatchObject({ movedAway: null })
      // New facility: the child from the next day on – not listed or counted today, no stamping or absence today.
      expect(dayRow(krippe, a2)).toBeNull()
      expect(monthRow(krippe, a2)!.cells[TODAY]).toBeUndefined()
      expect(monthRow(krippe, a2)!.cells['2026-10-14']).toBeDefined()
      expect(childCountsToday(db, krippe, NOW).total).toMatchObject({ gone: 0, present: 0, notYet: 0, absent: 0 })
      const krippeLeitung = traegerOf(krippe)
      expect(errorCode(() => arrive(db, krippeLeitung, { childId: a2, date: TODAY, time: 600, plannedPickup: 900 }, NOW))).toBe('child_not_found')
      expect(errorCode(() => setAbsence(db, krippeLeitung, { childId: a2, from: TODAY, to: TODAY, kind: 'sick' }, NOW))).toBe('child_not_found')
      const tomorrow = '2026-10-14'
      expect(getAttendanceDay(db, krippeLeitung, tomorrow, NOW).children.find(child => child.childId === a2)).toMatchObject({ movedAway: null })
      expect(setAbsence(db, krippeLeitung, { childId: a2, from: TODAY, to: tomorrow, kind: 'sick' }, NOW)).toBe(1)
      // An ordinary move without an entry of the move day: the new record is listed from the move day, as before.
      const b = addChild(db, 1, { firstName: 'Ben' })
      const b2 = moveChildToFacility(db, b, krippe, NOW)
      expect(dayRow(krippe, b2)).toMatchObject({ status: 'not_yet', movedAway: null })
      expect(monthRow(krippe, b2)!.cells[TODAY]).toBeDefined()
      expect(childCountsToday(db, krippe, NOW).total.notYet).toBe(1)
    })

    it('does the same for the record in between of a same-day second move (A→B→C), still out of the occupancy', () => {
      const hort = addFacility(db, 'Hort')
      const b = moveChildToFacility(db, addChild(db, 1, { firstName: 'Ben' }), krippe, NOW)
      stampedToday(b)
      const c = moveChildToFacility(db, b, hort, NOW)
      expect(dayRow(krippe, b)).toMatchObject({ status: 'gone', own: false, movedAway: { facilityName: 'Hort' } })
      expect(monthRow(krippe, b)).toMatchObject({ movedAway: { date: TODAY, facilityName: 'Hort' }, remarkEditable: false, cells: { [TODAY]: 'present' } })
      expect(childCountsToday(db, krippe, NOW).total.gone).toBe(1)
      // C from tomorrow on in the Hort; B was there today, so it is named neutrally, still without a leaving day.
      expect(dayRow(hort, c)).toBeNull()
      expect(listArchive(db, krippe, TODAY)).toEqual([expect.objectContaining({ id: b, movedBeforeStart: 'moveDay' })])
      const krippeCell = occupancyTable(db, krippe, 2026).total.cells[1]!
      expect([...krippeCell.present, ...krippeCell.fresh]).toEqual([])
    })

    it('keeps a real stay of today in the old facility though the child was deregistered to yesterday; an absence entered for later is ignored', () => {
      const a = addChild(db, 1, { firstName: 'Anna' })
      stampedToday(a)
      const sick = addChild(db, 1, { firstName: 'Krank' })
      db.insert(childAttendanceDays).values({ childId: sick, date: TODAY, absence: 'sick' }).run()
      for (const id of [a, sick]) leaveChild(db, 1, id, YESTERDAY, TODAY)
      const a2 = moveChildToFacility(db, a, krippe, NOW)
      const sick2 = moveChildToFacility(db, sick, krippe, NOW)
      expect(dayRow(1, a)).toMatchObject({ status: 'gone', stays: [{ arrived: 480, left: 540 }], movedAway: { facilityName: 'Krippe' } })
      expect(monthRow(1, a)!.cells[TODAY]).toBe('present')
      expect(dayRow(krippe, a2)).toBeNull()
      expect(dayRow(1, sick)).toBeNull()
      expect(dayRow(krippe, sick2)).toMatchObject({ status: 'not_yet' })
      // Also once the new facility has its own entry of the day.
      stampedToday(sick2)
      expect(dayRow(1, sick)).toBeNull()
    })

    it('shows the move day in both facilities for a move from before 0166 with entries on both sides, a stay or an absence', () => {
      const a = addChild(db, 1, { firstName: 'Anna' })
      stampedToday(a)
      const sick = addChild(db, 1, { firstName: 'Krank' })
      db.insert(childAttendanceDays).values({ childId: sick, date: TODAY, absence: 'sick' }).run()
      const moved = [a, sick].map(id => moveChildToFacility(db, id, krippe, NOW))
      // As 0166 left such moves: without the flag, the new record with its own entry.
      db.update(childMoves).set({ arrivesNextDay: false }).run()
      moved.forEach(stampedToday)
      expect(dayRow(1, a)).toMatchObject({ status: 'gone', movedAway: { facilityName: 'Krippe' } })
      expect(dayRow(1, sick)).toMatchObject({ status: 'sick', movedAway: { facilityName: 'Krippe' } })
      for (const id of moved) expect(dayRow(krippe, id)).toMatchObject({ status: 'gone', movedAway: null })
    })

    it('names a record stamped on its entry day and moved that day neutrally, not as „vor Beginn verschoben“', () => {
      const first = addChild(db, 1, { firstName: 'Erster', entryDate: TODAY })
      stampedToday(first)
      moveChildToFacility(db, first, krippe, NOW)
      expect(listArchive(db, 1, TODAY)).toEqual([expect.objectContaining({ id: first, leftOn: YESTERDAY, movedBeforeStart: 'moveDay' })])
      expect(getChild(db, traegerOf(1), first, TODAY)).toMatchObject({ movedBeforeStart: 'moveDay' })
      expect(dayRow(1, first)).toMatchObject({ status: 'gone', movedAway: { facilityName: 'Krippe' } })
    })

    it('shows an absence of the move day too, but no record without an entry of that day', () => {
      const sick = addChild(db, 1, { firstName: 'Krank' })
      db.insert(childAttendanceDays).values({ childId: sick, date: TODAY, absence: 'sick' }).run()
      moveChildToFacility(db, sick, krippe, NOW)
      // Only a day row without stay and absence (e.g. a note) is no entry to show: it would read as „noch nicht da“.
      const noted = addChild(db, 1, { firstName: 'Notiz' })
      db.insert(childAttendanceDays).values({ childId: noted, date: TODAY, note: 'kommt später' }).run()
      moveChildToFacility(db, noted, krippe, NOW)
      const plain = addChild(db, 1, { firstName: 'Ohne' })
      moveChildToFacility(db, plain, krippe, NOW)
      expect(dayRow(1, sick)).toMatchObject({ status: 'sick', movedAway: { facilityName: 'Krippe' } })
      expect(dayRow(1, noted)).toBeNull()
      expect(dayRow(1, plain)).toBeNull()
      expect(monthRow(1, plain)!.cells[TODAY]).toBeUndefined()
      expect(monthRow(1, plain)!.movedAway).toBeNull()
      // Stored with the move: only the moves with an entry that day keep it in the old facility.
      expect(db.select({ from: childMoves.fromChildId, keeps: childMoves.arrivesNextDay }).from(childMoves).all())
        .toEqual([{ from: sick, keeps: true }, { from: noted, keeps: false }, { from: plain, keeps: false }])
    })

    it('follows a same-day chain from a stamped first record (A→B→C): only A shows the day, named after the last facility', () => {
      const hort = addFacility(db, 'Hort')
      const a = addChild(db, 1, { firstName: 'Anna' })
      stampedToday(a)
      const b = moveChildToFacility(db, a, krippe, NOW)
      const c = moveChildToFacility(db, b, hort, NOW)
      expect(dayRow(1, a)).toMatchObject({ status: 'gone', movedAway: { facilityName: 'Hort', back: false } })
      expect(monthRow(1, a)).toMatchObject({ movedAway: { date: TODAY, facilityName: 'Hort' } })
      expect(dayRow(krippe, b)).toBeNull()
      expect(dayRow(hort, c)).toBeNull()
      expect(monthRow(hort, c)!.cells[TODAY]).toBeUndefined()
      expect(childCountsToday(db, hort, NOW).total).toMatchObject({ notYet: 0, gone: 0 })
      expect(childCountsToday(db, 1, NOW).total.gone).toBe(1)
    })

    it('lists the child once when it is moved straight back the same day (X→Y→X)', () => {
      const a = addChild(db, 1, { firstName: 'Anna' })
      db.insert(childAttendanceDays).values({ childId: a, date: TODAY, absence: 'sick' }).run()
      const y = moveChildToFacility(db, a, krippe, NOW)
      const back = moveChildToFacility(db, y, 1, NOW)
      const rows = getAttendanceDay(db, traegerOf(1), TODAY, NOW).children.filter(child => child.firstName === 'Anna')
      expect(rows.map(row => [row.childId, row.status])).toEqual([[a, 'sick']])
      // Moved and back the same day: named as such, not as „gewechselt in“ this facility.
      expect(rows[0]!.movedAway).toMatchObject({ back: true })
      expect(monthRow(1, a)!.movedAway).toMatchObject({ date: TODAY, back: true })
      expect(getAttendanceMonth(db, traegerOf(1), 2026, 10, NOW).groups.flatMap(group => group.children)
        .filter(child => child.cells[TODAY] !== undefined && child.name.endsWith('Anna')).map(child => child.childId)).toEqual([a])
      // From tomorrow on the record that came back is the child here.
      expect(getAttendanceDay(db, traegerOf(1), '2026-10-14', NOW).children.filter(child => child.firstName === 'Anna').map(row => row.childId))
        .toEqual([back])
    })

    it('keeps the move day hidden in the new facility after the old record is deleted, never „unentschuldigt“', () => {
      const a = addChild(db, 1, { firstName: 'Anna' })
      stampedToday(a)
      const a2 = moveChildToFacility(db, a, krippe, NOW)
      deleteChild(db, 1, a)
      expect(dayRow(krippe, a2)).toBeNull()
      // Weeks later the month table still has no cell for the move day.
      const later = new Date('2026-11-20T09:00:00.000Z')
      const month = getAttendanceMonth(db, traegerOf(krippe), 2026, 10, later).groups.flatMap(group => group.children).find(child => child.childId === a2)!
      expect(month.cells[TODAY]).toBeUndefined()
      expect(month.cells['2026-10-14']).toBeDefined()
    })

    it('takes a § 34 IfSG case on the next day in the new facility, with the onset on the move day', () => {
      const a = addChild(db, 1, { firstName: 'Anna' })
      stampedToday(a)
      const a2 = moveChildToFacility(db, a, krippe, NOW)
      const leitung = traegerOf(krippe)
      const input = { childId: a2, disease: 'masern', kind: 'sick' as const, onsetDate: TODAY, ruleVariant: null, ruleDate: null }
      // Not on the move day (the day is the old facility's; the old record is read-only).
      expect(errorCode(() => createIfsgCase(db, leitung, { ...input, date: TODAY }, NOW))).toBe('child_not_found')
      const tomorrow = new Date('2026-10-14T08:30:00.000Z')
      expect(() => createIfsgCase(db, leitung, { ...input, date: '2026-10-14' }, tomorrow)).not.toThrow()
      expect(dayRow(krippe, a2)).toBeNull()
    })
  })

  it('drops the „verschoben in“ hint once the move was undone and the child left again later', () => {
    const id = addChild(db, 1)
    const newId = moveChildToFacility(db, id, krippe, NOW)
    deleteChild(db, krippe, newId)
    unleaveChild(db, 1, id, TODAY, undefined, NOW)
    leaveChild(db, 1, id, '2027-03-31', TODAY)
    expect(listArchive(db, 1, '2027-04-01')).toMatchObject([{ id, leftOn: '2027-03-31', movedTo: null, canUnleave: true }])
    expect(getChild(db, traegerOf(1), id, TODAY).movedTo).toBeNull()
    // Taking the leaving back and leaving on a day before the move names the move again (that is what ended the stay).
    unleaveChild(db, 1, id, TODAY, undefined, NOW)
    leaveChild(db, 1, id, YESTERDAY, TODAY)
    expect(getChild(db, traegerOf(1), id, TODAY).movedTo).toEqual({ facilityName: 'Krippe', date: TODAY })
  })
})
