import {
  careFeeLetterParts, CHILD_WORD_PHRASES, formatEuro, germanDate, type CareFeeLetterContent, type ChildWord, type LetterLayout, type LetterMargins,
} from './careFees'
import type { CertificateLineKind } from './certificateLetter'

/**
 * The texts of the „Betreuungskosten-Bescheinigung“ (docs/BETRIEB.md „Betreuungskosten-Bescheinigung“): the standard text
 * (the original one below, or the facility's own from Einstellungen → Einrichtung → „Briefe“) with placeholders in square
 * brackets, and the single letter, in which every text can be changed by hand.
 *
 * Plain text only: a text is a string with line breaks; the pages render it escaped. A placeholder's value is inserted
 * once and never read again as text with placeholders (a child called „[Jahr]“ stays „[Jahr]“).
 *
 * In the single letter an untouched text follows the fields of the dialog (amounts, period, …). A text changed by hand
 * stays as written; when the standard text for it has changed since, it is `outdated` and the dialog asks to check it.
 *
 * Another letter works the same with its own LetterDefinition (texts and placeholders) and a PreparedLetterContext
 * (certificateLetter.ts, the request for an erweitertes Führungszeugnis); without one a function means the Bescheinigung.
 */

/** The parts between the address and the Fußzeile, in the order of the original letter; 'text' is an own paragraph. */
export const LETTER_LINE_KINDS = [
  'subject', 'born', 'salutation', 'intro', 'year', 'range', 'amount', 'paid', 'monthly', 'meals', 'mealsOnTop', 'total', 'text', 'dateLine',
  'closing', 'signer',
] as const
export type LetterLineKind = typeof LETTER_LINE_KINDS[number] | CertificateLineKind
/** The parts with a fixed place on the sheet (always there, may be empty; the address may not). */
export type LetterZoneKind = 'head' | 'sender' | 'address' | 'foot'
export type LetterTextKind = LetterZoneKind | LetterLineKind

/** One text of a printed letter. */
export interface LetterLine { kind: LetterLineKind; text: string }
/** One text of the standard text: a letter line with placeholders, or the address block. */
export interface LetterTemplateLine { kind: LetterLineKind | 'address'; text: string }

/** At most so many texts in a letter, characters in one text and in all of them together. */
export const LETTER_MAX_LINES = 40
export const LETTER_LINE_MAX = 1000
export const LETTER_TOTAL_MAX = 6000

// ---- Placeholders ----

/** Every placeholder of the standard text, as it stands in the square brackets. */
export const LETTER_PLACEHOLDERS = [
  'Vorname des Kindes', 'Nachname des Kindes', 'Name des Kindes', 'Geburtsdatum', 'Adresse des Kindes', 'Tochter/Sohn',
  'Ihre Tochter/Ihren Sohn', 'Ihrer Tochter/Ihres Sohnes', 'Jahr', 'Zeitraum von', 'Zeitraum bis', 'Elternbeitrag gesamt',
  'Elternbeitrag pro Monat', 'Verpflegung pro Monat', 'Verpflegung zusätzlich gesamt', 'Verpflegung zusätzlich pro Monat in Klammern',
  'für die Monate', 'Gesamtsumme', 'Ort', 'Briefdatum', 'Unterzeichner',
] as const
export type LetterPlaceholder = typeof LETTER_PLACEHOLDERS[number]
export type LetterValues = Record<LetterPlaceholder, string>
/** The values of any letter, by placeholder. */
export type PlaceholderValues = Readonly<Record<string, string>>

const CHILD_WORD_NOUNS: Record<ChildWord, string> = { daughter: 'Tochter', son: 'Sohn', child: 'Kind' }

/** What the letter needs of the child besides its content. */
export interface LetterChild { lastName: string; address: string }

/** The address as lines (typed in several lines or with commas). */
export function letterAddressLines(address: string): string[] {
  const trimmed = address.trim()
  return (trimmed.includes('\n') ? trimmed.split(/\r?\n/) : trimmed.split(/,\s*/)).map(line => line.trim()).filter(Boolean)
}

