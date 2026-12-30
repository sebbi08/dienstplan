import { germanDate, type LetterLayout } from './careFees'
import { isValidIsoDate } from './dates'
import { cleanLetterText, letterAddressLines, type LetterDefinition, type LetterTextKind, type PreparedLetterContext } from './letterTexts'
import type { Role } from '../types/api'

/**
 * „Führungszeugnis anfordern“ (docs/BETRIEB.md): the letter with which a person applies for the erweitertes
 * Führungszeugnis at the Meldebehörde or the Bundesamt für Justiz. § 30a Abs. 2 BZRG asks for a written request that
 * confirms the conditions of Abs. 1; § 72a SGB VIII refers to it. The texts, the placeholders and the dialog work like
 * those of the „Betreuungskosten-Bescheinigung“ (letterTexts.ts). Made in the browser only: nothing of it is stored.
 */

/** Only the Leitung and the Träger: no switch gives it to anybody else, and never the tablet. */
export const mayRequestCertificate = (role: Role | undefined): boolean => role === 'admin' || role === 'provider'

export const CERTIFICATE_OCCASIONS = ['new', 'renewal', 'internship', 'volunteer'] as const
export type CertificateOccasion = typeof CERTIFICATE_OCCASIONS[number]

export const CERTIFICATE_LINE_KINDS = [
  'subject', 'salutation', 'occasionNew', 'occasionRenewal', 'occasionIntern', 'occasionVolunteer', 'apply', 'confirmTitle', 'person', 'purpose',
  'confirm', 'text', 'dateLine', 'dateBlank', 'closing', 'signLine', 'signer',
] as const
export type CertificateLineKind = typeof CERTIFICATE_LINE_KINDS[number]

/** The sentence of each occasion; only the chosen one is printed. */
const OCCASION_KINDS = {
  new: 'occasionNew', renewal: 'occasionRenewal', internship: 'occasionIntern', volunteer: 'occasionVolunteer',
} as const satisfies Record<CertificateOccasion, CertificateLineKind>
/** The occasion as [Anlass] names it. */
const OCCASION_WORDS: Record<CertificateOccasion, string> = {
  new: 'Neueinstellung', renewal: 'Erneuerung bei bestehender Tätigkeit', internship: 'Praktikum', volunteer: 'ehrenamtliche Tätigkeit',
}

export const CERTIFICATE_PLACEHOLDERS = [
  'Name', 'Geburtsdatum', 'Geburtsdatum in Klammern', 'Adresse', 'Adresse in einer Zeile', 'Tätigkeit', 'als Tätigkeit', 'Einrichtung', 'Anlass',
  'Ort', 'Briefdatum', 'Unterzeichner',
] as const
export type CertificatePlaceholder = typeof CERTIFICATE_PLACEHOLDERS[number]

/** The texts of the app, in the order of the letter. */
export const CERTIFICATE_LETTER: LetterDefinition = {
  kinds: CERTIFICATE_LINE_KINDS,
  placeholders: CERTIFICATE_PLACEHOLDERS,
  original: [
    { kind: 'address', text: '[Name]\n[Adresse]' },
    { kind: 'subject', text: 'Erweitertes Führungszeugnis nach § 30a BZRG' },
    { kind: 'salutation', text: 'Guten Tag [Name],' },
    {
      kind: 'occasionNew',
      text: 'Sie sollen in unserer Einrichtung [Einrichtung] [als Tätigkeit] neu eingestellt werden. Dafür benötigen wir von Ihnen ein erweitertes Führungszeugnis.',
    },
    {
      kind: 'occasionRenewal',
      text: 'Sie sind in unserer Einrichtung [Einrichtung] [als Tätigkeit] tätig. Dafür benötigen wir von Ihnen ein neues erweitertes Führungszeugnis.',
    },
    {
      kind: 'occasionIntern',
      text: 'Sie möchten in unserer Einrichtung [Einrichtung] ein Praktikum machen. Dafür benötigen wir von Ihnen ein erweitertes Führungszeugnis.',
    },
    {
      kind: 'occasionVolunteer',
      text: 'Sie möchten in unserer Einrichtung [Einrichtung] ehrenamtlich [als Tätigkeit] mitarbeiten. Dafür benötigen wir von Ihnen ein erweitertes Führungszeugnis.',
    },
    {
      kind: 'apply',
      text: 'Bitte beantragen Sie es mit diesem Schreiben bei Ihrer Meldebehörde (Bürgeramt) oder online beim Bundesamt für Justiz. '
        + 'Bitte zeigen Sie es uns danach.',
    },
    { kind: 'confirmTitle', text: 'Bestätigung nach § 30a Abs. 2 BZRG' },
    { kind: 'person', text: '[Name] [Geburtsdatum in Klammern]' },
    { kind: 'purpose', text: 'Anlass: [Anlass] [als Tätigkeit]' },
    // What happens in the facility, not what the person does: it also has to be true for a kitchen help (§ 30a Abs. 1 Nr. 2 b BZRG).
    {
      kind: 'confirm',
      text: 'Wir bestätigen, dass die Voraussetzungen des § 30a Abs. 1 BZRG vorliegen. Das Führungszeugnis wird nach § 72a SGB VIII für eine '
        + 'Tätigkeit in unserer Einrichtung [Einrichtung] benötigt. Dort werden Minderjährige beaufsichtigt, betreut, erzogen oder ausgebildet.',
    },
    { kind: 'dateLine', text: '[Ort], den [Briefdatum]' },
    { kind: 'dateBlank', text: 'Ort, Datum' },
    { kind: 'closing', text: 'Mit freundlichen Grüßen' },
    { kind: 'signLine', text: 'Unterschrift und Stempel' },
    { kind: 'signer', text: '[Unterzeichner]' },
  ],
}

