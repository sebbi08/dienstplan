import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { careFeeLetterParts, CHILD_WORDS, type CareFeeLetterContent, type LetterLayout } from '../../shared/domain/careFees'
import {
  addLetterEntry, checkLetterEntry, cleanLetterText, editLetterEntry, exampleLetterContent, EXAMPLE_LETTER_CHILD, expandLetterText, finalLetter,
  hasHandChanges, isOriginalTemplate, letterLengthProblem, letterLineGap, LETTER_PLACEHOLDERS, letterStandard, letterTemplateProblem,
  letterValues, letterViews, moveLetterEntry, oldLetterLines, originalLetterTemplate, removeLetterEntry, resetLetterEntry, restoreLetterEntry,
  restoreTemplateLine, startLetterEntries, storedLetterSheet, templateAddress, templateLineIds, templateText, unknownPlaceholders,
  type LetterContext, type LetterEntry, type LetterTemplateLine,
} from '../../shared/domain/letterTexts'
import { de } from '../../app/locales/de'
import { errorMessage } from '../../app/utils/errors'

const CHILD = { lastName: 'Sonne', address: 'Hauptstr. 1, 12345 Musterstadt' }
const CONTENT: CareFeeLetterContent = {
  year: 2025, from: '2025-01-01', to: '2025-12-31', letterDate: '2026-01-15', address: 'An Familie Sonne\nHauptstr. 1\n12345 Musterstadt',
  salutation: 'Sehr geehrte Familie Sonne,', childWord: 'daughter', childFirstName: 'Mia', childBirthDate: '2021-03-04',
  parentTotalCents: 610800, monthlyParentCents: 50900, mealTotalCents: 0, monthlyMealCents: 10000, mealsIncluded: true,
  mealsOnTopMonthlyCents: 0, mealsOnTopMonths: '', place: 'Musterstadt', signer: 'Anna Leitung',
}
const LAYOUT: LetterLayout = { headLines: ['Kita Sonne', 'Tel. 1'], senderLine: 'Kita Sonne · Hauptstr. 9', footLines: ['IBAN DE00'], margins: { top: 50, bottom: 40, left: 25, right: 20 } }
const context = (overrides: Partial<CareFeeLetterContent> = {}): LetterContext => ({ content: { ...CONTENT, ...overrides }, child: CHILD, layout: LAYOUT })
const lines = (entries: LetterEntry[], at: LetterContext) => finalLetter(entries, at).lines.map(({ kind, text }) => ({ kind, text }))
const textOf = (entries: LetterEntry[], at: LetterContext, id: string) => letterViews(entries, at).find(view => view.entry.id === id)?.text

describe('the original standard text', () => {
  it('words every letter exactly as careFeeLetterParts (all child words, meals, places and signers)', () => {
    let cases = 0
    for (const childWord of CHILD_WORDS) {
      for (const meals of [
        { mealsIncluded: true, monthlyMealCents: 10000 }, { mealsIncluded: true, monthlyMealCents: 0 }, { mealsIncluded: false, monthlyMealCents: 10000 },
      ]) {
        for (const onTop of [
          { mealTotalCents: 0 }, { mealTotalCents: 120000 }, { mealTotalCents: 120000, mealsOnTopMonthlyCents: 10000 },
          { mealTotalCents: 80000, mealsOnTopMonthlyCents: 10000, mealsOnTopMonths: 'Januar bis August' }, { mealTotalCents: 80000, mealsOnTopMonths: ' März ' },
        ]) {
          for (const people of [{}, { place: '', signer: '' }, { place: '  ' }]) {
            const at = context({ childWord, ...meals, ...onTop, ...people })
            expect(lines(startLetterEntries(originalLetterTemplate()), at)).toEqual(oldLetterLines(at.content))
            cases++
          }
        }
      }
    }
    expect(cases).toBe(135)
  })

  it('fills the address and the salutation as before', () => {
    const template = originalLetterTemplate()
    const values = (address: string) => letterValues(CONTENT, { lastName: 'Sonne', address })
    expect(templateAddress(template, values('Hauptstr. 1, 12345 Musterstadt'))).toBe('An Familie Sonne\nHauptstr. 1\n12345 Musterstadt')
    expect(templateAddress(template, values('Hauptstr. 1\n12345 Musterstadt'))).toBe('An Familie Sonne\nHauptstr. 1\n12345 Musterstadt')
    expect(templateAddress(template, values(''))).toBe('An Familie Sonne')
    expect(templateText(template, 'salutation', values(''))).toBe('Sehr geehrte Familie Sonne,')
  })

  it('is valid, known as the original one and named in the settings', () => {
    expect(letterTemplateProblem(originalLetterTemplate())).toBeNull()
    expect(isOriginalTemplate(originalLetterTemplate())).toBe(true)
    expect(isOriginalTemplate(originalLetterTemplate().slice(0, -1))).toBe(false)
    for (const line of originalLetterTemplate()) expect(de.careFees.texts.kinds[line.kind]).toBeTruthy()
  })
})

