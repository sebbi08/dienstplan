import { createHash } from 'node:crypto'
import { and, asc, eq, isNull } from 'drizzle-orm'
import { todayIso } from '../../shared/domain/dates'
import { onboardingProgress, onboardingTitle } from '../../shared/domain/onboarding'
import { can } from '../../shared/domain/permissions'
import type { IsoDate } from '../../shared/domain/types'
import type { Db } from '../db/client'
import {
  employeeDocuments, employees, facilities, onboardingChecklists, onboardingSignatures, onboardingSteps, requiredDocumentTypes, users,
} from '../db/schema'
import { ServiceError } from '../lib/errors'
import { escapeHtml } from '../lib/html'
import { loadOnboarding, logOnboardingPdf, onboardingHead, type OnboardingActor, type OnboardingChange } from './onboarding'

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
const isoDay = (date: IsoDate) => `${date.slice(8)}.${date.slice(5, 7)}.${date.slice(0, 4)}`
const day = (instant: string) => berlinDate.format(new Date(instant))
const time = (instant: string) => berlinTime.format(new Date(instant)).replace(',', '')

/**
 * The checklist as a printable HTML document (A4) in the look of a paper list: the head with the person's data, per
 * Abschnitt a table „Tätigkeit | Neue Person | Erklärt von“ (its heading rows repeat on a new page, a row never splits),
 * the Anmerkungen and the Bestätigung with its two signatures. `contract`: whether Funktion and Eintrittsdatum are shown –
 * only when somebody with „Vertragsangaben ansehen“ prints. The filed PDF never holds them (its folder is open to people
 * without that right): it names the qualification instead.
 */
