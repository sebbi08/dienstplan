import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import { employees, onboardingChecklists, onboardingSignatures, onboardingSteps, requiredDocumentTypes } from '../../server/db/schema'
import { createEmployee } from '../../server/services/employees'
import {
  addOnboardingStep, chooseOnboardingExplainer, declineOnboardingStep, deleteOnboarding, employeeOnboarding, myOnboarding, myOnboardingCount,
  removeOnboardingSignature, runningOnboardings, signOnboardingStep, skipOnboardingStep, startOnboarding, stopOnboarding, unskipOnboardingStep,
} from '../../server/services/onboarding'
import { createOnboardingTemplate, updateOnboardingTemplate } from '../../server/services/onboardingTemplates'
import { employeeRequiredDocuments } from '../../server/services/requiredDocuments'
import { mySignRequestCount } from '../../server/services/signRequests'
import type { PermissionKey } from '../../shared/domain/permissions'
import type { SessionUser } from '../../shared/types/api'
import { addEmployee, addFacility, addUser, createTestDb, errorCode } from '../helpers/fixtures'
import { signatureImage } from '../helpers/signatureImage'

const step = (text: string, section = '', hint = '') => ({ section, text, hint })
const NOW = new Date('2027-01-11T09:30:00Z')
const TODAY = '2027-01-11'
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000)