describe('placeholders', () => {
  const values = letterValues(CONTENT, CHILD)

  it('has a value for every placeholder', () => {
    expect(Object.keys(values).sort()).toEqual([...LETTER_PLACEHOLDERS].sort())
    expect(expandLetterText('[Name des Kindes] ([Tochter/Sohn]), [Jahr]: [Gesamtsumme]', values)).toBe('Mia Sonne (Tochter), 2025: 6.108,00 €')
  })

  it('inserts a value once: a name with a placeholder in it is not filled in again', () => {
    const tricky = letterValues({ ...CONTENT, childFirstName: '[Jahr]', place: '[Ort] $& $1' }, { lastName: '[Briefdatum]', address: '[Jahr]' })
    expect(expandLetterText('[Vorname des Kindes] [Nachname des Kindes], [Ort]', tricky)).toBe('[Jahr] [Briefdatum], [Ort] $& $1')
    // Nor on the way through the dialog.
    const at: LetterContext = { child: { lastName: '[Jahr]', address: '' }, layout: LAYOUT, content: { ...CONTENT, childFirstName: '[Jahr]' } }
    const letter = finalLetter(startLetterEntries(originalLetterTemplate()), at)
    expect(letter.addressLines).toEqual(['An Familie [Jahr]'])
    expect(letter.lines.find(line => line.kind === 'salutation')?.text).toBe('Sehr geehrte Familie [Jahr],')
    expect(letter.lines.find(line => line.kind === 'subject')?.text).toBe('Betreuungskosten vom 01.01.2025 bis 31.12.2025 für Ihre Tochter [Jahr]')
  })

  it('leaves no gap for an empty value', () => {
    const empty = letterValues({ ...CONTENT, place: '', signer: '' }, CHILD)
    expect(expandLetterText('[Ort], den [Briefdatum]', empty)).toBe('Den 15.01.2026')
    expect(expandLetterText('gez. [Unterzeichner]', empty)).toBe('gez.')
    expect(expandLetterText('A [Ort] [Unterzeichner] b', empty)).toBe('A b')
    expect(expandLetterText('[Unterzeichner]\nLeitung', empty)).toBe('\nLeitung')
  })

  it('names misspelled placeholders and single brackets', () => {
    expect(unknownPlaceholders('[Jahr] [Jhar] [jahr] [Jhar] []')).toEqual(['Jhar', 'jahr', ''])
    const own = (text: string): LetterTemplateLine[] => [{ kind: 'text', text }]
    expect(letterTemplateProblem(own('Im [Jhar]'))).toEqual({ code: 'letter_placeholder_unknown', name: 'Jhar', kind: 'text' })
    expect(letterTemplateProblem(own('Im [Jahr'))).toEqual({ code: 'letter_placeholder_bracket', kind: 'text' })
    expect(letterTemplateProblem(own('Im [Jahr]]'))).toEqual({ code: 'letter_placeholder_bracket', kind: 'text' })
    expect(letterTemplateProblem(own('Im [Jahr]'))).toBeNull()
  })

  it('says so in German, naming the placeholder and the text', () => {
    const refused = { data: { data: { code: 'letter_placeholder_unknown', details: { kind: 'subject', placeholder: 'Jhar' } } } }
    expect(errorMessage(refused)).toBe('Betreff: Den Platzhalter „[Jhar]“ gibt es nicht. Bitte über die Knöpfe unter dem Text einfügen.')
    expect(errorMessage({ data: { data: { code: 'letter_texts_too_long', details: {} } } })).toBe(de.errors.letter_texts_too_long)
    // The 300 characters of a field of the letter settings keep their message.
    expect(errorMessage({ data: { data: { code: 'letter_text_too_long' } } })).toBe(de.errors.letter_text_too_long)
  })
})

