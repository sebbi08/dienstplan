// What the facility's tablet („Kita-Tablet“) can do, as the rights page shows it read-only (approved 2026-12-03). The
// tablet role is fixed, not in the catalog: these entries describe its access, they grant nothing. Each entry names the
// exact API route files (method and path, relative to server/api, as tests/fixtures/route-access-before.json lists
// them) it stands for. `tabletCoverageProblems` checks the list against that fixture: every route the tablet reaches is
// in exactly one entry, a route it reaches without an unlock under „Ohne Aufschließen“ (or in the unlock's own routes),
// a route it reaches only unlocked under „Nach Aufschließen“; tests/domain/tabletAbilities.test.ts runs it.
// Runtime imports carry the `.ts` extension (plain Node can load it).
import {
  DEFAULT_TABLET_LOCK_MINUTES, MAX_TABLET_LOCK_MINUTES, MIN_TABLET_LOCK_MINUTES, PLAN_EDIT_MAX_LOCK_MINUTES, PLAN_EDIT_MAX_MINUTES,
  HYGIENE_IDLE_MINUTES, STAFF_EMERGENCY_MAX_MINUTES,
} from './tablet.ts'

export interface TabletAbility {
  id: string
  /** What it is, in plain German (bold on the page). */
  title: string
  /** Details, plain German. */
  detail: string
  /** The exact route files it covers (relative to server/api, e.g. `notes/index.get.ts`); none for „Nie am Tablet“. */
  routes: readonly string[]
}

export type TabletPartId = 'withoutUnlock' | 'afterUnlock' | 'never'

export interface TabletAbilityPart {
  id: TabletPartId
  title: string
  /** A short line under the title. */
  hint: string
  abilities: readonly TabletAbility[]
}

const ability = (id: string, title: string, detail: string, routes: string[] = []): TabletAbility => ({ id, title, detail, routes })

const SIGN_ROUTES = [
  'terminal/sign-requests/index.get.ts', 'terminal/sign-requests/unlock.post.ts', 'terminal/sign-requests/lock.post.ts',
  'terminal/sign-requests/[id]/file.get.ts', 'terminal/sign-requests/[id]/sign.post.ts', 'terminal/sign-requests/[id]/decline.post.ts',
  // Their Einarbeitungs-Checkliste, and the steps they explained to somebody.
  'terminal/onboarding/index.get.ts', 'terminal/onboarding/[id]/sign.post.ts', 'terminal/onboarding/[id]/explainer.put.ts',
  'terminal/onboarding/[id]/decline.post.ts',
]

