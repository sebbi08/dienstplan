import { describe, expect, it } from 'vitest'
import { de } from '../../app/locales/de'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { foldsManagerParts, JOB_TITLES, managerSectionIds, QUALIFICATION_TITLES, reportDue, reportState } from '../../shared/domain/accidents'
import { ACCIDENT_STARTERS, starterContent } from '../../shared/domain/forms/starters'
import type { FormContent } from '../../shared/domain/forms'

describe('accident domain', () => {
  it('keeps the prefill words of job titles and qualifications equal to the app\'s texts', () => {
    const { other: _other, ...jobs } = de.contract.jobs
    expect(JOB_TITLES).toEqual(jobs)
    // students as an activity („Studierende/r …“), everything else as in the app
    const { none: _none, studium_1: _s1, studium_2: _s2, studium_3: _s3, ...qualifications } = de.staffing.qualifications
    const { studium_1, studium_2, studium_3, ...titles } = QUALIFICATION_TITLES
    expect(titles).toEqual(qualifications)
    expect([studium_1, studium_2, studium_3]).toEqual([
      'Studierende/r praxisintegriert/dual (1. Studienjahr)', 'Studierende/r praxisintegriert/dual (2. Studienjahr)',
      'Studierende/r praxisintegriert/dual (ab 3. Studienjahr)',
    ])
  })

  it('a report is due with Arztbesuch or arbeitsunfähig until reported; overdue after 3 days', () => {
    expect(reportDue({ doctor: true, unfit: false, reportedOn: null })).toBe(true)
    expect(reportDue({ doctor: false, unfit: true, reportedOn: null })).toBe(true)
    expect(reportDue({ doctor: true, unfit: true, reportedOn: '2026-11-18' })).toBe(false)
    expect(reportDue({ doctor: false, unfit: false, reportedOn: null })).toBe(false)
    expect(['2026-11-17', '2026-11-19', '2026-11-20', '2026-11-21'].map(today => reportState('2026-11-17', today)))
      .toEqual(['upcoming', 'upcoming', 'today', 'overdue'])
  })
})

describe('the Unfallanzeige for Mitarbeitende: only their parts open', () => {
  let next = 0
  const u1000 = starterContent(ACCIDENT_STARTERS.find(starter => starter.key === 'accident_u1000')!, () => `id${++next}`)
  const titleOf = (content: FormContent, ids: string[]) => content.sections.filter(section => ids.includes(section.id)).map(section => section.title)

  it('finds the parts of Träger and Leitung by the official field numbers: company (1–3), activity (23–26), questions (29)', () => {
    expect(titleOf(u1000, managerSectionIds(u1000))).toEqual(['Unternehmen', 'Tätigkeit', 'Rückfragen'])
    // A copy whose section was renamed keeps its parts; a section mixing in a field of the person stays open.
    const renamed: FormContent = { sections: u1000.sections.map(section => (section.title === 'Unternehmen' ? { ...section, title: 'Träger' } : section)) }
    expect(titleOf(renamed, managerSectionIds(renamed))).toEqual(['Träger', 'Tätigkeit', 'Rückfragen'])
    const mixed: FormContent = { sections: [{ ...u1000.sections[0]!, items: [...u1000.sections[0]!.items, u1000.sections[2]!.items[2]!] }] }
    expect(managerSectionIds(mixed)).toEqual([])
    // A section without numbered items (an own one added to the copy) is never folded.
    expect(managerSectionIds({ sections: [{ id: 's', title: 'Eigenes', hint: '', items: [{ id: 'q', kind: 'text', question: 'Bemerkung' }] }] })).toEqual([])
  })

  it('folds them only for whoever cannot report (the person themself), only in the U 1000 about an employee', () => {
    const form = { subject: 'employee' as const, printLayout: 'u1000' as const, canReport: false }
    expect(foldsManagerParts(form)).toBe(true)
    expect(foldsManagerParts({ ...form, canReport: true })).toBe(false)
    expect(foldsManagerParts({ ...form, printLayout: null })).toBe(false)
    expect(foldsManagerParts({ ...form, subject: 'child' })).toBe(false)
    expect(de.accidents.managerPartsHint).toContain('Träger oder Leitung')
  })

  it('keeps the folded answers (the filler only hides them) and flattens the frames on phones', () => {
    const filler = readFileSync(join(process.cwd(), 'app', 'components', 'forms', 'FormFiller.vue'), 'utf8')
    expect(filler).toContain('foldedSections')
    const panel = readFileSync(join(process.cwd(), 'app', 'components', 'accidents', 'AccidentPanel.vue'), 'utf8')
    expect(panel).toContain(':folded-sections="foldedSections"')
    const list = readFileSync(join(process.cwd(), 'app', 'components', 'accidents', 'AccidentList.vue'), 'utf8')
    expect(list).toContain('max-md:ring-0')
    const page = readFileSync(join(process.cwd(), 'app', 'pages', 'my', 'accidents.vue'), 'utf8')
    expect(page).toContain('max-md:ring-0')
  })
})
