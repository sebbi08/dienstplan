import { recordStart, type ChildGender } from './children'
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
 *
 * A move to another facility of the Träger (Kinderakte → „In andere Einrichtung verschieben“: the old record ends the day
 * before the move day, the new one starts on it) is no entry or exit for the parents: the month of the move is paid once,
 * so the two records share it and their shares add up to one month (`moveIn` on the new record's first month):
 * - 'full': the month belongs to the facility the child was in on the 1st – the old one counts it in full, the new one
 *   starts with the next month (a move on the 1st: the new one counts it, the old one ended the month before);
 * - 'half15': the old record counts its exit as always (last day up to the 15th = half, later = full), the new one the
 *   rest: a move day up to the 16th = half a month (old: last day up to the 15th = half), later = nothing (old: full);
 * - 'daily': each record its own days; the new record's part is the whole month's amount minus the old record's (rounded
 *   as the old record rounds it), so the two add up to the month to the cent.
 * In general the new record counts what its exit rule allows for the whole stay in the month less what the old record
 * counted by the old facility's rule (`oldMode`: each facility chooses its own) – so the two add up to one month for any
 * pair of rules, and a child that also leaves in that month never counts more than the exit allows. The amount is the
 * month's price for the allowed share less the one for the old share, each rounded as the old record rounds it. This
 * holds only for a move that ended a running stay (the old record's last day is the day before); the caller passes
 * `moveIn` only then.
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
  /**
   * 0 ≤ share ≤ 1 (half months 0.5; „tagesgenau“ days ÷ days of the month); 0 only for the month of a move in that the
   * old facility counts (`moveIn`).
   */
  share: number
  parentCents: number
  mealCents: number
  /** The price's „Verpflegung im Beitrag enthalten“; null when no price is entered for the month. */
  mealsIncluded: boolean | null
  /**
   * No price is entered for the month (or, „tagesgenau“, for some of its days): its amounts are 0 (the priced days' share)
   * until one is.
   */
  missing: boolean
}

export interface CareFeeCalculation {
  months: CareFeeMonthLine[]
  /** The parent fee of all months. */
  parentTotalCents: number
  /** The meals paid on top of the fee: of each month whose price does not include them (each month by its own price). */
  mealTotalCents: number
  /** The full monthly fee of the last counted month's price (not its share): „Ihr monatlicher Elternbeitrag beträgt …“. */
  monthlyParentCents: number
  /** That price's monthly meal fee („Im Beitrag sind … Verpflegung enthalten“ when it includes them). */
  monthlyMealCents: number
  /** That price's „Verpflegung im Beitrag enthalten“ (true when no month is priced). */
  mealsIncluded: boolean
  /** The monthly meal fee of the months paid on top when they all had the same one, else 0 (and 0 without such months). */
  mealsOnTopMonthlyCents: number
  /** The months whose meals were paid on top (counted months only). */
  mealsOnTopMonths: number[]
  /** The counted months differ in „Verpflegung im Beitrag enthalten“ (the price changed in the year). */
  mixedMeals: boolean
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
 * A period starting on the 1st is no entry, one ending on the month's last day no exit. `moveIn`: `from` is the day the
 * child was moved in from another facility, which counts the rest of the month (see above).
 */
export function careFeeMonthShare(
  mode: CareFeeMonthMode, from: IsoDate, to: IsoDate, moveIn = false, oldMode: CareFeeMonthMode = mode,
): number {
  const start = parseIsoDate(from)
  const end = parseIsoDate(to)
  if (mode === 'daily' && (!moveIn || oldMode === 'daily')) return (end.day - start.day + 1) / daysInMonth(start.year, start.month)
  if (moveIn) {
    const { allowed, old } = moveShares(mode, oldMode, from, to)
    return Math.max(0, allowed - old)
  }
  const exitShare = mode === 'full' || end.day > 15 ? 1 : 0.5
  const entryShare = mode === 'full' || start.day <= 15 ? 1 : 0.5
  return Math.min(entryShare, exitShare)
}

/**
 * The month of a move in on `from`: what the new record's exit rule allows for the whole stay in the month (from the
 * 1st to `to`) and what the old record counted by its own rule for its last days (to the day before `from`).
 */
function moveShares(mode: CareFeeMonthMode, oldMode: CareFeeMonthMode, from: IsoDate, to: IsoDate): { allowed: number; old: number } {
  const start = parseIsoDate(from)
  const end = parseIsoDate(to)
  const length = daysInMonth(start.year, start.month)
  const allowed = mode === 'daily' ? end.day / length : mode === 'full' || end.day > 15 ? 1 : 0.5
  const lastOld = start.day - 1
  const old = lastOld === 0 ? 0 : oldMode === 'daily' ? lastOld / length : oldMode === 'full' || lastOld > 15 ? 1 : 0.5
  return { allowed, old }
}

/** The price a month line is counted with: the one on the 1st (or, none yet, on the first care day); „tagesgenau“ the last day's. */
function lineVersion(mode: CareFeeMonthMode, line: CareFeeMonthLine, versions: readonly CareFeeVersion[]): CareFeeVersion | null {
  if (mode === 'daily') return careFeeVersionOn(versions, line.to)
  return careFeeVersionOn(versions, `${line.from.slice(0, 8)}01`) ?? careFeeVersionOn(versions, line.from)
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
  /** `from` is the day the child was moved in from another facility (no entry: the month of the move is shared). */
  moveIn?: boolean
  /** The old facility's rule for that month (default: `mode`). */
  oldMode?: CareFeeMonthMode
}): CareFeeCalculation {
  const { from, to, versions, mode, moveIn = false, oldMode = mode } = input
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
      months.push(monthLine(month, lineFrom, lineTo, monthStart, versions, mode, moveIn && lineFrom === from ? oldMode : null))
      month++
      if (month > 12) {
        month = 1
        year++
      }
    }
  }
  // The counted months with a price (a month of a move in that the old facility counts is not counted here).
  const counted = months.filter(line => line.share > 0 && line.mealsIncluded !== null)
  const latest = counted.length ? lineVersion(mode, counted.at(-1)!, versions) : null
  const onTop = counted.filter(line => line.mealsIncluded === false)
  const onTopFees = new Set(onTop.map(line => lineVersion(mode, line, versions)?.mealFeeCents ?? 0))
  return {
    months,
    parentTotalCents: sum(months.map(line => line.parentCents)),
    mealTotalCents: sum(onTop.map(line => line.mealCents)),
    monthlyParentCents: latest?.parentFeeCents ?? 0,
    monthlyMealCents: latest?.mealFeeCents ?? 0,
    mealsIncluded: latest?.mealsIncluded ?? true,
    mealsOnTopMonthlyCents: onTopFees.size === 1 ? [...onTopFees][0]! : 0,
    mealsOnTopMonths: onTop.map(line => line.month),
    mixedMeals: onTop.length > 0 && onTop.length < counted.length,
    missingMonths: months.filter(line => line.missing && line.share > 0).map(line => line.month),
  }
}