const CHILD_ROUTES = [
  'terminal/children/unlock.post.ts', 'terminal/children/status.get.ts', 'terminal/children/keep-alive.post.ts',
  'attendance/absence.put.ts', 'attendance/announcements/[id].delete.ts',
  'attendance/announcements/index.post.ts', 'attendance/arrive.post.ts', 'attendance/day.get.ts',
  'attendance/day.put.ts', 'attendance/history.get.ts', 'attendance/leave.post.ts',
  'attendance/merges/[id].delete.ts', 'attendance/merges/index.post.ts', 'attendance/month-remark.put.ts',
  'attendance/month.get.ts', 'attendance/stays/[id].delete.ts', 'attendance/stays/[id].put.ts',
  'care-types/index.get.ts', 'child-accident-attachments/[id].delete.ts',
  'child-accident-attachments/[id]/file.get.ts', 'child-accidents/[formId].delete.ts',
  'child-accidents/[formId].get.ts', 'child-accidents/[formId].put.ts',
  'child-accidents/[formId]/attachments.post.ts', 'child-contacts/[id].delete.ts',
  'child-contacts/[id].put.ts', 'child-documents/[id].delete.ts', 'child-documents/[id].put.ts',
  'child-documents/[id]/file.get.ts', 'child-documents/[id]/file.put.ts', 'child-documents/overview.get.ts',
  'child-form-pdfs/[id].delete.ts', 'child-form-pdfs/[id]/editors.get.ts', 'child-form-pdfs/[id]/editors.put.ts',
  'child-form-pdfs/[id]/file.get.ts', 'child-form-pdfs/[id]/file.put.ts',
  'child-forms/[formId].delete.ts', 'child-forms/[formId].get.ts', 'child-forms/[formId].put.ts',
  'child-forms/[formId]/editors.get.ts', 'child-forms/[formId]/editors.put.ts',
  'child-forms/[formId]/opened.post.ts', 'child-forms/[formId]/revisions/[revisionId].get.ts',
  'child-forms/[formId]/revisions/index.get.ts', 'child-group-changes/[id].delete.ts',
  'child-group-changes/[id].put.ts', 'children/[id].delete.ts', 'children/[id].get.ts',
  'children/[id]/accidents/index.get.ts', 'children/[id]/accidents/index.post.ts',
  'children/[id]/adopt-school.post.ts', 'children/[id]/confirm.post.ts', 'children/[id]/consents.put.ts',
  'children/[id]/contacts.post.ts', 'children/[id]/contacts/order.post.ts',
  'children/[id]/development-docs.post.ts', 'children/[id]/documents.post.ts',
  'children/[id]/form-pdfs.post.ts',
  'children/[id]/forms/index.get.ts', 'children/[id]/forms/index.post.ts',
  'children/[id]/group-change.post.ts', 'children/[id]/health.put.ts', 'children/[id]/leave.post.ts',
  'children/[id]/master.put.ts', 'children/[id]/meetings.post.ts', 'children/[id]/notes.post.ts',
  'children/[id]/unleave.post.ts', 'children/age-limit-warnings.get.ts',
  'children/archive.get.ts', 'children/birthdays.get.ts', 'children/development-docs/[id].delete.ts',
  'children/document-targets.get.ts', 'children/groups.get.ts', 'children/index.get.ts',
  'children/index.post.ts', 'children/meetings/[id].delete.ts',
  'children/meetings/[id].put.ts', 'children/notes/[id].delete.ts', 'children/notes/[id].put.ts',
  'children/occupancy.get.ts', 'children/open.get.ts', 'children/overview.get.ts', 'children/planned.get.ts',
  'children/reminders.get.ts', 'children/school-children.get.ts', 'children/school-cutoff.get.ts',
  'children/staff.get.ts', 'contacts/schools.get.ts', 'document-types/index.get.ts', 'group-book/day.put.ts',
  'group-book/history.get.ts', 'group-book/week.get.ts', 'group-book/week.put.ts',
  'ifsg/cases/[id].delete.ts', 'ifsg/cases/[id].put.ts', 'ifsg/cases/[id]/declaration.get.ts',
  'ifsg/cases/[id]/notice.get.ts', 'ifsg/cases/[id]/readmit.post.ts', 'ifsg/cases/index.get.ts',
  'ifsg/cases/index.post.ts', 'ifsg/clusters/ack.post.ts', 'ifsg/documents/[id]/file.get.ts',
  'ifsg/documents/index.get.ts', 'ifsg/rules.get.ts',
]

const PLAN_EDIT_ROUTES = [
  'terminal/plan-edit.post.ts',
  'day-notes/[date].put.ts', 'day-templates/[id]/apply.post.ts', 'day-templates/index.post.ts', 'early-sick-leaves/[id].delete.ts', 'early-sick-leaves/index.put.ts',
  'employees/[id]/children.get.ts', 'entries/[id].delete.ts', 'entries/[id].put.ts',
  'entries/[id]/group.put.ts', 'entries/index.post.ts', 'help-outs/[id].delete.ts',
  'help-outs/candidates.get.ts', 'help-outs/index.post.ts', 'plan/[year]/[month]/notifications.get.ts',
  'plan/[year]/[month]/release.post.ts', 'plan/[year]/[month]/revert.post.ts', 'plan/warning-acks.delete.ts',
  'plan/warning-acks.post.ts', 'plan/warning-rules/[id].delete.ts', 'plan/warning-rules/index.post.ts',
  'plan/undo.post.ts', 'plan/redo.post.ts',
  'week-templates/[id]/apply.post.ts', 'week-templates/index.get.ts', 'week-templates/index.post.ts',
]

