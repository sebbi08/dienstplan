import { ACCESS_LOG_RETENTION_MONTHS } from './accessLog'
import { CHILD_ACCIDENT_RETENTION_YEARS } from './children'
import { IDLE_LOGOUT_MINUTES } from './loginSecurity'
import {
  isPrivacyTemplateKind, monthsText, placeholder, PRIVACY_TEMPLATE_KINDS, privacyTemplate, yearsText,
  type PrivacyTemplate, type PrivacyTemplateFacts, type PrivacyTemplateSection,
} from './privacyTemplates'
import { PAID_OVERTIME_MIN_YEARS, PAYROLL_YEARS } from './retention'

/**
 * „Verzeichnis der Verarbeitungstätigkeiten – Entwurf“ (Art. 30 DSGVO) for the Träger (Mehr → Datenschutz & Löschen →
 * Datenschutzhinweise): the processing activities the app supports, each with purpose, data subjects, kinds of data,
 * recipients (roles), the retention periods set in this installation and a placeholder for the legal basis; then the
 * technical and organisational measures the app brings. Same hint on top as the Art. 13 templates
 * (PRIVACY_TEMPLATE_HINT): a draft to complete and have checked, no legal advice. Nothing is stored.
 */

/** The print kinds of /admin/print/privacy/[kind]: the Art. 13 templates and the VVT draft (`records`). */
export const PRIVACY_PRINT_KINDS = [...PRIVACY_TEMPLATE_KINDS, 'records'] as const
export type PrivacyPrintKind = typeof PRIVACY_PRINT_KINDS[number]

export function isPrivacyPrintKind(value: unknown): value is PrivacyPrintKind {
  return value === 'records' || isPrivacyTemplateKind(value)
}

/** How many days the app keeps its nightly backups (rotateBackups in server/services/backup.ts, docs/BETRIEB.md). */
export const NIGHTLY_BACKUP_DAYS = 14

interface Activity {
  name: string
  purpose: string
  subjects: string
  data: string
  recipients: string
  retention: string[]
  legalBasis: string
}

const HOSTER = `${placeholder('IT-Dienstleister/Hoster')} als Auftragsverarbeiter (Art. 28 DSGVO)`

