import { CHILD_ACCIDENT_RETENTION_YEARS } from './children'
import { PAID_OVERTIME_MIN_YEARS, PAYROLL_YEARS, type RetentionSettings } from './retention'
import { ACCESS_LOG_RETENTION_MONTHS } from './accessLog'

/**
 * Printable templates for the information duties of Art. 13 DSGVO („Datenschutzinformation“), for the Träger to adapt
 * (Mehr → Datenschutz & Löschen → Datenschutzhinweise): for the parents, the staff, the applicants and the families of an
 * info visit (Infogespräch – separate people in the app until their child is put on the waitlist). What the app knows is
 * filled in: the kinds of data it stores for that group and the retention periods set in this installation. What only
 * the Träger knows stays a placeholder in [eckigen Klammern]: its name and address, the data protection officer, the legal
 * bases, the recipients outside the facility, the supervisory authority. Plain German, no legal advice (PRIVACY_TEMPLATE_HINT
 * says so on top of every printout). Nothing is stored: the print view builds the text from the settings each time.
 */

export const PRIVACY_TEMPLATE_KINDS = ['parents', 'staff', 'applicants', 'infoVisits'] as const
export type PrivacyTemplateKind = typeof PRIVACY_TEMPLATE_KINDS[number]

/** The hint on top of every template and of the VVT draft (printed as well). */
export const PRIVACY_TEMPLATE_HINT = 'Vorlage – bitte anpassen und von eurer/eurem Datenschutzbeauftragten prüfen lassen. Keine Rechtsberatung.'

/** What the installation knows: the facility the periods are read from and its periods. */
export interface PrivacyTemplateFacts {
  facilityName: string
  /** The Löschfrist of the child records (one for all facilities). */
  childRetentionYears: number
  /** The facility's periods (staff, applicants, info visits, Vormerkungen, old rows). */
  retention: RetentionSettings
  /** The Träger's link to its privacy notice, when set. */
  noticeUrl: string | null
}

export interface PrivacyTemplateSection {
  heading: string
  paragraphs: string[]
  /** A bullet list after the paragraphs. */
  items?: string[]
}

export interface PrivacyTemplate {
  title: string
  /** Who the text is for (under the title). */
  audience: string
  sections: PrivacyTemplateSection[]
}

/** A placeholder the Träger fills in: printed in [eckigen Klammern]. */
export const placeholder = (text: string): string => `[${text}]`

export const yearsText = (n: number): string => (n === 1 ? '1 Jahr' : `${n} Jahre`)
export const monthsText = (n: number): string => (n === 1 ? '1 Monat' : `${n} Monate`)

const CONTROLLER = placeholder('Name und Anschrift des Trägers, Telefon, E-Mail')
const OFFICER = placeholder('Name und Kontakt eurer/eures Datenschutzbeauftragten')
const AUTHORITY = placeholder('zuständige Datenschutz-Aufsichtsbehörde mit Anschrift')

function controllerSection(facts: PrivacyTemplateFacts): PrivacyTemplateSection {
  return {
    heading: '1. Wer ist verantwortlich?',
    paragraphs: [
      `Verantwortlich für die Verarbeitung Ihrer Daten ist ${CONTROLLER}, Träger der Einrichtung „${facts.facilityName}“.`,
      `Unsere Datenschutzbeauftragte / unseren Datenschutzbeauftragten erreichen Sie unter: ${OFFICER}.`,
    ],
  }
}