/** The value of every placeholder for a letter; empty: nothing to print there (see expandLetterText). */
export function letterValues(content: CareFeeLetterContent, child: LetterChild): LetterValues {
  const phrases = CHILD_WORD_PHRASES[content.childWord]
  const onTopMonthly = content.mealsOnTopMonthlyCents ?? 0
  const months = (content.mealsOnTopMonths ?? '').trim()
  return {
    'Vorname des Kindes': content.childFirstName,
    'Nachname des Kindes': child.lastName,
    'Name des Kindes': `${content.childFirstName} ${child.lastName}`,
    'Geburtsdatum': germanDate(content.childBirthDate),
    'Adresse des Kindes': letterAddressLines(child.address).join('\n'),
    'Tochter/Sohn': CHILD_WORD_NOUNS[content.childWord],
    'Ihre Tochter/Ihren Sohn': phrases.accusative,
    'Ihrer Tochter/Ihres Sohnes': phrases.genitive,
    'Jahr': String(content.year),
    'Zeitraum von': germanDate(content.from),
    'Zeitraum bis': germanDate(content.to),
    'Elternbeitrag gesamt': formatEuro(content.parentTotalCents),
    'Elternbeitrag pro Monat': formatEuro(content.monthlyParentCents),
    'Verpflegung pro Monat': formatEuro(content.monthlyMealCents),
    'Verpflegung zusätzlich gesamt': formatEuro(content.mealTotalCents),
    'Verpflegung zusätzlich pro Monat in Klammern': onTopMonthly > 0 ? `(${formatEuro(onTopMonthly)}/mtl.)` : '',
    'für die Monate': months ? `für ${months}` : '',
    'Gesamtsumme': formatEuro(content.parentTotalCents + content.mealTotalCents),
    'Ort': content.place.trim(),
    'Briefdatum': germanDate(content.letterDate),
    'Unterzeichner': content.signer.trim(),
  }
}

const PLACEHOLDER = /\[([^[\]\n]*)\]/g

/**
 * A text with its placeholders filled in, each value inserted once (never searched for placeholders itself). An empty
 * value leaves no gap: the space before it goes too; at the start of a line the comma or space after it goes and the
 * text goes on with a capital letter („[Ort], den …“ without an Ort: „Den …“).
 */
export function expandLetterText(text: string, values: PlaceholderValues): string {
  // Odd parts are the names between the brackets.
  const parts = text.split(PLACEHOLDER)
  let out = ''
  let lineStart = false
  parts.forEach((part, index) => {
    if (index % 2 === 0) {
      let literal = part
      if (lineStart && literal) {
        literal = literal.replace(/^,?[ \t]*/, '')
        literal = literal.charAt(0).toUpperCase() + literal.slice(1)
        lineStart = false
      }
      out += literal
      return
    }
    const value = (Object.hasOwn(values, part) ? values[part] : undefined) ?? `[${part}]`
    if (value === '') {
      if (out === '' || out.endsWith('\n')) lineStart = true
      else if (out.endsWith(' ')) out = out.slice(0, -1)
      return
    }
    out += value
    lineStart = false
  })
  return out
}

/** The placeholders of a text that do not exist (misspelled), each once, as written between the brackets. */
export function unknownPlaceholders(text: string, letter: LetterDefinition = CARE_FEE_LETTER): string[] {
  return [...new Set([...text.matchAll(PLACEHOLDER)].map(match => match[1]!).filter(name => !letter.placeholders.includes(name)))]
}

// ---- The standard text ----

