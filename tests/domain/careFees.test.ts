import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  careFeeLetterParts, careFeeMonthShare, careFeeVersionOn, computeCareFees, defaultCareFeePeriod, defaultLetterAddress, euroInput, formatEuro,
  letterFootLines, letterHeadLines, letterInlineLine, parseEuro, type CareFeeLetterContent, type CareFeeVersion, type LetterTexts,
} from '../../shared/domain/careFees'

const v = (validFrom: string, parent: number, meal: number, mealsIncluded = true): CareFeeVersion =>
  ({ validFrom, parentFeeCents: parent, mealFeeCents: meal, mealsIncluded })
/** 509,00 € with 100,00 € meals included, valid since 2024 (the example letter of the facility). */
const EXAMPLE = [v('2024-09-01', 50900, 10000)]

describe('the price of a day', () => {
  it('takes the latest version starting on or before the day, none before the first', () => {
    const versions = [v('2025-09-01', 2, 0), v('2025-01-01', 1, 0)]
    expect(careFeeVersionOn(versions, '2024-12-31')).toBeNull()
    expect(careFeeVersionOn(versions, '2025-01-01')?.parentFeeCents).toBe(1)
    expect(careFeeVersionOn(versions, '2025-08-31')?.parentFeeCents).toBe(1)
    expect(careFeeVersionOn(versions, '2025-09-01')?.parentFeeCents).toBe(2)
  })
})

describe('the share of an entry or exit month', () => {
  it('counts every month with care in full („voller Monat“)', () => {
    expect(careFeeMonthShare('full', '2025-03-20', '2025-03-31')).toBe(1)
    expect(careFeeMonthShare('full', '2025-03-01', '2025-03-02')).toBe(1)
  })

  it('halves an entry after the 15th and an exit up to the 15th („ab dem 15. halber Monat“)', () => {
    expect(careFeeMonthShare('half15', '2025-03-01', '2025-03-31')).toBe(1)
    expect(careFeeMonthShare('half15', '2025-03-15', '2025-03-31')).toBe(1)
    expect(careFeeMonthShare('half15', '2025-03-16', '2025-03-31')).toBe(0.5)
    expect(careFeeMonthShare('half15', '2025-03-01', '2025-03-15')).toBe(0.5)
    expect(careFeeMonthShare('half15', '2025-03-01', '2025-03-16')).toBe(1)
    // Entry and exit in the same month: the smaller share.
    expect(careFeeMonthShare('half15', '2025-03-03', '2025-03-10')).toBe(0.5)
    expect(careFeeMonthShare('half15', '2025-03-20', '2025-03-25')).toBe(0.5)
    // February's last day is no exit.
    expect(careFeeMonthShare('half15', '2025-02-01', '2025-02-28')).toBe(1)
  })

  it('counts calendar days ÷ days of the month („tagesgenau“), with 29 days in a leap February', () => {
    expect(careFeeMonthShare('daily', '2025-04-16', '2025-04-30')).toBe(15 / 30)
    expect(careFeeMonthShare('daily', '2024-02-15', '2024-02-29')).toBe(15 / 29)
    expect(careFeeMonthShare('daily', '2025-02-15', '2025-02-28')).toBe(14 / 28)
  })
})

