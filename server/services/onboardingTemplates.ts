import { and, asc, eq } from 'drizzle-orm'
import {
  ONBOARDING_LIMITS, onboardingRows, onboardingSteps, onboardingStepsProblem, onboardingTableRows, type OnboardingStep,
} from '../../shared/domain/onboarding'
import { can } from '../../shared/domain/permissions'
import { FOLDER_PERMISSION, type EmployeeDocumentFolder } from '../../shared/domain/personnel'
import { REQUIRED_DOCUMENT_FOLDER } from '../../shared/domain/requiredDocuments'
import type { OnboardingFileDto, OnboardingTemplateDto, OnboardingTemplateInput } from '../../shared/types/api'
import type { Db } from '../db/client'
import { onboardingTemplates, requiredDocumentTypes } from '../db/schema'
import { ServiceError } from '../lib/errors'
import { readListFile, sheetProblemText } from './childImport'
import type { RequiredDocsActor } from './requiredDocuments'

/**
 * Vorlagen of the „Einarbeitungs-Checklisten“ (docs/BETRIEB.md; shared/domain/onboarding.ts), beside the Pflichtdokumente
 * in the settings and with their rights: changing needs settings.facility, reading employees.view, and both the key of the
 * folder the finished checklist is filed in (the Pflichtdokument's, without one „Pflichtdokumente“) – a Vorlage of
 * another folder is left out. Another facility's Vorlage is 404. Changing or deleting one changes no started checklist
 * (server/services/onboarding.ts keeps a copy of the steps). An Excel/CSV file is only read into rows for the preview.
 */

type Actor = Pick<RequiredDocsActor, 'permissions'>
type Row = { template: typeof onboardingTemplates.$inferSelect; typeName: string | null; typeFolder: EmployeeDocumentFolder | null }

export const onboardingFolder = (typeFolder: EmployeeDocumentFolder | null | undefined): EmployeeDocumentFolder => typeFolder ?? REQUIRED_DOCUMENT_FOLDER
const mayUse = (actor: Actor, folder: EmployeeDocumentFolder) => can(actor.permissions, FOLDER_PERMISSION[folder])

/** The facility's Vorlagen in their order (ties by id). */
const rowsOf = (db: Db, facilityId: number): Row[] =>
  db.select({ template: onboardingTemplates, typeName: requiredDocumentTypes.name, typeFolder: requiredDocumentTypes.folder }).from(onboardingTemplates)
    .leftJoin(requiredDocumentTypes, eq(requiredDocumentTypes.id, onboardingTemplates.requiredTypeId))
    .where(eq(onboardingTemplates.facilityId, facilityId)).orderBy(asc(onboardingTemplates.sortOrder), asc(onboardingTemplates.id)).all()

const visibleRows = (db: Db, actor: Actor, facilityId: number) => rowsOf(db, facilityId).filter(row => mayUse(actor, onboardingFolder(row.typeFolder)))

/** The Vorlagen of the facility whose folder the actor may use, in their order. */
export function listOnboardingTemplates(db: Db, actor: Actor, facilityId: number): OnboardingTemplateDto[] {
  return visibleRows(db, actor, facilityId).map(({ template, typeName }) => ({
    id: template.id, name: template.name, steps: template.steps, requiredTypeId: template.requiredTypeId, requiredTypeName: typeName, active: template.active,
  }))
}

function assertEditor(actor: Actor): void {
  if (!can(actor.permissions, 'settings.facility')) throw new ServiceError(403, 'forbidden')
}

/** A Vorlage of the facility (404 onboarding_template_not_found) in a folder the actor may use (403). */
export function loadOnboardingTemplate(db: Db, actor: Actor, facilityId: number, id: number): Row {
  const row = rowsOf(db, facilityId).find(entry => entry.template.id === id)
  if (!row) throw new ServiceError(404, 'onboarding_template_not_found')
  if (!mayUse(actor, onboardingFolder(row.typeFolder))) throw new ServiceError(403, 'forbidden')
  return row
}

const folded = (value: string) => value.trim().toLocaleLowerCase('de')

/** Steps as they are stored: one line per text, without the empty ones (400 with the code of the first problem). */
export function checkedOnboardingSteps(steps: readonly OnboardingStep[]): OnboardingStep[] {
  const cleaned = onboardingSteps(onboardingRows(steps))
  const problem = onboardingStepsProblem(cleaned)
  if (problem) throw new ServiceError(400, problem.code, problem.step === undefined ? undefined : { step: problem.step })
  return cleaned
}

/**
 * The checked input: a name (1–100 characters, unique among the Vorlagen the actor sees), the steps, and a Pflichtdokument
 * of the facility filed as a file (400 onboarding_type_invalid) in a folder the actor may use (403), or none.
 */
function checkedInput(db: Db, actor: Actor, facilityId: number, input: OnboardingTemplateInput, exceptId: number | null) {
  const name = input.name.replace(/\s+/g, ' ').trim()
  if (name === '' || name.length > ONBOARDING_LIMITS.name) throw new ServiceError(400, 'onboarding_template_name_required')
  if (visibleRows(db, actor, facilityId).some(row => row.template.id !== exceptId && folded(row.template.name) === folded(name))) {
    throw new ServiceError(409, 'onboarding_template_name_taken')
  }
  const type = input.requiredTypeId === null
    ? null
    : db.select().from(requiredDocumentTypes)
      .where(and(eq(requiredDocumentTypes.id, input.requiredTypeId), eq(requiredDocumentTypes.facilityId, facilityId))).get()
  if (type === undefined || type?.mode === 'inspection') throw new ServiceError(400, 'onboarding_type_invalid')
  if (!mayUse(actor, onboardingFolder(type?.folder))) throw new ServiceError(403, 'forbidden')
  return { name, steps: checkedOnboardingSteps(input.steps), requiredTypeId: type?.id ?? null, active: input.active }
}