function rightsSection(number: number, consents: boolean): PrivacyTemplateSection {
  return {
    heading: `${number}. Ihre Rechte`,
    paragraphs: ['Sie haben das Recht,'],
    items: [
      'Auskunft über die gespeicherten Daten zu verlangen (Art. 15 DSGVO),',
      'unrichtige Daten berichtigen zu lassen (Art. 16 DSGVO),',
      'die Löschung zu verlangen, soweit wir die Daten nicht mehr aufbewahren müssen (Art. 17 DSGVO),',
      'die Einschränkung der Verarbeitung zu verlangen (Art. 18 DSGVO),',
      'Daten, die Sie uns gegeben haben, in einem gängigen Format zu erhalten (Art. 20 DSGVO),',
      'der Verarbeitung aus Gründen Ihrer besonderen Situation zu widersprechen, soweit sie auf Art. 6 Abs. 1 lit. e oder f DSGVO beruht (Art. 21 DSGVO),',
      ...consents ? ['eine Einwilligung jederzeit für die Zukunft zu widerrufen (Art. 7 Abs. 3 DSGVO); die Verarbeitung bis zum Widerruf bleibt rechtmäßig,'] : [],
      `sich bei einer Datenschutz-Aufsichtsbehörde zu beschweren (Art. 77 DSGVO), z. B. bei ${AUTHORITY}.`,
    ],
  }
}

function closingSections(number: number, facts: PrivacyTemplateFacts, duty: string): PrivacyTemplateSection[] {
  return [
    {
      heading: `${number}. Müssen Sie die Daten angeben?`,
      paragraphs: [duty, 'Eine automatisierte Entscheidungsfindung oder ein Profiling (Art. 22 DSGVO) findet nicht statt.'],
    },
    {
      heading: `${number + 1}. Stand und weitere Informationen`,
      paragraphs: [
        `Stand: ${placeholder('Datum')}.`,
        facts.noticeUrl
          ? `Unsere ausführlichen Datenschutzhinweise finden Sie unter ${facts.noticeUrl}.`
          : `Unsere ausführlichen Datenschutzhinweise finden Sie unter ${placeholder('Adresse eurer Datenschutzhinweise')}.`,
      ],
    },
  ]
}

/** The access log every installation keeps (who opened or changed which record), deleted by the app itself. */
const accessLogLine = `Zugriffsprotokoll (wer wann welche Akte geöffnet oder geändert hat, ohne Inhalte): wird nach ${monthsText(ACCESS_LOG_RETENTION_MONTHS)} automatisch gelöscht.`