describe('the calculation of a period', () => {
  it('gives the example letter: twelve months of 509,00 € = 6.108,00 €, meals included', () => {
    const result = computeCareFees({ from: '2025-01-01', to: '2025-12-31', versions: EXAMPLE, mode: 'full' })
    expect(result.months).toHaveLength(12)
    expect(result.parentTotalCents).toBe(610800)
    expect(formatEuro(result.parentTotalCents)).toBe('6.108,00 €')
    expect(result).toMatchObject({ monthlyParentCents: 50900, monthlyMealCents: 10000, mealsIncluded: true, missingMonths: [] })
    // Included meals: the meal total of the whole period (only shown, never added).
    expect(result.mealTotalCents).toBe(120000)
  })

  it('counts an entry in the middle of the year by the facility’s mode', () => {
    const run = (mode: 'full' | 'half15' | 'daily') =>
      computeCareFees({ from: '2025-09-22', to: '2025-12-31', versions: EXAMPLE, mode })
    expect(run('full').parentTotalCents).toBe(4 * 50900)
    expect(run('half15').parentTotalCents).toBe(3 * 50900 + 25450)
    // September: 9 of 30 days.
    expect(run('daily').months[0]).toMatchObject({ month: 9, from: '2025-09-22', to: '2025-09-30', parentCents: Math.round(50900 * 9 / 30) })
    expect(run('daily').parentTotalCents).toBe(3 * 50900 + 15270)
  })

  it('counts an exit in the middle of the year by the facility’s mode', () => {
    const run = (mode: 'full' | 'half15' | 'daily') =>
      computeCareFees({ from: '2025-01-01', to: '2025-07-10', versions: EXAMPLE, mode })
    expect(run('full').months.map(line => line.month)).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect(run('full').parentTotalCents).toBe(7 * 50900)
    expect(run('half15').parentTotalCents).toBe(6 * 50900 + 25450)
    expect(run('daily').months.at(-1)!.parentCents).toBe(Math.round(50900 * 10 / 31))
  })

  it('uses the price valid on the 1st of each month when it changes in the year', () => {
    const versions = [v('2024-09-01', 50000, 10000), v('2025-09-01', 52000, 11000)]
    const result = computeCareFees({ from: '2025-01-01', to: '2025-12-31', versions, mode: 'full' })
    expect(result.parentTotalCents).toBe(8 * 50000 + 4 * 52000)
    expect(result.monthlyParentCents).toBe(52000)
    expect(result.monthlyMealCents).toBe(11000)
    // A price from the 15th counts from the next month on, but „tagesgenau“ from that day.
    const mid = [v('2024-09-01', 30000, 0), v('2025-03-15', 31000, 0)]
    expect(computeCareFees({ from: '2025-03-01', to: '2025-03-31', versions: mid, mode: 'full' }).parentTotalCents).toBe(30000)
    expect(computeCareFees({ from: '2025-03-01', to: '2025-03-31', versions: mid, mode: 'daily' }).parentTotalCents)
      .toBe(Math.round((14 * 30000 + 17 * 31000) / 31))
  })

  it('takes the first price of a later start in the month when none is valid on the 1st', () => {
    const result = computeCareFees({ from: '2025-09-16', to: '2025-09-30', versions: [v('2025-09-15', 40000, 0)], mode: 'full' })
    expect(result.missingMonths).toEqual([])
    expect(result.parentTotalCents).toBe(40000)
  })

  it('adds meals paid on top only when they are not included', () => {
    const result = computeCareFees({ from: '2025-01-01', to: '2025-12-31', versions: [v('2025-01-01', 40000, 9000, false)], mode: 'full' })
    expect(result).toMatchObject({ mealsIncluded: false, mealTotalCents: 108000, parentTotalCents: 480000, monthlyMealCents: 9000 })
    // Meals included in the first half, on top from July: only the second half's meals were paid on top.
    const mixed = computeCareFees({
      from: '2025-01-01', to: '2025-12-31', mode: 'full', versions: [v('2025-01-01', 40000, 9000, true), v('2025-07-01', 40000, 9000, false)],
    })
    expect(mixed.mealsIncluded).toBe(false)
    expect(mixed.mealTotalCents).toBe(6 * 9000)
    expect(mixed.months[0]!.mealsIncluded).toBe(true)
  })

  it('halves the meals with the fee in a half month', () => {
    const result = computeCareFees({ from: '2025-11-20', to: '2025-12-31', versions: [v('2025-01-01', 40000, 9000, false)], mode: 'half15' })
    expect(result.months.map(line => line.mealCents)).toEqual([4500, 9000])
  })

  it('marks months without a price as missing with 0 €', () => {
    const result = computeCareFees({ from: '2025-01-01', to: '2025-12-31', versions: [v('2025-04-01', 40000, 0)], mode: 'full' })
    expect(result.missingMonths).toEqual([1, 2, 3])
    expect(result.months[0]).toMatchObject({ missing: true, parentCents: 0, mealsIncluded: null })
    expect(result.parentTotalCents).toBe(9 * 40000)
    // „tagesgenau“: one day without a price makes the month missing.
    expect(computeCareFees({ from: '2025-03-01', to: '2025-03-31', versions: [v('2025-03-02', 40000, 0)], mode: 'daily' }).missingMonths).toEqual([3])
    const none = computeCareFees({ from: '2025-01-01', to: '2025-12-31', versions: [], mode: 'full' })
    expect(none).toMatchObject({ parentTotalCents: 0, monthlyParentCents: 0, mealsIncluded: true })
    expect(none.missingMonths).toHaveLength(12)
  })

  it('handles a leap year day by day', () => {
    const result = computeCareFees({ from: '2024-02-01', to: '2024-02-29', versions: [v('2024-01-01', 29000, 0)], mode: 'daily' })
    expect(result.months[0]).toMatchObject({ share: 1, parentCents: 29000 })
    const half = computeCareFees({ from: '2024-02-16', to: '2024-02-29', versions: [v('2024-01-01', 29000, 0)], mode: 'daily' })
    expect(half.parentTotalCents).toBe(14000)
  })

  it('gives nothing for an empty or reversed period', () => {
    expect(computeCareFees({ from: '2025-05-02', to: '2025-05-01', versions: EXAMPLE, mode: 'full' }).months).toEqual([])
  })
})

