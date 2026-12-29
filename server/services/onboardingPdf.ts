import { createHash } from 'node:crypto'
import { and, asc, eq, isNull } from 'drizzle-orm'
import { todayIso } from '../../shared/domain/dates'
import { onboardingProgress, onboardingTitle } from '../../shared/domain/onboarding'
import type { Db } from '../db/client'
import {
  employeeDocuments, employees, facilities, onboardingChecklists, onboardingSignatures, onboardingSteps, requiredDocumentTypes, users,
} from '../db/schema'
import { ServiceError } from '../lib/errors'
import { escapeHtml } from '../lib/html'
import { loadOnboarding, type OnboardingActor, type OnboardingChange } from './onboarding'

/**
 * The PDF of an Einarbeitungs-Checkliste: built on the server as self-contained HTML (renderHtmlPdf: no scripts, no
 * requests), as whoever signs last – a colleague, somebody at the tablet – may not see the personnel file. A complete
 * checklist is filed once in the personnel file: in the folder of its Pflichtdokument and linked to it (a type without
 * files, „nur Einsicht vermerken“, gets no link), else in the folder it was started for. If that fails, the checklist
 * stays complete and „PDF erstellen“ does it again; also after the filed PDF was deleted. The office may also print a
 * checklist that is not complete (nothing is filed then).
 */

type HtmlPdfRenderer = (html: string) => Promise<Buffer>
type SignatureRow = typeof onboardingSignatures.$inferSelect

const berlinDate = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric' })
const berlinTime = new Intl.DateTimeFormat('de-DE', {
  timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
})
const day = (instant: string) => berlinDate.format(new Date(instant))
const time = (instant: string) => berlinTime.format(new Date(instant)).replace(',', '')