/** Eltern: the child's record and the parents' own data (Bezugspersonen). */
function parents(facts: PrivacyTemplateFacts): PrivacyTemplate {
  const r = facts.retention
  return {
    title: 'Datenschutzinformation für Eltern und Sorgeberechtigte',
    audience: `Informationen nach Art. 13 DSGVO zur Verarbeitung der Daten Ihres Kindes und Ihrer eigenen Daten in der Einrichtung „${facts.facilityName}“.`,
    sections: [
      controllerSection(facts),
      {
        heading: '2. Welche Daten verarbeiten wir?',
        paragraphs: ['In unserer Verwaltungs-App speichern wir:'],
        items: [
          'Stammdaten des Kindes: Name, Geburtsdatum, Geschlecht (soweit angegeben), Anschrift, Gruppe, Betreuungsform und -zeiten, Aufnahme- und Austrittsdatum, Schule und Schulbeginn, Bezugserzieherin/Bezugserzieher; freiwillig: Stadtteil, Familiensprachen, Geburtsort, Staatsangehörigkeit, Konfession, Herkunftsland, bei wem das Kind wohnt, Tag der Anmeldung und Ihr Betreuungswunsch.',
          'Freiwillige Angaben zur Familie: Familienstand der Eltern, Zahl der Geschwister (auch in der Einrichtung), ob ein Elternteil aus dem Ausland stammt, Kommentar.',
          'Ihre Daten als Bezugsperson: Name, Verhältnis zum Kind, Anschrift, Telefon, E-Mail, Sorgerecht, Abholberechtigung; freiwillig: Anrede, Titel, Geburtsdatum, Konfession, Staatsangehörigkeit und Beruf; ebenso die Daten weiterer Abholberechtigter und gegebenenfalls Kontaktverbote.',
          'Bankdaten für die Beiträge (soweit angegeben): Zahlweg, Kontoinhaber, IBAN, BIC, Bank, Debitorennummer, Mandatsreferenz und Beginn des Mandats.',
          'Gesundheitsdaten: Allergien, Gesundheitshinweise, Medikamente, Kinderarzt, Krankenkasse, Masernnachweis, Belehrung und Meldungen nach dem Infektionsschutzgesetz (§ 34 IfSG), Unfallberichte.',
          'Ihre Einwilligungen (z. B. Fotos, Messenger) mit Datum und Verlauf.',
          'Anwesenheit: Kommen und Gehen, abholende Person, Mahlzeiten, Abwesenheiten mit Grund.',
          'Dokumente wie Betreuungsvertrag, Nachweise und Atteste, Beobachtungs- und Entwicklungsbögen, Notizen sowie Termine und Notizen von Elterngesprächen.',
        ],
      },
      {
        heading: '3. Wofür und auf welcher Rechtsgrundlage?',
        paragraphs: [
          'Wir verarbeiten die Daten, um den Betreuungsvertrag zu erfüllen, Ihr Kind zu betreuen, zu bilden und zu fördern, seine Entwicklung zu dokumentieren, die Aufsicht und Abholung zu organisieren und gesetzliche Pflichten zu erfüllen (z. B. Masernschutz, Infektionsschutz, Unfallmeldungen, Kinderschutz).',
          'Wofür die freiwilligen Angaben: Geschlecht für die Anrede in Briefen (z. B. Bescheinigungen); Familiensprachen, Herkunft, Konfession, Familienstand und Geschwister, um Ihr Kind und seine Familie zu verstehen, Speisen und Feste zu berücksichtigen, die Sprache zu fördern und statistische Angaben gegenüber Behörden zu machen; Tag der Anmeldung und Betreuungswunsch für die Platzvergabe; Ihre weiteren Angaben, um Sie richtig anzusprechen und zu erreichen; Bankdaten, um die Beiträge abzurechnen (unsere App bucht nichts ab). Diese Angaben (außer Geschlecht, Familiensprachen und Stadtteil) sehen nur Leitung und Träger.',
          `Rechtsgrundlagen: ${placeholder('z. B. Art. 6 Abs. 1 lit. b und c DSGVO, Art. 9 Abs. 2 DSGVO, §§ 22 ff. und 61 ff. SGB VIII, Kita-Gesetz des Landes, IfSG – eintragen')}. Soweit wir Sie um eine Einwilligung bitten (z. B. für Fotos), ist diese freiwillig (Art. 6 Abs. 1 lit. a DSGVO).`,
        ],
      },
      {
        heading: '4. Wer erhält die Daten?',
        paragraphs: [
          'In der Einrichtung sehen die Daten nur die Personen, die sie für ihre Aufgabe brauchen: die Leitung, der Träger und die pädagogischen Fachkräfte, in der Regel nur die der eigenen Gruppe. Am Tablet der Einrichtung öffnen Fachkräfte die Akte nur nach Eingabe ihrer persönlichen PIN.',
          `Außerhalb der Einrichtung: ${placeholder('z. B. Jugendamt, Gesundheitsamt, Unfallkasse, Schule nur mit Ihrer Zustimmung – eintragen')}. Unser IT-Dienstleister ${placeholder('Name des Hosters')} betreibt den Server in unserem Auftrag (Auftragsverarbeitung, Art. 28 DSGVO).`,
        ],
      },
      {
        heading: '5. Wie lange speichern wir die Daten?',
        paragraphs: ['Die App löscht nicht von selbst; wir löschen nach diesen Fristen:'],
        items: [
          `Die Akte Ihres Kindes mit allen Dokumenten: ${yearsText(facts.childRetentionYears)} nach dem Austritt. Unfallberichte bleiben ${yearsText(CHILD_ACCIDENT_RETENTION_YEARS)} nach dem Unfall (DGUV Vorschrift 1).`,
          `Anwesenheiten (mit abholender Person und Mahlzeiten): ${yearsText(r.attendanceYears)} nach Ende des Monats.`,
          `Gruppenbuch (Themen und Tagesberichte der Gruppe): ${yearsText(r.groupBookYears)}.`,
          `Vormerkungen ohne Aufnahme: ${monthsText(r.waitlistMonths)} nach dem gewünschten Betreuungsbeginn.`,
          accessLogLine,
        ],
      },
      rightsSection(6, true),
      ...closingSections(7, facts, `Die Angaben, die wir für den Betreuungsvertrag und aufgrund gesetzlicher Pflichten brauchen (z. B. Masernnachweis), sind erforderlich; ohne sie können wir Ihr Kind nicht aufnehmen. Einwilligungen sind freiwillig. ${placeholder('ggf. anpassen')}`),
    ],
  }
}