describe('limits and clean text', () => {
  it('limits the number of texts, each text and all together; every kind but own paragraphs once', () => {
    const text = (length: number) => ({ kind: 'text' as const, text: 'x'.repeat(length) })
    expect(letterLengthProblem([text(1000)])).toBeNull()
    expect(letterLengthProblem([text(1001)])).toEqual({ code: 'letter_texts_too_long', kind: 'text' })
    expect(letterLengthProblem(Array.from({ length: 41 }, () => text(1)))).toEqual({ code: 'letter_texts_too_long' })
    expect(letterLengthProblem(Array.from({ length: 7 }, () => text(1000)))).toEqual({ code: 'letter_texts_too_long' })
    expect(letterTemplateProblem([{ kind: 'subject', text: 'a' }, { kind: 'subject', text: 'b' }])).toEqual({ code: 'letter_texts_invalid' })
    expect(letterTemplateProblem([{ kind: 'logo' as never, text: 'a' }])).toEqual({ code: 'letter_texts_invalid' })
    expect(letterTemplateProblem([{ kind: 'address', text: 'An' }])).toEqual({ code: 'letter_texts_invalid' })
    expect(letterTemplateProblem([{ kind: 'text', text: 'a' }, { kind: 'text', text: 'b' }])).toBeNull()
  })

  it('keeps line breaks, drops control characters and leaves HTML as text', () => {
    expect(cleanLetterText('  a \r\n\r\nb\u0000\u0007\tc \n')).toBe('a\n\nb c')
    expect(cleanLetterText('<b>fett</b> & „so“')).toBe('<b>fett</b> & „so“')
  })
})

