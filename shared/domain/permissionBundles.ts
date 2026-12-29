// scripts/route-access-snapshot.mjs imports this file in plain Node (type stripping): runtime imports carry the `.ts`
// extension, other imports are `import type` only, and no TS syntax that emits code (enum, namespace, parameter
// properties).
import type { Role } from '../types/api'
import { PERMISSIONS, resolvePermissions, type PermissionKey } from './permissions.ts'

/**
 * The switches of the rights page (spec Rechte und Rollen Teil 2 §2): the Träger sets bundles of catalog keys per role
 * and as exceptions per person, never single keys. Every key a Leitung or Mitarbeiter can hold belongs to exactly one
 * bundle, apart from the baseline every account has (`BASELINE_KEYS`); the Träger-only keys (`providerOnly`) are in no
 * bundle.
 */

/** The areas of the rights page, in the order it lists them. */
export const BUNDLE_AREAS = [
  'plan', 'leave', 'time', 'employees', 'personnelFile', 'children', 'forms', 'visits', 'teamMeetings', 'notes', 'contacts', 'knowledge',
  'cash', 'calendar', 'templates', 'administration',
] as const
export type BundleArea = typeof BUNDLE_AREAS[number]

export const BUNDLE_AREA_LABELS: Record<BundleArea, string> = {
  plan: 'Dienstplan',
  leave: 'Urlaub',
  time: 'Zeiten',
  employees: 'Mitarbeiter',
  personnelFile: 'Personalakte',
  children: 'Kinder',
  forms: 'Bögen',
  visits: 'Infogespräche & Hospitationen',
  teamMeetings: 'Teamsitzungen',
  notes: 'Notizen',
  contacts: 'Kontakte',
  knowledge: 'Wissen',
  cash: 'Kasse',
  calendar: 'Kalender',
  templates: 'Vorlagen (PDF-Formulare)',
  administration: 'Verwaltung',
}

export const BUNDLE_IDS = [
  'planView', 'planEdit', 'planRelease',
  'leaveRequest', 'leavePlan',
  'timeOwn', 'timeManage',
  'employeesView', 'employeesEdit', 'contractView', 'contractEdit', 'employeesDelete', 'talksManage',
  'personal', 'payrollSensitive', 'docsQualifications', 'docsRequired', 'docsOther', 'signRequests',
  'childrenView', 'childrenAttendance', 'childrenEdit', 'childrenConfidential', 'childrenManage', 'childrenOwnAccount', 'childrenBank',
  'formsGroup', 'formsFill', 'formsManage', 'accidentsManage',
  'visitsManage', 'visitsApplicantsView',
  'teamMeetingsWrite', 'teamMeetingsRelease',
  'notesView', 'notesWrite',
  'contactsView', 'contactsManage',
  'knowledgeManage',
  'cashBook', 'cashClose',
  'calendarView', 'calendarEdit',
  'templatesView', 'templatesEdit',
  'settingsFacility', 'hygieneEdit', 'usersManage',
] as const
export type BundleId = typeof BUNDLE_IDS[number]

/** The reach of a children bundle: 'group' = the own group (today's `groupRight`, no home group = all groups). */
export type BundleScope = 'group' | 'facility'
/** The roles whose rights the Träger sets: Leitung, Gruppenleitung (Teil 3) and Mitarbeiter, in the page's order. */
export type RightsRole = 'admin' | 'group_lead' | 'observer'
export const RIGHTS_ROLES: readonly RightsRole[] = ['admin', 'group_lead', 'observer']

/** Whether the role's rights come from the rights page (not the fixed Träger or tablet). */
export function isRightsRole(role: Role): role is RightsRole {
  return (RIGHTS_ROLES as readonly Role[]).includes(role)
}

export interface BundleDef {
  id: BundleId
  area: BundleArea
  /** German name of the switch on the rights page (spec §2 „Schalter“). */
  label: string
  /** The catalog keys the switch stands for (spec §2 „Einzelrechte“, verbatim). */
  keys: readonly PermissionKey[]
  /** Has a scope ('group' | 'facility'): the children bundles view, attendance and edit, and notes writing. */
  scoped: boolean
  /**
   * The bundles without which this one does not hold (the page's „braucht: …“), computed from the catalog: every key a
   * bundle key requires and that lies in another bundle makes that bundle required.
   */
  requires: readonly BundleId[]
  /**
   * The bundles that come with this one (the page shows them as „enthalten in: …“ beside the included switch), computed
   * from the catalog's `implies`: plan release includes plan editing, releasing team meetings includes writing them.
   */
  includes: readonly BundleId[]
}

