import { and, eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import { childFormPdfEditors, childFormPdfs, children, forms, formTemplates, templateCategories } from '../../server/db/schema'
import type { ChildViewer } from '../../server/lib/childViewer'
import { ServiceError } from '../../server/lib/errors'
import { listDocuments } from '../../server/services/childDocuments'
import {
  createChildFormPdf, deleteChildFormPdf, listChildFormPdfEditors, readChildFormPdfFile, replaceChildFormPdfFile, setChildFormPdfEditors,
  templateViewerOf,
} from '../../server/services/childFormPdfs'
import { createChildForm, deleteChildForm, listChildForms, overviewFormsOf } from '../../server/services/childForms'
import { childMovePreview, moveChildToFacility } from '../../server/services/childMoves'
import { childrenOverview, deleteChild } from '../../server/services/children'
import { setReadAccess } from '../../server/services/groupReadAccess'
import { addMeeting, deleteMeeting, meetingsOf } from '../../server/services/parentMeetings'
import { uploadTemplate } from '../../server/services/printTemplates'
import { resolveChildViewer } from '../../server/services/tabletUnlock'
import { createCategory } from '../../server/services/templateCategories'
import type { AudienceKey } from '../../shared/domain/audience'
import type { SessionUser } from '../../shared/types/api'
import { addChild, addEmployee, addFacility, addGroup, addUser, asChildViewer, createTestDb, permissionsOf } from '../helpers/fixtures'

const NOW = new Date('2026-10-20T08:00:00Z')
const LATER = new Date('2026-10-20T09:00:00Z')
const TODAY = '2026-10-20'
const ALL: AudienceKey[] = ['admin', 'group_lead', 'staff', 'tablet']
const pdf = (text = 'filled') => ({ data: Buffer.from(`%PDF-1.7\n${text}`) })

/** "<status> <code>" of the ServiceError fn throws, or null if it does not throw. */
function failure(fn: () => unknown): string | null {
  try {
    fn()
    return null
  }
  catch (error) {
    if (error instanceof ServiceError) return `${error.statusCode} ${error.code}`
    throw error
  }
}

describe('PDF observations (PDF templates filled in „Beobachtungen“)', () => {
  let db: Db
  let groupA: number
  let groupB: number
  let anna: number
  let kid: number
  let hiddenKid: number
  let formTemplate: number
  /** A template for everyone (the tablet too) and one whose category only the Leitung sees. */
  let template: number
  let leitungOnly: number
  let leitung: ChildViewer
  /** Anna at the tablet: the child's key educator. */
  let annaTablet: ChildViewer
  /** Emil at the tablet without an account, of the child's group (childForms.group). */
  let emilTablet: ChildViewer
  /** Berta at the tablet without an account, of another group that may read the Bären. */
  let bertaTablet: ChildViewer
  let berta: number
  let emil: number
  let foxOnly: number

  beforeEach(() => {
    db = createTestDb()
    accounts.clear()
    groupA = addGroup(db, 1, 'Bären')
    groupB = addGroup(db, 1, 'Füchse')
    anna = addEmployee(db, 'Anna', { groupId: groupA })
    berta = addEmployee(db, 'Berta', { groupId: groupB })
    emil = addEmployee(db, 'Emil', { groupId: groupA })
    const annaUser = addUser(db, 'anna', 'observer', anna).id
    const leitungUser = addUser(db, 'leitung', 'admin')
    leitung = asChildViewer(leitungUser)
    const tablet = {
      visibility: { waitlist: false, futureContracts: false }, onTablet: true, groups: { own: groupA, readable: [] },
      role: 'observer' as const, permissions: permissionsOf('observer'), facilityId: 1,
    }
    annaTablet = { id: annaUser, employeeId: anna, name: 'Anna', ...tablet }
    emilTablet = { id: null, employeeId: emil, name: 'Emil', ...tablet }
    bertaTablet = { id: null, employeeId: berta, name: 'Berta', ...tablet, groups: { own: groupB, readable: [groupA] } }
    kid = addChild(db, 1, { firstName: 'Lena', lastName: 'Sommer', groupId: groupA, keyEducatorId: anna })
    hiddenKid = addChild(db, 1, { firstName: 'Ida', groupId: groupB })
    formTemplate = db.select({ id: formTemplates.id }).from(formTemplates)
      .where(and(eq(formTemplates.facilityId, 1), eq(formTemplates.starterKey, 'child_development'))).get()!.id
    db.delete(templateCategories).run()
    const actor = { id: leitungUser.id, role: 'admin' as const, permissions: permissionsOf('admin'), facilityId: 1 }
    const open = createCategory(db, actor, { name: 'Beobachtung', audience: ALL })
    const closed = createCategory(db, actor, { name: 'Leitung', audience: ['admin'] })
    template = uploadTemplate(db, actor, { title: 'Entwicklungsbogen', scope: 'facility', categoryId: open, audience: ALL }, { ...pdf('blank'), filename: 'e.pdf' }, NOW)
    leitungOnly = uploadTemplate(db, actor, { title: 'Intern', scope: 'facility', categoryId: closed, audience: ALL }, { ...pdf('blank'), filename: 'i.pdf' }, NOW)
    // „Gilt für“ the Füchse only.
    foxOnly = uploadTemplate(db, actor, {
      title: 'Füchse-Bogen', scope: 'facility', categoryId: open, audience: ALL, groupTargets: [{ facilityId: 1, groupIds: [groupB] }],
    }, { ...pdf('blank'), filename: 'f.pdf' }, NOW)
  })

  /** The PDF's last change as the saver loaded it. */
  const stamp = (id: number) => db.select({ updatedAt: childFormPdfs.updatedAt }).from(childFormPdfs).where(eq(childFormPdfs.id, id)).get()?.updatedAt ?? ''
  const replace = (viewer: ChildViewer, id: number, file: { data: Buffer }, now = LATER) => replaceChildFormPdfFile(db, viewer, id, file, stamp(id), now)
  const accounts = new Map<string, SessionUser>()
  /** An own account (Gruppenleitung: children.ownAccount, childForms.group) for the employee, made once per test. */
  const addOnce = (name: string, employeeId: number) => {
    if (!accounts.has(name)) accounts.set(name, addUser(db, name, 'group_lead', employeeId))
    return accounts.get(name)!
  }
  const create = (viewer: ChildViewer, input: { templateId?: number; date?: string; parentMeetingId?: number } = {}, childId = kid, now = NOW) =>
    createChildFormPdf(db, viewer, childId, { templateId: template, ...(input.parentMeetingId === undefined ? { date: '2026-10-15' } : {}), ...input }, pdf(), now)

  it('whoever may start a Bogen stores one; it is listed with the Bögen (title of the template, badge data), never under „Dokumente“', () => {
    const id = create(annaTablet)
    expect(listChildForms(db, leitung, kid, NOW).pdfs).toEqual([{
      id, childId: kid, templateId: template, title: 'Entwicklungsbogen', date: '2026-10-15', parentMeetingId: null,
      size: pdf().data.length, updatedAt: NOW.toISOString(), updatedBy: 'Anna', right: 'edit', canManage: true,
    }])
    expect(listDocuments(db, leitung, 1, kid, TODAY)).toEqual([])
    const file = readChildFormPdfFile(db, annaTablet, id, NOW)
    expect(file).toEqual({ data: pdf().data, mimeType: 'application/pdf', fileName: 'Entwicklungsbogen-Sommer-2026-10-15.pdf' })
    // Newest first by date.
    const older = create(leitung, { date: '2026-09-01' })
    expect(listChildForms(db, leitung, kid, NOW).pdfs.map(entry => entry.id)).toEqual([id, older])
  })

  it('has the rights of the Bögen: key educator and own group edit, another group reads, deleting is for managers', () => {
    const id = create(leitung)
    expect(create(emilTablet)).toBeGreaterThan(id)
    // The key educator and the staff of the child's group fill it further.
    replace(annaTablet, id, pdf('by Anna'), LATER)
    expect(readChildFormPdfFile(db, leitung, id, NOW).data.toString()).toContain('by Anna')
    expect(listChildForms(db, leitung, kid, NOW).pdfs.find(entry => entry.id === id)).toMatchObject({ updatedBy: 'Anna', updatedAt: LATER.toISOString() })
    replace(emilTablet, id, pdf('by Emil'), LATER)
    // Berta of another group reads, nothing more.
    expect(listChildForms(db, bertaTablet, kid, NOW)).toMatchObject({ canCreate: false, pdfs: [{ right: 'read', canManage: false }, { right: 'read' }] })
    expect(readChildFormPdfFile(db, bertaTablet, id, NOW).data.toString()).toContain('by Emil')
    expect(failure(() => create(bertaTablet))).toBe('403 forbidden')
    expect(failure(() => replace(bertaTablet, id, pdf(), LATER))).toBe('403 forbidden')
    expect(failure(() => deleteChildFormPdf(db, annaTablet, id, NOW))).toBe('403 forbidden')
    expect(failure(() => deleteChildFormPdf(db, emilTablet, id, NOW))).toBe('403 forbidden')
    deleteChildFormPdf(db, leitung, id, NOW)
    expect(failure(() => readChildFormPdfFile(db, leitung, id, NOW))).toBe('404 form_pdf_not_found')
  })

  it('a child the viewer does not see is 404 on every call; another facility\'s PDF is not found', () => {
    const id = create(leitung, {}, hiddenKid)
    expect(failure(() => create(emilTablet, {}, hiddenKid))).toBe('404 child_not_found')
    expect(failure(() => readChildFormPdfFile(db, emilTablet, id, NOW))).toBe('404 child_not_found')
    expect(failure(() => replace(emilTablet, id, pdf(), NOW))).toBe('404 child_not_found')
    expect(failure(() => deleteChildFormPdf(db, emilTablet, id, NOW))).toBe('404 child_not_found')
    const other = asChildViewer(addUser(db, 'leitung2', 'admin', null, addFacility(db, 'Krippe')))
    expect(failure(() => readChildFormPdfFile(db, other, id, NOW))).toBe('404 form_pdf_not_found')
  })

  it('only templates the person sees in the template list can be filled (category „Wer sieht sie?“, the tablet as the tablet)', () => {
    expect(create(leitung, { templateId: leitungOnly })).toBeGreaterThan(0)
    expect(failure(() => create(annaTablet, { templateId: leitungOnly }))).toBe('404 print_template_not_found')
    expect(failure(() => create(leitung, { templateId: 9999 }))).toBe('404 print_template_not_found')
    // The tablet is judged as the tablet with the unlocking person's group.
    expect(templateViewerOf(db, annaTablet)).toMatchObject({ role: 'terminal', facilityId: 1, homeGroupId: groupA })
    expect(templateViewerOf(db, leitung)).toMatchObject({ role: 'admin', homeGroupId: null })
  })

  it('judges „Gilt für“ by the home group of the person who unlocked the tablet', () => {
    // Anna and Emil (Bären) do not see the Füchse template; Berta (Füchse) fills it for a Füchse child.
    expect(failure(() => create(annaTablet, { templateId: foxOnly }))).toBe('404 print_template_not_found')
    expect(failure(() => create(emilTablet, { templateId: foxOnly }))).toBe('404 print_template_not_found')
    expect(create(bertaTablet, { templateId: foxOnly }, hiddenKid)).toBeGreaterThan(0)
    expect(listChildForms(db, leitung, hiddenKid, NOW).pdfs.map(entry => entry.title)).toEqual(['Füchse-Bogen'])
  })

  it('with the own account: staff of the child\'s group create and edit, staff of another group only read; templates need „Vorlagen ansehen“', () => {
    const emilAccount = () => resolveChildViewer(db, addOnce('emil', emil), undefined, NOW)
    const id = create(emilAccount())
    replace(emilAccount(), id, pdf('by Emil at the office'))
    expect(listChildForms(db, emilAccount(), kid, NOW)).toMatchObject({ canCreate: true, pdfs: [{ id, right: 'edit', canManage: false }] })
    expect(failure(() => deleteChildFormPdf(db, emilAccount(), id, NOW))).toBe('403 forbidden')
    // Berta's account (Füchse) once her group may read the Bären: read only.
    setReadAccess(db, 1, groupB, [groupA])
    const bertaAccount = resolveChildViewer(db, addOnce('berta', berta), undefined, NOW)
    expect(listChildForms(db, bertaAccount, kid, NOW)).toMatchObject({ canCreate: false, pdfs: [{ id, right: 'read' }] })
    expect(readChildFormPdfFile(db, bertaAccount, id, NOW).data.toString()).toContain('by Emil at the office')
    expect(failure(() => create(bertaAccount))).toBe('403 forbidden')
    expect(failure(() => replace(bertaAccount, id, pdf()))).toBe('403 forbidden')
    // An office account without „Vorlagen ansehen“ picks no template.
    const noTemplates: ChildViewer = { ...leitung, permissions: new Set([...leitung.permissions].filter(key => key !== 'printTemplates.view')) }
    expect(failure(() => create(noTemplates))).toBe('404 print_template_not_found')
  })

  it('„Mitarbeiter freischalten“: an unlocked employee of another group edits that one PDF at the tablet until revoked; only managers unlock', () => {
    const id = create(leitung)
    const other = create(leitung, { date: '2026-10-01' })
    expect(failure(() => replace(bertaTablet, id, pdf()))).toBe('403 forbidden')
    expect(failure(() => setChildFormPdfEditors(db, annaTablet, id, [berta], NOW))).toBe('403 forbidden')
    expect(failure(() => listChildFormPdfEditors(db, emilTablet, id, NOW))).toBe('403 forbidden')
    expect(setChildFormPdfEditors(db, leitung, id, [berta], NOW)).toEqual([
      { employeeId: berta, name: 'Berta', grantedAt: NOW.toISOString(), grantedBy: 'leitung' },
    ])
    expect(listChildForms(db, bertaTablet, kid, NOW).pdfs.map(entry => [entry.id, entry.right])).toEqual([[id, 'edit'], [other, 'read']])
    replace(bertaTablet, id, pdf('by Berta'))
    expect(listChildForms(db, leitung, kid, NOW).pdfs[0]).toMatchObject({ id, updatedBy: 'Berta' })
    expect(failure(() => replace(bertaTablet, other, pdf()))).toBe('403 forbidden')
    // A grant that stays keeps its date; revoking takes the right away again.
    setChildFormPdfEditors(db, leitung, id, [berta, berta], LATER)
    expect(listChildFormPdfEditors(db, leitung, id, NOW).map(editor => editor.grantedAt)).toEqual([NOW.toISOString()])
    setChildFormPdfEditors(db, leitung, id, [], LATER)
    expect(failure(() => replace(bertaTablet, id, pdf()))).toBe('403 forbidden')
    // Only employees of the facility who have not left are unlocked anew.
    const foreign = addEmployee(db, 'Fremd', { facilityId: addFacility(db, 'Krippe') })
    expect(failure(() => setChildFormPdfEditors(db, leitung, id, [foreign], NOW))).toBe('404 employee_not_found')
    const left = addEmployee(db, 'Carla', { groupId: groupA, leftOn: '2026-10-19' })
    expect(failure(() => setChildFormPdfEditors(db, leitung, id, [left], NOW))).toBe('409 employee_inactive')
    // The unlock counts at the tablet only: Berta's own account (Füchse, reading the Bären) stays at read.
    setChildFormPdfEditors(db, leitung, id, [berta], NOW)
    setReadAccess(db, 1, groupB, [groupA])
    const bertaAccount = resolveChildViewer(db, addOnce('berta', berta), undefined, NOW)
    expect(listChildForms(db, bertaAccount, kid, NOW).pdfs.find(entry => entry.id === id)!.right).toBe('read')
    expect(failure(() => replace(bertaAccount, id, pdf()))).toBe('403 forbidden')
    // The grants go with the PDF.
    deleteChildFormPdf(db, leitung, id, NOW)
    expect(db.select().from(childFormPdfEditors).all()).toEqual([])
  })

  it('„Bearbeiten“ does not overwrite a save made in between (409 form_pdf_changed)', () => {
    const id = create(leitung)
    const loaded = stamp(id)
    replaceChildFormPdfFile(db, annaTablet, id, pdf('first'), loaded, LATER)
    expect(failure(() => replaceChildFormPdfFile(db, emilTablet, id, pdf('second'), loaded, LATER))).toBe('409 form_pdf_changed')
    expect(readChildFormPdfFile(db, leitung, id, NOW).data.toString()).toContain('first')
    // Saving again on the newer state (as the fill view does after re-reading the list) replaces it on purpose.
    replaceChildFormPdfFile(db, emilTablet, id, pdf('second'), stamp(id), LATER)
    expect(readChildFormPdfFile(db, leitung, id, NOW).data.toString()).toContain('second')
  })

  it('checks the day and the file', () => {
    expect(failure(() => createChildFormPdf(db, leitung, kid, { templateId: template }, pdf(), NOW))).toBe('400 child_form_date_invalid')
    expect(failure(() => create(leitung, { date: '2026-02-30' }))).toBe('400 child_form_date_invalid')
    const png = { data: Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0]) }
    expect(failure(() => createChildFormPdf(db, leitung, kid, { templateId: template, date: '2026-10-15' }, png, NOW))).toBe('400 form_pdf_type_invalid')
    const id = create(leitung)
    expect(failure(() => replace(leitung, id, png, NOW))).toBe('400 form_pdf_type_invalid')
  })

  it('from a parent meeting: its day, linked; one linked item per meeting (a Bogen or a PDF), „PDF öffnen“ through pdfId', () => {
    const meeting = addMeeting(db, leitung, kid, { date: '2026-10-05', start: 840, end: null, kind: 'development', participants: 'Vater' }, NOW)
    const id = create(annaTablet, { parentMeetingId: meeting })
    expect(listChildForms(db, leitung, kid, NOW).pdfs[0]).toMatchObject({ id, date: '2026-10-05', parentMeetingId: meeting })
    expect(meetingsOf(db, leitung, kid, NOW).map(entry => [entry.formId, entry.pdfId])).toEqual([[null, id]])
    expect(failure(() => create(leitung, { parentMeetingId: meeting }))).toBe('409 child_form_meeting_taken')
    expect(failure(() => createChildForm(db, leitung, kid, { templateId: formTemplate, parentMeetingId: meeting }, NOW)))
      .toBe('409 child_form_meeting_taken')
    // A meeting with a Bogen takes no PDF either.
    const second = addMeeting(db, leitung, kid, { date: '2026-10-06', start: 600, end: null, kind: 'other', participants: '' }, NOW)
    const formId = createChildForm(db, leitung, kid, { templateId: formTemplate, parentMeetingId: second }, NOW)
    expect(failure(() => create(leitung, { parentMeetingId: second }))).toBe('409 child_form_meeting_taken')
    expect(meetingsOf(db, leitung, kid, NOW).map(entry => [entry.formId, entry.pdfId])).toEqual([[formId, null], [null, id]])
    // A meeting of another child is not found.
    expect(failure(() => create(leitung, { parentMeetingId: meeting }, hiddenKid))).toBe('404 meeting_not_found')
  })

  it('a linked row of another kind (broken data) does not take the meeting, as the meeting shows it free', () => {
    const meeting = addMeeting(db, leitung, kid, { date: '2026-10-05', start: 840, end: null, kind: 'development', participants: '' }, NOW)
    db.insert(forms).values({
      facilityId: 1, kind: 'accident', title: 'Unfall', content: '{"sections":[]}', createdAt: NOW.toISOString(), updatedAt: NOW.toISOString(),
      childId: kid, parentMeetingId: meeting,
    }).run()
    expect(meetingsOf(db, leitung, kid, NOW).map(entry => [entry.formId, entry.pdfId])).toEqual([[null, null]])
    const id = create(leitung, { parentMeetingId: meeting })
    expect(meetingsOf(db, leitung, kid, NOW)[0]!.pdfId).toBe(id)
  })

  it('deleting the PDF frees its meeting; deleting the meeting keeps the PDF', () => {
    const meeting = addMeeting(db, leitung, kid, { date: '2026-10-05', start: 840, end: null, kind: 'development', participants: '' }, NOW)
    const id = create(leitung, { parentMeetingId: meeting })
    deleteChildFormPdf(db, leitung, id, NOW)
    expect(meetingsOf(db, leitung, kid, NOW).map(entry => [entry.formId, entry.pdfId])).toEqual([[null, null]])
    const again = create(leitung, { parentMeetingId: meeting })
    deleteMeeting(db, leitung, meeting, NOW)
    expect(listChildForms(db, leitung, kid, NOW).pdfs).toMatchObject([{ id: again, parentMeetingId: null, date: '2026-10-05' }])
  })

  it('an archived record is only read: no new PDF, no „Bearbeiten“, no deleting, no new unlocks (the list stays)', () => {
    const id = create(leitung)
    setChildFormPdfEditors(db, leitung, id, [berta], NOW)
    db.update(children).set({ leftOn: '2026-07-31' }).where(eq(children.id, kid)).run()
    expect(listChildForms(db, leitung, kid, NOW)).toMatchObject({ canCreate: false, pdfs: [{ id, right: 'read', canManage: false }] })
    expect(failure(() => create(leitung))).toBe('409 child_archived')
    expect(failure(() => replace(leitung, id, pdf(), NOW))).toBe('409 child_archived')
    expect(failure(() => deleteChildFormPdf(db, leitung, id, NOW))).toBe('409 child_archived')
    expect(readChildFormPdfFile(db, leitung, id, NOW).data).toEqual(pdf().data)
    expect(failure(() => setChildFormPdfEditors(db, leitung, id, [], NOW))).toBe('409 child_archived')
    expect(listChildFormPdfEditors(db, leitung, id, NOW).map(editor => editor.employeeId)).toEqual([berta])
  })

  it('goes with the child\'s record when it is deleted', () => {
    create(leitung)
    const other = create(leitung, {}, hiddenKid)
    db.update(children).set({ leftOn: '2010-01-01' }).where(eq(children.id, kid)).run()
    deleteChild(db, 1, kid)
    expect(db.select({ id: childFormPdfs.id }).from(childFormPdfs).all()).toEqual([{ id: other }])
  })

  it('a move copies the ticked PDFs with their own file and the link to a copied meeting; the old record keeps them', () => {
    const meeting = addMeeting(db, leitung, kid, { date: '2026-10-05', start: 840, end: null, kind: 'development', participants: '' }, NOW)
    const linked = create(leitung, { parentMeetingId: meeting })
    const left = create(leitung, { date: '2026-09-01' })
    const target = addFacility(db, 'Krippe')
    const preview = childMovePreview(db, kid, target, NOW)
    expect(preview.pdfs).toEqual([{ id: linked, title: 'Entwicklungsbogen', date: '2026-10-05' }, { id: left, title: 'Entwicklungsbogen', date: '2026-09-01' }])
    const moved = moveChildToFacility(db, kid, target, NOW, {
      selection: { documentIds: [], formIds: [], meetingIds: preview.meetings.map(entry => entry.id), pdfIds: [linked], blocks: [] },
    })
    const copies = db.select().from(childFormPdfs).where(eq(childFormPdfs.childId, moved)).all()
    expect(copies).toHaveLength(1)
    const [newMeeting] = meetingsOf(db, leitung, moved, NOW)
    expect(copies[0]).toMatchObject({ facilityId: target, templateId: null, title: 'Entwicklungsbogen', formDate: '2026-10-05', parentMeetingId: newMeeting!.id })
    expect(copies[0]!.data).toEqual(pdf().data)
    expect(newMeeting!.pdfId).toBe(copies[0]!.id)
    expect(db.select({ id: childFormPdfs.id }).from(childFormPdfs).where(eq(childFormPdfs.childId, kid)).all().map(row => row.id).sort())
      .toEqual([linked, left].sort())
    // Without a selection (everything) both go along.
    const kid2 = addChild(db, 1, { firstName: 'Max', groupId: groupA })
    create(leitung, {}, kid2)
    const moved2 = moveChildToFacility(db, kid2, target, NOW)
    expect(db.select({ id: childFormPdfs.id }).from(childFormPdfs).where(eq(childFormPdfs.childId, moved2)).all()).toHaveLength(1)
  })
})

