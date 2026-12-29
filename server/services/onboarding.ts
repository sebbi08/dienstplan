import { createHash } from 'node:crypto'
import { and, asc, eq, gte, inArray, isNotNull, isNull, min, ne, or } from 'drizzle-orm'
import { JOB_TITLES, QUALIFICATION_TITLES } from '../../shared/domain/accidents'
import { todayIso } from '../../shared/domain/dates'
import {
  ONBOARDING_LIMITS, onboardingProgress, onboardingStepDone, type OnboardingLogAction, type OnboardingRole, type OnboardingStatus,
} from '../../shared/domain/onboarding'
import { can } from '../../shared/domain/permissions'
import { FOLDER_PERMISSION, type EmployeeDocumentFolder } from '../../shared/domain/personnel'
import type { IsoDate } from '../../shared/domain/types'
import type {
  EmployeeOnboardingDto, MyOnboardingDto, OnboardingChecklistDto, OnboardingHeadDto, OnboardingOverviewDto, OnboardingPersonDto, OnboardingSignatureDto, OnboardingStepDto,
} from '../../shared/types/api'
import type { Db } from '../db/client'
import {
  employeeDocuments, employeeHours, employees, groups, onboardingChecklists, onboardingLog, onboardingSignatures, onboardingSteps, requiredDocumentTypes, users,
} from '../db/schema'
import { ServiceError } from '../lib/errors'
import { storedDocumentFile } from '../lib/fileSignature'
import { checkedOnboardingSteps, checkedOnboardingText, listOnboardingTemplates, loadOnboardingTemplate } from './onboardingTemplates'
import { accountName, matchingOnboardingType, type RequiredDocsActor } from './requiredDocuments'
import type { Signer } from './signRequests'

/**
 * „Einarbeitungs-Checkliste“ of a person (docs/BETRIEB.md; shared/domain/onboarding.ts), started from a Vorlage with its
 * own copy of the steps, one running per person at a time.
 *
 * A Vorlage with a text of the „Bestätigung“ gives the checklist a last step of the kind 'confirmation': signed like any
 * other, but only once every other step is done, by the new person and by the Ansprechperson / Pat*in or somebody of the
 * Leitung. Once somebody has signed it, nothing is opened again behind it until that signature is taken back.
 *
 * The office (employees.view and the key of the folder the checklist belongs to: the Pflichtdokument's, without one the
 * folder it was started for) starts it, sets its head (Pat*in, Abschlussgespräch) and the Anmerkungen, marks steps
 * „entfällt“, adds steps, changes the text of a step nobody has signed, takes back signatures (with a reason, kept in
 * the history), stops it, and deletes one nobody ever signed. It never signs for anybody.
 *
 * Signing goes with the own account or with the PIN at the Kita-Tablet (`Signer`, as for documents to sign): the new
 * person signs their own steps and names who explained each; that person signs only the steps they are named at, or
 * declines („habe ich nicht erklärt“), and sees nothing else of the checklist. Every signature is a request of its own
 * and keeps the drawn picture with the step; no route ever hands a picture to a signer. It names the text it stands under
 * (`fingerprint`), so nobody signs a text they have not seen. Once every step has both signatures or is „entfällt“ the
 * checklist is done. Then only taking back a signature or an „entfällt“ is possible: it opens the checklist again and
 * deletes the filed PDF, which is made anew at the end.
 */

/** Whoever works with the checklists in the office. */
export type OnboardingActor = Pick<RequiredDocsActor, 'id' | 'permissions'>
type Actor = OnboardingActor
type ChecklistRow = typeof onboardingChecklists.$inferSelect
type StepRow = typeof onboardingSteps.$inferSelect
type SignRow = Pick<typeof onboardingSignatures.$inferSelect, 'stepId' | 'role' | 'name' | 'signedAt'>

const mayUse = (actor: Pick<Actor, 'permissions'>, folder: EmployeeDocumentFolder) => can(actor.permissions, FOLDER_PERMISSION[folder])
const working = (leftOn: IsoDate | null, today: IsoDate) => leftOn === null || leftOn >= today

function log(tx: Db, checklistId: number, now: Date, action: OnboardingLogAction, actorName: string, stepText = '', detail = ''): void {
  tx.insert(onboardingLog).values({ checklistId, at: now.toISOString(), action, actorName, stepText, detail }).run()
}

// ---- reading --------------------------------------------------------------------

const stepsOf = (db: Db, checklistIds: number[]): StepRow[] => checklistIds.length === 0
  ? []
  : db.select().from(onboardingSteps).where(inArray(onboardingSteps.checklistId, checklistIds))
    .orderBy(asc(onboardingSteps.sortOrder), asc(onboardingSteps.id)).all()

/** The signatures of the checklists' steps, without the pictures. */
function signaturesOf(db: Db, checklistIds: number[]): Map<number, Partial<Record<OnboardingRole, SignRow>>> {
  const rows = checklistIds.length === 0
    ? []
    : db.select({ stepId: onboardingSignatures.stepId, role: onboardingSignatures.role, name: onboardingSignatures.name, signedAt: onboardingSignatures.signedAt })
      .from(onboardingSignatures).innerJoin(onboardingSteps, eq(onboardingSteps.id, onboardingSignatures.stepId))
      .where(inArray(onboardingSteps.checklistId, checklistIds)).all()
  const byStep = new Map<number, Partial<Record<OnboardingRole, SignRow>>>()
  for (const row of rows) byStep.set(row.stepId, { ...byStep.get(row.stepId), [row.role]: row })
  return byStep
}

type Signs = Partial<Record<OnboardingRole, SignRow>>
const signDto = (row: SignRow | undefined): OnboardingSignatureDto | null => (row ? { name: row.name, signedAt: row.signedAt } : null)
const stepState = (step: StepRow, signs: Signs | undefined) =>
  ({ newSigned: signs?.new !== undefined, explainerSigned: signs?.explainer !== undefined, skipped: step.skippedAt !== null })

/** The „Bestätigung“ that cannot be signed yet, as another step of its checklist is not done. */
function lockedSteps(steps: readonly StepRow[], signs: Map<number, Signs>): Set<number> {
  const open = new Set(steps.filter(step => step.kind === 'step' && !onboardingStepDone(stepState(step, signs.get(step.id)))).map(step => step.checklistId))
  return new Set(steps.filter(step => step.kind === 'confirmation' && open.has(step.checklistId)).map(step => step.id))
}

