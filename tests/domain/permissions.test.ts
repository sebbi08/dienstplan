import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ACTORS, routeFiles } from '../../scripts/route-access-snapshot.mjs'
import {
  AREA_LABELS, PERMISSIONS, PERMISSION_AREAS, PERMISSION_KEYS, ROLE_DEFAULTS, can, resolvePermissions,
  type PermissionKey,
} from '../../shared/domain/permissions'
import type { Role } from '../../shared/types/api'
import { effectiveRights } from '../../shared/domain/permissionBundles'
import { flaggedPermissions, type LegacyFlags } from '../helpers/rights'

/** The rights of the role with Teil 1's per-person flags, as migration 0064 moved them into bundles. */
function rights(over: LegacyFlags & { role: Role }): ReadonlySet<PermissionKey> {
  const { role, ...flags } = over
  return flaggedPermissions(role, flags)
}
function sorted(keys: Iterable<PermissionKey>): PermissionKey[] {
  return [...keys].sort()
}
const byKey = new Map(PERMISSIONS.map(def => [def.key, def]))
/** The keys of the personnel file (spec Personalakte §6); the Leitung gets the first and the qualifications by default. */
const PERSONNEL_KEYS: PermissionKey[] = ['employees.personal', 'employees.sensitive', 'employees.payroll',
  'employees.docs.qualifications', 'employees.docs.required', 'employees.docs.contract', 'employees.docs.application',
  'employees.docs.correspondence', 'employees.docs.measures', 'employees.docs.salary']
const LEITUNG_PERSONNEL: PermissionKey[] = ['employees.personal', 'employees.docs.qualifications', 'employees.docs.required']
const PERSONNEL_TRAEGER_ONLY = PERSONNEL_KEYS.filter(key => !LEITUNG_PERSONNEL.includes(key))

