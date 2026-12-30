// The label texts are imported relative so a test can load this file.
import { de } from '../locales/de'
import type { PermissionKey } from '../../shared/domain/permissions'

/**
 * The settings, split into areas with their own pages (/admin/settings/<area>), plus the page of one group
 * (/admin/settings/groups/<id>). Every former section of the single settings page lives in exactly one place here;
 * the opening hours and the reminders were split into the facility's part and each group's part. The settings need
 * settings.facility (Leitung and Träger); a section with a `permission` shows only with that key as well (today all of
 * them are the Träger's). The server checks every request as well.
 */

export const SETTINGS_AREAS = ['facility', 'groups', 'roster', 'time', 'children', 'staff'] as const
export type SettingsArea = typeof SETTINGS_AREAS[number]

/** The address of each area below /admin/settings. */
export const AREA_SLUGS: Record<SettingsArea, string> = {
  facility: 'facility', groups: 'groups', roster: 'roster', time: 'time-tracking', children: 'children', staff: 'staff',
}

/**
 * „Betreuungsformen und Kosten“ live in each facility's card (area Einrichtung); this anchor opens the chosen facility's
 * card there (the search, the hint in the area Kinder, old links to the former sections of the area Kinder).
 */
export const FACILITY_CARE_ANCHOR = 'facility-care'
export const FACILITY_CARE_PATH = `/admin/settings/${AREA_SLUGS.facility}#${FACILITY_CARE_ANCHOR}`

/** The sections of the single settings page as they were before the split (two of them are now split in two). */
export const FORMER_SECTIONS = [
  'time-tracking', 'shift-templates', 'week-templates', 'leave-module', 'facilities', 'codes', 'coverage-rules',
  'opening-hours', 'opening-hours-groups', 'requirement-types', 'care-types', 'document-types', 'school-children', 'tablet',
  'group-books', 'group-capacity', 'group-types', 'group-colors', 'staffing', 'attendance', 'reminders', 'reminders-group-doc',
  'retention', 'backup',
] as const
export type FormerSection = typeof FORMER_SECTIONS[number]

export interface SettingsSection {
  key: string
  title: string
  /** Further words the search finds the section by (lower or upper case does not matter). */
  keywords: readonly string[]
  /** Shown only with this key (the one its routes need). */
  permission?: PermissionKey
  /** The parts of the former single page shown here. */
  replaces: readonly FormerSection[]
  /** One setting for all facilities: marked „gilt für alle Einrichtungen“ (not changed by „Einstellungen für“). */
  global?: boolean
  /**
   * Changed only with this key (the Träger's): whoever sees it without the key (the Leitung) gets it folded into one
   * line „Diese Einstellungen pflegt der Träger“ at the end of the area.
   */
  editPermission?: PermissionKey
  /** A section that lives on another page: its card links there, and the search opens that page directly. */
  to?: string
  /** Parts inside the section the search finds on their own, each with its own address (shown with the section). */
  parts?: readonly SettingsPart[]
}

/** A part inside a section (e.g. „Betreuungsformen und Kosten“ in each facility's card), found by the search. */
export interface SettingsPart {
  key: string
  title: string
  keywords: readonly string[]
  to: string
}

const s = de.settingsAreas

/**
 * „Datenschutz & Löschen“ (Mehr → Datenschutz & Löschen): what may be deleted now, the retention periods of children,
 * staff, applicants and cash boxes, and the Datensicherung – one page instead of four places. Each tab has its own
 * right: „Jetzt löschbar“ the Träger's retention.delete, „Fristen“ settings.facility (the Leitung reads her facility's
 * staff periods there), „Datenschutzhinweise“ (the link to the Träger's privacy notice and the print templates, Art. 13
 * DSGVO) settings.retention, „Datensicherung“ backup.download, „Datenauskunft“ (Art. 15 DSGVO) retention.delete.
 */