export function onboardingHtml(db: Db, checklistId: number, now: Date = new Date(), contract = false): string {
  const { checklist, personName, facilityName } = db.select({ checklist: onboardingChecklists, personName: employees.name, facilityName: facilities.name })
    .from(onboardingChecklists).innerJoin(employees, eq(employees.id, onboardingChecklists.employeeId))
    .innerJoin(facilities, eq(facilities.id, employees.facilityId)).where(eq(onboardingChecklists.id, checklistId)).get()!
  const all = db.select().from(onboardingSteps).where(eq(onboardingSteps.checklistId, checklistId))
    .orderBy(asc(onboardingSteps.sortOrder), asc(onboardingSteps.id)).all()
  const signatures = new Map(db.select({ signature: onboardingSignatures }).from(onboardingSignatures)
    .innerJoin(onboardingSteps, eq(onboardingSteps.id, onboardingSignatures.stepId)).where(eq(onboardingSteps.checklistId, checklistId)).all()
    .map(({ signature }) => [`${signature.stepId} ${signature.role}`, signature]))
  const of = (stepId: number, role: SignatureRow['role']) => signatures.get(`${stepId} ${role}`)

  // One drawing signs many steps: each picture stands once in the document.
  const pictures = new Map<string, { name: string; image: Buffer }>()
  const picture = (image: Buffer) => {
    const key = createHash('sha256').update(image).digest('hex')
    if (!pictures.has(key)) pictures.set(key, { name: `s${pictures.size + 1}`, image })
    return `<div class="sign ${pictures.get(key)!.name}"></div>`
  }
  const small = (text: string) => `<span class="small">${escapeHtml(text)}</span>`
  const signed = (row: SignatureRow | undefined, withName: boolean) => (row
    ? `${picture(row.image)}${withName ? `${escapeHtml(row.name)}<br>` : ''}${small(time(row.signedAt))}`
    : '<span class="open">offen</span>')
  const skipped = (step: typeof all[number]) =>
    `Entfällt: ${escapeHtml(step.skipReason ?? '')}<br>${small([step.skippedByName ?? '', time(step.skippedAt!)].filter(Boolean).join(', '))}`

  // The Abschnitte in their order, each a table of its own.
  const sections: { title: string; rows: string[] }[] = []
  for (const step of all.filter(row => row.kind === 'step')) {
    if (sections.at(-1)?.title !== step.section) sections.push({ title: step.section, rows: [] })
    const signs = step.skippedAt === null
      ? `<td>${signed(of(step.id, 'new'), false)}</td><td>${signed(of(step.id, 'explainer'), true)}</td>`
      : `<td colspan="2">${skipped(step)}</td>`
    sections.at(-1)!.rows.push(`<tr><td>${escapeHtml(step.text)}${step.hint ? `<br>${small(step.hint)}` : ''}</td>${signs}</tr>`)
  }
  const tables = sections.map(({ title, rows }) => `<table class="list"><colgroup><col style="width:50%"><col style="width:22%"><col style="width:28%"></colgroup>
<thead>${title === '' ? '' : `<tr><th colspan="3" class="section">${escapeHtml(title)}</th></tr>`}
<tr class="columns"><th>Tätigkeit / Information</th><th>Neue Person</th><th>Erklärt von</th></tr></thead><tbody>${rows.join('')}</tbody></table>`).join('\n')

  const confirmation = all.find(step => step.kind === 'confirmation')
  const confirmed = !confirmation
    ? ''
    : `<div class="keep"><p class="text"><strong>Bestätigung:</strong> ${escapeHtml(confirmation.text)}</p>${confirmation.skippedAt === null
      ? `<table class="confirm"><tr><td>${signed(of(confirmation.id, 'new'), true)}<br>${small('Mitarbeiter*in')}</td><td>${signed(of(confirmation.id, 'explainer'), true)}<br>${small('Leitung / Ansprechperson')}</td></tr></table>`
      : `<p>${skipped(confirmation)}</p>`}</div>`

  const head = onboardingHead(db, checklist, contract, todayIso(now))
  const cell = (label: string, value: string | null | undefined) => `<th>${label}</th><td>${escapeHtml(value || '–')}</td>`
  const mentor = cell('Ansprechperson / Pat*in', head.mentor?.name)
  const closingTalk = head.closingTalkOn && isoDay(head.closingTalkOn)
  const headRows = contract
    ? `<tr>${cell('Funktion', head.position)}${cell('Eintrittsdatum', head.employedSince && isoDay(head.employedSince))}</tr>
<tr>${mentor}${cell('Geplantes Abschlussgespräch', closingTalk)}</tr>`
    : `<tr>${cell('Qualifikation', head.position)}${mentor}</tr>
<tr><th>Geplantes Abschlussgespräch</th><td colspan="3">${escapeHtml(closingTalk || '–')}</td></tr>`
  const progress = onboardingProgress(all.map(step => ({
    newSigned: of(step.id, 'new') !== undefined, explainerSigned: of(step.id, 'explainer') !== undefined, skipped: step.skippedAt !== null,
  })))
  const state = checklist.status === 'done'
    ? `Fertig am ${day(checklist.finishedAt!)}`
    : checklist.status === 'stopped'
      ? `Abgebrochen am ${day(checklist.finishedAt!)}: ${checklist.stopReason ?? ''}`
      : `Zwischenstand vom ${time(now.toISOString())}`
  return `<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><title>${escapeHtml(`${checklist.name} – ${personName}`)}</title><style>
@page { size: A4; margin: 14mm 14mm 16mm; }
body { font-family: Arial, Helvetica, sans-serif; font-size: 9.5pt; color: #111; margin: 0; }
h1 { font-size: 17pt; margin: 0 0 3pt; } p { margin: 3pt 0; } .state { color: #555; margin-bottom: 8pt; }
table { border-collapse: collapse; width: 100%; table-layout: fixed; } th, td { border: 1px solid #aaa; padding: 3pt 5pt; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
.head { margin-bottom: 8pt; } .head th { background: #f1f1f1; width: 20%; }
.text { white-space: pre-line; margin: 8pt 0; } .list { margin-top: 10pt; }
.list th.section { border: 0; padding: 0 0 4pt; font-size: 12pt; } .columns th { background: #e9e9e9; }
tr, .keep { break-inside: avoid; page-break-inside: avoid; }
.small { font-size: 8pt; color: #555; } .open { color: #777; } .note { margin-top: 10pt; font-size: 8pt; color: #555; }
.sign { height: 22pt; background-size: contain; background-repeat: no-repeat; background-position: left center; }
.keep { margin-top: 12pt; } .confirm .sign { height: 34pt; }
${[...pictures.values()].map(({ name, image }) => `.${name} { background-image: url(data:image/png;base64,${image.toString('base64')}); }`).join('\n')}
</style></head><body>
<h1>${escapeHtml(checklist.name)}</h1>
<p>Einarbeitungs-Checkliste · ${escapeHtml(facilityName)}</p>
<p class="state">Gestartet am ${day(checklist.startedAt)}${checklist.startedByName ? ` von ${escapeHtml(checklist.startedByName)}` : ''} · ${escapeHtml(state)} · ${progress.done} von ${progress.total} erledigt</p>
<table class="head"><tr>${cell('Name', personName)}${cell('Gruppe / Bereich', head.groupName)}</tr>
${headRows}</table>
${checklist.intro === '' ? '' : `<p class="text"><strong>Hinweis zur Nutzung:</strong> ${escapeHtml(checklist.intro)}</p>`}
${tables}
${checklist.remarks === '' ? '' : `<div class="keep"><p class="text"><strong>Anmerkungen / noch offene Punkte:</strong>\n${escapeHtml(checklist.remarks)}</p></div>`}
${confirmed}
<p class="note">Unterschrieben in der App mit dem eigenen Zugang oder der eigenen PIN am Kita-Tablet (einfache elektronische Signatur).</p>
</body></html>`
}