describe('permission catalog', () => {
  it('has the 83 keys: those of the inventory, the personnel file, the notes, the accidents, the contacts, the own group\'s forms, „Wissen“, „Zum Unterschreiben senden“ and „Infogespräche & Hospitationen“, the folder „Pflichtdokumente“, the Zugriffsprotokoll, „Vertrauliches öffnen“ and the Bankdaten of the children, each once and in catalog order', () => {
    expect(PERMISSIONS).toHaveLength(83)
    expect(PERMISSIONS.map(def => def.key)).toEqual([...PERMISSION_KEYS])
    expect(new Set(PERMISSION_KEYS).size).toBe(PERMISSION_KEYS.length)
  })

  it('gives every key a German label and a known area', () => {
    for (const def of PERMISSIONS) {
      expect(def.label.length, def.key).toBeGreaterThan(5)
      expect(PERMISSION_AREAS, def.key).toContain(def.area)
    }
    for (const area of PERMISSION_AREAS) {
      expect(AREA_LABELS[area].length).toBeGreaterThan(3)
      expect(PERMISSIONS.some(def => def.area === area), area).toBe(true)
    }
  })

  it('only names known keys in requires and implies, never the key itself', () => {
    for (const def of PERMISSIONS) {
      for (const other of [...def.requires, ...def.implies]) {
        expect(byKey.has(other), `${def.key} → ${other}`).toBe(true)
        expect(other, def.key).not.toBe(def.key)
      }
    }
  })

  it('has no cycles through requires and implies', () => {
    const state = new Map<PermissionKey, 'open' | 'done'>()
    function visit(key: PermissionKey, path: PermissionKey[]): void {
      if (state.get(key) === 'done') return
      expect(state.get(key), [...path, key].join(' → ')).not.toBe('open')
      state.set(key, 'open')
      const def = byKey.get(key)!
      for (const next of [...def.requires, ...def.implies]) visit(next, [...path, key])
      state.set(key, 'done')
    }
    for (const key of PERMISSION_KEYS) visit(key, [])
  })

  it('never lets a grantable key depend on a key fixed at the Träger', () => {
    for (const def of PERMISSIONS.filter(def => !def.providerOnly)) {
      for (const other of [...def.requires, ...def.implies]) {
        expect(byKey.get(other)!.providerOnly, `${def.key} → ${other}`).toBe(false)
      }
    }
  })

  it('fixes the P-fix keys, the three recommended ones and the two of the rights page at the Träger', () => {
    expect(sorted(PERMISSIONS.filter(def => def.providerOnly).map(def => def.key))).toEqual(sorted([
      'leave.configure', 'employees.moveFacility', 'children.deleteArchived', 'children.moveFacility', 'cash.purge',
      'settings.retention', 'settings.otherFacility', 'users.providerAccounts', 'rights.manage', 'facilities.manage',
      'retention.delete', 'backup.download',
      // Mehr → Zugriffsprotokoll: „nur der Träger“ (2026-12-13).
      'accessLog.view',
      'printTemplates.global', 'settings.absenceCodes', 'settings.groups',
      // The contacts for all facilities (like the print templates for all facilities).
      'contacts.global',
      // „Wissen“ for all facilities (likewise).
      'knowledge.global',
      // Teil 2: „nur Träger“ on the rights page (spec §2); the Leitung never had them.
      'settings.staffing', 'children.schoolSettings',
    ]))
  })

  it('marks the group-scoped child keys', () => {
    expect(sorted(PERMISSIONS.filter(def => def.scoped).map(def => def.key)))
      .toEqual(sorted(['children.view', 'children.attendance', 'children.edit', 'childForms.group', 'childForms.edit', 'notes.write']))
  })

  it('records the requires and implies of the inventory', () => {
    expect(byKey.get('plan.edit')!.requires).toEqual(['plan.view'])
    expect(byKey.get('plan.release')!.implies).toEqual(['plan.edit'])
    expect(byKey.get('teamMeetings.manage')!.implies).toEqual(['teamMeetings.write'])
    expect(byKey.get('children.manage')!.requires).toEqual(['children.view', 'children.edit'])
    expect(byKey.get('leave.plan')!.requires).toEqual(['leave.overview'])
    expect(byKey.get('employees.contractEdit')!.requires).toEqual(['employees.contractView'])
    expect(byKey.get('cash.reopen')!.requires).toEqual(['cash.close'])
  })

  it('pins every requires and implies edge of the catalog (a change here is a decision, not a side effect)', () => {
    const edges = PERMISSIONS.flatMap(def => [
      ...def.requires.map(other => `${def.key} requires ${other}`),
      ...def.implies.map(other => `${def.key} implies ${other}`),
    ])
    expect(edges).toEqual([
      'plan.edit requires plan.view',
      'plan.release implies plan.edit',
      'leave.overview requires employees.view',
      'leave.plan requires leave.overview',
      'time.manage requires employees.view',
      'employees.edit requires employees.view',
      'employees.sickness requires employees.view',
      'employees.contractView requires employees.view',
      'employees.contractEdit requires employees.contractView',
      'employees.delete requires employees.edit',
      'employees.personal requires employees.view',
      'employees.sensitive requires employees.view',
      'employees.payroll requires employees.view',
      'employees.docs.qualifications requires employees.view',
      'employees.docs.required requires employees.view',
      'employees.docs.contract requires employees.view',
      'employees.docs.application requires employees.view',
      'employees.docs.correspondence requires employees.view',
      'employees.docs.measures requires employees.view',
      'employees.docs.salary requires employees.view',
      'signRequests.manage requires employees.view',
      'children.ownAccount requires children.view',
      'children.planned requires children.view',
      'children.attendance requires children.view',
      'children.edit requires children.view',
      'children.confidential requires children.view',
      'children.manage requires children.view',
      'children.manage requires children.edit',
      'children.bank requires children.view',
      'children.bank requires children.ownAccount',
      'children.schoolSettings requires settings.facility',
      'children.deleteArchived requires children.manage',
      'childForms.group requires children.view',
      'childForms.edit requires children.view',
      'childForms.manage requires childForms.edit',
      'printTemplates.edit requires printTemplates.view',
      'printTemplates.global requires printTemplates.edit',
      'talks.manage requires employees.view',
      'accidents.manage requires employees.view',
      'accidents.manage requires children.view',
      'visits.manage implies visits.applicants.view',
      'teamMeetings.manage implies teamMeetings.write',
      'notes.write requires notes.view',
      'contacts.manage requires contacts.view',
      'contacts.global requires contacts.manage',
      'knowledge.manage requires knowledge.view',
      'knowledge.global requires knowledge.manage',
      'cash.book requires cash.view',
      'cash.close requires cash.view',
      'cash.reopen requires cash.close',
      'settings.staffing requires settings.facility',
      'settings.groups requires settings.facility',
    ])
  })

  it('has the grantable keys of the personnel file in the area Mitarbeiter, each requiring employees.view', () => {
    const keys = PERMISSION_KEYS.filter(key => PERSONNEL_KEYS.includes(key))
    expect(keys).toEqual(PERSONNEL_KEYS)
    for (const key of PERSONNEL_KEYS) {
      expect(byKey.get(key), key).toMatchObject({ area: 'employees', requires: ['employees.view'], implies: [], scoped: false,
        providerOnly: false })
    }
    expect(byKey.get('employees.personal')!.label).toBe('Anschrift, Kontakt und Geburtsdatum')
    expect(byKey.get('employees.payroll')!.label).toBe('Lohn und Steuer')
    expect(byKey.get('employees.docs.measures')!.label).toBe('Dokumente: Arbeitsrechtliche Maßnahmen')
    expect(byKey.get('employees.docs.contract')!.label).toBe('Dokumente: Vertrag und Nachträge, Stellenbeschreibung')
  })
})