type Spec = Omit<BundleDef, 'requires' | 'includes'>

function bundle(id: BundleId, area: BundleArea, label: string, keys: PermissionKey[], scoped = false): Spec {
  return { id, area, label, keys, scoped }
}

const SPECS: readonly Spec[] = [
  bundle('planView', 'plan', 'ansehen', ['plan.view']),
  bundle('planEdit', 'plan', 'bearbeiten (inkl. Personalschlüssel ansehen)', ['plan.edit', 'plan.staffing']),
  bundle('planRelease', 'plan', 'freigeben', ['plan.release']),

  bundle('leaveRequest', 'leave', 'beantragen', ['leave.request']),
  bundle('leavePlan', 'leave', 'planen und genehmigen', ['leave.plan']),

  bundle('timeOwn', 'time', 'eigene Zeiten und Stempeln', ['time.own']),
  bundle('timeManage', 'time', 'alle Zeiten und Stundenkonten verwalten', ['time.manage']),

  bundle('employeesView', 'employees', 'ansehen (inkl. Urlaubsübersicht aller)', ['employees.view', 'leave.overview']),
  bundle('employeesEdit', 'employees', 'pflegen (inkl. Krankheitstage, Kinderkrankentage, Begründungen für Sonderurlaub)', ['employees.edit', 'employees.sickness']),
  bundle('contractView', 'employees', 'Vertragsangaben ansehen', ['employees.contractView']),
  bundle('contractEdit', 'employees', 'Vertragsangaben bearbeiten', ['employees.contractEdit']),
  bundle('employeesDelete', 'employees', 'ausgeschiedene endgültig löschen', ['employees.delete']),
  bundle('talksManage', 'employees', 'Mitarbeitergespräche führen', ['talks.manage']),

  bundle('personal', 'personnelFile', 'Anschrift und Kontakt', ['employees.personal']),
  bundle('payrollSensitive', 'personnelFile', 'Lohn, Steuer und sensible Daten',
    ['employees.payroll', 'employees.sensitive']),
  bundle('docsQualifications', 'personnelFile', 'Dokumente Qualifikationen', ['employees.docs.qualifications']),
  bundle('docsRequired', 'personnelFile', 'Dokumente Pflichtdokumente', ['employees.docs.required']),
  bundle('docsOther', 'personnelFile', 'alle übrigen Dokumente', [
    'employees.docs.contract', 'employees.docs.application', 'employees.docs.correspondence',
    'employees.docs.measures', 'employees.docs.salary',
  ]),
  bundle('signRequests', 'personnelFile', 'zum Unterschreiben senden (mit Übersicht der Unterschriften)', ['signRequests.manage']),

  bundle('childrenView', 'children', 'ansehen', ['children.view'], true),
  bundle('childrenAttendance', 'children', 'Anwesenheit und Gruppenbuch', ['children.attendance'], true),
  bundle('childrenEdit', 'children', 'eintragen und Akten ändern', ['children.edit'], true),
  // Since 2026-12-15 a switch of its own (before: part of „eintragen und Akten ändern“): fixed at the Leitung
  // (FIXED_BUNDLES); the migration 0174_confidential_notes gave it to everybody who had „eintragen und Akten ändern“.
  bundle('childrenConfidential', 'children', 'Vertrauliches öffnen (vertrauliche Dokumente und Notizen)', ['children.confidential']),
  bundle('childrenManage', 'children', 'verwalten (Abmelden, Belegung, Archiv, Vormerkungen, Staatsangehörigkeit, Familie …)',
    ['children.manage', 'children.planned']),
  bundle('childrenOwnAccount', 'children', 'auch mit eigenem Zugang (nicht nur am Tablet)', ['children.ownAccount']),
  // Since 2026-12-29. A role whose settings were stored before has no row for the switch, so it takes the default below
  // (Leitung on, the others off; no migration).
  bundle('childrenBank', 'children', 'Bankdaten ansehen und ändern (nie am Tablet)', ['children.bank']),

  bundle('formsGroup', 'forms', 'eigene Gruppe anlegen und ausfüllen (auch Entwicklungsgespräche)', ['childForms.group']),
  bundle('formsFill', 'forms', 'alle anlegen und ausfüllen', ['childForms.edit']),
  bundle('formsManage', 'forms', 'verwalten (Bogen-Vorlagen und Kategorien, Freigaben)', ['childForms.manage', 'formTemplates.manage']),
  bundle('accidentsManage', 'forms', 'Unfälle verwalten (Übersicht, Unfallanzeigen der Mitarbeiter)', ['accidents.manage']),

  bundle('visitsManage', 'visits', 'führen (anlegen, Dokumente, Bögen, übernehmen, einstellen, absagen)', ['visits.manage']),
  bundle('visitsApplicantsView', 'visits', 'Hospitationen und Bewerbungen ansehen', ['visits.applicants.view']),

  bundle('teamMeetingsWrite', 'teamMeetings', 'mitschreiben', ['teamMeetings.write']),
  bundle('teamMeetingsRelease', 'teamMeetings', 'freigeben', ['teamMeetings.manage']),

  // Since 2026-12-03 a switch (before: the baseline of every account), so the Träger can take the notes from a role or a
  // person. The tablet reads them with its own access, whoever has unlocked it.
  bundle('notesView', 'notes', 'lesen', ['notes.view']),
  bundle('notesWrite', 'notes', 'schreiben', ['notes.write'], true),

  // Since 2026-12-04 a switch (before: the baseline of every account), so the Träger can take the address book from a
  // role or a person. The tablet shows the contacts marked for the team with its own access, whoever has unlocked it.
  bundle('contactsView', 'contacts', 'ansehen', ['contacts.view']),
  bundle('contactsManage', 'contacts', 'pflegen (alle Kontakte sehen, anlegen, ändern, löschen)', ['contacts.manage']),

  bundle('knowledgeManage', 'knowledge', 'pflegen (Einträge und Kategorien, Lesebestätigungen sehen)', ['knowledge.manage']),

  bundle('cashBook', 'cash', 'ansehen und führen', ['cash.view', 'cash.book']),
  bundle('cashClose', 'cash', 'Monate abschließen und wieder öffnen', ['cash.close', 'cash.reopen']),

  bundle('calendarView', 'calendar', 'ansehen', ['calendar.own']),
  bundle('calendarEdit', 'calendar', 'Termine und Schließzeiten bearbeiten', ['calendar.edit', 'closures.manage']),

  bundle('templatesView', 'templates', 'ansehen', ['printTemplates.view']),
  bundle('templatesEdit', 'templates', 'bearbeiten (auch die Kategorien)', ['printTemplates.edit']),

  bundle('settingsFacility', 'administration', 'Einstellungen der Einrichtung', ['settings.facility']),
  // Since 2026-12-17: „Hygieneplan“ (Bereiche, Aufgaben, Monatsübersicht). Ticking at the tablet needs no switch.
  bundle('hygieneEdit', 'administration', 'Hygieneplan bearbeiten (Bereiche und Aufgaben, Monatsübersicht)', ['hygiene.edit']),
  bundle('usersManage', 'administration', 'Zugänge verwalten', ['users.manage']),
]