export const PRIVACY_PATH = '/admin/retention'
export const PRIVACY_TABS = ['due', 'periods', 'notices', 'backup', 'export'] as const
export type PrivacyTab = typeof PRIVACY_TABS[number]
const PRIVACY_TAB_PERMISSION: Record<PrivacyTab, PermissionKey> = {
  due: 'retention.delete', periods: 'settings.facility', notices: 'settings.retention', backup: 'backup.download', export: 'retention.delete',
}
/** The tabs of „Datenschutz & Löschen“ the viewer may open (none: the page is not for them). */
export const visiblePrivacyTabs = (can: (key: PermissionKey) => boolean): PrivacyTab[] =>
  PRIVACY_TABS.filter(tab => can(PRIVACY_TAB_PERMISSION[tab]))
export const privacyPath = (tab: PrivacyTab) => (tab === 'due' ? PRIVACY_PATH : `${PRIVACY_PATH}?tab=${tab}`)
/** The tab to open (`?tab=`): the named one when the viewer may open it, otherwise the first one they may. */
export function requestedPrivacyTab(query: unknown, visible: readonly PrivacyTab[] = PRIVACY_TABS): PrivacyTab {
  const key = typeof query === 'string' ? query : Array.isArray(query) && typeof query[0] === 'string' ? query[0] : null
  return visible.find(tab => tab === key) ?? visible[0] ?? 'due'
}

/** Former anchors of sections that moved to another page (old links and bookmarks lead there). */
export const MOVED_SECTIONS: Readonly<Record<string, string>> = {
  'section-retention': privacyPath('periods'),
  'section-employee-retention': privacyPath('periods'),
  'section-backup': privacyPath('backup'),
  // The Betreuungsformen and their prices (formerly in the area Kinder) are in each facility's card now.
  'section-care-types': FACILITY_CARE_PATH,
  'section-care-fees': FACILITY_CARE_PATH,
}

/**
 * What an area page does with the anchor of the address (`#section-…`): go to the page a moved section lives on now,
 * open the fold of the Träger's sections when it names one of them, otherwise scroll to the section (nothing without an
 * anchor).
 */
