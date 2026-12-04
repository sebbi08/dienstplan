import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { de } from '../../app/locales/de'
import { myDueKinds, myDueLine, myNextText } from '../../app/utils/requirements'
import type { MyRequirementsDto } from '../../shared/types/api'

type Kind = MyRequirementsDto['kinds'][number]
const kind = (id: number, name: string, changes: Partial<Kind> = {}): Kind => ({
  type: { id, name, intervalMonths: 24, firstIntervalMonths: null }, lastDate: null, dueOn: null, due: false, planned: null, ...changes,
})
const page = (path: string) => readFileSync(join(process.cwd(), 'app', 'pages', path), 'utf8')

describe('„Meine Pflichttermine“', () => {
  const doctor = kind(1, 'Betriebsarzt', { lastDate: '2023-01-01', dueOn: '2026-01-01', due: true })
  const firstAid = kind(2, 'Erste-Hilfe-Kurs', { due: true, planned: { date: '2026-12-15', endDate: null } })
  const briefing = kind(3, 'Belehrung Infektionsschutz', { lastDate: '2025-11-20', dueOn: '2027-11-20' })
  const measles = kind(4, 'Masernimpfung', { due: true })

  it('lists in the red box „Fällig“ what the start page counts, with since when or „noch nie“ and the appointment planned', () => {
    expect(de.requirements.myDueTitle).toBe('Fällig')
    expect(myDueKinds([doctor, firstAid, briefing, measles]).map(entry => entry.type.id)).toEqual([1, 2, 4])
    expect(myDueLine(doctor)).toBe('Betriebsarzt – seit 01.01.2026 fällig')
    expect(myDueLine(firstAid)).toBe('Erste-Hilfe-Kurs – noch nie, geplant am 15.12.2026')
    expect(myDueLine(measles)).toBe('Masernimpfung – noch nie')
    expect(myDueLine({ ...doctor, planned: { date: '2027-01-12', endDate: '2027-01-13' } }))
      .toBe('Betriebsarzt – seit 01.01.2026 fällig, geplant vom 12.01.2027 bis 13.01.2027')
  })

  it('names as „Nächster Termin“ the appointment planned in the calendar, else the due date', () => {
    expect(myNextText(firstAid)).toBe('geplant am 15.12.2026')
    expect(myNextText(briefing)).toBe('20.11.2027')
    expect(myNextText(doctor)).toBe('01.01.2026')
    expect(myNextText(measles)).toBe('jetzt fällig')
    expect(myNextText(kind(5, 'Führungszeugnis'))).toBe('–')
  })

  it('keeps the own emergency contacts on a page of their own („Meins“ → „Meine Notfallkontakte“)', () => {
    expect(page('my/requirements.vue')).not.toContain('EmployeesEmergencyContactsSection')
    expect(page('my/emergency-contacts.vue')).toMatch(/<EmployeesEmergencyContactsSection [^>]*\bown \/>/)
    expect(de.nav.myEmergencyContacts).toBe('Meine Notfallkontakte')
  })
})