function activities(facts: PrivacyTemplateFacts): Activity[] {
  const r = facts.retention
  return [
    {
      name: 'Kinderakten (Aufnahme, Betreuung, Dokumentation)',
      purpose: 'Erfüllung des Betreuungsvertrags, Bildung, Erziehung und Betreuung, Entwicklungsdokumentation, Aufsicht und Abholung.',
      subjects: 'Kinder; Eltern, Sorgeberechtigte und weitere Bezugs- und Abholpersonen.',
      data: 'Stammdaten (soweit angegeben auch Geschlecht, Geburtsort, Staatsangehörigkeit, Konfession, Herkunftsland, Familiensprachen, Wohnverhältnis, Anmeldung und Betreuungswunsch), Familie (Familienstand der Eltern, Geschwister, Herkunft aus dem Ausland), Gruppe, Betreuungsform, Kontakte und Sorgerecht, weitere Angaben zu den Eltern (Anschrift, Geburtsdatum, Konfession, Staatsangehörigkeit, Beruf), Bankdaten (Zahlweg, Kontoinhaber, IBAN, Mandat), Kontaktverbote, Einwilligungen, Dokumente (z. B. Betreuungsvertrag), Beobachtungs- und Entwicklungsbögen, Notizen, Elterngespräche; Gesundheitsdaten (Art. 9 DSGVO): Allergien, Gesundheitshinweise, Medikamente, Kinderarzt, Krankenkasse, Masernnachweis.',
      recipients: `Leitung, Träger, pädagogische Fachkräfte (nach Gruppe und Rechten); ${placeholder('externe Stellen, z. B. Jugendamt')}; ${HOSTER}.`,
      retention: [`${yearsText(facts.childRetentionYears)} nach dem Austritt (Löschfrist der Kinderakten).`],
      legalBasis: placeholder('z. B. Art. 6 Abs. 1 lit. b, c DSGVO, Art. 9 Abs. 2 DSGVO, SGB VIII, Kita-Gesetz des Landes'),
    },
    {
      name: 'Vormerkungen und Infogespräche',
      purpose: 'Vorbereitung der Aufnahme: Infogespräche, Vormerkliste, Platzvergabe.',
      subjects: 'Kinder und Eltern vor der Aufnahme.',
      data: 'Name und Geburtsdatum des Kindes, Kontaktdaten der Eltern, Termin, gewünschter Beginn, Notizen.',
      recipients: `Leitung, Träger, gesprächsführende Fachkräfte; ${HOSTER}.`,
      retention: [
        `Infogespräch ohne Vormerkung: ${monthsText(r.infoVisitMonths)} nach dem Gespräch.`,
        `Vormerkung ohne Aufnahme: ${monthsText(r.waitlistMonths)} nach dem gewünschten Betreuungsbeginn.`,
      ],
      legalBasis: placeholder('z. B. Art. 6 Abs. 1 lit. b DSGVO (vorvertragliche Maßnahmen)'),
    },
    {
      name: 'Anwesenheit und Gruppenbuch',
      purpose: 'Aufsicht, Nachweis der Betreuung, Abrechnung der Mahlzeiten, pädagogische Planung der Gruppe.',
      subjects: 'Kinder; abholende Personen; Fachkräfte (als Eintragende).',
      data: 'Kommen und Gehen, abholende Person, Mahlzeiten, Abwesenheiten mit Grund, Bemerkungen; Themen und Tagesberichte der Gruppe.',
      recipients: `Fachkräfte der Gruppe, Leitung, Träger; ${HOSTER}.`,
      retention: [
        `Anwesenheiten: ${yearsText(r.attendanceYears)} nach Ende des Monats.`,
        `Gruppenbuch: ${yearsText(r.groupBookYears)}.`,
      ],
      legalBasis: placeholder('z. B. Art. 6 Abs. 1 lit. b, c DSGVO'),
    },
    {
      name: 'Gesundheitsschutz der Kinder (Unfälle, Infektionsschutz)',
      purpose: 'Unfallanzeigen an die Unfallkasse, Meldungen und Wiederzulassung nach § 34 IfSG, Belehrung der Eltern.',
      subjects: 'Kinder, Eltern, beteiligte Fachkräfte.',
      data: 'Unfallberichte, Erkrankungen nach § 34 IfSG, Atteste (Gesundheitsdaten, Art. 9 DSGVO).',
      recipients: `Leitung, Träger; ${placeholder('Unfallkasse, Gesundheitsamt')}; ${HOSTER}.`,
      retention: [`Unfallberichte ${yearsText(CHILD_ACCIDENT_RETENTION_YEARS)} nach dem Unfall (DGUV Vorschrift 1); sonst mit der Kinderakte.`],
      legalBasis: placeholder('z. B. Art. 6 Abs. 1 lit. c DSGVO, Art. 9 Abs. 2 lit. i DSGVO, IfSG, SGB VII'),
    },
    {
      name: 'Dienstplan und Zeiterfassung',
      purpose: 'Personaleinsatzplanung, Arbeitszeit, Stundenkonto, Urlaub und Abwesenheiten.',
      subjects: 'Beschäftigte.',
      data: 'Dienste, gestempelte Zeiten, Pausen, Korrekturen, Urlaub, Abwesenheiten (bei Krankheit nur ein Kürzel); im Hygieneplan, wer welche Aufgabe wann erledigt hat.',
      recipients: `Leitung, Träger; Kolleginnen und Kollegen sehen den Dienstplan; ${placeholder('Lohnbüro')}; ${HOSTER}.`,
      retention: [
        `Zeiterfassung während der Beschäftigung: ${yearsText(r.staffTimeYears)} nach Ende des Monats.`,
        `Zeitdaten nach dem Austritt: ${yearsText(r.timeYears)}.`,
        `Hygieneplan (erledigte Aufgaben): ${yearsText(r.hygieneYears)} nach Ende des Monats.`,
      ],
      legalBasis: placeholder('z. B. Art. 6 Abs. 1 lit. b, c DSGVO, § 26 BDSG, ArbZG, MiLoG'),
    },
    {
      name: 'Personalakten',
      purpose: 'Durchführung und Beendigung des Arbeitsverhältnisses, Lohnabrechnung, Personalentwicklung, Arbeitsschutz.',
      subjects: 'Beschäftigte und ihre Notfallkontakte und Kinder (Kinderkrankentage).',
      data: 'Stammdaten, Vertragsdaten, Lohn und Steuer, Qualifikationen, Pflichtdokumente, Einarbeitungs-Checklisten mit Unterschriften, Vermerk über das erweiterte Führungszeugnis, Mitarbeitergespräche, BEM, Mutterschutz, Elternzeit, Arbeitsunfälle, Schwerbehinderung (Art. 9 DSGVO).',
      recipients: `Leitung, Träger; ${placeholder('Lohnbüro, Krankenkasse, Unfallkasse, Finanzamt')}; ${HOSTER}.`,
      retention: [
        `Beurteilungen und Gespräche: ${yearsText(r.assessmentYears)} nach dem Austritt.`,
        `Verträge, Gehalt, ausgezahlte Überstunden: ${yearsText(Math.max(r.paidOvertimeYears, PAID_OVERTIME_MIN_YEARS))}.`,
        r.payrollOffice ? `Lohn- und Steuerunterlagen: beim ${placeholder('Lohnbüro')}.` : `Lohn- und Steuerunterlagen: ${yearsText(PAYROLL_YEARS)}.`,
        `Altersversorgung: ${yearsText(r.pensionYears)}; BEM: ${yearsText(r.bemYears)}; Mutterschutz: ${yearsText(r.maternityYears)}.`,
        'Vermerk über das Führungszeugnis: spätestens 3 Monate nach Ende der Tätigkeit (§ 72a Abs. 5 SGB VIII).',
        `Teamsitzungen: ${yearsText(r.teamMeetingYears)}.`,
      ],
      legalBasis: placeholder('z. B. Art. 6 Abs. 1 lit. b, c DSGVO, § 26 BDSG, Art. 9 Abs. 2 lit. b DSGVO, § 72a SGB VIII'),
    },
    {
      name: 'Bewerbungen, Hospitationen, Praktika',
      purpose: 'Durchführung des Bewerbungsverfahrens.',
      subjects: 'Bewerberinnen und Bewerber, Hospitierende, Praktikantinnen und Praktikanten.',
      data: 'Kontaktdaten, Bewerbungsunterlagen, Termine, Notizen, Stand des Verfahrens.',
      recipients: `Leitung, Träger, an der Auswahl Beteiligte; ${HOSTER}.`,
      retention: [
        `Nach einer Absage: ${monthsText(r.applicantMonths)}.`,
        `Verfahren ohne Abschluss: ${monthsText(r.openApplicantMonths)} nach der letzten Änderung.`,
      ],
      legalBasis: placeholder('z. B. Art. 6 Abs. 1 lit. b DSGVO, § 26 BDSG'),
    },
    {
      name: 'Kasse der Einrichtung',
      purpose: 'Kassenbuch und Belege der Einrichtung.',
      subjects: 'Beschäftigte (als Buchende), gegebenenfalls Eltern oder Lieferanten auf Belegen.',
      data: 'Buchungen, Belege (Fotos oder PDF), Namen der Buchenden.',
      recipients: `Leitung, Träger; ${placeholder('Buchhaltung')}; ${HOSTER}.`,
      retention: [`${yearsText(r.cashYears)}.`],
      legalBasis: placeholder('z. B. Art. 6 Abs. 1 lit. c DSGVO, § 147 AO'),
    },
    {
      name: 'Zugänge und Zugriffsprotokoll',
      purpose: 'Anmeldung, Rechteverwaltung, Nachweis der Zugriffe auf Akten (Art. 5 Abs. 2, Art. 32 DSGVO).',
      subjects: 'Alle Personen mit Zugang zur App; Personen, deren Akte geöffnet wurde.',
      data: 'Benutzername, Rolle und Rechte, Anmeldungen, Gerät; wer wann welche Akte geöffnet, geändert, gedruckt oder exportiert hat (ohne Inhalte).',
      recipients: `Nur der Träger (Zugriffsprotokoll); ${HOSTER}.`,
      retention: [`Zugriffsprotokoll: ${monthsText(ACCESS_LOG_RETENTION_MONTHS)}, danach automatisch gelöscht.`],
      legalBasis: placeholder('z. B. Art. 6 Abs. 1 lit. c, f DSGVO i. V. m. Art. 32 DSGVO'),
    },
    {
      name: 'Datensicherungen',
      purpose: 'Wiederherstellung nach Störungen (Verfügbarkeit, Art. 32 DSGVO).',
      subjects: 'Alle oben genannten.',
      data: 'Kopie der gesamten Datenbank.',
      recipients: `Träger; ${HOSTER}; ${placeholder('Ort der Sicherungskopien außerhalb des Servers')}.`,
      retention: [
        `Nächtliche Sicherungen: ${NIGHTLY_BACKUP_DAYS} Tage, danach automatisch gelöscht.`,
        `Heruntergeladene Sicherungen: ${placeholder('eure Regel, z. B. 3 Monate')}.`,
      ],
      legalBasis: placeholder('z. B. Art. 6 Abs. 1 lit. c DSGVO i. V. m. Art. 32 DSGVO'),
    },
  ]
}