describe('the texts of one letter', () => {
  const template = originalLetterTemplate()
  const start = () => startLetterEntries(template)

  it('follows the fields while a text is untouched', () => {
    expect(textOf(start(), context(), 'amount')).toBe('6.108,00 €')
    expect(textOf(start(), context({ parentTotalCents: 100 }), 'amount')).toBe('1,00 €')
    expect(textOf(start(), context({ to: '2025-06-30' }), 'range')).toBe('(vom 01.01.2025 - 30.06.2025)')
    expect(textOf(start(), context({ childWord: 'son' }), 'intro')).toBe('Für die Betreuung Ihres Sohnes Mia, wurden für das')
    expect(hasHandChanges(start(), template)).toBe(false)
  })

  it('lets the untouched Anschrift and Anrede of an own standard text follow the fields too', () => {
    const own: LetterTemplateLine[] = [
      { kind: 'address', text: 'Familie [Nachname des Kindes]\n[Ort], [Briefdatum]' },
      { kind: 'salutation', text: 'Sehr geehrte Eltern [Ihrer Tochter/Ihres Sohnes] [Vorname des Kindes],' },
    ]
    // The draft was filled for „Kind“; then the Leitung picks other values.
    const values = letterValues({ ...CONTENT, childWord: 'child' }, CHILD)
    const draft = { address: templateAddress(own, values), salutation: templateText(own, 'salutation', values), childWord: 'child' as const }
    const letter = (overrides: Partial<CareFeeLetterContent>) => finalLetter(startLetterEntries(own), context({ ...draft, ...overrides }))
    expect(letter({})).toMatchObject({ addressLines: ['Familie Sonne', 'Musterstadt, 15.01.2026'], lines: [{ text: draft.salutation }] })
    expect(letter({ childWord: 'daughter', place: 'Neustadt', letterDate: '2026-02-01' }))
      .toMatchObject({ addressLines: ['Familie Sonne', 'Neustadt, 01.02.2026'], lines: [{ text: 'Sehr geehrte Eltern Ihrer Tochter Mia,' }] })
    // An emptied Anschrift is the original one, as the settings store it.
    expect(templateAddress([{ kind: 'address', text: ' ' }], values)).toBe('An Familie Sonne\nHauptstr. 1\n12345 Musterstadt')
    expect(finalLetter(startLetterEntries([{ kind: 'address', text: '' }]), context()).addressLines[0]).toBe('An Familie Sonne')
  })

  it('asks to check a text changed by hand whenever any field changes, whatever its standard text names', () => {
    const changes: Partial<CareFeeLetterContent>[] = [
      { parentTotalCents: 500000 }, { monthlyParentCents: 1 }, { mealTotalCents: 5 }, { monthlyMealCents: 1 }, { mealsIncluded: false }, { mealsOnTopMonthlyCents: 1 },
      { mealsOnTopMonths: 'März' }, { from: '2025-03-01' }, { to: '2025-06-30' }, { letterDate: '2026-02-01' }, { childWord: 'son' }, { place: 'Neustadt' },
    ]
    for (const id of ['paid', 'closing', 'salutation', 'monthly', 'address', 'sender', 'head', 'foot']) {
      const edited = editLetterEntry(start(), id, 'Summe 6.108,00 € seit 01.01.2025', context())
      const outdated = (at: LetterContext) => letterViews(edited, at).filter(view => view.outdated).map(view => view.entry.id)
      expect(outdated(context()), id).toEqual([])
      for (const change of changes) expect(outdated(context(change)), `${id} ${Object.keys(change)[0]}`).toEqual([id])
      expect(letterViews(checkLetterEntry(edited, id, context(changes[0])), context(changes[0])).some(view => view.outdated), id).toBe(false)
    }
  })

  it('keeps a text changed by hand and asks to check it once its values have changed', () => {
    const edited = editLetterEntry(start(), 'monthly', 'Der Beitrag war 509,00 €.', context())
    const view = (at: LetterContext) => letterViews(edited, at).find(entry => entry.entry.id === 'monthly')
    expect(view(context())).toMatchObject({ text: 'Der Beitrag war 509,00 €.', byHand: true, outdated: false })
    expect(view(context({ monthlyParentCents: 1 }))).toMatchObject({ text: 'Der Beitrag war 509,00 €.', byHand: true, outdated: true })
    // The value changed back: nothing to check any more.
    expect(view(context())).toMatchObject({ outdated: false })
    expect(hasHandChanges(edited, template)).toBe(true)
    // „Geprüft“ keeps the text for the new values, „Zurück zum Standardtext“ follows them again.
    const now = context({ monthlyParentCents: 1 })
    expect(letterViews(checkLetterEntry(edited, 'monthly', now), now).find(entry => entry.entry.id === 'monthly')).toMatchObject({ outdated: false, byHand: true })
    const reset = resetLetterEntry(edited, 'monthly')
    expect(textOf(reset, now, 'monthly')).toBe('Ihr monatlicher Elternbeitrag beträgt 0,01 €/mtl.')
    expect(hasHandChanges(reset, template)).toBe(false)
  })

  it('follows again when the standard text is typed back', () => {
    const edited = editLetterEntry(start(), 'closing', 'Viele Grüße', context())
    expect(hasHandChanges(editLetterEntry(edited, 'closing', 'Mit freundlichen Grüßen', context()), template)).toBe(false)
  })

  it('prints a sentence only when it applies; one changed by hand stays and asks', () => {
    expect(textOf(start(), context(), 'mealsOnTop')).toBeUndefined()
    const paid = context({ mealTotalCents: 120000 })
    expect(textOf(start(), paid, 'total')).toBe('Gesamt: 7.308,00 €')
    const edited = editLetterEntry(start(), 'total', 'Zusammen: 7.308,00 €', paid)
    expect(letterViews(edited, context()).find(view => view.entry.id === 'total')).toMatchObject({ text: 'Zusammen: 7.308,00 €', outdated: true })
    expect(textOf(resetLetterEntry(edited, 'total'), context(), 'total')).toBeUndefined()
  })

  it('adds a paragraph before the date line, which asks when a field changes', () => {
    const { entries, id } = addLetterEntry(start(), context())
    expect(id).toBe('text-1')
    const order = entries.map(entry => entry.kind)
    expect(order.indexOf('text')).toBe(order.indexOf('dateLine') - 1)
    // Empty: neither printed nor asked about.
    expect(lines(entries, context()).some(line => line.kind === 'text')).toBe(false)
    expect(letterViews(entries, context({ parentTotalCents: 1 })).some(view => view.outdated)).toBe(false)
    const written = editLetterEntry(entries, id, 'Bitte aufbewahren.', context())
    expect(lines(written, context())).toContainEqual({ kind: 'text', text: 'Bitte aufbewahren.' })
    expect(letterViews(written, context({ parentTotalCents: 1 })).filter(view => view.outdated).map(view => view.entry.id)).toEqual([id])
    // Removed, it is gone for good; a second one gets its own id.
    expect(addLetterEntry(written, context()).id).toBe('text-2')
    expect(hasHandChanges(removeLetterEntry(written, id), template)).toBe(false)
  })

  it('removes a paragraph of the standard text and puts it back at its place', () => {
    const removed = removeLetterEntry(editLetterEntry(start(), 'paid', 'Anders', context()), 'paid')
    expect(lines(removed, context()).some(line => line.kind === 'paid')).toBe(false)
    expect(hasHandChanges(removed, template)).toBe(true)
    // As it was: the text written by hand is not lost; „Zurück zum Standardtext“ gives the standard one.
    const back = restoreLetterEntry(removed, 'paid')
    expect(textOf(back, context(), 'paid')).toBe('Anders')
    expect(lines(resetLetterEntry(back, 'paid'), context())).toEqual(oldLetterLines(CONTENT))
    // Kopf, Absender, Anschrift and Fußzeile cannot be removed, only emptied.
    expect(removeLetterEntry(start(), 'foot')).toEqual(start())
  })

  it('moves a paragraph past the next one shown, never past the address or the Fußzeile', () => {
    // „Gesamt“ and „zusätzlich“ are not shown: the date line goes up past the meals.
    const moved = moveLetterEntry(start(), 'dateLine', -1, context())
    expect(lines(moved, context()).map(line => line.kind).slice(-4)).toEqual(['dateLine', 'meals', 'closing', 'signer'])
    expect(hasHandChanges(moved, template)).toBe(true)
    expect(moveLetterEntry(start(), 'subject', -1, context())).toEqual(start())
    expect(moveLetterEntry(start(), 'signer', 1, context())).toEqual(start())
    expect(moveLetterEntry(start(), 'signer', -1, context()).at(-1)?.kind).toBe('foot')
  })

  it('lets Kopf, Absender, Anschrift and Fußzeile be changed too', () => {
    let entries = editLetterEntry(start(), 'head', 'Kita Neu\n\n Tel. 2 ', context())
    entries = editLetterEntry(entries, 'sender', 'Kita Neu', context())
    entries = editLetterEntry(entries, 'address', 'Frau Sonne\n\nHauptstr. 1', context())
    entries = editLetterEntry(entries, 'foot', '', context())
    expect(finalLetter(entries, context())).toMatchObject({ headLines: ['Kita Neu', 'Tel. 2'], senderLine: 'Kita Neu', addressLines: ['Frau Sonne', 'Hauptstr. 1'], footLines: [] })
    expect(letterStandard(entries[0]!, context())).toBe('Kita Sonne\nTel. 1')
  })
})