/** The checklist as a printable HTML document (A4), with the drawn signatures inside. */
export function onboardingHtml(db: Db, checklistId: number, now: Date = new Date()): string {
  const { checklist, personName, facilityName } = db.select({ checklist: onboardingChecklists, personName: employees.name, facilityName: facilities.name })
    .from(onboardingChecklists).innerJoin(employees, eq(employees.id, onboardingChecklists.employeeId))
    .innerJoin(facilities, eq(facilities.id, employees.facilityId)).where(eq(onboardingChecklists.id, checklistId)).get()!
  const steps = db.select().from(onboardingSteps).where(eq(onboardingSteps.checklistId, checklistId))
    .orderBy(asc(onboardingSteps.sortOrder), asc(onboardingSteps.id)).all()
  const signatures = db.select({ signature: onboardingSignatures }).from(onboardingSignatures)
    .innerJoin(onboardingSteps, eq(onboardingSteps.id, onboardingSignatures.stepId)).where(eq(onboardingSteps.checklistId, checklistId)).all()
    .map(row => row.signature)
  const of = (stepId: number, role: SignatureRow['role']) => signatures.find(row => row.stepId === stepId && row.role === role)

  // One drawing signs many steps: each picture stands once in the document.
  const pictures = new Map<string, { name: string; image: Buffer }>()
  const pictureClass = (image: Buffer) => {
    const key = createHash('sha256').update(image).digest('hex')
    if (!pictures.has(key)) pictures.set(key, { name: `s${pictures.size + 1}`, image })
    return pictures.get(key)!.name
  }
  const signatureCell = (row: SignatureRow | undefined) => (row
    ? `<td><div class="sign ${pictureClass(row.image)}"></div>${escapeHtml(row.name)}<br><span class="small">${time(row.signedAt)}</span></td>`
    : '<td class="open">offen</td>')
  let section = ''
  const rows = steps.map((step, index) => {
    const heading = step.section !== section && step.section !== '' ? `<tr class="section"><th colspan="4">${escapeHtml(step.section)}</th></tr>` : ''
    section = step.section
    const text = `<td class="num">${index + 1}</td><td>${escapeHtml(step.text)}${step.hint ? `<br><span class="small">${escapeHtml(step.hint)}</span>` : ''}</td>`
    const signs = step.skippedAt === null
      ? signatureCell(of(step.id, 'new')) + signatureCell(of(step.id, 'explainer'))
      : `<td colspan="2">Entfällt: ${escapeHtml(step.skipReason ?? '')}<br><span class="small">${escapeHtml([step.skippedByName ?? '', time(step.skippedAt)].filter(Boolean).join(', '))}</span></td>`
    return `${heading}<tr>${text}${signs}</tr>`
  }).join('')
  const progress = onboardingProgress(steps.map(step => ({
    newSigned: of(step.id, 'new') !== undefined, explainerSigned: of(step.id, 'explainer') !== undefined, skipped: step.skippedAt !== null,
  })))
  const state = checklist.status === 'done'
    ? `Fertig am ${day(checklist.finishedAt!)}`
    : checklist.status === 'stopped'
      ? `Abgebrochen am ${day(checklist.finishedAt!)}: ${checklist.stopReason ?? ''}`
      : `Zwischenstand vom ${time(now.toISOString())}`
  return `<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><title>${escapeHtml(`${checklist.name} – ${personName}`)}</title><style>
@page { size: A4; margin: 14mm 12mm 16mm; }
body { font-family: Arial, Helvetica, sans-serif; font-size: 9.5pt; color: #111; }
h1 { font-size: 16pt; margin: 0 0 6pt; } .head p { margin: 2pt 0; } .head { margin-bottom: 10pt; }
table { border-collapse: collapse; width: 100%; table-layout: fixed; } th, td { border: 1px solid #bbb; padding: 3pt 4pt; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
thead th { background: #eee; } tr { page-break-inside: avoid; } .section th { background: #f6f6f6; page-break-after: avoid; } .section { page-break-after: avoid; }
.num { text-align: right; } .small { font-size: 8pt; color: #555; } .open { color: #777; } .note { margin-top: 10pt; font-size: 8pt; color: #555; }
.sign { height: 30pt; background-size: contain; background-repeat: no-repeat; background-position: left center; }
${[...pictures.values()].map(({ name, image }) => `.${name} { background-image: url(data:image/png;base64,${image.toString('base64')}); }`).join('\n')}
</style></head><body>
<div class="head"><h1>Einarbeitungs-Checkliste</h1>
<p><strong>${escapeHtml(personName)}</strong> · ${escapeHtml(checklist.name)}</p>
<p>${escapeHtml(facilityName)}</p>
<p>Gestartet am ${day(checklist.startedAt)}${checklist.startedByName ? ` von ${escapeHtml(checklist.startedByName)}` : ''} · ${escapeHtml(state)} · ${progress.done} von ${progress.total} erledigt</p></div>
<table><colgroup><col style="width:6%"><col style="width:44%"><col style="width:25%"><col style="width:25%"></colgroup>
<thead><tr><th class="num">Nr.</th><th>Schritt</th><th>Neue Person</th><th>Erklärt von</th></tr></thead><tbody>${rows}</tbody></table>
<p class="note">Unterschrieben in der App mit dem eigenen Zugang oder der eigenen PIN am Kita-Tablet (einfache elektronische Signatur).</p>
</body></html>`
}

/** Being made right now: whoever asks for the same PDF meanwhile gets that one, never a second document. */
const running = new Map<number, Promise<number>>()

/** Files the PDF of a complete checklist (409 onboarding_not_done) and returns its document; the one filed already, if there is one. */
export function fileOnboardingPdf(db: Db, checklistId: number, renderPdf: HtmlPdfRenderer, uploadedBy: number | null = null, now: Date = new Date()): Promise<number> {
  const started = running.get(checklistId)
  if (started) return started
  const work = filePdf(db, checklistId, renderPdf, uploadedBy, now).finally(() => running.delete(checklistId))
  running.set(checklistId, work)
  return work
}

