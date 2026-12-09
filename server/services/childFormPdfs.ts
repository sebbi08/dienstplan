import { and, asc, eq, inArray } from 'drizzle-orm'
import { canCreateChildForm, canManageChildForms } from '../../shared/domain/childForms'
import { isValidIsoDate } from '../../shared/domain/dates'
import type { Db } from '../db/client'
import { childFormPdfs, childParentMeetings } from '../db/schema'
import type { ChildViewer } from '../lib/childViewer'
import { ServiceError } from '../lib/errors'
import { safeFileNamePart } from '../lib/fileName'
import { checkedDocumentFile } from '../lib/fileSignature'
import {
  access, asRightViewer, assertMeetingFree, assertNotArchived, loadVisibleChild, NO_EDITORS, PDF_META, type PdfMetaRow,
  type VisibleChild,
} from './childForms'
import { homeGroupOf } from './documentTargets'
import { visibleTemplate, type TemplateViewer } from './printTemplates'

/**
 * „Beobachtungen“ from PDF templates: a PDF template of the facility (Dokumente → Vorlagen) filled in the app's fill view
 * and stored as an observation of the child (child_form_pdfs), listed with the Bögen of the record (childForms.ts
 * `listChildForms`), never under „Dokumente“. The rights are those of the Bögen (shared/domain/childForms.ts): who may
 * start a Bogen fills one (managers, with „Bögen der eigenen Gruppe“ the staff whose home group is the child's group,
 * the key educator at the tablet), whoever edits a Bogen of the child fills one further („Bearbeiten“, replaces the
 * file), whoever reads the Bögen opens it, Leitung and Träger delete it; nobody is unlocked for a single PDF. An archived
 * record is only read. Which templates can be picked follows the template list („Aus Vorlage ausfüllen“). The file is
 * stored like a child document (PDF only, at most 30 MB).
 */

/** A new PDF observation: the template it was filled from and its day, or the parent meeting it is for (its day). */
export interface ChildFormPdfInput {
  templateId: number
  date?: string
  parentMeetingId?: number
}

/**
 * The person as the template list judges them (GET /api/print-templates, „Aus Vorlage ausfüllen“): an account with its
 * role, permissions and its employee's home group; the tablet as the tablet (role `terminal`) with the home group of the
 * person who unlocked it.
 */
export function templateViewerOf(db: Db, viewer: ChildViewer): TemplateViewer {
  return {
    role: viewer.onTablet ? 'terminal' : viewer.role,
    permissions: viewer.onTablet ? new Set() : viewer.permissions,
    facilityId: viewer.facilityId,
    homeGroupId: homeGroupOf(db, viewer.employeeId),
  }
}

/** Only PDF files, with the size limit of the child documents. */
const checkedPdf = (data: Buffer) => checkedDocumentFile(data, ['application/pdf'], 'form_pdf_type_invalid')

/** A PDF observation of the viewer's facility (404 form_pdf_not_found otherwise) with its child as the viewer sees it. */
function loadPdf(db: Db, viewer: ChildViewer, id: number, now: Date, settle = false): { row: PdfMetaRow; child: VisibleChild } {
  const row: PdfMetaRow | undefined = db.select(PDF_META).from(childFormPdfs)
    .where(and(eq(childFormPdfs.id, id), eq(childFormPdfs.facilityId, viewer.facilityId))).get()
  if (!row) throw new ServiceError(404, 'form_pdf_not_found')
  return { row, child: loadVisibleChild(db, viewer, row.childId, now, settle) }
}

/** The viewer's right on the PDF, as on a Bogen of the child nobody is unlocked for (404 child_not_found without one). */
const rightOn = (viewer: ChildViewer, child: VisibleChild, row: PdfMetaRow) => access(viewer, child, { id: row.id, kind: 'child' }, NO_EDITORS)

/**
 * Stores a filled PDF template as an observation of the child; returns its id. Whoever may start a Bogen for the child
 * may (403 forbidden otherwise; 409 child_archived on an archived record). The template must be one the person sees in
 * the template list (`templateViewerOf`, 404 print_template_not_found otherwise); its title is kept. From a parent meeting
 * of the child (404 meeting_not_found otherwise) the day is the meeting's and the two are linked: a meeting has at most
 * one linked item, a Bogen or a PDF (409 child_form_meeting_taken). Otherwise a valid day is required (400
 * child_form_date_invalid).
 */
