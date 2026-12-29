import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { de } from '../../app/locales/de'
import {
  AREA_SECTIONS, FACILITY_CARE_PATH, FORMER_SECTIONS, GROUP_SECTIONS, JUMP_LINKS_FROM, MOVED_SECTIONS, SETTINGS_AREAS, areaAnchorAction, areaOfSlug, areaPath,
  normalizeSearch, privacyPath, readOnlyForViewer, requestedPrivacyTab, searchSettings, visiblePrivacyTabs, visibleSettingsAreas,
  type SettingsViewer,
} from '../../app/utils/settingsAreas'
import { effectivePermissions } from '../../shared/domain/permissionBundles'

/** The role's default permissions, as the session hands them over. */
function viewerOf(role: 'provider' | 'admin'): SettingsViewer {
  const permissions = effectivePermissions({ role })
  return { can: key => permissions.has(key) }
}
const provider = viewerOf('provider')
const leitung = viewerOf('admin')

const keysOf = (viewer: SettingsViewer) => visibleSettingsAreas(viewer).map(entry => [entry.area, entry.sections.map(section => section.key)])

describe('visibleSettingsAreas', () => {
  it('shows the Träger every area and section', () => {
    expect(keysOf(provider)).toEqual([
      ['facility', ['facilities', 'facility-hours', 'tablet', 'letters', 'hygiene', 'privacy']],
      ['groups', ['group-list']],
      ['roster', ['shift-templates', 'week-templates', 'codes', 'coverage-rules', 'warning-rules']],
      ['time', ['time-tracking']],
      ['children', ['document-types', 'consent-questions', 'overview-sheets', 'school-children', 'school-districts', 'attendance', 'ifsg', 'ifsg-local', 'reminders']],
      ['staff', [
        'staffing', 'required-documents', 'onboarding', 'requirement-types', 'leave-module', 'leave-counting', 'leave-forfeit', 'child-sick-days',
        'bem-invitation', 'parental-leave', 'staff-retention',
      ]],
    ])
  })

  it('hides the Träger-only sections from the Leitung (Löschfrist, Datensicherung, Urlaubsanträge); the facility cards show only her own', () => {
    expect(keysOf(leitung)).toEqual([
      ['facility', ['facilities', 'facility-hours', 'tablet', 'letters', 'hygiene']],
      ['groups', ['group-list']],
      ['roster', ['shift-templates', 'week-templates', 'codes', 'coverage-rules', 'warning-rules']],
      ['time', ['time-tracking']],
      ['children', ['document-types', 'consent-questions', 'overview-sheets', 'school-children', 'school-districts', 'attendance', 'ifsg', 'ifsg-local', 'reminders']],
      ['staff', ['staffing', 'required-documents', 'onboarding', 'requirement-types', 'leave-counting', 'leave-forfeit', 'child-sick-days', 'bem-invitation', 'staff-retention']],
    ])
  })

  it('gives each area its own address', () => {
    expect(visibleSettingsAreas(provider).map(entry => entry.path)).toEqual([
      '/admin/settings/facility', '/admin/settings/groups', '/admin/settings/roster', '/admin/settings/time-tracking',
      '/admin/settings/children', '/admin/settings/staff',
    ])
    for (const area of SETTINGS_AREAS) expect(areaOfSlug(areaPath(area).split('/').pop())).toBe(area)
    expect(areaOfSlug('unknown')).toBeNull()
    expect(areaOfSlug(undefined)).toBeNull()
  })
})

describe('the former sections', () => {
  const all = [...Object.values(AREA_SECTIONS).flat(), ...GROUP_SECTIONS]

  it('are each reachable in exactly one place', () => {
    const replaced = all.flatMap(section => section.replaces)
    for (const former of FORMER_SECTIONS) expect(replaced.filter(key => key === former), former).toHaveLength(1)
    expect(replaced).toHaveLength(FORMER_SECTIONS.length)
  })

  it('are all reachable for the Träger (the Leitung misses only the Träger-only ones)', () => {
    const replacedFor = (viewer: SettingsViewer) => new Set([
      ...visibleSettingsAreas(viewer).flatMap(entry => entry.sections.flatMap(section => section.replaces)),
      ...GROUP_SECTIONS.flatMap(section => section.replaces),
    ])
    expect([...replacedFor(provider)].sort()).toEqual([...FORMER_SECTIONS].sort())
    // The facility cards are the Leitung's too (her own card, with its Kontakt read-only).
    expect(FORMER_SECTIONS.filter(key => !replacedFor(leitung).has(key)).sort()).toEqual(['backup', 'leave-module', 'retention'])
  })

  it('have unique section keys', () => {
    const keys = all.map(section => section.key)
    expect(new Set(keys).size).toBe(keys.length)
  })
})

