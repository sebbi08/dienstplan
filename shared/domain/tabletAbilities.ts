// What the facility's tablet („Kita-Tablet“) can do, as the rights page shows it read-only (approved 2026-12-03). The
// tablet role is fixed, not in the catalog: these entries describe its access, they grant nothing. Each entry names the
// API routes (files under server/api, as tests/fixtures/route-access-before.json lists them) it stands for;
// tests/domain/tabletAbilities.test.ts fails when a route the tablet reaches (alone or unlocked) is covered by no entry,
// or an entry names a route that does not exist. Runtime imports carry the `.ts` extension (plain Node can load it).
import { MAX_TABLET_LOCK_MINUTES, MIN_TABLET_LOCK_MINUTES, DEFAULT_TABLET_LOCK_MINUTES, PLAN_EDIT_MAX_LOCK_MINUTES, PLAN_EDIT_MAX_MINUTES } from './tablet.ts'

export interface TabletAbility {
  id: string
  /** What it is, in plain German (bold part on the page). */
  title: string
  /** Details, plain German. */
  detail: string
  /**
   * The route files it covers: an exact path (`notes/index.get.ts`) or a folder prefix ending in `/` (`attendance/`),
   * relative to server/api.
   */
  routes: readonly string[]
}

export interface TabletAbilityPart {
  id: 'withoutUnlock' | 'afterUnlock' | 'never'
  title: string
  /** A short line under the title. */
  hint: string
  abilities: readonly TabletAbility[]
}

const ability = (id: string, title: string, detail: string, routes: string[] = []): TabletAbility => ({ id, title, detail, routes })

export const TABLET_ABILITIES: readonly TabletAbilityPart[] = [
  {
    id: 'withoutUnlock',
    title: 'Ohne Aufschließen',
    hint: 'Das kann jeder, der am Tablet steht.',
    abilities: [
      ability('stamp', 'Stempeln', 'Kommen und Gehen mit Name und eigener PIN; ohne Netz merkt sich das Tablet die Stempel und reicht sie später nach.',
        ['terminal/stamp.post.ts', 'terminal/offline-stamps.post.ts', 'terminal/status.get.ts']),
      ability('sign', 'Zu unterschreiben', 'Die eigenen Unterschrifts-Anfragen mit Name und PIN ansehen, unterschreiben oder ablehnen.',
        ['terminal/sign-requests/']),
      ability('plan', 'Dienstplan ansehen und drucken', 'Nur der freigegebene Plan, ohne Stunden; Krank, Kind krank, Mutterschutz und Beschäftigungsverbot stehen nur als „abwesend“, Termine nur die für „Alle“.',
        ['plan/[year]/[month].get.ts']),
      ability('teamMeetings', 'Teamsitzungen', 'Anlegen und protokollieren; das freigegebene Protokoll mit Name und PIN „gelesen und unterzeichnen“.',
        ['team-meetings/']),
      ability('notes', 'Notizen lesen', 'Die Notizen für „Alle“; schreiben geht am Tablet nicht.', ['notes/index.get.ts']),
      ability('documents', 'Dokumente', 'Vorlagen zum Ausdrucken und „Wissen“ lesen (nur die Kategorien für alle); „Gelesen und verstanden“ mit Name und PIN bestätigen.',
        ['print-templates/', 'template-categories/index.get.ts', 'knowledge/']),
      ability('contacts', 'Kontakte', 'Nur die Kontakte, die fürs Team freigegeben sind.', ['contacts/index.get.ts']),
    ],
  },
  {
    id: 'afterUnlock',
    title: 'Nach Aufschließen mit der eigenen PIN',
    hint: 'Es gelten die Rechte der Person, die aufgeschlossen hat (ohne eigenen Zugang: die eines Mitarbeiters).',
    abilities: [
      ability('children', 'Kinder', 'Anwesenheit, Abholer, Gruppenbuch, Kinderakten, Bögen, Unfälle, Dokumente und Infektionsschutz – so weit die Person das darf (z. B. nur die eigene Gruppe).',
        ['terminal/children/unlock.post.ts', 'terminal/children/status.get.ts', 'terminal/children/keep-alive.post.ts',
          'attendance/', 'group-book/', 'children/', 'child-accidents/', 'child-accident-attachments/', 'child-contacts/',
          'child-documents/', 'child-forms/', 'child-group-changes/', 'care-types/index.get.ts', 'document-types/index.get.ts',
          'ifsg/', 'contacts/schools.get.ts']),
      ability('childCounts', 'Nur Kinderzahlen', 'Wer „Nur Kinderzahlen“ hat, sieht nach dem Aufschließen nur die Zahlen von heute, ohne Namen.',
        ['terminal/children/counts.get.ts']),
      ability('staffEmergency', 'Notfallkontakte der Kolleginnen und Kollegen', 'Nur von denen, die zugestimmt haben.',
        ['terminal/staff-emergency-contacts.get.ts']),
      ability('planEdit', 'Dienstplan bearbeiten', `Nur wer das mit dem eigenen Zugang darf. Endet spätestens ${PLAN_EDIT_MAX_MINUTES} Minuten nach dem Start; ohne Nutzung sperrt das Tablet dabei nach höchstens ${PLAN_EDIT_MAX_LOCK_MINUTES} Minuten.`,
        ['terminal/plan-edit.post.ts', 'entries/', 'day-notes/', 'early-sick-leaves/', 'help-outs/', 'employees/[id]/children.get.ts',
          'plan/[year]/[month]/', 'plan/warning-acks.post.ts', 'plan/warning-acks.delete.ts', 'plan/warning-rules/', 'week-templates/']),
      ability('lock', 'Wieder sperren', `Mit „Sperren“ oder von selbst nach der Sperrzeit der Einrichtung ohne Nutzung (${MIN_TABLET_LOCK_MINUTES}–${MAX_TABLET_LOCK_MINUTES} Minuten, voreingestellt ${DEFAULT_TABLET_LOCK_MINUTES}; außer in den Zeiten „Keine automatische Sperre“). Schließt jemand anderes auf, endet das Aufschließen der vorigen Person.`,
        ['terminal/children/lock.post.ts']),
    ],
  },
  {
    id: 'never',
    title: 'Nie am Tablet',
    hint: 'Auch nicht nach dem Aufschließen.',
    abilities: [
      ability('hours', 'Stunden und Konten', 'Zeiterfassung, Stundenkonten und die Stunden im Dienstplan.'),
      ability('health', 'Gründe von Abwesenheiten', 'Krankheit und Ähnliches erscheinen nur als „abwesend“.'),
      ability('staffData', 'Daten der Mitarbeitenden', 'Personalakte, Verträge, Urlaub, Mitarbeitergespräche und die eigenen Seiten („Meins“).'),
      ability('admin', 'Verwaltung', 'Einstellungen, Rechte, Benutzer, Kasse, Datenschutz & Löschen.'),
      ability('notesWrite', 'Notizen schreiben', 'Notizen legt man mit dem eigenen Zugang an.'),
    ],
  },
]

/**
 * Routes the tablet reaches that are no ability of its own: signing in and the server's health check.
 */
export const TABLET_INFRASTRUCTURE_ROUTES: readonly string[] = ['auth/login.post.ts', 'health.get.ts']

/** Whether the route file (relative to server/api) is covered by the pattern (exact, or a folder prefix ending in `/`). */
export function routeMatches(pattern: string, route: string): boolean {
  return pattern.endsWith('/') ? route.startsWith(pattern) : route === pattern
}
