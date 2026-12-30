import { ACCESS_ACTION_LABELS, ACCESS_DEVICE_LABELS, ACCESS_SUBJECT_LABELS, FOLDER_LOG_LABELS, ROLE_LOG_LABELS } from './accessLog'
import { CHILD_GENDER_LABELS, PARENTS_STATUS_LABELS } from './children'
import { GENDER_LABELS } from './staffLists'

/**
 * „Datenauskunft“ (Art. 15/20 DSGVO, user decision 2026-12-14): the texts and column names of the ZIP that
 * server/services/dataExport.ts builds for one child or one employee – the readable „Übersicht.pdf“, the files under
 * „Daten“ (one JSON with everything, a CSV per area) and the stored files under „Dokumente“. Only the Träger makes it
 * (Mehr → Datenschutz & Löschen → Datenauskunft, the right retention.delete).
 */

/**
 * Whose data: a child (with its contacts), an employee (with their accounts), an account without an employee, an
 * applicant who was never hired, or a family of an Infogespräch that never became a child record.
 */
export const DATA_EXPORT_KINDS = ['child', 'employee', 'user', 'applicant', 'infoVisit'] as const
export type DataExportKind = typeof DATA_EXPORT_KINDS[number]

/** A person the Träger can choose on „Datenauskunft“ (GET /api/retention/export-people). */
export interface DataExportPerson {
  kind: DataExportKind
  id: number
  /** „Müller, Mia“ (a child), „Anna Beispiel“ (an employee), the user name (an account without employee). */
  name: string
  /** Birth date (child), facility, status: to tell people of the same name apart. */
  detail: string
}

/** The choice on „Datenauskunft“, by the radio buttons of the page. */
export interface DataExportPeople {
  children: DataExportPerson[]
  /** Employees and accounts without an employee. */
  employees: DataExportPerson[]
  /** Bewerbung, Hospitation or Praktikum never hired. */
  applicants: DataExportPerson[]
  /** Infogespräche without a child record. */
  infoVisits: DataExportPerson[]
}

/**
 * Marks on an area or a row – the Träger checks these before handing the file over (Art. 15 Abs. 4 DSGVO: the rights
 * of others; redacting is the Träger's job, the app marks only):
 * - `others`: the entry also concerns other people (an accident report naming another child, a group book text about
 *   several children, team minutes, the person's own accesses to other records …);
 * - `confidential`: kept confidential in the app (a confidential document or note, the note of a parent meeting, a
 *   contact ban);
 * - `recipients`: who opened or changed the data – the recipients of Art. 15 Abs. 1 lit. c DSGVO; names other accounts.
 */
export const DATA_EXPORT_MARKS = ['others', 'confidential', 'recipients'] as const
export type DataExportMark = typeof DATA_EXPORT_MARKS[number]

export const DATA_EXPORT_MARK_LABELS: Record<DataExportMark, string> = {
  others: 'enthält Daten anderer Personen – vor Herausgabe prüfen',
  confidential: 'vertraulich – vor Herausgabe prüfen',
  recipients: 'Empfänger und Zugriffe (Art. 15 Abs. 1 lit. c DSGVO) – nennt Konten anderer Personen',
}

/** Secrets are never exported, only whether one is set. */
export const SECRET_SET = 'gesetzt'
export const SECRET_NOT_SET = 'nicht gesetzt'

/** The folders of the ZIP. */
export const DATA_FOLDER = 'Daten'
export const DOCUMENT_FOLDER = 'Dokumente'
/** Files marked confidential go into this sub-folder of „Dokumente“, so they stand apart. */
export const CONFIDENTIAL_FOLDER = 'Vertraulich – vor Herausgabe prüfen'
export const OVERVIEW_PDF = 'Übersicht.pdf'
/** The same Übersicht as a web page, when the PDF could not be made (the browser can print it). */
export const OVERVIEW_HTML = 'Übersicht.html'
export const DATA_JSON = 'datenauskunft.json'

/**
 * Rows of one area shown in the Übersicht at most; the CSV and the JSON always hold all of them (the Übersicht says
 * how many more there are and in which file).
 */
export const OVERVIEW_MAX_ROWS = 250
/** Characters of one value shown in the Übersicht at most (long texts: JSON of protocols, form answers). */
export const OVERVIEW_MAX_TEXT = 1500

/** The kind of person, for the header. */
export const DATA_EXPORT_KIND_LABELS: Record<DataExportKind, string> = {
  child: 'Kind', employee: 'Mitarbeiter/in', user: 'Zugang ohne Mitarbeiter-Eintrag',
  applicant: 'Bewerbung, Hospitation oder Praktikum (nicht eingestellt)', infoVisit: 'Infogespräch (ohne Kinderakte)',
}

/**
 * The Hinweise at the end of the Übersicht (and in the JSON). They are part of what the person receives, so they are
 * written neutrally; what the Träger has to do before handing it over stands on the page in the app.
 */
