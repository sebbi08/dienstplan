import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../../server/db/client'
import { employeeDocuments, employees, onboardingChecklists, onboardingSteps, requiredDocumentTypes } from '../../server/db/schema'
import { moveEmployeeToFacility } from '../../server/services/employees'
import { employeeOnboarding, myOnboarding, signOnboardingStep as signStep, skipOnboardingStep, startOnboarding, unskipOnboardingStep, updateOnboarding } from '../../server/services/onboarding'
import { createOnboardingPdf, fileOnboardingPdf, fileOnboardingPdfLater, onboardingHtml, printOnboarding } from '../../server/services/onboardingPdf'
import { createOnboardingTemplate } from '../../server/services/onboardingTemplates'
import { createFacility } from '../../server/services/facilities'
import type { Signer } from '../../server/services/signRequests'
import { employeeRequiredDocuments } from '../../server/services/requiredDocuments'
import type { PermissionKey } from '../../shared/domain/permissions'
import type { SessionUser } from '../../shared/types/api'
import { addEmployee, addUser, createTestDb } from '../helpers/fixtures'
import { signatureImage } from '../helpers/signatureImage'

/** Signs the step with the text it has now, as somebody who sees it. */
function signOnboardingStep(db: Db, signer: Signer, stepId: number, image: Buffer, explainerId: number | null, now: Date) {
  const { own, explained } = myOnboarding(db, signer, now.toISOString().slice(0, 10))
  const shown = [...(own?.steps ?? []), ...explained.flatMap(group => group.steps)].find(row => row.id === stepId)
  return signStep(db, signer, stepId, image, explainerId, shown?.fingerprint ?? '', now)
}

const NOW = new Date('2027-01-11T23:30:00Z')
const TODAY = '2027-01-12'
const PDF = Buffer.from('%PDF-1.7 test')