/**
 * Keys every Leitung and Mitarbeiter account has, without a switch (spec §2 „Eigene Daten … kein Schalter“): the own
 * staff talk forms and „Wissen“ (with its read confirmations). (The own plan and the password need no key; reading the
 * notes is the switch `notesView` since 2026-12-03, the contacts the switch `contactsView` since 2026-12-04.)
 */
export const BASELINE_KEYS: readonly PermissionKey[] = ['talks.own', 'knowledge.view']

const CATALOG = new Map(PERMISSIONS.map(permission => [permission.key, permission]))
const BUNDLE_OF_KEY = new Map<PermissionKey, BundleId>(SPECS.flatMap(spec => spec.keys.map(key => [key, spec.id] as const)))

/** The other bundles holding the keys the spec's keys require (or imply), in bundle order. */
function relatedBundles(spec: Spec, relation: 'requires' | 'implies'): BundleId[] {
  const related = new Set<BundleId>()
  for (const key of spec.keys) {
    for (const other of CATALOG.get(key)![relation]) {
      const owner = BUNDLE_OF_KEY.get(other)
      if (owner !== undefined && owner !== spec.id) related.add(owner)
    }
  }
  return BUNDLE_IDS.filter(id => related.has(id))
}

export const BUNDLES: readonly BundleDef[] = SPECS.map(spec => ({
  ...spec, requires: relatedBundles(spec, 'requires'), includes: relatedBundles(spec, 'implies'),
}))

