import { recordStart } from './children'
import { daysInMonth, isValidIsoDate, parseIsoDate, toIsoDate } from './dates'
import type { IsoDate } from './types'

/**
 * Betreuungskosten (Elternbeitrag und Verpflegung) per Betreuungsform and the „Betreuungskosten-Bescheinigung“ for the
 * parents (docs/BETRIEB.md „Betreuungskosten-Bescheinigung“). Money is always whole cents.
 *
 * Every Betreuungsform has dated prices (`CareFeeVersion`): from `validFrom` on, the monthly parent fee, the monthly meal
 * fee and whether the meals are included in the parent fee. A month uses the price valid on its 1st (when none is valid
 * then – the first price starts later in the month – the one valid on the month's first care day); the mode „tagesgenau“
 * prices every day by itself.
 *
 * How the month of entry and of exit count is the facility's choice (`CareFeeMonthMode`):
 * - 'full' „voller Monat“: every month with at least one care day counts in full;
 * - 'half15' „ab dem 15. halber Monat“: entry up to the 15th = full month, later = half; exit up to the 15th = half,
 *   later = full (entry and exit in the same month: the smaller share);
 * - 'daily' „tagesgenau“: the calendar days of care ÷ the calendar days of the month (29 in a leap February).
 */
export const CARE_FEE_MONTH_MODES = ['full', 'half15', 'daily'] as const
export type CareFeeMonthMode = typeof CARE_FEE_MONTH_MODES[number]
export const DEFAULT_CARE_FEE_MONTH_MODE: CareFeeMonthMode = 'full'

/** The largest amount a price or a letter field takes: 99.999,99 €. */
export const CARE_FEE_MAX_CENTS = 9_999_999

export interface CareFeeVersion {
  validFrom: IsoDate
  parentFeeCents: number
  mealFeeCents: number
  mealsIncluded: boolean
}

/** One month of the calculation: the care days in it, the share counted and the amounts. */
export interface CareFeeMonthLine {
  month: number
  from: IsoDate
  to: IsoDate
  /** 0 < share ≤ 1 (half months 0.5; „tagesgenau“ days ÷ days of the month). */
  share: number
  parentCents: number
  mealCents: number
  /** The price's „Verpflegung im Beitrag enthalten“; null when no price is entered for the month. */
  mealsIncluded: boolean | null
  /** No price is entered for (a day of) the month: its amounts are 0 until one is. */
  missing: boolean
}

export interface CareFeeCalculation {
  months: CareFeeMonthLine[]
  /** The parent fee of all months. */
  parentTotalCents: number
  /**
   * The meal fee of the period: with meals included (the letter's flag) of every month, otherwise only of the months
   * whose price does not include them (those were paid on top).
   */
  mealTotalCents: number
  /** The full monthly fee of the latest priced month (not its share): „Ihr monatlicher Elternbeitrag beträgt …“. */
  monthlyParentCents: number
  monthlyMealCents: number
  /** That latest price's „Verpflegung im Beitrag enthalten“ (true when no month is priced). */
  mealsIncluded: boolean
  missingMonths: number[]
}

/** The price valid on `day`: the latest one starting on or before it; null before the first. */
export function careFeeVersionOn<T extends CareFeeVersion>(versions: readonly T[], day: IsoDate): T | null {
  let found: T | null = null
  for (const version of versions) {
    if (version.validFrom <= day && (found === null || version.validFrom > found.validFrom)) found = version
  }
  return found
}

/**
 * The share of a month with care from `from` to `to` (both inside the month, `from` ≤ `to`), by the facility's mode.
 * A period starting on the 1st is no entry, one ending on the month's last day no exit.
 */
export function careFeeMonthShare(mode: CareFeeMonthMode, from: IsoDate, to: IsoDate): number {
  const start = parseIsoDate(from)
  const end = parseIsoDate(to)
  if (mode === 'full') return 1
  if (mode === 'daily') return (end.day - start.day + 1) / daysInMonth(start.year, start.month)
  // Entry on the 1st and exit on the month's last day are no entry or exit at all (both fall under the rule anyway).
  const entryShare = start.day <= 15 ? 1 : 0.5
  const exitShare = end.day > 15 ? 1 : 0.5
  return Math.min(entryShare, exitShare)
}

/**
 * The month-by-month calculation for care from `from` to `to` (valid days, `from` ≤ `to`; a letter's period lies in
 * one year, but any span works). Rounded to cents per month.
 */