export function areaAnchorAction(
  hash: string, foldedKeys: readonly string[],
): { kind: 'none' } | { kind: 'redirect'; to: string } | { kind: 'scroll'; id: string; openFold: boolean } {
  const id = hash.replace(/^#/, '')
  if (!id) return { kind: 'none' }
  const moved = MOVED_SECTIONS[id]
  if (moved) return { kind: 'redirect', to: moved }
  // Other anchors (e.g. #facility-care) belong to the section that shows them.
  if (!id.startsWith(sectionAnchor(''))) return { kind: 'none' }
  return { kind: 'scroll', id, openFold: foldedKeys.some(key => sectionAnchor(key) === id) }
}

/** The sections of each area, in their order on the page. */
export const AREA_SECTIONS: Record<SettingsArea, readonly SettingsSection[]> = {
  facility: [
    {
      // One card per facility with its Stammdaten, groups, „Betreuungsformen und Kosten“ and Kontakt: the Träger edits
      // every facility's; the Leitung sees the own facility's card, read-only but for its „Betreuungsformen und Kosten“
      // (settings.facility, like the area).
      key: 'facilities', title: de.facilities.title, permission: 'settings.facility', replaces: ['facilities', 'care-types'],
      keywords: [
        'Träger', 'Bundesland', 'Feiertage', 'Höchstzahl Einrichtung', 'Betriebserlaubnis', 'Gruppe anlegen', 'Gruppe umbenennen', 'Gruppe löschen', 'Hort', 'Mariä Himmelfahrt',
        'Anschrift', 'Adresse', 'Straße', 'PLZ', 'Ort', 'Telefon', 'Telefonnummer', 'E-Mail', 'Website', 'Leitung', 'Kontakt', 'Stammdaten',
      ],
      parts: [{
        key: 'facility-care', title: de.facilityCare.title, to: FACILITY_CARE_PATH,
        keywords: [
          'Betreuungsform', 'Betreuungsformen', 'Betreuungszeit', 'Zeitfenster', 'Tage pro Woche', 'Buchungszeit', 'Elternbeitrag', 'Beitrag',
          'Kosten', 'Betreuungskosten', 'Gebühr', 'Gebühren', 'Essensgeld', 'Verpflegung', 'Platzkosten', 'Platzart', 'Preis', 'Preise',
          'Eintrittsmonat', 'Austrittsmonat', 'halber Monat', 'tagesgenau', 'Bescheinigung',
        ],
      }],
    },
    {
      key: 'facility-hours', title: s.facilityHours, replaces: ['opening-hours'],
      keywords: [
        'Öffnungszeiten', 'Öffnung', 'Schließung', 'geöffnet', 'geschlossen', 'Mindestens zur Öffnung', 'Frühdienst', 'Spätdienst',
        'Betreuung nur bis', 'Betreuungsende',
      ],
    },
    {
      key: 'tablet', title: de.tablet.title, replaces: ['tablet'],
      keywords: ['PIN', 'Sperrzeit', 'sperren', 'Vormerkungen', 'Warteliste', 'künftige Kinder', 'Terminal'],
    },
    {
      // „Briefe“: the texts, Kopf, Absenderzeile, Fußzeile and margins of the letters, and the standard text of each.
      key: 'letters', title: de.careFees.letters.title, replaces: [],
      keywords: ['Brief', 'Briefkopf', 'Briefpapier', 'Fußzeile', 'Kopfzeile', 'Absender', 'Bankverbindung', 'IBAN', 'BIC', 'Ränder', 'Unterschrift', 'Unterzeichner',
        'Standardtext', 'Platzhalter', 'Bescheinigung', 'Betreff', 'Anrede', 'Führungszeugnis', 'Führungszeugnis anfordern', '§ 30a BZRG'],
    },
    {
      // The Hygieneplan's Bereiche and tasks: on its own page (Mehr → Hygieneplan, tab „Bereiche und Aufgaben“).
      key: 'hygiene', title: de.hygiene.title, permission: 'hygiene.edit', replaces: [], to: '/hygiene?tab=plan',
      keywords: ['Hygiene', 'Hygieneplan', 'Reinigung', 'Putzplan', 'Küche', 'Aufgaben', 'täglich', 'wöchentlich', 'abhaken', 'erledigt'],
    },
    {
      // The Löschfristen (children, staff, applicants, cash), the Datensicherung and the Datenauskunft: on their own page.
      key: 'privacy', title: de.privacy.title, permission: 'retention.delete', replaces: ['retention', 'backup'],
      to: privacyPath('periods'),
      keywords: [
        'Löschfrist', 'Löschfristen', 'löschen', 'Datenschutz', 'Aufbewahrung', 'abgemeldete Kinder', 'Archiv', 'Backup', 'Datenbank',
        'herunterladen', 'Sicherung', 'Datensicherung', 'Kopie', 'ausgeschieden', 'Mitarbeitende löschen', 'endgültig löschen', 'Lohnbüro',
        'Steuerbüro', 'Lohnunterlagen', 'Bewerbungen', 'Kasse', 'Datenauskunft', 'Auskunft', 'Auskunftsersuchen', 'Datenexport', 'Art. 15',
        'DSGVO', 'Datenübertragbarkeit', 'Datenschutzhinweise', 'Datenschutzinformation', 'Informationspflicht', 'Art. 13',
      ],
    },
  ],
  groups: [
    {
      key: 'group-list', title: s.groupList, replaces: [],
      keywords: ['Gruppe', 'Gruppen', 'Reihenfolge', 'sortieren'],
    },
  ],
  roster: [
    {
      key: 'shift-templates', title: de.settings.templates, replaces: ['shift-templates'],
      keywords: ['Dienst', 'Dienste', 'Schicht', 'Kürzel', 'Pause', 'ArbZG', 'Arbeitszeit', 'Betreuungskraft', 'VZ', 'Büro'],
    },
    {
      key: 'week-templates', title: de.weekTemplates.title, replaces: ['week-templates'],
      keywords: ['Vorlage', 'Woche', 'Wochenplan', 'Planwoche', 'Tagesvorlage', 'Teamsitzung'],
    },
    {
      // One list for all facilities; the Träger changes it (settings.absenceCodes), the Leitung reads it.
      key: 'codes', title: de.settings.codes, replaces: ['codes'], global: true, editPermission: 'settings.absenceCodes',
      keywords: ['Abwesenheit', 'Urlaub', 'Krank', 'Anrechnung', 'Tagessoll', 'Code'],
    },
    {
      key: 'coverage-rules', title: de.settings.rules, replaces: ['coverage-rules'],
      keywords: ['Mindestanzahl', 'Mindestbesetzung', 'Besetzung', 'Warnung', 'Pflichtdienst'],
    },
    {
      // The rules „Immer ausblenden…“ made in the plan (whoever may edit the plan, like its routes).
      key: 'warning-rules', title: de.warningRules.title, permission: 'plan.edit', replaces: [],
      keywords: ['Warnung', 'Warnungen', 'ausblenden', 'Immer ausblenden', 'Hinweis', 'Regel', 'Kein Eintrag', 'Personalschlüssel'],
    },
  ],
  time: [
    {
      key: 'time-tracking', title: de.settings.timeTracking, replaces: ['time-tracking'],
      keywords: ['Stempeln', 'Stempel', 'Kulanz', 'zu spät', 'früher gehen', 'Zeiterfassung ab'],
    },
  ],
  // The Betreuungsformen and their prices are in each facility's card (FACILITY_CARE_PATH); the area starts with a hint there.
  children: [
    {
      key: 'document-types', title: de.childSettings.documentTypes, replaces: ['document-types'],
      keywords: ['Dokument', 'Dokumente', 'Betreuungsvertrag', 'vertraulich', 'Unterlagen'],
    },
    {
      key: 'consent-questions', title: de.consentSettings.title, replaces: [],
      keywords: ['Einwilligung', 'Einwilligungen', 'Erlaubnis', 'Erlaubnisse', 'Datenschutz', 'Fotos', 'WhatsApp', 'Messenger', 'Insektenschutz', 'Sonnenschutz', 'Fieber', 'Frage', 'Mama', 'Papa', 'Eltern'],
    },
    {
      key: 'overview-sheets', title: de.sheetSettings.title, replaces: [],
      keywords: ['Übersicht', 'Reiter', 'Spalten', 'Tabelle', 'Liste', 'Excel', 'Kinderübersicht'],
    },
    {
      key: 'school-children', title: de.schoolChildren.title, replaces: ['school-children'],
      keywords: ['Stichtag', 'Einschulung', 'Schulstart', 'Schule', 'automatisch abmelden', 'Hort'],
    },
    {
      // Leitung and Träger keep the facility's list; the Träger also the list for all facilities.
      key: 'school-districts', title: de.schoolDistricts.title, replaces: [],
      keywords: ['Schulbezirk', 'Straßenliste', 'Straßenverzeichnis', 'Grundschule', 'Einzugsgebiet', 'Hausnummer', 'künftige Schule', 'CSV', 'PDF'],
    },
    {
      key: 'attendance', title: s.attendance, replaces: ['attendance'],
      keywords: ['Anwesenheit', 'Essen', 'Mittagessen', 'Snack', 'Frühstück', 'Vesper', 'Mahlzeit', 'Bringperson', 'Anwesenheit erfasst ab'],
    },
    {
      key: 'ifsg', title: de.ifsg.settings.title, replaces: [],
      keywords: ['Infektionsschutzgesetz', 'IfSG', '§ 34', 'Attest', 'meldepflichtig', 'Krankheit', 'Wiederzulassung', 'Gesundheitsamt', 'Betretungsverbot'],
    },
    {
      key: 'ifsg-local', title: de.ifsg.local.title, replaces: [],
      keywords: ['Gesundheitsamt', 'Elternerklärung', 'Rhein-Neckar-Kreis', 'Vorlage', 'COVID-19', 'RSV', 'Hand-Fuß-Mund', 'nicht meldepflichtig', 'Häufung'],
    },
    {
      key: 'reminders', title: de.reminders.settings.title, replaces: ['reminders'],
      keywords: ['Erinnerung', 'Geburtstag', 'Abschied', 'Austritt', 'Vorlauf', 'Entwicklungsdokumentation', 'Kinder ohne Gruppe'],
    },
  ],
  staff: [
    {
      key: 'staffing', title: de.staffing.tab, replaces: ['staffing'],
      keywords: ['Personal', 'Fachkraft', 'Betreuungsschlüssel', 'Schlüssel', 'Mindestpersonal', 'Bundesland'],
    },
    {
      // Leitung and Träger; only the types in folders of the personnel file the editor may use.
      key: 'required-documents', title: de.requiredDocuments.title, permission: 'settings.facility', replaces: [],
      keywords: ['Pflichtdokument', 'Führungszeugnis', 'Masernnachweis', 'Arbeitsvertrag', 'Erste Hilfe', 'Datenschutz', 'Schweigepflicht', 'Belehrung', 'Personalakte', 'Nachweis'],
    },
    {
      // Beside the Pflichtdokumente, with their rights.
      key: 'onboarding', title: de.onboarding.settings.title, permission: 'settings.facility', replaces: [],
      keywords: ['Einarbeitung', 'Checkliste', 'neue Mitarbeiter', 'Einarbeitungsschritte', 'Unterschrift', 'Pflichtdokument', 'Excel'],
    },
    {
      key: 'requirement-types', title: de.requirements.kinds, replaces: ['requirement-types'],
      keywords: ['Fortbildung', 'Erste Hilfe', 'Belehrung', 'Termin', 'Pflichttermin'],
    },
    {
      // „Urlaubsanträge“ on or off: one switch for all facilities (the Träger).
      key: 'leave-module', title: de.leavePlanning.module, permission: 'leave.configure', replaces: ['leave-module'], global: true,
      keywords: ['Urlaub', 'Urlaubsantrag', 'Urlaubsplanung', 'Antrag', 'Urlaub beantragen'],
    },
    {
      // The Leitung sees it read-only; only the Träger changes it.
      key: 'leave-counting', title: de.leaveCounting.title, replaces: [], editPermission: 'leave.configure',
      keywords: [
        'Urlaub', 'Heiligabend', 'Silvester', '24.12.', '31.12.', 'halber Tag', 'Urlaubstag', 'Weihnachten', 'TVöD', 'Tarif',
        'Tarifvertrag', 'bezahlt frei', 'SuE',
      ],
    },
    {
      // Leitung and Träger change it.
      key: 'leave-forfeit', title: de.leaveForfeit.title, replaces: [],
      keywords: ['Resturlaub', 'Verfall', 'verfällt', 'Urlaub verfällt', 'Übertrag', 'Hinweispflicht', 'Gelesen', '31.03.'],
    },
    {
      // One value for all facilities: the Leitung sees it read-only; only the Träger changes it.
      key: 'child-sick-days', title: de.staffChildren.settings.title, replaces: [], global: true, editPermission: 'settings.absenceCodes',
      keywords: ['Kind krank', 'Kinderkrankengeld', '§ 45 SGB V', 'alleinerziehend', 'krankes Kind', 'Krankenkasse'],
    },
    {
      // Leitung and Träger change it.
      key: 'bem-invitation', title: de.bem.settings.title, replaces: [],
      keywords: ['BEM', 'Eingliederungsmanagement', '§ 167 SGB IX', 'Einladung', 'Krankheitstage', 'sechs Wochen', 'arbeitsunfähig'],
    },
    {
      // Whoever sees the contract data (the Träger by default) sees it; whoever edits it changes it.
      key: 'parental-leave', title: de.parentalLeave.settings.title, permission: 'employees.contractView', replaces: [],
      editPermission: 'employees.contractEdit',
      keywords: ['Elternzeit', 'BEEG', 'abwesend', 'Dienstplan', 'sichtbar', 'Tablet'],
    },
    {
      // The staff's Löschfristen (per facility; the Leitung reads them): on „Datenschutz & Löschen“, a link card stays here.
      key: 'staff-retention', title: de.privacy.staffCardTitle, permission: 'settings.facility', replaces: [], to: privacyPath('periods'),
      keywords: ['Löschfrist Mitarbeitende', 'ausgezahlt', 'Überstunden', 'Beurteilung', 'Zeugnis', 'Altersvorsorge', 'Lohnkonto'],
    },
  ],
}

/** The sections of a group's page, in their order there (a group without the state's group types has no Gruppenart). */
export const GROUP_SECTIONS: readonly SettingsSection[] = [
  { key: 'group-name', title: s.groupName, replaces: [], keywords: ['Name', 'umbenennen', 'Reihenfolge', 'Hort', 'Schulkinder'] },
  { key: 'group-color', title: de.groups.colorsTitle, replaces: ['group-colors'], keywords: ['Farbe', 'Farben', 'Jahreskalender', 'Urlaubsplanung'] },
  {
    key: 'group-capacity', title: de.capacity.groupsTitle, replaces: ['group-capacity'],
    keywords: ['Höchstzahl', 'Plätze', 'Kinderzahl', 'Belegung', 'Kapazität'],
  },
  {
    // Whoever edits the groups (the Träger by default) changes them; the Leitung sees them.
    key: 'group-age-limits', title: de.ageLimits.title, replaces: [],
    keywords: ['Altersgrenze', 'Alter', 'Jahre', 'unter 3', 'Krippenkinder', 'Höchstzahl', 'Belegung'],
  },
  { key: 'group-type', title: de.staffing.groupTypesTitle, replaces: ['group-types'], keywords: ['Gruppenart', 'Gruppentyp', 'Krippe', 'Personalschlüssel'] },
  {
    key: 'group-staffing', title: de.staffing.estimate.sectionTitle, replaces: [],
    keywords: ['Personalschlüssel', 'Vollzeitkräfte', 'Personalbedarf', 'Soll', 'Leitungszeit'],
  },
  {
    key: 'group-hours', title: de.openingHours.groupOwn, replaces: ['opening-hours-groups'],
    keywords: ['Öffnungszeiten', 'Öffnung', 'Schließung', 'eigene Zeiten'],
  },
  {
    key: 'group-documentation', title: s.groupDocumentation, replaces: ['reminders-group-doc'],
    keywords: ['Entwicklungsdokumentation', 'Entwicklungsdoku', 'Doku', 'Beobachtung', 'Erinnerung'],
  },
  {
    key: 'group-read-access', title: s.groupReadAccess, replaces: ['group-books'],
    keywords: ['Gruppenbücher', 'Gruppenbuch', 'lesen', 'Freischaltung', 'Tablet'],
  },
]

/** Who looks at the settings: their permissions (useCan). */
export interface SettingsViewer { can: (key: PermissionKey) => boolean }

const sectionVisible = (section: SettingsSection, viewer: SettingsViewer) => !section.permission || viewer.can(section.permission)

export interface VisibleArea {
  area: SettingsArea; title: string; path: string; sections: SettingsSection[]
  /** What is in it, for the overview: the section names (for the groups: what a group's page holds). */
  summary: string
}

export const areaPath = (area: SettingsArea) => `/admin/settings/${AREA_SLUGS[area]}`
export const groupPath = (groupId: number) => `/admin/settings/groups/${groupId}`
/** The element id of a section on its page (the search scrolls there). */
export const sectionAnchor = (key: string) => `section-${key}`

/** Sections the viewer sees but only the Träger changes (folded into one line at the end of the area). */
export const readOnlyForViewer = (section: SettingsSection, viewer: SettingsViewer) =>
  section.editPermission !== undefined && !viewer.can(section.editPermission)

/** Long areas get a row of jump links to their sections at the top. */
export const JUMP_LINKS_FROM = 4

/** The areas with the sections this viewer may see; an area without one is left out. */
export function visibleSettingsAreas(viewer: SettingsViewer): VisibleArea[] {
  return SETTINGS_AREAS
    .map((area) => {
      const sections = AREA_SECTIONS[area].filter(section => sectionVisible(section, viewer))
      const summary = area === 'groups'
        ? s.groupsSummary
        : sections.flatMap(section => [section.title, ...(section.parts ?? []).map(part => part.title)]).join(', ')
      return { area, title: s.areas[area], path: areaPath(area), sections, summary }
    })
    .filter(entry => entry.sections.length > 0)
}

/** The area of an address part (`roster`, `time-tracking` …), null when unknown. */
export function areaOfSlug(slug: unknown): SettingsArea | null {
  return SETTINGS_AREAS.find(area => AREA_SLUGS[area] === slug) ?? null
}

/** Lower case without accents (ä → a, ß → ss), so „schliessung“ finds „Schließung“. */
export function normalizeSearch(text: string): string {
  return text.toLocaleLowerCase('de-DE').replaceAll('ß', 'ss').normalize('NFD').replace(/[̀-ͯ]/g, '').trim()
}

export interface SettingsHit {
  key: string
  title: string
  /** Where it is, e.g. „Kinder“ or „Gruppen · je Gruppe“. */
  where: string
  /** The address to open, with the section's anchor. */
  to: string
}

/** What the search needs to know about the active facility. */
export interface SettingsSearchContext {
  /** Its groups (none: the sections of a group's page are not offered). */
  groups?: readonly { id: number; name: string }[]
  /** The state's rules know group types (otherwise there is no Gruppenart to find). */
  hasGroupTypes?: boolean
}

/**
 * The sections (and their parts) whose name or keywords contain the typed text (best first: the name starting with it,
 * the name containing it, a keyword). The sections of a group's page lead to the list of groups (only when the facility has
 * groups; the Gruppenart only where the state has group types); a group's name leads to its page. Nothing for less
 * than two letters.
 */
export function searchSettings(query: string, viewer: SettingsViewer, context: SettingsSearchContext = {}): SettingsHit[] {
  const groups = context.groups ?? []
  const needle = normalizeSearch(query)
  if (needle.length < 2) return []
  const rank = (section: Pick<SettingsSection, 'title' | 'keywords'>): number | null => {
    const title = normalizeSearch(section.title)
    if (title.startsWith(needle)) return 0
    if (title.includes(needle)) return 1
    return section.keywords.some(word => normalizeSearch(word).includes(needle)) ? 2 : null
  }
  const hits: { hit: SettingsHit; rank: number; order: number }[] = []
  const add = (hit: SettingsHit, value: number | null) => {
    if (value !== null) hits.push({ hit, rank: value, order: hits.length })
  }
  for (const entry of visibleSettingsAreas(viewer)) {
    for (const section of entry.sections) {
      add({ key: section.key, title: section.title, where: entry.title, to: section.to ?? `${entry.path}#${sectionAnchor(section.key)}` }, rank(section))
      for (const part of section.parts ?? []) add({ key: part.key, title: part.title, where: entry.title, to: part.to }, rank(part))
    }
  }
  const groupsTitle = s.areas.groups
  const groupSections = groups.length === 0 ? [] : GROUP_SECTIONS.filter(section => section.key !== 'group-type' || context.hasGroupTypes)
  for (const section of groupSections) {
    add({
      key: section.key, title: section.title, where: `${groupsTitle} · ${s.perGroup}`,
      to: `${areaPath('groups')}#${sectionAnchor('group-list')}`,
    }, rank(section))
  }
  for (const group of groups) {
    add({ key: `group-${group.id}`, title: group.name, where: `${groupsTitle} · ${s.groupHit}`, to: groupPath(group.id) }, rank({ title: group.name, keywords: [] }))
  }
  return hits.sort((a, b) => a.rank - b.rank || a.order - b.order).map(entry => entry.hit)
}
