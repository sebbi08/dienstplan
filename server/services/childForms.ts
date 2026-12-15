import { and, asc, desc, eq, inArray, isNotNull, isNull, lte } from 'drizzle-orm'
import {
  canCreateChildForm, canManageChildForms, childFormRight, type ChildFormRight, type ChildFormViewer,
} from '../../shared/domain/childForms'
import { childStatus, hiddenFromViewer } from '../../shared/domain/children'
import { isValidIsoDate } from '../../shared/domain/dates'
import { changedSince } from '../../shared/domain/formHistory'
import { checkAnswers, type FormAnswers, type FormContent } from '../../shared/domain/forms'
import { can } from '../../shared/domain/permissions'
import { nowInBerlin } from '../../shared/domain/timeRecords'
import type {
  ChildFormDto, ChildFormEditorDto, ChildFormInput, ChildFormListItemDto, ChildFormPdfDto, ChildFormSavedDto, ChildFormSaveInput,
  ChildFormsDto, OverviewFormDto,
} from '../../shared/types/api'
import type { Db } from '../db/client'
import {
  childFormPdfEditors, childFormPdfs, childGroupChanges, childParentMeetings, employees, facilities, formAttachments, formEditors, formRevisions, forms, groups,
} from '../db/schema'
import { assertGroupRight, loadChild, type ChildRow } from '../lib/childRecord'
import type { ChildViewer } from '../lib/childViewer'
import { ServiceError } from '../lib/errors'
import { mayChangeRestricted } from '../lib/restriction'
import { settleDue } from './childGroupChanges'
import { itemChangesOf, lastOpened, markOpened, recordRevision } from './formRevisions'
import { loadTemplate, templateChoices, withFormErrors } from './formTemplates'

export const CHILD_FORM_LIMITS = { participants: 300 } as const
/**
 * The forms of a child's record: its observation forms (kind `child`) and, read only, those of the info visit it was
 * taken over from (kind `info`, server/services/visits.ts). Those are pre-admission records: only childForms.manage
 * (Leitung, Träger) with the own account sees them (`seesInfoForms`), nobody unlocks, deletes or changes them.
 */
const CHILD_RECORD_KINDS: ('child' | 'info')[] = ['child', 'info']

type FormRow = typeof forms.$inferSelect
type ChildForm = FormRow & { childId: number }

/**
 * The child as the viewer sees it, with whether it is archived and whether it is in the viewer's home group (see
 * `inHomeGroup`); 404 child_not_found when the viewer does not see it.
 */
/** `locked`: a Sperrvermerk (Art. 18 DSGVO) the viewer cannot change past (everyone but the Träger, assertNotArchived). */
export interface VisibleChild { row: ChildRow; archived: boolean; ownGroup: boolean; locked: boolean }

/**
 * Whether the child is in the home group of the person acting (employees.group_id, an employee of this facility): the
 * „eigene Gruppe“ of childForms.group. Only that group counts – not the groups a person without home group or a helper
 * from another facility sees, not a wider attendance scope, not a child without group.
 */
function inHomeGroup(db: Db, viewer: ChildViewer, groupId: number | null): boolean {
  if (viewer.employeeId === null || groupId === null) return false
  const employee = db.select({ groupId: employees.groupId }).from(employees)
    .where(and(eq(employees.id, viewer.employeeId), eq(employees.facilityId, viewer.facilityId))).get()
  return employee?.groupId === groupId
}

/**
 * The child's group today without applying anything (for reads, which never write): the group of a planned change whose
 * day has come but which the hourly run has not applied yet, else the record's. Writes apply it first (`settleDue`).
 */
function groupToday(db: Db, row: ChildRow, today: string): number | null {
  const due = db.select({ groupId: childGroupChanges.groupId }).from(childGroupChanges)
    .where(and(eq(childGroupChanges.childId, row.id), isNull(childGroupChanges.appliedAt), isNotNull(childGroupChanges.fromDate),
      lte(childGroupChanges.fromDate, today)))
    .orderBy(desc(childGroupChanges.fromDate)).get()
  return due ? due.groupId : row.groupId
}