function monthLine(
  month: number, from: IsoDate, to: IsoDate, monthStart: IsoDate, versions: readonly CareFeeVersion[], mode: CareFeeMonthMode,
  /** The old facility's rule when this month is the month of a move in (from `from` on), else null. */
  moveOldMode: CareFeeMonthMode | null,
): CareFeeMonthLine {
  const moveIn = moveOldMode !== null
  const share = careFeeMonthShare(mode, from, to, moveIn, moveOldMode ?? mode)
  if (moveIn && !(mode === 'daily' && moveOldMode === 'daily')) {
    // The month's price for the share the exit allows less the one for the old record's share (rounded as it rounds).
    const { allowed, old } = moveShares(mode, moveOldMode, from, to)
    const version = careFeeVersionOn(versions, monthStart) ?? careFeeVersionOn(versions, from)
    if (!version) return { month, from, to, share, parentCents: 0, mealCents: 0, mealsIncluded: null, missing: true }
    const part = (fee: number) => (share === 0 ? 0 : Math.max(0, Math.round(fee * allowed) - Math.round(fee * old)))
    return {
      month, from, to, share, parentCents: part(version.parentFeeCents), mealCents: part(version.mealFeeCents),
      mealsIncluded: version.mealsIncluded, missing: false,
    }
  }
  if (mode === 'daily') {
    // Every day by its own price, each day 1/length of that price's month fee; days before the first price count 0.
    const { year, day: firstDay } = parseIsoDate(from)
    const lastDay = parseIsoDate(to).day
    const length = daysInMonth(year, month)
    const sums = (first: number, last: number) => {
      let parentSum = 0
      let mealSum = 0
      let gap = false
      let lastVersion: CareFeeVersion | null = null
      for (let day = first; day <= last; day++) {
        const dayVersion = careFeeVersionOn(versions, toIsoDate(year, month, day))
        if (!dayVersion) {
          gap = true
          continue
        }
        lastVersion = dayVersion
        parentSum += dayVersion.parentFeeCents
        mealSum += dayVersion.mealFeeCents
      }
      return { parentSum, mealSum, gap, lastVersion }
    }
    const own = sums(firstDay, lastDay)
    let parentCents = Math.round(own.parentSum / length)
    let mealCents = Math.round(own.mealSum / length)
    if (moveIn && firstDay > 1) {
      // The old record rounded days 1 … firstDay − 1 by themselves: this part is what is left of those days and these.
      const before = sums(1, firstDay - 1)
      const together = sums(1, lastDay)
      if (!before.gap && !own.gap) {
        parentCents = Math.round(together.parentSum / length) - Math.round(before.parentSum / length)
        mealCents = Math.round(together.mealSum / length) - Math.round(before.mealSum / length)
      }
    }
    return { month, from, to, share, parentCents, mealCents, mealsIncluded: own.lastVersion?.mealsIncluded ?? null, missing: own.gap }
  }
  const version = careFeeVersionOn(versions, monthStart) ?? careFeeVersionOn(versions, from)
  if (!version) return { month, from, to, share, parentCents: 0, mealCents: 0, mealsIncluded: null, missing: true }
  return {
    month, from, to, share, parentCents: Math.round(version.parentFeeCents * share), mealCents: Math.round(version.mealFeeCents * share),
    mealsIncluded: version.mealsIncluded, missing: false,
  }
}

