import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { overviewColumns } from '../../app/utils/childrenOverview'
import { consentValueText } from '../../app/utils/consentSettings'
import { NO_PARENTS, PARENTS_CHOICE_KEYS, parentsText, shownParents } from '../../shared/domain/childConsents'
import type { ChildrenOverviewRowDto, ConsentQuestionDto } from '../../shared/types/api'

// „Mama / Papa auswählen“: how a ja with the parents ticked reads everywhere the answer is shown.

const question = (id: number, parentsChoice: boolean): ConsentQuestionDto => ({
  id, text: `Frage ${id}`, short: `F${id}`, area: 'Messenger', sortOrder: id, hidden: false, builtinKey: null, parentsChoice,
})

const row = (values: Partial<ChildrenOverviewRowDto>): ChildrenOverviewRowDto => ({
  id: 1, lastName: 'Muster', firstName: 'Mia', groupId: null, birthDate: '2022-03-15', address: '', school: '', consents: {},
  consentParents: {}, measlesProof: null, measlesProofDate: null, infectionBriefingDate: null, allergies: '',
  pediatricianName: '', pediatricianPhone: '', medications: '', contacts: [], meetings: [], forms: [], ...values,
})

describe('Mama / Papa texts', () => {
  it('names the ticked parents, Mama first', () => {
    expect(parentsText({ mother: true, father: true })).toBe('Mama, Papa')
    expect(parentsText({ mother: true, father: false })).toBe('Mama')
    expect(parentsText({ mother: false, father: true })).toBe('Papa')
    expect(parentsText(NO_PARENTS)).toBe('')
    expect(parentsText(null)).toBe('')
    expect(parentsText(undefined)).toBe('')
  })

  it('shows them only behind a ja of a question with the switch on and at least one ticked', () => {
    const both = { mother: true, father: true }
    expect(shownParents({ parentsChoice: true }, true, both)).toEqual(both)
    expect(shownParents({ parentsChoice: false }, true, both)).toBeNull()
    expect(shownParents({ parentsChoice: true }, false, both)).toBeNull()
    expect(shownParents({ parentsChoice: true }, null, both)).toBeNull()
    expect(shownParents({ parentsChoice: true }, true, NO_PARENTS)).toBeNull()
    expect(shownParents({ parentsChoice: true }, true, undefined)).toBeNull()
  })

  it('writes the answer as „ja (Mama, Papa)“, „ja (Mama)“, „ja (Papa)“ or just „ja“', () => {
    expect(consentValueText(true, { mother: true, father: true })).toBe('ja (Mama, Papa)')
    expect(consentValueText(true, { mother: true, father: false })).toBe('ja (Mama)')
    expect(consentValueText(true, { mother: false, father: true })).toBe('ja (Papa)')
    expect(consentValueText(true, NO_PARENTS)).toBe('ja')
    expect(consentValueText(true)).toBe('ja')
    expect(consentValueText(false, { mother: true, father: true })).toBe('nein')
    expect(consentValueText(null)).toBe('offen')
  })

  it('starts with the two WhatsApp questions', () => {
    expect([...PARENTS_CHOICE_KEYS]).toEqual(['whatsappContact', 'whatsappPhotos'])
  })
})

describe('the overview column of a question with Mama / Papa', () => {
  const asked = question(7, true)
  const plain = question(8, false)
  const context = { questions: [asked, plain], groups: [] }
  const cells = (child: ChildrenOverviewRowDto) =>
    overviewColumns([{ type: 'consent', questionId: 7 }, { type: 'consent', questionId: 8 }], [child], context).map(column => column.cell(child))

  it('writes the ticked parents behind the ✓, nothing behind ✗, – or a question without the switch', () => {
    expect(cells(row({ consents: { 7: true, 8: true }, consentParents: { 7: { mother: true, father: true }, 8: { mother: true, father: false } } })))
      .toEqual([{ kind: 'tri', value: true, date: 'Mama, Papa' }, { kind: 'tri', value: true, date: '' }])
    expect(cells(row({ consents: { 7: true }, consentParents: { 7: { mother: false, father: true } } }))[0])
      .toEqual({ kind: 'tri', value: true, date: 'Papa' })
    expect(cells(row({ consents: { 7: true } }))[0]).toEqual({ kind: 'tri', value: true, date: '' })
    expect(cells(row({ consents: { 7: false } }))[0]).toEqual({ kind: 'tri', value: false, date: '' })
    expect(cells(row({}))[0]).toEqual({ kind: 'tri', value: null, date: '' })
  })
})

describe('the docs on Mama / Papa', () => {
  const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8').replace(/\s+/g, ' ')

  it('BETRIEB.md names the switch, the defaults, the display, the history, switching off and the check after the update', () => {
    const doc = read('docs/BETRIEB.md')
    for (const text of [
      '**„Mama / Papa“ hinter „ja“.**', '**„Mama / Papa auswählen“**', '**„Kontaktaufnahme über WhatsApp“**',
      '**„Fotos über WhatsApp versenden“**', '**„ja (Mama, Papa)“**', '„ja (Mama) → ja (Mama, Papa)“',
      '**Schaltet die Einrichtung den Schalter aus,**', '**Hat die Einrichtung eine WhatsApp-Frage anders formuliert**',
      'Migration `0184_consent_parents`',
    ]) expect(doc, text).toContain(text)
  })

  it('the handbook explains the boxes and where the switch is', () => {
    const chapter = read('content/handbuch/05-kinder.md')
    for (const text of [
      '**Mama / Papa:**', '„ja (Mama, Papa)“', '**Mehr → Einstellungen → Kinder → Einwilligungen & Erlaubnisse**',
      '**„Mama / Papa auswählen“**',
    ]) expect(chapter, text).toContain(text)
  })
})