/** What the letter is made of: the fields of the dialog. Every one but the occasion may be empty. */
export interface CertificateLetterFields {
  occasion: CertificateOccasion
  name: string
  /** ISO date or ''. */
  birthDate: string
  /** In lines or with commas. */
  address: string
  job: string
  facility: string
  place: string
  /** ISO date or ''. */
  letterDate: string
  signer: string
}

const oneLine = (text: string) => cleanLetterText(text).replace(/\s+/g, ' ')
const dateText = (day: string) => (isValidIsoDate(day) ? germanDate(day) : '')

export function certificateValues(fields: CertificateLetterFields): Record<CertificatePlaceholder, string> {
  const birthDate = dateText(fields.birthDate)
  const address = letterAddressLines(cleanLetterText(fields.address))
  const job = oneLine(fields.job)
  return {
    'Name': oneLine(fields.name),
    'Geburtsdatum': birthDate,
    'Geburtsdatum in Klammern': birthDate ? `(geboren am ${birthDate})` : '',
    'Adresse': address.join('\n'),
    'Adresse in einer Zeile': address.join(', '),
    'Tätigkeit': job,
    // „Praktikum als Erzieher/in“ would name a job the person does not have.
    'als Tätigkeit': job && fields.occasion !== 'internship' ? `als ${job}` : '',
    'Einrichtung': oneLine(fields.facility),
    'Anlass': OCCASION_WORDS[fields.occasion],
    'Ort': oneLine(fields.place),
    'Briefdatum': dateText(fields.letterDate),
    'Unterzeichner': oneLine(fields.signer),
  }
}

const isOccasionKind = (kind: LetterTextKind) => (Object.values(OCCASION_KINDS) as LetterTextKind[]).includes(kind)

/** The letter for letterTexts.ts: of the four occasions only the chosen one; without a date a line to write place and date on. */
export function certificateContext(fields: CertificateLetterFields, layout: LetterLayout): PreparedLetterContext {
  const dated = isValidIsoDate(fields.letterDate)
  return {
    values: certificateValues(fields), layout,
    applies: (kind) => {
      if (isOccasionKind(kind)) return kind === OCCASION_KINDS[fields.occasion]
      if (kind === 'dateLine') return dated
      return kind !== 'dateBlank' || !dated
    },
  }
}

/** The example person of the settings' preview. */
export const exampleCertificateFields = (occasion: CertificateOccasion, facility: string, place: string, signer: string): CertificateLetterFields => ({
  occasion, name: 'Kim Sonnenschein', birthDate: '1995-08-22', address: 'Musterweg 5\n12345 Musterstadt',
  job: { new: 'Erzieher/in', renewal: 'Erzieher/in', internship: '', volunteer: 'Hilfe beim Vorlesen' }[occasion],
  facility, place, letterDate: '2026-01-15', signer,
})