export function dataExportHints(kind: DataExportKind): string[] {
  const childLike = kind === 'child' || kind === 'infoVisit'
  const staffLike = kind === 'employee' || kind === 'user'
  return [
    'Diese Auskunft enthält die in der App gespeicherten Daten zu der Person (Art. 15 DSGVO) und dieselben Daten maschinenlesbar im Ordner „Daten“ (Art. 20 DSGVO): eine JSON-Datei mit allem und je Bereich eine CSV-Datei (UTF-8, Semikolon, für Excel). Gespeicherte Dateien stehen im Ordner „Dokumente“. Was nicht enthalten ist, steht am Ende.',
    ...(kind === 'child'
      ? ['Die Kontaktpersonen sind Daten der Eltern bzw. der genannten Personen; sie gehören zur Kinderakte. Kontaktpersonen, die nicht sorgeberechtigt sind, sind als Daten anderer Personen markiert. Ebenso markiert sind eigene Angaben eines Elternteils (z. B. Anschrift, Geburtsdatum, Beruf) und die Bankdaten: Sie gehören nur diesem Elternteil – vor der Herausgabe an den anderen prüfen.']
      : []),
    `Ausnahme 1 – Geheimnisse: Passwörter, PINs und vergleichbare Schlüssel werden nie ausgegeben, nur „${SECRET_SET}“ oder „${SECRET_NOT_SET}“.`,
    `Ausnahme 2 – Daten anderer Personen: Einträge, die auch andere Personen betreffen, sind markiert mit „${DATA_EXPORT_MARK_LABELS.others}“. Angaben über andere Personen können zu deren Schutz geschwärzt oder weggelassen sein (Art. 15 Abs. 4 DSGVO).`,
    `Vertraulich geführte Einträge (z. B. vertrauliche Dokumente und Notizen, Notizen zu Elterngesprächen, ein Kontaktverbot) sind markiert mit „${DATA_EXPORT_MARK_LABELS.confidential}“; vertrauliche Dateien stehen im Ordner „Dokumente/${CONFIDENTIAL_FOLDER}“.`,
    `Wer die Daten geöffnet oder geändert hat (Zugriffsprotokoll, Änderungsprotokolle, „geändert von“), gehört zur Auskunft über die Empfänger (Art. 15 Abs. 1 lit. c DSGVO); diese Bereiche sind markiert mit „${DATA_EXPORT_MARK_LABELS.recipients}“. Das Zugriffsprotokoll reicht 12 Monate zurück.`,
    ...(kind === 'child'
      ? ['Gemeinsame Texte (Gruppenbuch, Protokolle der Teamsitzungen, Notizen der Einrichtung) und Texte zu anderen Kindern derselben Einrichtung (Bögen, Unfallanzeigen, Notizen, Elterngespräche) wurden nach dem Namen des Kindes durchsucht. Die Treffer können auch ein anderes Kind mit demselben Namen meinen; eine Erwähnung mit Spitznamen oder Abkürzung wird nicht gefunden.']
      : kind === 'employee'
        ? ['Gemeinsame Texte (Protokolle der Teamsitzungen, Infozeilen des Dienstplans und ihre Änderungen) wurden nach dem Namen durchsucht. Die Treffer können auch eine andere Person mit demselben Namen meinen; eine Erwähnung mit Spitznamen oder Abkürzung wird nicht gefunden.']
        : []),
    ...(childLike
      ? ['Freie Texte zum Kind (Notizen, Bögen, Bemerkungen), in denen der Name eines anderen Kindes derselben Einrichtung vorkommt, sind als Daten anderer Personen markiert. Auch das ist eine Namenssuche: Gleichlautende Wörter können zu einer Markierung führen, Spitznamen werden nicht erkannt.']
      : []),
    ...(staffLike
      ? ['Unter „Eigene Bearbeitungen“ steht, wann die Person welche Daten anderer Personen angelegt, geändert, geöffnet oder freigegeben hat – mit dem betroffenen Eintrag, aber ohne dessen Inhalt.']
      : []),
    `Die Übersicht zeigt je Bereich höchstens ${OVERVIEW_MAX_ROWS} Einträge und lange Texte gekürzt; vollständig steht alles in den Dateien im Ordner „Daten“.`,
    'Die Datei enthält besonders schützenswerte Daten. Sie sollte sicher aufbewahrt und nicht als gewöhnliche E-Mail weitergegeben werden.',
  ]
}

/** What a person is, for the choice on the page. */
export const CHILD_STATUS_LABELS = {
  active: 'aktiv', future: 'künftig', waitlist: 'Vormerkung', left: 'abgemeldet', moved: 'in andere Einrichtung verschoben',
} as const
export type ChildExportStatus = keyof typeof CHILD_STATUS_LABELS
export const EMPLOYEE_STATUS_LABELS = { active: 'aktiv', left: 'ausgeschieden', account: 'nur Zugang' } as const
export type EmployeeExportStatus = keyof typeof EMPLOYEE_STATUS_LABELS

/** The kinds of plan hints whose acknowledgement names an employee (warningList.ts), in German. */
export const WARNING_TYPE_LABELS: Record<string, string> = {
  missing_entry: 'kein Eintrag', target_gap: 'Tagessoll nicht erreicht', open_record: 'Ausstempeln vergessen', missing_record: 'keine Stempelzeit',
  break_rule: 'gesetzliche Pause nicht eingehalten', record_without_plan: 'gestempelt ohne Dienst', record_on_absence: 'gestempelt trotz Abwesenheit',
  max_hours: 'mehr als 10 Std. geplant (§ 3 ArbZG)', max_hours_recorded: 'mehr als 10 Std. gearbeitet (§ 3 ArbZG)',
  short_rest: 'Ruhezeit unter 11 Std. geplant (§ 5 ArbZG)', short_rest_recorded: 'Ruhezeit unter 11 Std. gestempelt (§ 5 ArbZG)',
  long_stretch: 'länger als 6 Std. ohne Pause (§ 4 ArbZG)', child_sick_days: 'Kinderkrankentage über dem Anspruch (§ 45 SGB V)',
  work_limit: 'Arbeitszeitgrenze überschritten', youth_birth_year: 'Jugendarbeitsschutz: nur Geburtsjahr bekannt',
  youth_birthday: 'Jugendarbeitsschutz: Geburtstag fehlt', long_absence_duty: 'Dienst trotz längerer Abwesenheit',
  training_conflict: 'Fortbildung nicht eingetragen', maternity: 'Mutterschutz (MuSchG)', youth: 'Jugendarbeitsschutz (JArbSchG)',
}