/**
 * The facility's child under the viewer's visibility, as the record itself (see `getChild`): an archived record only
 * for managers, nothing the tablet hides from the viewer, no group the viewer does not see (all 404 child_not_found).
 * Before a write (`settle`) the child's due group changes are applied (as for every record write, see
 * `loadEditableChild`), so the group of today decides whether the child is of the viewer's own group.
 */
export function loadVisibleChild(db: Db, viewer: ChildViewer, childId: number, now: Date, settle = false): VisibleChild {
  const today = nowInBerlin(now).date
  const row = loadChild(db, viewer.facilityId, childId)
  const archived = childStatus(row, today) === 'archived'
  if (archived && !can(viewer.permissions, 'children.manage')) throw new ServiceError(404, 'child_not_found')
  if (hiddenFromViewer(row, viewer.visibility, today)) throw new ServiceError(404, 'child_not_found')
  assertGroupRight(viewer, row.groupId, 'read')
  const locked = row.restrictedOn !== null && !mayChangeRestricted(viewer.permissions)
  if (archived) return { row, archived, ownGroup: false, locked }
  // Reads see the record as it is stored (as `getChild` does) but judge the own group by today's group.
  if (!settle) return { row, archived, ownGroup: inHomeGroup(db, viewer, groupToday(db, row, today)), locked }
  settleDue(db, childId, today, now)
  const settled = loadChild(db, viewer.facilityId, childId)
  assertGroupRight(viewer, settled.groupId, 'read')
  return { row: settled, archived, ownGroup: inHomeGroup(db, viewer, settled.groupId), locked }
}

/** Whether the viewer sees the forms of the info visit (kind `info`): childForms.manage with the own account, never the tablet. */
export const seesInfoForms = (viewer: ChildViewer) => canManageChildForms(viewer) && !viewer.onTablet

/**
 * A child form of the viewer's facility (404 form_not_found otherwise, also for a form of the info visit the viewer
 * does not see) with its child as the viewer sees it.
 */
function loadForm(db: Db, viewer: ChildViewer, formId: number, now: Date, settle = false): { form: ChildForm; child: VisibleChild } {
  const form = db.select().from(forms)
    .where(and(eq(forms.id, formId), eq(forms.facilityId, viewer.facilityId), inArray(forms.kind, CHILD_RECORD_KINDS))).get()
  if (!form || form.childId === null || (form.kind === 'info' && !seesInfoForms(viewer))) throw new ServiceError(404, 'form_not_found')
  return { form: form as ChildForm, child: loadVisibleChild(db, viewer, form.childId, now, settle) }
}

/** The viewer as the form rules see it, for this child (own group = the person's home group, see `inHomeGroup`). */
export const asRightViewer = (viewer: ChildViewer, child: VisibleChild): ChildFormViewer => ({
  permissions: viewer.permissions, onTablet: viewer.onTablet, employeeId: viewer.employeeId, canSeeChild: true,
  ownGroup: child.ownGroup,
})

/** The employees unlocked for each of these forms. */
function editorsOf(db: Db, formIds: number[]): Map<number, Set<number>> {
  const result = new Map<number, Set<number>>(formIds.map(id => [id, new Set()]))
  if (formIds.length === 0) return result
  for (const row of db.select({ formId: formEditors.formId, employeeId: formEditors.employeeId }).from(formEditors)
    .where(inArray(formEditors.formId, formIds)).all()) {
    result.get(row.formId)!.add(row.employeeId)
  }
  return result
}

/** The employees unlocked for each of these PDF observations („Mitarbeiter freischalten“, as for a Bogen). */
export function pdfEditorsOf(db: Db, pdfIds: number[]): Map<number, Set<number>> {
  const result = new Map<number, Set<number>>(pdfIds.map(id => [id, new Set()]))
  if (pdfIds.length === 0) return result
  for (const row of db.select({ pdfId: childFormPdfEditors.pdfId, employeeId: childFormPdfEditors.employeeId }).from(childFormPdfEditors)
    .where(inArray(childFormPdfEditors.pdfId, pdfIds)).all()) {
    result.get(row.pdfId)!.add(row.employeeId)
  }
  return result
}

