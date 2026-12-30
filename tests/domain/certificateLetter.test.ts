import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { LetterLayout } from '../../shared/domain/careFees'
import {
  CERTIFICATE_LETTER, CERTIFICATE_OCCASIONS, CERTIFICATE_PLACEHOLDERS, certificateContext, certificateValues, exampleCertificateFields,
  mayRequestCertificate, type CertificateLetterFields, type CertificateOccasion,
} from '../../shared/domain/certificateLetter'
import {
  addIndex, addLetterEntry, CARE_FEE_LETTER, editLetterEntry, expandLetterText, finalLetter, isOriginalTemplate, letterLineGap, letterTemplateProblem,
  letterViews, originalLetterTemplate, startLetterEntries, type LetterTemplateLine,
} from '../../shared/domain/letterTexts'
import { de } from '../../app/locales/de'
import { searchSettings } from '../../app/utils/settingsAreas'

const LAYOUT: LetterLayout = { headLines: [], senderLine: 'Kita Sonne', footLines: ['IBAN DE00'], margins: { top: 50, bottom: 40, left: 25, right: 20 } }
const FIELDS: CertificateLetterFields = {
  occasion: 'new', name: 'Kim Beispiel', birthDate: '1990-02-01', address: 'Hauptstr. 1, 12345 Musterstadt', job: 'Erzieher/in', facility: 'Kita Sonne',
  place: 'Musterstadt', letterDate: '2026-12-30', signer: 'Anna Leitung',
}
const at = (fields: Partial<CertificateLetterFields> = {}) => certificateContext({ ...FIELDS, ...fields }, LAYOUT)
const start = () => startLetterEntries(originalLetterTemplate(CERTIFICATE_LETTER), CERTIFICATE_LETTER)
const letter = (fields: Partial<CertificateLetterFields> = {}) => finalLetter(start(), at(fields))
const texts = (fields: Partial<CertificateLetterFields> = {}) => letter(fields).lines.map(line => line.text)
const textOf = (kind: string, fields: Partial<CertificateLetterFields> = {}) => letter(fields).lines.find(line => line.kind === kind)?.text

const APPLY = 'Bitte beantragen Sie es mit diesem Schreiben bei Ihrer Meldebehörde (Bürgeramt) oder online beim Bundesamt für Justiz. Bitte zeigen Sie es uns danach.'
const CONFIRM = 'Wir bestätigen, dass die Voraussetzungen des § 30a Abs. 1 BZRG vorliegen. Das Führungszeugnis wird nach § 72a SGB VIII für eine '
  + 'Tätigkeit in unserer Einrichtung Kita Sonne benötigt, bei der Minderjährige beaufsichtigt, betreut, erzogen oder ausgebildet werden.'