/** Minutes after midnight shown as „07:30“ (per column key; `table.key` for a key that means something else elsewhere). */
export const TIME_OF_DAY_KEYS: ReadonlySet<string> = new Set([
  'start', 'end', 'breakStart', 'breakEnd', 'arrived', 'left', 'plannedPickup', 'leftAt', 'formStart', 'visitStart', 'from', 'to',
  'offline_stamps.minutes', 'trainingBreakStart', 'trainingBreakEnd',
])
/** Minutes as a duration „38:30 Std.“. */
export const DURATION_KEYS: ReadonlySet<string> = new Set(['weeklyMinutes', 'partTimeWeeklyMinutes', 'balance_adjustments.minutes'])
/** A bitmask of weekdays (bit 0 = Monday). */
export const WORKDAY_KEYS: ReadonlySet<string> = new Set(['workdays', 'partTimeWorkdays'])
export const WEEKDAY_SHORT = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So']

/**
 * German column names, by the column's key in the schema. A key that names something else in one table has an entry
 * `table.key` (the SQL table name) that wins. tests/services/dataExport.test.ts fails for an exported column without one.
 */
export const COLUMN_LABELS: Record<string, string> = {
  id: 'Nr.', absence: 'Abwesenheit', absenceCodeId: 'Code', accidentDoctor: 'Arztbesuch', accidentReportedOn: 'an Unfallkasse gemeldet am',
  accidentUnfit: 'arbeitsunfähig', accountHolder: 'Kontoinhaber', action: 'Aktion', active: 'aktiv', actor: 'durch', actorId: 'geändert von',
  actorName: 'Wer', actorUserId: 'Konto', actualBirth: 'tatsächliche Geburt', address: 'Anschrift', admissionStatus: 'Aufnahmestatus',
  after: 'nachher', allergies: 'Allergien', announcedBy: 'angekündigt von', answeredOn: 'Antwort am', answers: 'Antworten',
  applicantVisitId: 'Bewerbung', appliedAt: 'übernommen am', arrived: 'gekommen', arrivesNextDay: 'erst ab dem Folgetag in der neuen Einrichtung',
  at: 'Zeitpunkt', audience: 'sichtbar für', authorityNotifiedOn: 'Aufsichtsbehörde benachrichtigt am', balanceFrom: 'Stundenkonto ab',
  banBooked: 'Beschäftigungsverbot eingetragen', banCheckedOn: 'Beschäftigungsverbot geprüft am', banFrom: 'Beschäftigungsverbot von',
  banNote: 'Beschäftigungsverbot Notiz', banTo: 'Beschäftigungsverbot bis', before: 'vorher', birthDate: 'Geburtsdatum',
  birthday: 'Geburtstag', birthYear: 'Geburtsjahr', breakEnd: 'Pause bis', breakMode: 'Pausen', breakStart: 'Pause von',
  breastfeedingUntil: 'Stillzeit bis', broughtBy: 'gebracht von', bundle: 'Rechte-Bündel', by: 'durch', byName: 'durch',
  calendarEventId: 'Termin', callRankHome: 'Anrufen als Nr. (Telefon privat)', callRankMobile: 'Anrufen als Nr. (Handy)',
  callRankWork: 'Anrufen als Nr. (Telefon Arbeit)', canEditChildren: 'darf Kinderakten pflegen (alt)', careTypeId: 'Betreuungsart',
  careTypeReviewSince: 'Betreuungsart zu bestätigen seit', carriedOverDays: 'übertragene Tage', certificate: '§ 72a SGB VIII',
  certificateDate: 'Datum des Zeugnisses', changedAt: 'geändert am', changedBy: 'geändert von', changedByEmployeeId: 'geändert von (Person)',
  changedByName: 'geändert von (Name)', changedByUserId: 'geändert von (Konto)', changedItemIds: 'geänderte Fragen', changes: 'Änderungen',
  checkedAt: 'geprüft am', checkedBy: 'geprüft von', childBirthDate: 'Geburtsdatum des Kindes', childFirstName: 'Vorname des Kindes',
  childId: 'Kind', childLastName: 'Nachname des Kindes', childName: 'Name des Kindes', city: 'Ort', clientId: 'Kennung am Tablet',
  clockSkewMinutes: 'Uhr des Tablets abweichend (Minuten)', closureId: 'Schließzeit', closureOnlyContract: 'vertraglicher Urlaubsanspruch',
  closureOnlyContractDays: 'eigener Urlaubsanspruch (Tage)', closureOnlyFromYear: 'Urlaub nur an Schließtagen ab',
  closureOnlyUntilYear: 'Urlaub nur an Schließtagen bis', completedOn: 'beendet am', confidential: 'vertraulich',
  confirmedAt: 'bestätigt am', consent: 'Einwilligung', consentAt: 'erfasst am', consentBy: 'erfasst von', consentDate: 'Datum der Einwilligung',
  consentsReviewSince: 'Einwilligungen zu bestätigen seit',
  consentsUpdatedAt: 'Einwilligungen geändert am', consentsUpdatedBy: 'Einwilligungen geändert von', contactBan: 'Kontaktverbot',
  contactBanNote: 'Kontaktverbot Notiz', contactsReviewSince: 'Kontakte zu bestätigen seit', contactsUpdatedAt: 'Kontakte geändert am',
  contactsUpdatedBy: 'Kontakte geändert von', content: 'Aufbau des Bogens', contractReviewSince: 'Betreuungsvertrag zu bestätigen seit',
  countsAsStaff: 'zählt zum Personal', countsOnly: 'nur Kinderzahlen', coverageRuleId: 'Pflichtdienst', createdAt: 'angelegt am',
  createdBy: 'angelegt von', createdByEmployeeId: 'angelegt von (Person)', createdByName: 'angelegt von (Name)',
  createdByUserId: 'angelegt von (Konto)', date: 'Datum', dayId: 'Anwesenheitstag', days: 'Tage', decidedAt: 'entschieden am',
  decidedBy: 'entschieden von', decisionNote: 'Begründung', decisionSeenAt: 'Entscheidung gesehen am', declinedAt: 'abgelehnt am',
  declineReason: 'Grund der Ablehnung', deletedAt: 'gelöscht am', denomination: 'Konfession', desiredStart: 'gewünschter Beginn',
  detail: 'Detail', device: 'Gerät', disability: 'Schwerbehinderung', disabilityDegree: 'Grad der Behinderung',
  disabilityEqual: 'gleichgestellt', disabilityUntil: 'Schwerbehinderung gültig bis', disabledDependent: 'mit Behinderung, auf Hilfe angewiesen',
  disease: 'Krankheit', documentDate: 'Datum des Dokuments', documentsReviewIds: 'neu einzureichende Dokumente',
  documentsReviewSince: 'Dokumente zu bestätigen seit', documentTypeId: 'Dokumentart', doneByEmployeeId: 'erledigt von (Person)',
  doneByName: 'erledigt von (Name)', doneByUserId: 'erledigt von (Konto)', doneOn: 'erledigt am', dueDate: 'bis', editedAt: 'bearbeitet am',
  editedBy: 'bearbeitet von', educatorEmployeeId: 'Erzieher/in', educatorName: 'Erzieher/in (Name)', effect: 'Wirkung', email: 'E-Mail',
  employedSince: 'beschäftigt seit', employeeChildId: 'Kind (Kind krank)', employeeId: 'Mitarbeiter/in',
  employmentBan: 'Beschäftigungsverbot', end: 'Ende', endDate: 'bis', ended: 'beendet', endedOn: 'beendet am', entryDate: 'Aufnahme am',
  entryId: 'Eintrag', entryVersion: 'Fassung', eventId: 'Termin', expectedBirth: 'voraussichtliche Geburt',
  extendedAfter: 'Schutzfrist verlängert (12 Wochen)', facilityId: 'Einrichtung', facilitySince: 'in der Einrichtung seit',
  failedLogins: 'fehlgeschlagene Anmeldungen', familyLanguage: 'Familiensprache', familyName: 'Familie', field: 'Feld', fileName: 'Dateiname', fileSha256: 'Prüfsumme (SHA-256)',
  fileSize: 'Dateigröße', fillable: 'ausfüllbares PDF', firstName: 'Vorname', fixedTermUntil: 'befristet bis', flexibleHours: 'Flexible Arbeitszeit', folder: 'Ordner',
  formDate: 'Datum', formId: 'Bogen', formParticipants: 'Teilnehmer', formStart: 'Uhrzeit', found: 'gefunden', from: 'von',
  fromChildId: 'bisherige Akte', fromDate: 'ab', fromFacility: 'übernommen aus (Einrichtung)', questionText: 'Wortlaut der Frage dort', fromFacilityId: 'bisherige Einrichtung', fromFacilityName: 'bisherige Einrichtung (Name)',
  fullCredit: 'volle Dauer angerechnet', futureSchoolContactId: 'künftige Schule', gender: 'Geschlecht', granted: 'erteilt',
  grantedAt: 'freigeschaltet am', grantedBy: 'freigeschaltet von', groupId: 'Gruppe', guidedByEmployeeId: 'geführt von',
  guidedByName: 'geführt von (Name)', healthInsurer: 'Krankenkasse', healthOfficeNotifiedOn: 'Gesundheitsamt benachrichtigt am',
  healthReviewSince: 'Gesundheit zu bestätigen seit', healthUpdatedAt: 'Gesundheit geändert am', healthUpdatedBy: 'Gesundheit geändert von',
  helpFacilityId: 'aushelfend in', homeOffice: 'Homeoffice', iban: 'IBAN', infectionBriefingDate: 'Belehrung Infektionsschutz am',
  info1: 'Info 1', info2: 'Info 2', infoMeetingDate: 'Infogespräch am', infoVisitId: 'Infogespräch', initial: 'Stand vor dem Verlauf',
  inspectedOn: 'eingesehen am', inspectionCertificate: 'Führungszeugnis (§ 72a)', inspectionCleanup: 'zu löschen (nur Einsicht)',
  inspectionTypeId: 'Pflichtdokument (nur Einsicht)', invitedOn: 'eingeladen am', isGuardian: 'sorgeberechtigt', jobKey: 'Tätigkeit',
  jobOther: 'Tätigkeit (frei)', keepCareType: 'Betreuungsart übernommen', keepConsents: 'Einwilligungen übernommen',
  keepContacts: 'Kontakte übernommen', keepDocuments: 'Dokumente übernommen', keepHealth: 'Gesundheit übernommen',
  keepKeyEducator: 'Bezugserzieher übernommen', keyEducatorId: 'Bezugserzieher/in', keyEducatorReviewSince: 'Bezugserzieher zu bestätigen seit',
  kind: 'Art', label: 'Bezeichnung', lastName: 'Nachname', left: 'gegangen', leftAt: 'gegangen um', leftOn: 'ausgeschieden/abgemeldet am',
  legacySourceVisibility: '(alt) Sichtbarkeit', legacyVisibility: '(alt) Sichtbarkeit', lockedUntil: 'gesperrt bis',
  masterUpdatedAt: 'Stammdaten geändert am', masterUpdatedBy: 'Stammdaten geändert von', mayPickUp: 'darf abholen', mealId: 'Mahlzeit',
  measlesProof: 'Masernschutz nachgewiesen', measlesProofDate: 'Masernschutz am', medications: 'Medikamente', meetingId: 'Teamsitzung',
  mentorEmployeeId: 'Mentor/in', mimeType: 'Dateityp', minutes: 'Minuten', miscarriageOn: 'Fehlgeburt am', miscarriageWaived: 'Schutz abgelehnt',
  miscarriageWeek: 'Schwangerschaftswoche', missing: 'fehlend', month: 'Monat', movedByName: 'verschoben von (Name)',
  movedByUserId: 'verschoben von', movedFrom: 'übernommen aus', mustChangePassword: 'muss Passwort ändern', name: 'Name',
  nationality: 'Staatsangehörigkeit', newContract: 'neuer Betreuungsvertrag bestätigt', noRelevantEntry: 'keine einschlägige Eintragung',
  note: 'Notiz', notes: 'Notizen', notifiedOn: 'mitgeteilt am', objectId: 'betroffener Eintrag (Nr.)', offline: 'offline erfasst',
  onsetDate: 'Beginn der Erkrankung', openedAt: 'geöffnet am', origin: 'Ort (verschlüsselt)', paidOut: 'ausgezahlt',
  parentMeetingId: 'Elterngespräch', parentsStatus: 'Eltern sind', birthPlace: 'Geburtsort', parentFromAbroad: 'Elternteil mit ausländischem Herkunftsland',
  siblingsTotal: 'Anzahl Geschwister', siblingsHere: 'Geschwister in der Kita', familyNote: 'Kommentar (Familie)', familyUpdatedAt: 'Familie geändert am',
  familyUpdatedBy: 'Familie geändert von', originCountry: 'Herkunftsland', livesWith: 'wohnhaft', registeredOn: 'angemeldet am',
  careRequest: 'Kommentar zum Betreuungswunsch', secondFamilyLanguage: 'zweite Familiensprache', cityDistrict: 'Stadtteil',
  paymentMethod: 'Zahlweg', bic: 'BIC', bankName: 'Bank', debtorNumber: 'Debitorennummer', mandateReference: 'Mandatsreferenz',
  mandateValidFrom: 'Mandat gültig ab', healthNotes: 'Gesundheitshinweise', salutation: 'Anrede', occupation: 'Beruf', participants: 'Teilnehmer', partTimeWeeklyMinutes: 'Teilzeit (Wochenstunden)',
  partTimeWorkdays: 'Teilzeit (Arbeitstage)', passwordHash: 'Passwort', payGroup: 'Entgeltgruppe', payLevel: 'Stufe', levelOneSince: 'Stufe 1 beginnt am', pdfId: 'PDF-Formular',
  healthInsurance: 'Krankenkasse', pediatricianName: 'Kinderarzt / Praxis', pediatricianPhone: 'Telefon Kinderarzt', period: 'Zeitraum', personnelNumber: 'Personalnummer',
  phone: 'Telefon', phone2: 'Telefon 2', phoneHome: 'Telefon privat', phoneMobile: 'Handy', phoneWork: 'Telefon Arbeit',
  physicianReported: 'Arzt hat gemeldet', pickedUpBy: 'abgeholt von', pickedUpConfirmedWith: 'Rücksprache mit',
  pickedUpContactId: 'abgeholt von (Kontaktperson)', pickedUpOther: 'nicht hinterlegte Person', pinFailed: 'falsche PIN-Eingaben',
  pinHash: 'Tablet-PIN', pinLockedUntil: 'PIN gesperrt bis', pinLockLevel: 'PIN-Sperrstufe', plannedEntryDate: 'geplante Aufnahme',
  plannedPickup: 'geplante Abholung', planSync: 'im Dienstplan eingetragen (technisch)', postalCode: 'PLZ', primarySchool: 'Grundschule',
  printLayout: 'Drucklayout', probationUntil: 'Probezeit bis', processId: 'BEM', protectionBooked: 'Schutzfristen eingetragen',
  protectionUntil: 'Mutterschutz bis', protocol: 'Protokoll', qualification: 'Qualifikation', questionId: 'Frage', readAt: 'gelesen am',
  readBy: 'gelesen von', readmissionAttachmentId: 'Attest', readmissionNote: 'Wiederzulassung Notiz', readmittedByName: 'Wiederzulassung durch',
  readmittedOn: 'wieder zugelassen am', readReleased: 'zum Lesen freigegeben', readReleasedAt: 'zum Lesen freigegeben am',
  reason: 'Grund', receivedAt: 'empfangen am', recognitionYearCounts: 'Anerkennungsjahr zählt als Stufe 1', recordedAt: 'vermerkt am',
  recordedBy: 'vermerkt von', recorder: 'Protokollführung', recordId: 'Zeiteintrag', reduceLeave: 'Urlaub gekürzt', relation: 'Beziehung',
  releasedAt: 'freigegeben am', releasedBy: 'freigegeben von', remark: 'Bemerkung', remindedAt: 'erinnert am', reopenedAt: 'wieder geöffnet am',
  reopenedBy: 'wieder geöffnet von', reopenReason: 'Grund für das Wiederöffnen', reportedOn: 'gemeldet am', requestId: 'Anfrage',
  requiredTypeId: 'Pflichtdokument', reviewDocumentIds: 'nicht übernommene Dokumente', riskAssessmentOn: 'Gefährdungsbeurteilung am',
  role: 'Rolle', ruleAnchor: 'Regel: gezählt ab', ruleCondition: 'Regel: Bedingung', ruleDate: 'Regel: Datum', ruleDays: 'Regel: Tage',
  ruleLabel: 'Regel', ruleVariant: 'Regel (Auswahl)', savedAt: 'gespeichert am', savedBy: 'gespeichert von', schoolDistrict: 'Schulbezirk',
  schoolStartDate: 'Schulbeginn', secondNationality: 'zweite Staatsangehörigkeit', scope: 'Bereich', shiftTemplateId: 'Dienst', shortName: 'Kürzel', signedAt: 'unterschrieben/bestätigt am',
  signedDocumentId: 'unterschriebene Kopie', signedHash: 'Prüfsumme der Unterschrift', signedVia: 'bestätigt über',
  signReturnsSeenAt: 'Rückläufer gesehen bis', singleParent: 'alleinerziehend', size: 'Größe (Bytes)', sort: 'Reihenfolge',
  sortOrder: 'Reihenfolge', source: 'Quelle', sourceAudience: 'sichtbar für (Vorlage)', sourceDocumentId: 'Dokument der Personalakte',
  sourceEmployeeId: 'aus der Personalakte von', sourceFolder: 'aus Ordner', sourceFormId: 'übernommen aus Bogen', sourceKind: 'Quelle',
  sourceTalkDate: 'übernommen aus dem Gespräch vom', sourceTemplateId: 'Vorlage', specialLeaveReason: 'Sonderurlaub Grund',
  specialLeaveText: 'Sonderurlaub Text', staffingShare: 'Anrechnung Personalschlüssel (%)', stampedAt: 'gestempelt am (Tablet-Uhr)',
  stampVia: 'stempelt über', start: 'Beginn', startDate: 'von', state: 'Stand', status: 'Status', street: 'Straße', subjectId: 'betroffene Person (Nr.)',
  subjectKind: 'betroffen', subjectLabel: 'Wessen Daten', submittedAt: 'abgegeben am', svNumber: 'Sozialversicherungsnummer',
  talkId: 'Gespräch', targetFolder: 'Zielordner', taxClass: 'Steuerklasse', taxId: 'Steuer-ID', templateId: 'Vorlage', text: 'Text',
  title: 'Titel', to: 'bis', toChildId: 'neue Akte', toFacilityId: 'neue Einrichtung', toFacilityName: 'neue Einrichtung (Name)',
  trainingUntil: 'Ausbildung/Studium bis', typeId: 'Art', typeName: 'Art (Name)', until: 'bis', updatedAt: 'geändert am',
  updatedBy: 'geändert von', updatedByName: 'geändert von (Name)', uploadedAt: 'hochgeladen am', uploadedBy: 'hochgeladen von',
  uploadedByEmployeeId: 'hochgeladen von (Person)', uploadedByName: 'hochgeladen von (Name)', uploadedByUserId: 'hochgeladen von (Konto)',
  userId: 'Konto', userName: 'durch (Name)', username: 'Benutzername', validFrom: 'gültig ab', validUntil: 'gültig bis', value: 'Antwort', variant: 'Variante',
  via: 'über', visitDate: 'Datum des Besuchs', visitId: 'Bewerbung', visitStart: 'Uhrzeit', waitlistedOn: 'vorgemerkt am', weekday: 'Wochentag',
  weeklyMinutes: 'Wochenstunden', weekStart: 'Woche ab', weekTemplateId: 'Vorlage', withdrawnAt: 'zurückgezogen am', workdays: 'Arbeitstage',
  year: 'Jahr',
  visibleToAll: 'für alle sichtbar', onTablet: 'auch am Tablet', attendanceConfirmedAt: 'Teilnahme bestätigt am',
  planTraining: 'als Fortbildung im Dienstplan', trainingFullCredit: 'Fortbildung voll angerechnet', trainingBreakStart: 'Pause der Fortbildung von',
  trainingBreakEnd: 'Pause der Fortbildung bis', acknowledgedAt: 'zur Kenntnis genommen am', acknowledgedBy: 'zur Kenntnis genommen von',
  acknowledgedByName: 'zur Kenntnis genommen von (Name)',
  // „Einarbeitungs-Checklisten“ (onboarding_…).
  checklistId: 'Einarbeitungs-Checkliste', stepId: 'Schritt', section: 'Abschnitt', hint: 'Hinweis', added: 'nur für diese Person ergänzt',
  startedAt: 'gestartet am', startedBy: 'gestartet von', startedByName: 'gestartet von (Name)', finishedAt: 'fertig oder beendet am', stopReason: 'Grund für das Beenden',
  explainerEmployeeId: 'erklärt von', declinedByName: 'nicht erklärt laut', skippedAt: 'entfällt seit', skipReason: 'Grund (entfällt)', skippedByName: 'entfällt laut',
  stepText: 'Schritt', person: 'neue Person', intro: 'Hinweis zur Nutzung', closingTalkOn: 'geplantes Abschlussgespräch', remarks: 'Anmerkungen',
  // „Anmeldung sicherer“ (users, two_factor_recovery_codes): the keys only as „gesetzt“/„nicht gesetzt“.
  sessionVersion: 'Sitzungs-Stand (Abmelden auf anderen Geräten)', sessionKeepId: 'Sitzung, die angemeldet blieb',
  codeLockLevel: 'Sperrstufe nach falschen Codes', codeFailedInRound: 'falscher Code seit der letzten Sperre',
  sessionKeepUntil: 'Sitzung blieb angemeldet bis', totpSecret: 'Zweiter Anmeldeschritt (Schlüssel der App)',
  totpPendingSecret: 'Zweiter Anmeldeschritt (Schlüssel, Einrichtung begonnen)', totpLastStep: 'zuletzt benutzter Code (Zeitschritt)',
  twoFactorSince: 'zweiter Anmeldeschritt eingerichtet am', twoFactorOptIn: 'zweiter Anmeldeschritt selbst gewählt',
  twoFactorGrace: 'Übergangsfrist für den zweiten Anmeldeschritt', codeHash: 'Wiederherstellungs-Code', usedAt: 'benutzt am',
  // Sperrvermerk (Art. 18 DSGVO) on children and employees.
  restrictedOn: 'Verarbeitung eingeschränkt seit', restrictedReason: 'Verarbeitung eingeschränkt – Grund',
  restrictedBy: 'Verarbeitung eingeschränkt von',
}