export function computeCareFees(input: {
  from: IsoDate
  to: IsoDate
  versions: readonly CareFeeVersion[]
  mode: CareFeeMonthMode
}): CareFeeCalculation {
  const { from, to, versions, mode } = input
  const months: CareFeeMonthLine[] = []
  if (isValidIsoDate(from) && isValidIsoDate(to) && from <= to) {
    let { year, month } = parseIsoDate(from)
    const last = parseIsoDate(to)
    while (year < last.year || (year === last.year && month <= last.month)) {
      const length = daysInMonth(year, month)
      const monthStart = toIsoDate(year, month, 1)
      const monthEnd = toIsoDate(year, month, length)
      const lineFrom = from > monthStart ? from : monthStart
      const lineTo = to < monthEnd ? to : monthEnd
      months.push(monthLine(month, lineFrom, lineTo, monthStart, versions, mode))
      month++
      if (month > 12) {
        month = 1
        year++
      }
    }
  }
  const priced = months.filter(line => !line.missing)
  const latest = priced.length ? careFeeVersionOn(versions, priced.at(-1)!.to) : null
  const mealsIncluded = latest?.mealsIncluded ?? true
  return {
    months,
    parentTotalCents: sum(months.map(line => line.parentCents)),
    mealTotalCents: sum(months.filter(line => mealsIncluded || line.mealsIncluded === false).map(line => line.mealCents)),
    monthlyParentCents: latest?.parentFeeCents ?? 0,
    monthlyMealCents: latest?.mealFeeCents ?? 0,
    mealsIncluded,
    missingMonths: months.filter(line => line.missing).map(line => line.month),
  }
}

function monthLine(
  month: number, from: IsoDate, to: IsoDate, monthStart: IsoDate, versions: readonly CareFeeVersion[], mode: CareFeeMonthMode,
): CareFeeMonthLine {
  const share = careFeeMonthShare(mode, from, to)
  const empty = { month, from, to, share, parentCents: 0, mealCents: 0, mealsIncluded: null, missing: true }
  if (mode === 'daily') {
    // Every day by its own price, each day 1/length of that price's month fee.
    const { year, day: firstDay } = parseIsoDate(from)
    const lastDay = parseIsoDate(to).day
    const length = daysInMonth(year, month)
    let parent = 0
    let meal = 0
    let version: CareFeeVersion | null = null
    for (let day = firstDay; day <= lastDay; day++) {
      version = careFeeVersionOn(versions, toIsoDate(year, month, day))
      if (!version) return empty
      parent += version.parentFeeCents
      meal += version.mealFeeCents
    }
    return {
      month, from, to, share, parentCents: Math.round(parent / length), mealCents: Math.round(meal / length),
      mealsIncluded: version!.mealsIncluded, missing: false,
    }
  }
  const version = careFeeVersionOn(versions, monthStart) ?? careFeeVersionOn(versions, from)
  if (!version) return empty
  return {
    month, from, to, share, parentCents: Math.round(version.parentFeeCents * share), mealCents: Math.round(version.mealFeeCents * share),
    mealsIncluded: version.mealsIncluded, missing: false,
  }
}

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0)

/**
 * The letter's default period in `year`: from the record's first day in this facility (entry, or the day it was moved
 * in – months in another facility count nothing) or 1 January, to the leaving day or 31 December. null: no care in
 * that year (no entry day yet, entry after the year, left before it).
 */
export function defaultCareFeePeriod(
  year: number, child: { entryDate: IsoDate | null; facilitySince: IsoDate | null; leftOn: IsoDate | null },
): { from: IsoDate; to: IsoDate } | null {
  const start = recordStart(child)
  if (start === null) return null
  const yearStart = toIsoDate(year, 1, 1)
  const yearEnd = toIsoDate(year, 12, 31)
  const from = start > yearStart ? start : yearStart
  const to = child.leftOn !== null && child.leftOn < yearEnd ? child.leftOn : yearEnd
  return from <= to ? { from, to } : null
}

/** „6.108,00 €“: whole cents in German notation, with thousands dots. */
export function formatEuro(cents: number): string {
  const abs = Math.abs(Math.round(cents))
  const euros = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  return `${cents < 0 ? '−' : ''}${euros},${String(abs % 100).padStart(2, '0')} €`
}

/** An amount as it stands in an input field: „6108,00“. */
export function euroInput(cents: number): string {
  return `${Math.floor(cents / 100)},${String(cents % 100).padStart(2, '0')}`
}

