import { describe, expect, it } from 'vitest'
import {
  BASELINE_KEYS, BUNDLE_AREA_LABELS, BUNDLE_AREAS, BUNDLE_DEFAULTS, BUNDLE_IDS, BUNDLES, DEFAULT_SCOPE, RIGHTS_ROLES, bundleOfKey,
  FIXED_BUNDLES, bundlesDroppedWith, bundlesPulledBy, effectivePermissions, effectiveRights, expandBundles, isBundleId, isFixedBundle,
  roleBundleMap, type BundleId,
  type RightsRole,
} from '../../shared/domain/permissionBundles'
import { PERMISSIONS, ROLE_DEFAULTS, resolvePermissions, type PermissionKey } from '../../shared/domain/permissions'
import { flaggedPermissions, teil1Permissions } from '../helpers/rights'

const sorted = (keys: Iterable<string>) => [...keys].sort()
const byId = new Map(BUNDLES.map(def => [def.id, def]))
const catalog = new Map(PERMISSIONS.map(permission => [permission.key, permission]))

/** Spec Teil 2 §2, verbatim: the keys of every switch. */
const SPEC_TABLE: Record<BundleId, PermissionKey[]> = {
  planView: ['plan.view'],
  planEdit: ['plan.edit', 'plan.staffing'],
  planRelease: ['plan.release'],
  leaveRequest: ['leave.request'],
  leavePlan: ['leave.plan'],
  timeOwn: ['time.own'],
  timeManage: ['time.manage'],
  employeesView: ['employees.view', 'leave.overview'],
  employeesEdit: ['employees.edit', 'employees.sickness'],
  contractView: ['employees.contractView'],
  contractEdit: ['employees.contractEdit'],
  employeesDelete: ['employees.delete'],
  talksManage: ['talks.manage'],
  personal: ['employees.personal'],
  payrollSensitive: ['employees.payroll', 'employees.sensitive'],
  docsQualifications: ['employees.docs.qualifications'],
  docsRequired: ['employees.docs.required'],
  docsOther: ['employees.docs.contract', 'employees.docs.application', 'employees.docs.correspondence',
    'employees.docs.measures', 'employees.docs.salary'],
  signRequests: ['signRequests.manage'],
  childrenView: ['children.view'],
  childrenAttendance: ['children.attendance'],
  childrenEdit: ['children.edit'],
  childrenConfidential: ['children.confidential'],
  childrenManage: ['children.manage', 'children.planned'],
  childrenBank: ['children.bank'],
  childrenOwnAccount: ['children.ownAccount'],
  formsGroup: ['childForms.group'],
  formsFill: ['childForms.edit'],
  formsManage: ['childForms.manage', 'formTemplates.manage'],
  accidentsManage: ['accidents.manage'],
  visitsManage: ['visits.manage'],
  visitsApplicantsView: ['visits.applicants.view'],
  teamMeetingsWrite: ['teamMeetings.write'],
  teamMeetingsRelease: ['teamMeetings.manage'],
  notesView: ['notes.view'],
  notesWrite: ['notes.write'],
  contactsView: ['contacts.view'],
  contactsManage: ['contacts.manage'],
  knowledgeManage: ['knowledge.manage'],
  cashBook: ['cash.view', 'cash.book'],
  cashClose: ['cash.close', 'cash.reopen'],
  calendarView: ['calendar.own'],
  calendarEdit: ['calendar.edit', 'closures.manage'],
  templatesView: ['printTemplates.view'],
  templatesEdit: ['printTemplates.edit'],
  settingsFacility: ['settings.facility'],
  hygieneEdit: ['hygiene.edit'],
  usersManage: ['users.manage'],
}

/** The bundles and every bundle they need or include, transitively. */
function withRequired(ids: BundleId[]): BundleId[] {
  const all = new Set(ids)
  const pending = [...ids]
  while (pending.length > 0) {
    const def = byId.get(pending.pop()!)!
    for (const required of [...def.requires, ...def.includes]) {
      if (!all.has(required)) {
        all.add(required)
        pending.push(required)
      }
    }
  }
  return [...all]
}

