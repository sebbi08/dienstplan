import { describe, expect, it } from 'vitest'
import {
  ONBOARDING_LIMITS, onboardingProgress, onboardingRows, onboardingSteps, onboardingStepsProblem, onboardingTableRows, onboardingTitle, parseOnboardingText,
  withoutListSign,
  type OnboardingRow,
} from '../../shared/domain/onboarding'

/** Rows as short text: „# Abschnitt“, „Schritt | Hinweis“. */
const short = (rows: OnboardingRow[]) => rows.map(row => (row.kind === 'section' ? `# ${row.text}` : row.hint ? `${row.text} | ${row.hint}` : row.text))

describe('Einarbeitungs-Checkliste: pasted text', () => {
  it('reads one step per line, a line ending with „:“ or marked with „#“ as an Abschnitt', () => {
    expect(short(parseOnboardingText('1. Woche:\r\n- Rundgang durch das Haus\r\n• Schlüssel übergeben\r\n\r\n# Zweite Woche\n1) Notfallplan\n2.  Erste-Hilfe-Kasten\n(3) Wickeln')))
      .toEqual(['# 1. Woche', 'Rundgang durch das Haus', 'Schlüssel übergeben', '# Zweite Woche', 'Notfallplan', 'Erste-Hilfe-Kasten', 'Wickeln'])
  })

  it('takes bullets, tick boxes and numbers away, but not what belongs to the text', () => {
    const cases: [string, string][] = [
      ['☐ Dienstplan zeigen', 'Dienstplan zeigen'], ['[ ] Dienstplan', 'Dienstplan'], ['- 1. Dienstplan', 'Dienstplan'], ['a) Dienstplan', 'Dienstplan'],
      ['1.2 Dienstplan', 'Dienstplan'], ['1.2.3 Dienstplan', 'Dienstplan'], ['12. Dienstplan', 'Dienstplan'],
      ['1. Woche begleiten', '1. Woche begleiten'], ['2. Arbeitstag: Team', '2. Arbeitstag: Team'], ['2 Schlüssel übergeben', '2 Schlüssel übergeben'],
      ['10.30 Uhr Rundgang', '10.30 Uhr Rundgang'], ['24.12. ist geschlossen', '24.12. ist geschlossen'], ['E-Mail einrichten', 'E-Mail einrichten'],
      ['§ 43 IfSG Belehrung', '§ 43 IfSG Belehrung'], ['3-Tage-Regel erklären', '3-Tage-Regel erklären'],
    ]
    for (const [line, text] of cases) expect(withoutListSign(line), line).toBe(text)
  })

  it('leaves out empty lines and rules, and reads a table copied from Excel', () => {
    expect(parseOnboardingText('\n  \n-----\n:\n')).toEqual([])
    expect(short(parseOnboardingText('Nr.\tSchritt\tHinweis\tUnterschrift\n1\tRundgang\tmit Garten\t\n2\tSchlüssel\t\t'))).toEqual(['Rundgang | mit Garten', 'Schlüssel'])
  })
})

describe('Einarbeitungs-Checkliste: tables', () => {
  it('reads the columns by their headings below title lines', () => {
    expect(short(onboardingTableRows([
      ['Einarbeitung neue Mitarbeitende'], [],
      ['Nr.', 'Abschnitt', 'Aufgabe', 'Bemerkung', 'Datum', 'Unterschrift'],
      ['1', '1. Woche', 'Rundgang', '', '', ''], ['2', '1. Woche', 'Schlüssel', 'Liste führen', '', ''], ['3', '2. Woche', 'Notfallplan', '', '', ''],
    ]))).toEqual(['# 1. Woche', 'Rundgang', 'Schlüssel | Liste führen', '# 2. Woche', 'Notfallplan'])
  })

  it('takes the column with the most text without headings, and single headings between the rows', () => {
    expect(short(onboardingTableRows([['1. Woche'], ['1', 'Rundgang durch das Haus', 'x'], ['2', 'Schlüssel übergeben'], ['2. Woche:'], ['3', 'Notfallplan lesen']])))
      .toEqual(['# 1. Woche', 'Rundgang durch das Haus', 'Schlüssel übergeben', '# 2. Woche', 'Notfallplan lesen'])
    expect(short(onboardingTableRows([['Woche eins:'], ['Rundgang'], ['Schlüssel']]))).toEqual(['# Woche eins', 'Rundgang', 'Schlüssel'])
    expect(onboardingTableRows([])).toEqual([])
  })
})

describe('Einarbeitungs-Checkliste: rows, limits, progress', () => {
  it('turns rows into steps and back; empty rows and Abschnitte without a step go', () => {
    const steps = onboardingSteps([
      { kind: 'step', text: ' Rundgang ', hint: ' mit  Garten' }, { kind: 'section', text: 'Leer', hint: '' }, { kind: 'section', text: '1. Woche', hint: '' },
      { kind: 'step', text: '', hint: 'x' }, { kind: 'step', text: 'Schlüssel', hint: '' }, { kind: 'section', text: '', hint: '' }, { kind: 'step', text: 'Ende', hint: '' },
    ])
    expect(steps).toEqual([
      { section: '', text: 'Rundgang', hint: 'mit Garten' }, { section: '1. Woche', text: 'Schlüssel', hint: '' }, { section: '', text: 'Ende', hint: '' },
    ])
    expect(onboardingSteps(onboardingRows(steps))).toEqual(steps)
  })

  it('names what is wrong with the steps', () => {
    const step = { section: '', text: 'x', hint: '' }
    expect(onboardingStepsProblem([])).toEqual({ code: 'onboarding_steps_required' })
    expect(onboardingStepsProblem(Array.from({ length: ONBOARDING_LIMITS.steps + 1 }, () => step))).toEqual({ code: 'onboarding_too_many_steps' })
    expect(onboardingStepsProblem([step, { ...step, text: 'x'.repeat(ONBOARDING_LIMITS.text + 1) }])).toEqual({ code: 'onboarding_step_too_long', step: 2 })
    expect(onboardingStepsProblem([step])).toBeNull()
  })

  it('counts a step as done when both signed or it is „entfällt“', () => {
    const signs = (newSigned: boolean, explainerSigned: boolean, skipped = false) => ({ newSigned, explainerSigned, skipped })
    expect(onboardingProgress([signs(true, true), signs(true, false), signs(false, true), signs(false, false, true), signs(false, false)])).toEqual({ done: 2, total: 5 })
  })
})

describe('the title of a checklist', () => {
  it('says „Einarbeitung“ once', () => {
    expect(onboardingTitle('Fachkräfte')).toBe('Einarbeitung: Fachkräfte')
    expect(onboardingTitle('Einarbeitung Fachkräfte')).toBe('Einarbeitung Fachkräfte')
  })
})