function insertTemplate(db: Db, facilityId: number, values: Omit<typeof onboardingTemplates.$inferInsert, 'facilityId' | 'sortOrder' | 'createdAt'>, now: Date) {
  const all = rowsOf(db, facilityId)
  if (all.length >= ONBOARDING_LIMITS.templates) throw new ServiceError(400, 'onboarding_too_many_templates')
  const last = all.at(-1)
  return db.insert(onboardingTemplates).values({
    ...values, facilityId, sortOrder: last ? last.template.sortOrder + 1 : 0, createdAt: now.toISOString(),
  }).returning({ id: onboardingTemplates.id }).get().id
}

/** A new Vorlage at the end of the list; returns its id. */
export function createOnboardingTemplate(db: Db, actor: Actor, facilityId: number, input: OnboardingTemplateInput, now: Date = new Date()): number {
  assertEditor(actor)
  return insertTemplate(db, facilityId, checkedInput(db, actor, facilityId, input, null), now)
}

/** Changes a Vorlage; checklists already started stay as they are. */
export function updateOnboardingTemplate(db: Db, actor: Actor, facilityId: number, id: number, input: OnboardingTemplateInput): void {
  assertEditor(actor)
  loadOnboardingTemplate(db, actor, facilityId, id)
  db.update(onboardingTemplates).set(checkedInput(db, actor, facilityId, input, id)).where(eq(onboardingTemplates.id, id)).run()
}

/** „Kopieren“: the same steps and Pflichtdokument as „Name (Kopie)“ (then „(Kopie 2)“ …) at the end of the list; returns its id. */
export function copyOnboardingTemplate(db: Db, actor: Actor, facilityId: number, id: number, now: Date = new Date()): number {
  assertEditor(actor)
  const { template } = loadOnboardingTemplate(db, actor, facilityId, id)
  const taken = new Set(rowsOf(db, facilityId).map(row => folded(row.template.name)))
  let name = ''
  for (let number = 1; name === '' || taken.has(folded(name)); number++) {
    const suffix = number === 1 ? ' (Kopie)' : ` (Kopie ${number})`
    name = template.name.slice(0, ONBOARDING_LIMITS.name - suffix.length).trimEnd() + suffix
  }
  return insertTemplate(db, facilityId, { name, steps: template.steps, requiredTypeId: template.requiredTypeId, active: template.active }, now)
}

/** Deletes a Vorlage; checklists started from it stay with their own copy of the steps. */
export function deleteOnboardingTemplate(db: Db, actor: Actor, facilityId: number, id: number): void {
  assertEditor(actor)
  loadOnboardingTemplate(db, actor, facilityId, id)
  db.delete(onboardingTemplates).where(eq(onboardingTemplates.id, id)).run()
}

/** ▲/▼: swaps the Vorlage with its neighbour among those the actor sees; at an end nothing changes. */
export function moveOnboardingTemplate(db: Db, actor: Actor, facilityId: number, id: number, direction: 'up' | 'down'): void {
  assertEditor(actor)
  loadOnboardingTemplate(db, actor, facilityId, id)
  const all = rowsOf(db, facilityId).map(row => row.template.id)
  const visible = visibleRows(db, actor, facilityId).map(row => row.template.id)
  const neighbour = visible[visible.indexOf(id) + (direction === 'up' ? -1 : 1)]
  if (neighbour === undefined) return
  const [at, other] = [all.indexOf(id), all.indexOf(neighbour)]
  ;[all[at], all[other]] = [neighbour, id]
  db.transaction((tx) => {
    all.forEach((templateId, sortOrder) => tx.update(onboardingTemplates).set({ sortOrder }).where(eq(onboardingTemplates.id, templateId)).run())
  })
}

/**
 * An Excel (.xlsx) or CSV file read into rows for the preview, one entry per sheet that holds anything – read like „Kinder
 * übernehmen“ (readListFile: the same limits and errors), nothing is stored. A sheet over a limit is listed with the
 * reason; 422 onboarding_file_no_steps when no sheet has a step.
 */
export async function readOnboardingFile(file: { data: Buffer; filename: string }): Promise<OnboardingFileDto> {
  const { raw, fileName } = await readListFile(file).catch((error: unknown) => {
    // The text of this limit speaks of the list of children.
    if (error instanceof ServiceError && error.code === 'child_import_too_big') throw new ServiceError(413, 'onboarding_file_too_big')
    throw error
  })
  const sheets = raw.map((sheet) => {
    if (sheet.problem) return { name: sheet.name, rows: [], unusable: sheetProblemText(sheet.problem.code, sheet.problem.details) }
    const rows = onboardingTableRows(sheet.rows.map(row => row.cells))
    const steps = rows.filter(row => row.kind === 'step').length
    if (steps > ONBOARDING_LIMITS.steps) return { name: sheet.name, rows: [], unusable: `Zu viele Schritte (höchstens ${ONBOARDING_LIMITS.steps})` }
    return { name: sheet.name, rows, unusable: null }
  }).filter(sheet => sheet.unusable !== null || sheet.rows.some(row => row.kind === 'step'))
  if (sheets.length === 0) throw new ServiceError(422, 'onboarding_file_no_steps')
  return { fileName, sheets }
}