/** The original standard text: gives the letter exactly the wording of careFeeLetterParts (tests/domain/letterTexts.test.ts). */
export const ORIGINAL_LETTER_TEMPLATE: readonly LetterTemplateLine[] = [
  { kind: 'address', text: 'An Familie [Nachname des Kindes]\n[Adresse des Kindes]' },
  { kind: 'subject', text: 'Betreuungskosten vom [Zeitraum von] bis [Zeitraum bis] für [Ihre Tochter/Ihren Sohn] [Vorname des Kindes]' },
  { kind: 'born', text: 'geboren am [Geburtsdatum]' },
  { kind: 'salutation', text: 'Sehr geehrte Familie [Nachname des Kindes],' },
  { kind: 'intro', text: 'Für die Betreuung [Ihrer Tochter/Ihres Sohnes] [Vorname des Kindes], wurden für das' },
  { kind: 'year', text: 'Jahr [Jahr]' },
  { kind: 'range', text: '(vom [Zeitraum von] - [Zeitraum bis])' },
  { kind: 'amount', text: '[Elternbeitrag gesamt]' },
  { kind: 'paid', text: 'Elternbeitrag, von Ihnen bezahlt.' },
  { kind: 'monthly', text: 'Ihr monatlicher Elternbeitrag beträgt [Elternbeitrag pro Monat]/mtl.' },
  { kind: 'meals', text: 'Im Beitrag sind [Verpflegung pro Monat]/mtl. Verpflegung enthalten.' },
  {
    kind: 'mealsOnTop',
    text: 'Zusätzlich wurden für die Verpflegung [Verpflegung zusätzlich gesamt] [Verpflegung zusätzlich pro Monat in Klammern] [für die Monate] bezahlt.',
  },
  { kind: 'total', text: 'Gesamt: [Gesamtsumme]' },
  { kind: 'dateLine', text: '[Ort], den [Briefdatum]' },
  { kind: 'closing', text: 'Mit freundlichen Grüßen' },
  { kind: 'signer', text: '[Unterzeichner]' },
]

/** One letter: its line kinds, its placeholders and its original standard text. */
export interface LetterDefinition {
  kinds: readonly LetterLineKind[]
  placeholders: readonly string[]
  original: readonly LetterTemplateLine[]
}
export const CARE_FEE_LETTER: LetterDefinition = { kinds: LETTER_LINE_KINDS, placeholders: LETTER_PLACEHOLDERS, original: ORIGINAL_LETTER_TEMPLATE }

export const originalLetterTemplate = (letter: LetterDefinition = CARE_FEE_LETTER): LetterTemplateLine[] => letter.original.map(line => ({ ...line }))
export const originalLetterText = (kind: LetterTextKind, letter: LetterDefinition = CARE_FEE_LETTER): string =>
  letter.original.find(line => line.kind === kind)?.text ?? ''

/** The sentences that are printed only when they apply (whatever their text is), with their condition. */
export function letterLineApplies(kind: LetterTextKind, content: CareFeeLetterContent): boolean {
  if (kind === 'meals') return content.mealsIncluded && content.monthlyMealCents > 0
  if (kind === 'mealsOnTop' || kind === 'total') return content.mealTotalCents > 0
  return true
}

/** Without control characters, with „\n“ line breaks, no spaces at line ends and no empty lines around it. */
export function cleanLetterText(text: string): string {
  return text.replace(/\r\n?/g, '\n').replace(/\t/g, ' ')
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u2028\u2029]/g, '')
    .split('\n').map(line => line.trimEnd()).join('\n').trim()
}
/** The non-empty lines of a block (address, Kopf, Fußzeile). */
export const letterBlockLines = (text: string): string[] => cleanLetterText(text).split('\n').map(line => line.trim()).filter(Boolean)

/** What is wrong with a list of texts; `kind` names the text, `name` the placeholder. */
export interface LetterTextProblem {
  code: 'letter_texts_too_long' | 'letter_texts_invalid' | 'letter_placeholder_unknown' | 'letter_placeholder_bracket'
  kind?: LetterTextKind
  name?: string
}

