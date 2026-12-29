import { crc32 } from 'node:zlib'
import { eq, inArray } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import { employeeDocuments, employees, onboardingChecklists, onboardingSignatures, onboardingSteps, requiredDocumentTypes, users } from '../../server/db/schema'
import { createEmployee } from '../../server/services/employees'
import {
  addOnboardingStep, changeOnboardingStep, checkedSignatureImage, chooseOnboardingExplainer, declineOnboardingStep, deleteOnboarding, employeeOnboarding, myOnboarding, myOnboardingCount,
  removeOnboardingSignature, runningOnboardings, signOnboardingStep as signStep, skipOnboardingStep, startOnboarding, stopOnboarding, unskipOnboardingStep, updateOnboarding,
} from '../../server/services/onboarding'
import { createOnboardingTemplate, updateOnboardingTemplate } from '../../server/services/onboardingTemplates'
import { employeeRequiredDocuments } from '../../server/services/requiredDocuments'
import { onboardingSignatureRemovalSchema, onboardingSkipSchema } from '../../server/schemas'
import { fileOnboardingPdf } from '../../server/services/onboardingPdf'
import { mySignRequestCount, type Signer } from '../../server/services/signRequests'
import type { PermissionKey } from '../../shared/domain/permissions'
import type { SessionUser } from '../../shared/types/api'
import { addEmployee, addFacility, addUser, createTestDb, errorCode } from '../helpers/fixtures'
import { signatureImage } from '../helpers/signatureImage'