/** Labels of a key that means something else in one table (`table.key`, the SQL table name). */
export const COLUMN_LABEL_OVERRIDES: Record<string, string> = {
  'employees.name': 'Anzeigename',
  'care_fee_letters.content': 'Inhalt des Briefs (Zeitraum, Anschrift, Beträge)', 'care_fee_letters.layout': 'Kopf, Absender, Fußzeile und Ränder',
  'care_fee_letters.texts': 'Texte des Briefs', 'care_fee_letters.documentId': 'PDF-Kopie in den Dokumenten',
  'users.employeeId': 'verknüpfte Person',
  'access_log.facilityId': 'Einrichtung', 'access_log.action': 'Was',
  'child_attendance_meals.value': 'gegessen',
  'child_consent_answers.value': 'Antwort (ja/nein)',
  'child_consent_answers.changedAt': 'zuletzt geändert am (leer: vor Einführung des Verlaufs)',
  'child_consent_changes.before': 'vorher (leer: keine Angabe)', 'child_consent_changes.after': 'nachher (leer: keine Angabe)',
  'child_consent_answers.mother': 'ja gilt für Mama', 'child_consent_answers.father': 'ja gilt für Papa',
  'child_consent_changes.beforeMother': 'vorher: ja gilt für Mama', 'child_consent_changes.beforeFather': 'vorher: ja gilt für Papa',
  'child_consent_changes.afterMother': 'nachher: ja gilt für Mama', 'child_consent_changes.afterFather': 'nachher: ja gilt für Papa',
  'staff_talk_forms.role': 'Rolle des Bogens',
  'onboarding_checklists.documentId': 'PDF in der Personalakte', 'onboarding_steps.text': 'Schritt', 'onboarding_steps.kind': 'Art',
  'onboarding_checklists.mentorEmployeeId': 'Ansprechperson / Pat*in', 'onboarding_signatures.role': 'Unterschrift als',
  'onboarding_signatures.name': 'Name', 'onboarding_signatures.signedVia': 'unterschrieben über', 'onboarding_signatures.signedAt': 'unterschrieben am',
  'onboarding_log.detail': 'Grund, Name oder alter Text',
  'plan_undo_steps.label': 'Schritt', 'plan_undo_steps.scope': 'betroffene Zellen', 'plan_undo_steps.state': 'Zustand',
  'balance_adjustments.minutes': 'Stunden', 'offline_stamps.minutes': 'Uhrzeit', 'offline_stamps.action': 'Kommt/Geht',
  'parental_leaves.childId': 'Kind', 'warning_rules.kind': 'Hinweis', 'leave_requests.note': 'Bemerkung',
  'notifications.changes': 'geänderte Dienste', 'child_moves.date': 'Wechsel am',
  'child_planned_moves.date': 'Wechsel am', 'child_planned_moves.choice': 'was mitgeht (technisch)',
  'child_planned_moves.plannedByUserId': 'geplant von', 'child_planned_moves.plannedByName': 'geplant von (Name)',
  'child_planned_moves.toGroupId': 'neue Gruppe', 'child_planned_moves.failure': 'nicht geklappt oder aufgehoben, weil (technisch)',
  'child_planned_moves.failedOn': 'nicht geklappt am (aufgehoben: Austritt am bzw. Vormerkung seit)', 'team_meeting_participants.name': 'Name (damals)',
  'employee_emergency_consent_log.date': 'Datum der Erklärung',
  'calendar_events.visibility': 'sichtbar für', 'calendar_events.requirementTypeId': 'Pflichttermin (Art)',
  'release_snapshots.data': 'gespeicherter Plan (nur die eigene Spalte und die eigenen Dienste)',
  'warning_acks.key': 'Hinweis (Schlüssel)', 'warning_acks.signature': 'Stand des Hinweises', 'cash_log.boxId': 'Kasse',
}