/** The viewer's right on one form of the child; an archived record is only read (it cannot be changed any more). */
function rightOn(viewer: ChildViewer, child: VisibleChild, formId: number, editors: ReadonlySet<number>): ChildFormRight {
  const right = childFormRight(asRightViewer(viewer, child), { keyEducatorId: child.row.keyEducatorId }, { id: formId }, editors)
  return right === 'edit' && (child.archived || child.locked) ? 'read' : right
}

/**
 * The viewer's right, refusing a viewer without one (404 child_not_found: they must not learn of the child). A form of
 * the info visit the child was taken over from (kind `info`) is only read.
 */
export function access(
  viewer: ChildViewer, child: VisibleChild, form: { id: number; kind: string }, editors: ReadonlySet<number>,
): 'read' | 'edit' {
  const right = rightOn(viewer, child, form.id, editors)
  if (right === 'none') throw new ServiceError(404, 'child_not_found')
  return form.kind === 'info' ? 'read' : right
}

/** A child form the viewer may read, with their right on it (404 exactly as when opening it, see `getChildForm`). */
export function readableChildForm(
  db: Db, viewer: ChildViewer, formId: number, now: Date = new Date(),
): { form: ChildForm; right: 'read' | 'edit' } {
  const { form, child } = loadForm(db, viewer, formId, now)
  return { form, right: access(viewer, child, form, editorsOf(db, [form.id]).get(form.id)!) }
}

/**
 * `canManage` is off on an archived record (unlocking and deleting are refused there, 409 child_archived) and on a form
 * of the info visit (409 info_form_read_only).
 */
function toListItem(form: ChildForm, right: 'read' | 'edit', viewer: ChildViewer, child: VisibleChild): ChildFormListItemDto {
  return {
    id: form.id, childId: form.childId, templateId: form.templateId, title: form.title, date: form.formDate ?? '',
    start: form.formStart, participants: form.formParticipants, parentMeetingId: form.parentMeetingId,
    updatedAt: form.updatedAt, updatedBy: form.updatedBy, right,
    canManage: canManageChildForms(viewer) && !child.archived && form.kind !== 'info',
    ...(form.kind === 'info' ? { infoVisit: true as const } : {}),
  }
}

/**
 * The child's forms, newest first (by date, then time), each with the viewer's right; its PDF observations (PDF
 * templates filled for it, childFormPdfs.ts) newest first (by date) with the same rights; and whether they may start one.
 */
export function listChildForms(db: Db, viewer: ChildViewer, childId: number, now: Date = new Date()): ChildFormsDto {
  const child = loadVisibleChild(db, viewer, childId, now)
  const rows = db.select().from(forms).where(and(eq(forms.childId, childId), inArray(forms.kind, seesInfoForms(viewer) ? CHILD_RECORD_KINDS : ['child'])))
    .orderBy(desc(forms.formDate), desc(forms.formStart), desc(forms.id)).all() as ChildForm[]
  const editors = editorsOf(db, rows.map(row => row.id))
  const canCreate = !child.archived && canCreateChildForm(asRightViewer(viewer, child), { keyEducatorId: child.row.keyEducatorId })
  // The tablet cannot read the template list itself (managers only), so whoever may start a form gets the choice here.
  const templates = canCreate
    ? templateChoices(db, viewer.facilityId, 'child', viewer)
    : []
  const pdfRows: PdfMetaRow[] = db.select(PDF_META).from(childFormPdfs).where(eq(childFormPdfs.childId, childId))
    .orderBy(desc(childFormPdfs.formDate), desc(childFormPdfs.id)).all()
  const pdfEditors = pdfEditorsOf(db, pdfRows.map(row => row.id))
  return {
    forms: rows.map(row => toListItem(row, access(viewer, child, row, editors.get(row.id)!), viewer, child)),
    pdfs: pdfRows.map(row => toPdfItem(row, access(viewer, child, { id: row.id, kind: 'child' }, pdfEditors.get(row.id)!), viewer, child)),
    canCreate,
    templates,
  }
}

/** No unlocked employees: for the rights on a child's forms in general (overview), where no single form counts. */
export const NO_EDITORS: ReadonlySet<number> = new Set()