/** The number and the length of texts: at most LETTER_MAX_LINES, each at most LETTER_LINE_MAX, together LETTER_TOTAL_MAX. */
export function letterLengthProblem(texts: readonly { kind: LetterTextKind; text: string }[]): LetterTextProblem | null {
  if (texts.length > LETTER_MAX_LINES) return { code: 'letter_texts_too_long' }
  const long = texts.find(line => line.text.length > LETTER_LINE_MAX)
  if (long) return { code: 'letter_texts_too_long', kind: long.kind }
  return texts.reduce((sum, line) => sum + line.text.length, 0) > LETTER_TOTAL_MAX ? { code: 'letter_texts_too_long' } : null
}

/** Known kinds, each but the own paragraphs at most once. */
export function letterKindsValid(texts: readonly { kind: string }[], known: readonly string[]): boolean {
  const single = texts.map(line => line.kind).filter(kind => kind !== 'text')
  return texts.every(line => known.includes(line.kind)) && new Set(single).size === single.length
}

/** The bracket mistakes of one text of the standard text: a placeholder that does not exist, or a single bracket. */
export function placeholderProblem(text: string, letter: LetterDefinition = CARE_FEE_LETTER): LetterTextProblem | null {
  const unknown = unknownPlaceholders(text, letter)[0]
  if (unknown !== undefined) return { code: 'letter_placeholder_unknown', name: unknown }
  return /[[\]]/.test(text.replace(PLACEHOLDER, '')) ? { code: 'letter_placeholder_bracket' } : null
}

/** The first problem of a facility's standard text (cleaned lines), or null. */
export function letterTemplateProblem(template: readonly LetterTemplateLine[], letter: LetterDefinition = CARE_FEE_LETTER): LetterTextProblem | null {
  if (!letterKindsValid(template, ['address', ...letter.kinds])) return { code: 'letter_texts_invalid' }
  if (!template.some(line => line.kind !== 'address' && line.text)) return { code: 'letter_texts_invalid' }
  const length = letterLengthProblem(template)
  if (length) return length
  for (const line of template) {
    const problem = placeholderProblem(line.text, letter)
    if (problem) return { ...problem, kind: line.kind }
  }
  return null
}

/** Whether a standard text is the original one (then nothing own is stored). */
export const isOriginalTemplate = (template: readonly LetterTemplateLine[], letter: LetterDefinition = CARE_FEE_LETTER): boolean =>
  JSON.stringify(template.map(line => [line.kind, line.text])) === JSON.stringify(letter.original.map(line => [line.kind, line.text]))

/** One text of the standard text for a child, or '' when the standard text has no such line. */
export function templateText(template: readonly LetterTemplateLine[], kind: LetterTextKind, values: LetterValues): string {
  const line = template.find(entry => entry.kind === kind)
  return line ? expandLetterText(line.text, values) : ''
}

/** The address block of the standard text for a child (without empty lines). */
export const templateAddress = (template: readonly LetterTemplateLine[], values: LetterValues): string =>
  addressText(addressTemplate(template), values)
/** The standard text of the address; a missing or emptied one is the original (as the settings store it). */
const addressTemplate = (template: readonly LetterTemplateLine[], letter: LetterDefinition = CARE_FEE_LETTER): string =>
  template.find(line => line.kind === 'address')?.text.trim() || originalLetterText('address', letter)
const addressText = (text: string, values: PlaceholderValues): string => expandLetterText(text, values).split('\n').filter(line => line.trim()).join('\n')

// ---- The single letter: texts that follow the fields until they are changed by hand ----

/** One text of the letter in the dialog. */
export interface LetterEntry {
  /** The kind, or „text-1“ … for own paragraphs. */
  id: string
  kind: LetterTextKind
  /** Its standard text with placeholders ('' for the parts that come from a field or the letter settings); null: added by hand. */
  template: string | null
  /** The text written by hand; null: follows the fields. */
  own: string | null
  /** The fields when `own` was written (basisOf). */
  basis: string | null
  removed: boolean
}

/**
 * What the untouched texts are made of: the values of the fields, the child and Kopf, Absender and Fußzeile of the settings.
 * The address and the salutation in `content` are not used: like all texts they are worded from the standard text.
 */