describe('the standard text in the settings', () => {
  it('puts a removed text back at its original place and numbers own paragraphs', () => {
    const without = originalLetterTemplate().filter(line => line.kind !== 'born' && line.kind !== 'signer')
    expect(isOriginalTemplate(restoreTemplateLine(restoreTemplateLine(without, 'signer'), 'born'))).toBe(true)
    const own: LetterTemplateLine[] = [{ kind: 'address', text: 'a' }, { kind: 'text', text: '1' }, { kind: 'subject', text: 's' }, { kind: 'text', text: '2' }]
    expect(templateLineIds(own)).toEqual(['address', 'text-1', 'subject', 'text-2'])
    expect(startLetterEntries(own).map(entry => entry.id)).toEqual(['head', 'sender', 'address', 'text-1', 'subject', 'text-2', 'foot'])
  })

  it('shows an example child with each kind of meals', () => {
    const kinds = (meals: 'included' | 'onTop' | 'none') => {
      const template = originalLetterTemplate()
      return finalLetter(startLetterEntries(template), { content: exampleLetterContent(template, meals, 'Musterstadt', 'Anna'), child: EXAMPLE_LETTER_CHILD, layout: LAYOUT })
        .lines.map(line => line.kind)
    }
    expect(kinds('included')).toContain('meals')
    expect(kinds('included')).not.toContain('total')
    expect(kinds('onTop')).toEqual(expect.arrayContaining(['mealsOnTop', 'total']))
    expect(kinds('none')).not.toContain('meals')
  })
})