describe('the default period of a year', () => {
  const child = (entryDate: string | null, leftOn: string | null = null, facilitySince: string | null = null) => ({ entryDate, leftOn, facilitySince })

  it('is the whole year for a child there all year', () => {
    expect(defaultCareFeePeriod(2025, child('2023-09-01'))).toEqual({ from: '2025-01-01', to: '2025-12-31' })
  })

  it('starts on the entry day and ends on the leaving day', () => {
    expect(defaultCareFeePeriod(2025, child('2025-09-22'))).toEqual({ from: '2025-09-22', to: '2025-12-31' })
    expect(defaultCareFeePeriod(2025, child('2023-09-01', '2025-07-31'))).toEqual({ from: '2025-01-01', to: '2025-07-31' })
  })

  it('counts nothing of the time in another facility', () => {
    expect(defaultCareFeePeriod(2025, child('2023-09-01', null, '2025-04-01'))).toEqual({ from: '2025-04-01', to: '2025-12-31' })
  })

  it('is null without care in the year', () => {
    expect(defaultCareFeePeriod(2025, child(null))).toBeNull()
    expect(defaultCareFeePeriod(2025, child('2026-01-01'))).toBeNull()
    expect(defaultCareFeePeriod(2025, child('2023-09-01', '2024-12-31'))).toBeNull()
  })
})

describe('amounts as typed and printed', () => {
  it('prints German notation with thousands dots', () => {
    expect(formatEuro(610800)).toBe('6.108,00 €')
    expect(formatEuro(5)).toBe('0,05 €')
    expect(formatEuro(123456789)).toBe('1.234.567,89 €')
    expect(euroInput(50950)).toBe('509,50')
  })

  it('reads what people type', () => {
    expect(parseEuro('509')).toBe(50900)
    expect(parseEuro('509,5')).toBe(50950)
    expect(parseEuro('509,50 €')).toBe(50950)
    expect(parseEuro('6.108,00')).toBe(610800)
    expect(parseEuro('6108.00')).toBe(610800)
    expect(parseEuro('1.234')).toBe(123400)
    expect(parseEuro('0')).toBe(0)
    expect(parseEuro(' 12 ,30')).toBe(1230)
    for (const bad of ['', '-5', '1,234', '12,345', 'abc', '1.23.4', '100000,00']) expect(parseEuro(bad), bad).toBeNull()
  })
})