export interface LetterContext { content: CareFeeLetterContent; child: LetterChild; layout: LetterLayout }
/** The same for another letter: its values worked out. */
export interface PreparedLetterContext {
  values: PlaceholderValues
  /** Whether the text is printed at all (false also for one changed by hand: another text stands in its place). */
  applies: (kind: LetterTextKind) => boolean
  layout: LetterLayout
}
export type AnyLetterContext = LetterContext | PreparedLetterContext

/** The value of every placeholder for a letter as its fields are now. */
export const contextValues = (context: AnyLetterContext): PlaceholderValues =>
  ('values' in context ? context.values : letterValues(context.content, context.child))

/** The letter as the standard text starts it: nothing changed by hand. */
export function startLetterEntries(template: readonly LetterTemplateLine[], letter: LetterDefinition = CARE_FEE_LETTER): LetterEntry[] {
  const entry = (id: string, kind: LetterTextKind, text: string): LetterEntry => ({ id, kind, template: text, own: null, basis: null, removed: false })
  let own = 0
  return [
    entry('head', 'head', ''), entry('sender', 'sender', ''), entry('address', 'address', addressTemplate(template, letter)),
    ...template.filter(line => line.kind !== 'address').map(line => entry(line.kind === 'text' ? `text-${++own}` : line.kind, line.kind, line.text)),
    entry('foot', 'foot', ''),
  ]
}

const ZONES: readonly LetterTextKind[] = ['head', 'sender', 'address', 'foot']
/** Kopf, Absenderzeile, Anschrift and Fußzeile keep their place: they cannot be moved or removed (only emptied). */
export const isLetterZone = (kind: LetterTextKind): kind is LetterZoneKind => ZONES.includes(kind)

/**
 * The standard text of an entry for the fields as they are now; null when it is not printed (its condition does not
 * hold) and for a paragraph added by hand.
 */
export function letterStandard(entry: LetterEntry, context: AnyLetterContext): string | null {
  const { layout } = context
  if (entry.kind === 'head') return layout.headLines.join('\n')
  if (entry.kind === 'sender') return layout.senderLine
  if (entry.kind === 'foot') return layout.footLines.join('\n')
  if (entry.template === null || !('values' in context ? context.applies(entry.kind) : letterLineApplies(entry.kind, context.content))) return null
  const values = contextValues(context)
  return entry.kind === 'address' ? addressText(entry.template, values) : expandLetterText(entry.template, values)
}

/**
 * What an edit is compared with later: all values of the fields, whether or not the text's own standard text names them –
 * a text written by hand may name any of them. The address and the salutation of the content are no fields.
 */
function basisOf(entry: LetterEntry, context: AnyLetterContext): string {
  if ('values' in context) return JSON.stringify([letterStandard(entry, context), context.values])
  const { address: _address, salutation: _salutation, ...values } = context.content
  return JSON.stringify([letterStandard(entry, context), values])
}

/** An entry as the dialog shows it. */
export interface LetterEntryView {
  entry: LetterEntry
  text: string
  /** Written by hand (or added). */
  byHand: boolean
  /** Written by hand, and the fields have changed since: „bitte Beträge und Daten prüfen“. */
  outdated: boolean
}

/** The texts of the letter now, in order: not the removed ones and not sentences that do not apply. */
export function letterViews(entries: readonly LetterEntry[], context: AnyLetterContext): LetterEntryView[] {
  return entries.flatMap((entry): LetterEntryView[] => {
    if (entry.removed || ('values' in context && !context.applies(entry.kind))) return []
    if (entry.own !== null) return [{ entry, text: entry.own, byHand: true, outdated: entry.own.trim() !== '' && basisOf(entry, context) !== entry.basis }]
    const text = letterStandard(entry, context)
    return text === null ? [] : [{ entry, text, byHand: false, outdated: false }]
  })
}

const change = (entries: readonly LetterEntry[], id: string, patch: (entry: LetterEntry) => LetterEntry): LetterEntry[] =>
  entries.map(entry => (entry.id === id ? patch(entry) : entry))