describe('bundles', () => {
  it('are the switches of spec §2 with their keys verbatim', () => {
    expect(BUNDLES.map(def => def.id)).toEqual([...BUNDLE_IDS])
    for (const def of BUNDLES) expect(sorted(def.keys), def.id).toEqual(sorted(SPEC_TABLE[def.id]))
  })

  it('have a German label and a known area, in the page order of the areas', () => {
    for (const def of BUNDLES) {
      expect(def.label.length, def.id).toBeGreaterThan(0)
      expect(BUNDLE_AREAS, def.id).toContain(def.area)
    }
    const areaOrder = BUNDLES.map(def => BUNDLE_AREAS.indexOf(def.area))
    expect(areaOrder).toEqual([...areaOrder].sort((a, b) => a - b))
    expect(Object.keys(BUNDLE_AREA_LABELS)).toEqual([...BUNDLE_AREAS])
    expect(byId.get('cashClose')!.label).toBe('Monate abschließen und wieder öffnen')
  })

  it('scope only the children bundles view, attendance and edit and the notes bundle, whose keys are scoped in the catalog', () => {
    expect(BUNDLES.filter(def => def.scoped).map(def => def.id)).toEqual(['childrenView', 'childrenAttendance', 'childrenEdit', 'notesWrite'])
    for (const def of BUNDLES.filter(bundle => bundle.scoped)) {
      for (const key of def.keys) expect(catalog.get(key)!.scoped, key).toBe(true)
    }
  })

  it('hold every grantable key exactly once; the baseline and the Träger-only keys are in none', () => {
    const counts = new Map<PermissionKey, number>()
    for (const def of BUNDLES) for (const key of def.keys) counts.set(key, (counts.get(key) ?? 0) + 1)
    for (const permission of PERMISSIONS) {
      const expected = permission.providerOnly || BASELINE_KEYS.includes(permission.key) ? 0 : 1
      expect(counts.get(permission.key) ?? 0, permission.key).toBe(expected)
    }
    expect(BASELINE_KEYS).toEqual(['talks.own', 'knowledge.view'])
    for (const key of BASELINE_KEYS) expect(catalog.get(key)!.providerOnly).toBe(false)
  })

  it('make Personalschlüssel-Werte and Schulkinder-Einstellungen Träger-only', () => {
    expect(catalog.get('settings.staffing')!.providerOnly).toBe(true)
    expect(catalog.get('children.schoolSettings')!.providerOnly).toBe(true)
  })

  it('know the bundle of a key', () => {
    expect(bundleOfKey('leave.overview')).toBe('employeesView')
    expect(bundleOfKey('talks.own')).toBeUndefined()
    expect(bundleOfKey('notes.view')).toBe('notesView')
    expect(bundleOfKey('notes.write')).toBe('notesWrite')
    expect(bundleOfKey('contacts.view')).toBe('contactsView')
    expect(bundleOfKey('rights.manage')).toBeUndefined()
    expect(isBundleId('childrenEdit')).toBe(true)
    expect(isBundleId('children.edit')).toBe(false)
  })
})