describe('the original text of „Führungszeugnis anfordern“', () => {
  it.each<[CertificateOccasion, string, string]>([
    ['new', 'Sie sollen in unserer Einrichtung Kita Sonne als Erzieher/in neu eingestellt werden. Dafür benötigen wir von Ihnen ein erweitertes Führungszeugnis.', 'Anlass: Neueinstellung als Erzieher/in'],
    ['renewal', 'Sie sind in unserer Einrichtung Kita Sonne als Erzieher/in tätig. Dafür benötigen wir von Ihnen ein neues erweitertes Führungszeugnis.', 'Anlass: Erneuerung bei bestehender Tätigkeit als Erzieher/in'],
    ['internship', 'Sie möchten in unserer Einrichtung Kita Sonne ein Praktikum machen. Dafür benötigen wir von Ihnen ein erweitertes Führungszeugnis.', 'Anlass: Praktikum als Erzieher/in'],
    ['volunteer', 'Sie möchten in unserer Einrichtung Kita Sonne ehrenamtlich als Erzieher/in mitarbeiten. Dafür benötigen wir von Ihnen ein erweitertes Führungszeugnis.', 'Anlass: ehrenamtliche Tätigkeit als Erzieher/in'],
  ])('words the letter for „%s“', (occasion, sentence, purpose) => {
    expect(letter({ occasion }).addressLines).toEqual(['Kim Beispiel', 'Hauptstr. 1', '12345 Musterstadt'])
    expect(texts({ occasion })).toEqual([
      'Erweitertes Führungszeugnis nach § 30a BZRG', 'Guten Tag Kim Beispiel,', sentence, APPLY,
      'Bestätigung nach § 30a Abs. 2 BZRG', 'Kim Beispiel (geboren am 01.02.1990)', purpose, CONFIRM,
      'Musterstadt, den 30.12.2026', 'Mit freundlichen Grüßen', 'Unterschrift und Stempel', 'Anna Leitung',
    ])
  })

  it('leaves no gap and no odd line for empty values', () => {
    const empty = { name: '', birthDate: '', address: '', job: '', facility: '', place: '', letterDate: '', signer: '' }
    for (const occasion of CERTIFICATE_OCCASIONS) {
      const result = letter({ occasion, ...empty })
      expect(result.addressLines).toEqual([])
      for (const { text } of result.lines) expect(text, text).not.toMatch(/ {2}|\[|\]|\(\)| [,.]|undefined|: ?$| als\b| den ?$/)
    }
    expect(texts({ occasion: 'new', ...empty })).toEqual([
      'Erweitertes Führungszeugnis nach § 30a BZRG', 'Guten Tag,',
      'Sie sollen in unserer Einrichtung neu eingestellt werden. Dafür benötigen wir von Ihnen ein erweitertes Führungszeugnis.', APPLY,
      'Bestätigung nach § 30a Abs. 2 BZRG', 'Anlass: Neueinstellung', CONFIRM.replace(' Kita Sonne', ''),
      'Ort, Datum', 'Mit freundlichen Grüßen', 'Unterschrift und Stempel',
    ])
    expect(textOf('person', { birthDate: '' })).toBe('Kim Beispiel')
    expect(textOf('dateLine', { place: '' })).toBe('Den 30.12.2026')
  })

  it('prints the place and date, or a line to write them on', () => {
    expect([textOf('dateLine'), textOf('dateBlank')]).toEqual(['Musterstadt, den 30.12.2026', undefined])
    expect([textOf('dateLine', { letterDate: '' }), textOf('dateBlank', { letterDate: '' })]).toEqual([undefined, 'Ort, Datum'])
  })

  it('says nothing about fees, deadlines, an employment or a Belegart, and names both laws', () => {
    const all = CERTIFICATE_LETTER.original.map(line => line.text).join('\n')
    expect(all).not.toMatch(/Gebühr|kostenlos|kostenfrei|€|Frist|Wochen|Arbeitsverh|Arbeitsvertrag|Belegart|für Behörden|Herr|Frau/)
    for (const law of ['§ 30a Abs. 1 BZRG', '§ 30a Abs. 2 BZRG', '§ 72a SGB VIII']) expect(all).toContain(law)
  })

  it('is valid, named in the settings and its own text (the Bescheinigung’s kinds and placeholders are refused)', () => {
    const original = originalLetterTemplate(CERTIFICATE_LETTER)
    expect(letterTemplateProblem(original, CERTIFICATE_LETTER)).toBeNull()
    expect(isOriginalTemplate(original, CERTIFICATE_LETTER)).toBe(true)
    expect(isOriginalTemplate(original)).toBe(false)
    for (const line of original) expect(de.careFees.texts.kinds[line.kind]).toBeTruthy()
    expect(letterTemplateProblem([{ kind: 'amount', text: 'x' }], CERTIFICATE_LETTER)).toEqual({ code: 'letter_texts_invalid' })
    expect(letterTemplateProblem([{ kind: 'text', text: '[Jahr]' }], CERTIFICATE_LETTER)).toEqual({ code: 'letter_placeholder_unknown', name: 'Jahr', kind: 'text' })
    const own: LetterTemplateLine[] = [{ kind: 'confirm', text: 'x' }]
    expect(letterTemplateProblem(own, CARE_FEE_LETTER)).toEqual({ code: 'letter_texts_invalid' })
  })
})

describe('the placeholders', () => {
  it('has a value for each, inserted once', () => {
    const values = certificateValues(FIELDS)
    expect(Object.keys(values).sort()).toEqual([...CERTIFICATE_PLACEHOLDERS].sort())
    expect(expandLetterText('[Adresse in einer Zeile]; [Geburtsdatum]; [Tätigkeit]', values)).toBe('Hauptstr. 1, 12345 Musterstadt; 01.02.1990; Erzieher/in')
    expect(textOf('salutation', { name: '[Ort]' })).toBe('Guten Tag [Ort],')
  })

  it('takes a date that is not one as empty', () => {
    expect(certificateValues({ ...FIELDS, birthDate: '1990-02-31' })['Geburtsdatum in Klammern']).toBe('')
  })
})