function activitySection(activity: Activity, index: number): PrivacyTemplateSection {
  return {
    heading: `${index + 2}. ${activity.name}`,
    paragraphs: [],
    items: [
      `Zweck: ${activity.purpose}`,
      `Betroffene Personen: ${activity.subjects}`,
      `Kategorien von Daten: ${activity.data}`,
      `Empfänger: ${activity.recipients}`,
      `Löschfristen: ${activity.retention.join(' ')}`,
      `Rechtsgrundlage: ${activity.legalBasis}`,
      'Übermittlung in Drittländer: keine.',
    ],
  }
}

/** The VVT draft of the installation. */
export function processingRecords(facts: PrivacyTemplateFacts): PrivacyTemplate {
  const list = activities(facts)
  return {
    title: 'Verzeichnis der Verarbeitungstätigkeiten – Entwurf',
    audience: `Entwurf nach Art. 30 DSGVO für die Verarbeitungen mit der Verwaltungs-App, Löschfristen von „${facts.facilityName}“. Stand: ${placeholder('Datum')}.`,
    sections: [
      {
        heading: '1. Verantwortlicher',
        paragraphs: [
          `Verantwortlich: ${placeholder('Name und Anschrift des Trägers, vertreten durch …')}.`,
          `Datenschutzbeauftragte/r: ${placeholder('Name und Kontakt')}.`,
        ],
      },
      ...list.map(activitySection),
      {
        heading: `${list.length + 2}. Technische und organisatorische Maßnahmen (Art. 32 DSGVO)`,
        paragraphs: ['Die App bringt mit:'],
        items: [
          'Rollen und Rechte: jede Person sieht nur, was sie für ihre Aufgabe braucht; Kinderakten nach Gruppen; vertrauliche Dokumente nur mit eigenem Recht.',
          `Anmeldung mit Passwort, zweiter Anmeldeschritt (Authenticator-App) für Leitung und Träger ${placeholder('eingeschaltet? prüfen')}; Sperre nach falschen Versuchen; Abmeldung nach ${IDLE_LOGOUT_MINUTES} Minuten ohne Aktivität.`,
          'Tablet der Einrichtung: Kinderakten nur nach Eingabe der persönlichen PIN, keine Kinderdaten im Browser-Speicher.',
          'Zugriffsprotokoll: wer wann welche Akte geöffnet, geändert, gedruckt oder exportiert hat.',
          `Verschlüsselte Sicherungen mit Sicherungs-Passwort ${placeholder('festgelegt? prüfen')}; nächtliche Sicherung.`,
          `Verschlüsselte Verbindung (HTTPS) ${placeholder('über den Reverse-Proxy eingerichtet? prüfen')}; Sicherheits-Header gegen Einbetten in fremde Seiten.`,
          'Fotos werden ohne Metadaten (z. B. GPS-Position) gespeichert; keine Anfragen an fremde Server (Schriften, Symbole kommen aus der App).',
          'Löschfristen je Datenart, Löschen nach Fristen durch den Träger; Datenauskunft (Art. 15, 20 DSGVO) als Export; Sperrvermerk (Art. 18 DSGVO).',
          `Organisatorisch: ${placeholder('Schulung und Verpflichtung auf Vertraulichkeit, Zutritt zum Server, Umgang mit Ausdrucken – ergänzen')}.`,
        ],
      },
    ],
  }
}

/** The printout of a kind: an Art. 13 template or the VVT draft. */
export function privacyDocument(kind: PrivacyPrintKind, facts: PrivacyTemplateFacts): PrivacyTemplate {
  return kind === 'records' ? processingRecords(facts) : privacyTemplate(kind, facts)
}