async function filePdf(db: Db, checklistId: number, renderPdf: HtmlPdfRenderer, uploadedBy: number | null, now: Date): Promise<number> {
  const load = (source: Db) => source.select().from(onboardingChecklists).where(eq(onboardingChecklists.id, checklistId)).get()
  const before = load(db)
  if (!before) throw new ServiceError(404, 'onboarding_not_found')
  if (before.status !== 'done') throw new ServiceError(409, 'onboarding_not_done')
  if (before.documentId !== null) return before.documentId
  const data = await renderPdf(onboardingHtml(db, checklistId, now))
  return db.transaction((tx) => {
    // The person may be gone meanwhile, or the Pflichtdokument changed.
    const checklist = load(tx)
    if (!checklist) throw new ServiceError(404, 'onboarding_not_found')
    if (checklist.documentId !== null) return checklist.documentId
    const type = checklist.requiredTypeId === null
      ? undefined
      : tx.select({ id: requiredDocumentTypes.id, folder: requiredDocumentTypes.folder, mode: requiredDocumentTypes.mode }).from(requiredDocumentTypes)
        .where(eq(requiredDocumentTypes.id, checklist.requiredTypeId)).get()
    // Made by itself: named is the new person's account, as at a document they signed, else whoever started the checklist.
    const account = uploadedBy ?? tx.select({ id: users.id }).from(users).where(eq(users.employeeId, checklist.employeeId)).get()?.id ?? checklist.startedBy
    const { id } = tx.insert(employeeDocuments).values({
      employeeId: checklist.employeeId, folder: type?.folder ?? checklist.folder, title: onboardingTitle(checklist.name), documentDate: todayIso(new Date(checklist.finishedAt!)),
      note: '', mimeType: 'application/pdf', fillable: false, size: data.length, data, uploadedBy: account, uploadedAt: now.toISOString(),
      requiredTypeId: type?.mode === 'file' ? type.id : null,
    }).returning({ id: employeeDocuments.id }).get()
    tx.update(onboardingChecklists).set({ documentId: id }).where(and(eq(onboardingChecklists.id, checklistId), isNull(onboardingChecklists.documentId))).run()
    return id
  })
}

/** After the change that completed a checklist: the PDF is made in the background, the signature does not wait for it. */
export function fileOnboardingPdfLater(db: Db, change: OnboardingChange, renderPdf: HtmlPdfRenderer): void {
  if (!change.completed) return
  fileOnboardingPdf(db, change.checklistId, renderPdf).catch((error: unknown) => {
    console.error(`PDF of the onboarding checklist ${change.checklistId} failed`, error instanceof Error ? error.message : error)
  })
}

/** „PDF erstellen“ in the record: files the PDF of a complete checklist that has none (503 onboarding_pdf_failed when it cannot be made). */
export async function createOnboardingPdf(
  db: Db, actor: OnboardingActor, facilityId: number, employeeId: number, checklistId: number, renderPdf: HtmlPdfRenderer,
): Promise<number> {
  loadOnboarding(db, actor, facilityId, employeeId, checklistId)
  try {
    return await fileOnboardingPdf(db, checklistId, renderPdf, actor.id)
  }
  catch (error) {
    if (error instanceof ServiceError) throw error
    console.error(`PDF of the onboarding checklist ${checklistId} failed`, error instanceof Error ? error.message : error)
    throw new ServiceError(503, 'onboarding_pdf_failed')
  }
}

/** „Drucken“: the checklist as it is now, also unfinished or stopped; nothing is filed. */
export async function printOnboarding(
  db: Db, actor: OnboardingActor, facilityId: number, employeeId: number, checklistId: number, renderPdf: HtmlPdfRenderer,
): Promise<Buffer> {
  loadOnboarding(db, actor, facilityId, employeeId, checklistId)
  try {
    return await renderPdf(onboardingHtml(db, checklistId))
  }
  catch (error) {
    console.error(`Printing the onboarding checklist ${checklistId} failed`, error instanceof Error ? error.message : error)
    throw new ServiceError(503, 'onboarding_pdf_failed')
  }
}