/**
 * Being made right now, by checklist and finishing time: whoever asks for the same PDF meanwhile gets that one, never a
 * second document. A checklist opened again and finished once more gets a PDF of its own.
 */
const running = new Map<string, Promise<number>>()
const loadChecklist = (source: Db, checklistId: number) => source.select().from(onboardingChecklists).where(eq(onboardingChecklists.id, checklistId)).get()

/** Files the PDF of a complete checklist (409 onboarding_not_done) and returns its document; the one filed already, if there is one. */
export function fileOnboardingPdf(db: Db, checklistId: number, renderPdf: HtmlPdfRenderer, uploadedBy: number | null = null, now: Date = new Date()): Promise<number> {
  const key = `${checklistId} ${loadChecklist(db, checklistId)?.finishedAt ?? ''}`
  const started = running.get(key)
  if (started) return started
  const work = filePdf(db, checklistId, renderPdf, uploadedBy, now).finally(() => running.delete(key))
  running.set(key, work)
  return work
}

async function filePdf(db: Db, checklistId: number, renderPdf: HtmlPdfRenderer, uploadedBy: number | null, now: Date): Promise<number> {
  const before = loadChecklist(db, checklistId)
  if (!before) throw new ServiceError(404, 'onboarding_not_found')
  if (before.status !== 'done') throw new ServiceError(409, 'onboarding_not_done')
  if (before.documentId !== null) return before.documentId
  const data = await renderPdf(onboardingHtml(db, checklistId, now))
  return db.transaction((tx) => {
    // The person may be gone meanwhile, the Pflichtdokument changed, or the checklist opened again (this PDF is outdated then).
    const checklist = loadChecklist(tx, checklistId)
    if (!checklist) throw new ServiceError(404, 'onboarding_not_found')
    if (checklist.status !== 'done' || checklist.finishedAt !== before.finishedAt) throw new ServiceError(409, 'onboarding_not_done')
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
    logOnboardingPdf(tx, checklistId, uploadedBy, now)
    return id
  })
}

/** After the change that completed a checklist: the PDF is made in the background, the signature does not wait for it. */
export function fileOnboardingPdfLater(db: Db, change: OnboardingChange, renderPdf: HtmlPdfRenderer): void {
  if (!change.completed) return
  fileOnboardingPdf(db, change.checklistId, renderPdf).catch((error: unknown) => {
    // Opened again while it was being made: nothing to file.
    if (error instanceof ServiceError && error.code === 'onboarding_not_done') return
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
    return await renderPdf(onboardingHtml(db, checklistId, new Date(), can(actor.permissions, 'employees.contractView')))
  }
  catch (error) {
    console.error(`Printing the onboarding checklist ${checklistId} failed`, error instanceof Error ? error.message : error)
    throw new ServiceError(503, 'onboarding_pdf_failed')
  }
}