describe('role defaults', () => {
  it('never contains a key fixed at the Träger', () => {
    for (const role of ['admin', 'observer'] as const) {
      for (const key of ROLE_DEFAULTS[role]) expect(byKey.get(key)!.providerOnly, `${role}: ${key}`).toBe(false)
    }
  })

  it('gives the Leitung every grantable key apart from the Träger\'s and the two per-person ones', () => {
    const notDefault: PermissionKey[] = ['employees.contractEdit', 'children.schoolSettings', 'cash.reopen',
      'settings.staffing', 'employees.contractView', 'leave.plan', ...PERSONNEL_TRAEGER_ONLY]
    const expected = PERMISSIONS.filter(def => !def.providerOnly && !notDefault.includes(def.key)).map(def => def.key)
    expect(sorted(ROLE_DEFAULTS.admin)).toEqual(sorted(expected))
    expect(ROLE_DEFAULTS.admin).toHaveLength(52)
  })

  it('gives the Mitarbeiter the own data, the released plan, team meetings, the child keys of the tablet, the print templates to read and the own group\'s forms', () => {
    expect(sorted(ROLE_DEFAULTS.observer)).toEqual(sorted(['plan.view', 'leave.request', 'time.own', 'talks.own',
      'teamMeetings.write', 'calendar.own', 'children.view', 'children.attendance', 'printTemplates.view', 'notes.view',
      'contacts.view', 'childForms.group', 'knowledge.view']))
    // Every form of every child (and deleting, unlocking) stays with Leitung and Träger.
    expect(ROLE_DEFAULTS.observer).not.toContain('childForms.edit')
    // Reading only: changing the templates and their categories stays with Leitung and Träger.
    expect(ROLE_DEFAULTS.observer).not.toContain('printTemplates.edit')
  })

  it('lists each default once and keeps them closed under requires and implies', () => {
    for (const role of ['admin', 'observer'] as const) {
      expect(new Set(ROLE_DEFAULTS[role]).size).toBe(ROLE_DEFAULTS[role].length)
      expect(sorted(resolvePermissions(ROLE_DEFAULTS[role]))).toEqual(sorted(ROLE_DEFAULTS[role]))
    }
  })
})