export const TABLET_ABILITIES: readonly TabletAbilityPart[] = [
  {
    id: 'withoutUnlock',
    title: 'Ohne Aufschließen',
    hint: 'Das kann jeder, der am Tablet steht.',
    abilities: [
      ability('stamp', 'Stempeln', 'Kommen und Gehen mit Name und eigener PIN; ohne Netz merkt sich das Tablet die Stempel und reicht sie später nach.',
        ['terminal/stamp.post.ts', 'terminal/offline-stamps.post.ts', 'terminal/status.get.ts']),
      ability('sign', 'Zu unterschreiben', 'Die eigenen Unterschrifts-Anfragen und Schritte der Einarbeitungs-Checkliste mit Name und PIN ansehen, unterschreiben oder ablehnen (eigenes kurzes Aufschließen nur dafür, ohne die Kinder).',
        SIGN_ROUTES),
      ability('plan', 'Dienstplan ansehen und drucken', 'Nur der freigegebene Plan, ohne Stunden; Krank, Kind krank, Mutterschutz und Beschäftigungsverbot stehen nur als „abwesend“, Termine nur die für „Alle“ und die mit „Für alle sichtbar“, jeweils mit „Auch am Tablet“ (im Ausdruck alle für „Alle“).',
        ['plan/[year]/[month].get.ts']),
      ability('teamMeetings', 'Teamsitzungen', 'Anlegen und protokollieren; das freigegebene Protokoll mit Name und PIN „gelesen und unterzeichnen“.',
        ['team-meetings/index.get.ts', 'team-meetings/index.post.ts', 'team-meetings/[id].get.ts', 'team-meetings/[id].put.ts',
          'team-meetings/[id]/sign.post.ts']),
      ability('notes', 'Notizen lesen', 'Die Notizen mit „Tablet“ unter „Sichtbar für“; schreiben geht am Tablet nicht.', ['notes/index.get.ts']),
      ability('documents', 'Dokumente', 'Vorlagen zum Ausdrucken und „Wissen“ lesen (nur mit „Tablet“ unter „Wer sieht …?“); „Gelesen und verstanden“ mit Name und PIN bestätigen.',
        ['print-templates/index.get.ts', 'print-templates/[id]/file.get.ts', 'template-categories/index.get.ts',
          'knowledge/index.get.ts', 'knowledge/[id]/file.get.ts', 'knowledge/[id]/confirm.post.ts']),
      ability('contacts', 'Kontakte', 'Nur die Kontakte mit „Tablet“ unter „Wer sieht ihn?“ (und bei der Kategorie).', ['contacts/index.get.ts']),
      ability('staffEmergency', 'Notfallkontakte Team', `Mit Name und eigener PIN, ohne Aufschließen (die Kinder bleiben zu): die Notfallkontakte der Kolleginnen und Kollegen, die zugestimmt haben. Die Liste verschwindet nach der Sperrzeit der Einrichtung, spätestens nach ${STAFF_EMERGENCY_MAX_MINUTES} Minuten.`,
        ['terminal/staff-emergency-contacts.post.ts']),
      ability('hygiene', 'Hygieneplan', `Mit Name und eigener PIN, ohne Aufschließen (die Kinder bleiben zu): Aufgaben des Hygieneplans als erledigt abhaken, auf Wunsch mit Uhrzeit. Ein Häkchen nimmt dieselbe Person am selben Tag zurück, jedes Häkchen nur, wer „Hygieneplan bearbeiten“ hat. Schließt nach ${HYGIENE_IDLE_MINUTES} Minuten ohne Berührung.`,
        ['terminal/hygiene/open.post.ts', 'terminal/hygiene/index.get.ts', 'terminal/hygiene/tick.post.ts', 'terminal/hygiene/ticks/[id].delete.ts',
          'terminal/hygiene/lock.post.ts']),
    ],
  },
  {
    id: 'afterUnlock',
    title: 'Nach Aufschließen mit der eigenen PIN',
    hint: 'Es gelten die Rechte der Person, die aufgeschlossen hat (ohne eigenen Zugang: die eines Mitarbeiters).',
    abilities: [
      ability('children', 'Kinder', 'Anwesenheit, Abholer, Gruppenbuch, Kinderakten, Bögen (auch Bögen drucken, mit „Vergleichen“ und PDF-Beobachtungen), Unfälle, Dokumente und Infektionsschutz – so weit die Person das darf (z. B. nur die eigene Gruppe); vertrauliche Dokumente und vertrauliche Notizen anderer nur mit „Vertrauliches öffnen“.',
        CHILD_ROUTES),
      ability('homeGroup', 'Kontakte, Vorlagen und Wissen der eigenen Gruppe', '„Kontakte“, die Vorlagen und „Wissen“ zeigen dann auch die Einträge und Kategorien, die nur für die Stammgruppe der Person freigegeben sind; die Kontakte auch dann, wenn die Person „Kontakte: ansehen“ selbst nicht hat (das Tablet zeigt sie mit seinem eigenen Zugang).'),
      ability('childCounts', 'Nur Kinderzahlen', 'Wer „Nur Kinderzahlen“ hat, sieht nach dem Aufschließen nur die Zahlen von heute, ohne Namen.',
        ['terminal/children/counts.get.ts']),
      ability('staffEmergencyBar', 'Notfallkontakte Team nach dem Aufschließen', 'Nach dem Aufschließen (Kachel unter „Kinder“ und oben in der Leiste), ohne neue PIN; nur von denen, die zugestimmt haben.',
        ['terminal/staff-emergency-contacts.get.ts']),
      ability('planEdit', 'Dienstplan bearbeiten', `Nur wer das mit dem eigenen Zugang darf – dann wie im Büro mit den Rechten dieses Zugangs: auch Stunden, Stundenkonten und erfasste Zeiten, mit dem Recht für Krankheitstage auch die Gründe; Freigeben, Warnungen, Aushilfen, Wochen- und Tagesvorlagen nur mit dem jeweiligen Recht. Endet spätestens ${PLAN_EDIT_MAX_MINUTES} Minuten nach dem Start, beim Verlassen des Plans oder wenn das Recht wegfällt; ohne Nutzung sperrt das Tablet dabei nach höchstens ${PLAN_EDIT_MAX_LOCK_MINUTES} Minuten.`,
        PLAN_EDIT_ROUTES),
      ability('lock', 'Wieder sperren', `Mit „Sperren“ oder von selbst nach der Sperrzeit der Einrichtung ohne Nutzung (${MIN_TABLET_LOCK_MINUTES}–${MAX_TABLET_LOCK_MINUTES} Minuten, voreingestellt ${DEFAULT_TABLET_LOCK_MINUTES}; außer in den Zeiten „Keine automatische Sperre“). Es endet auch, sobald eine andere Person aufschließt, stempelt, zum Unterschreiben aufschließt oder die Notfallkontakte öffnet, und wenn die Person eine neue PIN bekommt oder ihre PIN gelöscht wird.`,
        ['terminal/children/lock.post.ts']),
    ],
  },
  {
    id: 'never',
    title: 'Nie am Tablet',
    hint: 'Ohne Aufschließen nie, nach dem Aufschließen für die Kinder auch nicht. Nur beim „Dienstplan bearbeiten“ sieht die Person im Dienstplan, was ihr eigener Zugang dort sieht.',
    abilities: [
      ability('hours', 'Stunden und Konten', 'Zeiterfassung und Stundenkonten. Ausnahme „Dienstplan bearbeiten“: Stunden, Konten und erfasste Zeiten im Plan, wie im Büro.'),
      ability('health', 'Gründe von Abwesenheiten', 'Krankheit und Ähnliches erscheinen nur als „abwesend“ – außer beim „Dienstplan bearbeiten“ einer Person mit dem Recht für Krankheitstage.'),
      ability('staffData', 'Daten der Mitarbeitenden', 'Personalakte, Verträge, Urlaub, Mitarbeitergespräche und die eigenen Seiten („Meins“).'),
      ability('officeChildren', 'Kinderakte drucken und Übersicht „Bezugserzieher“', 'Die ganze Kinderakte und die übrigen Ausdrucke der Kinder nur mit dem eigenen Zugang im Büro, auch nicht nach dem Aufschließen (Bögen druckt die Person nach dem Aufschließen).'),
      ability('admin', 'Verwaltung', 'Einstellungen, Rechte, Benutzer, Kasse, Datenschutz & Löschen.'),
      ability('notesWrite', 'Notizen schreiben', 'Notizen legt man mit dem eigenen Zugang an.'),
    ],
  },
]