export function createChildFormPdf(
  db: Db, viewer: ChildViewer, childId: number, input: ChildFormPdfInput, file: { data: Buffer }, now: Date = new Date(),
): number {
  const child = loadVisibleChild(db, viewer, childId, now, true)
  assertNotArchived(child)
  if (!canCreateChildForm(asRightViewer(viewer, child), { keyEducatorId: child.row.keyEducatorId })) {
    throw new ServiceError(403, 'forbidden')
  }
  const template = visibleTemplate(db, templateViewerOf(db, viewer), input.templateId)
  let date: string
  let parentMeetingId: number | null = null
  if (input.parentMeetingId !== undefined) {
    const meeting = db.select({ id: childParentMeetings.id, date: childParentMeetings.date }).from(childParentMeetings)
      .where(and(eq(childParentMeetings.id, input.parentMeetingId), eq(childParentMeetings.childId, childId))).get()
    if (!meeting) throw new ServiceError(404, 'meeting_not_found')
    assertMeetingFree(db, meeting.id)
    date = meeting.date
    parentMeetingId = meeting.id
  }
  else {
    if (typeof input.date !== 'string' || !isValidIsoDate(input.date)) throw new ServiceError(400, 'child_form_date_invalid')
    date = input.date
  }
  checkedPdf(file.data)
  const at = now.toISOString()
  try {
    return db.insert(childFormPdfs).values({
      facilityId: viewer.facilityId, childId, templateId: template.id, title: template.title.slice(0, 200), formDate: date,
      parentMeetingId, size: file.data.length, data: file.data, createdAt: at, updatedAt: at, updatedBy: viewer.name,
    }).returning({ id: childFormPdfs.id }).get().id
  }
  catch (error) {
    // The unique index on the link: someone linked a PDF to the meeting at the same moment.
    if (parentMeetingId !== null && String((error as Error).message).includes('UNIQUE')) {
      throw new ServiceError(409, 'child_form_meeting_taken')
    }
    throw error
  }
}

/**
 * „Bearbeiten“: the PDF filled further replaces the stored file, for whoever edits the child's Bögen (403 forbidden
 * otherwise; 409 child_archived on an archived record). Template, title, day and meeting stay; the save counts as the
 * last change (time and name).
 */
export function replaceChildFormPdfFile(
  db: Db, viewer: ChildViewer, id: number, file: { data: Buffer }, now: Date = new Date(),
): void {
  const { row, child } = loadPdf(db, viewer, id, now, true)
  assertNotArchived(child)
  if (rightOn(viewer, child, row) !== 'edit') throw new ServiceError(403, 'forbidden')
  checkedPdf(file.data)
  db.update(childFormPdfs).set({ data: file.data, size: file.data.length, updatedAt: now.toISOString(), updatedBy: viewer.name })
    .where(eq(childFormPdfs.id, row.id)).run()
}

/** Deletes a PDF observation: Leitung and Träger (403 forbidden otherwise), never on an archived record (409 child_archived). */
export function deleteChildFormPdf(db: Db, viewer: ChildViewer, id: number, now: Date = new Date()): void {
  const { row, child } = loadPdf(db, viewer, id, now)
  if (!canManageChildForms(viewer)) throw new ServiceError(403, 'forbidden')
  assertNotArchived(child)
  db.delete(childFormPdfs).where(eq(childFormPdfs.id, row.id)).run()
}

/**
 * The file of a PDF observation for whoever reads the child's Bögen (404 as for a Bogen otherwise), named
 * `<Titel>-<Nachname>-<Datum>.pdf`.
 */
export function readChildFormPdfFile(
  db: Db, viewer: ChildViewer, id: number, now: Date = new Date(),
): { data: Buffer; mimeType: string; fileName: string } {
  const { row, child } = loadPdf(db, viewer, id, now)
  rightOn(viewer, child, row)
  const { data } = db.select({ data: childFormPdfs.data }).from(childFormPdfs).where(eq(childFormPdfs.id, row.id)).get()!
  const base = [row.title, child.row.lastName, row.formDate].map(safeFileNamePart).filter(part => part !== '').join('-')
  return { data, mimeType: 'application/pdf', fileName: `${base || 'Beobachtung'}.pdf` }
}

/**
 * A child moves to another facility (in its transaction): the new record (`toChildId`) gets copies of the chosen PDF
 * observations (`ids`, of the old record), each with its own copy of the file. The template stays with the old facility
 * (no template link); the link to a parent meeting stays when the meeting is copied too (`meetings`: old id → new id).
 */
export function copyChildFormPdfs(
  db: Db, ids: number[], fromChildId: number, toChildId: number, facilityId: number, meetings: Map<number, number>,
): void {
  if (ids.length === 0) return
  const rows = db.select().from(childFormPdfs)
    .where(and(inArray(childFormPdfs.id, ids), eq(childFormPdfs.childId, fromChildId))).orderBy(asc(childFormPdfs.id)).all()
  for (const { id: _, ...row } of rows) {
    db.insert(childFormPdfs).values({
      ...row, facilityId, childId: toChildId, templateId: null, data: Buffer.from(row.data),
      parentMeetingId: row.parentMeetingId === null ? null : meetings.get(row.parentMeetingId) ?? null,
    }).run()
  }
}

/** The PDF observations of a child for the move dialog (title and day), oldest first. */
export function childFormPdfsForMove(db: Db, childId: number): { id: number; title: string; date: string }[] {
  return db.select({ id: childFormPdfs.id, title: childFormPdfs.title, date: childFormPdfs.formDate }).from(childFormPdfs)
    .where(eq(childFormPdfs.childId, childId)).orderBy(asc(childFormPdfs.id)).all()
}