describe('resolvePermissions', () => {
  it('adds what a key implies', () => {
    expect(sorted(resolvePermissions(['plan.view', 'plan.release']))).toEqual(['plan.edit', 'plan.release', 'plan.view'])
    expect(sorted(resolvePermissions(['teamMeetings.manage']))).toEqual(['teamMeetings.manage', 'teamMeetings.write'])
  })

  it('drops a key whose requirement is missing, also down a chain', () => {
    expect(sorted(resolvePermissions(['employees.delete']))).toEqual([])
    expect(sorted(resolvePermissions(['employees.delete', 'employees.edit']))).toEqual([])
    expect(sorted(resolvePermissions(['employees.delete', 'employees.edit', 'employees.view'])))
      .toEqual(['employees.delete', 'employees.edit', 'employees.view'])
    expect(sorted(resolvePermissions(['children.view', 'children.manage']))).toEqual(['children.view'])
  })

  it('drops a key whose implied key cannot hold', () => {
    // plan.release implies plan.edit, which needs plan.view.
    expect(sorted(resolvePermissions(['plan.release']))).toEqual([])
  })

  it('ignores a key the catalog does not know (say, from an older database)', () => {
    expect(sorted(resolvePermissions(['plan.view', 'plan.unknown' as PermissionKey]))).toEqual(['plan.view'])
  })
})

describe('catalog edges', () => {
  it('are exactly these requires and implies (a change here changes the bundles\' „braucht“ and „enthalten in“)', () => {
    const edges = PERMISSIONS.flatMap(permission => [
      ...permission.requires.map(other => `${permission.key} requires ${other}`),
      ...permission.implies.map(other => `${permission.key} implies ${other}`),
    ])
    expect(edges).toEqual([
      'plan.edit requires plan.view', 'plan.release implies plan.edit',
      'leave.overview requires employees.view', 'leave.plan requires leave.overview',
      'time.manage requires employees.view',
      'employees.edit requires employees.view', 'employees.sickness requires employees.view',
      'employees.contractView requires employees.view', 'employees.contractEdit requires employees.contractView',
      'employees.delete requires employees.edit', 'employees.personal requires employees.view',
      'employees.sensitive requires employees.view', 'employees.payroll requires employees.view',
      'employees.docs.qualifications requires employees.view', 'employees.docs.required requires employees.view',
      'employees.docs.contract requires employees.view',
      'employees.docs.application requires employees.view', 'employees.docs.correspondence requires employees.view',
      'employees.docs.measures requires employees.view', 'employees.docs.salary requires employees.view',
      'signRequests.manage requires employees.view',
      'children.ownAccount requires children.view', 'children.planned requires children.view',
      'children.attendance requires children.view', 'children.edit requires children.view',
      'children.confidential requires children.view', 'children.manage requires children.view', 'children.manage requires children.edit',
      'children.bank requires children.view', 'children.bank requires children.ownAccount',
      'children.schoolSettings requires settings.facility', 'children.deleteArchived requires children.manage',
      'childForms.group requires children.view',
      'childForms.edit requires children.view', 'childForms.manage requires childForms.edit',
      'printTemplates.edit requires printTemplates.view', 'printTemplates.global requires printTemplates.edit',
      'talks.manage requires employees.view', 'accidents.manage requires employees.view',
      'accidents.manage requires children.view', 'visits.manage implies visits.applicants.view',
      'teamMeetings.manage implies teamMeetings.write',
      'notes.write requires notes.view', 'contacts.manage requires contacts.view', 'contacts.global requires contacts.manage',
      'knowledge.manage requires knowledge.view', 'knowledge.global requires knowledge.manage',
      'cash.book requires cash.view', 'cash.close requires cash.view', 'cash.reopen requires cash.close',
      'settings.staffing requires settings.facility', 'settings.groups requires settings.facility',
    ])
  })
})