/**
 * A typed amount in cents: „509“, „509,5“, „509,50“, „6.108,00“, „6108.00“, „1.234 €“; 0 is allowed. null when it is
 * not a readable amount (negative, more than two decimals, above CARE_FEE_MAX_CENTS).
 */
export function parseEuro(text: string): number | null {
  let value = text.replace(/€|euro/gi, '').replace(/\s/g, '')
  if (value === '') return null
  if (value.includes(',')) {
    // Comma as decimal separator: dots can only be thousands separators.
    if (!/^\d{1,3}(?:\.\d{3})*(?:,\d{0,2})?$|^\d+(?:,\d{0,2})?$/.test(value)) return null
    value = value.replace(/\./g, '').replace(',', '.')
  }
  else if (/^\d{1,3}(?:\.\d{3})+$/.test(value)) value = value.replace(/\./g, '')
  const match = /^(\d+)(?:\.(\d{0,2}))?$/.exec(value)
  if (!match) return null
  const cents = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'))
  return Number.isSafeInteger(cents) && cents <= CARE_FEE_MAX_CENTS ? cents : null
}

/**
 * How the letter names the child: „Ihre Tochter“, „Ihren Sohn“, „Ihr Kind“. The record stores no gender, so the dialog
 * asks (default „Kind“).
 */
export const CHILD_WORDS = ['daughter', 'son', 'child'] as const
export type ChildWord = typeof CHILD_WORDS[number]

/** The phrases of the letter for the child word: accusative („für Ihre Tochter“) and genitive („Betreuung Ihrer Tochter“). */
export const CHILD_WORD_PHRASES: Record<ChildWord, { accusative: string; genitive: string }> = {
  daughter: { accusative: 'Ihre Tochter', genitive: 'Ihrer Tochter' },
  son: { accusative: 'Ihren Sohn', genitive: 'Ihres Sohnes' },
  child: { accusative: 'Ihr Kind', genitive: 'Ihres Kindes' },
}

/**
 * The parts of a facility's letters that the Kopf, the Absenderzeile and the Fußzeile may show, in the order of the
 * settings form; each chosen part with a value is printed (an empty value is skipped).
 */
export const LETTER_ITEMS = ['name', 'address', 'phone', 'email', 'website', 'bank', 'iban', 'bic', 'extra'] as const
export type LetterItem = typeof LETTER_ITEMS[number]

export interface LetterTexts {
  name: string
  /** Several lines (street, postcode and place). */
  address: string
  phone: string
  email: string
  website: string
  bank: string
  iban: string
  bic: string
  extra: string
}

/** The longest value of one letter field (the address and the free line: a few lines). */
export const LETTER_TEXT_MAX = 300

/** A part as printed: „Tel. …“, „IBAN …“; the address as its lines. */
function itemLines(item: LetterItem, texts: LetterTexts): string[] {
  const value = texts[item].trim()
  if (!value) return []
  if (item === 'address') return value.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  if (item === 'phone') return [`Tel. ${value}`]
  if (item === 'email') return [`E-Mail: ${value}`]
  if (item === 'iban') return [`IBAN ${value}`]
  if (item === 'bic') return [`BIC ${value}`]
  return [value]
}

/** The Kopf: one line per chosen part (the address with all its lines), in the chosen order. */
export function letterHeadLines(items: readonly LetterItem[], texts: LetterTexts): string[] {
  return items.flatMap(item => itemLines(item, texts))
}

/** The Absenderzeile above the address, or a Fußzeile line: the chosen parts in one line, joined with „ · “. */
export function letterInlineLine(items: readonly LetterItem[], texts: LetterTexts): string {
  return items.map(item => itemLines(item, texts).join(', ')).filter(Boolean).join(' · ')
}

/**
 * The Fußzeile: the chosen parts joined with „ · “, centred, in one line, or in two when it is long (more than
 * FOOT_LINE_CHARS): the first half of the parts in the first line.
 */
export const FOOT_LINE_CHARS = 110
export function letterFootLines(items: readonly LetterItem[], texts: LetterTexts): string[] {
  const parts = items.map(item => itemLines(item, texts).join(', ')).filter(Boolean)
  const whole = parts.join(' · ')
  if (!whole) return []
  if (whole.length <= FOOT_LINE_CHARS || parts.length < 2) return [whole]
  // The split that keeps the longer line shortest.
  let best = 1
  let bestLength = Infinity
  for (let index = 1; index < parts.length; index++) {
    const longer = Math.max(parts.slice(0, index).join(' · ').length, parts.slice(index).join(' · ').length)
    if (longer < bestLength) {
      best = index
      bestLength = longer
    }
  }
  return [parts.slice(0, best).join(' · '), parts.slice(best).join(' · ')]
}