/** Mitarbeitende: the personnel file, plan and time records. */
function staff(facts: PrivacyTemplateFacts): PrivacyTemplate {
  const r = facts.retention
  return {
    title: 'Datenschutzinformation für Mitarbeitende',
    audience: `Informationen nach Art. 13 DSGVO zur Verarbeitung Ihrer Beschäftigtendaten in der Einrichtung „${facts.facilityName}“.`,
    sections: [
      controllerSection(facts),
      {
        heading: '2. Welche Daten verarbeiten wir?',
        paragraphs: ['In unserer Verwaltungs-App speichern wir:'],
        items: [
          'Stammdaten und Kontakt: Name, Anschrift, Telefon, E-Mail, Geburtsdatum, Geschlecht, Staatsangehörigkeit, Notfallkontakte (mit Ihrer Einwilligung), Ihre Kinder für Kinderkrankentage.',
          'Angaben zu einer Schwerbehinderung oder Gleichstellung, soweit Sie sie uns mitteilen.',
          'Vertragsdaten: Eintritt und Austritt, Arbeitszeit, Urlaubsanspruch, Qualifikation, Angaben für Lohn und Steuer.',
          'Dienstplan, Zeiterfassung (Kommen, Gehen, Pausen, Korrekturen), Urlaub und Abwesenheiten; bei Krankheit nur ein Kürzel, keine Diagnose.',
          'Qualifikationen, Fortbildungen, Pflichtdokumente und Pflichttermine (z. B. Belehrung nach § 35 IfSG); vom erweiterten Führungszeugnis nur der Vermerk der Einsichtnahme (§ 72a SGB VIII).',
          'Nachweis der Einarbeitung: die erklärten Schritte mit Datum und Ihrer gezeichneten Unterschrift, Ansprechperson, Abschlussgespräch und Anmerkungen, auch wenn Sie andere einarbeiten.',
          'Mitarbeitergespräche, BEM-Verfahren, Mutterschutz und Elternzeit, Arbeitsunfälle.',
          'Ihr Zugang zur App (Benutzername, Anmeldungen) und das Zugriffsprotokoll.',
        ],
      },
      {
        heading: '3. Wofür und auf welcher Rechtsgrundlage?',
        paragraphs: [
          'Wir verarbeiten die Daten für die Durchführung und Beendigung des Arbeitsverhältnisses: Dienstplanung, Arbeitszeit und Urlaub, Lohnabrechnung, Personalentwicklung, Arbeitsschutz und gesetzliche Pflichten (z. B. Arbeitszeitgesetz, Mindestlohngesetz, Infektionsschutz, Kinderschutz).',
          `Rechtsgrundlagen: ${placeholder('z. B. Art. 6 Abs. 1 lit. b und c DSGVO, § 26 BDSG, Art. 9 Abs. 2 lit. b DSGVO, § 72a SGB VIII, ArbZG, IfSG – eintragen')}.`,
        ],
      },
      {
        heading: '4. Wer erhält die Daten?',
        paragraphs: [
          'In der Einrichtung sehen Ihre Personalakte nur die Leitung und der Träger; Ihre Kolleginnen und Kollegen sehen den Dienstplan und, was für die Zusammenarbeit nötig ist.',
          `Außerhalb: ${placeholder('z. B. Lohnbüro/Steuerberatung, Krankenkasse, Unfallkasse, Finanzamt, Rentenversicherung – eintragen')}. Unser IT-Dienstleister ${placeholder('Name des Hosters')} betreibt den Server in unserem Auftrag (Art. 28 DSGVO).`,
        ],
      },
      {
        heading: '5. Wie lange speichern wir die Daten?',
        paragraphs: ['Nach Ihrem Austritt löschen wir nach diesen Fristen (die Jahre zählen ab Ende des Austrittsjahres):'],
        items: [
          'Persönliche Daten (Anschrift, Kontakt, Notfallkontakte, Ihre Kinder): nach dem Austritt.',
          `Zeitdaten (Dienstplan, Zeiterfassung, Urlaub, Abwesenheiten): ${yearsText(r.timeYears)}.`,
          `Beurteilungen und Gespräche: ${yearsText(r.assessmentYears)}.`,
          `Verträge, Gehalt und ausgezahlte Überstunden: ${yearsText(Math.max(r.paidOvertimeYears, PAID_OVERTIME_MIN_YEARS))}.`,
          r.payrollOffice
            ? `Lohn- und Steuerunterlagen bewahrt ${placeholder('Lohnbüro/Steuerberatung')} auf; in der App werden sie nach dem Austritt gelöscht.`
            : `Lohn- und Steuerunterlagen: ${yearsText(PAYROLL_YEARS)}.`,
          `Unterlagen zur betrieblichen Altersversorgung (nicht in der App): ${yearsText(r.pensionYears)}.`,
          `BEM-Unterlagen: ${yearsText(r.bemYears)} nach Abschluss des Verfahrens; Mutterschutz: ${yearsText(r.maternityYears)} nach Ende des Falls.`,
          'Vermerk über das erweiterte Führungszeugnis: spätestens 3 Monate nach Ende der Tätigkeit (§ 72a Abs. 5 SGB VIII).',
          `Während der Beschäftigung: Zeiterfassung ${yearsText(r.staffTimeYears)} nach Ende des Monats, Teamsitzungen ${yearsText(r.teamMeetingYears)}.`,
          accessLogLine,
        ],
      },
      rightsSection(6, true),
      ...closingSections(7, facts, `Die Angaben, die wir für das Arbeitsverhältnis und aufgrund gesetzlicher Pflichten brauchen, sind erforderlich. Freiwillig sind z. B. Notfallkontakte. ${placeholder('ggf. anpassen')}`),
    ],
  }
}