const BY_ID = new Map(BUNDLES.map(def => [def.id, def]))

export function isBundleId(value: string): value is BundleId {
  return BY_ID.has(value as BundleId)
}

/** The switch's definition. */
export function bundleDef(id: BundleId): BundleDef {
  return BY_ID.get(id)!
}

/** The bundles one step away: what the bundle needs or includes. */
const needsOf = (id: BundleId): readonly BundleId[] => [...BY_ID.get(id)!.requires, ...BY_ID.get(id)!.includes]

const DEPENDENTS = new Map<BundleId, BundleId[]>(
  BUNDLE_IDS.map(id => [id, BUNDLES.filter(def => needsOf(def.id).includes(id)).map(def => def.id)]),
)

/** Follows `step` from the start bundles; every bundle reached, without the start ones, in bundle order. */
function reach(start: Iterable<BundleId>, step: (id: BundleId) => readonly BundleId[]): BundleId[] {
  const first = new Set(start)
  const seen = new Set<BundleId>()
  const pending = [...first]
  while (pending.length > 0) {
    for (const next of step(pending.pop()!)) {
      if (seen.has(next) || first.has(next)) continue
      seen.add(next)
      pending.push(next)
    }
  }
  return BUNDLE_IDS.filter(id => seen.has(id))
}

/**
 * What switching the bundles on brings along (spec §3 „Setzen zieht Voraussetzungen mit“): every bundle they need or
 * include, transitively, without the bundles themselves.
 */
export function bundlesPulledBy(ids: Iterable<BundleId>): BundleId[] {
  return reach(ids, needsOf)
}

/**
 * What switching the bundles off takes away (spec §3 „Dann entfällt auch: …“): every bundle that needs or includes
 * them, transitively, without the bundles themselves.
 */
export function bundlesDroppedWith(ids: Iterable<BundleId>): BundleId[] {
  return reach(ids, id => DEPENDENTS.get(id)!)
}

/** The bundle holding the key (undefined for baseline and Träger-only keys). */
export function bundleOfKey(key: PermissionKey): BundleId | undefined {
  return BUNDLE_OF_KEY.get(key)
}

/**
 * The Grundeinstellung (spec §3: today's rights, Teil 1) as bundles: expanded they give `ROLE_DEFAULTS`, plus the one
 * approved change, the Leitung reopens closed cash months (`cashClose` holds cash.close and cash.reopen).
 */
export const BUNDLE_DEFAULTS: Record<RightsRole, readonly BundleId[]> = {
  admin: [
    'planView', 'planEdit', 'planRelease',
    'leaveRequest',
    'timeOwn', 'timeManage',
    'employeesView', 'employeesEdit', 'employeesDelete', 'talksManage',
    'personal', 'docsQualifications',
    // Since 2026-11-26: the folder „Pflichtdokumente“. The migration *_required_documents_rights gave a role or person
    // with a stored setting the switch exactly where the qualifications or the other documents were on.
    'docsRequired',
    // Since 2026-11-24: „Zum Unterschreiben senden“. A role whose settings were stored before has no row for the switch,
    // so it takes this default (no migration).
    'signRequests',
    'childrenView', 'childrenAttendance', 'childrenEdit', 'childrenManage', 'childrenOwnAccount',
    // Since 2026-12-29: „Bankdaten“ (no migration, as for „Zum Unterschreiben senden“).
    'childrenBank',
    // Since 2026-12-15, fixed (FIXED_BUNDLES): „Vertrauliches öffnen“.
    'childrenConfidential',
    'formsGroup', 'formsFill', 'formsManage', 'accidentsManage',
    // Since 2026-11-25: „Infogespräche & Hospitationen“ (the applicants' view comes with it). A role whose settings were
    // stored before has no row for the switch, so it takes this default (no migration).
    'visitsManage', 'visitsApplicantsView',
    'teamMeetingsWrite', 'teamMeetingsRelease',
    // Since 2026-12-03 „Notizen: lesen“ is a switch, on for every role (before: every account without a switch). A role
    // or person whose settings were stored before has no row for it, so it takes this default (no migration).
    'notesView', 'notesWrite',
    // Since 2026-12-04 „Kontakte: ansehen“ is a switch, on for every role (before: every account without a switch). A
    // role or person whose settings were stored before has no row for it, so it takes this default (no migration).
    'contactsView', 'contactsManage',
    'knowledgeManage',
    'cashBook', 'cashClose',
    'calendarView', 'calendarEdit',
    'templatesView', 'templatesEdit',
    'settingsFacility',
    // Since 2026-12-17: „Hygieneplan bearbeiten“. A role whose settings were stored before has no row for the switch, so it
    // takes this default (no migration).
    'hygieneEdit',
    'usersManage',
  ],
  observer: [
    'planView', 'leaveRequest', 'timeOwn', 'teamMeetingsWrite', 'calendarView', 'childrenView', 'childrenAttendance',
    'templatesView',
    // Since 2026-11-20: the forms of the own group's children. A role whose settings were stored before has no row for
    // the switch, so it takes this default (no migration).
    'formsGroup',
    // Since 2026-12-03: reading the notes (see admin).
    'notesView',
    // Since 2026-12-04: seeing the contacts marked for the staff (see admin).
    'contactsView',
  ],
  // Teil 3: the Mitarbeiter's switches plus „eintragen und Akten ändern“ (own group, `DEFAULT_SCOPE`) and „auch mit
  // eigenem Zugang“, so the Gruppenleitung works with the own group's records at the office too („Kinder“ in the menu).
  group_lead: [
    'planView', 'leaveRequest', 'timeOwn', 'teamMeetingsWrite', 'calendarView', 'childrenView', 'childrenAttendance',
    'childrenEdit', 'childrenOwnAccount', 'templatesView', 'notesView', 'notesWrite', 'formsGroup',
    'contactsView',
  ],
}