describe('Einarbeitungs-Checkliste', () => {
  let db: Db
  let leitung: SessionUser
  let lea: number
  let tom: number
  let mia: number
  let template: number
  const image = signatureImage()
  const by = (employeeId: number) => ({ employeeId, userId: 99 })
  const start = (employeeId = lea) => startOnboarding(db, leitung, 1, employeeId, template, NOW)
  const stepIds = (checklistId: number) => db.select().from(onboardingSteps).where(eq(onboardingSteps.checklistId, checklistId)).all()
    .sort((a, b) => a.sortOrder - b.sortOrder).map(row => row.id)
  const office = (employeeId = lea) => employeeOnboarding(db, leitung, 1, employeeId, TODAY)
  const limited = (keys: PermissionKey[]) => ({ id: leitung.id, permissions: new Set<PermissionKey>(keys) })

  beforeEach(() => {
    db = createTestDb()
    lea = addEmployee(db, 'Lea Neu')
    tom = addEmployee(db, 'Tom Alt')
    mia = addEmployee(db, 'Mia Alt')
    leitung = addUser(db, 'leitung', 'provider')
    const type = db.select().from(requiredDocumentTypes).all().find(row => row.name === 'Einarbeitung')!
    template = createOnboardingTemplate(db, leitung, 1, {
      name: 'Fachkräfte', steps: [step('Rundgang', '1. Woche', 'mit Garten'), step('Notfallplan', '1. Woche'), step('Wickeln', '2. Woche')], requiredTypeId: type.id, active: true,
    })
  })

  it('is started once per person with its own copy of the steps; nobody else is asked for the Pflichtdokument', () => {
    const asked = (id: number) => employeeRequiredDocuments(db, leitung, 1, id, TODAY).find(row => row.name === 'Einarbeitung')?.state
    expect(office().templates).toEqual([{ id: template, name: 'Fachkräfte', steps: 3 }])
    const id = start()
    updateOnboardingTemplate(db, leitung, 1, template, { name: 'Anders', steps: [step('Neu')], requiredTypeId: null, active: true })
    expect(errorCode(() => start())).toBe('onboarding_running')
    const { checklists, templates, noAccess } = office()
    expect(templates).toEqual([])
    expect(noAccess).toBe(true)
    expect(checklists).toMatchObject([{ id, name: 'Fachkräfte', status: 'running', progress: { done: 0, total: 3 }, deletable: true, typeName: 'Einarbeitung' }])
    expect(checklists[0]!.steps.map(row => row.text)).toEqual(['Rundgang', 'Notfallplan', 'Wickeln'])
    expect(asked(lea)).toBe('missing')
    expect(asked(tom)).toBeUndefined()
  })

  it('refuses an inactive Vorlage, somebody who left, another facility and a folder without its key', () => {
    const krippe = addFacility(db, 'Krippe')
    const other = addEmployee(db, 'Anna')
    db.update(employees).set({ facilityId: krippe }).where(eq(employees.id, other)).run()
    expect(errorCode(() => start(other))).toBe('employee_not_found')
    expect(errorCode(() => startOnboarding(db, limited(['employees.view']), 1, lea, template, NOW))).toBe('forbidden')
    db.update(employees).set({ leftOn: '2026-12-31' }).where(eq(employees.id, tom)).run()
    expect(errorCode(() => start(tom))).toBe('onboarding_person_left')
    const id = start()
    expect(employeeOnboarding(db, limited(['employees.view']), 1, lea, TODAY).checklists).toEqual([])
    expect(runningOnboardings(db, limited(['employees.view']), 1, TODAY)).toEqual([])
    expect(errorCode(() => stopOnboarding(db, limited(['employees.view']), 1, lea, id, 'x', NOW))).toBe('forbidden')
    expect(errorCode(() => stopOnboarding(db, leitung, 1, mia, id, 'x', NOW))).toBe('onboarding_not_found')
    updateOnboardingTemplate(db, leitung, 1, template, { name: 'Fachkräfte', steps: [step('Neu')], requiredTypeId: null, active: false })
    expect(errorCode(() => start(mia))).toBe('onboarding_template_inactive')
  })

  it('needs both signatures per step and is done with the last one', () => {
    const id = start()
    const [first, second, third] = stepIds(id) as [number, number, number]
    expect(errorCode(() => signOnboardingStep(db, by(lea), first, image, null, NOW))).toBe('onboarding_explainer_required')
    expect(errorCode(() => signOnboardingStep(db, by(lea), first, image, lea, NOW))).toBe('onboarding_explainer_invalid')
    expect(signOnboardingStep(db, by(lea), first, image, tom, NOW)).toEqual({ checklistId: id, completed: false })
    expect(errorCode(() => signOnboardingStep(db, by(lea), first, image, tom, NOW))).toBe('onboarding_already_signed')
    expect(myOnboarding(db, by(lea), TODAY).own).toMatchObject({ lastExplainerId: tom, employeeName: 'Lea Neu', progress: { done: 0, total: 3 } })
    // Who explained sees the text, the Abschnitt and the name – nothing else of the checklist.
    expect(myOnboarding(db, by(tom), TODAY)).toEqual({
      own: null, explained: [{ checklistId: id, employeeName: 'Lea Neu', steps: [{ id: first, section: '1. Woche', text: 'Rundgang' }] }],
    })
    expect(errorCode(() => signOnboardingStep(db, by(tom), second, image, null, NOW))).toBe('onboarding_step_not_found')
    expect(errorCode(() => signOnboardingStep(db, by(mia), first, image, null, NOW))).toBe('onboarding_step_not_found')
    signOnboardingStep(db, { employeeId: tom, userId: null, facilityId: 1 }, first, image, null, later(5))
    expect(myOnboarding(db, by(tom), TODAY).explained).toEqual([])
    // The one who explained may also sign first, once named.
    chooseOnboardingExplainer(db, by(lea), second, mia, NOW)
    signOnboardingStep(db, by(mia), second, image, null, NOW)
    expect(errorCode(() => chooseOnboardingExplainer(db, by(lea), second, tom, NOW))).toBe('onboarding_explainer_signed')
    signOnboardingStep(db, by(lea), second, image, null, NOW)
    signOnboardingStep(db, by(lea), third, image, tom, NOW)
    expect(signOnboardingStep(db, by(tom), third, image, null, later(9))).toEqual({ checklistId: id, completed: true })
    const [checklist] = office().checklists
    expect(checklist).toMatchObject({ status: 'done', finishedAt: later(9).toISOString(), progress: { done: 3, total: 3 }, deletable: false })
    expect(checklist!.steps[0]).toMatchObject({
      newSignature: { name: 'Lea Neu', signedAt: NOW.toISOString() }, explainerSignature: { name: 'Tom Alt', signedAt: later(5).toISOString() }, done: true,
    })
    expect(checklist!.history.map(line => line.action)).toEqual(['started', 'completed'])
    expect(db.select().from(onboardingSignatures).all().map(row => row.signedVia)).toContain('tablet')
    expect(myOnboarding(db, by(lea), TODAY).own).toBeNull()
    expect(errorCode(() => removeOnboardingSignature(db, leitung, 1, lea, id, third, 'new', 'x', NOW))).toBe('onboarding_closed')
    // A new one can be started; the finished one stays.
    expect(office().templates).toHaveLength(1)
    start()
    expect(office().checklists.map(row => row.status)).toEqual(['running', 'done'])
  })

  it('lets the named person decline, and the new person choose anew', () => {
    const id = start()
    const [first] = stepIds(id) as [number]
    signOnboardingStep(db, by(lea), first, image, tom, NOW)
    expect(errorCode(() => declineOnboardingStep(db, by(mia), first, NOW))).toBe('onboarding_step_not_found')
    declineOnboardingStep(db, by(tom), first, NOW)
    expect(myOnboarding(db, by(tom), TODAY).explained).toEqual([])
    expect(myOnboarding(db, by(lea), TODAY).own!.steps[0]).toMatchObject({ explainer: null, declinedBy: 'Tom Alt', newSignature: { name: 'Lea Neu' } })
    chooseOnboardingExplainer(db, by(lea), first, mia, NOW)
    expect(myOnboarding(db, by(lea), TODAY).own!.steps[0]).toMatchObject({ explainer: { id: mia, name: 'Mia Alt', gone: false }, declinedBy: null })
    expect(office().checklists[0]!.history.at(-1)).toMatchObject({ action: 'declined', by: 'Tom Alt', step: 'Rundgang' })
  })

  it('shows a named person who left or was deleted, to be chosen anew', () => {
    const id = start()
    const [first, second] = stepIds(id) as [number, number]
    signOnboardingStep(db, by(lea), first, image, tom, NOW)
    signOnboardingStep(db, by(lea), second, image, mia, NOW)
    signOnboardingStep(db, by(mia), second, image, null, NOW)
    db.update(employees).set({ leftOn: '2027-01-10' }).where(eq(employees.id, tom)).run()
    expect(myOnboarding(db, by(lea), TODAY).own!.steps[0]!.explainer).toEqual({ id: tom, name: 'Tom Alt', gone: true })
    expect(errorCode(() => signOnboardingStep(db, by(tom), first, image, null, NOW))).toBe('onboarding_step_not_found')
    chooseOnboardingExplainer(db, by(lea), first, mia, NOW)
    // The signature given stays with the name when the person is deleted.
    db.delete(employees).where(eq(employees.id, mia)).run()
    expect(office().checklists[0]!.steps.map(row => [row.explainer, row.explainerSignature?.name])).toEqual([[null, undefined], [null, 'Mia Alt'], [null, undefined]])
  })

  it('counts one per checklist, not per step', () => {
    const id = start()
    const ids = stepIds(id) as [number, number, number]
    expect(mySignRequestCount(db, lea, TODAY)).toEqual({ count: 1, overdue: 0 })
    for (const stepId of ids) signOnboardingStep(db, by(lea), stepId, image, tom, NOW)
    expect(myOnboardingCount(db, lea, TODAY)).toBe(0)
    expect(myOnboardingCount(db, tom, TODAY)).toBe(1)
    declineOnboardingStep(db, by(tom), ids[0], NOW)
    expect(myOnboardingCount(db, lea, TODAY)).toBe(1)
    expect(runningOnboardings(db, leitung, 1, TODAY)).toMatchObject([
      { checklistId: id, employeeName: 'Lea Neu', openForPerson: 1, progress: { done: 0, total: 3 }, waitingFor: [{ name: 'Tom Alt', count: 2 }] },
    ])
    stopOnboarding(db, leitung, 1, lea, id, 'Vertrag aufgelöst', NOW)
    expect([lea, tom].map(person => myOnboardingCount(db, person, TODAY))).toEqual([0, 0])
    expect(office().checklists[0]).toMatchObject({ status: 'stopped', stopReason: 'Vertrag aufgelöst' })
    expect(employeeRequiredDocuments(db, leitung, 1, lea, TODAY).some(row => row.name === 'Einarbeitung')).toBe(false)
  })

  it('marks steps „entfällt“ (and back), adds steps and is done when the last open one goes', () => {
    const id = start()
    const [first, second, third] = stepIds(id) as [number, number, number]
    expect(errorCode(() => skipOnboardingStep(db, leitung, 1, lea, id, first, '  ', NOW))).toBe('onboarding_reason_required')
    skipOnboardingStep(db, leitung, 1, lea, id, first, 'kennt das Haus', NOW)
    expect(errorCode(() => signOnboardingStep(db, by(lea), first, image, tom, NOW))).toBe('onboarding_step_done')
    unskipOnboardingStep(db, leitung, 1, lea, id, first, NOW)
    const added = addOnboardingStep(db, leitung, 1, lea, id, step(' Garten ', '1. Woche'), NOW)
    expect(stepIds(id)).toEqual([first, second, added, third])
    expect(office().checklists[0]!.steps[2]).toMatchObject({ text: 'Garten', added: true })
    for (const stepId of [first, second, added]) expect(skipOnboardingStep(db, leitung, 1, lea, id, stepId, 'x', NOW).completed).toBe(false)
    expect(skipOnboardingStep(db, leitung, 1, lea, id, third, 'x', NOW).completed).toBe(true)
    expect(office().checklists[0]!.status).toBe('done')
    expect(errorCode(() => addOnboardingStep(db, leitung, 1, lea, id, step('Zu spät'), NOW))).toBe('onboarding_closed')
  })

  it('takes a signature back with a reason that stays, and deletes only what nobody ever signed', () => {
    const id = start()
    const [first] = stepIds(id) as [number]
    signOnboardingStep(db, by(lea), first, image, tom, NOW)
    expect(errorCode(() => deleteOnboarding(db, leitung, 1, lea, id))).toBe('onboarding_has_signatures')
    expect(errorCode(() => removeOnboardingSignature(db, leitung, 1, lea, id, first, 'explainer', 'vertippt', NOW))).toBe('onboarding_signature_not_found')
    removeOnboardingSignature(db, leitung, 1, lea, id, first, 'new', 'vertippt', NOW)
    expect(office().checklists[0]!.history.at(-1)).toMatchObject({ action: 'signatureRemoved', by: 'leitung', step: 'Rundgang', detail: 'Lea Neu: vertippt' })
    expect(errorCode(() => deleteOnboarding(db, leitung, 1, lea, id))).toBe('onboarding_has_signatures')
    const other = start(mia)
    deleteOnboarding(db, leitung, 1, mia, other)
    expect(db.select().from(onboardingChecklists).all().map(row => row.id)).toEqual([id])
  })

  it('takes only a small PNG as signature', () => {
    const [first] = stepIds(start()) as [number]
    const code = (data: Buffer) => errorCode(() => signOnboardingStep(db, by(lea), first, data, tom, NOW))
    expect(code(Buffer.from('%PDF-1.7'))).toBe('onboarding_signature_invalid')
    expect(code(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]))).toBe('onboarding_signature_invalid')
    expect(code(signatureImage(1601, 10))).toBe('onboarding_signature_invalid')
    expect(code(Buffer.concat([image, Buffer.alloc(200 * 1024)]))).toBe('onboarding_signature_too_large')
    expect(db.select().from(onboardingSignatures).all()).toEqual([])
  })

  it('at the tablet shows only checklists of its facility', () => {
    const krippe = addFacility(db, 'Krippe')
    const [first] = stepIds(start()) as [number]
    chooseOnboardingExplainer(db, by(lea), first, tom, NOW)
    expect(myOnboarding(db, { employeeId: lea, facilityId: krippe }, TODAY)).toEqual({ own: null, explained: [] })
    expect(myOnboarding(db, { employeeId: tom, facilityId: krippe }, TODAY).explained).toEqual([])
    expect(errorCode(() => signOnboardingStep(db, { employeeId: lea, userId: null, facilityId: krippe }, first, image, tom, NOW))).toBe('onboarding_step_not_found')
  })

  it('starts with the new employee; a refused checklist refuses the creation', () => {
    const input = { name: 'Nora', shortName: 'No', weeklyMinutes: 2340, validFrom: '2027-02-01' }
    const id = createEmployee(db, leitung, 1, { ...input, onboardingTemplateId: template }, NOW)
    expect(office(id).checklists).toHaveLength(1)
    const count = db.select().from(employees).all().length
    expect(errorCode(() => createEmployee(db, leitung, 1, { ...input, onboardingTemplateId: 999 }, NOW))).toBe('onboarding_template_not_found')
    expect(db.select().from(employees).all()).toHaveLength(count)
    expect(office(createEmployee(db, leitung, 1, input, NOW)).checklists).toEqual([])
  })
})