describe('notes rights', () => {
  it('has notes.view (switch „Notizen: lesen“, on for every role) and notes.write with a group scope, needing notes.view', () => {
    expect(byKey.get('notes.view')).toMatchObject({ area: 'notes', scoped: false, providerOnly: false })
    expect(byKey.get('notes.write')).toMatchObject({ area: 'notes', scoped: true, providerOnly: false, requires: ['notes.view'] })
  })

  it('gives the Leitung notes.write for the facility, the Gruppenleitung for the group, the Mitarbeiter only notes.view', () => {
    const admin = effectiveRights({ role: 'admin' })
    expect(admin.permissions.has('notes.write')).toBe(true)
    expect(admin.scopes.get('notes.write')).toBe('facility')
    const lead = effectiveRights({ role: 'group_lead' })
    expect(lead.permissions.has('notes.write')).toBe(true)
    expect(lead.scopes.get('notes.write')).toBe('group')
    const staff = effectiveRights({ role: 'observer' })
    expect(staff.permissions.has('notes.view')).toBe(true)
    expect(staff.permissions.has('notes.write')).toBe(false)
  })

  it('lets an exception grant notesWrite to a Mitarbeiter, with the group scope', () => {
    const granted = effectiveRights({ role: 'observer', overrides: [{ bundle: 'notesWrite', effect: 'grant', scope: null }] })
    expect(granted.permissions.has('notes.write')).toBe(true)
    expect(granted.scopes.get('notes.write')).toBe('group')
  })

  it('gives the Träger both keys', () => {
    const provider = effectiveRights({ role: 'provider' })
    expect(provider.permissions.has('notes.view') && provider.permissions.has('notes.write')).toBe(true)
    expect(provider.scopes.get('notes.write')).toBe('facility')
  })
})

describe('effectivePermissions with the old flags moved into bundles', () => {
  it('gives the Träger every key, whatever the flags', () => {
    expect(sorted(rights({ role: 'provider' }))).toEqual(sorted(PERMISSION_KEYS))
    expect(rights({ role: 'provider', canEditChildren: true, isLeavePlanner: true }).size).toBe(83)
  })

  it('gives the tablet role nothing, whatever the flags', () => {
    expect(rights({ role: 'terminal' }).size).toBe(0)
    expect(rights({ role: 'terminal', canEditChildren: true, isLeavePlanner: true,
      contractVisibleToAdmins: true }).size).toBe(0)
  })

  it('gives Leitung and Mitarbeiter their defaults without flags; the Leitung now also reopens cash months', () => {
    expect(sorted(rights({ role: 'admin' }))).toEqual(sorted([...ROLE_DEFAULTS.admin, 'cash.reopen']))
    expect(sorted(rights({ role: 'observer' }))).toEqual(sorted(ROLE_DEFAULTS.observer))
  })

  it('lets a Mitarbeiter with „darf Kinderakten pflegen“ edit children, still only at the tablet', () => {
    const flagged = rights({ role: 'observer', canEditChildren: true })
    expect(can(flagged, 'children.edit')).toBe(true)
    expect(can(flagged, 'children.ownAccount')).toBe(false)
    expect(can(flagged, 'children.manage')).toBe(false)
    expect(sorted(flagged)).toEqual(sorted([...ROLE_DEFAULTS.observer, 'children.edit']))
    expect(can(rights({ role: 'observer' }), 'children.edit')).toBe(false)
  })

  it('lets a Leitung plan leave only as chosen planner of the facility', () => {
    expect(can(rights({ role: 'admin', isLeavePlanner: true }), 'leave.plan')).toBe(true)
    expect(can(rights({ role: 'admin' }), 'leave.plan')).toBe(false)
    // leave_planners only holds managers; a Mitarbeiter never plans.
    expect(can(rights({ role: 'observer', isLeavePlanner: true }), 'leave.plan')).toBe(false)
  })

  it('shows the Leitung the contract fields only while the Träger\'s switch is on', () => {
    expect(can(rights({ role: 'admin', contractVisibleToAdmins: true }), 'employees.contractView'))
      .toBe(true)
    expect(can(rights({ role: 'admin' }), 'employees.contractView')).toBe(false)
    expect(can(rights({ role: 'admin', contractVisibleToAdmins: true }), 'employees.contractEdit'))
      .toBe(false)
    expect(can(rights({ role: 'observer', contractVisibleToAdmins: true }), 'employees.contractView'))
      .toBe(false)
  })

  it('gives the Leitung address, contact, birth date and the folders Qualifikationen and Pflichtdokumente, nothing else of the personnel file', () => {
    const leitung = rights({ role: 'admin', contractVisibleToAdmins: true })
    expect(PERSONNEL_KEYS.filter(key => can(leitung, key))).toEqual(LEITUNG_PERSONNEL)
    expect(PERSONNEL_KEYS.filter(key => can(rights({ role: 'observer', canEditChildren: true }), key)))
      .toEqual([])
    expect(PERSONNEL_KEYS.filter(key => can(rights({ role: 'provider' }), key))).toEqual(PERSONNEL_KEYS)
  })

  it('ignores the child flag for the Leitung, who edits children anyway', () => {
    expect(sorted(rights({ role: 'admin', canEditChildren: true })))
      .toEqual(sorted([...ROLE_DEFAULTS.admin, 'cash.reopen']))
  })
})