/**
 * Routes the tablet reaches that are no ability of its own: signing in (with the second step's code, which the tablet
 * account never has: it gets no further than 401 there), the server's health check and the link to the Träger's privacy
 * notice (public, for the login page and the start page).
 */
export const TABLET_INFRASTRUCTURE_ROUTES: readonly string[] = [
  'auth/login.post.ts', 'auth/login-code.post.ts', 'health.get.ts', 'privacy-notice.get.ts',
]

/**
 * The tablet's own routes of the unlock: reachable by the tablet without an unlock, because they open it (with the
 * PIN), keep it, end it, or check it themselves (403 tablet_locked without one). They belong under „Nach Aufschließen“.
 */
export const TABLET_UNLOCK_ROUTES: readonly string[] = [
  'terminal/children/unlock.post.ts', 'terminal/children/status.get.ts', 'terminal/children/keep-alive.post.ts',
  'terminal/children/lock.post.ts', 'terminal/children/counts.get.ts', 'terminal/staff-emergency-contacts.get.ts',
  'terminal/plan-edit.post.ts',
]

export interface TabletCoverageProblems {
  /** Routes the tablet reaches that no entry names. */
  uncovered: string[]
  /** Routes named by more than one entry. */
  duplicated: string[]
  /** Routes under the wrong part (reachable without an unlock but under „Nach Aufschließen“, or the other way round). */
  wrongPart: string[]
  /** Routes named in the list that the tablet does not reach (or that do not exist). */
  unknown: string[]
}