/** Page margins of a letter in millimetres (the text area on the facility's letterhead paper). */
export interface LetterMargins { top: number; bottom: number; left: number; right: number }
export const DEFAULT_LETTER_MARGINS: LetterMargins = { top: 50, bottom: 40, left: 25, right: 20 }
/** Each margin 5–120 mm (the head and the foot are printed inside the top and the bottom margin). */
export const LETTER_MARGIN_MIN = 5
export const LETTER_MARGIN_MAX = 120

/** The anonymous address block of the letter: „An Familie Sonne“ and the child's address split into lines. */
export function defaultLetterAddress(lastName: string, address: string): string {
  const trimmed = address.trim()
  const lines = trimmed.includes('\n') ? trimmed.split(/\r?\n/) : trimmed.split(/,\s*/)
  return [`An Familie ${lastName}`, ...lines.map(line => line.trim()).filter(Boolean)].join('\n')
}

/** The letter's title in the child's documents: „Betreuungskosten 2025“. */
export const careFeeDocumentTitle = (year: number) => `Betreuungskosten ${year}`
/** The document type the stored copy is filed under (created for the facility when it has none of that name). */
export const CARE_FEE_DOCUMENT_TYPE = 'Betreuungskosten'

/** A letter's values as printed: computed by the server, every one changeable by hand before printing. */
export interface CareFeeLetterContent {
  year: number
  from: IsoDate
  to: IsoDate
  letterDate: IsoDate
  /** The address block, line by line („An Familie …“, street, place). */
  address: string
  salutation: string
  childWord: ChildWord
  childFirstName: string
  childBirthDate: IsoDate
  parentTotalCents: number
  monthlyParentCents: number
  mealTotalCents: number
  monthlyMealCents: number
  mealsIncluded: boolean
  place: string
  signer: string
}

/** The letter settings as they were when a letter was printed (kept with it). */
export interface LetterLayout {
  headLines: string[]
  senderLine: string
  footLines: string[]
  margins: LetterMargins
}

/** 22.08.2023 */
export function germanDate(day: IsoDate): string {
  const { year, month, day: dayOfMonth } = parseIsoDate(day)
  return `${String(dayOfMonth).padStart(2, '0')}.${String(month).padStart(2, '0')}.${year}`
}

/**
 * The wording of the „Betreuungskosten-Bescheinigung“ (as the facility's paper letter): the bold subject with the
 * birthday, the sentence with the year, the period and the amount in the middle, the monthly fee, the meals (included:
 * „Im Beitrag sind … enthalten.“, only when there is a meal fee; paid on top: what was paid for them and the total), the
 * place and date line and the closing. null parts are not printed.
 */
export function careFeeLetterParts(content: CareFeeLetterContent) {
  const phrases = CHILD_WORD_PHRASES[content.childWord]
  const from = germanDate(content.from)
  const to = germanDate(content.to)
  const mealsOnTop = !content.mealsIncluded && content.mealTotalCents > 0
  const place = content.place.trim()
  return {
    subject: `Betreuungskosten vom ${from} bis ${to} für ${phrases.accusative} ${content.childFirstName}`,
    born: `geboren am ${germanDate(content.childBirthDate)}`,
    intro: `Für die Betreuung ${phrases.genitive} ${content.childFirstName}, wurden für das`,
    year: `Jahr ${content.year}`,
    range: `(vom ${from} - ${to})`,
    amount: formatEuro(content.parentTotalCents),
    paid: 'Elternbeitrag, von Ihnen bezahlt.',
    monthly: `Ihr monatlicher Elternbeitrag beträgt ${formatEuro(content.monthlyParentCents)}/mtl.`,
    meals: content.mealsIncluded
      ? (content.monthlyMealCents > 0 ? `Im Beitrag sind ${formatEuro(content.monthlyMealCents)}/mtl. Verpflegung enthalten.` : null)
      : mealsOnTop ? `Zusätzlich wurden für die Verpflegung ${formatEuro(content.mealTotalCents)} (${formatEuro(content.monthlyMealCents)}/mtl.) bezahlt.` : null,
    total: mealsOnTop ? `Gesamt: ${formatEuro(content.parentTotalCents + content.mealTotalCents)}` : null,
    dateLine: `${place ? `${place}, den` : 'Den'} ${germanDate(content.letterDate)}`,
    closing: 'Mit freundlichen Grüßen',
  }
}