describe('the PDF of an Einarbeitungs-Checkliste', () => {
  let db: Db
  let traeger: SessionUser
  let lea: number
  let tom: number
  let id: number
  let steps: number[]
  const by = (employeeId: number) => ({ employeeId, userId: 1 })
  const finish = () => {
    signOnboardingStep(db, by(lea), steps[0]!, signatureImage(), tom, NOW)
    signOnboardingStep(db, by(tom), steps[0]!, signatureImage(30, 10), null, NOW)
    return skipOnboardingStep(db, traeger, 1, lea, id, steps[1]!, 'kennt <b>alles</b>', NOW)
  }
  const state = () => employeeRequiredDocuments(db, traeger, 1, lea, TODAY).find(row => row.name === 'Einarbeitung')?.state
  const code = (work: () => Promise<unknown>) => work().then(() => null, (error: { code?: string }) => error.code)

  beforeEach(() => {
    db = createTestDb()
    lea = addEmployee(db, 'Lea & Neu')
    tom = addEmployee(db, 'Tom Alt')
    traeger = addUser(db, 'traeger', 'provider')
    const type = db.select().from(requiredDocumentTypes).all().find(row => row.name === 'Einarbeitung')!
    const template = createOnboardingTemplate(db, traeger, 1, {
      name: 'Fachkräfte', steps: [{ section: '1. Woche', text: 'Rundgang', hint: 'mit Garten' }, { section: '', text: 'Notfallplan', hint: '' }], requiredTypeId: type.id, active: true,
    })
    id = startOnboarding(db, traeger, 1, lea, { templateId: template }, NOW)
    steps = db.select().from(onboardingSteps).where(eq(onboardingSteps.checklistId, id)).all().map(row => row.id)
  })

  it('is filed once with the Pflichtdokument, which counts as present then', async () => {
    const render = vi.fn(async () => PDF)
    expect(await code(() => fileOnboardingPdf(db, id, render))).toBe('onboarding_not_done')
    expect(state()).toBe('missing')
    expect(finish().completed).toBe(true)
    const [first, second] = await Promise.all([fileOnboardingPdf(db, id, render, null, NOW), createOnboardingPdf(db, traeger, 1, lea, id, render)])
    expect(second).toBe(first)
    expect(await fileOnboardingPdf(db, id, render)).toBe(first)
    expect(render).toHaveBeenCalledTimes(1)
    expect(db.select().from(employeeDocuments).all()).toMatchObject([
      { id: first, employeeId: lea, folder: 'required', title: 'Einarbeitung: Fachkräfte', documentDate: TODAY, mimeType: 'application/pdf', uploadedBy: traeger.id },
    ])
    expect(state()).toBe('present')
    expect(employeeOnboarding(db, traeger, 1, lea, TODAY).checklists[0]!.documentId).toBe(first)
    // Deleted from the file: it can be made again.
    db.delete(employeeDocuments).run()
    expect(state()).toBe('missing')
    await createOnboardingPdf(db, traeger, 1, lea, id, render)
    expect(state()).toBe('present')
  })

  it('loses nothing when the PDF fails, and does it again on demand', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const broken = async () => { throw new Error('pdf_no_browser') }
    fileOnboardingPdfLater(db, finish(), broken)
    await vi.waitFor(() => expect(error).toHaveBeenCalled())
    expect(employeeOnboarding(db, traeger, 1, lea, TODAY).checklists[0]).toMatchObject({ status: 'done', documentId: null })
    expect(await code(() => createOnboardingPdf(db, traeger, 1, lea, id, broken))).toBe('onboarding_pdf_failed')
    expect(await createOnboardingPdf(db, traeger, 1, lea, id, async () => PDF)).toBeGreaterThan(0)
    expect(await code(() => createOnboardingPdf(db, { id: 1, permissions: new Set() }, 1, lea, id, async () => PDF))).toBe('forbidden')
    error.mockRestore()
  })

  it('shows facility, person, Abschnitte, steps and signatures; an unfinished one can be printed without filing', async () => {
    signOnboardingStep(db, by(lea), steps[0]!, signatureImage(), tom, NOW)
    let html = ''
    await printOnboarding(db, traeger, 1, lea, id, async (text) => { html = text; return PDF })
    expect(html).toContain('Zwischenstand vom')
    expect(html).toContain('offen')
    expect(db.select().from(employeeDocuments).all()).toEqual([])
    signOnboardingStep(db, by(tom), steps[0]!, signatureImage(), null, NOW)
    skipOnboardingStep(db, traeger, 1, lea, id, steps[1]!, 'kennt <b>alles</b>', NOW)
    html = onboardingHtml(db, id)
    for (const text of ['Lea &amp; Neu', '1. Woche', 'Rundgang', 'mit Garten', 'Tom Alt', '12.01.2027 00:30', 'Fertig am 12.01.2027', '2 von 2 erledigt', 'Entfällt: kennt &lt;b&gt;alles&lt;/b&gt;']) {
      expect(html).toContain(text)
    }
    // The same drawing stands once in the document.
    expect(html.match(/data:image\/png;base64,/g)).toHaveLength(1)
  })

  it('looks like the paper list: head table, a table per Abschnitt, Anmerkungen and the Bestätigung with both signatures', () => {
    const template = createOnboardingTemplate(db, traeger, 1, {
      name: 'Lang', steps: [{ section: '1. Woche', text: 'Rundgang', hint: '' }, { section: '2. Woche', text: 'Kasse', hint: '' }], requiredTypeId: null, active: true,
      intro: 'Bitte besprechen.', confirmation: 'Alles <erklärt>.',
    })
    const other = startOnboarding(db, traeger, 1, tom, { templateId: template, mentorId: lea, closingTalkOn: '2027-03-01' }, NOW)
    updateOnboarding(db, traeger, 1, tom, other, { remarks: 'Tablet folgt' }, NOW)
    const html = onboardingHtml(db, other)
    for (const text of [
      '<h1>Lang</h1>', '<th>Ansprechperson / Pat*in</th><td>Lea &amp; Neu</td>', '<th>Geplantes Abschlussgespräch</th><td colspan="3">01.03.2027</td>', '<th>Gruppe / Bereich</th><td>–</td>',
      'Bitte besprechen.', '1. Woche', '2. Woche', 'Tablet folgt', 'Alles &lt;erklärt&gt;.', 'Leitung / Ansprechperson',
    ]) expect(html).toContain(text)
    expect(html.match(/<table class="list">/g)).toHaveLength(2)
  })

  it('is filed without Funktion and Eintrittsdatum; only a print by somebody who may see the Vertragsangaben names them', async () => {
    db.update(employees).set({ employedSince: '2027-01-04', jobKey: 'other', jobOther: 'Koordination Krippe', qualification: 'fachkraft' }).where(eq(employees.id, lea)).run()
    finish()
    let filed = ''
    await fileOnboardingPdf(db, id, async (text) => { filed = text; return PDF }, null, NOW)
    for (const text of ['04.01.2027', 'Eintrittsdatum', 'Funktion', 'Koordination Krippe']) expect(filed).not.toContain(text)
    expect(filed).toContain('<th>Qualifikation</th><td>Fachkraft')
    expect(filed).toContain('Gestartet am 12.01.2027')
    const printed = async (permissions: PermissionKey[]) => {
      let html = ''
      await printOnboarding(db, { id: traeger.id, permissions: new Set(permissions) }, 1, lea, id, async (text) => { html = text; return PDF })
      return html
    }
    expect(await printed(['employees.view', 'employees.docs.required'])).not.toContain('04.01.2027')
    const full = await printed(['employees.view', 'employees.docs.required', 'employees.contractView'])
    expect(full).toContain('<th>Funktion</th><td>Koordination Krippe</td><th>Eintrittsdatum</th><td>04.01.2027</td>')
  })

  it('is deleted when the finished checklist is opened again, and made anew at the end', async () => {
    const render = vi.fn(async () => PDF)
    finish()
    const first = await fileOnboardingPdf(db, id, render, null, NOW)
    const later = new Date(NOW.getTime() + 60_000)
    expect(unskipOnboardingStep(db, traeger, 1, lea, id, steps[1]!, 'done', later)).toEqual({ checklistId: id, completed: false, reopened: true, pdfDeleted: true })
    expect(db.select().from(employeeDocuments).all()).toEqual([])
    expect(state()).toBe('missing')
    expect(skipOnboardingStep(db, traeger, 1, lea, id, steps[1]!, 'doch nicht', later).completed).toBe(true)
    const second = await fileOnboardingPdf(db, id, render, null, later)
    expect(second).not.toBe(first)
    expect(state()).toBe('present')
  })

  it('never files a PDF still being made when the checklist was opened again meanwhile, also not once it is finished anew', async () => {
    finish()
    let done = (_data: Buffer) => {}
    const slow = fileOnboardingPdf(db, id, () => new Promise<Buffer>((resolve) => { done = resolve }), null, NOW)
    const outdated = code(() => slow)
    const later = new Date(NOW.getTime() + 60_000)
    unskipOnboardingStep(db, traeger, 1, lea, id, steps[1]!, 'done', later)
    skipOnboardingStep(db, traeger, 1, lea, id, steps[1]!, 'neu', later)
    // The new one is not taken for the old one.
    const fresh = await fileOnboardingPdf(db, id, async () => PDF, null, later)
    done(Buffer.from('%PDF-1.7 alt'))
    expect(await outdated).toBe('onboarding_not_done')
    expect(db.select().from(employeeDocuments).all()).toMatchObject([{ id: fresh, data: PDF }])
  })

  it('needs the folder the filed PDF lies in to open the checklist again', async () => {
    finish()
    const document = await fileOnboardingPdf(db, id, async () => PDF, null, NOW)
    db.update(employeeDocuments).set({ folder: 'contract' }).where(eq(employeeDocuments.id, document)).run()
    const actor = { id: traeger.id, permissions: new Set<PermissionKey>(['employees.view', 'employees.docs.required']) }
    expect(await code(async () => unskipOnboardingStep(db, actor, 1, lea, id, steps[1]!, 'done', NOW))).toBe('forbidden')
    expect(db.select().from(onboardingChecklists).get()).toMatchObject({ status: 'done', documentId: document })
  })

  it('goes with the person to another facility', async () => {
    const { id: facilityId } = createFacility(db, 'Krippe')
    signOnboardingStep(db, by(lea), steps[0]!, signatureImage(), tom, NOW)
    moveEmployeeToFacility(db, traeger, lea, facilityId, NOW)
    const type = db.select().from(requiredDocumentTypes).where(eq(requiredDocumentTypes.facilityId, facilityId)).all().find(row => row.name === 'Einarbeitung')!
    expect(db.select().from(onboardingChecklists).get()).toMatchObject({ status: 'running', requiredTypeId: type.id, templateId: null })
    expect(myOnboarding(db, by(tom), TODAY).explained).toEqual([])
    expect(myOnboarding(db, by(lea), TODAY).own!.steps[0]!.explainer).toEqual({ id: tom, name: 'Tom Alt', gone: true, noAccess: false })
    expect(employeeOnboarding(db, traeger, facilityId, lea, TODAY).checklists[0]!.history.at(-1)).toMatchObject({ action: 'moved', by: 'traeger' })
    expect(db.select().from(employees).where(eq(employees.id, lea)).get()!.facilityId).toBe(facilityId)
  })
})