const step = (text: string, section = '', hint = '') => ({ section, text, hint })
/** Signs the step with the text it has now, as somebody who sees it. */
function signOnboardingStep(db: Db, signer: Signer, stepId: number, image: Buffer, explainerId: number | null, now: Date) {
  const { own, explained } = myOnboarding(db, signer, now.toISOString().slice(0, 10))
  const shown = [...(own?.steps ?? []), ...explained.flatMap(group => group.steps)].find(row => row.id === stepId)
  return signStep(db, signer, stepId, image, explainerId, shown?.fingerprint ?? '', now)
}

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
  const start = (employeeId = lea) => startOnboarding(db, leitung, 1, employeeId, { templateId: template }, NOW)
  const stepIds = (checklistId: number) => db.select().from(onboardingSteps).where(eq(onboardingSteps.checklistId, checklistId)).all()
    .sort((a, b) => a.sortOrder - b.sortOrder).map(row => row.id)
  const office = (employeeId = lea) => employeeOnboarding(db, leitung, 1, employeeId, TODAY)
  const limited = (keys: PermissionKey[]) => ({ id: leitung.id, permissions: new Set<PermissionKey>(keys) })

  beforeEach(() => {
    db = createTestDb()
    lea = addEmployee(db, 'Lea Neu')
    tom = addEmployee(db, 'Tom Alt')
    mia = addEmployee(db, 'Mia Alt')
    db.update(employees).set({ pinHash: 'scrypt$x' }).where(inArray(employees.id, [tom, mia])).run()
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
    expect(errorCode(() => startOnboarding(db, limited(['employees.view']), 1, lea, { templateId: template }, NOW))).toBe('forbidden')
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
      own: null, explained: [{ checklistId: id, employeeName: 'Lea Neu', remarks: false, steps: [{ id: first, kind: 'step', section: '1. Woche', text: 'Rundgang', hint: 'mit Garten', fingerprint: expect.any(String) }] }],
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
    // A new one can be started; the finished one stays.
    expect(office().templates).toHaveLength(1)
    start()
    expect(office().checklists.map(row => row.status)).toEqual(['running', 'done'])
    // … and cannot run beside it.
    expect(errorCode(() => removeOnboardingSignature(db, leitung, 1, lea, id, third, 'new', 'x', 'done', NOW))).toBe('onboarding_reopen_running')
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
    expect(myOnboarding(db, by(lea), TODAY).own!.steps[0]!.explainer).toEqual({ id: tom, name: 'Tom Alt', gone: true, noAccess: false })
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
    unskipOnboardingStep(db, leitung, 1, lea, id, first, 'done', NOW)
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
    expect(errorCode(() => removeOnboardingSignature(db, leitung, 1, lea, id, first, 'explainer', 'vertippt', 'done', NOW))).toBe('onboarding_signature_not_found')
    removeOnboardingSignature(db, leitung, 1, lea, id, first, 'new', 'vertippt', 'done', NOW)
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
    // Metadata of a picture (a text chunk behind the header) is not stored.
    const body = Buffer.from('tEXtAuthor\0Lea', 'latin1')
    const frame = Buffer.alloc(8)
    frame.writeUInt32BE(body.length - 4, 0)
    frame.writeUInt32BE(crc32(body), 4)
    const tagged = Buffer.concat([image.subarray(0, 33), frame.subarray(0, 4), body, frame.subarray(4), image.subarray(33)])
    expect(checkedSignatureImage(tagged).equals(image)).toBe(true)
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

  it('has a head from the record with the Pat*in and the Abschlussgespräch, and Anmerkungen the new person reads', () => {
    db.update(employees).set({ jobKey: 'other', jobOther: 'Fachkraft', employedSince: '2027-01-01', qualification: 'fachkraft' }).where(eq(employees.id, lea)).run()
    const id = startOnboarding(db, leitung, 1, lea, { templateId: template, mentorId: mia, closingTalkOn: '2027-03-01' }, NOW)
    const head = { groupName: null, position: 'Fachkraft', employedSince: '2027-01-01', mentor: { id: mia, name: 'Mia Alt', gone: false }, closingTalkOn: '2027-03-01' }
    expect(office().checklists[0]).toMatchObject({ head, intro: '', remarks: '' })
    // Without „Vertragsangaben ansehen“ no Eintrittsdatum.
    expect(employeeOnboarding(db, limited(['employees.view', 'employees.docs.required']), 1, lea, TODAY).checklists[0]!.head.employedSince).toBeNull()
    // The Pat*in is suggested first, then whoever was chosen last.
    expect(myOnboarding(db, by(lea), TODAY).own).toMatchObject({ head, lastExplainerId: mia, colleagues: [{ id: mia }, { id: tom }] })
    signOnboardingStep(db, by(lea), stepIds(id)[0]!, image, tom, NOW)
    expect(myOnboarding(db, by(lea), TODAY).own!.lastExplainerId).toBe(tom)

    updateOnboarding(db, leitung, 1, lea, id, { remarks: ' Tablet folgt\r\nim März ' }, NOW)
    updateOnboarding(db, leitung, 1, lea, id, { mentorId: tom }, NOW)
    updateOnboarding(db, leitung, 1, lea, id, { mentorId: tom, closingTalkOn: '2027-03-01' }, NOW)
    expect(myOnboarding(db, by(lea), TODAY).own).toMatchObject({ remarks: 'Tablet folgt\nim März', head: { mentor: { id: tom }, closingTalkOn: '2027-03-01' } })
    expect(office().checklists[0]!.history.map(line => [line.action, line.detail])).toEqual([['started', ''], ['remarksChanged', ''], ['headChanged', 'Pat*in: Tom Alt, Abschlussgespräch: 01.03.2027']])
    expect(errorCode(() => updateOnboarding(db, leitung, 1, lea, id, { mentorId: lea }, NOW))).toBe('onboarding_explainer_invalid')
    expect(errorCode(() => updateOnboarding(db, leitung, 1, lea, id, { remarks: 'x'.repeat(4001) }, NOW))).toBe('onboarding_text_too_long')
    expect(errorCode(() => updateOnboarding(db, limited(['employees.view']), 1, lea, id, { remarks: '' }, NOW))).toBe('forbidden')
    // The Pat*in sees nothing of the list by that.
    expect(myOnboarding(db, by(mia), TODAY)).toEqual({ own: null, explained: [] })
  })

  it('lets the Leitung change the text of a step only while nobody has signed it', () => {
    const id = start()
    const [first, second] = stepIds(id)
    changeOnboardingStep(db, leitung, 1, lea, id, first!, { text: ' Rundgang  im Haus ', hint: '' }, NOW)
    expect(office().checklists[0]!.steps[0]).toMatchObject({ text: 'Rundgang im Haus', hint: '', section: '1. Woche' })
    expect(office().checklists[0]!.history.at(-1)).toMatchObject({ action: 'stepChanged', step: 'Rundgang im Haus', detail: 'vorher: Rundgang – mit Garten', by: 'leitung' })
    signOnboardingStep(db, by(lea), first!, image, tom, NOW)
    const change = (step: number) => errorCode(() => changeOnboardingStep(db, leitung, 1, lea, id, step, { text: 'Anders', hint: '' }, NOW))
    expect(change(first!)).toBe('onboarding_step_signed')
    skipOnboardingStep(db, leitung, 1, lea, id, second!, 'kennt sie', NOW)
    expect(change(second!)).toBe('onboarding_step_signed')
    removeOnboardingSignature(db, leitung, 1, lea, id, first!, 'new', 'falscher Schritt', 'done', NOW)
    changeOnboardingStep(db, leitung, 1, lea, id, first!, { text: 'Garten', hint: '' }, NOW)
    expect(errorCode(() => changeOnboardingStep(db, leitung, 1, lea, id, first!, { text: ' ', hint: '' }, NOW))).toBe('onboarding_steps_required')
    expect(errorCode(() => changeOnboardingStep(db, limited(['employees.view']), 1, lea, id, first!, { text: 'x', hint: '' }, NOW))).toBe('forbidden')
  })

  it('ends with the Bestätigung: signable last, by the Pat*in or the Leitung, and it closes what is above it', () => {
    updateOnboardingTemplate(db, leitung, 1, template, { name: 'Fachkräfte', steps: [step('Rundgang'), step('Notfallplan')], requiredTypeId: null, active: true, confirmation: 'Alles besprochen.' })
    const chef = addEmployee(db, 'Chris Chef')
    addUser(db, 'chef', 'admin', chef)
    const id = startOnboarding(db, leitung, 1, lea, { templateId: template, mentorId: mia }, NOW)
    const [first, second, last] = stepIds(id)
    const own = () => myOnboarding(db, by(lea), TODAY).own!
    expect(own().steps.at(-1)).toMatchObject({ kind: 'confirmation', text: 'Alles besprochen.', locked: true })
    expect(own().confirmers.map(person => person.name)).toEqual(['Mia Alt', 'Chris Chef'])
    expect(errorCode(() => signOnboardingStep(db, by(lea), last!, image, mia, NOW))).toBe('onboarding_confirmation_locked')
    signOnboardingStep(db, by(lea), first!, image, tom, NOW)
    signOnboardingStep(db, by(lea), second!, image, tom, NOW)
    // Nothing waits for Lea while Tom has not signed.
    expect(myOnboardingCount(db, lea, TODAY)).toBe(0)
    expect(runningOnboardings(db, leitung, 1, TODAY)[0]).toMatchObject({ openForPerson: 0, waitingFor: [{ name: 'Tom Alt', count: 2 }], progress: { done: 0, total: 3 } })
    signOnboardingStep(db, by(tom), first!, image, null, NOW)
    expect(signOnboardingStep(db, by(tom), second!, image, null, NOW).completed).toBe(false)
    expect(myOnboardingCount(db, lea, TODAY)).toBe(1)
    // A step added now comes before the Bestätigung and locks it again.
    const added = addOnboardingStep(db, leitung, 1, lea, id, step('Kasse'), NOW)
    expect(stepIds(id)).toEqual([first, second, added, last])
    expect(own().steps.at(-1)!.locked).toBe(true)
    skipOnboardingStep(db, leitung, 1, lea, id, added, 'nicht nötig', NOW)
    expect(errorCode(() => signOnboardingStep(db, by(lea), last!, image, tom, NOW))).toBe('onboarding_explainer_invalid')
    signOnboardingStep(db, by(lea), last!, image, chef, NOW)
    // Signed once, nothing above it is opened again.
    for (const work of [
      () => unskipOnboardingStep(db, leitung, 1, lea, id, added, 'done', NOW), () => addOnboardingStep(db, leitung, 1, lea, id, step('Neu'), NOW),
      () => removeOnboardingSignature(db, leitung, 1, lea, id, first!, 'new', 'Versehen', 'done', NOW),
      () => updateOnboarding(db, leitung, 1, lea, id, { remarks: 'Nachtrag' }, NOW), () => updateOnboarding(db, leitung, 1, lea, id, { mentorId: tom }, NOW),
    ]) expect(errorCode(work)).toBe('onboarding_confirmed')
    expect(myOnboarding(db, by(chef), TODAY).explained).toEqual([{ checklistId: id, employeeName: 'Lea Neu', remarks: false, steps: [{ id: last, kind: 'confirmation', section: '', text: 'Alles besprochen.', hint: '', fingerprint: expect.any(String) }] }])
    expect(signOnboardingStep(db, by(chef), last!, image, null, NOW).completed).toBe(true)
    expect(office().checklists[0]).toMatchObject({ status: 'done', progress: { done: 4, total: 4 } })
    // Finished: the signature under the Bestätigung first, then the steps above it.
    expect(errorCode(() => removeOnboardingSignature(db, leitung, 1, lea, id, first!, 'new', 'Versehen', 'done', NOW))).toBe('onboarding_confirmed')
    expect(removeOnboardingSignature(db, leitung, 1, lea, id, last!, 'explainer', 'Versehen', 'done', NOW)).toEqual({ checklistId: id, completed: false, reopened: true, pdfDeleted: false })
    removeOnboardingSignature(db, leitung, 1, lea, id, last!, 'new', 'Versehen', 'done', NOW)
    expect(removeOnboardingSignature(db, leitung, 1, lea, id, first!, 'new', 'Versehen', 'done', NOW).reopened).toBe(false)
    expect(own().steps.at(-1)!.locked).toBe(true)
  })

  it('opens a finished checklist again when the last signature or „entfällt“ is taken back', () => {
    const id = start()
    const [first, second, third] = stepIds(id) as [number, number, number]
    signOnboardingStep(db, by(lea), first, image, tom, NOW)
    signOnboardingStep(db, by(tom), first, image, null, NOW)
    signOnboardingStep(db, by(lea), second, image, tom, NOW)
    skipOnboardingStep(db, leitung, 1, lea, id, second, 'kennt sie', NOW)
    skipOnboardingStep(db, leitung, 1, lea, id, third, 'x', NOW)
    expect(office().checklists[0]).toMatchObject({ status: 'done', deletable: false })
    expect(errorCode(() => removeOnboardingSignature(db, limited(['employees.view']), 1, lea, id, first, 'new', 'x', 'done', NOW))).toBe('forbidden')
    expect(errorCode(() => updateOnboarding(db, leitung, 1, lea, id, { remarks: 'x' }, NOW))).toBe('onboarding_closed')
    // Refused, nothing is opened.
    expect(errorCode(() => removeOnboardingSignature(db, leitung, 1, lea, id, third, 'new', 'x', 'done', NOW))).toBe('onboarding_signature_not_found')
    expect(unskipOnboardingStep(db, leitung, 1, lea, id, first, 'done', NOW).reopened).toBe(false)
    expect(office().checklists[0]!.status).toBe('done')

    expect(removeOnboardingSignature(db, leitung, 1, lea, id, first, 'explainer', 'war Mia', 'done', later(1))).toEqual({ checklistId: id, completed: false, reopened: true, pdfDeleted: false })
    expect(office().checklists[0]).toMatchObject({ status: 'running', finishedAt: null, documentId: null, progress: { done: 2, total: 3 } })
    expect(office().checklists[0]!.history.slice(-3).map(line => [line.action, line.by])).toEqual([['completed', ''], ['reopened', 'leitung'], ['signatureRemoved', 'leitung']])
    expect(myOnboarding(db, by(tom), TODAY).explained[0]!.steps.map(row => row.id)).toEqual([first])
    expect(signOnboardingStep(db, by(tom), first, image, null, later(2)).completed).toBe(true)
    // A signature at a step that is „entfällt“ anyway: finished again at once, for a new PDF.
    expect(removeOnboardingSignature(db, leitung, 1, lea, id, second, 'new', 'Versehen', 'done', later(3))).toEqual({ checklistId: id, completed: true, reopened: true, pdfDeleted: false })
    expect(office().checklists[0]).toMatchObject({ status: 'done', finishedAt: later(3).toISOString() })
    // Nobody could finish it again once the person has left; a stopped one stays closed.
    db.update(employees).set({ leftOn: '2027-01-10' }).where(eq(employees.id, lea)).run()
    expect(errorCode(() => unskipOnboardingStep(db, leitung, 1, lea, id, third, 'done', NOW))).toBe('onboarding_reopen_left')
    const other = start(mia)
    skipOnboardingStep(db, leitung, 1, mia, other, stepIds(other)[0]!, 'x', NOW)
    stopOnboarding(db, leitung, 1, mia, other, 'x', NOW)
    expect(errorCode(() => unskipOnboardingStep(db, leitung, 1, mia, other, stepIds(other)[0]!, 'done', NOW))).toBe('onboarding_closed')
  })

  it('keeps a checklist finished only by „entfällt“', () => {
    const id = start()
    for (const stepId of stepIds(id)) skipOnboardingStep(db, leitung, 1, lea, id, stepId, 'x', NOW)
    expect(office().checklists[0]).toMatchObject({ status: 'done', deletable: false })
    expect(errorCode(() => deleteOnboarding(db, leitung, 1, lea, id))).toBe('onboarding_done_kept')
    unskipOnboardingStep(db, leitung, 1, lea, id, stepIds(id)[0]!, 'done', NOW)
    deleteOnboarding(db, leitung, 1, lea, id)
    expect(office().checklists).toEqual([])
  })

  it('takes a signature only under the text that was shown', () => {
    updateOnboardingTemplate(db, leitung, 1, template, { name: 'Fachkräfte', steps: [step('Rundgang', '1. Woche')], requiredTypeId: null, active: true, confirmation: 'Alles besprochen.' })
    const id = startOnboarding(db, leitung, 1, lea, { templateId: template, mentorId: tom }, NOW)
    const [first, last] = stepIds(id) as [number, number]
    const own = () => myOnboarding(db, by(lea), TODAY).own!.steps
    const sign = (person: number, stepId: number, explainer: number | null, fingerprint: string) => errorCode(() => signStep(db, by(person), stepId, image, explainer, fingerprint, NOW))
    const seen = own().map(row => row.fingerprint)
    // The text, and also only the hint.
    changeOnboardingStep(db, leitung, 1, lea, id, first, { text: 'Rundgang', hint: 'mit Keller' }, NOW)
    changeOnboardingStep(db, leitung, 1, lea, id, last, { text: 'Alles erklärt.', hint: '' }, NOW)
    expect(sign(lea, first, tom, seen[0]!)).toBe('onboarding_text_changed')
    expect(sign(lea, first, tom, '')).toBe('onboarding_text_changed')
    expect(own()[0]).toMatchObject({ explainer: null, newSignature: null })
    // Who explained signs first, under a text they saw before the change.
    chooseOnboardingExplainer(db, by(lea), first, tom, NOW)
    const shown = myOnboarding(db, by(tom), TODAY).explained[0]!.steps[0]!
    expect(shown).toMatchObject({ hint: 'mit Keller', fingerprint: own()[0]!.fingerprint })
    changeOnboardingStep(db, leitung, 1, lea, id, first, { text: 'Rundgang mit Keller', hint: '' }, NOW)
    expect(sign(tom, first, null, shown.fingerprint)).toBe('onboarding_text_changed')
    for (const person of [tom, lea]) expect(sign(person, first, null, own()[0]!.fingerprint)).toBeNull()
    expect(sign(lea, last, tom, seen[1]!)).toBe('onboarding_text_changed')
    expect(sign(lea, last, tom, own()[1]!.fingerprint)).toBeNull()
  })

  it('names who has neither an account that works nor a PIN, and does not suggest them', () => {
    db.update(employees).set({ pinHash: null }).where(eq(employees.id, tom)).run()
    const id = startOnboarding(db, leitung, 1, lea, { templateId: template, mentorId: tom }, NOW)
    const own = () => myOnboarding(db, by(lea), TODAY).own!
    expect(own().colleagues).toEqual([{ id: tom, name: 'Tom Alt', noAccess: true }, { id: mia, name: 'Mia Alt', noAccess: false }])
    expect(own().lastExplainerId).toBeNull()
    expect(office().colleagues.filter(person => person.noAccess).map(person => person.id)).toEqual([tom])
    signOnboardingStep(db, by(lea), stepIds(id)[0]!, image, tom, NOW)
    expect(own().steps[0]!.explainer).toEqual({ id: tom, name: 'Tom Alt', gone: false, noAccess: true })
    expect(runningOnboardings(db, leitung, 1, TODAY)[0]).toMatchObject({ noAccess: true, waitingFor: [{ name: 'Tom Alt', count: 1, noAccess: true }] })
    const account = addUser(db, 'tom', 'observer', tom)
    addUser(db, 'lea', 'observer', lea)
    expect(own().steps[0]!.explainer!.noAccess).toBe(false)
    expect(office().noAccess).toBe(false)
    // A deactivated account is none.
    db.update(users).set({ active: false }).run()
    expect(own().steps[0]!.explainer!.noAccess).toBe(true)
    expect(office().noAccess).toBe(true)
    expect(account.id).toBeGreaterThan(0)
  })

  it('offers everybody at the Bestätigung while the Ansprechperson is the only choice and cannot sign', () => {
    updateOnboardingTemplate(db, leitung, 1, template, { name: 'Fachkräfte', steps: [step('Rundgang')], requiredTypeId: null, active: true, confirmation: 'Alles besprochen.' })
    startOnboarding(db, leitung, 1, lea, { templateId: template, mentorId: tom }, NOW)
    const confirmers = () => myOnboarding(db, by(lea), TODAY).own!.confirmers.map(person => person.id)
    expect(confirmers()).toEqual([tom])
    db.update(employees).set({ pinHash: null }).where(eq(employees.id, tom)).run()
    expect(confirmers()).toEqual([tom, mia])
  })

  it('lists a finished checklist in the overview until its PDF was filed once', async () => {
    const id = start()
    for (const stepId of stepIds(id)) skipOnboardingStep(db, leitung, 1, lea, id, stepId, 'x', NOW)
    expect(runningOnboardings(db, leitung, 1, TODAY)).toMatchObject([{ checklistId: id, pdfMissing: true, openForPerson: 0, waitingFor: [] }])
    const document = async () => fileOnboardingPdf(db, id, async () => Buffer.from('%PDF-1.7'), null, NOW)
    db.delete(employeeDocuments).where(eq(employeeDocuments.id, await document())).run()
    // Filed once and deleted on purpose: only the record still offers it.
    expect(office().checklists[0]).toMatchObject({ status: 'done', documentId: null })
    expect(runningOnboardings(db, leitung, 1, TODAY)).toEqual([])
    // Finished anew: that one is due.
    const third = stepIds(id)[2]!
    expect(unskipOnboardingStep(db, leitung, 1, lea, id, third, 'done', NOW)).toMatchObject({ reopened: true, pdfDeleted: false })
    skipOnboardingStep(db, leitung, 1, lea, id, third, 'x', NOW)
    expect(runningOnboardings(db, leitung, 1, TODAY)).toMatchObject([{ checklistId: id, pdfMissing: true }])
    await document()
    expect(runningOnboardings(db, leitung, 1, TODAY)).toEqual([])
    expect(office().checklists[0]!.history.map(line => line.action).filter(action => ['completed', 'pdfFiled', 'reopened'].includes(action)))
      .toEqual(['completed', 'pdfFiled', 'reopened', 'completed', 'pdfFiled'])
  })

  it('takes the signature of the new person at the Bestätigung only below the Anmerkungen they saw', () => {
    updateOnboardingTemplate(db, leitung, 1, template, { name: 'Fachkräfte', steps: [step('Rundgang')], requiredTypeId: null, active: true, confirmation: 'Alles besprochen.' })
    const id = startOnboarding(db, leitung, 1, lea, { templateId: template, mentorId: tom }, NOW)
    const [first, last] = stepIds(id) as [number, number]
    signOnboardingStep(db, by(lea), first, image, tom, NOW)
    const own = () => myOnboarding(db, by(lea), TODAY).own!.steps.map(row => row.fingerprint)
    const toms = () => myOnboarding(db, by(tom), TODAY).explained[0]!
    const seen = own()
    updateOnboarding(db, leitung, 1, lea, id, { remarks: 'Tablet folgt' }, NOW)
    expect(own()[0]).toBe(seen[0])
    expect(toms().remarks).toBe(false)
    signOnboardingStep(db, by(tom), first, image, null, NOW)
    expect(errorCode(() => signStep(db, by(lea), last, image, tom, seen[1]!, NOW))).toBe('onboarding_text_changed')
    chooseOnboardingExplainer(db, by(lea), last, tom, NOW)
    // Whoever explained learns only that there are some; a change of them does not concern that signature.
    expect(toms()).toMatchObject({ remarks: true, steps: [{ id: last, fingerprint: seen[1] }] })
    expect(JSON.stringify(toms())).not.toContain('Tablet')
    updateOnboarding(db, leitung, 1, lea, id, { remarks: 'Tablet kam' }, NOW)
    signStep(db, by(tom), last, image, null, seen[1]!, NOW)
    expect(signStep(db, by(lea), last, image, null, own()[1]!, NOW).completed).toBe(true)
  })

  it('does not open a finished checklist from a page that still showed it running', () => {
    const id = start()
    const [first] = stepIds(id) as [number]
    signOnboardingStep(db, by(lea), first, image, tom, NOW)
    for (const stepId of stepIds(id)) skipOnboardingStep(db, leitung, 1, lea, id, stepId, 'x', NOW)
    expect(errorCode(() => unskipOnboardingStep(db, leitung, 1, lea, id, first, 'running', NOW))).toBe('onboarding_finished_meanwhile')
    expect(errorCode(() => removeOnboardingSignature(db, leitung, 1, lea, id, first, 'new', 'x', 'running', NOW))).toBe('onboarding_finished_meanwhile')
    expect(office().checklists[0]!.status).toBe('done')
    // A page that does not say what it showed counts as one that showed it running.
    expect(onboardingSkipSchema.parse({ reason: null }).status).toBe('running')
    expect(onboardingSignatureRemovalSchema.parse({ role: 'new', reason: 'x' }).status).toBe('running')
  })
})