type Colleague = OnboardingPersonDto
/** The people with an own account that can be used; without one and without a PIN nobody can sign. */
const withAccount = (db: Db) => new Set(db.select({ id: users.employeeId }).from(users).where(and(isNotNull(users.employeeId), eq(users.active, true))).all().map(row => row.id))
/** Who can be named as „erklärt von“: the facility's people who have not left, not the new person. */
function colleaguesOf(db: Db, facilityId: number, exceptId: number, today: IsoDate): Colleague[] {
  const accounts = withAccount(db)
  return db.select({ id: employees.id, name: employees.name, pinHash: employees.pinHash }).from(employees)
    .where(and(eq(employees.facilityId, facilityId), or(isNull(employees.leftOn), gte(employees.leftOn, today))))
    .all().filter(person => person.id !== exceptId).map(({ id, name, pinHash }) => ({ id, name, noAccess: pinHash === null && !accounts.has(id) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'de'))
}

/**
 * Stands for the text of a step as somebody sees it: Abschnitt, text and hint. The new person signs the „Bestätigung“ below
 * the Anmerkungen (`remarks`), so these count there; whoever explained does not see them.
 */
const fingerprintOf = (step: Pick<StepRow, 'kind' | 'section' | 'text' | 'hint'>, remarks = '') =>
  createHash('sha256').update(JSON.stringify([step.section, step.text, step.hint, ...(step.kind === 'confirmation' && remarks !== '' ? [remarks] : [])])).digest('hex').slice(0, 16)

/**
 * Who can be named at the „Bestätigung“: the Ansprechperson / Pat*in and the colleagues with an account of the Leitung or
 * the Träger; everybody while none of them can sign (the Leitung may have no employee record).
 */
function confirmersOf(db: Db, colleagues: readonly Colleague[], mentorId: number | null): Colleague[] {
  const leading = new Set(db.select({ id: users.employeeId }).from(users).where(and(inArray(users.role, ['provider', 'admin']), eq(users.active, true))).all().map(row => row.id))
  const chosen = colleagues.filter(person => person.id === mentorId || leading.has(person.id))
  return chosen.some(person => !person.noAccess) ? chosen : [...colleagues]
}

/** The Ansprechperson / Pat*in first: they explain most of it. */
const mentorFirst = (colleagues: readonly Colleague[], mentorId: number | null): Colleague[] =>
  [...colleagues.filter(person => person.id === mentorId), ...colleagues.filter(person => person.id !== mentorId)]

/**
 * The head of a checklist: Gruppe, Funktion and Eintrittsdatum as the person's record says now, Ansprechperson and
 * Abschlussgespräch as entered. Without `contract` (Vertragsangaben ansehen) the Funktion is the qualification and the
 * Eintrittsdatum is left out, as elsewhere.
 */
export function onboardingHead(db: Db, checklist: Pick<ChecklistRow, 'employeeId' | 'mentorEmployeeId' | 'closingTalkOn'>, contract: boolean, today: IsoDate): OnboardingHeadDto {
  const person = db.select({
    facilityId: employees.facilityId, jobKey: employees.jobKey, jobOther: employees.jobOther, qualification: employees.qualification,
    employedSince: employees.employedSince, groupName: groups.name,
  }).from(employees).leftJoin(groups, eq(groups.id, employees.groupId)).where(eq(employees.id, checklist.employeeId)).get()!
  const job = person.jobKey === 'other' ? person.jobOther : person.jobKey === null ? null : JOB_TITLES[person.jobKey] ?? null
  const qualification = person.qualification === null ? null : QUALIFICATION_TITLES[person.qualification] ?? null
  const since = () => person.employedSince
    ?? db.select({ first: min(employeeHours.validFrom) }).from(employeeHours).where(eq(employeeHours.employeeId, checklist.employeeId)).get()?.first ?? null
  const mentor = checklist.mentorEmployeeId === null
    ? undefined
    : db.select({ id: employees.id, name: employees.name, facilityId: employees.facilityId, leftOn: employees.leftOn }).from(employees)
      .where(eq(employees.id, checklist.mentorEmployeeId)).get()
  return {
    groupName: person.groupName, position: (contract ? job : null) ?? qualification, employedSince: contract ? since() : null,
    mentor: mentor ? { id: mentor.id, name: mentor.name, gone: mentor.facilityId !== person.facilityId || !working(mentor.leftOn, today) } : null,
    closingTalkOn: checklist.closingTalkOn,
  }
}

/** Names of the people chosen at the steps (also of those who left or moved). */
function namesOf(db: Db, steps: readonly StepRow[]): Map<number, string> {
  const ids = [...new Set(steps.flatMap(step => step.explainerEmployeeId ?? []))]
  return ids.length === 0
    ? new Map()
    : new Map(db.select({ id: employees.id, name: employees.name }).from(employees).where(inArray(employees.id, ids)).all().map(row => [row.id, row.name]))
}

function stepDto(step: StepRow, signs: Signs | undefined, names: Map<number, string>, available: ReadonlyMap<number, Colleague>, locked: ReadonlySet<number>, remarks = ''): OnboardingStepDto {
  const explainerId = step.explainerEmployeeId
  return {
    id: step.id, kind: step.kind, locked: locked.has(step.id), section: step.section, text: step.text, hint: step.hint, added: step.added,
    explainer: explainerId === null ? null : { id: explainerId, name: names.get(explainerId) ?? '', gone: !available.has(explainerId), noAccess: available.get(explainerId)?.noAccess ?? false },
    fingerprint: fingerprintOf(step, remarks),
    declinedBy: step.declinedByName,
    newSignature: signDto(signs?.new), explainerSignature: signDto(signs?.explainer),
    skipped: step.skippedAt === null ? null : { at: step.skippedAt, reason: step.skipReason ?? '', by: step.skippedByName ?? '' },
    done: onboardingStepDone(stepState(step, signs)),
  }
}

/** The person of the facility (404 employee_not_found otherwise). */
function loadPerson(db: Db, facilityId: number, employeeId: number) {
  const row = db.select({ id: employees.id, name: employees.name, leftOn: employees.leftOn, pinHash: employees.pinHash }).from(employees)
    .where(and(eq(employees.id, employeeId), eq(employees.facilityId, facilityId))).get()
  if (!row) throw new ServiceError(404, 'employee_not_found')
  return row
}

type Loaded = { checklist: ChecklistRow; typeName: string | null; folder: EmployeeDocumentFolder }
const checklistsOf = (db: Db, employeeIds: number[]): Loaded[] => employeeIds.length === 0
  ? []
  : db.select({ checklist: onboardingChecklists, typeName: requiredDocumentTypes.name, typeFolder: requiredDocumentTypes.folder }).from(onboardingChecklists)
    .leftJoin(requiredDocumentTypes, eq(requiredDocumentTypes.id, onboardingChecklists.requiredTypeId))
    .where(inArray(onboardingChecklists.employeeId, employeeIds)).orderBy(asc(onboardingChecklists.id)).all()
    .map(row => ({ checklist: row.checklist, typeName: row.typeName, folder: row.typeFolder ?? row.checklist.folder }))

/**
 * Nachweise → Pflichtdokumente of a person: the checklists in folders the actor may use (newest first) with every step,
 * who signed when and the history, and the active Vorlagen to start one from. `noAccess`: the person has neither an
 * account they can use nor a PIN, so they cannot sign.
 */
export function employeeOnboarding(db: Db, actor: Actor, facilityId: number, employeeId: number, today: IsoDate): EmployeeOnboardingDto {
  const person = loadPerson(db, facilityId, employeeId)
  const all = checklistsOf(db, [employeeId])
  const shown = all.filter(row => mayUse(actor, row.folder)).reverse()
  const ids = shown.map(row => row.checklist.id)
  const steps = stepsOf(db, ids)
  const signs = signaturesOf(db, ids)
  const names = namesOf(db, steps)
  const locked = lockedSteps(steps, signs)
  const colleagues = colleaguesOf(db, facilityId, employeeId, today)
  const available = new Map(colleagues.map(row => [row.id, row]))
  const contract = can(actor.permissions, 'employees.contractView')
  const history = ids.length === 0 ? [] : db.select().from(onboardingLog).where(inArray(onboardingLog.checklistId, ids)).orderBy(asc(onboardingLog.id)).all()
  const checklists = shown.map(({ checklist, typeName }): OnboardingChecklistDto => {
    const own = steps.filter(step => step.checklistId === checklist.id)
    const lines = history.filter(line => line.checklistId === checklist.id)
    return {
      id: checklist.id, name: checklist.name, status: checklist.status, startedAt: checklist.startedAt, startedBy: checklist.startedByName,
      finishedAt: checklist.finishedAt, stopReason: checklist.stopReason, typeName, documentId: checklist.documentId,
      progress: onboardingProgress(own.map(step => stepState(step, signs.get(step.id)))),
      head: onboardingHead(db, checklist, contract, today), intro: checklist.intro, remarks: checklist.remarks,
      steps: own.map(step => stepDto(step, signs.get(step.id), names, available, locked)),
      history: lines.map(line => ({ id: line.id, at: line.at, action: line.action, by: line.actorName, step: line.stepText, detail: line.detail })),
      deletable: checklist.status !== 'done' && !own.some(step => signs.has(step.id)) && !lines.some(line => line.action === 'signatureRemoved'),
    }
  })
  const running = all.some(row => row.checklist.status === 'running')
  return {
    checklists, colleagues,
    templates: running || !working(person.leftOn, today)
      ? []
      : listOnboardingTemplates(db, actor, facilityId).filter(template => template.active)
        .map(template => ({ id: template.id, name: template.name, steps: template.steps.length })),
    noAccess: person.pinHash === null && !withAccount(db).has(employeeId),
  }
}

/** Of these finished checklists the ones whose history names no filed PDF since they were completed (last). */
function neverFiled(db: Db, ids: number[]): Set<number> {
  const open = new Set<number>()
  if (ids.length === 0) return open
  const lines = db.select({ checklistId: onboardingLog.checklistId, action: onboardingLog.action }).from(onboardingLog)
    .where(and(inArray(onboardingLog.checklistId, ids), inArray(onboardingLog.action, ['completed', 'pdfFiled']))).orderBy(asc(onboardingLog.id)).all()
  for (const line of lines) {
    if (line.action === 'completed') open.add(line.checklistId)
    else open.delete(line.checklistId)
  }
  return open
}

/** The line in the history that the PDF was filed; `by`: whoever pressed „PDF erstellen“ (null: by itself). */
export function logOnboardingPdf(tx: Db, checklistId: number, by: number | null, now: Date): void {
  log(tx, checklistId, now, 'pdfFiled', by === null ? '' : accountName(tx, by))
}

/**
 * Mitarbeitende → Unterschriften: the running checklists of the facility's people in folders the actor may use, by name,
 * and the finished ones whose PDF was never filed (`pdfMissing`: it failed, or the server stopped before it was made). One
 * filed and deleted later is not listed: that was somebody's decision.
 */
export function runningOnboardings(db: Db, actor: Actor, facilityId: number, today: IsoDate): OnboardingOverviewDto[] {
  const staff = db.select({ id: employees.id, name: employees.name, leftOn: employees.leftOn, pinHash: employees.pinHash }).from(employees)
    .where(eq(employees.facilityId, facilityId)).all()
  const accounts = withAccount(db)
  const noAccess = new Set(staff.filter(person => person.pinHash === null && !accounts.has(person.id)).map(person => person.id))
  const nameOf = new Map(staff.filter(person => working(person.leftOn, today)).map(person => [person.id, person.name]))
  const all = checklistsOf(db, [...nameOf.keys()])
  const unfiled = neverFiled(db, all.filter(row => row.checklist.status === 'done' && row.checklist.documentId === null).map(row => row.checklist.id))
  const rows = all.filter(row => mayUse(actor, row.folder)
    && (row.checklist.status === 'running' || unfiled.has(row.checklist.id)))
  const ids = rows.map(row => row.checklist.id)
  const steps = stepsOf(db, ids)
  const signs = signaturesOf(db, ids)
  const locked = lockedSteps(steps, signs)
  return rows.map(({ checklist }) => {
    const own = steps.filter(step => step.checklistId === checklist.id)
    const states = own.map(step => ({ step, ...stepState(step, signs.get(step.id)) })).filter(state => !state.skipped && !locked.has(state.step.id))
    const waiting = new Map<number, number>()
    for (const { step, explainerSigned } of states) {
      const id = step.explainerEmployeeId
      if (id !== null && !explainerSigned && nameOf.has(id)) waiting.set(id, (waiting.get(id) ?? 0) + 1)
    }
    return {
      checklistId: checklist.id, employeeId: checklist.employeeId, employeeName: nameOf.get(checklist.employeeId)!, name: checklist.name,
      startedAt: checklist.startedAt, progress: onboardingProgress(own.map(step => stepState(step, signs.get(step.id)))),
      openForPerson: states.filter(({ step, newSigned, explainerSigned }) => !newSigned
        || (!explainerSigned && (step.explainerEmployeeId === null || !nameOf.has(step.explainerEmployeeId)))).length,
      waitingFor: [...waiting].map(([id, count]) => ({ name: nameOf.get(id)!, count, noAccess: noAccess.has(id) })).sort((a, b) => a.name.localeCompare(b.name, 'de')),
      noAccess: noAccess.has(checklist.employeeId), pdfMissing: checklist.status === 'done',
    }
  }).sort((a, b) => a.employeeName.localeCompare(b.employeeName, 'de'))
}

// ---- the office -----------------------------------------------------------------

export interface OnboardingStart {
  templateId: number
  /** „Ansprechperson / Pat*in“: a colleague of the facility. */
  mentorId?: number | null
  /** „Geplantes Abschlussgespräch“. */
  closingTalkOn?: IsoDate | null
}

/** The Ansprechperson as entered: a colleague who works in the facility (400 onboarding_explainer_invalid). */
function checkedMentor(db: Db, facilityId: number, employeeId: number, mentorId: number | null, today: IsoDate): number | null {
  if (mentorId !== null && !colleaguesOf(db, facilityId, employeeId, today).some(person => person.id === mentorId)) throw new ServiceError(400, 'onboarding_explainer_invalid')
  return mentorId
}

/**
 * Starts a checklist from an active Vorlage (404, 403 for a folder the actor may not use, 409 onboarding_template_inactive):
 * a copy of its name, texts and steps. One running per person (409 onboarding_running), not for somebody who left (400
 * onboarding_person_left). Returns its id.
 */
export function startOnboarding(db: Db, actor: Actor, facilityId: number, employeeId: number, start: OnboardingStart, now: Date = new Date()): number {
  const { templateId } = start
  const person = loadPerson(db, facilityId, employeeId)
  if (!working(person.leftOn, todayIso(now))) throw new ServiceError(400, 'onboarding_person_left')
  const { template, typeFolder } = loadOnboardingTemplate(db, actor, facilityId, templateId)
  if (!template.active) throw new ServiceError(409, 'onboarding_template_inactive')
  return db.transaction((tx) => {
    const running = tx.select({ id: onboardingChecklists.id }).from(onboardingChecklists)
      .where(and(eq(onboardingChecklists.employeeId, employeeId), eq(onboardingChecklists.status, 'running'))).get()
    if (running) throw new ServiceError(409, 'onboarding_running')
    const by = accountName(tx, actor.id)
    const { id } = tx.insert(onboardingChecklists).values({
      employeeId, templateId, requiredTypeId: template.requiredTypeId, ...(typeFolder === null ? {} : { folder: typeFolder }), name: template.name,
      intro: template.intro, mentorEmployeeId: checkedMentor(tx, facilityId, employeeId, start.mentorId ?? null, todayIso(now)), closingTalkOn: start.closingTalkOn ?? null,
      startedAt: now.toISOString(), startedBy: actor.id, startedByName: by,
    }).returning({ id: onboardingChecklists.id }).get()
    tx.insert(onboardingSteps).values(template.steps.map((step, sortOrder) => ({ checklistId: id, sortOrder, ...step }))).run()
    if (template.confirmation !== '') {
      tx.insert(onboardingSteps).values({ checklistId: id, sortOrder: template.steps.length, kind: 'confirmation', text: template.confirmation }).run()
    }
    log(tx, id, now, 'started', by)
    return id
  })
}

/** A checklist of the person (404 onboarding_not_found) in a folder the actor may use (403). */
export function loadOnboarding(db: Db, actor: Actor, facilityId: number, employeeId: number, checklistId: number): ChecklistRow {
  loadPerson(db, facilityId, employeeId)
  const row = checklistsOf(db, [employeeId]).find(entry => entry.checklist.id === checklistId)
  if (!row) throw new ServiceError(404, 'onboarding_not_found')
  if (!mayUse(actor, row.folder)) throw new ServiceError(403, 'forbidden')
  return row.checklist
}

/** The same, still running (409 onboarding_closed: a finished or stopped one is not changed). */
function loadRunning(db: Db, actor: Actor, facilityId: number, employeeId: number, checklistId: number): ChecklistRow {
  const checklist = loadOnboarding(db, actor, facilityId, employeeId, checklistId)
  if (checklist.status !== 'running') throw new ServiceError(409, 'onboarding_closed')
  return checklist
}

/**
 * Before a signature or an „entfällt“ is taken back: a finished checklist runs again, its filed PDF is deleted (the actor
 * needs the folder it lies in, 403). Not for somebody who left (409 onboarding_reopen_left: nobody could finish it again)
 * and not beside another running one (409 onboarding_reopen_running). `seen`: the status on the actor's screen – whoever saw
 * it running was not told what this does (409 onboarding_finished_meanwhile).
 */
function reopenIfDone(tx: Db, actor: Actor, checklist: ChecklistRow, seen: OnboardingStatus, now: Date): { reopened: boolean; pdfDeleted: boolean } {
  if (checklist.status === 'running') return { reopened: false, pdfDeleted: false }
  if (checklist.status !== 'done') throw new ServiceError(409, 'onboarding_closed')
  if (seen !== 'done') throw new ServiceError(409, 'onboarding_finished_meanwhile')
  const person = tx.select({ leftOn: employees.leftOn }).from(employees).where(eq(employees.id, checklist.employeeId)).get()!
  if (!working(person.leftOn, todayIso(now))) throw new ServiceError(409, 'onboarding_reopen_left')
  const other = tx.select({ id: onboardingChecklists.id }).from(onboardingChecklists)
    .where(and(eq(onboardingChecklists.employeeId, checklist.employeeId), eq(onboardingChecklists.status, 'running'), ne(onboardingChecklists.id, checklist.id))).get()
  if (other) throw new ServiceError(409, 'onboarding_reopen_running')
  if (checklist.documentId !== null) {
    const document = tx.select({ folder: employeeDocuments.folder }).from(employeeDocuments).where(eq(employeeDocuments.id, checklist.documentId)).get()
    if (document && !mayUse(actor, document.folder)) throw new ServiceError(403, 'forbidden')
    tx.delete(employeeDocuments).where(eq(employeeDocuments.id, checklist.documentId)).run()
  }
  tx.update(onboardingChecklists).set({ status: 'running', finishedAt: null, documentId: null }).where(eq(onboardingChecklists.id, checklist.id)).run()
  log(tx, checklist.id, now, 'reopened', accountName(tx, actor.id))
  return { reopened: true, pdfDeleted: checklist.documentId !== null }
}

function loadStep(db: Db, checklistId: number, stepId: number): StepRow {
  const step = db.select().from(onboardingSteps).where(and(eq(onboardingSteps.id, stepId), eq(onboardingSteps.checklistId, checklistId))).get()
  if (!step) throw new ServiceError(404, 'onboarding_step_not_found')
  return step
}

function checkedReason(value: string): string {
  const reason = value.replace(/\s+/g, ' ').trim()
  if (reason === '' || reason.length > ONBOARDING_LIMITS.reason) throw new ServiceError(400, 'onboarding_reason_required')
  return reason
}

const germanDay = (date: IsoDate) => `${date.slice(8)}.${date.slice(5, 7)}.${date.slice(0, 4)}`

/**
 * The head and the Anmerkungen of a running checklist; what is left out stays. An Ansprechperson who has left meanwhile
 * may stay, a new one must work in the facility. Not once somebody signed the „Bestätigung“ (409 onboarding_confirmed).
 */
export function updateOnboarding(
  db: Db, actor: Actor, facilityId: number, employeeId: number, checklistId: number,
  input: { mentorId?: number | null; closingTalkOn?: IsoDate | null; remarks?: string }, now: Date = new Date(),
): void {
  db.transaction((tx) => {
    const before = loadRunning(tx, actor, facilityId, employeeId, checklistId)
    const mentorEmployeeId = input.mentorId === undefined || input.mentorId === before.mentorEmployeeId
      ? before.mentorEmployeeId
      : checkedMentor(tx, facilityId, employeeId, input.mentorId, todayIso(now))
    const closingTalkOn = input.closingTalkOn === undefined ? before.closingTalkOn : input.closingTalkOn
    const remarks = input.remarks === undefined ? before.remarks : checkedOnboardingText(input.remarks, 'remarks')
    if (mentorEmployeeId === before.mentorEmployeeId && closingTalkOn === before.closingTalkOn && remarks === before.remarks) return
    assertNotConfirmed(tx, checklistId)
    tx.update(onboardingChecklists).set({ mentorEmployeeId, closingTalkOn, remarks }).where(eq(onboardingChecklists.id, checklistId)).run()
    const by = accountName(tx, actor.id)
    if (mentorEmployeeId !== before.mentorEmployeeId || closingTalkOn !== before.closingTalkOn) {
      const name = mentorEmployeeId === null ? undefined : tx.select({ name: employees.name }).from(employees).where(eq(employees.id, mentorEmployeeId)).get()?.name
      log(tx, checklistId, now, 'headChanged', by, '', [`Pat*in: ${name ?? '–'}`, `Abschlussgespräch: ${closingTalkOn === null ? '–' : germanDay(closingTalkOn)}`].join(', '))
    }
    if (remarks !== before.remarks) log(tx, checklistId, now, 'remarksChanged', by)
  })
}

const signsOfStep = (db: Db, stepId: number) =>
  db.select({ id: onboardingSignatures.id, role: onboardingSignatures.role, name: onboardingSignatures.name }).from(onboardingSignatures)
    .where(eq(onboardingSignatures.stepId, stepId)).all()

/** Whoever signs the „Bestätigung“ confirms the steps above it: with a signature there, none of them is opened again (409 onboarding_confirmed). */
function assertNotConfirmed(tx: Db, checklistId: number): void {
  const confirmation = stepsOf(tx, [checklistId]).find(step => step.kind === 'confirmation')
  if (confirmation && signsOfStep(tx, confirmation.id).length > 0) throw new ServiceError(409, 'onboarding_confirmed')
}

/** Closes the checklist once every step is done; true when it is done now. */
function completeIfDone(tx: Db, checklistId: number, now: Date): boolean {
  const signs = signaturesOf(tx, [checklistId])
  if (!stepsOf(tx, [checklistId]).every(step => onboardingStepDone(stepState(step, signs.get(step.id))))) return false
  tx.update(onboardingChecklists).set({ status: 'done', finishedAt: now.toISOString() }).where(eq(onboardingChecklists.id, checklistId)).run()
  log(tx, checklistId, now, 'completed', '')
  return true
}

/** What a change did: the checklist, and whether it is complete now (its PDF is due then). */
export interface OnboardingChange { checklistId: number; completed: boolean }
/** `reopened`: the checklist was finished and runs again; `pdfDeleted`: its filed PDF was deleted (the route runs the WAL checkpoint). */
export interface OnboardingTakenBack extends OnboardingChange { reopened: boolean; pdfDeleted: boolean }

/** „Entfällt“ with a reason: the step needs no (further) signature. Not for a step both have signed (409). */
export function skipOnboardingStep(
  db: Db, actor: Actor, facilityId: number, employeeId: number, checklistId: number, stepId: number, reasonInput: string, now: Date = new Date(),
): OnboardingChange {
  const reason = checkedReason(reasonInput)
  return db.transaction((tx) => {
    loadRunning(tx, actor, facilityId, employeeId, checklistId)
    const step = loadStep(tx, checklistId, stepId)
    if (step.skippedAt !== null || signsOfStep(tx, stepId).length === 2) throw new ServiceError(409, 'onboarding_step_done')
    const by = accountName(tx, actor.id)
    tx.update(onboardingSteps).set({ skippedAt: now.toISOString(), skipReason: reason, skippedByName: by }).where(eq(onboardingSteps.id, stepId)).run()
    log(tx, checklistId, now, 'skipped', by, step.text, reason)
    return { checklistId, completed: completeIfDone(tx, checklistId, now) }
  })
}

/** Takes „entfällt“ back: the step is open again, with the signatures it had; a finished checklist too (reopenIfDone). */
export function unskipOnboardingStep(
  db: Db, actor: Actor, facilityId: number, employeeId: number, checklistId: number, stepId: number, seen: OnboardingStatus, now: Date = new Date(),
): OnboardingTakenBack {
  return db.transaction((tx) => {
    const checklist = loadOnboarding(tx, actor, facilityId, employeeId, checklistId)
    const step = loadStep(tx, checklistId, stepId)
    if (checklist.status === 'stopped') throw new ServiceError(409, 'onboarding_closed')
    if (step.skippedAt === null) return { checklistId, completed: false, reopened: false, pdfDeleted: false }
    if (step.kind === 'step') assertNotConfirmed(tx, checklistId)
    const change = reopenIfDone(tx, actor, checklist, seen, now)
    tx.update(onboardingSteps).set({ skippedAt: null, skipReason: null, skippedByName: null }).where(eq(onboardingSteps.id, stepId)).run()
    log(tx, checklistId, now, 'unskipped', accountName(tx, actor.id), step.text)
    return { checklistId, completed: false, ...change }
  })
}

/** Changes the text and the hint of a step nobody has signed and that is not „entfällt“ (409 onboarding_step_signed); the old text stays in the history. */
export function changeOnboardingStep(
  db: Db, actor: Actor, facilityId: number, employeeId: number, checklistId: number, stepId: number, input: { text: string; hint: string }, now: Date = new Date(),
): void {
  db.transaction((tx) => {
    loadRunning(tx, actor, facilityId, employeeId, checklistId)
    const step = loadStep(tx, checklistId, stepId)
    if (step.skippedAt !== null || signsOfStep(tx, stepId).length > 0) throw new ServiceError(409, 'onboarding_step_signed')
    let changed: { text: string; hint: string }
    if (step.kind === 'confirmation') {
      changed = { text: checkedOnboardingText(input.text, 'confirmation'), hint: '' }
      if (changed.text === '') throw new ServiceError(400, 'onboarding_steps_required')
    }
    else {
      const [checked] = checkedOnboardingSteps([{ section: step.section, text: input.text, hint: input.hint }])
      changed = { text: checked!.text, hint: checked!.hint }
    }
    if (changed.text === step.text && changed.hint === step.hint) return
    tx.update(onboardingSteps).set(changed).where(eq(onboardingSteps.id, stepId)).run()
    log(tx, checklistId, now, 'stepChanged', accountName(tx, actor.id), changed.text, `vorher: ${step.text}${step.hint === '' ? '' : ` – ${step.hint}`}`)
  })
}

/** A step for this person only, at the end of its Abschnitt (a new or no Abschnitt: at the end of the list, before the „Bestätigung“). Returns its id. */
export function addOnboardingStep(
  db: Db, actor: Actor, facilityId: number, employeeId: number, checklistId: number, input: { section: string; text: string; hint: string }, now: Date = new Date(),
): number {
  const [step] = checkedOnboardingSteps([input])
  return db.transaction((tx) => {
    loadRunning(tx, actor, facilityId, employeeId, checklistId)
    assertNotConfirmed(tx, checklistId)
    const steps = stepsOf(tx, [checklistId])
    const own = steps.filter(row => row.kind === 'step')
    if (own.length >= ONBOARDING_LIMITS.steps) throw new ServiceError(400, 'onboarding_too_many_steps')
    const last = own.findLastIndex(row => row.section === step!.section)
    const position = last < 0 ? own.length : last + 1
    steps.forEach((row, index) => {
      const sortOrder = index < position ? index : index + 1
      if (row.sortOrder !== sortOrder) tx.update(onboardingSteps).set({ sortOrder }).where(eq(onboardingSteps.id, row.id)).run()
    })
    const { id } = tx.insert(onboardingSteps).values({ checklistId, sortOrder: position, ...step!, added: true }).returning({ id: onboardingSteps.id }).get()
    log(tx, checklistId, now, 'stepAdded', accountName(tx, actor.id), step!.text)
    return id
  })
}

/**
 * Takes a signature made by mistake back; who had signed and the reason stay in the history. A finished checklist runs
 * again (reopenIfDone) – and is done at once again when the step is „entfällt“ anyway (`completed`: a new PDF is due).
 */
export function removeOnboardingSignature(
  db: Db, actor: Actor, facilityId: number, employeeId: number, checklistId: number, stepId: number, role: OnboardingRole, reasonInput: string,
  seen: OnboardingStatus, now: Date = new Date(),
): OnboardingTakenBack {
  const reason = checkedReason(reasonInput)
  return db.transaction((tx) => {
    const checklist = loadOnboarding(tx, actor, facilityId, employeeId, checklistId)
    if (checklist.status === 'stopped') throw new ServiceError(409, 'onboarding_closed')
    const step = loadStep(tx, checklistId, stepId)
    const signature = signsOfStep(tx, stepId).find(row => row.role === role)
    if (!signature) throw new ServiceError(404, 'onboarding_signature_not_found')
    if (step.kind === 'step') assertNotConfirmed(tx, checklistId)
    const change = reopenIfDone(tx, actor, checklist, seen, now)
    tx.delete(onboardingSignatures).where(eq(onboardingSignatures.id, signature.id)).run()
    log(tx, checklistId, now, 'signatureRemoved', accountName(tx, actor.id), step.text, `${signature.name}: ${reason}`)
    return { checklistId, completed: change.reopened && completeIfDone(tx, checklistId, now), ...change }
  })
}

/** „Abbrechen“ with a reason: nobody has to sign any more; what was signed stays visible. */
export function stopOnboarding(
  db: Db, actor: Actor, facilityId: number, employeeId: number, checklistId: number, reasonInput: string, now: Date = new Date(),
): void {
  const reason = checkedReason(reasonInput)
  db.transaction((tx) => {
    loadRunning(tx, actor, facilityId, employeeId, checklistId)
    tx.update(onboardingChecklists).set({ status: 'stopped', finishedAt: now.toISOString(), stopReason: reason }).where(eq(onboardingChecklists.id, checklistId)).run()
    log(tx, checklistId, now, 'stopped', accountName(tx, actor.id), '', reason)
  })
}

/** Deletes a checklist started by mistake: only while nobody has signed, also not a signature taken back (409 onboarding_has_signatures), and not a finished one (409 onboarding_done_kept). */
export function deleteOnboarding(db: Db, actor: Actor, facilityId: number, employeeId: number, checklistId: number): void {
  db.transaction((tx) => {
    if (loadOnboarding(tx, actor, facilityId, employeeId, checklistId).status === 'done') throw new ServiceError(409, 'onboarding_done_kept')
    const removed = tx.select({ id: onboardingLog.id }).from(onboardingLog)
      .where(and(eq(onboardingLog.checklistId, checklistId), eq(onboardingLog.action, 'signatureRemoved'))).get()
    if (signaturesOf(tx, [checklistId]).size > 0 || removed) throw new ServiceError(409, 'onboarding_has_signatures')
    tx.delete(onboardingChecklists).where(eq(onboardingChecklists.id, checklistId)).run()
  })
}

/**
 * On a move to another facility (moveEmployeeToFacility, in its transaction) the checklists go with the person: a running
 * one goes on there – colleagues of the old facility who were named and have not signed count as gone, so somebody is
 * chosen anew. Its Pflichtdokument becomes the new facility's of the same name filed as a file (for a filed PDF only in
 * the same folder, and the PDF is linked to it), else none, and it keeps its folder.
 */
export function moveOnboarding(tx: Db, actor: Pick<Actor, 'id'>, employeeId: number, facilityId: number, now: Date): void {
  for (const { checklist, typeName, folder } of checklistsOf(tx, [employeeId])) {
    const match = typeName === null ? undefined : matchingOnboardingType(tx, facilityId, typeName)
    const type = checklist.documentId !== null && match?.folder !== folder ? undefined : match
    tx.update(onboardingChecklists).set({ templateId: null, requiredTypeId: type?.id ?? null, folder: type?.folder ?? folder }).where(eq(onboardingChecklists.id, checklist.id)).run()
    if (type && checklist.documentId !== null) {
      tx.update(employeeDocuments).set({ requiredTypeId: type.id }).where(and(eq(employeeDocuments.id, checklist.documentId), eq(employeeDocuments.folder, type.folder))).run()
    }
    if (checklist.status === 'running') log(tx, checklist.id, now, 'moved', accountName(tx, actor.id))
  }
}

// ---- signing --------------------------------------------------------------------

type SignerId = Pick<Signer, 'employeeId' | 'facilityId'>

/** The own running checklist; at the tablet only in the own facility, none for somebody who left. */
function ownRunning(db: Db, signer: SignerId, today: IsoDate) {
  const row = db.select({ checklist: onboardingChecklists, facilityId: employees.facilityId, leftOn: employees.leftOn, name: employees.name }).from(onboardingChecklists)
    .innerJoin(employees, eq(employees.id, onboardingChecklists.employeeId))
    .where(and(eq(onboardingChecklists.employeeId, signer.employeeId), eq(onboardingChecklists.status, 'running'))).get()
  if (!row || !working(row.leftOn, today) || (signer.facilityId !== undefined && signer.facilityId !== row.facilityId)) return null
  return row
}

/** The steps the signer is named at and has not signed yet: running checklists of people of their own facility who have not left. */
function stepsToConfirm(db: Db, signer: SignerId, today: IsoDate) {
  const me = db.select({ facilityId: employees.facilityId, leftOn: employees.leftOn }).from(employees).where(eq(employees.id, signer.employeeId)).get()
  if (!me || !working(me.leftOn, today) || (signer.facilityId !== undefined && signer.facilityId !== me.facilityId)) return []
  const rows = db.select({ step: onboardingSteps, checklistId: onboardingChecklists.id, remarks: onboardingChecklists.remarks, personName: employees.name, leftOn: employees.leftOn }).from(onboardingSteps)
    .innerJoin(onboardingChecklists, eq(onboardingChecklists.id, onboardingSteps.checklistId))
    .innerJoin(employees, eq(employees.id, onboardingChecklists.employeeId))
    .where(and(
      eq(onboardingSteps.explainerEmployeeId, signer.employeeId), isNull(onboardingSteps.skippedAt),
      eq(onboardingChecklists.status, 'running'), eq(employees.facilityId, me.facilityId),
    )).orderBy(asc(onboardingSteps.sortOrder), asc(onboardingSteps.id)).all()
    .filter(row => working(row.leftOn, today))
  const ids = [...new Set(rows.map(row => row.checklistId))]
  const signs = signaturesOf(db, ids)
  const locked = rows.some(row => row.step.kind === 'confirmation') ? lockedSteps(stepsOf(db, ids), signs) : new Set<number>()
  return rows.filter(row => signs.get(row.step.id)?.explainer === undefined && !locked.has(row.step.id))
}

/**
 * Meins → Zu unterschreiben (and the tablet after the PIN): the own running checklist with all its steps, whom one can
 * name and whom one named last; and per new person the steps somebody else named the signer at – of those only the text,
 * its hint and the Abschnitt, and at the „Bestätigung“ whether there are Anmerkungen.
 */
export function myOnboarding(db: Db, signer: SignerId, today: IsoDate = todayIso()): MyOnboardingDto {
  const running = ownRunning(db, signer, today)
  const groups = new Map<number, MyOnboardingDto['explained'][number]>()
  for (const { step, checklistId, personName, remarks } of stepsToConfirm(db, signer, today)) {
    const group = groups.get(checklistId) ?? { checklistId, employeeName: personName, remarks: false, steps: [] }
    if (step.kind === 'confirmation' && remarks !== '') group.remarks = true
    group.steps.push({ id: step.id, kind: step.kind, section: step.section, text: step.text, hint: step.hint, fingerprint: fingerprintOf(step) })
    groups.set(checklistId, group)
  }
  return {
    own: running ? ownChecklist(db, running, today) : null,
    explained: [...groups.values()].sort((a, b) => a.employeeName.localeCompare(b.employeeName, 'de')),
  }
}

function ownChecklist(db: Db, { checklist, facilityId, name }: NonNullable<ReturnType<typeof ownRunning>>, today: IsoDate): NonNullable<MyOnboardingDto['own']> {
  const steps = stepsOf(db, [checklist.id])
  const signs = signaturesOf(db, [checklist.id])
  const colleagues = colleaguesOf(db, facilityId, checklist.employeeId, today)
  const available = new Map(colleagues.map(person => [person.id, person]))
  const canSign = (id: number) => available.get(id)?.noAccess === false
  const names = namesOf(db, steps)
  const locked = lockedSteps(steps, signs)
  const mentorId = checklist.mentorEmployeeId
  // Last named: the one at the step signed last – at first the Ansprechperson.
  const last = steps.filter(step => step.kind === 'step' && step.explainerEmployeeId !== null && canSign(step.explainerEmployeeId) && signs.get(step.id)?.new !== undefined)
    .sort((a, b) => signs.get(b.id)!.new!.signedAt.localeCompare(signs.get(a.id)!.new!.signedAt))[0]
  return {
    checklistId: checklist.id, name: checklist.name, employeeName: name, startedAt: checklist.startedAt,
    progress: onboardingProgress(steps.map(step => stepState(step, signs.get(step.id)))),
    head: onboardingHead(db, checklist, true, today), intro: checklist.intro, remarks: checklist.remarks,
    steps: steps.map(step => stepDto(step, signs.get(step.id), names, available, locked, checklist.remarks)),
    colleagues: mentorFirst(colleagues, mentorId), confirmers: mentorFirst(confirmersOf(db, colleagues, mentorId), mentorId),
    lastExplainerId: last?.explainerEmployeeId ?? (mentorId !== null && canSign(mentorId) ? mentorId : null),
  }
}

/** For the counts of „Zu unterschreiben“: 1 for the own checklist while a step waits for the person, 1 per new person with steps to confirm. */
export function myOnboardingCount(db: Db, employeeId: number, today: IsoDate = todayIso()): number {
  const { own, explained } = myOnboarding(db, { employeeId }, today)
  const waits = own?.steps.some(step => step.skipped === null && !step.locked && (step.newSignature === null
    || (step.explainerSignature === null && (step.explainer === null || step.explainer.gone))))
  return (waits ? 1 : 0) + explained.length
}

/** A drawn signature to store: a PNG within the limits, without metadata (400 onboarding_signature_invalid, 413 onboarding_signature_too_large). */
export function checkedSignatureImage(image: Buffer): Buffer {
  if (image.length > ONBOARDING_LIMITS.signatureBytes) throw new ServiceError(413, 'onboarding_signature_too_large')
  const { data } = storedDocumentFile(image, ['image/png'], 'onboarding_signature_invalid')
  // The first chunk of every PNG is IHDR with the size in pixels.
  if (image.length < 33 || image.toString('latin1', 12, 16) !== 'IHDR') throw new ServiceError(400, 'onboarding_signature_invalid')
  const width = image.readUInt32BE(16)
  const height = image.readUInt32BE(20)
  if (width === 0 || height === 0 || width > ONBOARDING_LIMITS.signatureWidth || height > ONBOARDING_LIMITS.signatureHeight) {
    throw new ServiceError(400, 'onboarding_signature_invalid')
  }
  return data
}

/**
 * A step of the own running checklist, not „entfällt“ (404 also for anybody else's; 409 onboarding_step_done); the
 * „Bestätigung“ only once everything else is done (409 onboarding_confirmation_locked).
 */
function loadOwnStep(db: Db, signer: SignerId, stepId: number, today: IsoDate) {
  const running = ownRunning(db, signer, today)
  const step = running && db.select().from(onboardingSteps).where(and(eq(onboardingSteps.id, stepId), eq(onboardingSteps.checklistId, running.checklist.id))).get()
  if (!running || !step) return null
  if (step.skippedAt !== null) throw new ServiceError(409, 'onboarding_step_done')
  const id = running.checklist.id
  if (step.kind === 'confirmation' && lockedSteps(stepsOf(db, [id]), signaturesOf(db, [id])).size > 0) throw new ServiceError(409, 'onboarding_confirmation_locked')
  return { ...running, step }
}

/** Names who explained the step (400 onboarding_explainer_invalid); not once that person has signed (409). */
function setExplainer(tx: Db, own: NonNullable<ReturnType<typeof loadOwnStep>>, explainerId: number, today: IsoDate): void {
  if (own.step.explainerEmployeeId === explainerId) {
    // Unchanged – also one who has signed and left since.
    if (signsOfStep(tx, own.step.id).some(row => row.role === 'explainer')) return
  }
  else if (signsOfStep(tx, own.step.id).some(row => row.role === 'explainer')) throw new ServiceError(409, 'onboarding_explainer_signed')
  const colleagues = colleaguesOf(tx, own.facilityId, own.checklist.employeeId, today)
  const allowed = own.step.kind === 'confirmation' ? confirmersOf(tx, colleagues, own.checklist.mentorEmployeeId) : colleagues
  if (!allowed.some(person => person.id === explainerId)) {
    throw new ServiceError(400, 'onboarding_explainer_invalid')
  }
  tx.update(onboardingSteps).set({ explainerEmployeeId: explainerId, declinedByName: null }).where(eq(onboardingSteps.id, own.step.id)).run()
}

/** The new person names (or changes) who explained a step, without signing it. */
export function chooseOnboardingExplainer(db: Db, signer: SignerId, stepId: number, explainerId: number, now: Date = new Date()): void {
  const today = todayIso(now)
  db.transaction((tx) => {
    const own = loadOwnStep(tx, signer, stepId, today)
    if (!own) throw new ServiceError(404, 'onboarding_step_not_found')
    setExplainer(tx, own, explainerId, today)
  })
}

/**
 * Signs a step with the drawn picture. At a step of the own checklist as the new person, naming who explained it
 * (`explainerId`, needed until somebody is named: 400 onboarding_explainer_required); at a step the signer is named at as
 * the one who explained it. Anybody else's step is 404; each side signs once (409 onboarding_already_signed).
 * `fingerprint`: of the text that was shown (for the new person at the „Bestätigung“ with the Anmerkungen); another one means it was changed since (409 onboarding_text_changed).
 */
export function signOnboardingStep(
  db: Db, signer: Signer, stepId: number, image: Buffer, explainerId: number | null, fingerprint: string, now: Date = new Date(),
): OnboardingChange {
  const picture = checkedSignatureImage(image)
  const today = todayIso(now)
  const assertShown = (step: StepRow, remarks = '') => { if (fingerprintOf(step, remarks) !== fingerprint) throw new ServiceError(409, 'onboarding_text_changed') }
  return db.transaction((tx) => {
    const own = loadOwnStep(tx, signer, stepId, today)
    let role: OnboardingRole
    let checklistId: number
    if (own) {
      role = 'new'
      checklistId = own.checklist.id
      const signs = signsOfStep(tx, stepId)
      if (signs.some(row => row.role === 'new')) throw new ServiceError(409, 'onboarding_already_signed')
      assertShown(own.step, own.checklist.remarks)
      if (explainerId !== null) setExplainer(tx, own, explainerId, today)
      else if (!signs.some(row => row.role === 'explainer')) {
        if (own.step.explainerEmployeeId === null) throw new ServiceError(400, 'onboarding_explainer_required')
        setExplainer(tx, own, own.step.explainerEmployeeId, today)
      }
    }
    else {
      const row = stepsToConfirm(tx, signer, today).find(entry => entry.step.id === stepId)
      if (!row) throw new ServiceError(404, 'onboarding_step_not_found')
      assertShown(row.step)
      role = 'explainer'
      checklistId = row.checklistId
    }
    const { name } = tx.select({ name: employees.name }).from(employees).where(eq(employees.id, signer.employeeId)).get()!
    tx.insert(onboardingSignatures).values({
      stepId, role, employeeId: signer.employeeId, name, signedAt: now.toISOString(), signedVia: signer.userId === null ? 'tablet' : 'account', image: picture,
    }).run()
    return { checklistId, completed: completeIfDone(tx, checklistId, now) }
  })
}

/** „Habe ich nicht erklärt“: the choice is cleared, the new person sees who declined and names somebody else. */
export function declineOnboardingStep(db: Db, signer: SignerId, stepId: number, now: Date = new Date()): void {
  db.transaction((tx) => {
    const row = stepsToConfirm(tx, signer, todayIso(now)).find(entry => entry.step.id === stepId)
    if (!row) throw new ServiceError(404, 'onboarding_step_not_found')
    const { name } = tx.select({ name: employees.name }).from(employees).where(eq(employees.id, signer.employeeId)).get()!
    tx.update(onboardingSteps).set({ explainerEmployeeId: null, declinedByName: name }).where(eq(onboardingSteps.id, stepId)).run()
    log(tx, row.checklistId, now, 'declined', name, row.step.text)
  })
}
