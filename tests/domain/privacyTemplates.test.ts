import { describe, expect, it } from 'vitest'
import { RETENTION_DEFAULTS } from '../../shared/domain/retention'
import {
  isPrivacyTemplateKind, PRIVACY_TEMPLATE_HINT, PRIVACY_TEMPLATE_KINDS, privacyTemplate, type PrivacyTemplateFacts,
} from '../../shared/domain/privacyTemplates'

const FACTS: PrivacyTemplateFacts = {
  facilityName: 'Kita Sonnenschein',
  childRetentionYears: 4,
  retention: {
    ...RETENTION_DEFAULTS, timeYears: 3, assessmentYears: 5, bemYears: 2, maternityYears: 1, applicantMonths: 7,
    openApplicantMonths: 11, infoVisitMonths: 9, waitlistMonths: 18, attendanceYears: 2, staffTimeYears: 6, teamMeetingYears: 1,
    groupBookYears: 5, payrollOffice: false,
  },
  noticeUrl: null,
}

/** All the text of a template, for looking things up. */
const textOf = (kind: Parameters<typeof privacyTemplate>[0], facts = FACTS) => {
  const template = privacyTemplate(kind, facts)
  return [template.title, template.audience, ...template.sections.flatMap(section => [section.heading, ...section.paragraphs, ...section.items ?? []])].join('\n')
}

describe('the Art. 13 templates', () => {
  it('has one for the parents, the staff, the applicants and the info visits', () => {
    expect(PRIVACY_TEMPLATE_KINDS).toEqual(['parents', 'staff', 'applicants', 'infoVisits'])
    expect(isPrivacyTemplateKind('staff')).toBe(true)
    expect(isPrivacyTemplateKind('vvt')).toBe(false)
    expect(isPrivacyTemplateKind(undefined)).toBe(false)
  })

  it('says on top that it is a template to adapt, no legal advice', () => {
    expect(PRIVACY_TEMPLATE_HINT).toBe('Vorlage – bitte anpassen und von eurer/eurem Datenschutzbeauftragten prüfen lassen. Keine Rechtsberatung.')
  })

  it.each(PRIVACY_TEMPLATE_KINDS)('%s: names the facility and leaves what only the Träger knows as [placeholders]', (kind) => {
    const text = textOf(kind)
    expect(text).toContain('„Kita Sonnenschein“')
    for (const placeholder of ['[Name und Anschrift des Trägers', '[Name und Kontakt eurer/eures Datenschutzbeauftragten]', 'Rechtsgrundlagen: [', '[Name des Hosters]', '[zuständige Datenschutz-Aufsichtsbehörde']) {
      expect(text, placeholder).toContain(placeholder)
    }
    // The rights of Art. 15 to 21 and 77, and no automated decisions.
    for (const article of ['Art. 15', 'Art. 16', 'Art. 17', 'Art. 18', 'Art. 20', 'Art. 21', 'Art. 77', 'Art. 22']) expect(text, article).toContain(article)
    // Every placeholder is closed.
    expect(text.split('[').length).toBe(text.split(']').length)
  })

  it('fills in the parents\' retention periods of this installation', () => {
    const text = textOf('parents')
    expect(text).toContain('Die Akte Ihres Kindes mit allen Dokumenten: 4 Jahre nach dem Austritt. Unfallberichte bleiben 5 Jahre nach dem Unfall (DGUV Vorschrift 1).')
    expect(text).toContain('Anwesenheiten (mit abholender Person und Mahlzeiten): 2 Jahre nach Ende des Monats.')
    expect(text).toContain('Gruppenbuch (Themen und Tagesberichte der Gruppe): 5 Jahre.')
    expect(text).toContain('Vormerkungen ohne Aufnahme: 18 Monate nach dem gewünschten Betreuungsbeginn.')
    expect(text).toContain('Zugriffsprotokoll')
    // The data the app stores for them, health data included; withdrawing a consent.
    for (const part of [
      'Geschlecht', 'Stadtteil', 'Familiensprachen', 'Geburtsort', 'Staatsangehörigkeit', 'Konfession', 'Herkunftsland', 'bei wem das Kind wohnt',
      'Tag der Anmeldung', 'Betreuungswunsch', 'Familienstand der Eltern', 'Zahl der Geschwister', 'Gesundheitshinweise', 'Krankenkasse', 'Beruf',
      'Wofür die freiwilligen Angaben',
    ]) expect(text, part).toContain(part)
    for (const part of ['Allergien', 'Abholberechtigung', 'Einwilligungen', 'Anwesenheit', 'Art. 7 Abs. 3']) expect(text, part).toContain(part)
  })

  it('fills in the staff\'s periods, with the payroll as set and paid overtime at least 8 years', () => {
    const text = textOf('staff')
    expect(text).toContain('Zeitdaten (Dienstplan, Zeiterfassung, Urlaub, Abwesenheiten): 3 Jahre.')
    expect(text).toContain('Beurteilungen und Gespräche: 5 Jahre.')
    expect(text).toContain('Verträge, Gehalt und ausgezahlte Überstunden: 8 Jahre.')
    expect(text).toContain('Lohn- und Steuerunterlagen: 6 Jahre.')
    expect(text).toContain('Unterlagen zur betrieblichen Altersversorgung (nicht in der App): 30 Jahre.')
    expect(textOf('staff', { ...FACTS, retention: { ...FACTS.retention, pensionYears: 40 } })).toContain('Altersversorgung (nicht in der App): 40 Jahre.')
    expect(text).toContain('BEM-Unterlagen: 2 Jahre nach Abschluss des Verfahrens; Mutterschutz: 1 Jahr nach Ende des Falls.')
    expect(text).toContain('Während der Beschäftigung: Zeiterfassung 6 Jahre nach Ende des Monats, Teamsitzungen 1 Jahr.')
    expect(text).toContain('§ 72a')
    expect(textOf('staff', { ...FACTS, retention: { ...FACTS.retention, payrollOffice: true } }))
      .toContain('Lohn- und Steuerunterlagen bewahrt [Lohnbüro/Steuerberatung] auf')
  })

  it('fills in the applicants\' and the info visits\' months', () => {
    expect(textOf('applicants')).toContain('Nach einer Absage: 7 Monate')
    expect(textOf('applicants')).toContain('Ein Verfahren ohne Abschluss: 11 Monate nach der letzten Änderung.')
    expect(textOf('infoVisits')).toContain('Ohne Vormerkung: 9 Monate nach dem Gespräch.')
    expect(textOf('infoVisits')).toContain('Mit Vormerkung: bis 18 Monate nach dem gewünschten Betreuungsbeginn')
  })

  it('links the Träger\'s privacy notice when set, else leaves a placeholder', () => {
    expect(textOf('parents')).toContain('[Adresse eurer Datenschutzhinweise]')
    expect(textOf('parents', { ...FACTS, noticeUrl: 'https://traeger.de/datenschutz' })).toContain('unter https://traeger.de/datenschutz.')
  })
})