describe('the documentation', () => {
  it('describes the texts in BETRIEB.md and in the handbook', () => {
    const betrieb = readFileSync('docs/BETRIEB.md', 'utf8')
    for (const text of ['0185_letter_texts', 'Standardtext je Einrichtung', 'care_fee_letter_too_long', de.careFees.letters.restore]) expect(betrieb).toContain(text)
    const chapter = readFileSync('content/handbuch/05-kinder.md', 'utf8').replace(/\s+/g, ' ')
    for (const text of [de.careFees.letters.textOpen, de.careFees.letters.restore, de.careFees.texts.add, de.careFees.texts.outdated, de.careFees.texts.reset]) expect(chapter).toContain(text)
  })
})

describe('the sheet', () => {
  it('prints a letter from before the texts were stored with its fixed wording', () => {
    const sheet = storedLetterSheet({ content: CONTENT, layout: LAYOUT, texts: null })
    const parts = careFeeLetterParts(CONTENT)
    expect(sheet.lines.map(line => line.text)).toEqual([
      parts.subject, parts.born, CONTENT.salutation, parts.intro, parts.year, parts.range, parts.amount, parts.paid, parts.monthly, parts.meals,
      parts.dateLine, parts.closing, CONTENT.signer,
    ])
    expect(sheet).toMatchObject({ headLines: LAYOUT.headLines, senderLine: LAYOUT.senderLine, footLines: LAYOUT.footLines, margins: LAYOUT.margins, addressLines: ['An Familie Sonne', 'Hauptstr. 1', '12345 Musterstadt'] })
  })

  it('prints the stored texts of a new letter, whatever its values say', () => {
    expect(storedLetterSheet({ content: CONTENT, layout: LAYOUT, texts: [{ kind: 'text', text: 'Nur das.' }] }).lines).toEqual([{ id: '0', kind: 'text', text: 'Nur das.' }])
  })

  it('keeps the spacing of the paper letter', () => {
    const kinds = oldLetterLines({ ...CONTENT, mealTotalCents: 1 }).map(line => line.kind)
    expect(kinds.map((kind, index) => [kind, letterLineGap(kind, kinds[index - 1])])).toEqual([
      ['subject', '10mm'], ['born', '0'], ['salutation', '8mm'], ['intro', '16px'], ['year', '20px'], ['range', '0'], ['amount', '8px'],
      ['paid', '20px'], ['monthly', '16px'], ['meals', '0'], ['mealsOnTop', '0'], ['total', '8px'], ['dateLine', '10mm'], ['closing', '16px'], ['signer', '14mm'],
    ])
  })

  it('is one component for the print page, the dialog and the settings; plain text only', () => {
    const read = (path: string) => readFileSync(path, 'utf8')
    expect(read('app/pages/print/children/care-fees/[id].vue')).toContain('<LetterSheet')
    expect(read('app/components/letter/LetterPreview.vue')).toContain('<LetterSheet')
    expect(read('app/components/children/CareFeeDialog.vue')).toContain('<LetterEditor')
    expect(read('app/components/settings/LetterSettingsSection.vue')).toContain('<LetterTemplateEditor')
    const sheet = read('app/components/letter/LetterSheet.vue')
    expect(sheet).toContain(':data-letter-fit="fitMark"')
    for (const file of ['LetterSheet', 'LetterPreview', 'LetterEditor', 'LetterTemplateEditor', 'LetterTextField']) {
      expect(read(`app/components/letter/${file}.vue`)).not.toMatch(/v-html|innerHTML|contenteditable/)
    }
    // Fixed units only: rem would differ between the screen and the print.
    expect(sheet).not.toMatch(/class="[^"]*\b(?:mt|mb|my|p|px|py|gap|text)-(?:\d|xs|sm|base|lg)/)
  })
})