/** German words for stored keys (`table.key`; `*.key` for every table). */
export const VALUE_LABELS: Record<string, Record<string, string>> = {
  'entries.kind': { shift: 'Dienst', special: 'Sonderdienst', code: 'Code (Urlaub, krank …)', break: 'Pause' },
  'week_template_entries.kind': { shift: 'Dienst', special: 'Sonderdienst', code: 'Code (Urlaub, krank …)', break: 'Pause' },
  'time_records.source': { self: 'selbst gestempelt', terminal: 'am Tablet', admin: 'von Leitung/Träger eingetragen' },
  'offline_stamps.action': { in: 'Kommt', out: 'Geht' },
  'offline_stamps.status': { recorded: 'übernommen', review: 'zu prüfen', rejected: 'nicht übernommen' },
  'leave_requests.status': { open: 'offen', approved: 'genehmigt', rejected: 'abgelehnt', withdrawn: 'zurückgezogen' },
  'leave_requests.kind': { vacation: 'Urlaub', overtime_off: 'Überstundenfrei', training: 'Fortbildung', school: 'Schule' },
  'child_attendance_days.absence': { sick: 'krank', vacation: 'Urlaub', excused: 'entschuldigt' },
  'children.admissionStatus': { waitlist: 'Vormerkung', contract: 'mit Vertrag' },
  'children.gender': CHILD_GENDER_LABELS,
  'children.parentsStatus': PARENTS_STATUS_LABELS,
  'child_ifsg_cases.kind': { sick: 'erkrankt oder Verdacht', carrier: 'Ausscheider', household: 'Erkrankung in der Wohngemeinschaft' },
  '*.kind@forms': { staff: 'Mitarbeitergespräch', child: 'Bogen', team: 'Teamsitzung', accident: 'Unfallanzeige', info: 'Infogespräch', applicant: 'Bewerbung' },
  'forms.state': { draft: 'Entwurf', released: 'freigegeben', submitted: 'abgegeben' },
  'team_meetings.state': { draft: 'Entwurf', released: 'freigegeben' },
  'employee_documents.folder': FOLDER_LOG_LABELS,
  'required_inspection_log.folder': FOLDER_LOG_LABELS,
  'sign_requests.sourceFolder': FOLDER_LOG_LABELS,
  'sign_requests.targetFolder': FOLDER_LOG_LABELS,
  'sign_requests.sourceKind': { template: 'Vorlage', document: 'Dokument der Personalakte' },
  'bem_processes.status': { invited: 'eingeladen', accepted: 'zugestimmt', declined: 'abgelehnt', no_answer: 'keine Antwort', completed: 'abgeschlossen' },
  'bem_steps.kind': { meeting: 'Gespräch', measure: 'Maßnahme', note: 'Notiz' },
  'bem_steps.status': { planned: 'geplant', done: 'erledigt', dropped: 'verworfen' },
  'maternity_cases.employmentBan': { none: 'keins', partial: 'teilweise', full: 'vollständig' },
  'long_absences.reason': { sick: 'Langzeitkrank', rehab: 'Kur/Reha', other: 'Sonstiges' },
  'sign_request_recipients.status': { open: 'offen', signed: 'unterschrieben', declined: 'abgelehnt', withdrawn: 'zurückgezogen' },
  'onboarding_checklists.status': { running: 'läuft', done: 'fertig', stopped: 'beendet' },
  'onboarding_checklists.folder': FOLDER_LOG_LABELS,
  'onboarding_steps.kind': { step: 'Schritt', confirmation: 'Bestätigung am Ende' },
  'onboarding_signatures.role': { new: 'neue Person', explainer: 'hat erklärt' },
  'onboarding_signatures.signedVia': { account: 'eigener Zugang', tablet: 'Tablet' },
  'onboarding_log.action': {
    started: 'gestartet', headChanged: 'Angaben geändert', remarksChanged: 'Anmerkungen geändert', stepAdded: 'Schritt hinzugefügt', stepChanged: 'Text eines Schritts geändert', skipped: 'entfällt', unskipped: 'entfällt nicht mehr', declined: '„habe ich nicht erklärt“',
    signatureRemoved: 'Unterschrift zurückgenommen', completed: 'fertig', pdfFiled: 'PDF abgelegt', reopened: 'wieder geöffnet', stopped: 'beendet', moved: 'mit in andere Einrichtung',
  },
  'access_log.action': ACCESS_ACTION_LABELS,
  'access_log.device': ACCESS_DEVICE_LABELS,
  'access_log.subjectKind': ACCESS_SUBJECT_LABELS,
  'users.role': ROLE_LOG_LABELS,
  'team_meeting_participants.signedVia': { account: 'eigener Zugang', tablet: 'Tablet' },
  'knowledge_confirmations.via': { account: 'eigener Zugang', tablet: 'Tablet' },
  'employees.stampVia': { both: 'Tablet und eigener Zugang', tablet: 'nur Tablet' },
  'employees.breakMode': { stamp: 'gestempelt', auto: 'automatisch abgezogen' },
  'vacation_stamp_days.kind': { returned: 'Urlaubstag zurückgegeben', acknowledged: 'zur Kenntnis genommen' },
  'employees.gender': GENDER_LABELS,
  'employees.closureOnlyContract': { tvoed: 'nach TVöD', own: 'eigener', statutory: 'gesetzlicher Mindesturlaub' },
  'change_log.field': { entry: 'Dienst', info1: 'Info 1', info2: 'Info 2' },
  'employee_emergency_contact_log.action': { added: 'hinzugefügt', changed: 'geändert', deleted: 'gelöscht', reordered: 'Reihenfolge geändert' },
  'employee_emergency_consent.source': { self: 'selbst', written: 'schriftlich' },
  'employee_emergency_consent_log.source': { self: 'selbst', written: 'schriftlich' },
  'group_book_changes.field': { week: 'Wochenthema', day: 'Tagestext' },
  'child_parent_meetings.kind': { development: 'Entwicklungsgespräch', settling_in: 'Eingewöhnungsgespräch', final: 'Abschlussgespräch', other: 'sonstiges' },
  'info_visits.status': { open: 'offen', waitlisted: 'vorgemerkt', declined: 'abgesagt' },
  'applicant_visits.kind': { bewerbung: 'Bewerbung', hospitation: 'Hospitation', praktikum: 'Praktikum' },
  'applicant_visits.status': { open: 'offen', hired: 'eingestellt', declined: 'abgesagt' },
  'staff_talk_forms.role': { self: 'Selbsteinschätzung', assessment: 'Einschätzung' },
  'user_bundle_overrides.effect': { grant: 'zusätzlich erlaubt', revoke: 'entzogen' },
  'plan_undo_steps.state': { done: 'ausgeführt', undone: 'rückgängig gemacht' },
  'calendar_events.visibility': { all: 'alle', groups: 'Gruppen', employees: 'ausgewählte Personen', leaders: 'nur Leitung' },
  'required_inspection_log.action': {
    recorded: 'vermerkt', changed: 'geändert', deleted: 'gelöscht', typeDeleted: 'Art gelöscht', moved: 'mit umgezogen', removedOnMove: 'beim Umzug entfernt',
  },
}

/** The German label of an exported column (`table` is the SQL table name). */
export function dataExportColumnLabel(table: string, key: string): string | undefined {
  return COLUMN_LABEL_OVERRIDES[`${table}.${key}`] ?? COLUMN_LABELS[key]
}

/** The German word of a stored key, or undefined when there is none. */
export function dataExportValueLabel(table: string, key: string, value: string): string | undefined {
  const labels = VALUE_LABELS[`${table}.${key}`] ?? (table === 'forms' && key === 'kind' ? VALUE_LABELS['*.kind@forms'] : undefined)
  return labels?.[value]
}

/** A file or folder name as Windows, macOS and Linux all accept it (letters incl. umlauts stay), at most `max` characters. */
export function readableFileName(text: string, max = 100): string {
  const cleaned = text
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    // Direction marks (U+202E …) would show a name reversed, hiding its real end: out.
    .replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s-]+|[.\s]+$/g, '')
  const short = cleaned.length > max ? cleaned.slice(0, max).trim() : cleaned
  return short || 'Datei'
}