describe('overview tab „Beobachtungen“ (overviewFormsOf)', () => {
  let db: Db
  let leitung: ChildViewer
  let kid: number
  let other: number
  let none: number
  let formTemplate: number
  let template: number

  beforeEach(() => {
    db = createTestDb()
    const leitungUser = addUser(db, 'leitung', 'admin')
    leitung = asChildViewer(leitungUser)
    const group = addGroup(db, 1, 'Bären')
    kid = addChild(db, 1, { lastName: 'Adler', groupId: group })
    other = addChild(db, 1, { lastName: 'Biber', groupId: group })
    none = addChild(db, 1, { lastName: 'Chamäleon', groupId: group })
    formTemplate = db.select({ id: formTemplates.id }).from(formTemplates)
      .where(and(eq(formTemplates.facilityId, 1), eq(formTemplates.starterKey, 'child_development'))).get()!.id
    const actor = { id: leitungUser.id, role: 'admin' as const, permissions: permissionsOf('admin'), facilityId: 1 }
    db.delete(templateCategories).run()
    const category = createCategory(db, actor, { name: 'Beobachtung', audience: ALL })
    template = uploadTemplate(db, actor, { title: 'Elternfragebogen', scope: 'facility', categoryId: category, audience: ALL }, { ...pdf(), filename: 'e.pdf' }, NOW)
  })

  const form = (childId: number, date: string) =>
    createChildForm(db, leitung, childId, { templateId: formTemplate, date, start: null, participants: '' }, NOW)

  it('lists the Bögen and PDFs of each child newest first by their date, with an empty list for a child without', () => {
    form(kid, '2026-03-01')
    // On the same day the one made later comes first.
    createChildFormPdf(db, leitung, kid, { templateId: template, date: '2026-11-03' }, pdf(), LATER)
    form(kid, '2026-11-03')
    form(other, '2026-05-05')
    // A Bogen of the info visit (kind `info`) is no observation.
    db.insert(forms).values({
      facilityId: 1, kind: 'info', title: 'Infogespräch', content: '{"sections":[]}', createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(), childId: kid, formDate: '2026-12-01',
    }).run()
    const result = overviewFormsOf(db, leitung, [kid, other, none])
    expect(result.get(kid)).toEqual([
      { date: '2026-11-03', title: 'Elternfragebogen', pdf: true },
      { date: '2026-11-03', title: 'Entwicklungsgespräch', pdf: false },
      { date: '2026-03-01', title: 'Entwicklungsgespräch', pdf: false },
    ])
    expect(result.get(other)).toEqual([{ date: '2026-05-05', title: 'Entwicklungsgespräch', pdf: false }])
    expect(result.get(none)).toEqual([])
    // childrenOverview brings them with each row.
    const rows = childrenOverview(db, leitung, TODAY, NOW).children
    expect(rows.find(row => row.id === none)!.forms).toEqual([])
    expect(rows.find(row => row.id === other)!.forms).toHaveLength(1)
  })

  it('shows nothing to a viewer who may not read the Bögen in the record (never more than the record)', () => {
    form(kid, '2026-03-01')
    createChildFormPdf(db, leitung, kid, { templateId: template, date: '2026-11-03' }, pdf(), NOW)
    // An account without children.ownAccount and without childForms.edit reaches no child data outside the tablet.
    const outsider: ChildViewer = { ...leitung, role: 'observer', permissions: permissionsOf('observer'), employeeId: null }
    expect(overviewFormsOf(db, outsider, [kid]).get(kid)).toEqual([])
    // At the tablet whoever sees the child reads its Bögen.
    const tablet: ChildViewer = { ...outsider, onTablet: true }
    expect(overviewFormsOf(db, tablet, [kid]).get(kid)).toHaveLength(2)
  })
})