/** Every column of a PDF observation except the file itself (lists never pull the bytes out of the database). */
export const PDF_META = {
  id: childFormPdfs.id, facilityId: childFormPdfs.facilityId, childId: childFormPdfs.childId, templateId: childFormPdfs.templateId,
  title: childFormPdfs.title, formDate: childFormPdfs.formDate, parentMeetingId: childFormPdfs.parentMeetingId, size: childFormPdfs.size,
  createdAt: childFormPdfs.createdAt, updatedAt: childFormPdfs.updatedAt, updatedBy: childFormPdfs.updatedBy,
}
export type PdfMetaRow = Omit<typeof childFormPdfs.$inferSelect, 'data'>

/** A PDF observation in the list; `canManage` (deleting) as for a Bogen: Leitung and Träger, never on an archived record. */
export function toPdfItem(row: PdfMetaRow, right: 'read' | 'edit', viewer: ChildViewer, child: VisibleChild): ChildFormPdfDto {
  return {
    id: row.id, childId: row.childId, templateId: row.templateId, title: row.title, date: row.formDate,
    parentMeetingId: row.parentMeetingId, size: row.size, updatedAt: row.updatedAt, updatedBy: row.updatedBy, right,
    canManage: canManageChildForms(viewer) && !child.archived,
  }
}

/**
 * One form with its content, answers and the printout's header (child, group, facility); per item the last change
 * (`itemChanges`) and the items changed since the viewer last opened the form (`changedSinceSeen`; the client records
 * the opening afterwards, see childFormHistory.ts `markChildFormOpened`).
 */
export function getChildForm(db: Db, viewer: ChildViewer, formId: number, now: Date = new Date()): ChildFormDto {
  const { form, child } = loadForm(db, viewer, formId, now)
  const right = access(viewer, child, form, editorsOf(db, [form.id]).get(form.id)!)
  const groupName = child.row.groupId === null ? null
    : db.select({ name: groups.name }).from(groups).where(eq(groups.id, child.row.groupId)).get()?.name ?? null
  const facilityName = db.select({ name: facilities.name }).from(facilities).where(eq(facilities.id, form.facilityId)).get()?.name ?? ''
  const itemChanges = itemChangesOf(db, form.id)
  return {
    ...toListItem(form, right, viewer, child),
    content: JSON.parse(form.content) as FormContent,
    answers: JSON.parse(form.answers) as FormAnswers,
    child: { firstName: child.row.firstName, lastName: child.row.lastName, birthDate: child.row.birthDate, groupName },
    facilityName,
    itemChanges,
    changedSinceSeen: changedSince(itemChanges, lastOpened(db, viewer, form.id)),
  }
}

interface Header { date: string; start: number | null; participants: string }

/** A valid ISO date, a start of 0–1439 minutes or none, participants trimmed to at most 300 characters. */
function checkedHeader(input: Header): Header {
  if (typeof input.date !== 'string' || !isValidIsoDate(input.date)) throw new ServiceError(400, 'child_form_date_invalid')
  if (input.start !== null && (!Number.isInteger(input.start) || input.start < 0 || input.start > 1439)) {
    throw new ServiceError(400, 'child_form_start_invalid')
  }
  const participants = input.participants.trim()
  if (participants.length > CHILD_FORM_LIMITS.participants) throw new ServiceError(400, 'child_form_participants_too_long')
  return { date: input.date, start: input.start, participants }
}

/** 409 child_archived: an archived record is only read; 409 child_restricted: one with a Sperrvermerk, but for the Träger. */
export function assertNotArchived(child: VisibleChild): void {
  if (child.archived) throw new ServiceError(409, 'child_archived')
  if (child.locked) throw new ServiceError(409, 'child_restricted')
}

/**
 * A parent meeting has at most one linked observation, a Bogen or a PDF observation (childFormPdfs.ts): one already
 * linked is 409 child_form_meeting_taken.
 */
export function assertMeetingFree(db: Db, meetingId: number): void {
  // Only a Bogen of the child counts, as `meetingsOf` shows it (a linked row of another kind would block forever).
  const taken = db.select({ id: forms.id }).from(forms).where(and(eq(forms.parentMeetingId, meetingId), eq(forms.kind, 'child'))).get()
    ?? db.select({ id: childFormPdfs.id }).from(childFormPdfs).where(eq(childFormPdfs.parentMeetingId, meetingId)).get()
  if (taken) throw new ServiceError(409, 'child_form_meeting_taken')
}

