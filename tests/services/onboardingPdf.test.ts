import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../../server/db/client'
import { employeeDocuments, employees, onboardingChecklists, onboardingSteps, requiredDocumentTypes } from '../../server/db/schema'
import { moveEmployeeToFacility } from '../../server/services/employees'
import { employeeOnboarding, myOnboarding, signOnboardingStep, skipOnboardingStep, startOnboarding, updateOnboarding } from '../../server/services/onboarding'
import { createOnboardingPdf, fileOnboardingPdf, fileOnboardingPdfLater, onboardingHtml, printOnboarding } from '../../server/services/onboardingPdf'
import { createOnboardingTemplate } from '../../server/services/onboardingTemplates'
import { createFacility } from '../../server/services/facilities'
import { employeeRequiredDocuments } from '../../server/services/requiredDocuments'
import type { SessionUser } from '../../shared/types/api'
import { addEmployee, addUser, createTestDb } from '../helpers/fixtures'
import { signatureImage } from '../helpers/signatureImage'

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
      '<h1>Lang</h1>', '<th>Ansprechperson / Pat*in</th><td>Lea &amp; Neu</td>', '<th>Geplantes Abschlussgespräch</th><td>01.03.2027</td>', '<th>Gruppe / Bereich</th><td>–</td>',
      'Bitte besprechen.', '1. Woche', '2. Woche', 'Tablet folgt', 'Alles &lt;erklärt&gt;.', 'Leitung / Ansprechperson',
    ]) expect(html).toContain(text)
    expect(html.match(/<table class="list">/g)).toHaveLength(2)
    db.update(employees).set({ employedSince: '2027-01-04' }).where(eq(employees.id, tom)).run()
    expect(onboardingHtml(db, other)).toContain('04.01.2027')
    expect(onboardingHtml(db, other, NOW, false)).not.toContain('04.01.2027')
  })

  it('goes with the person to another facility', async () => {
    const { id: facilityId } = createFacility(db, 'Krippe')
    signOnboardingStep(db, by(lea), steps[0]!, signatureImage(), tom, NOW)
    moveEmployeeToFacility(db, traeger, lea, facilityId, NOW)
    const type = db.select().from(requiredDocumentTypes).where(eq(requiredDocumentTypes.facilityId, facilityId)).all().find(row => row.name === 'Einarbeitung')!
    expect(db.select().from(onboardingChecklists).get()).toMatchObject({ status: 'running', requiredTypeId: type.id, templateId: null })
    expect(myOnboarding(db, by(tom), TODAY).explained).toEqual([])
    expect(myOnboarding(db, by(lea), TODAY).own!.steps[0]!.explainer).toEqual({ id: tom, name: 'Tom Alt', gone: true })
    expect(employeeOnboarding(db, traeger, facilityId, lea, TODAY).checklists[0]!.history.at(-1)).toMatchObject({ action: 'moved', by: 'traeger' })
    expect(db.select().from(employees).where(eq(employees.id, lea)).get()!.facilityId).toBe(facilityId)
  })
})