/** „Januar bis August“, „Januar, März und Mai bis Juli“: months (1–12, ascending) in runs. */
export function monthSpanLabel(months: readonly number[], names: readonly string[]): string {
  const runs: [number, number][] = []
  for (const month of months) {
    const last = runs.at(-1)
    if (last && month === last[1] + 1) last[1] = month
    else runs.push([month, month])
  }
  const parts = runs.map(([first, last]) => (first === last ? names[first - 1]! : `${names[first - 1]} bis ${names[last - 1]}`))
  return parts.length < 2 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} und ${parts.at(-1)}`
}

/** The German month names (the letter's wording). */
export const MONTH_NAMES = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'] as const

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
 * How the letter names the child: „Ihre Tochter“, „Ihren Sohn“, „Ihr Kind“. A new letter starts with the word for the
 * record's „Geschlecht“ (`childWordFor`); the dialog can change it, and a stored letter keeps its word.
 */
export const CHILD_WORDS = ['daughter', 'son', 'child'] as const
export type ChildWord = typeof CHILD_WORDS[number]

/** The word a new letter starts with: Mädchen → „Tochter“, Junge → „Sohn“, keine Angabe → „Kind“. */
export function childWordFor(gender: ChildGender | null): ChildWord {
  return gender === 'girl' ? 'daughter' : gender === 'boy' ? 'son' : 'child'
}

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
  /** The meals paid on top of the fee in the period (0: none): „Zusätzlich wurden für die Verpflegung … bezahlt.“ */
  mealTotalCents: number
  /** The monthly meal fee in the fee („Im Beitrag sind … €/mtl. Verpflegung enthalten.“ with `mealsIncluded`). */
  monthlyMealCents: number
  mealsIncluded: boolean
  /** The monthly meal fee paid on top, printed in brackets after their sum (0: none printed). */
  mealsOnTopMonthlyCents: number
  /** The months the meals were paid on top when not the whole period („Januar bis August“; empty: the whole period). */
  mealsOnTopMonths: string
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
 * „Im Beitrag sind … enthalten.“, only when there is a meal fee; paid on top – in the whole period or in some months
 * when the price changed in the year –: what was paid for them, with their months, and the total), the place and date
 * line and the closing. null parts are not printed.
 */
export function careFeeLetterParts(content: CareFeeLetterContent) {
  const phrases = CHILD_WORD_PHRASES[content.childWord]
  const from = germanDate(content.from)
  const to = germanDate(content.to)
  const mealsOnTop = content.mealTotalCents > 0
  const onTopMonthly = content.mealsOnTopMonthlyCents ?? 0
  const onTopMonths = (content.mealsOnTopMonths ?? '').trim()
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
    meals: content.mealsIncluded && content.monthlyMealCents > 0
      ? `Im Beitrag sind ${formatEuro(content.monthlyMealCents)}/mtl. Verpflegung enthalten.`
      : null,
    mealsOnTop: mealsOnTop
      ? `Zusätzlich wurden für die Verpflegung ${formatEuro(content.mealTotalCents)}${onTopMonthly > 0 ? ` (${formatEuro(onTopMonthly)}/mtl.)` : ''}${onTopMonths ? ` für ${onTopMonths}` : ''} bezahlt.`
      : null,
    total: mealsOnTop ? `Gesamt: ${formatEuro(content.parentTotalCents + content.mealTotalCents)}` : null,
    dateLine: `${place ? `${place}, den` : 'Den'} ${germanDate(content.letterDate)}`,
    closing: 'Mit freundlichen Grüßen',
  }
}