describe('bundle requirements', () => {
  it('are computed from the catalog: requires from requires, includes from implies', () => {
    for (const def of BUNDLES) {
      for (const [field, relation] of [['requires', 'requires'], ['includes', 'implies']] as const) {
        const expected = new Set<BundleId>()
        for (const key of def.keys) {
          for (const other of catalog.get(key)![relation]) {
            const owner = bundleOfKey(other)
            if (owner && owner !== def.id) expected.add(owner)
          }
        }
        expect(sorted(def[field]), `${def.id} ${field}`).toEqual(sorted(expected))
      }
    }
    expect(BUNDLES.filter(def => def.includes.length > 0).map(def => [def.id, def.includes]))
      .toEqual([['planRelease', ['planEdit']], ['visitsManage', ['visitsApplicantsView']], ['teamMeetingsRelease', ['teamMeetingsWrite']]])
    expect(byId.get('planRelease')!.requires).toEqual([])
    expect(byId.get('planEdit')!.requires).toEqual(['planView'])
    expect(byId.get('leavePlan')!.requires).toEqual(['employeesView'])
    expect(sorted(byId.get('childrenManage')!.requires)).toEqual(['childrenEdit', 'childrenView'])
    expect(byId.get('cashClose')!.requires).toEqual(['cashBook'])
  })

  it('are complete: a bundle with everything it needs keeps all its keys after resolving', () => {
    for (const def of BUNDLES) {
      const resolved = resolvePermissions([...BASELINE_KEYS, ...expandBundles(withRequired([def.id]))])
      for (const key of def.keys) expect(resolved.has(key), `${def.id}: ${key}`).toBe(true)
    }
  })

  it('tell what switching on pulls in and what switching off takes away', () => {
    expect(bundlesPulledBy(['planRelease'])).toEqual(['planView', 'planEdit'])
    expect(bundlesPulledBy(['childrenManage'])).toEqual(['childrenView', 'childrenEdit'])
    expect(bundlesPulledBy(['contractEdit'])).toEqual(['employeesView', 'contractView'])
    expect(bundlesPulledBy(['planView'])).toEqual([])
    expect(bundlesDroppedWith(['planView'])).toEqual(['planEdit', 'planRelease'])
    expect(bundlesDroppedWith(['planEdit'])).toEqual(['planRelease'])
    expect(bundlesDroppedWith(['childrenEdit'])).toEqual(['childrenManage'])
    expect(bundlesDroppedWith(['cashBook'])).toEqual(['cashClose'])
    expect(bundlesPulledBy(['notesWrite'])).toEqual(['notesView'])
    expect(bundlesDroppedWith(['notesView'])).toEqual(['notesWrite'])
    expect(bundlesPulledBy(['contactsManage'])).toEqual(['contactsView'])
    expect(bundlesDroppedWith(['contactsView'])).toEqual(['contactsManage'])
    for (const def of BUNDLES) {
      for (const pulled of bundlesPulledBy([def.id])) expect(bundlesDroppedWith([pulled]), `${def.id} <- ${pulled}`).toContain(def.id)
    }
  })

  it('never need a Träger-only key, and no bundle needs itself', () => {
    for (const def of BUNDLES) {
      expect([...def.requires, ...def.includes], def.id).not.toContain(def.id)
      for (const key of def.keys) {
        for (const other of catalog.get(key)!.requires) expect(catalog.get(other)!.providerOnly, `${key} → ${other}`).toBe(false)
      }
    }
  })
})