describe('the letter layout', () => {
  const texts: LetterTexts = {
    name: 'Kita Sonnenschein', address: 'Hauptstr. 1\n12345 Musterstadt', phone: '06221 12345', email: 'kita@example.org',
    website: '', bank: 'Sparkasse', iban: 'DE00 1234', bic: 'SPKADE', extra: '',
  }

  it('prints the head line by line in the chosen order, skipping empty parts', () => {
    expect(letterHeadLines(['phone', 'name', 'address', 'website'], texts)).toEqual(['Tel. 06221 12345', 'Kita Sonnenschein', 'Hauptstr. 1', '12345 Musterstadt'])
    expect(letterHeadLines([], texts)).toEqual([])
  })

  it('joins the sender line with „ · “', () => {
    expect(letterInlineLine(['name', 'address'], texts)).toBe('Kita Sonnenschein · Hauptstr. 1, 12345 Musterstadt')
  })

  it('keeps a short foot in one line and splits a long one in two', () => {
    expect(letterFootLines(['name', 'phone'], texts)).toEqual(['Kita Sonnenschein · Tel. 06221 12345'])
    const long = letterFootLines(['name', 'address', 'phone', 'email', 'bank', 'iban', 'bic'], { ...texts, extra: '', name: 'Evangelischer Kindergarten Sonnenschein am Park' })
    expect(long).toHaveLength(2)
    expect(long.join(' · ')).toBe('Evangelischer Kindergarten Sonnenschein am Park · Hauptstr. 1, 12345 Musterstadt · Tel. 06221 12345 · E-Mail: kita@example.org · Sparkasse · IBAN DE00 1234 · BIC SPKADE')
    expect(letterFootLines(['website'], texts)).toEqual([])
  })

  it('builds the address block from the child’s address', () => {
    expect(defaultLetterAddress('Sonne', 'Hauptstr. 1, 12345 Musterstadt')).toBe('An Familie Sonne\nHauptstr. 1\n12345 Musterstadt')
    expect(defaultLetterAddress('Sonne', 'Hauptstr. 1\n12345 Musterstadt')).toBe('An Familie Sonne\nHauptstr. 1\n12345 Musterstadt')
    expect(defaultLetterAddress('Sonne', '')).toBe('An Familie Sonne')
  })
})

describe('the wording of the letter', () => {
  const content: CareFeeLetterContent = {
    year: 2025, from: '2025-01-01', to: '2025-12-31', letterDate: '2026-01-15', address: 'An Familie Sonne',
    salutation: 'Sehr geehrte Familie Sonne,', childWord: 'daughter', childFirstName: 'Mia', childBirthDate: '2021-03-04',
    parentTotalCents: 610800, monthlyParentCents: 50900, mealTotalCents: 120000, monthlyMealCents: 10000, mealsIncluded: true,
    place: 'Musterstadt', signer: 'Anna Leitung',
  }

  it('follows the example letter, meals included', () => {
    expect(careFeeLetterParts(content)).toMatchObject({
      subject: 'Betreuungskosten vom 01.01.2025 bis 31.12.2025 für Ihre Tochter Mia',
      born: 'geboren am 04.03.2021', intro: 'Für die Betreuung Ihrer Tochter Mia, wurden für das', year: 'Jahr 2025',
      range: '(vom 01.01.2025 - 31.12.2025)', amount: '6.108,00 €', paid: 'Elternbeitrag, von Ihnen bezahlt.',
      monthly: 'Ihr monatlicher Elternbeitrag beträgt 509,00 €/mtl.', meals: 'Im Beitrag sind 100,00 €/mtl. Verpflegung enthalten.',
      total: null, dateLine: 'Musterstadt, den 15.01.2026', closing: 'Mit freundlichen Grüßen',
    })
  })

  it('adds the meals and the sum when they are paid on top', () => {
    const parts = careFeeLetterParts({ ...content, mealsIncluded: false, childWord: 'son', childFirstName: 'Ben' })
    expect(parts.subject).toBe('Betreuungskosten vom 01.01.2025 bis 31.12.2025 für Ihren Sohn Ben')
    expect(parts.meals).toBe('Zusätzlich wurden für die Verpflegung 1.200,00 € (100,00 €/mtl.) bezahlt.')
    expect(parts.total).toBe('Gesamt: 7.308,00 €')
  })
})

describe('the print page of the letter', () => {
  const source = readFileSync('app/pages/print/children/care-fees/[id].vue', 'utf8').replace(/\r\n/g, '\n')

  it('prints A4 portrait (main.css forces landscape) with the margins, Kopf and Fuß kept with the letter', () => {
    expect(source).toContain('@page { size: A4 portrait !important')
    expect(source).toContain('careFeeLetterParts(data.value.content)')
    expect(source).toContain('data.layout.headLines')
    expect(source).toContain('data.layout.footLines')
    expect(source).toContain('/api/care-fee-letters/')
    expect(source).toContain('<PrintActions')
  })
})