const isTabletActor = (actor: string) => actor === 'terminal' || actor.startsWith('tablet:')

/**
 * Checks the list against who passes each route's guard (`access`: route file → actors, the format of
 * tests/fixtures/route-access-before.json; `terminal` = the tablet as such, `tablet:<person>` = unlocked by that person).
 */
export function tabletCoverageProblems(
  access: Readonly<Record<string, readonly string[]>>, parts: readonly TabletAbilityPart[] = TABLET_ABILITIES,
): TabletCoverageProblems {
  const named = new Map<string, TabletPartId[]>()
  for (const part of parts) {
    for (const entry of part.abilities) for (const route of entry.routes) named.set(route, [...named.get(route) ?? [], part.id])
  }
  const reached = Object.keys(access).filter(route => access[route]!.some(isTabletActor))
  const problems: TabletCoverageProblems = { uncovered: [], duplicated: [], wrongPart: [], unknown: [] }
  for (const route of reached) {
    if (TABLET_INFRASTRUCTURE_ROUTES.includes(route)) continue
    const where = named.get(route)
    if (!where) {
      problems.uncovered.push(route)
      continue
    }
    if (where.length > 1) problems.duplicated.push(route)
    const withoutUnlock = access[route]!.includes('terminal')
    const expected: TabletPartId = withoutUnlock && !TABLET_UNLOCK_ROUTES.includes(route) ? 'withoutUnlock' : 'afterUnlock'
    if (where.some(part => part !== expected)) problems.wrongPart.push(route)
  }
  for (const route of [...named.keys(), ...TABLET_INFRASTRUCTURE_ROUTES, ...TABLET_UNLOCK_ROUTES]) {
    if (!reached.includes(route) && !problems.unknown.includes(route)) problems.unknown.push(route)
  }
  // An unlock route the tablet reaches only unlocked is no unlock route (the guard changed): it must be looked at again.
  for (const route of TABLET_UNLOCK_ROUTES) {
    if (reached.includes(route) && !access[route]!.includes('terminal') && !problems.wrongPart.includes(route)) problems.wrongPart.push(route)
  }
  return problems
}