describe('route access before the switch (tests/fixtures/route-access-before.json)', () => {
  const routes = routeFiles() as string[]
  const fixture = JSON.parse(readFileSync(join(process.cwd(), 'tests', 'fixtures', 'route-access-before.json'), 'utf8')) as
    Record<string, string[]>
  const actors = ACTORS as string[]

  it('covers every file under server/api, and nothing else', () => {
    expect(routes).toHaveLength(673)
    expect(Object.keys(fixture).sort()).toEqual(routes)
  })

  it('names only known actors, in a fixed order, and every route lets someone in', () => {
    for (const [route, allowed] of Object.entries(fixture)) {
      expect(allowed.length, route).toBeGreaterThan(0)
      for (const actor of allowed) expect(actors, route).toContain(actor)
      expect(allowed, route).toEqual(actors.filter(actor => allowed.includes(actor)))
    }
  })

  it('records the guards of a few known routes', () => {
    expect(fixture['backup.get.ts']).toEqual(['provider'])
    // „Sicherungen verschlüsselt“: the Sicherungs-Passwort like the download, the Träger only (never the tablet).
    for (const route of ['backup/status.get.ts', 'backup/password.post.ts', 'backup/password.put.ts', 'backup/password-forgotten.post.ts',
      'backup/check.post.ts', 'backup/resume.post.ts']) {
      expect(fixture[route], route).toEqual(['provider'])
    }
    // At the tablet only while a person with an own account and plan.edit edits the plan there („Dienstplan bearbeiten“).
    expect(fixture['entries/index.post.ts']).toEqual(['provider', 'admin', 'tablet:provider', 'tablet:admin'])
    expect(fixture['my/time.get.ts']).toEqual(['provider', 'admin', 'group_lead', 'observer'])
    // „Meine Tablet-PIN“ (status, „PIN speichern“, „PIN zurücksetzen“): the own account only, never the tablet.
    for (const route of ['my/pin.get.ts', 'my/pin.put.ts', 'my/pin.delete.ts']) {
      expect(fixture[route], route).toEqual(['provider', 'admin', 'group_lead', 'observer'])
    }
    // „Anmeldung sicherer“: the own second step and „Auf allen anderen Geräten abmelden“ for every own account, never the
    // tablet; resetting another account's second step only the Träger (not the Leitung).
    for (const route of ['auth/two-factor.get.ts', 'auth/two-factor/setup.post.ts', 'auth/two-factor/confirm.post.ts',
      'auth/two-factor/recovery-codes.post.ts', 'auth/sign-out-others.post.ts']) {
      expect(fixture[route], route).toEqual(['provider', 'admin', 'group_lead', 'observer'])
    }
    expect(fixture['users/[id]/two-factor-reset.post.ts']).toEqual(['provider'])
    expect(fixture['plan/[year]/[month].get.ts']).toEqual(['provider', 'admin', 'group_lead', 'observer', 'terminal'])
    expect(fixture['terminal/stamp.post.ts']).toEqual(['terminal'])
    expect(fixture['print-templates/index.get.ts']).toEqual(['provider', 'admin', 'group_lead', 'observer', 'terminal'])
    // The Gruppenleitung reads and edits records with the own account too (Teil 3), the Mitarbeiter only at the tablet.
    expect(fixture['children/index.get.ts']).toEqual(['provider', 'admin', 'group_lead', 'tablet:provider', 'tablet:admin',
      'tablet:group_lead', 'tablet:observerEditor', 'tablet:observer', 'tablet:noAccount'])
    expect(fixture['children/[id]/master.put.ts']).toEqual(['provider', 'admin', 'group_lead', 'tablet:provider',
      'tablet:admin', 'tablet:group_lead', 'tablet:observerEditor'])
    expect(fixture['children/archive.get.ts']).toEqual(['provider', 'admin', 'tablet:provider', 'tablet:admin'])
    expect(fixture['employees/index.get.ts']).toEqual(['provider', 'admin'])
    // The week template editor's coverage check needs the right of the template editor itself (plan.edit).
    expect(fixture['week-templates/coverage.get.ts']).toEqual(fixture['week-templates/staff.get.ts'])
    // Tagesvorlagen from the plan's day overview (save a day, insert one): exactly as a week template in the plan.
    expect(fixture['day-templates/index.post.ts']).toEqual(fixture['week-templates/index.post.ts'])
    expect(fixture['day-templates/[id]/apply.post.ts']).toEqual(fixture['week-templates/[id]/apply.post.ts'])
    // „Schließzeiten nachtragen“ and „Stundenkonto ab“ need the right of the weekly hours (time.manage), as those do.
    for (const route of ['employees/[id]/book-closures.post.ts', 'employees/[id]/balance-from.put.ts']) {
      expect(fixture[route], route).toEqual(fixture['employees/[id]/hours.post.ts'])
    }
    // The closure leave preview (create form, employee page) needs the right of creating employees.
    for (const route of ['employees/closure-preview.post.ts', 'employees/[id]/closure-preview.get.ts']) {
      expect(fixture[route], route).toEqual(fixture['employees/index.post.ts'])
    }
    // „Zusatztag nur für dieses Jahr“ and „Urlaub nur an Schließtagen“: exactly who may save the entitlement.
    for (const route of [
      'employees/[id]/leave-extra-days.post.ts', 'employees/[id]/leave-extra-days/[extraId].delete.ts', 'employees/[id]/closure-only-leave.put.ts',
    ]) {
      expect(fixture[route], route).toEqual(fixture['employees/[id]/leave/[year].put.ts'])
    }
    // „Immer ausblenden…“: made, edited and deleted where „Zur Kenntnis genommen“ is (also in the plan editor at the
    // tablet); the list in Einstellungen → Dienstplan by whoever may edit the plan, never at the tablet.
    for (const route of ['plan/warning-rules/index.post.ts', 'plan/warning-rules/[id].delete.ts']) {
      expect(fixture[route], route).toEqual(fixture['plan/warning-acks.post.ts'])
    }
    expect(fixture['plan/warning-rules/index.get.ts']).toEqual(['provider', 'admin'])
    // „Ist ein Pflichttermin“ of a Schließzeit: its people lists for whoever may set it (closures, Pflichttermine, plan).
    expect(fixture['closures/audience.get.ts']).toEqual(['provider', 'admin'])
    // The one approved change of Teil 2: the Leitung reopens closed cash months.
    expect(fixture['cash/boxes/[id]/reopen.post.ts']).toEqual(['provider', 'admin'])
    // The tablet's unlock is only named where a child guard reads it; elsewhere 'terminal' stands for the tablet.
    expect(fixture['health.get.ts']).toEqual(['anonymous', 'provider', 'admin', 'group_lead', 'observer', 'terminal'])
  })
})