/**
 * A new form for the child from an active child template of the facility (its content copied, titled like it); returns
 * its id. Managers, with childForms.group whoever has the child's group as home group, and at the tablet the child's key educator
 * may (403 forbidden otherwise). From a parent meeting of
 * the child the header is the meeting's date, start and participants, and the two are linked (one linked item per
 * meeting: a Bogen or a PDF observation).
 */
export function createChildForm(
  db: Db, viewer: ChildViewer, childId: number, input: ChildFormInput, now: Date = new Date(),
): number {
  const child = loadVisibleChild(db, viewer, childId, now, true)
  assertNotArchived(child)
  if (!canCreateChildForm(asRightViewer(viewer, child), { keyEducatorId: child.row.keyEducatorId })) {
    throw new ServiceError(403, 'forbidden')
  }
  const template = loadTemplate(db, viewer.facilityId, input.templateId, viewer)
  if (template.kind !== 'child') throw new ServiceError(404, 'form_template_not_found')
  if (template.archived) throw new ServiceError(409, 'form_template_archived')
  let header: Header
  let parentMeetingId: number | null = null
  if (input.parentMeetingId !== undefined) {
    const meeting = db.select().from(childParentMeetings)
      .where(and(eq(childParentMeetings.id, input.parentMeetingId), eq(childParentMeetings.childId, childId))).get()
    if (!meeting) throw new ServiceError(404, 'meeting_not_found')
    assertMeetingFree(db, meeting.id)
    header = { date: meeting.date, start: meeting.start, participants: meeting.participants.slice(0, CHILD_FORM_LIMITS.participants) }
    parentMeetingId = meeting.id
  }
  else {
    header = checkedHeader(input)
  }
  const at = now.toISOString()
  try {
    return db.insert(forms).values({
      facilityId: viewer.facilityId, templateId: template.id, kind: 'child', title: template.name, content: template.content,
      answers: '{}', createdAt: at, updatedAt: at, updatedBy: viewer.name, childId, parentMeetingId,
      formDate: header.date, formStart: header.start, formParticipants: header.participants,
    }).returning({ id: forms.id }).get().id
  }
  catch (error) {
    // Someone filled a form for the meeting at the same moment (the unique index on the link). A PDF observation for the
    // meeting is checked above in the same synchronous run (better-sqlite3), so nothing comes in between.
    if (parentMeetingId !== null && String((error as Error).message).includes('UNIQUE')) {
      throw new ServiceError(409, 'child_form_meeting_taken')
    }
    throw error
  }
}

/**
 * Stores the header and the answers (checked against the form's own content) for a viewer with the edit right (403
 * forbidden otherwise). `expectedUpdatedAt` is the last change the saver had loaded; when someone saved in between,
 * nothing is written (409 form_changed). A save that changed answers is kept as a revision („Verlauf“), and the saver
 * counts as having opened the form now. Returns the new last change.
 */
export function saveChildForm(
  db: Db, viewer: ChildViewer, formId: number, input: ChildFormSaveInput, now: Date = new Date(),
): ChildFormSavedDto {
  const { form, child } = loadForm(db, viewer, formId, now, true)
  assertNotArchived(child)
  if (access(viewer, child, form, editorsOf(db, [form.id]).get(form.id)!) !== 'edit') {
    throw new ServiceError(403, 'forbidden')
  }
  if (form.updatedAt !== input.expectedUpdatedAt) throw new ServiceError(409, 'form_changed')
  const header = checkedHeader(input)
  const content = JSON.parse(form.content) as FormContent
  const answers = withFormErrors(() => checkAnswers(content, input.answers))
  const updatedAt = now.toISOString()
  db.transaction((tx) => {
    const result = tx.update(forms).set({
      answers: JSON.stringify(answers), formDate: header.date, formStart: header.start, formParticipants: header.participants,
      updatedAt, updatedBy: viewer.name,
    }).where(and(eq(forms.id, form.id), eq(forms.updatedAt, input.expectedUpdatedAt))).run()
    if (result.changes !== 1) throw new ServiceError(409, 'form_changed')
    recordRevision(tx, form.id, content, JSON.parse(form.answers) as FormAnswers, answers, viewer.name, updatedAt)
    markOpened(tx, viewer, form.id, updatedAt)
  })
  return { updatedAt, updatedBy: viewer.name }
}