/** Writes a text by hand; the standard text typed again follows the fields again. */
export const editLetterEntry = (entries: readonly LetterEntry[], id: string, text: string, context: AnyLetterContext): LetterEntry[] =>
  change(entries, id, entry => (entry.template !== null && text === letterStandard(entry, context)
    ? { ...entry, own: null, basis: null }
    : { ...entry, own: text, basis: basisOf(entry, context) }))

/** „Zurück zum Standardtext“: follows the fields again. */
export const resetLetterEntry = (entries: readonly LetterEntry[], id: string): LetterEntry[] =>
  change(entries, id, entry => (entry.template === null ? entry : { ...entry, own: null, basis: null }))

/** „Geprüft“: the text stays as written and fits the fields as they are now. */
export const checkLetterEntry = (entries: readonly LetterEntry[], id: string, context: AnyLetterContext): LetterEntry[] =>
  change(entries, id, entry => (entry.own === null ? entry : { ...entry, basis: basisOf(entry, context) }))

/** „Absatz entfernen“: a paragraph added by hand goes for good, one of the standard text can be put back. */
export const removeLetterEntry = (entries: readonly LetterEntry[], id: string): LetterEntry[] =>
  entries.flatMap(entry => (entry.id !== id || isLetterZone(entry.kind) ? [entry] : entry.template === null ? [] : [{ ...entry, removed: true }]))

/** Puts a removed paragraph back at its place, as it was (also a text changed by hand). */
export const restoreLetterEntry = (entries: readonly LetterEntry[], id: string): LetterEntry[] =>
  change(entries, id, entry => ({ ...entry, removed: false }))

/**
 * The ids of the standard text's lines as startLetterEntries gives them: the kind, own paragraphs counted. The settings use
 * them as well, so a click on a text of the preview finds its field.
 */
export function templateLineIds(template: readonly LetterTemplateLine[]): string[] {
  let own = 0
  return template.map(line => (line.kind === 'text' ? `text-${++own}` : line.kind))
}

/** Puts a line of the original text back into the standard text, before the first line that follows it in the original. */
export function restoreTemplateLine(
  template: readonly LetterTemplateLine[], kind: LetterLineKind, letter: LetterDefinition = CARE_FEE_LETTER,
): LetterTemplateLine[] {
  const order = (entry: LetterTextKind) => letter.original.findIndex(line => line.kind === entry)
  const next = template.findIndex(line => order(line.kind) > order(kind))
  const index = next === -1 ? template.length : next
  return [...template.slice(0, index), { kind, text: originalLetterText(kind, letter) }, ...template.slice(index)]
}

/** The example child of the settings' preview: meals included in the fee, paid on top, or none. */
export type ExampleMeals = 'included' | 'onTop' | 'none'
export const EXAMPLE_LETTER_CHILD: LetterChild = { lastName: 'Sonnenschein', address: 'Musterweg 5\n12345 Musterstadt' }
export function exampleLetterContent(template: readonly LetterTemplateLine[], meals: ExampleMeals, place: string, signer: string): CareFeeLetterContent {
  const values: CareFeeLetterContent = {
    year: 2025, from: '2025-01-01', to: '2025-12-31', letterDate: '2026-01-15', address: '', salutation: '', childWord: 'daughter',
    childFirstName: 'Mia', childBirthDate: '2021-08-22', parentTotalCents: 610800, monthlyParentCents: 50900,
    mealTotalCents: meals === 'onTop' ? 120000 : 0, monthlyMealCents: meals === 'none' ? 0 : 10000, mealsIncluded: meals === 'included',
    mealsOnTopMonthlyCents: meals === 'onTop' ? 10000 : 0, mealsOnTopMonths: '', place, signer,
  }
  const placeholders = letterValues(values, EXAMPLE_LETTER_CHILD)
  return { ...values, address: templateAddress(template, placeholders), salutation: templateText(template, 'salutation', placeholders) }
}

