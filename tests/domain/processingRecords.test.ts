import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ACCESS_LOG_RETENTION_MONTHS } from '../../shared/domain/accessLog'
import {
  isPrivacyPrintKind, NIGHTLY_BACKUP_DAYS, PRIVACY_PRINT_KINDS, privacyDocument, processingRecords,
} from '../../shared/domain/processingRecords'
import { privacyTemplate, type PrivacyTemplateFacts } from '../../shared/domain/privacyTemplates'
import { RETENTION_DEFAULTS } from '../../shared/domain/retention'

const FACTS: PrivacyTemplateFacts = {
  facilityName: 'Kita Sonnenschein',
  childRetentionYears: 4,
  retention: { ...RETENTION_DEFAULTS, attendanceYears: 2, staffTimeYears: 6, applicantMonths: 7, cashYears: 9, payrollOffice: false },
  noticeUrl: null,
}

const textOf = (facts = FACTS) => {
  const draft = processingRecords(facts)
  return [draft.title, draft.audience, ...draft.sections.flatMap(section => [section.heading, ...section.paragraphs, ...section.items ?? []])].join('\n')
}

describe('Verzeichnis der Verarbeitungstätigkeiten – Entwurf (Art. 30 DSGVO)', () => {
  it('is a print kind next to the Art. 13 templates', () => {
    expect(PRIVACY_PRINT_KINDS).toEqual(['parents', 'staff', 'applicants', 'infoVisits', 'records'])
    expect(isPrivacyPrintKind('records')).toBe(true)
    expect(isPrivacyPrintKind('parents')).toBe(true)
    expect(isPrivacyPrintKind('vvt')).toBe(false)
    expect(privacyDocument('records', FACTS)).toEqual(processingRecords(FACTS))
    expect(privacyDocument('staff', FACTS)).toEqual(privacyTemplate('staff', FACTS))
  })

  it('lists the activities the app supports, each with purpose, subjects, data, recipients, periods and legal basis', () => {
    const draft = processingRecords(FACTS)
    expect(draft.title).toBe('Verzeichnis der Verarbeitungstätigkeiten – Entwurf')
    const headings = draft.sections.map(section => section.heading)
    for (const name of ['Kinderakten', 'Vormerkungen und Infogespräche', 'Anwesenheit', 'Dienstplan und Zeiterfassung', 'Personalakten',
      'Bewerbungen', 'Zugriffsprotokoll', 'Datensicherungen', 'Technische und organisatorische Maßnahmen']) {
      expect(headings.some(heading => heading.includes(name)), name).toBe(true)
    }
    for (const section of draft.sections.slice(1, -1)) {
      for (const label of ['Zweck: ', 'Betroffene Personen: ', 'Kategorien von Daten: ', 'Empfänger: ', 'Löschfristen: ', 'Rechtsgrundlage: [']) {
        expect(section.items!.some(item => item.startsWith(label)), `${section.heading}: ${label}`).toBe(true)
      }
    }
  })

  it('fills in the installation\'s periods and leaves the rest as [placeholders]', () => {
    const text = textOf()
    expect(text).toContain('4 Jahre nach dem Austritt (Löschfrist der Kinderakten)')
    expect(text).toContain('Anwesenheiten: 2 Jahre nach Ende des Monats.')
    expect(text).toContain('Zeiterfassung während der Beschäftigung: 6 Jahre')
    expect(text).toContain('Nach einer Absage: 7 Monate.')
    expect(text).toContain('9 Jahre.')
    expect(text).toContain('Lohn- und Steuerunterlagen: 6 Jahre.')
    expect(text).toContain(`Zugriffsprotokoll: ${ACCESS_LOG_RETENTION_MONTHS} Monate`)
    expect(text).toContain(`Nächtliche Sicherungen: ${NIGHTLY_BACKUP_DAYS} Tage`)
    expect(text).toContain('„Kita Sonnenschein“')
    for (const placeholder of ['[Name und Anschrift des Trägers', '[IT-Dienstleister/Hoster]', 'Stand: [Datum]']) expect(text).toContain(placeholder)
    expect(textOf({ ...FACTS, retention: { ...FACTS.retention, payrollOffice: true } })).toContain('Lohn- und Steuerunterlagen: beim [Lohnbüro].')
  })

  it('names the days the app keeps its nightly backups', () => {
    expect(readFileSync('server/services/backup.ts', 'utf8')).toContain(`rotateBackups(dir: string, keep = ${NIGHTLY_BACKUP_DAYS})`)
  })

  it('names the measures the app brings', () => {
    const measures = processingRecords(FACTS).sections.at(-1)!.items!.join('\n')
    for (const measure of ['Rollen und Rechte', 'zweiter Anmeldeschritt', 'Zugriffsprotokoll', 'Verschlüsselte Sicherungen', 'PIN', 'ohne Metadaten', 'Sperrvermerk']) {
      expect(measures).toContain(measure)
    }
  })
})