/** 403 forbidden without childForms.manage (Leitung, Träger). */
function assertManager(viewer: ChildViewer): void {
  if (!canManageChildForms(viewer)) throw new ServiceError(403, 'forbidden')
}

/** A form of the info visit is neither unlocked nor deleted (409 info_form_read_only); it goes with the child's record. */
function assertNotInfoForm(form: ChildForm): void {
  if (form.kind === 'info') throw new ServiceError(409, 'info_form_read_only')
}

/** Deletes a form with its unlocked employees (Leitung and Träger only). */
export function deleteChildForm(db: Db, viewer: ChildViewer, formId: number, now: Date = new Date()): void {
  const { form, child } = loadForm(db, viewer, formId, now)
  assertManager(viewer)
  assertNotInfoForm(form)
  assertNotArchived(child)
  db.delete(forms).where(eq(forms.id, form.id)).run()
}

function editorList(db: Db, formId: number): ChildFormEditorDto[] {
  return db.select({
    employeeId: formEditors.employeeId, name: employees.name, grantedAt: formEditors.grantedAt, grantedBy: formEditors.grantedBy,
  }).from(formEditors).innerJoin(employees, eq(employees.id, formEditors.employeeId))
    .where(eq(formEditors.formId, formId)).orderBy(asc(employees.name), asc(employees.id)).all()
}

/** The employees unlocked for the form (Leitung and Träger only). */
export function listChildFormEditors(db: Db, viewer: ChildViewer, formId: number, now: Date = new Date()): ChildFormEditorDto[] {
  const { form } = loadForm(db, viewer, formId, now)
  assertManager(viewer)
  assertNotInfoForm(form)
  return editorList(db, form.id)
}

/**
 * The employees to unlock (each once) for a Bogen or a PDF observation: employees of the viewer's facility (404
 * employee_not_found for any other); nobody who has left is unlocked anew (409 employee_inactive), a grant they
 * already have (`current`) may stay until it is revoked.
 */
export function checkedEditors(
  db: Db, viewer: ChildViewer, employeeIds: number[], current: ReadonlySet<number>, now: Date,
): number[] {
  const wanted = [...new Set(employeeIds)]
  if (wanted.length === 0) return wanted
  const known = db.select({ id: employees.id, leftOn: employees.leftOn }).from(employees)
    .where(and(inArray(employees.id, wanted), eq(employees.facilityId, viewer.facilityId))).all()
  if (known.length !== wanted.length) throw new ServiceError(404, 'employee_not_found')
  const today = nowInBerlin(now).date
  if (known.some(employee => !current.has(employee.id) && employee.leftOn !== null && employee.leftOn < today)) {
    throw new ServiceError(409, 'employee_inactive')
  }
  return wanted
}

/**
 * „Mitarbeiter freischalten“: the form's unlocked employees become exactly these employees of the facility (404
 * employee_not_found for any other); grants that stay keep their date, new ones are stored with the manager's name.
 * Leitung and Träger only; returns the new list.
 */
export function setChildFormEditors(
  db: Db, viewer: ChildViewer, formId: number, employeeIds: number[], now: Date = new Date(),
): ChildFormEditorDto[] {
  const { form, child } = loadForm(db, viewer, formId, now)
  assertManager(viewer)
  assertNotInfoForm(form)
  assertNotArchived(child)
  const current = editorsOf(db, [form.id]).get(form.id)!
  const wanted = checkedEditors(db, viewer, employeeIds, current, now)
  const at = now.toISOString()
  db.transaction((tx) => {
    const gone = [...current].filter(id => !wanted.includes(id))
    if (gone.length > 0) {
      tx.delete(formEditors).where(and(eq(formEditors.formId, form.id), inArray(formEditors.employeeId, gone))).run()
    }
    const added = wanted.filter(id => !current.has(id))
    if (added.length > 0) {
      tx.insert(formEditors).values(added.map(employeeId => ({ formId: form.id, employeeId, grantedAt: at, grantedBy: viewer.name })))
        .run()
    }
  })
  return editorList(db, form.id)
}