/**
 * Switches a role always has (2026-12-15 „Vertrauliches öffnen“: fixed at the Leitung as the Träger's rights are): on in
 * the Grundeinstellung; a stored setting or a person's exception cannot change them (the rights service refuses one,
 * 400 fixed_bundle); the rights page shows them ticked and locked. They still need what they require (without „Kinder:
 * ansehen“ no record, so nothing confidential either).
 */
export const FIXED_BUNDLES: Record<RightsRole, readonly BundleId[]> = {
  admin: ['childrenConfidential'],
  group_lead: [],
  observer: [],
}

/** Whether the switch is fixed for the role (`FIXED_BUNDLES`). */
export function isFixedBundle(role: RightsRole, id: BundleId): boolean {
  return FIXED_BUNDLES[role].includes(id)
}

/**
 * The scope of a role's scoped bundles when no row says otherwise: the Leitung works with the whole facility,
 * Gruppenleitung and Mitarbeiter with the own group (today's semantics).
 */
export const DEFAULT_SCOPE: Record<RightsRole, BundleScope> = { admin: 'facility', group_lead: 'group', observer: 'group' }

/** A stored role setting (`role_bundles`): the switch on or off for every account of the role. */
export interface RoleBundleSetting {
  bundle: string
  enabled: boolean
  scope: BundleScope | null
}

/** A stored person exception (`user_bundle_overrides`): the switch granted or revoked for one account. */
export interface BundleOverride {
  bundle: string
  effect: 'grant' | 'revoke'
  scope: BundleScope | null
}

export interface PermissionInput {
  role: Role
  /** The role's stored settings; a bundle without a row keeps its default. Unknown bundle ids are ignored. */
  roleBundles?: readonly RoleBundleSetting[]
  /** The account's exceptions, applied in order (a later one for the same bundle wins). Unknown ids are ignored. */
  overrides?: readonly BundleOverride[]
}

export interface EffectiveRights {
  /** The bundles in effect, with their scope (null for a bundle without scope). */
  bundles: ReadonlyMap<BundleId, BundleScope | null>
  permissions: ReadonlySet<PermissionKey>
  /** The scope of every held key of a scoped bundle ('facility' for every scoped key at the Träger). */
  scopes: ReadonlyMap<PermissionKey, BundleScope>
}

function isScope(value: unknown): value is BundleScope {
  return value === 'group' || value === 'facility'
}

/** The bundles of the role after its stored settings (no exceptions), with their scope. */
export function roleBundleMap(role: RightsRole, rows: readonly RoleBundleSetting[] = []): Map<BundleId, BundleScope | null> {
  const bundles = new Map<BundleId, BundleScope | null>(BUNDLE_DEFAULTS[role].map(id => [id, scopeFor(id, null, role)]))
  for (const row of rows) {
    if (!isBundleId(row.bundle) || isFixedBundle(role, row.bundle)) continue
    if (row.enabled) bundles.set(row.bundle, scopeFor(row.bundle, row.scope, role))
    else bundles.delete(row.bundle)
  }
  for (const id of FIXED_BUNDLES[role]) bundles.set(id, scopeFor(id, null, role))
  return bundles
}