describe('defaults (RF1, domain level)', () => {
  it('give exactly the Teil-1 rights, plus cash.reopen for the Leitung', () => {
    expect(sorted(effectivePermissions({ role: 'admin' }))).toEqual(sorted([...ROLE_DEFAULTS.admin, 'cash.reopen']))
    expect(sorted(effectivePermissions({ role: 'observer' }))).toEqual(sorted(ROLE_DEFAULTS.observer))
    expect(BUNDLE_DEFAULTS.admin).toContain('notesWrite')
    expect(BUNDLE_DEFAULTS.group_lead).toContain('notesWrite')
    expect(BUNDLE_DEFAULTS.observer).not.toContain('notesWrite')
  })

  it('are closed: every default bundle has its required bundles', () => {
    for (const role of RIGHTS_ROLES) {
      for (const id of BUNDLE_DEFAULTS[role]) {
        for (const required of bundlesPulledBy([id])) expect(BUNDLE_DEFAULTS[role], `${role}: ${id}`).toContain(required)
      }
      expect(new Set(BUNDLE_DEFAULTS[role]).size).toBe(BUNDLE_DEFAULTS[role].length)
    }
  })

  it('scope the children bundles to the facility for the Leitung and to the own group for Gruppenleitung and Mitarbeiter', () => {
    expect(DEFAULT_SCOPE).toEqual({ admin: 'facility', group_lead: 'group', observer: 'group' })
    expect(effectiveRights({ role: 'observer' }).scopes.get('children.view')).toBe('group')
    expect(effectiveRights({ role: 'observer' }).scopes.get('children.attendance')).toBe('group')
    expect(effectiveRights({ role: 'admin' }).scopes.get('children.edit')).toBe('facility')
    expect(effectiveRights({ role: 'admin' }).scopes.has('children.manage')).toBe(false)
  })

  it('reproduce Teil 1 with the old flags moved into bundles, apart from cash.reopen', () => {
    const flagSets = [
      {}, { canEditChildren: true }, { isLeavePlanner: true }, { contractVisibleToAdmins: true },
      { canEditChildren: true, isLeavePlanner: true, contractVisibleToAdmins: true },
    ]
    for (const role of ['provider', 'admin', 'observer', 'terminal'] as const) {
      for (const flags of flagSets) {
        const before = new Set(teil1Permissions(role, flags))
        if (role === 'admin') before.add('cash.reopen')
        expect(sorted(flaggedPermissions(role, flags)), `${role} ${JSON.stringify(flags)}`).toEqual(sorted(before))
      }
    }
  })

  it('switch on „Bögen der eigenen Gruppe“ for every role; a role stored before the switch existed takes it by default', () => {
    for (const role of RIGHTS_ROLES) {
      expect(BUNDLE_DEFAULTS[role], role).toContain('formsGroup')
      expect(effectivePermissions({ role }).has('childForms.group'), role).toBe(true)
    }
    expect(byId.get('formsGroup')!.requires).toEqual(['childrenView'])
    // Settings saved earlier store only what differed from the Grundeinstellung of then; none mentions the new switch.
    const earlier = [
      { bundle: 'childrenView', enabled: true, scope: 'facility' as const }, { bundle: 'templatesView', enabled: false, scope: null },
      { bundle: 'notesWrite', enabled: true, scope: 'group' as const },
    ]
    expect(roleBundleMap('observer', earlier).has('formsGroup')).toBe(true)
    expect(effectivePermissions({ role: 'observer', roleBundles: earlier }).has('childForms.group')).toBe(true)
    // Switched off for the role, or without „Kinder ansehen“, it is gone.
    expect(effectivePermissions({ role: 'observer', roleBundles: [{ bundle: 'formsGroup', enabled: false, scope: null }] })
      .has('childForms.group')).toBe(false)
    expect(effectivePermissions({ role: 'observer', roleBundles: [{ bundle: 'childrenView', enabled: false, scope: null }] })
      .has('childForms.group')).toBe(false)
  })

  it('make „Notizen: lesen“ a switch, on for every role, listed before writing, which needs it', () => {
    expect(byId.get('notesView')).toMatchObject({ area: 'notes', label: 'lesen', keys: ['notes.view'], scoped: false, requires: [], includes: [] })
    expect(byId.get('notesWrite')!.requires).toEqual(['notesView'])
    expect(BUNDLE_IDS.indexOf('notesView')).toBe(BUNDLE_IDS.indexOf('notesWrite') - 1)
    for (const role of RIGHTS_ROLES) expect(BUNDLE_DEFAULTS[role], role).toContain('notesView')
  })

  it('leave the rights of every role exactly as before the switch (pinned), also with settings stored before it', () => {
    const before: Record<RightsRole, PermissionKey[]> = {
      admin: [...ROLE_DEFAULTS.admin, 'cash.reopen'],
      group_lead: [...ROLE_DEFAULTS.observer, 'children.edit', 'children.ownAccount', 'notes.write'],
      observer: [...ROLE_DEFAULTS.observer],
    }
    for (const role of RIGHTS_ROLES) {
      expect(before[role], role).toContain('notes.view')
      expect(sorted(effectivePermissions({ role })), role).toEqual(sorted(before[role]))
    }
    // Stored before the switch existed: rows and exceptions never mention notesView, so its default („an“) holds.
    const earlier = [{ bundle: 'notesWrite', enabled: false, scope: null }, { bundle: 'templatesView', enabled: false, scope: null }]
    expect(sorted(effectivePermissions({ role: 'group_lead', roleBundles: earlier })))
      .toEqual(sorted(before.group_lead.filter(key => key !== 'notes.write' && key !== 'printTemplates.view')))
    const granted = effectiveRights({ role: 'observer', overrides: [{ bundle: 'notesWrite', effect: 'grant', scope: null }] })
    expect(sorted(granted.permissions)).toEqual(sorted([...before.observer, 'notes.write']))
    expect(granted.scopes.get('notes.write')).toBe('group')
  })

  it('without „Notizen: lesen“ (role or person) give neither notes.view nor notes.write', () => {
    const off = [{ bundle: 'notesView', enabled: false, scope: null }]
    for (const role of RIGHTS_ROLES) {
      const rights = effectiveRights({ role, roleBundles: off })
      expect(rights.permissions.has('notes.view'), role).toBe(false)
      expect(rights.permissions.has('notes.write'), role).toBe(false)
      expect(rights.bundles.has('notesWrite'), role).toBe(false)
    }
    const revoked = effectiveRights({ role: 'admin', overrides: [{ bundle: 'notesView', effect: 'revoke', scope: null }] })
    expect(revoked.permissions.has('notes.view') || revoked.permissions.has('notes.write')).toBe(false)
    // A person exception gives reading back to one Mitarbeiter of a role without it.
    expect(effectivePermissions({ role: 'observer', roleBundles: off, overrides: [{ bundle: 'notesView', effect: 'grant', scope: null }] })
      .has('notes.view')).toBe(true)
    // The Träger keeps every right.
    expect(effectivePermissions({ role: 'provider', roleBundles: off }).has('notes.view')).toBe(true)
  })

  it('make „Kontakte: ansehen“ a switch, on for every role, listed before maintaining, which needs it', () => {
    expect(byId.get('contactsView')).toMatchObject({ area: 'contacts', label: 'ansehen', keys: ['contacts.view'], scoped: false, requires: [], includes: [] })
    expect(byId.get('contactsManage')!.requires).toEqual(['contactsView'])
    expect(BUNDLE_IDS.indexOf('contactsView')).toBe(BUNDLE_IDS.indexOf('contactsManage') - 1)
    for (const role of RIGHTS_ROLES) expect(BUNDLE_DEFAULTS[role], role).toContain('contactsView')
  })

  it('leave the rights of every role exactly as before the contacts switch (pinned), also with settings stored before it', () => {
    const before: Record<RightsRole, PermissionKey[]> = {
      admin: [...ROLE_DEFAULTS.admin, 'cash.reopen'],
      group_lead: [...ROLE_DEFAULTS.observer, 'children.edit', 'children.ownAccount', 'notes.write'],
      observer: [...ROLE_DEFAULTS.observer],
    }
    for (const role of RIGHTS_ROLES) {
      expect(before[role], role).toContain('contacts.view')
      expect(sorted(effectivePermissions({ role })), role).toEqual(sorted(before[role]))
    }
    // Stored before the switch existed: rows and exceptions never mention contactsView, so its default („an“) holds –
    // also for a Leitung whose „pflegen“ was taken away.
    const earlier = [{ bundle: 'contactsManage', enabled: false, scope: null }, { bundle: 'knowledgeManage', enabled: false, scope: null }]
    expect(sorted(effectivePermissions({ role: 'admin', roleBundles: earlier })))
      .toEqual(sorted(before.admin.filter(key => key !== 'contacts.manage' && key !== 'knowledge.manage')))
    const revokedManage = effectivePermissions({ role: 'admin', overrides: [{ bundle: 'contactsManage', effect: 'revoke', scope: null }] })
    expect(revokedManage.has('contacts.view')).toBe(true)
    expect(revokedManage.has('contacts.manage')).toBe(false)
    const granted = effectivePermissions({ role: 'observer', overrides: [{ bundle: 'contactsManage', effect: 'grant', scope: null }] })
    expect(sorted(granted)).toEqual(sorted([...before.observer, 'contacts.manage']))
  })

  it('without „Kontakte: ansehen“ (role or person) give neither contacts.view nor contacts.manage', () => {
    const off = [{ bundle: 'contactsView', enabled: false, scope: null }]
    for (const role of RIGHTS_ROLES) {
      const rights = effectiveRights({ role, roleBundles: off })
      expect(rights.permissions.has('contacts.view'), role).toBe(false)
      expect(rights.permissions.has('contacts.manage'), role).toBe(false)
      expect(rights.bundles.has('contactsManage'), role).toBe(false)
    }
    const revoked = effectiveRights({ role: 'admin', overrides: [{ bundle: 'contactsView', effect: 'revoke', scope: null }] })
    expect(revoked.permissions.has('contacts.view') || revoked.permissions.has('contacts.manage')).toBe(false)
    // „pflegen“ granted to a person whose role has „ansehen“ off does not hold without it.
    expect(effectivePermissions({ role: 'observer', roleBundles: off, overrides: [{ bundle: 'contactsManage', effect: 'grant', scope: null }] })
      .has('contacts.manage')).toBe(false)
    // A person exception gives reading back to one Mitarbeiter of a role without it.
    expect(effectivePermissions({ role: 'observer', roleBundles: off, overrides: [{ bundle: 'contactsView', effect: 'grant', scope: null }] })
      .has('contacts.view')).toBe(true)
    // The Träger keeps every right.
    expect(effectivePermissions({ role: 'provider', roleBundles: off }).has('contacts.view')).toBe(true)
  })

  it('give the Träger every key and the tablet role none, whatever is stored', () => {
    const stored = { roleBundles: [{ bundle: 'planView', enabled: false, scope: null }], overrides: [{ bundle: 'cashBook', effect: 'revoke' as const, scope: null }] }
    expect(effectivePermissions({ role: 'provider', ...stored }).size).toBe(PERMISSIONS.length)
    expect(effectivePermissions({ role: 'terminal', ...stored, overrides: [{ bundle: 'planView', effect: 'grant', scope: null }] }).size).toBe(0)
  })
})