/** Bewerbungen, Hospitationen, Praktika („Bewerbungen & Hospitationen“). */
function applicants(facts: PrivacyTemplateFacts): PrivacyTemplate {
  const r = facts.retention
  return {
    title: 'Datenschutzinformation für Bewerberinnen und Bewerber',
    audience: `Informationen nach Art. 13 DSGVO zu Ihrer Bewerbung, Hospitation oder Ihrem Praktikum in der Einrichtung „${facts.facilityName}“.`,
    sections: [
      controllerSection(facts),
      {
        heading: '2. Welche Daten verarbeiten wir?',
        paragraphs: ['In unserer Verwaltungs-App speichern wir:'],
        items: [
          'Name, Anschrift, Telefon, E-Mail und die Art (Bewerbung, Hospitation, Praktikum).',
          'Ihre Bewerbungsunterlagen (z. B. Anschreiben, Lebenslauf, Zeugnisse).',
          'Termine, Notizen zum Gespräch oder zur Hospitation und den Stand des Verfahrens.',
        ],
      },
      {
        heading: '3. Wofür und auf welcher Rechtsgrundlage?',
        paragraphs: [
          'Wir verarbeiten die Daten, um über Ihre Bewerbung zu entscheiden und das Verfahren durchzuführen.',
          `Rechtsgrundlagen: ${placeholder('z. B. Art. 6 Abs. 1 lit. b DSGVO, § 26 BDSG – eintragen')}.`,
        ],
      },
      {
        heading: '4. Wer erhält die Daten?',
        paragraphs: [
          'Ihre Bewerbung sehen nur die Leitung, der Träger und wer an der Auswahl beteiligt ist.',
          `Unser IT-Dienstleister ${placeholder('Name des Hosters')} betreibt den Server in unserem Auftrag (Art. 28 DSGVO). ${placeholder('weitere Empfänger, falls vorhanden')}`,
        ],
      },
      {
        heading: '5. Wie lange speichern wir die Daten?',
        paragraphs: [],
        items: [
          `Nach einer Absage: ${monthsText(r.applicantMonths)}, damit wir uns gegen Ansprüche nach dem Allgemeinen Gleichbehandlungsgesetz verteidigen können.`,
          `Ein Verfahren ohne Abschluss: ${monthsText(r.openApplicantMonths)} nach der letzten Änderung.`,
          'Werden Sie eingestellt, kommen die Unterlagen in Ihre Personalakte; dann gilt die Datenschutzinformation für Mitarbeitende.',
          accessLogLine,
        ],
      },
      rightsSection(6, false),
      ...closingSections(7, facts, 'Ohne die Angaben können wir Ihre Bewerbung nicht berücksichtigen. Die Angabe ist freiwillig.'),
    ],
  }
}