/** The scope a bundle of the role gets: none without scope, else the given one when valid, else the role's default. */
export function scopeFor(id: BundleId, scope: BundleScope | null | undefined, role: RightsRole): BundleScope | null {
  if (!BY_ID.get(id)!.scoped) return null
  return isScope(scope) ? scope : DEFAULT_SCOPE[role]
}

/**
 * The bundle level of §3.3: every bundle brings the bundles it includes (not one an exception took away, `blocked`),
 * then every bundle whose required or included bundles are missing is dropped, until nothing changes.
 */
function closeBundles(bundles: Map<BundleId, BundleScope | null>, blocked: ReadonlySet<BundleId>, role: RightsRole): void {
  const pending = [...bundles.keys()]
  while (pending.length > 0) {
    const id = pending.pop()!
    for (const included of BY_ID.get(id)!.includes) {
      if (bundles.has(included) || blocked.has(included)) continue
      bundles.set(included, scopeFor(included, bundles.get(id), role))
      pending.push(included)
    }
  }
  let changed = true
  while (changed) {
    changed = false
    for (const id of bundles.keys()) {
      if (needsOf(id).some(other => !bundles.has(other))) {
        bundles.delete(id)
        changed = true
      }
    }
  }
}

const PROVIDER_ONLY = new Set(PERMISSIONS.filter(permission => permission.providerOnly).map(permission => permission.key))
const SCOPED_KEYS = BUNDLES.filter(def => def.scoped).flatMap(def => def.keys)

/**
 * What an account may do (spec Teil 2 §5): the Träger everything, the tablet role nothing (its own guards decide),
 * Leitung, Gruppenleitung and Mitarbeiter: the role's settings (else the defaults; a fixed switch always on) → the
 * person's exceptions (none for a fixed switch; grant
 * adds, revoke removes) → included bundles added (not one an exception revoked) and bundles without their required or
 * included bundles dropped → expanded to keys with the baseline → closed under requires/implies
 * (`resolvePermissions`) → Träger-only keys removed.
 */
export function effectiveRights(input: PermissionInput): EffectiveRights {
  if (input.role === 'provider') {
    return {
      bundles: new Map(BUNDLES.map(def => [def.id, def.scoped ? 'facility' : null])),
      permissions: new Set(PERMISSIONS.map(permission => permission.key)),
      scopes: new Map(SCOPED_KEYS.map(key => [key, 'facility'])),
    }
  }
  if (input.role === 'terminal') return { bundles: new Map(), permissions: new Set(), scopes: new Map() }
  const role = input.role
  const bundles = roleBundleMap(role, input.roleBundles)
  const revoked = new Set<BundleId>()
  for (const override of input.overrides ?? []) {
    if (!isBundleId(override.bundle) || isFixedBundle(role, override.bundle)) continue
    if (override.effect === 'revoke') {
      bundles.delete(override.bundle)
      revoked.add(override.bundle)
    }
    else if (override.effect === 'grant') {
      const scope = isScope(override.scope) ? override.scope : bundles.get(override.bundle)
      bundles.set(override.bundle, scopeFor(override.bundle, scope, role))
      revoked.delete(override.bundle)
    }
  }
  closeBundles(bundles, revoked, role)
  const granted = [...BASELINE_KEYS, ...[...bundles.keys()].flatMap(id => BY_ID.get(id)!.keys)]
  const permissions = new Set([...resolvePermissions(granted)].filter(key => !PROVIDER_ONLY.has(key)))
  const scopes = new Map<PermissionKey, BundleScope>()
  for (const [id, scope] of bundles) {
    if (scope === null) continue
    for (const key of BY_ID.get(id)!.keys) if (permissions.has(key)) scopes.set(key, scope)
  }
  return { bundles, permissions, scopes }
}

/** The permission set of `effectiveRights`. */
export function effectivePermissions(input: PermissionInput): ReadonlySet<PermissionKey> {
  return effectiveRights(input).permissions
}

/** The keys the bundles stand for (no closure). */
export function expandBundles(ids: Iterable<BundleId>): PermissionKey[] {
  return [...ids].flatMap(id => BY_ID.get(id)!.keys)
}