describe('the texts of one letter', () => {
  it('never prints the sentence of another occasion, even one changed by hand', () => {
    const edited = editLetterEntry(start(), 'occasionNew', 'Sie fangen bei uns an.', at())
    expect(finalLetter(edited, at()).lines.map(line => line.text)).toContain('Sie fangen bei uns an.')
    const volunteer = finalLetter(edited, at({ occasion: 'volunteer' })).lines.filter(line => line.kind.startsWith('occasion'))
    expect(volunteer.map(line => line.kind)).toEqual(['occasionVolunteer'])
    // Back again: the text is still there.
    expect(finalLetter(edited, at()).lines.map(line => line.text)).toContain('Sie fangen bei uns an.')
  })

  it('asks to check a text changed by hand once a field changes', () => {
    const edited = editLetterEntry(start(), 'apply', 'Bitte bald beantragen.', at())
    const outdated = (fields: Partial<CertificateLetterFields>) => letterViews(edited, at(fields)).filter(view => view.outdated).map(view => view.entry.id)
    expect(outdated({})).toEqual([])
    for (const change of [{ occasion: 'renewal' as const }, { name: 'Anders' }, { job: '' }, { birthDate: '' }]) expect(outdated(change)).toEqual(['apply'])
  })

  it('adds a paragraph (e.g. about fees) above the confirmation', () => {
    const { entries, id } = addLetterEntry(start(), at())
    const kinds = entries.map(entry => entry.kind)
    expect(kinds.indexOf('text')).toBe(kinds.indexOf('confirmTitle') - 1)
    expect(finalLetter(editLetterEntry(entries, id, 'Die Gebühr zahlen wir.', at()), at()).lines.map(line => line.text)).toContain('Die Gebühr zahlen wir.')
    expect(addIndex(originalLetterTemplate().map(line => line.kind))).toBe(originalLetterTemplate().findIndex(line => line.kind === 'dateLine'))
  })

  it('keeps the confirmation together and leaves room to sign and stamp', () => {
    const kinds = letter().lines.map(line => line.kind)
    const gap = (kind: typeof kinds[number]) => letterLineGap(kind, kinds[kinds.indexOf(kind) - 1])
    expect(['person', 'purpose', 'confirm', 'signer'].map(kind => gap(kind as typeof kinds[number]))).toEqual(['0', '0', '0', '0'])
    expect(gap('signLine')).toBe('15mm')
  })

  it('has an example for every occasion', () => {
    for (const occasion of CERTIFICATE_OCCASIONS) {
      const lines = finalLetter(start(), certificateContext(exampleCertificateFields(occasion, 'Kita Sonne', 'Musterstadt', ''), LAYOUT)).lines
      expect(lines.filter(line => line.kind.startsWith('occasion'))).toHaveLength(1)
    }
  })
})

describe('who and where', () => {
  it('is for the Leitung and the Träger by their role only', () => {
    expect((['provider', 'admin', 'group_lead', 'observer', 'terminal', undefined] as const).map(role => mayRequestCertificate(role)))
      .toEqual([true, true, false, false, false, false])
  })

  it('is found in the settings by „Führungszeugnis“', () => {
    expect(searchSettings('Führungszeugnis', { can: () => true }).map(hit => hit.key)).toContain('letters')
  })

  it('keeps what is typed in the window: only the employee’s id goes out, nothing into an address or a store', () => {
    const dialog = readFileSync('app/components/employees/CertificateLetterDialog.vue', 'utf8')
    expect(dialog).toContain('<LetterEditor')
    expect(dialog).toContain('<LetterPrint')
    expect(dialog).not.toMatch(/localStorage|sessionStorage|useState|navigateTo|window\.open|router|useCookie|\bbody:|query:/)
    expect(readFileSync('app/components/letter/LetterPrint.vue', 'utf8')).toContain('<LetterSheet')
  })

  it('is described in BETRIEB.md and in the handbook', () => {
    const betrieb = readFileSync('docs/BETRIEB.md', 'utf8').replace(/\s+/g, ' ')
    for (const text of ['certificate_letter_texts', 'letter_settings.certificate_texts', '§ 30a Abs. 2 BZRG', de.careFees.letters.certificate.textTitle]) expect(betrieb).toContain(text)
    const chapter = readFileSync('content/handbuch/06-dokumente-und-team.md', 'utf8').replace(/\s+/g, ' ')
    for (const text of [de.careFees.certificate.button, de.careFees.certificate.print, ...Object.values(de.careFees.certificate.occasions)]) expect(chapter).toContain(text)
  })
})