/** Where „Absatz hinzufügen“ puts a paragraph: before the place and date line, else at the end. */
export function addIndex(kinds: readonly LetterTextKind[]): number {
  // The request for a Führungszeugnis: above its framed confirmation.
  for (const kind of ['confirmTitle', 'dateLine', 'closing', 'signer', 'foot'] as const) {
    const index = kinds.indexOf(kind)
    if (index !== -1) return index
  }
  return kinds.length
}

/** „Absatz hinzufügen“: an empty paragraph of one's own; returns its id too. */
export function addLetterEntry(entries: readonly LetterEntry[], context: AnyLetterContext): { entries: LetterEntry[]; id: string } {
  const last = Math.max(0, ...entries.map(entry => Number(/^text-(\d+)$/.exec(entry.id)?.[1] ?? 0)))
  const added: LetterEntry = { id: `text-${last + 1}`, kind: 'text', template: null, own: '', basis: null, removed: false }
  added.basis = basisOf(added, context)
  const index = addIndex(entries.map(entry => entry.kind))
  return { entries: [...entries.slice(0, index), added, ...entries.slice(index)], id: added.id }
}

/** Moves a list's item to the place of the next shown one in that direction (`shown` by index; -1 up, 1 down). */
export function moveShown<T>(list: readonly T[], index: number, by: -1 | 1, shown: (item: T) => boolean): T[] {
  let target = index + by
  while (target >= 0 && target < list.length && !shown(list[target]!)) target += by
  if (index < 0 || target < 0 || target >= list.length) return [...list]
  const next = [...list]
  const [item] = next.splice(index, 1)
  next.splice(target, 0, item!)
  return next
}

/** Moves a paragraph up or down past the next one the letter shows; Kopf, Absender, Anschrift and Fußzeile stay. */
export function moveLetterEntry(entries: readonly LetterEntry[], id: string, by: -1 | 1, context: AnyLetterContext): LetterEntry[] {
  const shown = new Set(letterViews(entries, context).map(view => view.entry.id))
  const lines = entries.filter(entry => !isLetterZone(entry.kind))
  const moved = moveShown(lines, lines.findIndex(entry => entry.id === id), by, entry => shown.has(entry.id))
  return [...entries.filter(entry => isLetterZone(entry.kind) && entry.kind !== 'foot'), ...moved, ...entries.filter(entry => entry.kind === 'foot')]
}

/** Whether anything was changed by hand: a text written, added, removed or moved. */
export function hasHandChanges(entries: readonly LetterEntry[], template: readonly LetterTemplateLine[]): boolean {
  const start = startLetterEntries(template)
  return entries.length !== start.length
    || entries.some((entry, index) => entry.own !== null || entry.removed || entry.id !== start[index]!.id)
}

/** The final letter: Kopf, Absender, address and Fußzeile, and the printed lines (empty texts are left out). */
export interface FinalLetter {
  headLines: string[]
  senderLine: string
  addressLines: string[]
  footLines: string[]
  lines: (LetterLine & { id: string })[]
}
export function finalLetter(entries: readonly LetterEntry[], context: AnyLetterContext): FinalLetter {
  const views = letterViews(entries, context)
  const zone = (kind: LetterZoneKind) => letterBlockLines(views.find(view => view.entry.kind === kind)?.text ?? '')
  return {
    headLines: zone('head'), senderLine: zone('sender').join(' · '), addressLines: zone('address'), footLines: zone('foot'),
    lines: views.filter(view => !isLetterZone(view.entry.kind))
      .map(view => ({ id: view.entry.id, kind: view.entry.kind as LetterLineKind, text: cleanLetterText(view.text) })).filter(line => line.text),
  }
}

// ---- The sheet ----

/** What the letter sheet (app/components/letter/LetterSheet.vue) prints: the print page and every preview give it this. */
export interface LetterSheetData {
  headLines: string[]
  senderLine: string
  addressLines: string[]
  lines: { id: string; kind: LetterLineKind; text: string }[]
  footLines: string[]
  margins: LetterMargins
}

/**
 * The lines of a letter printed before its texts were stored with it (`texts` null): the fixed wording of
 * careFeeLetterParts, which must not change any more, so these letters print as they always did.
 */