describe('searchSettings', () => {
  const firstHit = (query: string, viewer = provider) => searchSettings(query, viewer)[0]

  it('finds the Kontakt of a facility in its card (Träger and Leitung)', () => {
    for (const viewer of [provider, leitung]) {
      expect(firstHit('Telefonnummer', viewer)).toMatchObject({ key: 'facilities', to: '/admin/settings/facility#section-facilities' })
    }
  })

  it('finds „Betreuungsformen und Kosten“ in the facility\'s card (Träger and Leitung), no longer in the area Kinder', () => {
    expect(FACILITY_CARE_PATH).toBe('/admin/settings/facility#facility-care')
    for (const viewer of [provider, leitung]) {
      for (const query of ['Betreuungsform', 'Elternbeitrag', 'Kosten', 'Platzkosten', 'Essensgeld', 'Eintrittsmonat', 'tagesgenau', 'Tage pro Woche']) {
        expect(searchSettings(query, viewer)[0], query).toEqual({
          key: 'facility-care', title: 'Betreuungsformen und Kosten', where: 'Einrichtung', to: '/admin/settings/facility#facility-care',
        })
      }
      expect(searchSettings('Elternbeitrag', viewer).map(hit => hit.where)).not.toContain('Kinder')
    }
    // Not for whoever does not see the facility cards.
    expect(searchSettings('Elternbeitrag', { can: () => false })).toEqual([])
    // Old links to the former sections of the area Kinder lead there.
    for (const anchor of ['#section-care-types', '#section-care-fees']) {
      expect(areaAnchorAction(anchor, [])).toEqual({ kind: 'redirect', to: FACILITY_CARE_PATH })
    }
    // The facility cards handle #facility-care themselves; the area page does not scroll for it.
    expect(areaAnchorAction('#facility-care', [])).toEqual({ kind: 'none' })
    // The overview tile of the area Einrichtung names it.
    expect(visibleSettingsAreas(leitung).find(entry => entry.area === 'facility')?.summary).toContain('Betreuungsformen und Kosten')
  })

  it('finds Anwesenheit & Essen by „Snack“ and „Essen“', () => {
    expect(firstHit('Snack')).toMatchObject({ key: 'attendance', where: 'Kinder', to: '/admin/settings/children#section-attendance' })
    expect(firstHit('essen')?.key).toBe('attendance')
  })

  it('finds the notice on remaining leave by „Resturlaub“ and „verfällt“, for the Leitung too', () => {
    expect(firstHit('Resturlaub')).toMatchObject({ key: 'leave-forfeit', to: '/admin/settings/staff#section-leave-forfeit' })
    expect(firstHit('verfällt', leitung)?.key).toBe('leave-forfeit')
  })

  it('finds the Schulbezirke by „Schulbezirk“ and „Straßenliste“, for the Leitung too', () => {
    expect(firstHit('Schulbezirk')).toMatchObject({ key: 'school-districts', to: '/admin/settings/children#section-school-districts' })
    expect(firstHit('Straßenliste', leitung)?.key).toBe('school-districts')
  })

  it('finds the Tablet by „PIN“', () => {
    expect(firstHit('PIN')).toMatchObject({ key: 'tablet', to: '/admin/settings/facility#section-tablet' })
    expect(firstHit('pin', leitung)?.key).toBe('tablet')
  })

  const facility = { groups: [{ id: 4, name: 'Bären' }], hasGroupTypes: true }

  it('leads „Farbe“ to the groups', () => {
    expect(searchSettings('Farbe', provider, facility)[0]).toMatchObject({ key: 'group-color', to: '/admin/settings/groups#section-group-list' })
  })

  it('offers the sections of a group\'s page only when the facility has groups, the Gruppenart only with group types', () => {
    expect(searchSettings('Farbe', provider).map(hit => hit.key)).not.toContain('group-color')
    expect(searchSettings('Öffnungszeiten', provider).map(hit => hit.key)).toEqual(['facility-hours'])
    expect(searchSettings('Gruppenart', provider, facility).map(hit => hit.key)).toContain('group-type')
    expect(searchSettings('Gruppenart', provider, { ...facility, hasGroupTypes: false }).map(hit => hit.key)).not.toContain('group-type')
    expect(searchSettings('Farbe', provider, { ...facility, hasGroupTypes: false }).map(hit => hit.key)).toContain('group-color')
  })

  it('prefers a name starting with the text over one containing it and over a keyword', () => {
    expect(searchSettings('Codes', provider).map(hit => hit.key)[0]).toBe('codes')
    expect(searchSettings('Öffnungszeiten', provider, facility).map(hit => hit.key)).toEqual(['facility-hours', 'group-hours'])
  })

  it('ignores case and umlauts', () => {
    expect(normalizeSearch('Schließung ÄÖÜ')).toBe('schliessung aou')
    expect(firstHit('oeffnung')).toBeUndefined()
    expect(firstHit('offnungszeiten')?.key).toBe('facility-hours')
    expect(firstHit('LÖSCHFRIST')?.to).toBe('/admin/retention?tab=periods')
  })

  it('leads the Löschfristen and the Datensicherung to „Datenschutz & Löschen“ (the Leitung finds her staff periods there)', () => {
    expect(searchSettings('ausgezahlt', provider)[0]).toMatchObject({ key: 'staff-retention', where: 'Mitarbeitende', to: '/admin/retention?tab=periods' })
    expect(searchSettings('Löschfristen', provider).map(hit => [hit.key, hit.to])).toEqual([['staff-retention', '/admin/retention?tab=periods'], ['privacy', '/admin/retention?tab=periods']])
    expect(searchSettings('Datensicherung', provider)[0]).toMatchObject({ key: 'privacy' })
    expect(searchSettings('ausgezahlt', leitung).map(hit => [hit.key, hit.to])).toEqual([['staff-retention', '/admin/retention?tab=periods']])
    expect(searchSettings('Löschfristen', leitung).map(hit => hit.key)).toEqual(['staff-retention'])
    expect(searchSettings('Datensicherung', leitung)).toEqual([])
  })

  it('opens on „Datenschutz & Löschen“ only the tabs the viewer may (the Leitung: Fristen; the Datenauskunft: the Träger)', () => {
    expect(visiblePrivacyTabs(provider.can)).toEqual(['due', 'periods', 'notices', 'backup', 'export'])
    expect(visiblePrivacyTabs(leitung.can)).toEqual(['periods'])
    expect(visiblePrivacyTabs(() => false)).toEqual([])
    expect(requestedPrivacyTab(undefined, ['periods'])).toBe('periods')
    expect(requestedPrivacyTab('due', ['periods'])).toBe('periods')
    expect(requestedPrivacyTab('backup', ['due', 'periods', 'backup'])).toBe('backup')
    expect(requestedPrivacyTab('export', ['due', 'periods', 'backup', 'export'])).toBe('export')
    // „Datenschutzhinweise“ (the link and the print templates): the Träger's (settings.retention), never the Leitung's.
    expect(requestedPrivacyTab('notices', visiblePrivacyTabs(provider.can))).toBe('notices')
    expect(requestedPrivacyTab('notices', visiblePrivacyTabs(leitung.can))).toBe('periods')
    expect(searchSettings('Datenschutzhinweise', provider).map(hit => hit.key)).toEqual(['privacy'])
    expect(searchSettings('Datenauskunft', provider).map(hit => hit.key)).toEqual(['privacy'])
    expect(searchSettings('Datenauskunft', leitung)).toEqual([])
  })

  it('decides what an area page does with the anchor: redirect a moved section, open the fold, else scroll', () => {
    expect(areaAnchorAction('', [])).toEqual({ kind: 'none' })
    expect(areaAnchorAction('#section-backup', [])).toEqual({ kind: 'redirect', to: '/admin/retention?tab=backup' })
    expect(areaAnchorAction('#section-employee-retention', ['codes'])).toEqual({ kind: 'redirect', to: '/admin/retention?tab=periods' })
    expect(areaAnchorAction('#section-retention', [])).toEqual({ kind: 'redirect', to: '/admin/retention?tab=periods' })
    expect(areaAnchorAction('#section-codes', ['codes', 'leave-counting'])).toEqual({ kind: 'scroll', id: 'section-codes', openFold: true })
    expect(areaAnchorAction('#section-codes', [])).toEqual({ kind: 'scroll', id: 'section-codes', openFold: false })
    expect(areaAnchorAction('section-tablet', ['codes'])).toEqual({ kind: 'scroll', id: 'section-tablet', openFold: false })
  })

  it('opens the tabs of „Datenschutz & Löschen“ and sends the former settings anchors there', () => {
    expect([privacyPath('due'), privacyPath('periods'), privacyPath('backup')]).toEqual(['/admin/retention', '/admin/retention?tab=periods', '/admin/retention?tab=backup'])
    expect([requestedPrivacyTab('backup'), requestedPrivacyTab(['periods']), requestedPrivacyTab('x'), requestedPrivacyTab(undefined)]).toEqual(['backup', 'periods', 'due', 'due'])
    expect(MOVED_SECTIONS).toEqual({
      'section-retention': '/admin/retention?tab=periods', 'section-employee-retention': '/admin/retention?tab=periods', 'section-backup': '/admin/retention?tab=backup',
      'section-care-types': '/admin/settings/facility#facility-care', 'section-care-fees': '/admin/settings/facility#facility-care',
    })
    // No section of an area uses a moved anchor any more.
    for (const sections of Object.values(AREA_SECTIONS)) {
      for (const section of sections) expect(MOVED_SECTIONS[`section-${section.key}`], section.key).toBeUndefined()
    }
  })

  it('names on every link card the page its button opens', () => {
    const page = readFileSync('app/pages/admin/settings/[area].vue', 'utf8')
    expect(page).toContain(':label="de.hygiene.settingsOpen"')
    expect(de.hygiene.settingsOpen).toBe('Hygieneplan öffnen')
    // Every other section on a page of its own lives on „Datenschutz & Löschen“: another one needs its own label.
    const linked = Object.values(AREA_SECTIONS).flat().filter(section => section.to)
    expect(linked.filter(section => !section.to!.startsWith('/admin/retention')).map(section => section.key)).toEqual(['hygiene'])
    // No label left out: the card has no default any more.
    expect(readFileSync('app/components/settings/LinkCard.vue', 'utf8')).toContain('label: string }')
  })

  it('marks the settings for all facilities and folds the Träger\'s sections for whoever only reads them', () => {
    const all = Object.values(AREA_SECTIONS).flat()
    // Only what is really the same everywhere (the staff Löschfristen are per facility).
    expect(all.filter(section => section.global).map(section => section.key).sort()).toEqual(['child-sick-days', 'codes', 'leave-module'])
    expect(all.filter(section => readOnlyForViewer(section, leitung)).map(section => section.key)).toEqual(['codes', 'leave-counting', 'child-sick-days', 'parental-leave'])
    expect(all.filter(section => readOnlyForViewer(section, provider))).toEqual([])
    // Elternzeit im Dienstplan: folded for whoever sees the contract data without editing it.
    const contractReader: SettingsViewer = { can: key => key === 'settings.facility' || key === 'employees.contractView' }
    expect(visibleSettingsAreas(contractReader).find(entry => entry.area === 'staff')!.sections.filter(section => readOnlyForViewer(section, contractReader))
      .map(section => section.key)).toContain('parental-leave')
  })

  it('gives the long areas jump links (Kinder, Mitarbeitende, Einrichtung, Dienstplan)', () => {
    const long = visibleSettingsAreas(provider).filter(entry => entry.sections.length >= JUMP_LINKS_FROM).map(entry => entry.area)
    expect(long).toEqual(['facility', 'roster', 'children', 'staff'])
  })

  it('calls the staff area „Mitarbeitende“ and holds the Pflichttermine and the leave settings there', () => {
    const staff = visibleSettingsAreas(provider).find(entry => entry.area === 'staff')!
    expect(staff.title).toBe('Mitarbeitende')
    expect(staff.sections.map(section => section.key)).toEqual(expect.arrayContaining(['requirement-types', 'leave-module', 'leave-counting', 'leave-forfeit']))
  })

  it('finds the Kinderkrankentage of the staff for the Träger and the Leitung (who only reads them)', () => {
    for (const viewer of [provider, leitung]) {
      expect(searchSettings('Kind krank', viewer)[0]).toMatchObject({ key: 'child-sick-days', where: 'Mitarbeitende', to: '/admin/settings/staff#section-child-sick-days' })
      expect(searchSettings('Kinderkrankentage', viewer).map(hit => hit.key)).toContain('child-sick-days')
expect(searchSettings('BEM', viewer)[0]).toMatchObject({ key: 'bem-invitation', where: 'Mitarbeitende', to: '/admin/settings/staff#section-bem-invitation' })
    }
  })

  it('does not offer Träger-only sections to the Leitung', () => {
    expect(searchSettings('Datensicherung', provider).map(hit => hit.key)).toContain('privacy')
    expect(searchSettings('Datensicherung', leitung).map(hit => hit.key)).not.toContain('privacy')
    expect(searchSettings('Urlaubsanträge', leitung).map(hit => hit.key)).not.toContain('leave-module')
  })

  it('finds a group by its name and opens its page', () => {
    const groups = [{ id: 4, name: 'Bären' }, { id: 7, name: 'Füchse' }]
    expect(searchSettings('bär', leitung, { groups })).toEqual([{ key: 'group-4', title: 'Bären', where: 'Gruppen · Seite der Gruppe', to: '/admin/settings/groups/4' }])
  })

  it('needs at least two letters', () => {
    expect(searchSettings('', provider)).toEqual([])
    expect(searchSettings(' e ', provider)).toEqual([])
  })
})