describe('resolver (RF2, domain level)', () => {
  it('applies a role setting to the role: off removes the bundle, on adds it', () => {
    const off = effectivePermissions({ role: 'admin', roleBundles: [{ bundle: 'cashClose', enabled: false, scope: null }] })
    expect(off.has('cash.close')).toBe(false)
    expect(off.has('cash.reopen')).toBe(false)
    expect(off.has('cash.book')).toBe(true)
    const on = effectivePermissions({ role: 'observer', roleBundles: [{ bundle: 'templatesEdit', enabled: true, scope: null }] })
    expect(on.has('printTemplates.edit')).toBe(true)
  })

  it('applies exceptions over the role both ways', () => {
    const roleBundles = [{ bundle: 'templatesEdit', enabled: true, scope: null }]
    expect(effectivePermissions({ role: 'observer', roleBundles, overrides: [{ bundle: 'templatesEdit', effect: 'revoke', scope: null }] })
      .has('printTemplates.edit')).toBe(false)
    expect(effectivePermissions({ role: 'observer', overrides: [{ bundle: 'templatesEdit', effect: 'grant', scope: null }] })
      .has('printTemplates.edit')).toBe(true)
    expect(effectivePermissions({ role: 'admin', overrides: [{ bundle: 'cashBook', effect: 'revoke', scope: null }] }).has('cash.view'))
      .toBe(false)
  })

  it('drops a bundle whose required bundle is missing, and the bundles that need it', () => {
    const rights = effectiveRights({ role: 'admin', overrides: [{ bundle: 'cashBook', effect: 'revoke', scope: null }] })
    expect(rights.bundles.has('cashClose')).toBe(false)
    expect(rights.permissions.has('cash.reopen')).toBe(false)
    const noView = effectiveRights({
      role: 'observer',
      overrides: [{ bundle: 'planView', effect: 'revoke', scope: null }, { bundle: 'planEdit', effect: 'grant', scope: null }],
    })
    expect(noView.bundles.has('planEdit')).toBe(false)
    expect(noView.permissions.has('plan.edit')).toBe(false)
  })

  it('brings the included bundles with a bundle, unless an exception took one away', () => {
    const release = effectiveRights({ role: 'observer', overrides: [{ bundle: 'planRelease', effect: 'grant', scope: null }] })
    expect(release.bundles.has('planEdit')).toBe(true)
    for (const key of ['plan.release', 'plan.edit', 'plan.staffing'] as const) expect(release.permissions.has(key), key).toBe(true)
    const meetings = effectiveRights({ role: 'observer', roleBundles: [{ bundle: 'teamMeetingsRelease', enabled: true, scope: null }] })
    expect(meetings.permissions.has('teamMeetings.manage')).toBe(true)
    // Revoking the included bundle takes the including one with it.
    const revoked = effectiveRights({ role: 'admin', overrides: [{ bundle: 'planEdit', effect: 'revoke', scope: null }] })
    expect(revoked.bundles.has('planEdit')).toBe(false)
    expect(revoked.bundles.has('planRelease')).toBe(false)
    expect(revoked.permissions.has('plan.release')).toBe(false)
    // Without plan.view the included planEdit cannot hold, so neither does planRelease.
    const noView = effectiveRights({
      role: 'observer',
      overrides: [{ bundle: 'planView', effect: 'revoke', scope: null }, { bundle: 'planRelease', effect: 'grant', scope: null }],
    })
    expect(noView.permissions.has('plan.release')).toBe(false)
  })

  it('keeps the scope: stored on the role, on the exception, else the role default', () => {
    const facility = effectiveRights({ role: 'observer', roleBundles: [{ bundle: 'childrenView', enabled: true, scope: 'facility' }] })
    expect(facility.scopes.get('children.view')).toBe('facility')
    expect(facility.scopes.get('children.attendance')).toBe('group')
    const granted = effectiveRights({ role: 'observer', overrides: [{ bundle: 'childrenEdit', effect: 'grant', scope: 'facility' }] })
    expect(granted.scopes.get('children.edit')).toBe('facility')
    const inherit = effectiveRights({ role: 'observer', overrides: [{ bundle: 'childrenEdit', effect: 'grant', scope: null }] })
    expect(inherit.scopes.get('children.edit')).toBe('group')
    const narrowed = effectiveRights({ role: 'admin', overrides: [{ bundle: 'childrenView', effect: 'grant', scope: 'group' }] })
    expect(narrowed.scopes.get('children.view')).toBe('group')
    expect(roleBundleMap('observer', [{ bundle: 'childrenView', enabled: true, scope: 'bogus' as never }]).get('childrenView')).toBe('group')
    expect(roleBundleMap('observer', [{ bundle: 'planView', enabled: true, scope: 'facility' }]).get('planView')).toBeNull()
  })

  it('keeps „Vertrauliches öffnen“ fixed at the Leitung: no stored setting or exception takes it away; others may get it', () => {
    expect(FIXED_BUNDLES).toEqual({ admin: ['childrenConfidential'], group_lead: [], observer: [] })
    expect(isFixedBundle('admin', 'childrenConfidential')).toBe(true)
    expect(isFixedBundle('group_lead', 'childrenConfidential')).toBe(false)
    expect(roleBundleMap('admin', [{ bundle: 'childrenConfidential', enabled: false, scope: null }]).has('childrenConfidential')).toBe(true)
    const revoked = effectiveRights({
      role: 'admin', roleBundles: [{ bundle: 'childrenConfidential', enabled: false, scope: null }],
      overrides: [{ bundle: 'childrenConfidential', effect: 'revoke', scope: null }, { bundle: 'childrenEdit', effect: 'revoke', scope: null }],
    })
    expect(revoked.permissions.has('children.confidential')).toBe(true)
    expect(revoked.permissions.has('children.edit')).toBe(false)
    // Without „Kinder: ansehen“ there is no record to open anything in.
    expect(effectiveRights({ role: 'admin', overrides: [{ bundle: 'childrenView', effect: 'revoke', scope: null }] }).permissions.has('children.confidential')).toBe(false)
    // Independent of „eintragen und Akten ändern“, off by default for Gruppenleitung and Mitarbeiter.
    expect(effectiveRights({ role: 'group_lead' }).permissions.has('children.confidential')).toBe(false)
    expect(effectiveRights({ role: 'observer', overrides: [{ bundle: 'childrenConfidential', effect: 'grant', scope: null }] }).permissions)
      .toSatisfy((keys: ReadonlySet<PermissionKey>) => keys.has('children.confidential') && !keys.has('children.edit'))
    expect(bundlesDroppedWith(['childrenEdit'])).not.toContain('childrenConfidential')
  })

  it('ignores unknown bundle ids in role settings and exceptions', () => {
    const rights = effectivePermissions({
      role: 'observer',
      roleBundles: [{ bundle: 'rights.manage', enabled: true, scope: null }, { bundle: 'nonsense', enabled: false, scope: null }],
      overrides: [{ bundle: 'settings.staffing', effect: 'grant', scope: null }, { bundle: 'planView', effect: 'bogus' as never, scope: null }],
    })
    expect(sorted(rights)).toEqual(sorted(ROLE_DEFAULTS.observer))
  })

  it('never gives a Träger-only key to anyone else', () => {
    const everything = BUNDLE_IDS.map(bundle => ({ bundle, effect: 'grant' as const, scope: 'facility' as const }))
    for (const role of ['admin', 'observer'] as const) {
      const rights = effectivePermissions({ role, overrides: everything })
      for (const permission of PERMISSIONS) {
        expect(rights.has(permission.key), `${role}: ${permission.key}`).toBe(!permission.providerOnly)
      }
    }
  })
})