/** Infogespräche: families who come to learn about the facility (no child record yet). */
function infoVisits(facts: PrivacyTemplateFacts): PrivacyTemplate {
  const r = facts.retention
  return {
    title: 'Datenschutzinformation zum Infogespräch',
    audience: `Informationen nach Art. 13 DSGVO für Familien, die die Einrichtung „${facts.facilityName}“ in einem Infogespräch kennenlernen.`,
    sections: [
      controllerSection(facts),
      {
        heading: '2. Welche Daten verarbeiten wir?',
        paragraphs: ['In unserer Verwaltungs-App speichern wir:'],
        items: [
          'Name und Geburtsdatum des Kindes, Ihren Namen und Ihre Kontaktdaten.',
          'Den Termin, den gewünschten Betreuungsbeginn und wer das Gespräch geführt hat.',
          'Notizen und gegebenenfalls einen Bogen zum Gespräch.',
        ],
      },
      {
        heading: '3. Wofür und auf welcher Rechtsgrundlage?',
        paragraphs: [
          'Wir verarbeiten die Daten, um das Gespräch vorzubereiten und durchzuführen und – wenn Sie es wünschen – Ihr Kind für einen Platz vorzumerken.',
          `Rechtsgrundlagen: ${placeholder('z. B. Art. 6 Abs. 1 lit. b DSGVO (vorvertragliche Maßnahmen) – eintragen')}.`,
        ],
      },
      {
        heading: '4. Wer erhält die Daten?',
        paragraphs: [
          'Die Daten sehen nur die Leitung, der Träger und die Fachkräfte, die das Gespräch führen.',
          `Unser IT-Dienstleister ${placeholder('Name des Hosters')} betreibt den Server in unserem Auftrag (Art. 28 DSGVO).`,
        ],
      },
      {
        heading: '5. Wie lange speichern wir die Daten?',
        paragraphs: [],
        items: [
          `Ohne Vormerkung: ${monthsText(r.infoVisitMonths)} nach dem Gespräch.`,
          `Mit Vormerkung: bis ${monthsText(r.waitlistMonths)} nach dem gewünschten Betreuungsbeginn, wenn es nicht zur Aufnahme kommt; mit der Aufnahme gilt die Datenschutzinformation für Eltern.`,
          accessLogLine,
        ],
      },
      rightsSection(6, false),
      ...closingSections(7, facts, 'Die Angaben sind freiwillig; ohne Kontaktdaten können wir aber keinen Termin vereinbaren und Ihr Kind nicht vormerken.'),
    ],
  }
}

const BUILDERS: Record<PrivacyTemplateKind, (facts: PrivacyTemplateFacts) => PrivacyTemplate> = { parents, staff, applicants, infoVisits }

/** The template of one group, filled with what the installation knows. */
export function privacyTemplate(kind: PrivacyTemplateKind, facts: PrivacyTemplateFacts): PrivacyTemplate {
  return BUILDERS[kind](facts)
}

export function isPrivacyTemplateKind(value: unknown): value is PrivacyTemplateKind {
  return typeof value === 'string' && (PRIVACY_TEMPLATE_KINDS as readonly string[]).includes(value)
}