export function oldLetterLines(content: CareFeeLetterContent): LetterLine[] {
  const parts = careFeeLetterParts(content)
  const lines: { kind: LetterLineKind; text: string | null }[] = [
    { kind: 'subject', text: parts.subject }, { kind: 'born', text: parts.born }, { kind: 'salutation', text: content.salutation },
    { kind: 'intro', text: parts.intro }, { kind: 'year', text: parts.year }, { kind: 'range', text: parts.range }, { kind: 'amount', text: parts.amount },
    { kind: 'paid', text: parts.paid }, { kind: 'monthly', text: parts.monthly }, { kind: 'meals', text: parts.meals },
    { kind: 'mealsOnTop', text: parts.mealsOnTop }, { kind: 'total', text: parts.total }, { kind: 'dateLine', text: parts.dateLine },
    { kind: 'closing', text: parts.closing }, { kind: 'signer', text: content.signer || null },
  ]
  return lines.filter((line): line is LetterLine => line.text !== null)
}

/** A stored letter as its sheet: the stored texts, or the old wording for a letter without them. */
export function storedLetterSheet(letter: { content: CareFeeLetterContent; layout: LetterLayout; texts: LetterLine[] | null }): LetterSheetData {
  const { content, layout, texts } = letter
  return {
    headLines: layout.headLines, senderLine: layout.senderLine, addressLines: (content.address ?? '').split('\n'),
    lines: (texts ?? oldLetterLines(content)).map((line, index) => ({ id: String(index), ...line })), footLines: layout.footLines, margins: layout.margins,
  }
}

const CENTERED: readonly LetterLineKind[] = ['year', 'range', 'amount']
/** The year, the period and the amount stand in the middle. */
export const isCenteredLine = (kind: LetterLineKind) => CENTERED.includes(kind)
const FEE_LINES: readonly (LetterLineKind | undefined)[] = ['monthly', 'meals', 'mealsOnTop']

const CONFIRM_LINES: readonly (LetterLineKind | undefined)[] = ['confirmTitle', 'person', 'purpose', 'confirm']
/** The confirmation for the Meldebehörde stands out (a line down its left side). */
export const isConfirmLine = (kind: LetterLineKind) => CONFIRM_LINES.includes(kind)
/** A line to write on, its text small below it („Ort, Datum“, „Unterschrift und Stempel“). */
export const isRuledLine = (kind: LetterLineKind) => kind === 'dateBlank' || kind === 'signLine'

/** The space above a line, by its kind and the line before it (fixed units, so screen, print and PDF measure the same). */
export function letterLineGap(kind: LetterLineKind, previous?: LetterLineKind): string {
  if (isConfirmLine(kind)) return CONFIRM_LINES.includes(previous) ? '0' : '6mm'
  if (kind === 'dateLine' && CONFIRM_LINES.includes(previous)) return '8mm'
  if (kind === 'dateBlank') return '11mm'
  if (kind === 'signLine') return '15mm'
  if (kind === 'signer' && previous === 'signLine') return '0'
  if (isCenteredLine(kind) && previous && isCenteredLine(previous)) return kind === 'amount' ? '8px' : '0'
  if (kind === 'subject' || kind === 'dateLine') return '10mm'
  if (kind === 'salutation') return '8mm'
  if (kind === 'signer') return '14mm'
  if (kind === 'born') return previous === 'subject' ? '0' : '16px'
  if (isCenteredLine(kind) || (previous && isCenteredLine(previous))) return '20px'
  if (kind === 'total') return '8px'
  if (kind === 'meals' || kind === 'mealsOnTop') return FEE_LINES.includes(previous) ? '0' : '16px'
  return '16px'
}

/** Whether everything on the sheet has its place: the text above the bottom margin, Kopf and Fußzeile inside theirs. */
export interface LetterFit { body: boolean; head: boolean; foot: boolean }
export const letterFits = (fit: LetterFit) => fit.body && fit.head && fit.foot