/**
 * The observations of these children for the overview tab „Beobachtungen“ (Kinder → Übersicht): the Bögen of kind
 * `child` and the PDF observations, newest first by their date (`formDate`, not the last change; on the same day the one
 * made later first), with date, title and whether it is a PDF – exactly what the record lists in „Beobachtungen“ (every
 * stored form counts, there are no drafts), never the Bögen of an info visit. The caller passes only children the
 * viewer sees; a viewer who may not read a child's Bögen (see `childFormRight`: off the tablet only with
 * children.ownAccount or childForms.edit) gets empty lists. Every given child has an entry.
 */
export function overviewFormsOf(db: Db, viewer: ChildViewer, childIds: number[]): Map<number, OverviewFormDto[]> {
  const byChild = new Map<number, (OverviewFormDto & { createdAt: string })[]>(childIds.map(id => [id, []]))
  const reads = childFormRight({
    permissions: viewer.permissions, onTablet: viewer.onTablet, employeeId: viewer.employeeId, canSeeChild: true, ownGroup: false,
  }, { keyEducatorId: null }, null, NO_EDITORS) !== 'none'
  if (childIds.length > 0 && reads) {
    for (const row of db.select({ childId: forms.childId, date: forms.formDate, title: forms.title, createdAt: forms.createdAt }).from(forms)
      .where(and(inArray(forms.childId, childIds), eq(forms.kind, 'child'))).all()) {
      byChild.get(row.childId!)!.push({ date: row.date ?? '', title: row.title, pdf: false, createdAt: row.createdAt })
    }
    for (const row of db.select({ childId: childFormPdfs.childId, date: childFormPdfs.formDate, title: childFormPdfs.title, createdAt: childFormPdfs.createdAt })
      .from(childFormPdfs).where(inArray(childFormPdfs.childId, childIds)).all()) {
      byChild.get(row.childId)!.push({ date: row.date, title: row.title, pdf: true, createdAt: row.createdAt })
    }
  }
  return new Map([...byChild].map(([childId, list]) => [childId, list
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))
    .map(({ createdAt: _, ...form }) => form)]))
}

/**
 * A child moves to another facility (in its transaction): the new record (`toChildId`) gets copies of the chosen forms
 * of the old one (`formIds`: Bögen and accident reports alike), each with its history („Verlauf“) and its attachments
 * (with their own copy of the file). The templates stay with the old facility (the copies keep their own content, so
 * they have no template) and so do its people: no editor grants, no „zuletzt geöffnet“, no author or uploader link of
 * an accident report (the names stay; a copied report names the facility it was filed in, `movedFrom`). A form filled
 * for a parent meeting keeps that link when the meeting is copied too (`meetings`: old id → new id). The old record's
 * forms stay as they are.
 */
export function copyChildForms(
  db: Db, formIds: number[], toChildId: number, facilityId: number, meetings: Map<number, number>, fromFacilityName: string,
): void {
  if (formIds.length === 0) return
  const rows = db.select().from(forms).where(inArray(forms.id, formIds)).orderBy(asc(forms.id)).all()
  for (const { id, ...form } of rows) {
    const copy = db.insert(forms).values({
      ...form, facilityId, childId: toChildId, templateId: null,
      parentMeetingId: form.parentMeetingId === null ? null : meetings.get(form.parentMeetingId) ?? null,
      createdByUserId: null, createdByEmployeeId: null, sourceFormId: null, sourceTalkDate: null, infoVisitId: null, applicantVisitId: null,
      // An accident report stays the old facility's (overview, reminders): the copy names where it was filed.
      movedFrom: form.kind === 'accident' ? form.movedFrom ?? fromFacilityName : form.movedFrom,
    }).returning({ id: forms.id }).get().id
    for (const { id: _, ...revision } of db.select().from(formRevisions).where(eq(formRevisions.formId, id)).orderBy(asc(formRevisions.id)).all()) {
      db.insert(formRevisions).values({ ...revision, formId: copy }).run()
    }
    for (const { id: _, ...attachment } of db.select().from(formAttachments).where(eq(formAttachments.formId, id)).orderBy(asc(formAttachments.id)).all()) {
      db.insert(formAttachments).values({ ...attachment, formId: copy, uploadedByUserId: null, uploadedByEmployeeId: null }).run()
    }
  }
}
