import type { AccessAction, AccessDevice, AccessSubjectKind } from '../domain/accessLog'
import type { BemMeasureStatus, BemStatus, BemStepKind } from '../domain/bem'
import type { EventVisibility } from '../domain/calendarEvents'
import type { CallPhone, CallRanks } from '../domain/callOrder'
import type { CashKind, CashSheetRow, YearMonth } from '../domain/cash'
import type {
  CareFeeCalculation, CareFeeLetterContent, CareFeeMonthMode, LetterItem, LetterLayout, LetterMargins, LetterTexts,
} from '../domain/careFees'
import type { LetterChild, LetterLine, LetterTemplateLine } from '../domain/letterTexts'
import type { OverviewColumnRef } from '../domain/childConsents'
import type { ChildPrintSection } from '../domain/childPrint'
import type { PlannedMoveDto, PlannedMoveEnd } from '../domain/childMoves'
import type { AdmissionStatus, ChildGender, ChildStatus, ParentsStatus } from '../domain/children'
import type { ClosureOnlyContract, ClosureOnlyLeave } from '../domain/closureOnlyLeave'
import type { DocumentScope } from '../domain/documentTargets'
import type { EveRule } from '../domain/eveRules'
import type { TrainingSkipReason } from '../domain/eventTraining'
import type { TemplateChoice } from '../domain/formCategories'
import type { ItemChange } from '../domain/formHistory'
import type { FormAnswers, FormContent, FormKind, FormSubject } from '../domain/forms'
import type { HolidayKey, HolidayRules } from '../domain/holidays'
import type { HygieneFrequency } from '../domain/hygiene'
import type { IfsgAnchor, IfsgDisease, IfsgKind, IfsgProof } from '../domain/ifsg'
import type { IfsgDifference, IfsgLocalDateRule, IfsgLocalRule } from '../domain/ifsgLocal'
import type { KnowledgeConfirmState, KnowledgeKind } from '../domain/knowledge'
import type { TwoFactorStatus } from '../domain/loginSecurity'
import type { RestrictionDto } from '../domain/restriction'
import type { LEAVE_REQUEST_KINDS, LeaveAccount, LeaveRange } from '../domain/leave'
import type { LongAbsenceReason, StoredLongAbsenceReason } from '../domain/longAbsence'
import type { EmploymentBanKind } from '../domain/maternity'
import type { DayMeal } from '../domain/meals'
import type { OnboardingLogAction, OnboardingSheet, OnboardingStatus, OnboardingStep, OnboardingStepKind } from '../domain/onboarding'
import type { OfflineStampReason, OfflineTabletStatus } from '../domain/offlineStamps'
import type { DayHours, OpeningHours } from '../domain/openingHours'
import type { LevelShiftHint, ParentalLeaveError, ParentalLeaveHint } from '../domain/parentalLeave'
import type { BundleArea, BundleId, BundleScope, RightsRole } from '../domain/permissionBundles'
import type { PermissionKey } from '../domain/permissions'
import type { EmployeeDocumentFolder } from '../domain/personnel'
import type { Gender, StaffListAudience, StaffListDefinition, StaffListTable } from '../domain/staffLists'
import type { DocSettings, ReminderKind } from '../domain/reminders'
import type { InspectionLogAction, RequiredAppliesTo, RequiredDocumentMode, RequiredDocumentState } from '../domain/requiredDocuments'
import type { RequirementState } from '../domain/requirements'
import type { DistrictLegendEntry, DistrictRow } from '../domain/schoolDistricts'
import type { BreakMode, StampChannel, TodayWorked } from '../domain/stamping'
import type {
  Confidence, Qualification, QuotaLine, RequirementLine, StaffingMethod, StaffingRuleSet,
} from '../domain/staffing/types'
import type { GermanState } from '../domain/states'
import type { TimeWindow } from '../domain/tablet'
import type { AudienceKey } from '../domain/audience'
import type { BreakSpan } from '../domain/time'
import type { MarkSummary } from '../domain/timeMarks'
import type { JobKey, StoredPayGroup } from '../domain/tvoed'
import type { CodeKey, CreditMode, DomainEntry, EntryKind, IsoDate, Minutes } from '../domain/types'
import type { ApplicantKind, ApplicantStatus, InfoVisitStatus } from '../domain/visits'
import type { CoverageMode, CoverageRule, DayHoursContext, Warning } from '../domain/warnings'
import type { WarningRule, WarningRuleScope } from '../domain/warningRules'

export const COLOR_KEYS = ['neutral', 'gray', 'green', 'yellow', 'blue', 'red', 'violet', 'orange'] as const
export type ColorKey = typeof COLOR_KEYS[number]

/**
 * The colours a group may have (palette keys, shown as light shades). Green, red, lime and blue tones are left out:
 * the year calendar uses them for vacation, sick days, special leave and training (Fortbildung).
 */
export const GROUP_COLORS = ['amber', 'orange', 'rose', 'fuchsia', 'violet', 'brown', 'teal', 'slate'] as const
export type GroupColor = typeof GROUP_COLORS[number]
export const isGroupColor = (value: string): value is GroupColor => (GROUP_COLORS as readonly string[]).includes(value)

/** An answer that may still be open: yes, no or not answered (null). */
export type TriState = boolean | null

/** The account roles: Träger, Leitung, Gruppenleitung, Mitarbeiter and the stamp tablet. */
export type Role = 'provider' | 'admin' | 'group_lead' | 'observer' | 'terminal'
export type ClosureMode = 'vacation' | 'closure_day'
export type NoteField = 'info1' | 'info2'
export type ChangeField = 'entry' | NoteField
/** 'clear_duties': „Nur Dienste löschen“ – only the duties go (isClearableDuty), absences and appointments stay. */
export type ApplyMode = 'replace' | 'add' | 'clear' | 'clear_duties'

/**
 * The answer to writing plan cells (POST /api/entries). `skippedAbsent`: „Krank melden“ without the sick days right left
 * days alone that were already „abwesend“ (which ones and why is not told; they look alike in the plan anyway).
 * `deleted`: how many duties „Nur Dienste löschen“ removed (only with that mode).
 */
export interface ApplyEntriesResultDto {
  skippedAbsent: boolean
  deleted?: number
}

/**
 * What a step of „Rückgängig“ / „Wiederholen“ in the Dienstplan did (server/services/planUndo.ts), for the button's
 * tooltip: plan cells ('cells': one with the person's name and day, several counted), an Info field of a day, a week
 * template or Tagesvorlage inserted, a helper added or removed.
 */
export type PlanUndoLabel =
  | { kind: 'cells'; count: number; name: string | null; date: IsoDate | null }
  | { kind: 'note'; field: NoteField; date: IsoDate }
  | { kind: 'week_template'; name: string; weekStart: IsoDate }
  | { kind: 'day_template'; name: string; date: IsoDate }
  | { kind: 'helper_add' | 'helper_remove'; name: string; year: number; month: number }

/** A plan edit remembered for „Rückgängig“ (only when the plan page asked for it, PLAN_UNDO_HEADER). */
export interface PlanUndoStepDto {
  id: number
  label: PlanUndoLabel
}

/**
 * The answer of a plan edit the plan page asked to remember: its step, null when it changed nothing or when it was too
 * big to remember (`undoTooLarge`: then nothing before it can be undone either).
 */
export interface PlanUndoResultDto {
  undoStep?: PlanUndoStepDto | null
  undoTooLarge?: boolean
}

export interface SessionUser {
  id: number
  username: string
  role: Role
  employeeId: number | null
  mustChangePassword: boolean
  /**
   * The facility the user works in, resolved fresh on every request: Leitung and tablet their own, the Träger the
   * active selection, a Mitarbeiter that of the linked employee (null without one).
   */
  facilityId: number | null
  /**
   * What the account may do (shared/domain/permissions.ts), resolved on the server on every request together with the
   * facility. Never stored in the session cookie (see `SessionPayloadUser`); the browser gets it as an array beside the
   * user in the session answer only (`UserSession.permissions`, server/plugins/sessionCheck.ts).
   */
  permissions: ReadonlySet<PermissionKey>
  /**
   * The scope of every held child key of a scoped bundle ('group' = own group, 'facility'), resolved with `permissions`
   * from the same read of the rights; server only, like the permission set.
   */
  scopes: ReadonlyMap<PermissionKey, BundleScope>
  /**
   * „Anmeldung sicherer“ (shared/domain/loginSecurity.ts), resolved with the rest on every request (always set by
   * toSessionUser; optional only for users built by hand in tests): the second step's state, the last day of the
   * transition period (with 'due'), and whether the account is signed out after an hour without activity.
   */
  twoFactor?: TwoFactorStatus
  twoFactorDeadline?: IsoDate | null
  idleLogout?: boolean
  /** The account's session version (users.session_version); server only, compared with the one in the session. */
  sessionVersion?: number
  /** The session that raised the version itself and goes on (users.session_keep_id, server/lib/session.ts); server only. */
  sessionKeepId?: string | null
  /** Until when the kept session may come back with the version directly before (users.session_keep_until); server only. */
  sessionKeepUntil?: string | null
}

/**
 * The session user as the session cookie stores it and the browser gets it: without the permission set, the scopes and
 * the session version (and its kept session).
 */
export type SessionPayloadUser = Omit<SessionUser, 'permissions' | 'scopes' | 'sessionVersion' | 'sessionKeepId' | 'sessionKeepUntil'>

export interface FacilityDto {
  id: number
  name: string
  /** The state (Bundesland) whose public holidays apply. */
  state: GermanState
  /** Mariä Himmelfahrt is a holiday (effective only in Bavaria). */
  assumptionDay: boolean
  /** Höchstzahl Kinder in der Einrichtung (1–999; null = not set), set by the Träger only. */
  capacity: number | null
}

/** A group (Gruppe) of a facility. */
export interface GroupDto {
  id: number
  name: string
  sortOrder: number
  /** Number of places (null = not set). */
  capacity: number | null
  /** After-school care: a child in this group on its school start stays instead of leaving the day before. */
  forSchoolChildren: boolean
  /** Colour of the group's people in the year calendar and the leave planning (null = none). */
  color: GroupColor | null
  /** Group type (Gruppenart) of the staffing ratio, a key of the state's group types (null = not entered). */
  groupType: string | null
}

/**
 * A group for the child pages with the viewer's right in it: 'write' = own group (or no group access: every group),
 * 'read' = granted group. Groups the viewer may not see are not listed.
 */
export interface ChildGroupDto extends GroupDto { right: 'write' | 'read' }

/** A care type (Betreuungsart) of a facility: a booking time window, times in minutes since midnight. */
export interface CareTypeDto {
  id: number
  name: string
  start: Minutes
  end: Minutes
  sortOrder: number
  /** Care days per week (1–7): the child's weekly hours = (end − start) × days. */
  daysPerWeek: number
}

/** daysPerWeek left out: 5 for a new care type, unchanged on update. */
/** sortOrder is ignored (care types are listed by start, end and name). */
export type CareTypeInput = Omit<CareTypeDto, 'id' | 'daysPerWeek' | 'sortOrder'> & { daysPerWeek?: number, sortOrder?: number }

/** A document type (Dokumentart) of a facility; important/required drive the completeness view. */
export interface DocumentTypeDto {
  id: number
  name: string
  important: boolean
  required: boolean
  /** New documents of this type start out confidential. */
  confidentialDefault: boolean
  sortOrder: number
  /** The type of the care contract (Betreuungsvertrag); at most one type of a facility. */
  careContract: boolean
}

/**
 * `careContract: true` makes the type the facility's care contract type (the flag leaves the type that had it), false
 * takes the flag away; left out = unchanged (a new type does not get it).
 */
/** sortOrder is ignored (document types are listed alphabetically). */
export type DocumentTypeInput = Omit<DocumentTypeDto, 'id' | 'careContract' | 'sortOrder'> & { careContract?: boolean, sortOrder?: number }

/** Master data (Stammdaten) of a child; the dates are optional except the birth date. */
export interface ChildMasterInput {
  lastName: string
  firstName: string
  birthDate: IsoDate
  /**
   * „Geschlecht“: Mädchen or Junge, null = keine Angabe. Always in a stored record; left out when saving = the stored one
   * stays (a new child: keine Angabe).
   */
  gender?: ChildGender | null
  /**
   * Geburtsort, Staatsangehörigkeit (up to two), Konfession, Herkunftsland, „Wohnhaft“, „Angemeldet am“ and „Kommentar
   * zum Betreuungswunsch“ ('' / null = keine Angabe). In a record only for Leitung and Träger in the office
   * (children.manage, never at the tablet), otherwise the keys are absent; saving them without that is refused (403
   * forbidden). Left out when saving = the stored ones stay.
   */
  birthPlace?: string
  nationality?: string
  secondNationality?: string
  denomination?: string
  originCountry?: string
  livesWith?: string
  registeredOn?: IsoDate | null
  careRequest?: string
  /**
   * „Familiensprache“, a second one and „Stadtteil“ ('' = keine Angabe). Always in a stored record; left out when saving =
   * the stored one stays.
   */
  familyLanguage?: string
  secondFamilyLanguage?: string
  cityDistrict?: string
  address: string
  groupId: number | null
  careTypeId: number | null
  entryDate: IsoDate | null
  plannedEntryDate: IsoDate | null
  /** 'waitlist' = Vormerkung: never active, no entry date (400 waitlist_has_entry). */
  admissionStatus: AdmissionStatus
  /** Day of the Vormerkung; stored only for waitlist children (null = today on a new one). */
  waitlistedOn: IsoDate | null
  infoMeetingDate: IsoDate | null
  schoolStartDate: IsoDate | null
  primarySchool: string
  schoolDistrict: string
  /** Bezugserzieher: an employee of the child's facility who has not left; null = nobody. */
  keyEducatorId: number | null
  note: string
  /**
   * „künftige Schule“: a contact of the address book in a category of schools (the facility's or for all facilities);
   * null = none. Left out when saving = the stored one stays (a new child: none).
   */
  futureSchoolContactId?: number | null
}

/** The master data as saved for an existing child. */
export interface ChildMasterUpdateInput extends Omit<ChildMasterInput, 'schoolStartDate'> {
  /** Left out = the stored one stays; only Träger and Leitung may send another one (403 school_start_managers_only). */
  schoolStartDate?: IsoDate | null
  /**
   * The group the form was loaded with. Only a `groupId` other than this one is a direct group change; with the same
   * one the stored group stays as it is, so a form that was open while a planned change was applied does not undo it.
   * The route requires it; left out (services called directly), the stored group is the base.
   */
  baseGroupId?: number | null
}

/** The section „Familie“; null / '' = keine Angabe. Only information: custody and pick-up stay with the Bezugspersonen. */
export interface ChildFamilyInput {
  /** „Eltern sind“. */
  parentsStatus: ParentsStatus | null
  siblingsTotal: number | null
  /** How many of the siblings are in the Kita. */
  siblingsHere: number | null
  /** „Mindestens ein Elternteil mit ausländischem Herkunftsland“. */
  parentFromAbroad: TriState
  familyNote: string
}
export interface ChildFamilyDto extends ChildFamilyInput { stamp: SectionStamp }

/** „Bankdaten“ of a child (children.bank, never at the tablet); '' / null = not entered. Never part of the record. */
export interface ChildBankInput {
  /** „Zahlweg“, free text. */
  paymentMethod: string
  accountHolder: string
  iban: string
  bic: string
  bankName: string
  debtorNumber: string
  mandateReference: string
  mandateValidFrom: IsoDate | null
}
/** GET /api/children/:id/bank: the IBAN only masked; in full by /bank/iban, which is logged every time. */
export interface ChildBankDto extends Omit<ChildBankInput, 'iban'> { ibanMasked: string; stamp: SectionStamp }

export interface ChildHealthInput {
  measlesProof: TriState
  measlesProofDate: IsoDate | null
  infectionBriefingDate: IsoDate | null
  allergies: string
  /** „Gesundheitshinweise“ ('' = none): shown wherever the allergies are. */
  healthNotes: string
  /** „Kinderarzt / Praxis“ and „Telefon Kinderarzt“ ('' = not recorded). */
  pediatricianName: string
  pediatricianPhone: string
  /** „Krankenkasse“ ('' = not recorded). */
  healthInsurance: string
  /** „Medikamente“: what the staff may give (name, dose, when), free text. */
  medications: string
}

/**
 * Saving the health section: the Gesundheitshinweise, the Kinderarzt, the Krankenkasse and the medications may be left
 * out (a page loaded before they existed); a left-out field keeps its stored value.
 */
type LaterHealthField = 'healthNotes' | 'pediatricianName' | 'pediatricianPhone' | 'healthInsurance' | 'medications'
export type ChildHealthSaveInput = Omit<ChildHealthInput, LaterHealthField> & Partial<Pick<ChildHealthInput, LaterHealthField>>

/**
 * A consent question of the facility (Einwilligungen & Erlaubnisse, Einstellungen → Kinder): the full `text`, the
 * `short` column head of the overview and its free `area`. A hidden one is no longer asked; its answers stay.
 * `builtinKey`: one of the questions that were fixed fields before (shared/domain/childConsents.ts), else null.
 * `parentsChoice` („Mama / Papa auswählen“): behind a „ja“ the record ticks for whom of the parents it is given.
 */
export interface ConsentQuestionDto {
  id: number
  text: string
  short: string
  area: string
  sortOrder: number
  hidden: boolean
  builtinKey: string | null
  parentsChoice: boolean
}

/** In the settings: with the number of children who answered it (a question with answers cannot be deleted). */
export interface ConsentQuestionSettingsDto extends ConsentQuestionDto {
  answerCount: number
  /**
   * A child has answered it (now or in the history): its text can no longer be changed (409 consent_question_text_locked)
   * nor the question deleted – a new wording is a new question, the old one is hidden.
   */
  answered: boolean
}

/**
 * A new or changed question; `hidden` left out = shown (a new one) or as it is (a change); `parentsChoice` left out =
 * off (a new one) or as it is (a change).
 */
export interface ConsentQuestionInput {
  text: string
  short: string
  area: string
  hidden?: boolean
  parentsChoice?: boolean
}

/** A child's answers by question id: ja (true) or nein (false); a question without entry has keine Angabe. */
export type ConsentAnswers = Record<number, boolean>

/** For whom of the parents a ja is given: „Mama“ (`mother`), „Papa“ (`father`), both or neither. */
export interface ConsentParents {
  mother: boolean
  father: boolean
}

/**
 * The stored Mama / Papa of a child's answers by question id: only answers with at least one ticked (a ja). Also while
 * the question's switch is off – whoever shows them checks `parentsChoice` (shared/domain/childConsents.ts
 * `shownParents`).
 */
export type ConsentAnswerParents = Record<number, ConsentParents>

/**
 * One answer as saved from the record: null = keine Angabe. `mother` / `father` (a question with `parentsChoice`,
 * value ja): for whom of the parents; left out = as stored (none for a new ja). With nein or keine Angabe both are
 * cleared; with the switch off they are ignored and the stored ones stay.
 */
export interface ConsentAnswerInput {
  questionId: number
  value: TriState
  mother?: boolean
  father?: boolean
}

/**
 * When and by whom a stored answer was last set („seit TT.MM.JJJJ (Name)“); `at` null: set before the history began
 * („vor Einführung des Verlaufs erfasst“), no date is invented. `by`: the account's name as it was then.
 */
export interface ConsentSinceDto {
  at: string | null
  by: string | null
}

/**
 * One change of a child's consent answer (Verlauf): the value before and after (null = keine Angabe), the question's
 * text, when and by whom; `fromFacility` names the facility it was made in before the child moved („übernommen aus …“).
 * `beforeParents` / `afterParents`: for whom of the parents the ja was given then (neither for a change before 0184).
 */
export interface ConsentChangeDto {
  id: number
  questionId: number
  questionText: string
  before: TriState
  after: TriState
  beforeParents: ConsentParents
  afterParents: ConsentParents
  changedAt: string
  changedByName: string
  fromFacility: string | null
}

/** A tab of the children overview with its columns in order (consent questions of the facility and fixed fields). */
export interface OverviewSheetDto {
  id: number
  name: string
  sortOrder: number
  columns: OverviewColumnRef[]
}

export interface OverviewSheetInput {
  name: string
  columns: OverviewColumnRef[]
}

/** A contact person (Bezugsperson) of a child. */
/**
 * What only Leitung and Träger see of a Bezugsperson in the office (children.manage, never at the tablet): for everyone
 * else the keys are absent, and saving them is refused (403 forbidden). '' / null = keine Angabe.
 */
export interface ChildContactDetails {
  salutation: string
  title: string
  /** The person's own address; '' = not recorded. */
  address: string
  birthDate: IsoDate | null
  denomination: string
  nationality: string
  occupation: string
}

/** The details and the „Anrufen als Nr.“ of the phones left out when saving = the stored ones stay. */
export interface ChildContactInput extends Partial<ChildContactDetails>, Partial<CallRanks> {
  name: string
  relation: string
  phoneHome: string
  phoneMobile: string
  phoneWork: string
  /** '' = not recorded; left out when saving = the stored one stays. */
  email?: string
  isGuardian: boolean
  mayPickUp: boolean
  contactBan: boolean
  contactBanNote: string
  note: string
}

export type ChildContactDto = ChildContactInput & CallRanks & { id: number; email: string }

/** The kinds of a parent meeting (Elterngespräch). */
export const MEETING_KINDS = ['development', 'settling_in', 'final', 'other'] as const
export type MeetingKind = typeof MEETING_KINDS[number]

/** A parent meeting as entered: `start` and `end` are minutes of the day; `note` only from Leitung and Träger. */
export interface ParentMeetingInput {
  date: IsoDate
  start: Minutes
  end: Minutes | null
  kind: MeetingKind
  participants: string
  /** Confidential; only Leitung and Träger send it. Left out on a change, the stored note stays. */
  note?: string
}

/** A parent meeting in a child's record. */
export interface ParentMeetingDto {
  id: number
  date: IsoDate
  start: Minutes
  end: Minutes | null
  kind: MeetingKind
  participants: string
  /** Confidential: only Leitung and Träger get the field; for everyone else it is absent. */
  note?: string
  /** It lies ahead: a later day (Berlin), or today with a start later than now. */
  planned: boolean
  createdByName: string
  createdAt: string
  updatedByName: string | null
  updatedAt: string | null
  /**
   * The observation filled for this meeting (at most one, a Bogen or a PDF): `formId` the Bogen („Bogen öffnen“),
   * `pdfId` the PDF observation („PDF öffnen“); both null = none yet.
   */
  formId: number | null
  pdfId: number | null
}

/** A note in a child's record as entered or changed (the text is trimmed by the server, 1–2000 characters). */
export interface ChildNoteInput {
  date: IsoDate
  text: string
  /**
   * The educator (an active employee of the facility); null = none; 'keep' (on a change only) = the stored educator as
   * it is, with the saved name: for a note whose educator was deleted, so a change of the text keeps the name.
   */
  educatorEmployeeId: number | 'keep' | null
  /**
   * „vertraulich“: only its author, Leitung, Träger and holders of „Vertrauliches öffnen“ read it. Left out: false for a
   * new note, unchanged on a change.
   */
  confidential?: boolean
}

/** A note in a child's record (section „Notizen“). */
export interface ChildNoteDto {
  id: number
  date: IsoDate
  text: string
  educatorEmployeeId: number | null
  /** The educator's name: the employee's current one, the name saved with the note once the employee is deleted. */
  educatorName: string
  createdByName: string
  createdAt: string
  updatedByName: string | null
  updatedAt: string | null
  /**
   * Whether the viewer may change and delete it: its author, Leitung and Träger, where they write notes (as the
   * attendance: not in a group they only read, not in an archived record).
   */
  canEdit: boolean
  /** „vertraulich“: listed only for its author, Leitung, Träger and holders of „Vertrauliches öffnen“. */
  confidential: boolean
}

/** Who changed a section of the record last and when (ISO timestamp); both null while untouched. */
export interface SectionStamp {
  updatedAt: string | null
  updatedBy: string | null
}

export interface ChildListItemDto {
  id: number
  lastName: string
  firstName: string
  birthDate: IsoDate
  age: { years: number; months: number }
  groupId: number | null
  careTypeName: string | null
  keyEducatorId: number | null
  keyEducatorName: string | null
  entryDate: IsoDate | null
  plannedEntryDate: IsoDate | null
  hasAllergies: boolean
  hasHealthNotes: boolean
  hasMedications: boolean
  contactBans: { name: string; note: string }[]
}

/** A child on the waitlist or with a contract that has not started yet. */
export interface PlannedChildDto {
  id: number
  lastName: string
  firstName: string
  birthDate: IsoDate
  /** Entry date, else planned entry date. */
  plannedStart: IsoDate | null
  groupId: number | null
  careTypeName: string | null
  /** The number to call first, never one of a person with a contact ban (see `firstCallNumber`); '' when there is none. */
  phone: string
  note: string
  waitlistedOn: IsoDate | null
}

export interface PlannedChildrenDto {
  waitlist: PlannedChildDto[]
  contracted: PlannedChildDto[]
}

/** A child on the tab „Bezugserzieher“ (Kinder → Kinder). */
export interface KeyEducatorChildDto {
  id: number
  lastName: string
  firstName: string
  birthDate: IsoDate
  /** The child's group – for a child still to come the promised or wished-for one; null = none. */
  groupId: number | null
  groupName: string | null
  /** „Aktuell“: today's age; null for a child still to come. */
  age: { years: number; months: number } | null
  /** „Kommen dazu“: the start (entry date, else planned entry date); null = no date yet (and for current children). */
  start: IsoDate | null
  /** A Vormerkung (waitlist child, no contract yet). */
  waitlist: boolean
}

/** „Aktuell“ (entered, not left; oldest first) and „Kommen dazu“ (contract children still to come and Vormerkungen; by start, undated last). */
export interface KeyEducatorChildrenDto {
  current: KeyEducatorChildDto[]
  upcoming: KeyEducatorChildDto[]
}

/** One Bezugserzieher with the assigned children the viewer sees. */
export interface KeyEducatorBlockDto extends KeyEducatorChildrenDto {
  employeeId: number
  name: string
  /** The person's home group; null = none. */
  groupName: string | null
}

/**
 * The tab „Bezugserzieher“: every Bezugserzieher of the facility with at least one child the viewer sees (in the order
 * of the employee list), then the children without one and those whose Bezugserzieher left or changed facility.
 * `groups`: the groups of the children listed (the group filter), in the facility's order.
 */
export interface KeyEducatorsDto {
  educators: KeyEducatorBlockDto[]
  without: KeyEducatorChildrenDto
  gone: KeyEducatorChildrenDto
  groups: { id: number; name: string }[]
}

/**
 * The school cutoff of a facility: the last birthday that still belongs to the school year. A child born on or before
 * `cutoffDay`.`cutoffMonth`, `ageYears` years before, starts school on the next 1 September (schoolStart.ts).
 */
export interface SchoolSettingsDto {
  cutoffMonth: number
  cutoffDay: number
  ageYears: number
  /**
   * The daily run deregisters the facility's school children to the day before their school start. Switched off again
   * by the server when the cutoff or a group's flag "for school children" changes.
   */
  autoLeave: boolean
  /** The cutoff the school law of the facility's state names (a suggestion; the stored cutoff may differ). */
  stateCutoff: SchoolCutoffInput
}

/** The cutoff alone, as the Träger stores it. */
export type SchoolCutoffInput = { cutoffMonth: number; cutoffDay: number; ageYears: number }

/** A facility's tablet settings: when it locks the child records again and what it shows staff and helpers beyond the current children. */
export interface TabletSettingsDto {
  /** Whole minutes without use until the tablet locks again (1–30). */
  lockMinutes: number
  /** Show waitlisted children (Vormerkungen) at the tablet. */
  showWaitlist: boolean
  /** Show children whose contract has not started yet at the tablet. */
  showFutureContracts: boolean
  /** Time windows „Keine automatische Sperre“ (at most 6, by start; on every day the facility is open). */
  noLockWindows: TimeWindow[]
}

/** How a facility's time tracking marks late arrivals and early leaving for the Leitung (never shown to staff). */
export interface TimeMarkSettingsDto {
  /** "Kulanz": only a delay / early leaving of more than this many whole minutes is marked (0–60). */
  toleranceMinutes: number
  /** Whether leaving earlier than planned is marked at all (late arrivals always are). */
  markEarlyLeave: boolean
}

/** The facility's reminder settings: documentation for children without group, lead times, and each group's documentation. */
export interface ReminderSettingsDto {
  noGroupDoc: DocSettings
  /**
   * „gilt seit“ of `noGroupDoc`: the day it was switched on or its mode last changed (null while off), or in interval
   * mode the start („Beginn“) the Leitung set; without a done date the due day is counted from no earlier than this day.
   */
  noGroupDocSince: IsoDate | null
  /** Days before a child's birthday (0–30). */
  birthdayLeadDays: number
  /** Days before a staff birthday (0–30). */
  staffBirthdayLeadDays: number
  /** Weeks before a child leaves (0–12). */
  leavingLeadWeeks: number
  /** The facility's groups in their order, each with its „gilt seit“ (as `noGroupDocSince`). */
  groups: { groupId: number; name: string; doc: DocSettings; docSince: IsoDate | null }[]
}

/**
 * A documentation setting as sent: in interval mode an optional start („Beginn“, any valid day) stored as „gilt seit“;
 * without it (and in birthday mode) the server sets „gilt seit“ itself.
 */
export type DocSettingsInput = DocSettings & { docSince?: IsoDate }

/** What the Leitung or Träger sets for the facility (the groups are set one by one). */
export type ReminderSettingsInput = Omit<ReminderSettingsDto, 'groups' | 'noGroupDocSince' | 'noGroupDoc'> & { noGroupDoc: DocSettingsInput }

/** An entry of the box „Erinnerungen“ on the children page. */
export interface ReminderDto {
  kind: ReminderKind
  /** The day it is about: the documentation's due day, the birthday, the last day before leaving; retention: today. */
  date: IsoDate
  /** Overdue only for a documentation. */
  state: 'upcoming' | 'today' | 'overdue'
  /** The child's first and last name, or the employee's name; empty for retention. */
  name: string
  /** null for a staff birthday and for retention. */
  childId: number | null
  /** For a child's birthday: the age the child turns; null otherwise. */
  age: number | null
  /** The child's key educator is the person looking at the box. */
  ownChild: boolean
  /** The documentation can be marked done (always true for a listed documentation, false for the other kinds). */
  canDone: boolean
  /** For a parent meeting: its start (minutes of the day); null otherwise. */
  time: Minutes | null
  /** For a parent meeting: its kind; null otherwise. */
  meetingKind: MeetingKind | null
  /** For retention (Träger only): how many entries of the page „Löschfristen“ may be deleted now, all facilities; null otherwise. */
  count: number | null
  /** For a Mutterschutz case (Leitung/Träger with employees.sickness): the employee, the case and what is still to do. */
  maternity?: { employeeId: number; caseId: number; task: MaternityTask }
  /** For a § 34 IfSG case whose health office notification is due: the case, the disease's name and the child's group. */
  ifsg?: { caseId: number; diseaseName: string; groupName: string; healthOffice: { name: string; phone: string } }
  /** For an offline stamp on the review list (Leitung/Träger): the entry, the person, Kommt/Geht and why. */
  offlineStamp?: { id: number; employeeId: number; action: StampAction; reason: OfflineStampReason }
  /** For a cluster (§ 34 Abs. 6 Satz 2): the disease, how many children and the days of the window. */
  ifsgCluster?: { disease: string; diseaseName: string; count: number; from: IsoDate; to: IsoDate }
  /** For a BEM to offer (Leitung/Träger with employees.sickness): the employee, the sick working days and the limit. */
  bem?: {
    employeeId: number; days: number; limit: number
    /** `offer`: a BEM to offer; `notSent`: started 7 days ago, invitation not sent yet; `answerDue`: the answer date has passed. */
    stage: 'offer' | 'notSent' | 'answerDue'
  }
  /** For a Probezeit ending soon (whoever sees the contract data): the employee; `date` is the last day of the probation. */
  probation?: { employeeId: number }
  /** For a return from Elternzeit (whoever sees the contract data): the employee; `date` is the first working day after it. */
  parentalLeave?: { employeeId: number; toPartTime: boolean }
  /** For a return from a long absence (employees.sickness): the employee; `date` is the first working day after it (no reason). */
  longAbsence?: { employeeId: number }
  /**
   * For a planned move that did not work (Träger): where to, the facility the child is in (null = the active one; then
   * `childId` links to the record) and the error code of the last try; `date` is the planned day. `ended`: the move
   * is off for `reason`; `day` is the leaving day, or when the child became a Vormerkung; `dismissId` is the child whose
   * notice „Erledigt“ removes.
   */
  plannedMove?: {
    toFacility: string; fromFacility: string | null; failure: string
    ended: { reason: PlannedMoveEnd; day: IsoDate; dismissId: number } | null
  }
}

/** The record's „Entwicklungsdokumentation“. */
export interface DevelopmentDocDto {
  /** The latest „Erledigt“, with the stored name of whoever marked it. */
  lastDone: { id: number; date: IsoDate; name: string } | null
  /** When it is due next under the setting of the child's group today; null with the setting off or for a child not active. */
  nextDue: IsoDate | null
  /** The viewer may take the latest „Erledigt“ back: Leitung/Träger any time, others on its day in their own group. */
  canUndo: boolean
  /** The viewer may mark it done: an active child of a group they may write in. */
  canDone: boolean
}

/** A child the automatic leaving deregisters (when it is switched on, and in its daily run): its leaving day is the day before its school start. */
export interface SchoolLeaverDto {
  id: number
  name: string
  schoolStart: IsoDate
  leftOn: IsoDate
  /** The day from which the record may be deleted once the child is deregistered: the leaving day plus the retention period. */
  purgeOn: IsoDate
}

/** A child of the list "Schulkinder zum 1.9.": its school start is the coming 1 September, or reached without a leaving day. */
export interface UpcomingSchoolChildDto {
  id: number
  name: string
  /** The group the child is in today. */
  groupId: number | null
  schoolStart: IsoDate
  /**
   * The leaving day „abmelden“ enters: the day before the school start; null when the record's first day (entry day, or the
   * move day of a record moved in) is later – then the day is chosen in the record.
   */
  leaveOn: IsoDate | null
  /**
   * The group for school children that makes the child stay: the one it is in on its school start, else the first one
   * it changes into afterwards (planned or applied); null = none, so its stay ends the day before the school start.
   */
  pendingSchoolGroup: string | null
  /** The „künftige Schule“ from the child's record (organisation and city), null = none chosen. */
  futureSchool: string | null
  /** That school no longer is for the facility (its „Gilt für“ changed): it stays, with a hint. */
  futureSchoolOutOfScope: boolean
  /** The school district by the facility's street list (null: no list, or no address). */
  schoolDistrict: SchoolDistrictMatchDto | null
  /** The day the child is planned to move to another facility (in the office only); left out without one. */
  movesOn?: IsoDate
  /** A move to another facility is planned (also told at the tablet); it stays when the child leaves. Left out without one. */
  movesAway?: true
}

/** A child named in an occupancy cell, with the borders of the stay counted there (to null = open). */
export interface OccupancyNameDto {
  /** null = a child planned to move here: its record is still in the other facility. */
  id: number | null
  name: string
  from: IsoDate
  to: IsoDate | null
  /** Only for a child planned to move here: the facility it comes from; empty (as the name) at the tablet. */
  comesFrom?: string
}

export interface OccupancyCellDto {
  /** Children who were already there before the month. */
  present: OccupancyNameDto[]
  /** Children whose stay starts in the month (shown in brackets). */
  fresh: OccupancyNameDto[]
  red: boolean
  /** Number of children above the capacity (0 = at or below it). */
  over: number
  /** The group's age limits exceeded in the month, in the rules' order (always empty for the total and „ohne Gruppe“). */
  ageViolations: AgeLimitCountDto[]
}

/** An age limit of a group: „von `fromYears` bis unter `toYears` Jahren: höchstens `maxChildren` Kinder“. */
export interface AgeLimitRuleDto {
  fromYears: number
  toYears: number
  maxChildren: number
}

/** An age limit with the children of its range in a month (`count`, more than `maxChildren` when exceeded). */
export interface AgeLimitCountDto extends AgeLimitRuleDto {
  count: number
}

/**
 * An age limit of a group exceeded from `year`/`month` on (the first such month of the coming twelve), with the
 * children in its range then: the hint on the Kinder page and after a save (the save happened anyway).
 */
export interface AgeLimitWarningDto extends AgeLimitCountDto {
  groupId: number
  groupName: string
  year: number
  month: number
}

export interface OccupancyRowDto {
  /** null = the row for children without a group (the client labels it; its name is empty). */
  groupId: number | null
  name: string
  capacity: number | null
  /** One cell per month of `months`. */
  cells: OccupancyCellDto[]
}

/**
 * A hint after a save that put a child into a group or the facility: from `year`/`month` on (the first month over) the
 * group or the facility has more children than its Höchstzahl Kinder, at most `count`. The save happened anyway.
 */
export interface CapacityWarningDto {
  kind: 'group' | 'facility'
  /** The group's or the facility's name. */
  name: string
  count: number
  capacity: number
  year: number
  month: number
}

/** The occupancy of a Kita year (September to August) by group and month. */
export interface OccupancyDto {
  year: number
  label: string
  months: { year: number; month: number }[]
  rows: OccupancyRowDto[]
  /**
   * The facility's Höchstzahl Kinder when the Träger set one (`fromFacility`), else the places of the groups together,
   * which are null unless every group has some.
   */
  total: { capacity: number | null; fromFacility: boolean; cells: OccupancyCellDto[] }
  /** Contract children without a start date; they are not counted. */
  undated: { id: number; name: string }[]
  /**
   * Contract children whose stay ends before it starts (left or school start before the contract start); not counted.
   * A child that a group for school children makes stay has an open stay and is not one of them.
   */
  inconsistent: { id: number; name: string }[]
}

/** The sections of a child's record a group change can leave unconfirmed: one "keep" choice each. */
export const KEEP_SECTIONS = ['contacts', 'health', 'consents', 'documents', 'careType', 'keyEducator'] as const
export type KeepSection = (typeof KEEP_SECTIONS)[number]

/**
 * Everything of a child's record that can be marked "not confirmed" after a group change: the sections that were not
 * kept and, only after a change into a group for school children, the further care contract.
 */
export const REVIEW_SECTIONS = [...KEEP_SECTIONS, 'contract'] as const
export type ReviewSection = (typeof REVIEW_SECTIONS)[number]

/** A group change of a child from `date` on; `keep[section] === false` = the section must be confirmed again after it. */
export interface GroupChangeInput {
  groupId: number
  date: IsoDate
  keep: Record<KeepSection, boolean>
  /**
   * With `keep.documents` false: the child's documents not taken over, chosen per category (each is to be submitted
   * again); left out = the whole section (every required type). Ids of other children are ignored; none of the child's
   * = everything taken over.
   */
  reviewDocumentIds?: number[]
  /**
   * "A further care contract has been concluded": required (true) for a change into a group for school children, whose
   * day is the start of that contract; without a meaning for every other group.
   */
  newContract?: boolean
}

/** A planned group change that is not applied yet. */
export interface GroupChangeDto {
  id: number
  groupId: number
  groupName: string
  date: IsoDate
  keep: Record<KeepSection, boolean>
  /** With `keep.documents` false: the documents not taken over; null = the whole section (or everything kept). */
  reviewDocumentIds: number[] | null
  /** The change was planned into a group for school children, with the further care contract confirmed. */
  newContract: boolean
}

/** An active child with sections to confirm after a group change (the "Offen" list). */
export interface OpenChildDto {
  id: number
  name: string
  groupId: number | null
  sections: ReviewSection[]
}

export interface ChildRecordDto {
  id: number
  status: ChildStatus
  master: ChildMasterInput
  /** The planned group change that is not applied yet (at most one per child). */
  pendingGroupChange: GroupChangeDto | null
  /** The planned move to another facility (at most one); null for everyone but Leitung and Träger in the office. */
  plannedMove: PlannedMoveDto | null
  /** At the unlocked tablet, for the Leitung: some move to another facility is planned (no day, no facility). */
  plannedMoveHint: boolean
  /** The sections to confirm again after a group change, with the day since which they are (only the open ones). */
  reviews: Partial<Record<ReviewSection, IsoDate>>
  /**
   * The documents a group change did not take over that are still to be submitted again („neu einzureichen“: no
   * document of their type uploaded since); empty without such a choice (the whole-section marker names no documents).
   */
  resubmitDocumentIds: number[]
  /** The school start the facility's cutoff yields from the birth date (the manual master.schoolStartDate wins over it). */
  computedSchoolStart: IsoDate
  /** Name of master.keyEducatorId (null together with it). */
  keyEducatorName: string | null
  /** The „künftige Schule“ as shown (organisation and city; null together with master.futureSchoolContactId). */
  futureSchoolName: string | null
  /** The „künftige Schule“ no longer is for the child's facility (its „Gilt für“ changed): it stays, with a hint. */
  futureSchoolOutOfScope: boolean
  /** The school district by the facility's street list, computed from the address (null: no list, or no address). */
  districtMatch: SchoolDistrictMatchDto | null
  health: ChildHealthInput
  /**
   * The facility's questions the record shows: the visible ones and the hidden ones this child has an answer to (shown
   * read-only), in their order.
   */
  consentQuestions: ConsentQuestionDto[]
  consents: ConsentAnswers
  /** Mama / Papa of the stored answers (see `ConsentAnswerParents`). */
  consentParents: ConsentAnswerParents
  /** For every stored answer (by question id): when and by whom it was last set. */
  consentSince: Record<number, ConsentSinceDto>
  /** Every change of the child's answers, newest first (the „Verlauf“). */
  consentHistory: ConsentChangeDto[]
  contacts: ChildContactDto[]
  /** The section „Familie“; null for everyone but Leitung and Träger in the office. */
  family: ChildFamilyDto | null
  stamps: Record<'master' | 'contacts' | 'health' | 'consents', SectionStamp>
  leftOn: IsoDate | null
  /** Day the archived record is deleted automatically; null while the child has not left. */
  purgeOn: IsoDate | null
  /**
   * The record's first day in its facility (recordStart: the entry day, or the move day of a record moved in later); null
   * without an entry day. The leaving day may not lie before it (400 left_on_before_entry).
   */
  recordStart: IsoDate | null
  /** As in the archive (ArchivedChildDto): the move away that set the leaving day, if any. */
  movedTo: ArchivedChildDto['movedTo']
  /** As in the archive: moved away before the record started, shown without a leaving day. */
  movedBeforeStart: ArchivedChildDto['movedBeforeStart']
  /** Whether „Abmeldung zurücknehmen“ is offered: not while the new record of a move exists (409 child_moved_away). */
  canUnleave: boolean
  /**
   * Whether the child has accident reports: a planned child with one cannot be deleted (409 child_has_accident_reports,
   * kept 5 years), it is deregistered instead.
   */
  hasAccidentReports: boolean
  canEdit: boolean
  /** Sperrvermerk (Art. 18 DSGVO): set = only the Träger changes the record (canEdit is false for everyone else). */
  restriction: RestrictionDto | null
  /** The Träger: sets and lifts the Sperrvermerk. */
  canRestrict: boolean
  documents: ChildDocumentDto[]
  developmentDoc: DevelopmentDocDto
  /** The parent meetings, newest first (by date and start). */
  meetings: ParentMeetingDto[]
  /** Whether the viewer may enter, change and delete parent meetings (the record's write rules). */
  canEditMeetings: boolean
  /** The notes, newest date first (then the newest entered). */
  notes: ChildNoteDto[]
  /**
   * Whether the viewer may add a note: whoever writes the child's attendance (children.attendance in its group, not
   * only read access), while the child has not left.
   */
  canAddNotes: boolean
  /**
   * Whether the viewer opens confidential documents and reads confidential notes of others („Vertrauliches öffnen“,
   * children.confidential; at the tablet the unlocking person's). The upload dialog warns without it.
   */
  canOpenConfidential: boolean
  /** The educator a new note starts with: the acting person's employee when among the facility's staff, else null. */
  noteEducatorId: number | null
}

/**
 * „Kinderakte drucken“ (GET /api/children/:id/print): one child's important data for the printout, only the chosen
 * sections (the others null). Never on it: documents, parent meetings, observation forms, the dated notes – and of a
 * person with a contact ban only the warning, never their numbers.
 */
export interface ChildPrintDto {
  facilityName: string
  firstName: string
  lastName: string
  /** Always (with the name in the footer of every page, so a loose page names its child). */
  birthDate: IsoDate
  status: ChildStatus
  /** The chosen sections in the sheet's order. */
  sections: ChildPrintSection[]
  /** Always, whatever is chosen: whoever has a contact ban, with the note – shown in red at the top of the sheet. */
  contactBans: { name: string; note: string }[]
  /** For the footer: when (ISO time) and by whom (the employee's name, else the username). */
  printedAt: string
  printedBy: string
  master: ChildPrintMasterDto | null
  /** With the contacts: whom to call on which number, in this order (see `callOrder`); `phone` null = a parent without a number. */
  callList: { name: string; relation: string; phone: CallPhone | null; number: string }[] | null
  /** The contacts without a contact ban by their first place in the call list, the others after them (see `callPersons`). */
  contacts: ChildPrintContactDto[] | null
  health: ChildHealthInput | null
  /** Null also for those who do not see the section in the record. */
  family: ChildFamilyInput | null
  consents: ChildPrintConsentsDto | null
  /** „Wichtige Hinweise“: the record's „Bemerkung“ ('' = none). */
  notes: string | null
  school: ChildPrintSchoolDto | null
}

export interface ChildPrintMasterDto {
  birthDate: IsoDate
  /** Up to two. */
  familyLanguages: string[]
  /** Only for those who see them in the record (otherwise null); up to two Staatsangehörigkeiten. */
  restricted: {
    birthPlace: string; nationalities: string[]; denomination: string; originCountry: string; livesWith: string
    registeredOn: IsoDate | null; careRequest: string
  } | null
  address: string
  cityDistrict: string
  /** null = ohne Gruppe. */
  groupName: string | null
  admissionStatus: AdmissionStatus
  entryDate: IsoDate | null
  plannedEntryDate: IsoDate | null
  /** The care type with its booking window and days per week; null = none chosen. */
  careType: { name: string; start: Minutes; end: Minutes; daysPerWeek: number } | null
  keyEducatorName: string | null
}

export interface ChildPrintContactDto {
  name: string
  relation: string
  isGuardian: boolean
  mayPickUp: boolean
  /** The filled-in numbers; `position`: the place in the call list, null = not in it. */
  phones: { phone: CallPhone; number: string; position: number | null }[]
  email: string
  note: string
  /** Only for those who see them in the record (otherwise null). */
  details: ChildContactDetails | null
}

export interface ChildPrintConsentsDto {
  /**
   * The record's questions (hidden ones only with an answer), in their order; `answer` null = keine Angabe, `since` when and
   * by whom it was given (null with keine Angabe).
   */
  questions: {
    text: string; area: string; hidden: boolean; answer: boolean | null; since: ConsentSinceDto | null
    /** Mama / Papa behind a ja of a question with `parentsChoice` (null otherwise, also with neither ticked). */
    parents: ConsentParents | null
  }[]
  /** When the answers were last changed (the section's stamp). */
  updatedAt: string | null
}

export interface ChildPrintSchoolDto {
  /** The school start that counts: the one set by hand, else the one the facility's cutoff yields. */
  schoolStart: IsoDate
  schoolStartManual: boolean
  /**
   * The „künftige Schule“ (a contact of the address book): its name as the record shows it; `details` (address,
   * phone, e-mail) only when the viewer sees the contact under „Kontakte“, else null.
   */
  futureSchool: {
    name: string
    outOfScope: boolean
    details: { street: string; postalCode: string; city: string; phone: string; mobile: string; email: string } | null
  } | null
  /** „Grundschule (Notiz)“, the old free text ('' = none). */
  primarySchool: string
  /** The record's „Schulbezirk“ ('' = none). */
  schoolDistrict: string
  /** The district by the facility's street list: one (code and name), several (codes) or none found; null = no list or no address. */
  districtMatch: { status: 'match'; code: string; name: string } | { status: 'ambiguous'; codes: string[] } | { status: 'none' } | null
}

/** A document in a child's record; the file itself is fetched separately. */
export interface ChildDocumentDto {
  id: number
  typeId: number
  typeName: string
  title: string
  documentDate: IsoDate
  confidential: boolean
  mimeType: string
  size: number
  /** Username of the uploader; null if the account is gone. */
  uploadedBy: string | null
  uploadedAt: string
  /** False for a confidential document the viewer may not open (the file route answers 404). */
  canOpen: boolean
  /** A PDF that still has form fields („Weiter ausfüllen“); false when the viewer may not open it. */
  fillable: boolean
}

/**
 * A child the viewer may add documents to (not archived, not hidden from them, a group they may write in): the
 * targets of „Ausfüllen“ → „für ein Kind“.
 */
export interface ChildDocumentTargetDto {
  id: number
  firstName: string
  lastName: string
  groupName: string | null
  /** Waitlist or a contract that has not started yet. */
  planned: boolean
}

/** What the user enters about a document (the file comes with the upload). */
export interface ChildDocumentMeta {
  typeId: number
  title: string
  documentDate: IsoDate
  confidential: boolean
}

/**
 * Where a print template applies (shared/domain/documentTargets.ts): the facility the uploader works in, every facility,
 * or the facilities chosen (both the Träger's only).
 */
export type PrintTemplateScope = DocumentScope

/** The groups an item is limited to in one facility (at least one; a facility not named: all groups). */
export interface DocumentGroupTarget {
  facilityId: number
  groupIds: number[]
}

/**
 * „Gilt für“ as entered: the scope, for 'selected' the facilities (at least one), and the facilities limited to groups.
 * Changing an item: without `scope` its „Gilt für“ stays as it is.
 */
export interface DocumentTargetsInput {
  scope?: DocumentScope
  facilityIds?: number[]
  groupTargets?: DocumentGroupTarget[]
}

/** „Gilt für“ of an item for those who maintain it (and the hints in the lists for Leitung and Träger). */
export interface DocumentTargetsDto {
  scope: DocumentScope
  /** 'selected': the facilities chosen; 'facility': the own facility; 'all': none. */
  facilityIds: number[]
  facilityNames: string[]
  groupTargets: DocumentGroupTarget[]
  /** In the viewer's facility: the names of the groups it is limited to (null = all groups; [] = none left). */
  groupNames: string[] | null
}

/**
 * Saving an item of the Träger for several or all facilities (shared/domain/documentTargets.ts `spansFacilities`): also
 * create its category – and its subcategory – in the facilities of its „Gilt für“ that lack them (only the Träger, else
 * 403). Left out: it shows under „Vom Träger“ there, as before.
 */
export interface CategoryAdoptInput {
  createCategories?: boolean
}

/** Asked before saving: which facilities of the item's „Gilt für“ lack its category name (or the subcategory name). */
export interface MissingCategoriesInput {
  scope: DocumentScope
  facilityIds?: number[]
  categoryName: string
  subcategoryName?: string | null
}

/** The facilities that lack the category (or subcategory), in the usual order of the facilities. */
export interface MissingCategoriesDto {
  facilities: { id: number; name: string }[]
}

/** What „Gilt für“ offers the editor: the Träger every facility with its groups, everyone else the own facility. */
export interface DocumentTargetOptionsDto {
  /** The editor's (active) facility: a facility's own item is for it. */
  facilityId: number
  facilities: { id: number; name: string; groups: { id: number; name: string }[] }[]
}

/**
 * What the user enters about a print template (the file comes with the upload). A facility's template: one of the
 * facility's categories or subcategories they see (`categoryId`). A template for all or the chosen facilities (Träger):
 * the name of the category it shows in (each facility's own of that name, else „Vom Träger“), optionally the name of a
 * subcategory there (else directly in the category). Both: who sees it at most (`audience`) and „Gilt für“.
 */
export interface PrintTemplateMeta extends DocumentTargetsInput, CategoryAdoptInput {
  title: string
  categoryId?: number | null
  categoryName?: string | null
  subcategoryName?: string | null
  audience?: AudienceKey[] | null
}

/**
 * A category or subcategory of print templates of the facility as the viewer sees it (only those whose „Wer sieht sie?“ names
 * them, a subcategory only with its category), each category followed by its subcategories, in their order.
 */
export interface TemplateCategoryDto {
  id: number
  /** The category of a subcategory; null for a category. */
  parentId: number | null
  name: string
  audience: AudienceKey[]
  /** The facility's own PDF templates filed directly in it; while there are any it cannot be deleted. */
  templateCount: number
  /**
   * The Bögen (form templates, also stopped ones) filed directly in it, for whoever maintains the categories
   * (printTemplates.edit or formTemplates.manage; 0 for everyone else); while there are any it cannot be deleted either.
   */
  formCount: number
  /**
   * The Träger's templates for all facilities shown directly in it (by its name) that the viewer sees: they move to „Vom
   * Träger“ (from a subcategory: into its category) when it is deleted or renamed (the confirmations name them).
   */
  globalCount: number
  /**
   * The subcategories of a category the viewer does not see (e.g. the Träger's alone): while there are any, the viewer
   * cannot delete the category (0 for a subcategory).
   */
  hiddenSubcategories: number
}

/** What Leitung or Träger enter about a category; `parentId` (only when creating) makes it a subcategory of that category. */
export interface TemplateCategoryInput {
  name: string
  audience: AudienceKey[]
  parentId?: number | null
  /** The editor confirmed that Bögen in it would no longer be seen by some who fill them in (else 409 template_category_hides_forms). */
  confirmHidingForms?: boolean
}

/** A category name the facilities use (or items for all facilities carry) with the subcategory names under it. */
export interface CategoryNameDto {
  name: string
  subcategories: string[]
}

/** A blank PDF form to open and print (the file itself is served separately). */
export interface PrintTemplateDto {
  id: number
  title: string
  /**
   * The facility's category it shows in; null for a template for all facilities whose category name the facility has no
   * category of („Vom Träger“).
   */
  categoryId: number | null
  /** The name of that category (for „Vom Träger“ the name the Träger chose). */
  category: string
  /** The subcategory it shows in; null when directly in the category („Allgemein“) or under „Vom Träger“. */
  subcategoryId: number | null
  /** The name of that subcategory ('' for none; under „Vom Träger“ the name the Träger chose). */
  subcategory: string
  /** Of the Träger (for all or the chosen facilities, only the Träger changes it). */
  global: boolean
  /** For all facilities, also later ones (the Träger's; otherwise for its own facility or the facilities chosen). */
  allFacilities: boolean
  /**
   * A template for all facilities: the category name, the subcategory name ('' for none) and the audience the Träger
   * chose (null for a facility's own).
   */
  globalCategoryName: string | null
  globalSubcategoryName: string | null
  globalAudience: AudienceKey[] | null
  /** Who sees it at most (its own checkboxes; its category's apply on top, only those in both see it). */
  audience: AudienceKey[]
  size: number
  uploadedAt: string
  updatedAt: string
  /** Whether the viewer may rename, replace and delete it. */
  canEdit: boolean
  /** A PDF form with fields to fill in the app („Ausfüllen“). */
  fillable: boolean
  /**
   * Its place in its list of the facility, numbered together with the Bögen there (shared/domain/templateEntries.ts);
   * null for a template of before that was never ordered (after the placed ones, by title).
   */
  place: number | null
  /** „Gilt für“, for Leitung, Träger and whoever may change it (null for everyone else). */
  targets: DocumentTargetsDto | null
}

/** Completeness view: active children against the important document types. */
export interface DocumentOverviewDto {
  /** The important types in the facility's order. */
  types: DocumentTypeDto[]
  rows: {
    childId: number
    name: string
    groupId: number | null
    /**
     * Per important type id: the newest document, or null while there is none. `stale`: no document of the type was
     * uploaded since the group change after which it has to be handed in again - a required type while the child's
     * documents are to be confirmed, the care contract type while its further care contract is.
     */
    cells: Record<number, { documentId: number; documentDate: IsoDate; canOpen: boolean; stale: boolean } | null>
    /** A required type has no document yet, or only a stale one. */
    missingRequired: boolean
  }[]
}

export interface BirthdayDto {
  childId: number
  name: string
  birthDate: IsoDate
  groupId: number | null
  /** The next birthday on or after today. */
  date: IsoDate
  /** The age turned on that day. */
  turns: number
}

/** A contact person in the children overview (without the internal note). */
export interface OverviewContactDto extends CallRanks {
  name: string
  relation: string
  phoneHome: string
  phoneMobile: string
  phoneWork: string
  email: string
  isGuardian: boolean
  mayPickUp: boolean
  contactBan: boolean
  contactBanNote: string
}

/** One child in the Excel-like overview tables. */
export interface ChildrenOverviewRowDto {
  id: number
  lastName: string
  firstName: string
  groupId: number | null
  birthDate: IsoDate
  address: string
  /** The „künftige Schule“ as shown in the record ('' without one). */
  school: string
  /** The answers to every question of the facility (hidden ones included: a tab may still show them). */
  consents: ConsentAnswers
  /** Mama / Papa of the stored answers (see `ConsentAnswerParents`). */
  consentParents: ConsentAnswerParents
  measlesProof: boolean | null
  measlesProofDate: IsoDate | null
  infectionBriefingDate: IsoDate | null
  allergies: string
  healthNotes: string
  pediatricianName: string
  pediatricianPhone: string
  healthInsurance: string
  medications: string
  /** In the record's order. */
  contacts: OverviewContactDto[]
  /** The child's parent meetings, newest first (as in the record), without the confidential note. */
  meetings: OverviewMeetingDto[]
  /**
   * The child's observations as the viewer sees them in the record („Beobachtungen“: Bögen of the child and filled PDF
   * templates, never the Bögen of an info visit), newest first by their date; empty when the viewer may not read them.
   */
  forms: OverviewFormDto[]
}

/** An observation in the children overview: its date and title, `pdf` for a filled PDF template. */
export interface OverviewFormDto {
  date: IsoDate
  title: string
  pdf: boolean
}

/** A parent meeting in the children overview: never with participants or the note. */
export interface OverviewMeetingDto {
  date: IsoDate
  start: Minutes
  kind: MeetingKind
  /** It lies ahead: a later day (Berlin), or today with a start later than now. */
  planned: boolean
}

export interface ChildrenOverviewDto {
  /** The listed children's groups in the groups' order; children without group last as `{ id: null, name: '' }`. */
  groups: { id: number | null; name: string }[]
  /** In the order of the child list. */
  children: ChildrenOverviewRowDto[]
  /** The facility's tabs in their order (none: the page says where to add them). */
  sheets: OverviewSheetDto[]
  /** Every question of the facility, hidden ones included, in their order. */
  questions: ConsentQuestionDto[]
}

/** An archived child in the archive list; the record may be deleted from `purgeOn` on (by the Träger, by hand). */
export interface ArchivedChildDto {
  id: number
  name: string
  leftOn: IsoDate
  purgeOn: IsoDate
  /**
   * Accident reports still to be kept today (5 years after the accident, DGUV Vorschrift 1 § 24 Abs. 6): how many, and
   * until when the newest; null without one. „Sofort löschen“ warns about them.
   */
  accidentHold: { reports: number; until: IsoDate } | null
  /**
   * The record was moved to another facility: the target's name (as stored with the move) and the move day of the
   * latest move, while the leaving day lies before the move day (the one the move set or an earlier one; not after the
   * move was undone and the child left again later); null otherwise. Shown as „verschoben in: ‹Einrichtung› am ‹Datum›“.
   */
  movedTo: { facilityName: string; date: IsoDate } | null
  /**
   * That move came before the record started (neverStarted: its leaving day lies before its first day; or it has no
   * entry day at all, a Vormerkung or an undated contract), so it is shown without a leaving day. 'moveDay': the record
   * has an entry of the move day (stamped or absent; the day stays in this facility's attendance), shown neutrally as
   * „am ‹Datum› verschoben in: ‹Einrichtung›“. 'sameDay': the move was on the day the record itself was moved in (a move
   * into the wrong facility, corrected right away), shown as „am ‹Datum› hierher verschoben und am selben Tag weiter
   * verschoben in: ‹Einrichtung›“. 'beforeStart': moved on or before its entry day, or without one (a child that had not
   * come yet), shown as „vor Beginn verschoben in: ‹Einrichtung› am ‹Datum›“. null for an ordinary move (and without one).
   */
  movedBeforeStart: 'moveDay' | 'sameDay' | 'beforeStart' | null
  /** Whether „Abmeldung zurücknehmen“ is offered: not while the new record of a move exists (409 child_moved_away). */
  canUnleave: boolean
  /** A move to another facility is still planned (also told at the tablet): deleting the record deletes it. Left out without one. */
  movesAway?: true
  /** The day and facility of that move, in the office only. */
  plannedMove?: PlannedMoveTargetDto
}

/** A planned move still to be done that goes when the child's record is deleted; `failed`: its day came, it has not worked yet. */
export interface PlannedMoveTargetDto { date: IsoDate; facilityName: string; failed?: true }

/** What an item of the Träger's retention overview deletes of a left employee: a category, or the employee row itself. */
export type RetentionItemCategory = 'immediate' | 'payroll' | 'time' | 'assessment' | 'bem' | 'maternity' | 'paidOvertime' | 'inspection' | 'record'

/**
 * What an item of the retention overview is: an employee's category, a child record, a cash box, a request to sign, an
 * info visit, an applicant, a Vormerkung (`waitlist`), or the old rows of a facility – Anwesenheiten (`attendance`),
 * Zeiterfassung of employees still there (`staffTime`), Teamsitzungen (`teamMeetings`), Gruppenbuch (`groupBook`), Hygieneplan (`hygiene`).
 */
export type RetentionItemKind =
  | 'employee' | 'child' | 'cash' | 'signRequest' | 'infoVisit' | 'applicant' | 'waitlist'
  | 'attendance' | 'staffTime' | 'teamMeetings' | 'groupBook' | 'hygiene'

/**
 * An item of the Träger's retention overview (spec Löschübersicht §2), across every facility. `key` names it for the
 * delete routes: `employee:<id>:<category>`, `child:<id>`, `cash:<id>`. `deletableFrom` is null only for an employee
 * `record` (due once the person's other categories hold no data) and for a cash box without entries or history (due).
 * `employee:<id>:bem` („BEM-Unterlagen“) is listed also for employees still there: from the end of their earliest ended BEM.
 */
export interface RetentionItemDto {
  key: string
  kind: RetentionItemKind
  /** Only for an employee; null for a child record, a cash box and a request to sign. */
  category: RetentionItemCategory | null
  facilityId: number
  facilityName: string
  /** The employee's name, the child's first and last name, the cash box's name, the request's title. */
  name: string
  deletableFrom: IsoDate | null
  /**
   * Only for „BEM-Unterlagen“: the end of the BEM the date counts from (for a running BEM of someone who left: the
   * leaving day) and whether the person is still employed (not left before today), for the label.
   */
  bem?: { endedOn: IsoDate; employed: boolean }
  /** The same for „Mutterschutz-Unterlagen“: the end of the case the date counts from. */
  maternity?: { endedOn: IsoDate; employed: boolean }
  /** Only for a child record kept longer for an accident report (5 years after the accident, DGUV Vorschrift 1 § 24 Abs. 6). */
  accidentHold?: true
  /** Only for a child record whose move to another facility is still planned: deleting the record deletes it. */
  plannedMove?: PlannedMoveTargetDto
  /**
   * Only for an applicant: 'declined' (counted from the refusal) or 'open' („ohne Abschluss“: no activity for
   * `quietMonths`, the facility's setting, listed as due from then on). Info visits and applicants name the family or
   * person.
   */
  applicantState?: 'declined' | 'open'
  /** Only for an open applicant: the months without activity after which it is listed. */
  quietMonths?: number
  /**
   * Only for a Vormerkung (`waitlist:<childId>`): the day its months count from – the desired start („geplanter
   * Eintritt“), else the day it was put on the waitlist, else the day it was created.
   */
  waitlist?: { from: 'desiredStart' | 'waitlisted' | 'created'; date: IsoDate }
  /**
   * Only for a Vormerkung with a day in the attendance list: the child did come, its status is wrong – not deletable
   * here (like „Kinderakte löschen“, child_has_attendance), to be checked in the record.
   */
  attendanceHold?: true
  /**
   * The child or employee carries a Sperrvermerk (Art. 18 DSGVO): listed as „gesperrt (Sperrvermerk) – nicht löschbar“,
   * never due, refused when deleted (409 child_restricted / employee_restricted) until the Träger lifts the mark.
   */
  restrictionHold?: true
  /**
   * Only for the old rows of a facility (`attendance:` / `staffTime:` / `teamMeetings:` / `groupBook:<facilityId>`,
   * listed only while due): how many rows are dated before `before` (the first day of today's month, `years` earlier);
   * deleting the item removes exactly those, month by month. `deletableFrom` is the day the oldest month came due.
   */
  oldRows?: { count: number; before: IsoDate; years: number }
  /**
   * Only for an inspection record (§ 72a Abs. 5 SGB VIII): the last day it may be kept – the leaving day + 3 months;
   * null = at once (the activity was not taken up) – and whether that has passed (shown in red, listed first, reminded).
   */
  inspection?: { deleteBy: IsoDate | null; overdue: boolean }
  /** May be deleted today. */
  due: boolean
}

/** One item deleted: the rows; `remaining` when old rows are left for the next click (the request's time ran out). */
export interface RetentionItemDeleteResult {
  deleted: number
  remaining?: true
}

/**
 * „Alle fälligen löschen“: how many of the items were deleted, the keys skipped (not due, gone or invalid) and the old
 * rows left for the next click (`remaining`, only when there are some).
 */
export interface RetentionDeleteResult {
  deleted: number
  skipped: string[]
  remaining?: string[]
}

/** Whole years (1-10) a child's record is kept after the leaving day; set by the Träger for all facilities. */
export interface ChildRetentionDto {
  years: number
}

export interface FacilitiesDto {
  facilities: FacilityDto[]
  /** The facility the viewer currently works in. */
  activeId: number | null
}

export interface CellRef {
  employeeId: number
  date: IsoDate
}

export interface EntryInput {
  kind: EntryKind
  templateId?: number | null
  codeId?: number | null
  start?: Minutes | null
  end?: Minutes | null
  breakStart?: Minutes | null
  breakEnd?: Minutes | null
  note?: string | null
  /** The group this duty counts for when it is not the home group (null or missing = the home group). */
  groupId?: number | null
  /**
   * „Homeoffice – zählt ohne Stempeln“ (missing = false): only on entries with working time (shift, special shift, timed
   * code such as Büro or VZ), also on a timed code without times (the whole day, „Homeoffice (ganzer Tag)“); otherwise
   * 400 home_office_not_allowed.
   */
  homeOffice?: boolean
  /** „Kind krank“: which of the employee's children (optional; only with that code, else ignored). */
  employeeChildId?: number | null
  /** „Sonderurlaub“: a key of SPECIAL_LEAVE_REASONS and a free text (only with that code, else ignored). */
  specialLeaveReason?: string | null
  specialLeaveText?: string | null
  /**
   * „Volle Dauer anrechnen“ (missing = false): only on a Fortbildung with times (otherwise 400 full_credit_not_allowed);
   * the hours account credits its whole time instead of the daily target.
   */
  fullCredit?: boolean
  /**
   * „2. Pause“ of the entry dialog (missing or null = none): written as a separate break entry of each cell beside the
   * entry, in the same request. Only on an entry with times that is no break itself (400 second_break_not_allowed); it
   * lies inside the times and does not overlap the entry's own break (400 span_second_break_outside, span_breaks_overlap)
   * nor another break of the day (400 break_overlap). Not part of a week/day template entry (the editor adds a break entry).
   */
  secondBreak?: BreakSpan | null
}

/** New times of one entry clicked in the plan; homeOffice and fullCredit only when they change (missing = kept). */
export interface EntryTimesInput {
  start: Minutes
  end: Minutes
  breakStart: Minutes | null
  breakEnd: Minutes | null
  homeOffice?: boolean
  /** „Volle Dauer anrechnen“ of a Fortbildung (400 full_credit_not_allowed on any other entry). */
  fullCredit?: boolean
  /**
   * „2. Pause“ (missing = the separate breaks stay as they are): the times of the cell's separate break that the dialog
   * shows as „2. Pause“ (secondBreakOf: the first one inside the entry's old times) – changed, or added when there is
   * none; null deletes it. Checked like EntryInput.secondBreak; one change-log entry for the cell.
   */
  secondBreak?: BreakSpan | null
}

export interface EntryDto extends DomainEntry {
  id: number
  templateId: number | null
  codeId: number | null
  note: string | null
  label: string
  shortLabel: string | null
  color: ColorKey
  /** The facility whose plan this help-out entry belongs to; null for a normal entry of the home facility. */
  helpFacilityId: number | null
  /** The group of the plan's facility this single duty counts for; null = the employee's home group. */
  groupId: number | null
  /** „Homeoffice – zählt ohne Stempeln“: the time counts in the time tracking as if stamped. */
  homeOffice: boolean
  /** „Volle Dauer anrechnen“ of a Fortbildung with times (missing in old release snapshots = false). */
  fullCredit?: boolean
  /**
   * An Urlaub whose day was given back („Urlaubstag zurückgeben“, server/services/vacationStamps.ts): shown as
   * „(zurückgegeben)“; set when the plan is read, never stored with a release.
   */
  leaveReturned?: true
}

/** An employee of another facility helping out in this facility's plan for a month (a helper column). */
export interface HelperDto {
  helpOutId: number
  employeeId: number
  name: string
  shortName: string
  fromFacilityId: number
  fromFacility: string
  /**
   * Help-outs between the helper's home facility and this one are allowed (the Träger's pair, server/services/helpoutPairs.ts):
   * without it the column stays (its duties count) but is marked „nicht freigegeben“ and takes no new duties.
   */
  paired: boolean
}

/**
 * The Träger's mutual permissions for help-outs between facilities (Einstellungen → Einrichtung): the pairs the viewer may
 * see (the Träger all, the Leitung those of her facility), each [smaller id, larger id].
 */
export interface HelpoutPairsDto {
  pairs: [number, number][]
  /** The names of the facilities in those pairs (the Leitung knows no other facility otherwise). */
  names: Record<number, string>
  /** For the Träger: facilities with help-outs planned between them but no pair (they give no visibility until it is set). */
  unpaired: { facilityIds: [number, number]; names: [string, string]; entries: number }[]
}

/** A help-out planned between two facilities (shown before the Träger ends their pair). */
export interface PairedHelpOutDto {
  date: IsoDate
  employee: string
  /** The facility whose plan it is in. */
  inFacility: string
  /** The helper's home facility. */
  fromFacility: string
}

/** Someone of another facility who could be added as a helper (only names are shown). */
export interface HelpCandidateDto {
  employeeId: number
  name: string
  shortName: string
  facilityName: string
}

export interface TemplateDto {
  id: number
  shortLabel: string
  label: string
  start: Minutes
  end: Minutes
  breakStart: Minutes | null
  breakEnd: Minutes | null
  countsAsStaff: boolean
  pairsWithPrepTime: boolean
  /** Entries made with this button are home office (only new entries; existing ones keep theirs). */
  homeOffice: boolean
  sortOrder: number
}

export interface CodeDto {
  id: number
  key: CodeKey
  label: string
  color: ColorKey
  creditMode: CreditMode
  requiresTimes: boolean
  sortOrder: number
}

export interface CoverageRuleDto {
  id: number
  label: string
  start: Minutes
  end: Minutes | null
  minCount: number
  active: boolean
  /** The group the rule applies to (null = the whole facility). */
  groupId: number | null
  /** Weekdays the rule is checked on (mask Mo = 1 … Fr = 16; 31 = all). */
  weekdays: number
  /** „Genau dieser Dienst“ (exact) or „Zeitraum besetzt“ (span, always with an end). */
  mode: CoverageMode
}

export interface DayRowDto {
  date: IsoDate
  weekday: number
  isWeekend: boolean
  holidayKey: HolidayKey | null
  closureLabel: string | null
  info1: string
  info2: string
  /**
   * The facility's automatic, anonymous events of the day (Eingewöhnung, Elterngespräch, Kindergeburtstag, staff
   * birthday), shown after the Info texts; computed when read, never part of a release (none = []).
   */
  autoEvents: string[]
  /**
   * The facility's appointments on that day the viewer may see (shared/domain/calendarEvents.ts), shown after the Info
   * texts and before the automatic events; read as they are now, never part of a release (none = []).
   */
  events: CalendarEventDto[]
}

/** A day of the facility's plan: with the opening hours entered for it (null = none entered). */
export interface PlanDayDto extends DayRowDto {
  /** The facility's hours of the day. */
  opening: DayHours | null
  /** The own hours of the groups that have some entered for the day, by group id. */
  groupOpening: Record<number, DayHours>
}

/** The facility's opening hours and those of each group (null = no own hours). */
export interface OpeningHoursDto {
  facility: OpeningHours | null
  groups: { groupId: number; groupName: string; hours: OpeningHours | null }[]
}

export interface ChangeDto {
  field: ChangeField
  employeeId: number | null
  date: IsoDate
  before: string
  after: string
  changedAt: string
  changedBy: string
}

export interface ReleaseDto {
  releasedAt: string | null
  releasedBy: string | null
  /** Cells/info fields changed between releases (released changes). */
  changeCount: number
  /** Admin only: cells/info fields whose draft differs from the newest release. */
  pendingCount: number
}

export interface PendingChangeDto {
  before: string
  after: string
}

export interface EmployeeColumnDto {
  id: number
  name: string
  shortName: string
  /** For a helper column: the name of the helper's home facility ("Aushilfe aus …"); null for own staff (missing in old snapshots). */
  helpFrom?: string | null
  /** The home group in the plan's facility (null = Springer, a helper, or no groups; missing in old snapshots). */
  groupId?: number | null
}

export interface SnapshotDayDto {
  date: IsoDate
  info1: string
  info2: string
  closureLabel: string | null
}

/** What observers see of a month, frozen at release time. */
export interface SnapshotData {
  /** In blocks: the members of each group (groups in their order), then Springer, then helpers. */
  employees: EmployeeColumnDto[]
  entries: EntryDto[]
  days: SnapshotDayDto[]
  /** The facility's groups at release time, in their order (missing in old snapshots: no blocks). */
  groups?: GroupDto[]
}

/** A week template applied to a plan week: its name then, when (ISO time) and by whom (username). */
export interface WeekTemplateUseDto {
  templateName: string
  appliedAt: string
  appliedBy: string
}

export interface WeekSummaryDto {
  weekStart: IsoDate
  weekEnd: IsoDate
  weekNumber: number
  /** Name of the facility's week template this week was saved as or filled from (null = none). */
  templateName: string | null
  /** Template names of the week keyed '0' (the whole facility, as templateName) or by group id; none = {}. */
  templateNames: Record<string, string>
  /** Each time a week template filled this week, the latest first (none = []); only in the editors' plan data. */
  templateUses: WeekTemplateUseDto[]
  /** Something of the week's plan was entered, changed or deleted after the latest of templateUses (not by the apply). */
  templateChangedSince: boolean
  totals: { employeeId: number; target: number; credit: number; delta: number }[]
}

export interface BalanceDto {
  employeeId: number
  name: string
  weeklyMinutes: number | null
  today: number
  monthEnd: number
  /** Balance at the last day of the previous month (carry-over incl. bookings). */
  previousMonthEnd: number
}

export interface ActualCellDto {
  /** Recorded minutes of the day (closed records). */
  minutes: number
  open: boolean
  /** More than 15 minutes away from the planned credit. */
  deviates: boolean
}

export interface MonthPlanAdminDto {
  /** In the print view without „Stunden mitdrucken“ without „noch … fehlt“ (target_gap). */
  warnings: Warning[]
  /** The KW rows with each person's Soll/Ist difference; empty in the print view without „Stunden mitdrucken“. */
  weeks: WeekSummaryDto[]
  /** Each person's balance (under the name, the month's footer); empty in the print view without „Stunden mitdrucken“. */
  balances: BalanceDto[]
  /**
   * Recorded time per cell (past days with time tracking), keyed by cellKey; empty in the print view without „Stunden
   * mitdrucken“.
   */
  actuals: Record<string, ActualCellDto>
  /** Draft changes not yet released, keyed by cellKey / noteKey. */
  pendingChanges: Record<string, PendingChangeDto>
  /** The people in the newest release (empty before the first), to name a change of someone no longer in the plan. */
  releasedEmployees: EmployeeColumnDto[]
  /** The month's helpers of other facilities (their columns come after the own staff). */
  helpers: HelperDto[]
  /** Per helper (employee id): the days of the month that belong to another plan ("belegt", not writable here). */
  helperBusy: Record<number, IsoDate[]>
  /** "Im Dienst erkrankt" markers of the own staff's days in this month, keyed by cellKey (never part of a release). */
  sickLeaves: Record<string, SickLeaveMarkDto>
  /** Warnings of this month marked „Zur Kenntnis genommen“ (see shared/domain/warningList.ts). */
  warningAcks: WarningAckDto[]
  /**
   * The facility's rules „Immer ausblenden…“ (shared/domain/warningRules.ts), also those that ended: „Immer ausblenden…“
   * at a warning a rule is about edits that rule.
   */
  warningRules: WarningRuleDto[]
}

/** A warning marked „Zur Kenntnis genommen“: its key and its values then, by whom and when (ISO timestamp). */
export interface WarningAckDto {
  key: string
  signature: string
  byName: string
  at: string
}

/**
 * A rule „Immer ausblenden…“ of the facility with the names it shows: the person, the group (of a group's hours) and the
 * Pflichtdienst's label and group; who made it and when, who changed it last and when (ISO timestamps; null = never).
 */
export interface WarningRuleDto extends WarningRule {
  id: number
  employeeName: string | null
  groupName: string | null
  coverageLabel: string | null
  createdByName: string
  createdAt: string
  changedByName: string | null
  changedAt: string | null
}

/**
 * „Immer ausblenden…“: the scope (one the warning offers, shared/domain/warningRules.ts ruleScopeFor), the warning's day
 * (`date` – the server takes the numbers from that warning as the plan has it now) and the end. `id`: the rule this edits
 * (the one the warning is about, ruleToEdit); null = a new one.
 */
export type WarningRuleInput = WarningRuleScope & Pick<WarningRule, 'until'> & { id: number | null; date: IsoDate }

export interface MonthPlanDto {
  year: number
  month: number
  /** Name of the plan's facility when there are several (null with only one, so single-facility printouts stay as they were). */
  facilityName: string | null
  /** The facility whose plan this is. */
  facilityId: number
  /** Names of this facility and of the facilities its entries were planned in (for the "Aushilfe in …" markers). */
  facilityNames: Record<number, string>
  release: ReleaseDto
  days: PlanDayDto[]
  employees: EmployeeColumnDto[]
  entries: EntryDto[]
  /** The groups of the shown plan (the draft for managers, the release for others), in their order; none = []. */
  groups: GroupDto[]
  /**
   * Per group id and day of the month: the persons working in that group (duties with working time whose effective group
   * it is, helpers included, help-elsewhere markers never). No groups = {}.
   */
  attendance: Record<string, Record<IsoDate, number>>
  /** Keyed by cellKey(employeeId, date) or noteKey(field, date). */
  changes: Record<string, ChangeDto[]>
  templates: TemplateDto[]
  codes: CodeDto[]
  /**
   * „Krank melden“: the id of the Krank code for a plan editor without employees.sickness (whose `codes` leave out the
   * private ones); afterwards the day shows „abwesend“ to her. Null for everybody else.
   */
  reportSickCodeId: number | null
  admin: MonthPlanAdminDto | null
  /**
   * The cells (cellKey) of the staff's working days in a full Elternzeit (no stored entry; server/services/parentalLeave.ts),
   * with the text to show: „Elternzeit“ for viewers with employees.view (not at the tablet) or when the facility shows it to
   * all, else „abwesend“.
   */
  parentalLeave: { cells: string[]; label: 'parental_leave' | 'absent' }
  /** „Längere Abwesenheit“ (server/services/longAbsence.ts): who is out of the plan and the line below it. */
  longAbsence: LongAbsencePlanDto
}

/**
 * The long absences of a month's plan, as they are now (also in a released month). The reason (`null` = „abwesend“)
 * only for viewers who may see it: Langzeitkrank, Kur/Reha, Sonstiges and Mutterschutz with employees.sickness (never at
 * the tablet), Elternzeit as the plan shows it (seesParentalLeave).
 */
export interface LongAbsencePlanDto {
  /**
   * The line „Längere Abwesenheit: N Personen“: each period reaching into the month, per person (staff order), periods
   * with the same shown reason that follow each other joined. `to` null = „bis auf Weiteres“. Only for a plan editor
   * (and in the print view only with „Stunden mitdrucken“); empty for everybody else.
   */
  people: {
    employeeId: number; name: string; from: IsoDate; to: IsoDate | null; reason: LongAbsenceReason | null
    /** The person's home group (null = Springer or no groups): the line follows the group chosen above the plan. */
    groupId: number | null
  }[]
  /**
   * The staff taken out of this plan: away on every working day of the month and no real duty planned for them
   * (isRealDuty – leave, closure bookings, Fortbildung and other codes keep nobody). A plan editor (plan.edit) still
   * gets their columns, entries and hints, hidden until „im Plan zeigen“; for everybody else they are not sent (and this
   * list is empty).
   */
  hidden: number[]
  /**
   * Cells (cellKey) of an entered long absence holding a duty: it does not count (day overview, coverage). Only for a
   * plan editor who may see the reason (employees.sickness); empty for everybody else, who see the duty as it is.
   */
  dutyCells: string[]
  /**
   * Shown persons' working days in a long absence without any entry, keyed by cellKey: the reason to show (null =
   * „abwesend“). Not the days of a full Elternzeit (`parentalLeave` marks them).
   */
  cells: Record<string, LongAbsenceReason | null>
  /**
   * The shown persons' days of the month inside a long absence (any day, with an entry or not), keyed by cellKey, without
   * the reason: the day overview leaves them out alike for every viewer, also for whoever gets no periods (`people`);
   * only real work planned keeps them there. Set by getMonthPlan (server/services/plan.ts, withAwayDays).
   */
  away?: string[]
}

/**
 * An entry in "Mein Dienstplan"; a help-out duty carries the name of the facility it is in, a duty counting for another
 * group than the home group (entry.groupId) that group's name.
 */
export interface MyPlanEntryDto extends EntryDto {
  helpFacilityName?: string
  groupName?: string
}

export interface MyPlanDayDto extends DayRowDto {
  entries: MyPlanEntryDto[]
  changes: ChangeDto[]
  /** A working day of the person's own full Elternzeit („Elternzeit“; no stored entry). */
  parentalLeave?: boolean
  /** A working day of the person's own long absence without an entry („Längere Abwesenheit“; no reason). */
  longAbsence?: boolean
  /**
   * The day's closure (closureLabel) does not free the person: „Urlaub nur an Schließtagen“ with a closure in
   * „Schließtag“ mode – an ordinary working day for them.
   */
  closureWorkday?: boolean
  /**
   * The person's own leave request on this working day as a hint, not as a plan change: an open request („Urlaub
   * beantragt“ / „ÜF beantragt“), or an approved one already written into the current plan but not yet into the
   * released one („… genehmigt – wird noch eingetragen“, until the month is released again). Absent otherwise.
   */
  leaveHint?: MyLeaveHint
}

/** A leave request shown as a hint in „Mein Dienstplan“ (only the person's own). */
export interface MyLeaveHint {
  status: 'open' | 'approved'
  kind: LeaveRequestKind
}

export interface MyPlanDto {
  year: number
  month: number
  employee: EmployeeColumnDto
  /** The person's home group (shown on „Heute“), null without one. */
  homeGroupName: string | null
  release: ReleaseDto
  days: MyPlanDayDto[]
}

export interface LeaveAccountDto {
  employeeId: number
  name: string
  year: number
  account: LeaveAccount
  /** The year whose entitlement was carried into this one (null: recorded for this year, or none). */
  inheritedFrom: number | null
  /** Whether an entitlement is recorded for this year or before (false: the account is all zero). */
  hasEntitlement: boolean
  /** Whether the carry-over is computed from the year before (false: entered by hand for the first year, or none). */
  carriedAutomatically: boolean
  ranges: LeaveRange[]
  /**
   * The person's own leave entries of the year (Urlaub, Sonderurlaub, Überstundenfrei) as periods, by start date: without
   * the leave booked by closures (that shows in `closures` and is not removed period by period).
   */
  entryRanges: LeaveEntryRange[]
  /** The closures (as leave) with what each took from the person's leave in the year, by start date. */
  closures: ClosureLeaveDto[]
  /**
   * The one-off extra days of the year („Zusatztag nur für dieses Jahr“) with their reasons, in the order added (summed in
   * `account.extraDays`); empty without an entitlement, since the account then counts none.
   */
  extraDays: LeaveExtraDaySummary[]
  /** Days the year's entitlement (`account.entitlement`, already cut) was cut for Elternzeit (§ 17 Abs. 1 BEEG); 0 = none. */
  parentalLeaveCut: number
  /**
   * The remaining leave of the year does not lapse on the forfeiture day because of an Elternzeit (§ 17 Abs. 2 BEEG): the
   * last day it can still be taken; null = the forfeiture day applies as usual.
   */
  parentalLeaveProtectedUntil: IsoDate | null
  /**
   * „Urlaub nur an Schließtagen“: the counted entitlement of the year (closure days, the statutory minimum and what is
   * missing up to it; account.entitlement is the closure days plus that shortfall); null for anyone else and for a year
   * without employment.
   */
  closureOnly: ClosureOnlyLeave | null
}

/** One „Zusatztag nur für dieses Jahr“ entry as the leave account shows it: the days and the reason. */
export interface LeaveExtraDaySummary {
  days: number
  reason: string
}

/** One „Zusatztag nur für dieses Jahr“ entry on the employee page, with who added it and when (ISO timestamp). */
export interface LeaveExtraDayDto extends LeaveExtraDaySummary {
  id: number
  year: number
  createdBy: string
  createdAt: string
}

/** What one closure took from a person's leave in a year. */
export interface ClosureLeaveDto {
  closureId: number
  label: string
  startDate: IsoDate
  endDate: IsoDate
  /** Leave days it used in the year (weighted like the leave account); days changed in the plan are not counted. */
  days: number
  /** Working days it covered in the year without using leave (a joiner without leave left). */
  closureDays: number
}

/**
 * One year of the closure leave preview (creating an employee, employee page „Urlaub & Zeiten“): what the facility's
 * closures as leave take in the year, computed as the booking would (closurePreview.ts). Writes nothing.
 */
export interface ClosurePreviewYearDto {
  year: number
  /** The first day counted for the person: „gültig ab“, the first weekly hours or move-in day, else 1 January. */
  from: IsoDate
  /** A closure of the facility as leave (vacation mode) touches the year. */
  hasClosures: boolean
  /** The closures as leave in the year for a 5-day week, without weekends and public holidays (the closures page). */
  facilityDays: number
  /** Leave days they take from the person (from `from` on, only on the person's working days, joiner limit applied). */
  personDays: number
  /** The person's closure days entered without leave (joiner limit). */
  closureDaysWithoutLeave: number
  /** The entitlement days of the year with its one-off extra days (null = none recorded or entered). */
  entitlementDays: number | null
  /** Resturlaub of the year (the first block only; 0 otherwise). */
  carriedOverDays: number
  /** „Urlaub nur an Schließtagen“ in the year: the counted entitlement (null for anyone else). */
  closureOnly: ClosureOnlyLeave | null
}

export interface EmployeeListItemDto {
  id: number
  name: string
  shortName: string
  sortOrder: number
  leftOn: IsoDate | null
  currentWeeklyMinutes: number | null
  /** Working days bitmask valid today (bit 0 = Monday). */
  currentWorkdays: number
  /** Where the employee may clock in and out, and whether breaks are clocked or deducted automatically. */
  stampVia: StampChannel
  breakMode: BreakMode
  /** „Flexible Arbeitszeit“: stamps on free days count on top, no „zu spät“/„früher gegangen“ (shared/domain/balance.ts). */
  flexibleHours: boolean
  /** The home group in the facility (null = Springer, or the facility has no groups). */
  groupId: number | null
  /** Birthday as MM-DD without a year (null = not given). */
  birthday: string | null
  /** Qualification for the staffing ratio (null = not entered yet). */
  qualification: Qualification | null
  /** Counting share in percent, 0–100 (null = the state's default for the qualification). */
  staffingShare: number | null
  /** Whether a stamp PIN is set (without one the person is not on the tablet; the list shows „PIN fehlt“). */
  hasPin: boolean
  /** Whether the PIN cannot be used right now (a running timed lock or one lasting until „PIN freischalten“). */
  pinLocked: boolean
  /** Contract data; only sent to the Träger, and to the Leitung when the Träger allows it. */
  contract?: EmployeeContractDto
  /**
   * Only for someone with a leaving day: whether data of the 10-year category is left — balance adjustments marked
   * „ausgezahlt“ or personnel file documents in the folders contract and salary (the archive names its deletion date only
   * then; without it the entry goes with the assessments).
   */
  hasPaidOut?: boolean
}

export interface EmployeeDetailDto extends EmployeeListItemDto {
  hours: { id: number; weeklyMinutes: number; validFrom: IsoDate; workdays: number }[]
  /** `paidOut`: „ausgezahlt“, kept for the longer retention period after leaving. */
  adjustments: { id: number; date: IsoDate; minutes: number; reason: string; paidOut: boolean }[]
  /** carriedOverDays is the carry-over that counts; carriedAutomatically when it is the rest of the year before. */
  entitlements: { id: number; year: number; days: number; carriedOverDays: number; carriedAutomatically: boolean }[]
  /** Sperrvermerk (Art. 18 DSGVO): set = only the Träger changes the personnel file. */
  restriction: RestrictionDto | null
  /** The Träger: sets and lifts the Sperrvermerk. */
  canRestrict: boolean
  /** „Zusatztag nur für dieses Jahr“: the one-off extra leave days of every year, by year and then in the order added. */
  leaveExtraDays: LeaveExtraDayDto[]
  /**
   * „Urlaub nur an Schließtagen“ from this year (null = never) up to closureOnlyUntilYear (null = open-ended): the
   * entitlement of those years is counted from the closures (LeaveAccountDto.closureOnly); recorded entitlements do not
   * count there.
   */
  closureOnlyFromYear: number | null
  closureOnlyUntilYear: number | null
  /** The stored „Vertraglicher Urlaubsanspruch“ ('tvoed' by default) and the own value of 'own'; it counts nowhere any more. */
  closureOnlyContract: ClosureOnlyContract
  closureOnlyContractDays: number | null
  /**
   * „Stundenkonto ab“ (ISO date): the hours account counts only from the later of this day and the first weekly hours
   * (null = from the first weekly hours).
   */
  balanceFrom: IsoDate | null
  /**
   * First day „Schließzeiten nachtragen“ books: the first weekly hours, or the day the person moved into the facility
   * when later (null without weekly hours).
   */
  closuresFrom: IsoDate | null
  /** End of a running timed PIN lock (15 or 30 minutes; null = none). */
  pinLockedUntil: string | null
  /** The PIN stays locked until the Leitung or the Träger unlocks it („PIN freischalten“). */
  pinLockedPermanently: boolean
  /** Locks since the last right PIN (0 = none; stays after a timed lock has run out, until a right PIN or the unlock). */
  pinLockLevel: number
  /** Anschrift, Kontakt, Geburtsjahr; only with employees.personal (otherwise the key is absent). */
  personal?: EmployeePersonalDto
  /** Staatsangehörigkeit, Schwerbehinderung; only with employees.sensitive (otherwise the key is absent). */
  sensitive?: EmployeeSensitiveDto
}

/** What employees.personal maintains (Personalakte §2); empty texts are null. */
export interface EmployeePersonalInput {
  /** With the birthday (MM-DD) it forms the full birth date. */
  birthYear: number | null
  street: string | null
  postalCode: string | null
  city: string | null
  phone: string | null
  email: string | null
  /**
   * „Vorname“ and „Nachname“ (the display name `name` stays separate) and „Geschlecht“ (null = keine Angabe); left out =
   * unchanged (e.g. the follow-up update that sets only the birth year of a new employee).
   */
  firstName?: string | null
  lastName?: string | null
  gender?: Gender | null
}

export interface EmployeePersonalDto extends EmployeePersonalInput {
  /** The full birth date from birthYear and birthday; null unless both are set (and form a real date). */
  birthDate: IsoDate | null
  firstName: string | null
  lastName: string | null
  gender: Gender | null
}

/** A saved list of Mitarbeitende → „Listen“ as the list of lists shows it. */
export interface StaffListSummaryDto {
  id: number
  name: string
  /** Number of columns, and how many of them the viewer may not see (shown as „—“). */
  columnCount: number
  hiddenCount: number
  audience: StaffListAudience
  updatedAt: string
  updatedBy: string
}

/** A list's definition (what is saved); `columns` may hold columns the viewer may not see. */
export type StaffListDto = StaffListDefinition & { id: number; updatedAt: string; updatedBy: string }

/** A list opened: its definition and the table with today's data for this viewer (staffListTable). */
export interface StaffListViewDto {
  list: StaffListDto
  table: StaffListTable
  /** „Gedruckt am … von …“: who looks at it (the linked employee's name, else the user name). */
  viewerName: string
}

/** Creating or changing a list. */
export type StaffListInput = StaffListDefinition

/** What employees.sensitive sees and maintains (Personalakte §2). */
export interface EmployeeSensitiveDto {
  nationality: string | null
  /** Schwerbehinderung ja/nein, Grad der Behinderung (20–100 in steps of 10), „gleichgestellt“, gültig bis. */
  disability: boolean
  disabilityDegree: number | null
  disabilityEqual: boolean
  disabilityUntil: IsoDate | null
}

/** Lohn und Steuer (employees.payroll only), full values; the page masks them until „anzeigen“. Empty = null. */
export interface EmployeePayrollDto {
  /** Steuer-ID, 11 digits. */
  taxId: string | null
  /** Steuerklasse 1–6. */
  taxClass: number | null
  /** Sozialversicherungsnummer, 12 characters. */
  svNumber: string | null
  healthInsurer: string | null
  iban: string | null
  accountHolder: string | null
  /** Konfession (Kirchensteuer). */
  denomination: string | null
}

/** „Lohn und Steuer“ as the page reads it: the stored values and what follows from the children (read-only). */
export interface EmployeePayrollViewDto extends EmployeePayrollDto {
  /** For the Pflegeversicherung, as of today: „Elterneigenschaft“ (any child) and the children under 25. */
  parentStatus: { parent: boolean; childrenUnder25: number }
}

/** A child of an employee (personal data, employees.personal). */
export interface EmployeeChildInput {
  /** Optional, only to tell the children apart (empty = null). */
  firstName: string | null
  birthDate: IsoDate
  /** „Kind mit Behinderung, auf Hilfe angewiesen“. */
  disabledDependent: boolean
}

export interface EmployeeChildDto extends EmployeeChildInput {
  id: number
}

/** The section „Kinder“ of the personnel file: „alleinerziehend“ and the children, by birth date. */
export interface EmployeeChildrenDto {
  singleParent: boolean
  children: EmployeeChildDto[]
}

/** The section saved at once: children with an id are changed, without one added, missing ones removed. */
export interface EmployeeChildrenInput {
  singleParent: boolean
  children: (EmployeeChildInput & { id?: number | null })[]
}

/** The four values of the Kinderkrankentage (§ 45 SGB V), as the Träger enters them. */
export interface ChildSickSettingsInput {
  perChild: number
  maxPerYear: number
  singleParentPerChild: number
  singleParentMax: number
}

/**
 * The Kinderkrankentage settings (for all facilities) as of today: the values of the current year (the Träger's own,
 * which count for every year, or the legal ones of the year), whether they are the Träger's own, the legal values of the
 * year, and whether own values hold a raised value of 2026 (which applies by law only up to 2026).
 */
export interface ChildSickSettingsDto extends ChildSickSettingsInput {
  custom: boolean
  year: number
  legal: ChildSickSettingsInput
  outdated: boolean
}

/** Kinderkrankentage of an employee in a year: working days with „Kind krank“ and the entitlement. */
export interface ChildSickYearDto {
  year: number
  taken: number
  entitlement: number
  /** Children counting in the year (under 12 on a day of it, or disabled and dependent on help). */
  eligibleChildren: number
}

/** What the user enters about a personnel file document (the file comes with the upload). */
export interface EmployeeDocumentMeta {
  folder: EmployeeDocumentFolder
  title: string
  documentDate: IsoDate
  /** Free note, may be empty. */
  note: string
}

/** A document of the personnel file; the file itself is fetched separately. */
export interface EmployeeDocumentDto extends EmployeeDocumentMeta {
  id: number
  mimeType: string
  size: number
  /** Username of the uploader; null if the account is gone. */
  uploadedBy: string | null
  uploadedAt: string
  /** A PDF that still has form fields („Weiter ausfüllen“). */
  fillable: boolean
  /** The Pflichtdokument it is filed as (null = none). */
  requiredTypeId: number | null
  /**
   * A file that must not be kept (a Pflichtdokument „nur Einsicht vermerken“, the Führungszeugnis): only open, move or
   * delete it – no „Bearbeiten“, no request to sign.
   */
  inspectionFile?: true
}

/** A Pflichtdokument of the facility as entered (Einstellungen → Mitarbeitende → Pflichtdokumente). */
export interface RequiredDocumentTypeInput {
  name: string
  /** The folder of the personnel file it is filed in; its key decides who sees and files it. */
  folder: EmployeeDocumentFolder
  appliesTo: RequiredAppliesTo
  /** Valid for this many months from the document's date (null = no end). */
  validityMonths: number | null
  /** A print template to fill it from („Ausfüllen“); null = none (always for 'inspection'). */
  templateId: number | null
  active: boolean
  /** 'file': a document of the personnel file; 'inspection': „nur Einsicht vermerken“, no file (§ 72a Abs. 5 SGB VIII). */
  mode: RequiredDocumentMode
  /**
   * „§ 72a SGB VIII (Führungszeugnis)“: the law's texts and deadline for its records. Only the Träger changes it (403
   * required_type_certificate_provider); left out: unchanged (a new type: not set).
   */
  certificate?: boolean
  /**
   * Taking „§ 72a“ away moves the type's existing records to the usual 3 years: refused until confirmed (409
   * required_type_certificate_unset with `details.records`, the number of records), then sent again with true.
   */
  confirmCertificateUnset?: boolean
  /**
   * „nur verlangen, wenn eine Einarbeitungs-Checkliste gestartet ist“: whoever has none is not reported as missing it. Left
   * out: unchanged (a new type: not set); never with 'inspection'.
   */
  onboarding?: boolean
}

/** A Pflichtdokument of the facility, in its order (only those in folders the viewer may use). */
export interface RequiredDocumentTypeDto extends RequiredDocumentTypeInput {
  id: number
  certificate: boolean
  onboarding: boolean
  /** The template's title (null without one, or when the viewer does not see it). */
  templateTitle: string | null
}

/** A Vorlage of an Einarbeitungs-Checkliste as entered (Einstellungen → Mitarbeitende → Einarbeitungs-Checklisten). */
export interface OnboardingTemplateInput {
  name: string
  steps: OnboardingStep[]
  /** „Hinweis zur Nutzung“ above the list ('' or left out = none). */
  intro?: string
  /** The text of the „Bestätigung“ signed at the very end ('' or left out = without one). */
  confirmation?: string
  /** The Pflichtdokument the finished checklist is filed as (null: only in the folder „Pflichtdokumente“). */
  requiredTypeId: number | null
  /** Inactive ones cannot be started any more. */
  active: boolean
}

export interface OnboardingTemplateDto extends OnboardingTemplateInput {
  id: number
  intro: string
  confirmation: string
  requiredTypeName: string | null
}

/**
 * The Word, Excel or CSV file of a Vorlage read into rows for the preview, one entry per sheet (a Word file is one); nothing
 * is stored. `title`, `intro` and `confirmation`: what a Word file says there ('' = nothing).
 */
export interface OnboardingFileDto { fileName: string; sheets: OnboardingSheet[]; title: string; intro: string; confirmation: string }

export interface OnboardingSignatureDto { name: string; signedAt: string }

/** A step of a started checklist, for the office and for the new person. */
export interface OnboardingStepDto extends OnboardingStep {
  id: number
  kind: OnboardingStepKind
  /** The „Bestätigung“ while another step is not done: it cannot be signed yet. */
  locked: boolean
  /** Added for this person only. */
  added: boolean
  /** Who explained it, as the new person chose; `gone`: left or works elsewhere (to be chosen anew while unsigned); `noAccess`: cannot sign. */
  explainer: { id: number; name: string; gone: boolean; noAccess: boolean } | null
  /** Stands for the Abschnitt, text and hint shown here – at the „Bestätigung“ in the new person's own list also the Anmerkungen; goes back with a signature (409 onboarding_text_changed when they changed). */
  fingerprint: string
  /** Who said „habe ich nicht erklärt“, until somebody is chosen anew. */
  declinedBy: string | null
  newSignature: OnboardingSignatureDto | null
  explainerSignature: OnboardingSignatureDto | null
  /** „Entfällt“. */
  skipped: { at: string; reason: string; by: string } | null
  done: boolean
}

/** Who can be chosen; `noAccess`: neither an active account nor a PIN, so they cannot sign. */
export interface OnboardingPersonDto { id: number; name: string; noAccess: boolean }

export interface OnboardingProgressDto { done: number; total: number }

/** The head of a checklist: from the person's record, and what the office entered (null = not given, or not for this viewer). */
export interface OnboardingHeadDto {
  groupName: string | null
  /** „Funktion“. */
  position: string | null
  employedSince: IsoDate | null
  /** „Ansprechperson / Pat*in“; `gone`: left or works elsewhere. */
  mentor: { id: number; name: string; gone: boolean } | null
  /** „Geplantes Abschlussgespräch“. */
  closingTalkOn: IsoDate | null
}

export interface OnboardingChecklistDto {
  id: number
  name: string
  status: OnboardingStatus
  startedAt: string
  startedBy: string
  finishedAt: string | null
  stopReason: string | null
  /** The Pflichtdokument it is filed as (null: only in the folder). */
  typeName: string | null
  /** The filed PDF. */
  documentId: number | null
  head: OnboardingHeadDto
  /** „Hinweis zur Nutzung“ and „Anmerkungen / noch offene Punkte“ ('' = none). */
  intro: string
  remarks: string
  progress: OnboardingProgressDto
  steps: OnboardingStepDto[]
  history: { id: number; at: string; action: OnboardingLogAction; by: string; step: string; detail: string }[]
  /** Nobody has ever signed and it is not finished: it can be deleted. */
  deletable: boolean
}

/** Nachweise → Pflichtdokumente → „Einarbeitung“ of a person. */
export interface EmployeeOnboardingDto {
  /** Newest first. */
  checklists: OnboardingChecklistDto[]
  /** Who can be the Ansprechperson / Pat*in. */
  colleagues: OnboardingPersonDto[]
  /** What can be started now (empty while one is running). */
  templates: { id: number; name: string; steps: number }[]
  /** Neither an active account nor a PIN: the person cannot sign. */
  noAccess: boolean
}

/** A checklist on Mitarbeitende → Unterschriften: running, or finished while its PDF was never filed. */
export interface OnboardingOverviewDto {
  checklistId: number
  employeeId: number
  employeeName: string
  name: string
  startedAt: string
  progress: OnboardingProgressDto
  /** Steps that wait for the new person: to sign, or to name somebody else as „erklärt von“. */
  openForPerson: number
  /** Whose signature is missing at how many steps. */
  waitingFor: { name: string; count: number; noAccess: boolean }[]
  /** The new person cannot sign (neither an active account nor a PIN). */
  noAccess: boolean
  /** Finished, but no PDF was filed since (it failed, or the server was restarted); one deleted later does not count. */
  pdfMissing: boolean
}

/** „Zu unterschreiben“: the own checklist, and the steps others named this person at. */
export interface MyOnboardingDto {
  own: {
    checklistId: number
    name: string
    employeeName: string
    startedAt: string
    head: OnboardingHeadDto
    intro: string
    remarks: string
    progress: OnboardingProgressDto
    steps: OnboardingStepDto[]
    /** Who can be chosen as „erklärt von“. */
    colleagues: OnboardingPersonDto[]
    /** Who can be chosen at the „Bestätigung“: the Ansprechperson and the Leitung. */
    confirmers: OnboardingPersonDto[]
    /** Suggested: whoever was chosen last, at first the Ansprechperson; nobody who cannot sign. */
    lastExplainerId: number | null
  } | null
  /** `remarks`: the „Bestätigung“ is among the steps and the checklist has Anmerkungen (only that there are some). */
  explained: { checklistId: number; employeeName: string; remarks: boolean; steps: ({ id: number; kind: OnboardingStepKind; fingerprint: string } & OnboardingStep)[] }[]
}

/** The status of one Pflichtdokument for an employee (Nachweise → Pflichtdokumente). */
export interface EmployeeRequiredDocumentDto {
  typeId: number
  name: string
  folder: EmployeeDocumentFolder
  validityMonths: number | null
  templateId: number | null
  state: RequiredDocumentState
  /** The date of the newest linked document (null = missing). */
  date: IsoDate | null
  /** The end of validity of that document (null without a validity or a document). */
  expiresOn: IsoDate | null
  documentId: number | null
  mode: RequiredDocumentMode
  /** The type is „§ 72a SGB VIII (Führungszeugnis)“: the texts name the law. */
  certificate: boolean
  /**
   * The recorded inspection (null = none); recordedBy the name of the account, null once it is deleted. Also for a type
   * switched back to 'file': then read only, until „Vermerk löschen“.
   */
  inspection: {
    certificateDate: IsoDate; inspectedOn: IsoDate | null; noRelevantEntry: boolean; recordedBy: string | null; recordedAt: string
  } | null
  /** Files kept for it that must not be (to be deleted, § 72a Abs. 5 SGB VIII), in folders the viewer may use. */
  storedFiles: { id: number; title: string; documentDate: IsoDate }[]
  /** Who recorded, changed or deleted the inspection record and when (newest first; nothing of the content). */
  history: { action: InspectionLogAction; by: string; at: string }[]
  /**
   * null: a type the box asks for. Else only a record kept for a type that no longer does – 'inactive' (switched off) or
   * 'notApplicable' (not for the person's qualification any more): read only, with its result, until „Vermerk löschen“.
   */
  retired: RetiredInspectionReason | null
}

/** Why a record's type no longer asks for it: switched off, or not for the person's qualification any more. */
export type RetiredInspectionReason = 'inactive' | 'notApplicable'

/**
 * A record of a type that no longer asks for it (RetiredInspectionReason), for Datenschutz & Löschen: still shown read
 * only at the person (with „Vermerk löschen“); only in folders the viewer may use – who may see the result, too.
 */
export interface RetiredInspectionDto {
  employeeId: number
  employeeName: string
  facilityId: number
  facilityName: string
  typeId: number
  typeName: string
  certificate: boolean
  reason: RetiredInspectionReason
  certificateDate: IsoDate
  noRelevantEntry: boolean
}

/**
 * „Einsicht vermerken“: the certificate's date (required), the day of inspection (optional) and whether there is no
 * relevant conviction (§ 72a Abs. 1 SGB VIII) – what § 72a Abs. 5 lets the Träger store. `noRelevantEntry` is always
 * chosen explicitly (left out: 400 inspection_choice_required – never read as an entry).
 */
export interface RequiredInspectionInput {
  certificateDate: IsoDate
  inspectedOn: IsoDate | null
  noRelevantEntry: boolean
}

/** A note still kept on an entry of the Pflichttermin „Erweitertes Führungszeugnis“ (Datenschutz & Löschen: to delete). */
export interface CriminalRecordNoteDto {
  /** The entry (employee_requirements) whose note „Notiz löschen“ removes. */
  id: number
  employeeId: number
  employeeName: string
  facilityId: number
  facilityName: string
  /** The entry's day. */
  date: IsoDate
}

/** What Datenschutz & Löschen lists for deletion by hand beside the retention items (§ 72a Abs. 5 SGB VIII). */
export interface InspectionCleanupDto {
  files: RequiredInspectionFileDto[]
  notes: CriminalRecordNoteDto[]
  /** The audit lines left without their type (it was deleted, or the record was removed on a move). */
  history: InspectionHistoryDto[]
  /** Records of a type that no longer asks for them (inactive, or not for the person any more). */
  records: RetiredInspectionDto[]
}

/**
 * Who recorded, changed or deleted a person's inspection record and when, for a type that is gone (deleted, or the
 * record removed on a move to another facility): kept until the person's retention deletes it, only in folders the
 * viewer may use.
 */
export interface InspectionHistoryDto {
  employeeId: number
  employeeName: string
  facilityId: number
  facilityName: string
  /** The type's name at the time ('' if unknown). */
  typeName: string
  /** It was „§ 72a SGB VIII (Führungszeugnis)“. */
  certificate: boolean
  /** Newest first. */
  lines: { action: InspectionLogAction; by: string; at: string }[]
}

/**
 * The move of an employee to another facility: the inspection records that could not go along (the new facility has no
 * active type „nur Einsicht“ for them, so they were removed), as far as the mover may use their folder – who may then
 * also see the result (`entry`: it held a relevant entry).
 */
export interface EmployeeMoveResultDto {
  ok: true
  inspectionsRemoved: { typeName: string; certificate: boolean; entry: boolean }[]
}

/** A file kept for a type „nur Einsicht vermerken“ that must not be (Datenschutz & Löschen: to be deleted). */
export interface RequiredInspectionFileDto {
  documentId: number
  employeeId: number
  employeeName: string
  facilityId: number
  facilityName: string
  /** The type it was kept for; '' once that type is deleted or the viewer may not use its folder. */
  typeName: string
  /** Kept for a type „§ 72a SGB VIII (Führungszeugnis)“ (also once it is deleted): the texts name the law. */
  certificate: boolean
  title: string
  documentDate: IsoDate
}

/**
 * The documents per folder, newest document date first: only the folders the viewer may use (see, upload, delete),
 * in the page's order; a folder without the right is absent.
 */
export type EmployeeDocumentsDto = Partial<Record<EmployeeDocumentFolder, EmployeeDocumentDto[]>>

export interface UserDto {
  id: number
  username: string
  role: Role
  employeeId: number | null
  employeeName: string | null
  active: boolean
  mustChangePassword: boolean
  lockedUntil: string | null
  /** The second step (shared/domain/loginSecurity.ts); the Träger may reset it when it is 'on'. */
  twoFactor: TwoFactorStatus
}

/** „Zweiter Anmeldeschritt“ on the own account page (GET /api/auth/two-factor). */
export interface TwoFactorStateDto {
  status: TwoFactorStatus
  /** The last day of the transition period ('due'), else null. */
  deadline: IsoDate | null
  /** When it was set up ('on'). */
  since: string | null
  /** Unused Wiederherstellungs-Codes left ('on'). */
  recoveryCodesLeft: number
  /** Whether the account may set it up at all (never the tablet). */
  possible: boolean
}

/** The setup's first step: the QR code (SVG) and the secret for typing it by hand. */
export interface TwoFactorSetupDto {
  qrSvg: string
  secret: string
  otpauthUrl: string
}

/** The Wiederherstellungs-Codes, shown once (at the setup and with „Neue Codes erstellen“). */
export interface RecoveryCodesDto {
  codes: string[]
}

/** The answer of the sign-in: either the account (signed in) or the request for the code of the second step. */
/** The answer of POST /api/auth/login: `{ twoFactor: true }` when the code follows, else the signed-in account (whose `twoFactor` is its status string). */
export type LoginResultDto = { twoFactor: true } | SessionPayloadUser

// --- rights and roles (Rechte und Rollen Teil 2) ----------------------------------------------------------------

/** A switch of the rights page with its relations (spec Teil 2 §2, §3). */
export interface RightsBundleDto {
  id: BundleId
  area: BundleArea
  label: string
  /** Children bundles: with a scope 'group' (own group) or 'facility'. */
  scoped: boolean
  /** „braucht: …“: switching on brings these (and what they need) along. */
  requires: BundleId[]
  /** Included bundles: switching on brings them along; the page shows them as „enthalten in: …“. */
  includes: BundleId[]
}

/** One switch of a role: as set, and as the Grundeinstellung has it. */
export interface RoleBundleStateDto {
  id: BundleId
  enabled: boolean
  /** Only for a scoped bundle that is on; null otherwise. */
  scope: BundleScope | null
  defaultEnabled: boolean
  defaultScope: BundleScope | null
  /** Fixed for the role (FIXED_BUNDLES, the Leitung's „Vertrauliches öffnen“): always on, not switchable. */
  fixed: boolean
}

export interface RoleRightsDto {
  role: RightsRole
  /** Every bundle, in page order. */
  bundles: RoleBundleStateDto[]
  /** Nothing differs from the Grundeinstellung. */
  isDefault: boolean
}

/** The answer of saving rights: what the server pulled in as requirement and what it dropped as dependent. */
export interface RightsChangeDto {
  pulledIn: BundleId[]
  dropped: BundleId[]
}

/** GET /api/rights: the catalog of switches, the Träger-only rights and the settings of Leitung and Mitarbeiter. */
export interface RightsDto {
  areas: { id: BundleArea; label: string }[]
  bundles: RightsBundleDto[]
  /** Fixed at the Träger, never grantable (shown greyed out „nur Träger“). */
  providerOnly: { key: PermissionKey; label: string }[]
  roles: RoleRightsDto[]
}

/** PUT /api/rights/roles/[role]: the switches of the role (a bundle left out keeps its state). */
export interface RoleRightsInput {
  bundles: { id: string; enabled: boolean; scope?: BundleScope | null }[]
}

/** One switch of a person: the role's state, the exception and what applies. */
export interface UserBundleStateDto {
  id: BundleId
  role: { enabled: boolean; scope: BundleScope | null }
  override: { effect: 'grant' | 'revoke'; scope: BundleScope | null } | null
  effective: { enabled: boolean; scope: BundleScope | null }
}

/** GET /api/users/[id]/rights. */
export interface UserRightsDto {
  userId: number
  username: string
  role: RightsRole
  bundles: UserBundleStateDto[]
  /**
   * The bundles whose exception the viewer may change: all for the Träger, only childrenEdit for the Leitung; never a
   * switch fixed for the person's role.
   */
  editable: BundleId[]
}

/** GET /api/employees/rights-exceptions: one employee's exceptions from the role (column „Sonderrechte“). */
export interface RightsExceptionsDto {
  employeeId: number
  /** In the order of the switches; a grant with the scope it applies with (null: the switch has none). */
  overrides: { bundle: BundleId; effect: 'grant' | 'revoke'; scope: BundleScope | null }[]
}

/** PUT /api/users/[id]/rights: the person's exceptions, all of them (an exception left out is removed). */
export interface UserRightsInput {
  overrides: { bundle: string; effect: 'grant' | 'revoke'; scope?: BundleScope | null }[]
}

export interface ClosureDto {
  id: number
  startDate: IsoDate
  endDate: IsoDate
  label: string
  mode: ClosureMode
}

/**
 * A changed closure, with the past days on which a person with „Urlaub nur an Schließtagen“ worked and that a change to
 * „Urlaub“ left as they were (no Urlaub booked there; to be checked by hand).
 */
/** „Verwerfen“ (reset cells of a released month to the release). */
export interface RevertResultDto {
  reverted: number
  /** The home facilities of helpers whose cells stayed (help-out not allowed by the Träger). */
  notPaired: string[]
  /** Released „Schließtage“ left out: working days for the person now („Urlaub nur an Schließtagen“). */
  closureWorkdays: { employeeId: number; name: string; date: IsoDate }[]
}

export interface ClosureUpdateDto extends ClosureSaveDto {
  keptWorkDays: { employeeId: number; name: string; date: IsoDate }[]
}

/**
 * A saved closure, with what its Pflichttermin („Ist ein Pflichttermin“) did to the plan – shown as after saving the
 * Termin itself (left-out days, days off); null when it has none or nothing changed there.
 */
export interface ClosureSaveDto extends ClosureDto {
  planEntries: EventTrainingResultDto | null
}

/** A closure in the closures list, with the leave days it uses for staff working Monday to Friday. */
export interface ClosureListItemDto extends ClosureDto {
  /** Without weekends and public holidays, 24 and 31 December by the facility setting; null in closure-day mode. */
  leaveDays: number | null
  /** „Ist ein Pflichttermin“ (only a closure in „Schließtag“ mode): its linked Termin; null = none. */
  requirement: ClosureRequirementDto | null
}

/**
 * „Ist ein Pflichttermin“ of a Schließzeit in „Schließtag“ mode (server/services/closureRequirement.ts): the Termin's
 * settings – its days are the closure's, „Ist eine Fortbildung – im Dienstplan eintragen“ is always on. Sent with a
 * closure save: an object makes or changes the Termin, null removes it, left out keeps it (new dates still move it).
 */
export interface ClosureRequirementInput {
  title: string
  requirementTypeId: number
  start: Minutes
  end: Minutes
  breakStart: Minutes | null
  breakEnd: Minutes | null
  /** „Für wen gilt er?“ – never „Nur Leitung und Träger“. */
  visibility: Exclude<EventVisibility, 'leaders'>
  groupIds: number[]
  employeeIds: number[]
  /** „Ganze Dauer als Arbeitszeit anrechnen“. */
  trainingFullCredit: boolean
  /** Days removed by hand to give back („wieder eintragen“; a change only). */
  restoreTraining?: { employeeId: number; date: IsoDate }[]
}

/** The linked Termin as the closures page shows it. */
export interface ClosureRequirementDto extends ClosureRequirementInput {
  eventId: number
  typeName: string
  /** „Teilnahme bestätigen“ done (null = not yet). */
  confirmedAt: string | null
  /** Days from today on whose Fortbildung was removed in the plan by hand („von Hand entfernt“, „wieder eintragen“). */
  removed: EventTrainingRemovedDayDto[]
}

export interface SettingsDto {
  templates: TemplateDto[]
  codes: CodeDto[]
  coverageRules: CoverageRuleDto[]
}

export interface EmployeeContractDto {
  personnelNumber: string | null
  employedSince: IsoDate | null
  jobKey: JobKey | null
  /** Free job title, only with jobKey 'other'. */
  jobOther: string | null
  /** One of the table, or an old one still stored (S 10: shown as „nicht mehr in der Tabelle“). */
  payGroup: StoredPayGroup | null
  payLevel: number | null
  /** „befristet bis“: last day of a fixed-term contract (null = unbefristet). */
  fixedTermUntil: IsoDate | null
  /** „Probezeit bis“: last day of the probation period (null = none entered). */
  probationUntil: IsoDate | null
  /** „Ausbildung/Studium hier bis“ (null = none): the level years start after it (see levelStart). */
  trainingUntil: IsoDate | null
  /** „Anerkennungsjahr zählt als Stufe 1“ (always false without trainingUntil). */
  recognitionYearCounts: boolean
  /** „Stufe 1 beginnt am“ (null = automatic): the level years start this day (see levelYearsStart). */
  levelOneSince: IsoDate | null
}

/** A contract change; fixedTermUntil, probationUntil, trainingUntil, recognitionYearCounts and levelOneSince left out = unchanged. */
export type EmployeeContractInput
  = Omit<EmployeeContractDto, 'payGroup' | 'fixedTermUntil' | 'probationUntil' | 'trainingUntil' | 'recognitionYearCounts' | 'levelOneSince'>
    & {
      /** Checked by the service: one of PAY_GROUPS, or the old one stored (400 invalid_pay_group). */
      payGroup: string | null
      fixedTermUntil?: IsoDate | null; probationUntil?: string | null; trainingUntil?: IsoDate | null; recognitionYearCounts?: boolean
      levelOneSince?: IsoDate | null
    }

export interface AppSettingsDto {
  timeTrackingFrom: IsoDate | null
}

export interface TerminalPersonDto { employeeId: number; name: string; clockedIn: boolean }

/** „Meine Tablet-PIN“ (GET /api/my/pin): only whether the own employee record has a PIN, nothing else about it. */
export interface OwnPinStatusDto { hasPin: boolean }

/** Which children beyond the current ones a viewer without manager rights sees (the facility's tablet switches). */
export interface ChildVisibility { waitlist: boolean; futureContracts: boolean }

/** The groups a tablet person with a group of their own works with: the own one (write) and the granted ones (read only). */
export interface GroupAccess { own: number; readable: number[] }

/** What the person at the child records may do and see. */
export interface ChildRightsDto {
  canEdit: boolean
  isManager: boolean
  /** Moving a child to another facility (Träger only; never at the tablet). */
  canMoveFacility: boolean
  showWaitlist: boolean
  showFutureContracts: boolean
}

/** Whether the tablet shows child records, and for whom (name and rights of the person who unlocked it). */
export type TabletUnlockStatusDto =
  | { unlocked: false }
  | {
    unlocked: true; employeeId: number; name: string; rights: ChildRightsDto; lockMinutes: number
    /**
     * „Nur Kinderzahlen“: the person has no child rights at all and sees only „Kinder heute“ (names-free numbers,
     * /children/today); every other child page sends there.
     */
    countsOnly: boolean
    /**
     * The facility's windows without the automatic lock on the day of the last use and today (open days only, cut to the
     * opening hours; ISO moments, touching ones of a day joined): the tablet times its lock with them by
     * shared/domain/tablet.ts unlockDeadline, as the server does.
     */
    noLockPeriods: NoLockPeriodDto[]
    /**
     * „Dienstplan bearbeiten“: null when the person may not edit this facility's plan at the tablet (no active account of
     * their own in this facility, or no plan.edit there); otherwise whether they edit it now, and what their account
     * may do beyond plan.edit. While they edit, the windows without the automatic lock do not apply (noLockPeriods empty)
     * and lockMinutes is at most PLAN_EDIT_MAX_LOCK_MINUTES.
     */
    planEdit: TabletPlanEditDto | null
  }

/** What the person editing the plan at the tablet may do, from their own account's permissions (see TabletUnlockStatusDto). */
export interface TabletPlanEditDto {
  /** Editing has started with this unlock (the plan pages show the editor). */
  active: boolean
  /** plan.release: „Freigeben“ and „Änderungen verwerfen“. */
  canRelease: boolean
  /** employees.personal: „Kind krank“ asks which child. */
  seesPersonal: boolean
  /** employees.sickness: the health codes as they are and „Im Dienst erkrankt“. */
  seesSickness: boolean
  /** While editing: when it ends at the latest, however much it is used (ISO, PLAN_EDIT_MAX_MINUTES after the start). */
  endsAt: string | null
}

/** A stretch without the automatic lock as ISO moments (`until` excluded). */
export interface NoLockPeriodDto { from: string; until: string }

/**
 * One line of „Kinder heute“ (the whole facility or one group): the numbers of the attendance list's summary line, by
 * the same rules (shared/domain/childAttendance.ts dayStatus, countsForMeal). Numbers only.
 */
export interface ChildCountsLineDto {
  present: number
  notYet: number
  /** krank, Urlaub, entschuldigt, unentschuldigt. */
  absent: number
  /** Abgeholt. */
  gone: number
  /** Children counted for each meal of the day, in the order of `ChildCountsDto.meals`. */
  meals: number[]
}

/**
 * „Kinder heute“ at the tablet for a person with „Nur Kinderzahlen“ (GET /api/terminal/children/counts): today's numbers
 * of the facility without names, ids or anything else about a child.
 */
export interface ChildCountsDto {
  date: IsoDate
  /** False on weekends, holidays and closure days (the attendance list's hint). */
  isCareDay: boolean
  /** The meals of the day with the name and time valid today (minutes after midnight), by time. */
  meals: { name: string; time: number }[]
  total: ChildCountsLineDto
  /**
   * Per group, only when the facility has more than one group: the groups of today's children in the groups' order,
   * `name` null for the children without group (last). Empty otherwise.
   */
  groups: (ChildCountsLineDto & { name: string | null })[]
}

/**
 * „Nur Kinderzahlen“ of an employee as the tab „Zugang“ shows it (GET /api/employees/[id]/counts-only): `offered` false
 * for a person with a Leitung or Träger account and for a viewer who may not set child rights (the block is hidden);
 * `editable` false while offered only for a Gruppenleitung, whose child rights the Träger sets (the Leitung sees it).
 */
export interface CountsOnlyStateDto {
  countsOnly: boolean
  offered: boolean
  editable: boolean
}

export type StampAction = 'in' | 'out'
export type TimeRecordSource = 'self' | 'terminal' | 'admin'

export interface TimeRecordDto {
  id: number
  employeeId: number
  date: IsoDate
  start: Minutes
  end: Minutes | null
  source: TimeRecordSource
  /** Created or changed by the admin. */
  edited: boolean
  editedBy: string | null
  editedAt: string | null
  /** Kommt or Geht came from the tablet's offline queue („offline erfasst“). */
  offline: boolean
  /**
   * How far the tablet's clock was off when it sent the offline stamp („Uhrzeit des Tablets wich ab“), in minutes;
   * null within 5 minutes, and always null on the employee's own time page.
   */
  clockSkewMinutes: number | null
}

/** One stamp of the tablet's offline queue as sent (POST /api/terminal/offline-stamps). */
export interface OfflineStampInputDto {
  /** Random id the tablet gave the stamp: a stamp sent twice is taken once. */
  clientId: string
  employeeId: number
  pin: string
  action: StampAction
  /** The tablet's clock at the tap, ISO with offset. */
  stampedAt: string
}

/**
 * The tablet's answer per stamp: done or rejected, no reason. Every stamp named here leaves the tablet's queue; one
 * not named (PIN checks of the request used up, or it could not be stored) stays for the next request.
 */
export interface OfflineStampResultDto {
  clientId: string
  status: OfflineTabletStatus
}

/** An offline stamp not taken over, on the review list of the time page until checked. */
export interface OfflineStampHintDto {
  id: number
  employeeId: number
  name: string
  action: StampAction
  date: IsoDate
  minutes: Minutes
  reason: OfflineStampReason
  clockSkewMinutes: number | null
  receivedAt: string
}

export interface OpenRecordDto {
  id: number
  employeeId: number
  name: string
  date: IsoDate
  start: Minutes
}

export interface TimeRecordChangeDto {
  before: string
  after: string
  actor: string | null
  at: string
}

export interface TimeDayDto {
  date: IsoDate
  weekday: number
  isWeekend: boolean
  holidayKey: HolidayKey | null
  /** Plan of the day as text (live draft). */
  plan: string
  /** Credit the plan alone would give. */
  plannedMinutes: number
  target: number
  records: TimeRecordDto[]
  /**
   * The day's home-office entries („Homeoffice (laut Plan)“): counted as if stamped, not editable as records. Only on
   * days of the tracking range (usesRecords); empty on other days, which show the plan.
   */
  homeOffice: { start: Minutes; end: Minutes; away?: true }[]
  /** „Ist“: the closed records plus, on days of the tracking range, the home-office minutes outside them (without their planned breaks). */
  recordedMinutes: number
  /** What the balance counts for this day. */
  counted: number
  /**
   * The day counts in the hours account (from the first weekly hours, or „Stundenkonto ab“ when later): only these
   * days add up to the sheet's Soll, Angerechnet and Differenz.
   */
  inBalance: boolean
  usesRecords: boolean
  /** One of the four absences of the time page (Urlaub, Krank, Fortbildung, Schule) is planned. */
  absence: boolean
  /** The plan has entries other than those absences (shifts, Feiertag, Schließtag …) that an absence would replace. */
  otherEntries: boolean
  /**
   * A daily-target code (Urlaub … Feiertag, Schließtag) or a whole Büro/VZ day without times is planned: the day counts
   * its target, records do not count.
   */
  targetCredit: boolean
  /** A whole Büro/VZ day without times (as home office: „Homeoffice (ganzer Tag)“), shown with its credited target. */
  fullDay: FullDayDto | null
  warnings: Warning[]
  /** Admin's free-text reason for this day (not shown to the employee). */
  note: string
  changes: TimeRecordChangeDto[]
  /** The day has planned working time and no full-day absence: it can be marked "Im Dienst erkrankt". */
  plannedDuty: boolean
  /** "Im Dienst erkrankt": the planned time is credited whatever was stamped, and the day has no time hints. */
  sickLeave: SickLeaveMarkDto | null
  /**
   * Stamped, but the plan counts („zählt nach Plan“): „Im Dienst erkrankt“ or a whole Büro/home-office day. The same
   * neutral note for both, for viewers who may not see the marker.
   */
  planCounted: boolean
  /**
   * Minutes the first stamped arrival came after the first planned work start, when more than the facility's tolerance
   * (null = not marked). Leitung and Träger only, like the whole time page; never in the staff's own time view.
   */
  lateMinutes: number | null
  /** Minutes the last departure lay before the last planned work end, when more than the tolerance and switched on. */
  earlyMinutes: number | null
  /**
   * Today's row only (tracking active, employed today, at least one record or home-office minute): „Ist“ so far, the
   * same kind of value as `recordedMinutes` on the other days (todayRecorded: nothing deducted), an open record counted
   * until now (`open`: „läuft noch“). It never counts in sums or the hours account.
   */
  todayRecorded: TodayWorkedDto | null
  /**
   * „Flexible Arbeitszeit“: the stamped minutes counted on top of a free day's target („zusätzlich gearbeitet“; 0 on any
   * other day and for anyone else). Part of `counted`.
   */
  extraMinutes: number
  /**
   * The day's stamps on a free day do not count in the hours account because „Flexible Arbeitszeit“ is off: with it on
   * they would count on top (`extraMinutes`). Not a day whose old stamps were deleted: the switch changes nothing there.
   */
  stampsNotCounted: boolean
  /** „An einem Urlaubstag gestempelt“: closed records on a leave day planned as Urlaub, with what was done (null otherwise). */
  vacationStamp: VacationStampDto | null
}

/** The hint „An einem Urlaubstag gestempelt (3:15)“ of a day (server/services/vacationStamps.ts). */
export interface VacationStampDto {
  /** Minutes of the day's closed records. */
  minutes: Minutes
  /** 'open': not handled; 'returned': „Urlaubstag zurückgegeben“; 'acknowledged': „Zur Kenntnis genommen“. */
  state: 'open' | 'returned' | 'acknowledged'
  /**
   * Whether the day given back counts: false when it no longer is one (its stamps deleted, or outside „Zeiterfassung
   * ab“ … yesterday) – then the Urlaub counts again, and „Rückgabe zurücknehmen“ stays possible.
   */
  counts: boolean
  /** Why a day given back does not count: its stamps are gone, or it lies outside the time tracking; null when it counts. */
  cause: 'no_stamps' | 'out_of_range' | null
  /** Who handled it and when (null while open). */
  by: string | null
  at: string | null
}

/** A day of „Offen für dich“ (Leitung, Träger): stamped on Urlaub and not handled yet. */
export interface VacationStampItemDto {
  employeeId: number
  name: string
  date: IsoDate
  minutes: Minutes
}

/**
 * Minutes of today so far and whether a record is still open: „Heute gearbeitet“ / „mit heute“ credited
 * (shared/domain/stamping.ts todayWorked), the time page's „Ist“ of today as recorded (todayRecorded).
 */
export type TodayWorkedDto = TodayWorked

/** A whole working day without times on the time page: „Büro (ganzer Tag): 7:48 (Tagessoll)“. */
export interface FullDayDto {
  /** The entry's label, e.g. „Büro (ganzer Tag)“. */
  label: string
  /** Worked from home: shown as „Homeoffice (ganzer Tag)“. */
  homeOffice: boolean
  /** The credited minutes: the day's target. */
  minutes: Minutes
}

export interface MyTimeDto {
  enabled: boolean
  today: IsoDate
  /** Where this employee may clock in and out (the stamp button is hidden for "tablet only"). */
  stampVia: StampChannel
  breakMode: BreakMode
  /** Start of today's open record, null when clocked out. */
  clockedInSince: Minutes | null
  todayRecords: TimeRecordDto[]
  /** Earlier days with a forgotten clock-out. */
  openEarlier: IsoDate[]
  balanceToday: number
  balanceMonthEnd: number
  /**
   * „Stundenkonto ab“ is missing while the weekly hours started before the facility's plan (targets.ts balanceNotSetUp):
   * the own views show „Stundenkonto noch nicht eingerichtet“ instead of the (huge) balances.
   */
  balanceNotSetUp: boolean
  /**
   * „Heute gearbeitet“ of the requesting person only: null without active tracking or without any record or home-office
   * minute today. Not part of balanceToday (that stops yesterday).
   */
  todayWorked: TodayWorkedDto | null
  /** All own records of the requested month. */
  records: TimeRecordDto[]
  /**
   * „Erfasst“ per day of the month with records or with home office counting as recorded (days of the tracking range
   * only), computed as on the admin time page.
   */
  recordedDays: Record<IsoDate, RecordedDayDto>
}

/** „Erfasst“ of one day: the home-office spans counting as stamped and the clocked minutes plus those. */
export interface RecordedDayDto {
  /** Home-office spans, and Arzt spans (`away`; a full-credit Fortbildung also `training`): all count as stamped. */
  homeOffice: { start: Minutes; end: Minutes; away?: true; training?: true }[]
  recordedMinutes: Minutes
}

export interface TimeMonthDto {
  employee: { id: number; name: string }
  trackingFrom: IsoDate | null
  /** Buttons for absences entered from the time page (written to the plan). */
  absenceCodes: CodeDto[]
  days: TimeDayDto[]
  /** The month's late arrivals and early leaving (how often, minutes in total) under the facility's settings. */
  marks: MarkSummary & TimeMarkSettingsDto
}

/** The time page's answer: the sheet with the box „Übersicht“ above it (the printed sheet ignores the box). */
export interface TimePageDto extends TimeMonthDto {
  summary: TimeSummaryDto
}

/** „Übersicht“ of one person and month on the time page. */
export interface TimeSummaryDto {
  /** The hours account „Stand heute“, the employee list's „Stundenkonto heute“ (BalanceDto.today). */
  balance: number
  /** The last day it counts: yesterday with time tracking, else today. */
  balanceUntil: IsoDate
  /**
   * „mit heute“: `balance` plus today's Ist − Soll (today's records as a finished day would count them). Only with active
   * tracking, employed today, today counting in the account (from „Stundenkonto ab“), at least one record or home-office
   * minute today and no record open; else null.
   */
  balanceWithToday: number | null
  /**
   * „Dieser Monat“: Ist − Soll of the month's days the hours account counts, from the 1st to `monthUntil` (no bookings);
   * null while none is counted yet (a future month, the 1st with time tracking).
   */
  monthDelta: number | null
  /** The last day of the month counted: `balanceUntil`, at most the month end; null with monthDelta. */
  monthUntil: IsoDate | null
  /** Urlaub of the month's year; null for a viewer who may not see the person's leave account. */
  leave: TimeSummaryLeaveDto | null
}

/** The leave account of the month's year as the box shows it (LeaveAccountDto) and the Urlaub of the month. */
export interface TimeSummaryLeaveDto {
  year: number
  /** Whether an entitlement counts for the year (false: the numbers are all zero). */
  hasEntitlement: boolean
  entitlement: number
  carriedOver: number
  extraDays: number
  /** „frei verfügbar“ of the leave account. */
  available: number
  /** Leave days of the month before today, and from today on. */
  takenInMonth: number
  plannedInMonth: number
  /** „Urlaub nur an Schließtagen“: how the entitlement is made up (LeaveAccountDto.closureOnly). */
  closureOnly: ClosureOnlyLeave | null
}

/** A day the facility closed earlier (admin-only record). */
export interface EarlyClosureDto {
  id: number
  date: IsoDate
  /** Closing time that day, minutes since midnight. */
  closedFrom: Minutes
  reason: string
}

/** Sick periods of one employee in one year (workdays, weekends bridged). */
export interface SickYearRowDto {
  employeeId: number
  name: string
  total: number
  ranges: LeaveRange[]
}

/**
 * "Im Dienst erkrankt": the employee fell ill during the duty of a day and left early. Only for Leitung and Träger of
 * the employee's home facility.
 */
export interface SickLeaveMarkDto {
  id: number
  /** When the person left: the entered time, otherwise the end of the day's last closed time record, otherwise null. */
  leftAt: Minutes | null
  /** leftAt comes from the time record, not from an entered time. */
  leftAtFromRecord: boolean
  note: string | null
}

export interface EarlySickLeaveRowDto extends SickLeaveMarkDto {
  employeeId: number
  employeeName: string
  date: IsoDate
  /** The planned duty of the day as text, e.g. "F2 7:30–15:45" (a help-out elsewhere: its times only). */
  duty: string
}

/** The year's list of the sick-days page: who left early because of illness, and how often. */
export interface EarlySickLeavesDto {
  /** Newest first. */
  rows: EarlySickLeaveRowDto[]
  /** Only employees with at least one row, in the staff order. */
  totals: { employeeId: number; employeeName: string; count: number }[]
}

export interface EarlySickLeaveInput {
  employeeId: number
  date: IsoDate
  /** Time of leaving (minutes of the day); null = not entered. */
  leftAt: Minutes | null
  note?: string | null
}

/** Colour group of a day in the year calendar. */
export type CalendarKind = 'sick' | 'maternity' | 'absent' | 'vacation' | 'overtime_off' | 'special_leave' | 'training' | 'closed' | 'requested'
  /** A working day of a full Elternzeit (no stored entry; „abwesend“ for viewers who see it masked). */
  | 'parental_leave'

/**
 * The facility's own appointment, in the year calendar and on its days in the plan (shared/domain/calendarEvents.ts).
 * `endDate`: the last day of a longer appointment (null = one day); `start` is then the time on the first day, `end`
 * the time on the last.
 */
export interface CalendarEventDto {
  id: number
  date: IsoDate
  endDate: IsoDate | null
  start: Minutes | null
  end: Minutes | null
  title: string
  /** „Wer sieht den Termin?“ */
  visibility: EventVisibility
  /**
   * The chosen groups / employees: only for whoever manages the calendar. Everybody else gets no groups, and of the
   * people only those of an appointment „Für alle sichtbar“ (for their rows) or else just themselves (shownEmployeeIds).
   */
  groupIds: number[]
  employeeIds: number[]
  /** „Für alle sichtbar“ (only with „Bestimmte Personen“): everybody sees it like an appointment for „Alle“. */
  visibleToAll: boolean
  /** „Auch am Tablet“: off hides it from the tablet (counts where the tablet would see it; the printouts ignore it). */
  onTablet: boolean
  /** Only on a „Pflichttermin“: the kind its participants (the people „Wer sieht den Termin?“ names) keep by attending. */
  requirement?: CalendarEventRequirementDto
  /** Only on a Pflichttermin with „Ist eine Fortbildung – im Dienstplan eintragen“. */
  training?: CalendarEventTrainingDto
  /** Only on the Pflichttermin of a Schließzeit („Ist ein Pflichttermin“): changed and deleted only there. */
  closure?: { id: number; label: string }
}

/** „Ist eine Fortbildung – im Dienstplan eintragen“ of a Pflichttermin (server/services/eventTraining.ts). */
export interface CalendarEventTrainingDto {
  /** „Ganze Dauer als Arbeitszeit anrechnen“: the entries credit their whole time less the break. */
  fullCredit: boolean
  /** The break of the entries (both or neither; none = the legal one is deducted on full credit). */
  breakStart: Minutes | null
  breakEnd: Minutes | null
  /** Days from today on whose Fortbildung was removed by hand („von Hand entfernt“); only for whoever sees every appointment. */
  removed?: EventTrainingRemovedDayDto[]
}

/** A day an appointment's Fortbildung was removed from by hand: saving the appointment leaves it out until restored. */
export interface EventTrainingRemovedDayDto {
  employeeId: number
  name: string
  date: IsoDate
}

export interface CalendarEventRequirementDto {
  typeId: number
  typeName: string
  /** When the attendance was last confirmed (null = not yet; always null for whoever does not see every appointment). */
  confirmedAt: string | null
}

/**
 * An appointment as the dialog saves it (POST/PUT /api/calendar-events); the lists only count for their choice.
 * `requirementTypeId`: „Pflichttermin“ of that kind (null = none; left out = unchanged on a change, none when new).
 */
export type CalendarEventSaveDto = Omit<CalendarEventDto, 'id' | 'requirement' | 'training'> & {
  requirementTypeId?: number | null
  /**
   * „Ist eine Fortbildung – im Dienstplan eintragen“ (only on a Pflichttermin with times; left out = unchanged on a change,
   * off when new) and „Ganze Dauer als Arbeitszeit anrechnen“ (left out = unchanged, off when new).
   */
  planTraining?: boolean
  trainingFullCredit?: boolean
  /** The break of the Fortbildung entries, von–bis (both or neither; left out = unchanged, none when new). */
  trainingBreakStart?: Minutes | null
  trainingBreakEnd?: Minutes | null
  /** Days removed by hand to give back („wieder eintragen“; only from today on). */
  restoreTraining?: { employeeId: number; date: IsoDate }[]
  /**
   * Creating it (or switching „im Dienstplan eintragen“ on for the first time) writes into an already released month:
   * confirmed. Without it the server answers 409 event_training_released with `details.months` (YYYY-MM) and
   * `details.entries`, and saves nothing.
   */
  confirmReleased?: boolean
}

/**
 * What saving a Pflichttermin with „im Dienstplan eintragen“ (or deleting it, or confirming its attendance) did to the
 * plan: Fortbildung entries added, changed and removed, per person and reason the days that got none (Krank,
 * Mutterschutz, Elternzeit only for whoever may see sicknesses, „abwesend“ for everybody else), and – without „Ganze
 * Dauer als Arbeitszeit anrechnen“ – the days off (daily target 0) a Fortbildung went on, which credit nothing.
 */
export interface EventTrainingResultDto {
  added: number
  changed: number
  removed: number
  skipped: { employeeId: number; name: string; reason: TrainingSkipReason; dates: IsoDate[] }[]
  daysOff: { employeeId: number; name: string; dates: IsoDate[] }[]
}

/** The answer of POST /api/calendar-events and PUT /api/calendar-events/:id: the plan's Fortbildung entries when any changed or were meant. */
export interface CalendarEventSaveResultDto {
  ok: true
  id: number
  planEntries: EventTrainingResultDto | null
}

/**
 * „Teilnahme bestätigen“ of a Pflichttermin appointment (whoever enters Pflichttermine, employees.edit): the
 * people it is meant for, resolved now (`visibility`: everyone / the home groups / the chosen people; not those who left
 * before its first day or start after its last), plus anyone an earlier confirmation recorded.
 */
export interface EventAttendanceDto {
  eventId: number
  title: string
  date: IsoDate
  endDate: IsoDate | null
  typeName: string
  /** The day the entries get: the appointment's last day. */
  recordDate: IsoDate
  /** From the (last) day of the appointment on. */
  canConfirm: boolean
  confirmedAt: string | null
  /**
   * People meant for it (or recorded by it before) who left so long ago that their Pflichttermine may be deleted
   * (Löschfristen): not listed, and the confirmation neither adds nor removes anything for them.
   */
  retentionSkipped: number
  people: EventAttendancePersonDto[]
  /**
   * People it is meant for who are in a long absence (any kind) on every day of it: not offered and not changed by the
   * confirmation, named as „abwesend“ without a reason. Not those an earlier confirmation, an entry by hand or the
   * appointment's Fortbildung in the plan names: they stay in `people`.
   */
  absent: { employeeId: number; name: string; groupName: string | null }[]
  /**
   * The months (YYYY-MM) of the listed people's Fortbildung entries from this appointment that are released: removing one
   * marks the month „geändert“ (empty when the appointment has none in the plan).
   */
  releasedTrainingMonths: string[]
}

export interface EventAttendancePersonDto {
  employeeId: number
  name: string
  groupName: string | null
  /**
   * Ticked: never confirmed → everyone but those whose Fortbildung from it was removed in the plan by hand
   * (`trainingRemoved`); confirmed → those with an entry (or a Fortbildung in the plan) from this appointment.
   */
  attended: boolean
  /** An entry of the kind on that day was entered by hand: it stays as it is, the confirmation adds none. */
  handEntered: boolean
  /**
   * The days the person has a Fortbildung from this appointment in the plan (eventTraining.ts): unticked, the
   * confirmation removes them (empty when none).
   */
  trainingDates: IsoDate[]
  /** The appointment gave the person a Fortbildung in the plan, and every such day was removed there by hand since. */
  trainingRemoved: boolean
}

/** What the appointment dialog offers for „Bestimmte Gruppen“ / „Bestimmte Personen“: the facility's groups and staff. */
export interface CalendarEventAudienceDto {
  groups: { id: number; name: string }[]
  employees: { id: number; name: string; groupId: number | null }[]
  /** People on the changed appointment's list who cannot be chosen any more (left): „ausgeschieden“, dropped on saving. */
  former: { id: number; name: string }[]
}

export interface YearCalendarDto {
  year: number
  /** The public-holiday rules the calendar's staff follow (their home facility's state). */
  holidays: HolidayRules
  /**
   * The rows, sorted by home group (in the groups' order, people without a group last; the usual order within), with
   * the home group and its colour (null = no group, or a group without colour).
   */
  employees: { id: number; name: string; groupId: number | null; color: GroupColor | null }[]
  /** The groups that have people in the calendar, in their order, for the legend. */
  groups: { id: number; name: string; color: GroupColor | null }[]
  /** Per employee id: the calendar kind of each day that has one. */
  days: Record<number, Record<IsoDate, CalendarKind>>
  /** Per employee id: dates with plan entries other than the four absences (an absence would replace them). */
  otherEntries: Record<number, IsoDate[]>
  /** Per employee id: weekdays (Mon–Fri, no holiday) that are not working days of their contract. */
  freeDays: Record<number, IsoDate[]>
  /** Urlaub, Krank, Fortbildung, Schule — entered by clicking a day. */
  absenceCodes: CodeDto[]
  events: CalendarEventDto[]
  /** The facility's automatic, anonymous events per day of the year (only days that have some), after the appointments. */
  autoEvents: Record<IsoDate, string[]>
  /**
   * The open leave requests („Kalender & Urlaub“): only for the Leitung, the Träger and the leave planners while leave
   * requests are on; missing or null for everyone else (the staff calendar never has them).
   */
  requests?: CalendarRequestsDto | null
}

/** An open leave request in the year calendar, drawn hatched on its days. */
export interface CalendarLeaveRequestDto {
  id: number
  employeeId: number
  kind: LeaveRequestKind
  startDate: IsoDate
  endDate: IsoDate
  /** Days the request uses, as LeaveRequestDto.workdays. */
  workdays: number
  /** When it was made (ISO timestamp). */
  createdAt: string
  /** Its days in the year: the person's working days outside closures. */
  dates: IsoDate[]
}

export interface CalendarRequestsDto {
  requests: CalendarLeaveRequestDto[]
  /** „Höchstzahl gleichzeitig im Urlaub“ (null = no limit). */
  maxConcurrent: number | null
  /** Days of the year with more people on leave (planned leave and open requests) than allowed, with their number. */
  overLimit: Record<IsoDate, number>
  /** The viewer plans leave there (leave.plan): only then the calendar links to „Alle Anträge und Urlaube“. */
  canPlan: boolean
}

/** A week template (Monday–Sunday) or a Tagesvorlage (one day, weekday 0). */
export type TemplateKind = 'week' | 'day'

/**
 * A saved plan week or day; `rows` previews it per employee with one text per day ('' = empty): Monday–Sunday for a week,
 * the one day for a Tagesvorlage.
 */
export interface WeekTemplateDto {
  id: number
  name: string
  kind: TemplateKind
  /** The group the template is for (null = the whole facility). */
  groupId: number | null
  updatedAt: string
  rows: { employeeId: number; name: string; days: string[] }[]
}

/**
 * One entry of a week template written in its editor: what the plan takes for a cell (without a group: a template's
 * duties count for the home group) on a weekday, 0 = Monday … 6 = Sunday.
 */
export type WeekTemplateEntryInput = Omit<EntryInput, 'groupId'> & {
  employeeId: number
  weekday: number
  /**
   * Whether a shift or special shift counts as staff (missing = as the plan resolves it: the service's mark, a special
   * shift counts); ignored for breaks and codes. The editor sends what it opened, so saving keeps every entry's mark.
   */
  countsAsStaff?: boolean
}

/** A whole week template or Tagesvorlage from its editor (create, or replace name, scope and entries). */
export interface WeekTemplateInput {
  name: string
  /** Only when creating: 'day' for a Tagesvorlage (its entries and infos on weekday 0); left out = a week. Kept on replace. */
  kind?: TemplateKind
  /** The group the template is for (null = the whole facility). */
  groupId: number | null
  entries: WeekTemplateEntryInput[]
  /** Info 1 / Info 2 per weekday (left out: none for a new template, unchanged when replacing one). */
  infos?: WeekTemplateInfo[]
}

/** The plan's Info 1 / Info 2 of a template weekday (0 = Monday … 6 = Sunday); '' = empty. */
export interface WeekTemplateInfo {
  weekday: number
  info1: string
  info2: string
}

/**
 * An entry of a week template as its editor shows it, like a plan entry: no date (''), no group, no help-out. A shift
 * whose service (Dienst) has other times by now comes as a special shift with its saved times, as filling a week writes it.
 */
export interface WeekTemplateEntryDto extends EntryDto {
  /** 0 = Monday … 6 = Sunday. */
  weekday: number
}

/** A week template or Tagesvorlage with its entries, for its editor. */
export interface WeekTemplateDetailDto {
  id: number
  name: string
  kind: TemplateKind
  groupId: number | null
  updatedAt: string
  entries: WeekTemplateEntryDto[]
  /** Info 1 / Info 2 of the weekdays that have any, by weekday. */
  infos: WeekTemplateInfo[]
  /** Everyone with entries in it, also people who left or are no longer in its scope (to name them in the editor). */
  people: { id: number; name: string }[]
}

/** Someone a week template can plan: the facility's own staff who have not left, with their current contract. */
export interface WeekTemplateStaffDto {
  id: number
  name: string
  shortName: string
  /** Home group (null = Springer or no groups). */
  groupId: number | null
  /** Contract hours per week in minutes (the first contract when it starts later); null without any. */
  weeklyMinutes: number | null
  /** Working days of that contract (bitmask, bit 0 = Monday). */
  workdays: number
}

/**
 * What the week template editor checks a template against, as the plan's warnings do: the active Pflichtdienste (a
 * group rule with its group's name) and the opening hours (the facility's, and those of groups with own hours).
 */
export interface WeekTemplateCoverageDto {
  rules: CoverageRule[]
  hours: DayHoursContext
}

export interface WeekTemplateApplyResult {
  /** Employee days written from the template (filled, or with their duties replaced). */
  filled: number
  /** Of those, the days whose duties were replaced („Dienste ersetzen“; always 0 when only empty fields are filled). */
  replaced: number
  /** Days left as they were, their duties already being the template's („Dienste ersetzen“; not counted as filled). */
  unchanged: number
  /** Template days left out (skippedDays.length). */
  skipped: number
  /**
   * The template days left out, by person (the facility's order of its staff) and date, with the reason as for a
   * Tagesvorlage (cell not empty, absent, no working day, closure, help-out elsewhere, overlap, no longer in the
   * facility or group).
   */
  skippedDays: { employeeId: number; name: string; date: IsoDate; reason: DayTemplateSkipReason }[]
  /** Days whose Info 1 or Info 2 already held another text, kept instead of the template's (by date). */
  infosKept: IsoDate[]
}

/**
 * „Tagesvorlage einsetzen“ and „Vorlage einsetzen“ (a week): 'fill' = „Nur leere Felder füllen“, 'replace' = „Dienste
 * ersetzen“ (the day's duties – as „Nur Dienste löschen“ removes them – give way to the template's).
 */
export type DayTemplateApplyMode = 'fill' | 'replace'

/**
 * Why a person of a Tagesvorlage (or a person's day of a week template) was left out: absent (Krank and the other
 * private codes, a whole-day absence, a long absence), no day to fill (not employed, no contract day, public holiday,
 * full Elternzeit), a closure, the cell already filled ('fill'), a day helping out in another facility, an Arzt
 * ('doctor_overlap') or another timed entry ('entry_overlap') inside the template's working time ('replace'), any other
 * clash with what stays in the cell ('conflict'), or no longer in the facility or the template's group.
 */
export type DayTemplateSkipReason =
  | 'absent' | 'day_off' | 'closure' | 'occupied' | 'elsewhere' | 'doctor_overlap' | 'entry_overlap' | 'conflict' | 'gone'

export interface DayTemplateApplyResult {
  /** People whose day was filled (or whose duties were replaced). */
  filled: number
  /** People left as they were because their duties already were the template's („Dienste ersetzen“). */
  unchanged: number
  skipped: { employeeId: number; name: string; reason: DayTemplateSkipReason }[]
  /** Info 1 or Info 2 of the day already held another text and kept it. */
  infosKept: boolean
}

export interface ShiftChangeResult {
  template: TemplateDto
  /** Plan entries from applyFrom on that got the new times. */
  updated: number
  /** Plan entries left with the old times because the new ones would clash with other entries of that day. */
  skipped: number
  /** Template (Vorlage) entries that got the new times. */
  inTemplates: number
}

/** What the employee list shows beside each person beyond the basic list (one request, rights filtered on the server). */
export interface EmployeeListExtrasDto {
  employeeId: number
  /**
   * „Nächste Stufe“: only with employees.contractView (otherwise the key is absent). null = no level or no start of
   * employment entered; `final`: the top level is reached; else the next level and its day, with the state (`soon`: within
   * 30 days, `overdue`: the day has passed and the level is not entered yet).
   */
  level?: { final: true } | {
    final: false; fromLevel: number; level: number; on: IsoDate; state: 'later' | 'soon' | 'overdue'
    /** Days the step moved because Elternzeit does not count towards the level years (0 = none; § 17 Abs. 3 TVöD). */
    shiftDays: number
  } | null
  /** „in Probezeit bis …“: only with employees.contractView (otherwise absent); the last day while it runs, else null. */
  probationUntil?: IsoDate | null
  /** Mandatory appointments that are overdue, missing or due soon (empty = nothing open). */
  requirements: { typeId: number; typeName: string; state: DueRequirementDto['state']; dueOn: IsoDate | null }[]
  /** The Pflichttermin appointments ahead the person is meant for, one per kind („geplant am …“; absent without any). */
  plannedRequirements?: (PlannedRequirementDto & { typeId: number; typeName: string })[]
  /**
   * The Pflichtdokumente missing or expired (only types in folders the viewer may use; absent without any folder right;
   * empty = nothing missing).
   */
  requiredDocuments?: { typeId: number; name: string; state: 'missing' | 'expired' | 'entry'; certificate: boolean }[]
  /**
   * The notice on remaining leave: only with leave.overview (otherwise the key is absent); null outside the notice
   * window (1 October until the forfeiture date) or when the person has no leave left. `year` is the year whose
   * leave the notice is about. `open` also covers a notice that has to be read again.
   */
  forfeit?: {
    year: number; status: 'read' | 'open' | 'no_account'; readAt: string | null
    /** The date an Elternzeit moved the forfeiture to (§ 17 Abs. 2 BEEG; the notice of that leave); null = the usual notice. */
    protectedUntil: IsoDate | null
  } | null
}

/** One changed cell of an employee between two releases (texts as shown in the plan). */
export interface DutyChangeDto {
  date: IsoDate
  before: string
  after: string
}

/** Message to an employee that their released duties changed. */
export interface NotificationDto {
  id: number
  year: number
  month: number
  createdAt: string
  readAt: string | null
  changes: DutyChangeDto[]
}

/** Who was told about the changes of the latest release of a month, and who has read it. */
export interface ReleaseNotificationStatusDto {
  employeeId: number
  name: string
  readAt: string | null
  /** False when no user account is linked to the employee (nobody can read the message). */
  hasAccount: boolean
}

export type LeaveRequestStatus = 'open' | 'approved' | 'rejected' | 'withdrawn'
/**
 * 'vacation' = Urlaub (uses leave days), 'overtime_off' = Überstundenfrei (taken from the balance), 'training' =
 * Fortbildung and 'school' = Schule (no leave: approved, booked as „Abwesenheit eintragen“ books them).
 */
export type LeaveRequestKind = (typeof LEAVE_REQUEST_KINDS)[number]

/** The leave kinds „Abwesenheit eintragen“ writes into the plan: Urlaub, Sonderurlaub or Überstundenfrei (ÜF). */
export type LeaveEntryKind = 'vacation' | 'special_leave' | 'overtime_off'
/**
 * Everything „Abwesenheit eintragen“ writes: the leave kinds and Fortbildung, Schule (whole days without time, crediting
 * the daily target; they take no leave days).
 */
export type AbsenceEntryKind = LeaveEntryKind | 'training' | 'school'

/**
 * A period of one kind of entries (days: leave days for Urlaub, 24/31 December maybe half; else working days). Only the
 * employee's leave account lists Fortbildung and Schule; the leave lists („Alle Anträge und Urlaube“) never do.
 */
export interface LeaveEntryRange extends LeaveRange {
  kind: AbsenceEntryKind
  /**
   * Fortbildung only: entered by that appointment („Pflichttermin“ with „im Dienstplan eintragen“); it is changed in the
   * appointment, so the list offers neither „Bearbeiten“ nor „Entfernen“.
   */
  fromEvent?: { id: number; title: string }
  /**
   * Fortbildung or Schule entered by hand with a time or „Ganze Dauer anrechnen“ (plan cell features): listed with
   * „Entfernen“ but without „Bearbeiten“ (the dialog would drop the time).
   */
  timed?: true
  /**
   * Sonderurlaub only, and only for Leitung/Träger (employees.sickness) or the employee themselves: the reason of the
   * period (a key of SPECIAL_LEAVE_REASONS or null, and the free text); missing otherwise.
   */
  reason?: { key: string | null; text: string | null }
}

/** „Urlaub eintragen“: the days written, and the days kept because another absence (Krank, Fortbildung …) holds them. */
export interface LeaveEntryResultDto {
  booked: number
  keptAbsences: number
  /** Sonderurlaub entered again with a reason: the days that already held it and got the new reason (missing = none). */
  reasonUpdated?: number
}

/**
 * A period changed with „Bearbeiten“: as entering the new one (days booked, kept absences, Sonderurlaub reasons), and
 * `freed`: the days of the old period that are empty afterwards.
 */
export interface LeaveEditResultDto extends LeaveEntryResultDto {
  freed: number
}

/** A removed leave period: the days removed, and the days of the period booked by a closure (they stay). */
export interface LeaveRemovalResultDto {
  removed: number
  keptClosureDays: number
}

export interface LeaveRequestDto {
  id: number
  employeeId: number
  name: string
  startDate: IsoDate
  endDate: IsoDate
  note: string
  status: LeaveRequestStatus
  kind: LeaveRequestKind
  createdAt: string
  decidedAt: string | null
  decidedBy: string | null
  decisionNote: string
  /**
   * Leave days the range uses: the employee's working days in it (without holidays, closures and days off), 24 and 31
   * December as half a day where the home facility counts them so (can be x.5). Überstundenfrei, Fortbildung, Schule: the
   * working days.
   */
  workdays: number
  /** Days of the range on which more people than allowed would be on leave (open requests only). */
  overLimitDates: IsoDate[]
  /**
   * Own list only („Mein Urlaub“): decided in the last 14 days and not seen there since – shown on top as „Rückmeldung zu
   * deinem Urlaubsantrag“ (opening the page marks it seen).
   */
  newDecision?: true
}

/** 24 and 31 December: a whole leave day, half a leave day, or paid free (no leave, like a public holiday for the staff). */
export const EVE_LEAVE_OPTIONS = ['whole', 'half', 'paid'] as const
export type EveLeave = (typeof EVE_LEAVE_OPTIONS)[number]

/** How the facility counts leave (Einstellungen → Dienstplan; the Träger changes it, the Leitung reads it). */
export interface LeaveCountingDto {
  /** „Wir arbeiten nach TVöD SuE“: 24 and 31 December are paid free (TVöD § 6 Abs. 3), whatever eveLeave says. */
  tvoedSue: boolean
  /** The facility's own choice for 24 and 31 December, effective while tvoedSue is off (kept while it is on). */
  eveLeave: EveLeave
  /**
   * The first year a change saved today applies to: this year until 23 December, then the next (shared/domain/eveRules.ts
   * effectiveEveYear). Set by the server (ignored in a PUT).
   */
  effectiveYear: number
  /** How 24 and 31 December count per year (the history, oldest first; ignored in a PUT). */
  rules: EveRule[]
}

/** The facility's notice on remaining leave (Einstellungen → Dienstplan; Leitung and Träger change it). */
export interface LeaveForfeitSettingsDto {
  /** Remaining leave lapses on this day of the year after (January to September). */
  day: number
  month: number
  /** The notice text with ‹Tage›, ‹Jahr›, ‹Verfall› (the default text while the facility has none of its own). */
  text: string
  isDefaultText: boolean
}

/** The notice on remaining leave an employee sees (from 1 October until the forfeiture date), placeholders filled. */
export interface LeaveForfeitNoticeDto {
  /** The year the remaining leave comes from. */
  year: number
  days: number
  forfeitDate: IsoDate
  text: string
}

/** „Mein Urlaub“'s short line: what lapses when (server/services/leaveForfeit.ts myLeaveForfeitInfo). */
export interface MyLeaveForfeitInfo {
  /**
   * While the year asked for is the current one: the first notice on remaining leave of today, read or not (the days
   * of `year` still to take until `forfeitDate`); null outside its window or without days left.
   */
  remaining: { year: number; days: number; forfeitDate: IsoDate } | null
  /** The day the carry-over into the year asked for lapses (the year before's forfeiture date, an Elternzeit moving it). */
  carryForfeitDate: IsoDate
}

/** The own leave account of a year (GET /api/my/leave) with what lapses when. */
export type MyLeaveAccountDto = LeaveAccountDto & MyLeaveForfeitInfo

export interface MyLeaveForfeitDto {
  /** Null: nothing to show (outside the window, no days left, already read for the year, no employee). */
  notice: LeaveForfeitNoticeDto | null
}

/** One person in „Hinweis auf Resturlaub ‹Jahr›“ („Kalender & Urlaub“). */
export interface LeaveForfeitRowDto {
  employeeId: number
  name: string
  /** The days left as of today (after the forfeiture date: as of that day, i.e. what lapsed). */
  days: number
  /** The person's own forfeiture date when an Elternzeit moved it (§ 17 Abs. 2 BEEG); null = the facility's. */
  protectedUntil: IsoDate | null
  /**
   * read: „Gelesen“ clicked (the latest receipt still covers the notice); reopened: read, but now more days or another
   * forfeiture date/text, so it shows again; open: has an account, not read yet; no_account: no active account, tell in
   * writing.
   */
  status: 'read' | 'reopened' | 'open' | 'no_account'
  /** When „Gelesen“ was last clicked (ISO timestamp) and the days the notice named then. */
  readAt: string | null
  readDays: number | null
}

export interface LeaveForfeitListDto {
  year: number
  /** The first day the employees see the notice (1 October of the year) and the forfeiture date in the year after. */
  noticeFrom: IsoDate
  forfeitDate: IsoDate
  /** False before the window of the year (today before noticeFrom): nobody is listed yet. */
  started: boolean
  rows: LeaveForfeitRowDto[]
}

/** Module state as far as the viewer may know it. */
export interface LeaveSettingsDto {
  enabled: boolean
  maxConcurrent: number | null
  /** Accounts responsible for leave planning (only sent to managers). */
  plannerIds: number[]
  /** The viewer may see the planning page and decide requests. */
  isPlanner: boolean
  /** Open requests for the menu badge: for the chosen planners (the Träger only while nobody is chosen), else 0. */
  openCount: number
}

/** What a request would mean, shown before sending. */
export interface LeaveRequestPreviewDto {
  /** Leave days the request uses (as LeaveRequestDto.workdays). */
  workdays: number
  /** Leave days left in the start year after this request (null: no entitlement recorded, or not Urlaub). */
  availableAfter: number | null
  overLimitDates: IsoDate[]
  /** Überstundenfrei only: the minutes the request takes from the balance (the daily targets of its days). */
  minutesTaken?: number
  /**
   * Überstundenfrei only: the balance as of today minus this request, the person's other open Überstundenfrei requests
   * and Überstundenfrei already planned after today.
   */
  balanceAfter?: number
}

/**
 * „Kalender & Urlaub“ for a leave planner (`/api/leave-planning?summary=1`): people on leave per day, the limit and the
 * open requests to decide; whoever edits the calendar gets the year calendar itself from /api/calendar.
 */
export interface LeavePlanningSummaryDto {
  /** People on leave (planned + open requests) per day. */
  counts: Record<IsoDate, number>
  maxConcurrent: number | null
  openRequests: LeaveRequestDto[]
}

/** The same with the year calendar of leave and open requests (`/api/leave-planning`: a planner without calendar.edit). */
export interface LeavePlanningDto extends LeavePlanningSummaryDto {
  calendar: YearCalendarDto
}

/** „Alle Anträge und Urlaube“: a request status, or 'direct' = leave entered directly („direkt eingetragen“, no request). */
export type LeaveYearStatus = LeaveRequestStatus | 'direct'

/** The filters of „Alle Anträge und Urlaube“ (missing or null = all). */
export interface LeaveYearListFilter {
  employeeId?: number | null
  /** Fortbildung and Schule: only their requests (they have no leave days). */
  kind?: AbsenceEntryKind | null
  status?: LeaveYearStatus | null
}

/** A request in „Alle Anträge und Urlaube“. */
export interface LeaveYearRequestDto extends LeaveRequestDto {
  /** The viewer may approve or reject it there: open, and not the own request (the Träger decides their own too). */
  canDecide: boolean
}

/**
 * One leave period of a person in „Alle Anträge und Urlaube“ and where it comes from: an approved request („Antrag
 * genehmigt am …“), entered directly in the plan or the year calendar („direkt eingetragen“), or a closure as leave.
 * Days: as the leave account counts them (closures: the leave days the closure took).
 */
export interface LeaveYearRangeDto extends Omit<LeaveEntryRange, 'kind' | 'fromEvent' | 'timed'> {
  /** Leave only: Fortbildung and Schule are no leave. */
  kind: LeaveEntryKind
  origin: 'request' | 'direct' | 'closure'
  /** origin 'request': the approved request and when it was decided (ISO timestamp). */
  requestId: number | null
  decidedAt: string | null
  /** origin 'closure': the closure's name. */
  closureLabel: string | null
}

export interface LeaveYearPersonDto {
  employeeId: number
  name: string
  /** The leave account of the year (Anspruch, genommen, verplant, frei verfügbar), as „Urlaubsübersicht“ shows it. */
  account: LeaveAccount
  hasEntitlement: boolean
  /** The one-off extra days of the year with their reasons (see LeaveAccountDto.extraDays). */
  extraDays: LeaveExtraDaySummary[]
  /** „Urlaub nur an Schließtagen“ (see LeaveAccountDto.closureOnly); null for anyone else. */
  closureOnly: ClosureOnlyLeave | null
  ranges: LeaveYearRangeDto[]
}

/**
 * „Kalender & Urlaub“ → „Alle Anträge und Urlaube“: the facility's requests touching the year and every person's leave
 * periods of the year, filtered on the server (see LeaveYearListFilter).
 */
export interface LeaveYearListDto {
  year: number
  /** The staff of the year, for the person filter (unfiltered). */
  employees: { id: number; name: string }[]
  requests: LeaveYearRequestDto[]
  /** With a kind or status filter only the people with periods left; without, everyone of the year. */
  people: LeaveYearPersonDto[]
}

/** A kind of mandatory appointment or proof (Pflichttermin) of a facility. */
export interface RequirementTypeDto {
  id: number
  name: string
  /** Due again every this many months (null = needed once). */
  intervalMonths: number | null
  /** The second record is due this many months after the first (null = after intervalMonths; Betriebsarzt: 12). */
  firstIntervalMonths: number | null
  /** The key of a built-in kind (BUILTIN_REQUIREMENTS, e.g. 'company_doctor'), null for the facility's own. */
  builtinKey: string | null
  sortOrder: number
}

/** One appointment kept or proof shown: the day, and an optional note. */
export interface RequirementRecordDto {
  id: number
  date: IsoDate
  note: string | null
}

export interface TrainingDto {
  id: number
  date: IsoDate
  title: string
  note: string | null
}

/**
 * An employee's emergency contact as entered (by Leitung and Träger, or by the employee themselves for their own); name
 * and phone are required.
 */
export interface EmergencyContactInput {
  name: string
  relation: string
  phone: string
  phone2: string
  note: string
}

/** A stored contact with who changed it last and when (both null for contacts entered before this was recorded). */
export type EmergencyContactDto = EmergencyContactInput & { id: number; updatedAt: string | null; updatedByName: string | null }

export type EmergencyContactChangeAction = 'added' | 'changed' | 'deleted' | 'reordered'

/** One change to an employee's emergency contacts (employee page): who, when, what kind; no old values. */
export interface EmergencyContactChangeDto {
  at: string
  byName: string
  action: EmergencyContactChangeAction
}

/** One active employee with their emergency contacts in call order (print list „Notfallkontakte aller Mitarbeiter“). */
export interface EmergencyContactListRowDto {
  employeeId: number
  name: string
  contacts: EmergencyContactDto[]
}

/**
 * Whether an employee agreed that colleagues see their emergency contacts at the facility tablet. `source` says who
 * gave it ('self': in the app, 'written': the Leitung recorded a written declaration); `date` is its day. `selfOnly`:
 * the employee gave it themselves, so only they withdraw it. `earliestWrittenDate`: after a withdrawal by the employee a
 * written consent counts only with a later date (null without such a withdrawal).
 */
export interface EmergencyConsentDto {
  consent: boolean
  source: 'self' | 'written' | null
  date: IsoDate | null
  hasAccount: boolean
  selfOnly: boolean
  earliestWrittenDate: IsoDate | null
}

/** Recording a written consent needs its day (not in the future); withdrawing needs none. */
export interface EmergencyConsentInput {
  consent: boolean
  date?: IsoDate
}

/** An employee with consent and their contacts for the tablet: no note, nothing else. */
export interface TabletStaffEmergencyDto {
  employeeId: number
  name: string
  contacts: Array<{ name: string; relation: string; phone: string; phone2: string }>
}

/** „Notfallkontakte Team“ from the tablet's start page (name and PIN, no unlock): the list and how long it stays. */
export interface TabletStaffEmergencyOpenDto {
  contacts: TabletStaffEmergencyDto[]
  /** The list hides itself after this many seconds: the facility's lock time, at most 2 minutes. */
  closeAfterSeconds: number
}

/** A kind as it stands for one employee: the newest record counts. */
export interface EmployeeRequirementKindDto {
  type: RequirementTypeDto
  state: RequirementState
  /** Date of the newest record (null = none). */
  lastDate: IsoDate | null
  /** When the next one is due (null without a record or for a kind needed once). */
  dueOn: IsoDate | null
  /** The history, newest first. */
  records: RequirementRecordDto[]
  /**
   * Only on the follow-up examination (§ 33 JArbSchG) while its employment ban applies today (§ 33 Abs. 3: 14 months
   * after the start, under 18, no record): the ban's first day.
   */
  employmentBanFrom?: IsoDate
  /** The next Pflichttermin appointment of this kind the employee is meant for („geplant am …“; absent without one). */
  planned?: PlannedRequirementDto
}

/** A Pflichttermin appointment not yet over (its last day today or later) and not confirmed: „geplant am …“. */
export interface PlannedRequirementDto {
  eventId: number
  date: IsoDate
  endDate: IsoDate | null
}

/** Mandatory appointments (every kind of the employee's facility) and trainings (newest first) of one employee. */
export interface EmployeeRequirementsDto {
  kinds: EmployeeRequirementKindDto[]
  trainings: TrainingDto[]
}

/**
 * An employee's own view (read-only): per kind of their facility the newest date, when the next is due, whether it is
 * „fällig“ (`due`: overdue, or never entered after the first 4 weeks – exactly what the start page counts,
 * shared/domain/requirements.ts dueForMe) and the next Pflichttermin appointment planned for them in the calendar
 * (`planned`, only its days; null without one), and their trainings, newest first. No finer state (the early warning
 * „bald fällig“ is for Leitung and Träger only), no history and none of the notes the Leitung typed.
 */
export interface MyRequirementsDto {
  kinds: {
    type: Pick<RequirementTypeDto, 'id' | 'name' | 'intervalMonths' | 'firstIntervalMonths'>
    lastDate: IsoDate | null
    dueOn: IsoDate | null
    due: boolean
    planned: Pick<PlannedRequirementDto, 'date' | 'endDate'> | null
  }[]
  trainings: Pick<TrainingDto, 'id' | 'date' | 'title'>[]
}

/** A row of the notice for Leitung and Träger: a kind that is overdue, missing or due soon for an employee. */
export interface DueRequirementDto {
  employeeId: number
  employeeName: string
  typeId: number
  typeName: string
  state: Exclude<RequirementState, 'ok'>
  dueOn: IsoDate | null
}

/** Why a child is away on a day (child attendance). */
export type AbsenceKind = 'sick' | 'vacation' | 'excused'

/** A child's status on a day: not here yet, here, picked up, away with a kind, or unexcused (past care day, nothing entered). */
export type AttendanceStatus = 'not_yet' | 'present' | 'gone' | AbsenceKind | 'unexcused'

/** One cell of the month table: present (here or picked up), an absence kind, unexcused, or empty. */
export type MonthCell = 'present' | AbsenceKind | 'unexcused' | 'none'

/** A registered person picking a child up: one of its contacts allowed to, or a person announced for that day. */
export interface AttendanceRegisteredPickup {
  kind: 'contact' | 'announcement'
  id: number
}

/** A person neither registered nor announced, typed by hand ("Andere Person"), with whom it was agreed ("Rücksprache mit"). */
export interface AttendanceOtherPickup {
  kind: 'other'
  name: string
  confirmedWith?: string
}

/** The person picking a child up. */
export type AttendancePickupChoice = AttendanceRegisteredPickup | AttendanceOtherPickup

/** A person the "Geht" dialog offers (never one with a contact ban; see `pickupOffer`). */
export interface AttendancePickupOption extends AttendanceRegisteredPickup {
  name: string
  /** The contact's relation (e.g. "Großmutter"); '' for an announced person or a viewer who may not read the record. */
  relation: string
  /** Announced for the day: every announced person, and a contact who was announced as well. */
  announced: boolean
}

/**
 * One stay of a child on a day; `left` null while the child is here, `pickedUpBy` the name as it was. `pickedUpOther`:
 * the person was typed by hand ("nicht hinterlegt"), `pickedUpConfirmedWith` its "Rücksprache mit" ('' = none).
 */
export interface AttendanceStayDto {
  id: number
  arrived: Minutes
  left: Minutes | null
  pickedUpBy: string | null
  pickedUpOther: boolean
  pickedUpConfirmedWith: string
}

export interface AttendanceAnnouncementDto {
  id: number
  name: string
  announcedBy: string
}

/** A row of the day list: an active child of the facility on the day. */
export interface AttendanceChildDto {
  childId: number
  /** "Nachname, Vorname". */
  name: string
  /** The name parts, for the search field of the day list. */
  firstName: string
  lastName: string
  /** The child's group on the day (null = none). */
  groupId: number | null
  /**
   * The viewer may write all of the child's day: its group on the day is the viewer's own group (or the viewer has no
   * group access). Otherwise only coming, going and announcing a pickup person are possible.
   */
  own: boolean
  /** The viewer may open the child's record (its current group is visible to the viewer); the name links to it. */
  recordReadable: boolean
  status: AttendanceStatus
  stays: AttendanceStayDto[]
  plannedPickup: Minutes | null
  broughtBy: string
  absence: AbsenceKind | null
  /** "Was ist heute passiert". */
  note: string
  /** From the record, for the info column. */
  allergies: string
  /** From the record (Gesundheit → Gesundheitshinweise), for the info column like the allergies. */
  healthNotes: string
  /** From the record (Gesundheit → Medikamente), for the info column like the allergies. */
  medications: string
  /**
   * Per meal of the day (`AttendanceDayDto.meals`, by `mealId`): counted for it (automatically or by hand); `manual` = set
   * by hand for the day.
   */
  meals: Record<number, { counted: boolean; manual: boolean }>
  /** From the record's consent "Darf mit Insektenschutz eingesprüht werden" (null = open). */
  insectRepellent: boolean | null
  announcements: AttendanceAnnouncementDto[]
  pickupOptions: AttendancePickupOption[]
  /** The end of the child's care type (the suggested planned pickup when it arrives); null without a care type. */
  careEnd: Minutes | null
  /** The names of the child's contacts without a contact ban (offered for "Bringperson"). */
  bringOptions: string[]
  /** The names of the child's contacts without "darf abholen" and without a contact ban (a hint when typed as "Andere Person"). */
  noPickupContacts: string[]
  /** The child has a contact with a contact ban; the notes are for the "Geht" dialog only, never the info column. */
  hasContactBan: boolean
  contactBanNotes: string[]
  pickupOverdue: boolean
  /** An entry of the day was changed or removed after it was made (see the history). */
  changed: boolean
  /** An open § 34 IfSG case since this day or earlier: „Kommt“ is blocked until the readmission (null = none). */
  ifsg: AttendanceIfsgDto | null
  /**
   * The record moved to another facility on this day and has an entry of the day (a stay or an absence): listed here
   * read-only with „gewechselt in ‹Einrichtung›“ (`own` false, no stamping, no announcing, no IfSG); null otherwise.
   * `facilityName`: where the child ended up that day (a same-day chain followed); `back`: that is this facility again
   * (moved and back the same day, „verschoben und am selben Tag zurück“).
   */
  movedAway: { facilityName: string; back: boolean } | null
}

/**
 * The open § 34 IfSG case of a child in the day list. Whoever may not know the disease (another group's staff, readers
 * without the attendance right) gets only the block: disease, kind, texts, the earliest day and the proof are null.
 */
export interface AttendanceIfsgDto {
  caseId: number
  disease: string | null
  diseaseName: string | null
  kind: IfsgKind | null
  /** The readmission text of the kind, and the condition besides the earliest day („und symptomfrei“). */
  text: string | null
  condition: string | null
  /** The earliest readmission by the date rule (null: no rule, its date not known, or hidden). */
  earliest: IsoDate | null
  proof: IfsgProof | null
  /** The viewer may confirm the readmission (Leitung/Träger, the child's own group). */
  canReadmit: boolean
  /** The facility asks for a written attest with a medical judgement („Schriftliches Attest verlangen“). */
  requireAttest: boolean
  /**
   * § 34 forbids the visit (false: a local disease that is only a recommendation – no block, a yellow hint; the
   * disease's name is shown then as well). Always true when the disease is hidden.
   */
  binding: boolean
  /** Where the readmission comes from (null when hidden): the RKI or the local health office. */
  source: 'rki' | 'local' | null
  /** The facility's health office (name and phone, empty when not set), for the readmission rules and „Rücksprache“. */
  healthOffice: { name: string; phone: string }
  /** The case data to correct it (null when hidden): the day it was entered, onset, chosen date rule and its date. */
  reportedOn: IsoDate | null
  onsetDate: IsoDate | null
  ruleVariant: string | null
  /** The chosen date rule as the case stores it (its snapshot; it may no longer be among today's rules). */
  rule: IfsgCaseRuleDto | null
  ruleDate: IsoDate | null
  /** The day of the readmission when the shown day lies inside a ban that is over by now (a correction of an earlier day). */
  readmittedOn: IsoDate | null
}

/** A case's date rule as stored: readmission at the earliest `days` after the anchor day. */
export interface IfsgCaseRuleDto {
  anchor: IfsgAnchor
  days: number
  label: string
  condition: string
}

/** The facility's § 34 IfSG rules for the dialogs (`ifsgRulesFor`), the attest setting and the health office. */
export interface IfsgRulesDto {
  requireAttest: boolean
  diseases: IfsgDisease[]
  healthOffice: { name: string; phone: string }
}

/** The facility's § 34 IfSG setting (Leitung/Träger): the written attest and the local health office. */
export interface IfsgSettingsDto {
  requireAttest: boolean
  healthOfficeName: string
  healthOfficePhone: string
}

/**
 * A local rule as sent (Leitung/Träger): every field optional, null or left out = the RKI value; empty texts count as
 * none. `name`/`notifiable` only for a local disease.
 */
export interface IfsgLocalRuleInput {
  name?: string | null
  notifiable?: boolean | null
  text?: string | null
  rules?: IfsgLocalDateRule[] | null
  proof?: IfsgProof | null
  notify?: boolean | null
  householdText?: string | null
  householdExclusion?: boolean | null
  note?: string | null
  hint?: string | null
}

/** „Wiederzulassung (Gesundheitsamt)“: the health office and per disease the RKI, local and merged rule. */
export interface IfsgLocalRulesDto {
  healthOffice: { name: string; phone: string }
  rows: {
    key: string
    /** null for a local disease. */
    rki: IfsgDisease | null
    local: IfsgLocalRule | null
    merged: IfsgDisease
    /** What the merged rule changes against the RKI („abweichend vom RKI“); null when nothing. */
    difference: IfsgDifference | null
    /** A case of the facility uses the disease (a local disease cannot be removed then). */
    used: boolean
  }[]
}

/** A document of the local health office (the file is fetched apart, in the app only at the tablet). */
export interface IfsgDocumentDto {
  id: number
  title: string
  mimeType: string
  size: number
  uploadedAt: string
}

/** The parents' declaration („Elternerklärung“) of a case, printed by the facility. */
export interface IfsgDeclarationDto {
  caseId: number
  facilityName: string
  childName: string
  diseaseName: string
  /** 'lice': head lice – the parents confirm the treatment themselves; 'declaration': the § 34 form with the physician. */
  form: 'declaration' | 'lice'
}

/**
 * A new § 34 IfSG case of a child, entered on an attendance day (`date`, not ahead): the disease of the facility's
 * rules, a kind it allows, the onset, and optionally the date rule with the date it counts from.
 */
export interface IfsgCaseInput {
  childId: number
  date: IsoDate
  disease: string
  kind: IfsgKind
  onsetDate: IsoDate
  ruleVariant: string | null
  ruleDate: IsoDate | null
}

/**
 * A change of a case; left out = kept. The dates and the rule: Leitung/Träger and the child's own group; the
 * notification of the health office, the physician's report and closing: Leitung/Träger only.
 */
export interface IfsgCaseUpdateInput {
  onsetDate?: IsoDate
  ruleVariant?: string | null
  ruleDate?: IsoDate | null
  healthOfficeNotifiedOn?: IsoDate | null
  physicianReported?: boolean
  ended?: boolean
}

/** The readmission: its day (not ahead), a note, and the confirmation that it lies before the earliest day. */
export interface IfsgReadmitInput {
  readmittedOn: IsoDate
  note: string
  confirmEarly: boolean
}

/** A § 34 IfSG case as Leitung and Träger see it (overview, notice). */
export interface IfsgCaseDto {
  id: number
  childId: number
  /** „Vorname Nachname“. */
  childName: string
  groupName: string
  disease: string
  diseaseName: string
  kind: IfsgKind
  reportedOn: IsoDate
  onsetDate: IsoDate
  ruleVariant: string | null
  ruleDate: IsoDate | null
  earliest: IsoDate | null
  text: string
  proof: IfsgProof
  createdByName: string
  createdAt: string
  readmittedOn: IsoDate | null
  readmissionNote: string
  readmittedByName: string
  /** The attest stored as a child document (null = none, or deleted since). */
  attachmentId: number | null
  healthOfficeNotifiedOn: IsoDate | null
  physicianReported: boolean
  ended: boolean
  /** Not readmitted and not closed: „Kommt“ is blocked. */
  open: boolean
  /** The Leitung still has to notify the health office (§ 34 Abs. 6). */
  notifyDue: boolean
  /** The chosen date rule as the case stores it (see AttendanceIfsgDto.rule). */
  rule: IfsgCaseRuleDto | null
}

/** The parent notice („Aushang“) of a case: no names, the group, the disease, a short hint, the facility and the day. */
export interface IfsgNoticeDto {
  caseId: number
  facilityName: string
  groupName: string
  diseaseName: string
  hint: string
  reportedOn: IsoDate
}

export interface AttendanceCountsDto {
  present: number
  gone: number
  /** Sick, vacation, excused and unexcused. */
  absent: number
  notYet: number
  /** Per meal of the day (by `mealId`): the children counted for it. */
  meals: Record<number, number>
}

/** A row of the meal summary: one group of the day list. */
export interface AttendanceSummaryRowDto {
  /** As in `AttendanceDayDto.groups` (null = the children without group, with an empty name). */
  groupId: number | null
  name: string
  /** Children here or already gone today (status `present` or `gone`). */
  here: number
  /** Per meal of the day (by `mealId`): the group's children counted for it. */
  meals: Record<number, number>
}

export interface AttendanceDayDto {
  date: IsoDate
  /** A weekday that is no public holiday of the facility and no closure day. */
  isCareDay: boolean
  /** The meals on this date, with the name and time valid then (by time, then name); empty without meals. */
  meals: DayMeal[]
  recordBroughtBy: boolean
  counts: AttendanceCountsDto
  /** The groups of the listed children in the groups' order; `id: null` (children without group) last, with an empty name. */
  groups: { id: number | null; name: string }[]
  /** The children here and the meal counts per group, one row per entry of `groups`, in that order. */
  summary: AttendanceSummaryRowDto[]
  children: AttendanceChildDto[]
  /** Stays of the 14 days before that were never closed ("nicht ausgestempelt"). */
  openStays: { date: IsoDate; childId: number; name: string }[]
  /** Every group of the facility in the groups' order (to choose from for „Gruppen zusammenlegen“). */
  facilityGroups: { id: number; name: string }[]
  /** The groups merged right now; only for today (Berlin), empty for any other day. */
  merges: GroupMergeDto[]
  /** The viewer may write attendance (children.attendance): stamp, merge groups and end a merge. */
  canAttend: boolean
}

/** Groups merged at the edge times („Gruppen zusammenlegen“): the list shows one section of their children here now. */
export interface GroupMergeDto {
  id: number
  /** Two or more groups of the facility, in the groups' order. */
  groupIds: number[]
  /** Every listed child whose group of the day is one of them, in the facility's child order (see `mergedPresent`). */
  childIds: number[]
  createdByName: string
  createdAt: string
}

export interface GroupMergeInput {
  /** Today (Berlin); any other day is refused. */
  date: IsoDate
  groupIds: number[]
}

/** One entry of a day's history: one field, its value before and after (text, '' = empty), who and when. */
export interface AttendanceChangeDto {
  id: number
  field: string
  before: string
  after: string
  changedAt: string
  changedByName: string
}

export interface AttendanceArriveInput {
  childId: number
  date: IsoDate
  time: Minutes
  /** Required by the service (400 planned_pickup_required when missing). */
  plannedPickup?: Minutes | null
  broughtBy?: string
}

export interface AttendanceLeaveInput {
  childId: number
  date: IsoDate
  time: Minutes
  /** Required by the service (400 pickup_person_required when missing). */
  pickup?: AttendancePickupChoice | null
}

/**
 * A person announced for one day: typed by `name`, or chosen from the child's contacts with "darf abholen"
 * (`contactId`; the name is then the contact's and `name` is ignored – the announcement stores the name only).
 */
export interface AttendanceAnnouncementInput {
  childId: number
  date: IsoDate
  name: string
  announcedBy: string
  contactId?: number | null
}

/** An absence for every care day from `from` to `to` without a stay; `kind: null` clears it. */
export interface AttendanceAbsenceInput {
  childId: number
  from: IsoDate
  to: IsoDate
  kind: AbsenceKind | null
}

/**
 * The fields of a day to change; left out = unchanged. `meals`: ticks by `mealId` of meals on that day (400
 * meal_not_on_day otherwise), null = back to automatic; a meal left out keeps its tick.
 */
export interface AttendanceDayInput {
  childId: number
  date: IsoDate
  plannedPickup?: Minutes
  broughtBy?: string
  note?: string
  meals?: Record<number, boolean | null>
}

/** A corrected stay; a new pickup person may be given, closing an open stay needs one. */
export interface AttendanceStayInput {
  arrived: Minutes
  left: Minutes | null
  pickup?: AttendancePickupChoice
}

/** One child's row in one group of the month table; `cells` has an entry for each day of the month the child was active in that group. */
export interface AttendanceMonthChildDto {
  childId: number
  /** "Nachname, Vorname". */
  name: string
  cells: Record<IsoDate, MonthCell>
  sums: Record<Exclude<MonthCell, 'none'>, number>
  /** The free text of the child for this month ("Bemerkung"). */
  remark: string
  /** The viewer may change the remark: one of the child's groups on an active day of the month is the viewer's own. */
  remarkEditable: boolean
  /** The viewer may open the child's record (its current group is visible to the viewer); the name links to it. */
  recordReadable: boolean
  /** The record moved away on this day of the month (its last cell, see AttendanceChildDto.movedAway); null otherwise. */
  movedAway: { date: IsoDate; facilityName: string; back: boolean } | null
}

/** The month table (spec §4): one table per group in the groups' order, children without a group last (`id: null`, empty name). */
export interface AttendanceMonthDto {
  year: number
  month: number
  /** Every day of the month; `grey` = weekend, public holiday of the facility or closure day. */
  days: { date: IsoDate; grey: boolean }[]
  groups: { id: number | null; name: string; children: AttendanceMonthChildDto[] }[]
}

export interface AttendanceMonthRemarkInput {
  childId: number
  /** YYYY-MM. */
  month: string
  remark: string
}

/** The attendance settings of a facility (spec §6); the meals are set apart (MealSettingsDto). */
export interface AttendanceSettingsDto {
  recordBroughtBy: boolean
  /** Attendance is recorded from this day on ("Anwesenheit erfasst ab"; null = not yet): only from then on is a day unexcused. */
  attendanceSince: IsoDate | null
}

/** A change of a meal that starts today or later (a new name or time, a new meal, or `removed` = gone from then on). */
export interface PlannedMealDto {
  versionId: number
  mealId: number
  validFrom: IsoDate
  name: string
  time: Minutes
  removed: boolean
  /**
   * Taking this change back leaves the meal away on `validFrom` (a new meal, or one brought back after a removal): for
   * a change of today, today's ticks of the meal are lost.
   */
  cancelRemovesMeal: boolean
}

/** The facility's meals: those of today (by time, then name) and the changes from today on (by date, then time). */
export interface MealSettingsDto {
  current: DayMeal[]
  planned: PlannedMealDto[]
}

// ---- Group book: weekly overview (Wochenübersicht) ----

/** A free text of the weekly overview with who changed it last; empty and without a person while nothing was entered. */
export interface GroupBookNoteDto {
  text: string
  updatedAt: string | null
  updatedByName: string | null
}

/** Why a day of the weekly overview is greyed: a public holiday of the facility's state (the client names it) or a closure day. */
export type GroupDayLabel = { kind: 'holiday'; key: HolidayKey } | { kind: 'closure'; label: string }

/** A group of the weekly overview's group choice with what the viewer may do there. */
export interface GroupBookGroupDto { id: number; name: string; right: 'write' | 'read' }

/** One week (Monday to Friday) of a group's weekly overview. */
export interface GroupWeekDto {
  groupId: number
  groupName: string
  facilityName: string
  /** The week's Monday. */
  weekStart: IsoDate
  weekNumber: number
  /** "Wochenthema / geplant". */
  theme: GroupBookNoteDto
  /** Monday to Friday: the day's label (holiday or closure, null on an ordinary day) and the "Was haben wir gemacht" text. */
  days: { date: IsoDate; label: GroupDayLabel | null; note: GroupBookNoteDto }[]
  canWrite: boolean
  /** The groups the viewer may see, in the facility's order. */
  groups: GroupBookGroupDto[]
}

export interface GroupBookWeekInput { groupId: number; weekStart: IsoDate; text: string }
export interface GroupBookDayInput { groupId: number; date: IsoDate; text: string }

/** One change of a weekly overview field: what it was and what it is now, who and when. */
export interface GroupBookChangeDto {
  id: number
  before: string
  after: string
  changedAt: string
  changedByName: string
}

/** One value of the staffing preset the Träger may change (see shared/domain/staffing/overrides.ts). */
export interface StaffingValueDto {
  path: string
  /** The state's value in the version valid today. */
  preset: number
  /** The value that counts: the Träger's override, else the preset. */
  value: number
  overridden: boolean
}

/** A stored override: the Träger's value and the preset value it replaced. */
export interface StaffingStoredOverrideDto {
  path: string
  value: number
  preset: number
}

/** The answer of a reset: `droppedOthers` = what was left did not fit together any more, so every override went. */
export interface StaffingResetDto extends StaffingSettingsDto {
  droppedOthers: boolean
}

/** Einstellungen → Personalschlüssel: the state's preset valid today, the Träger's overrides and the result. */
export interface StaffingSettingsDto {
  land: GermanState
  validFrom: IsoDate
  source: string
  confidence: Confidence
  note: string | null
  method: StaffingMethod
  /** false = presence rules only (HB): no monthly Soll/Ist. */
  periodCheck: boolean
  preset: StaffingRuleSet
  /** The preset with the overrides that apply to it. */
  effective: StaffingRuleSet
  /** Every value the Träger may change, in the order of the rule set. */
  values: StaffingValueDto[]
  /**
   * The overrides that apply today, by path – what PUT takes back. Stored overrides that do not apply today are only in
   * `ignored`; PUT keeps them (they may still count for earlier months) until DELETE ?path= removes them.
   */
  overrides: Record<string, number>
  /** Stored overrides the version valid today has no place for, or whose preset value the law changed since. */
  ignored: StaffingStoredOverrideDto[]
  /** Overrides that apply today but lapse with a later version of the law (to warn in advance). */
  upcomingIgnored: (StaffingStoredOverrideDto & { validFrom: IsoDate })[]
  /** Every version of the state's preset (oldest first), to show upcoming changes. */
  versions: { validFrom: IsoDate; source: string; confidence: Confidence }[]
  /** Only the Träger changes the values; the Leitung reads them. */
  canEdit: boolean
}

/** The figures of one row of the Personalschlüssel tab (a group, the row without a group, or the facility total). */
export interface StaffingFiguresDto {
  /** Contract children counted in the month as the Belegung counts them; `u3` = under 3 on the month's first day. */
  children: { total: number; u3: number }
  /** Soll: required full-time positions (sum of the counting lines) with every line, shown-only ones (Leitung) included. */
  required: { fte: number; demandFte: number; fachkraftFte: number; lines: RequirementLine[] }
  /**
   * Ist: planned full-time positions of the month (planned working hours on care days × counting share); all null in a
   * presence-only state (HB), where there is nothing to compare.
   */
  planned: { fte: number | null; fachkraftFte: number | null; unqualifiedFte: number | null }
  /** Ist − Soll; null in a presence-only state. */
  diff: number | null
  /** Ist reaches Soll (tie-safe); null = nothing to check (presence-only state, or no care day in the month). */
  ok: boolean | null
  quotas: QuotaLine[]
  /** Children no demand row matched (e.g. the group type is missing). */
  unmatchedChildren: number
  /** Names of the planned staff without a qualification (counted at their share, never as Fachkraft), sorted. */
  staffWithoutQualification: string[]
  /** Children without a care type: they do not count for the Soll. */
  childrenWithoutCareType: number
}

export interface StaffingRowDto extends StaffingFiguresDto {
  /** null = the children and duties without a group (only listed when there are some). */
  groupId: number | null
  /** The group's name; empty for the row without a group (the client labels it). */
  name: string
  groupType: string | null
}

/** The Personalschlüssel tab of a month: per group, the facility total and the state's rules that applied. */
export interface StaffingMonthDto {
  year: number
  month: number
  groups: StaffingRowDto[]
  total: StaffingFiguresDto
  meta: {
    land: GermanState
    /** The version of the state's preset valid on the month's first day. */
    validFrom: IsoDate
    source: string
    confidence: Confidence
    note: string | null
    /** false = presence rules only (HB): no Soll/Ist. */
    periodCheck: boolean
    fteHoursPerWeek: number
    /** Care days of the month (weekdays without public holidays and closures); weeks = careDays ÷ 5. */
    careDays: number
    weeks: number
    /**
     * None of the facility's employees has a qualification entered: the plan shows no staffing warnings yet and the tab
     * asks „Bitte Qualifikationen eintragen“.
     */
    qualificationsMissing: boolean
  }
}

/** Why no staffing estimate can be computed for a group (see server/services/staffingEstimate.ts). */
export type StaffingEstimateReason = 'no_group_type' | 'unknown_group_type' | 'no_capacity' | 'no_opening_hours'

/** A presence rule of the state that applies to the group type, as plain data for the sentence in the settings. */
export interface StaffingEstimatePresenceDto {
  window: 'haupt' | 'rand' | 'always'
  minStaff: number | null
  minFachkraft: number | null
  /** Only from this many children present (null = from the first child). */
  minChildren: number | null
  /** Per started block of `children` children: `staff` staff, of them `fachkraft` Fachkräfte. */
  perChildren: { children: number; staff: number; fachkraft: number | null } | null
}

/** What the estimate at full occupancy assumed (to state it under the figures). */
export interface StaffingEstimateAssumptionsDto {
  /** Assumed children = the places. */
  children: number
  /**
   * Of them under 3: all in a group type for under-3s; in a group with children under 3 now one (group methods) or as many
   * as now (per-child methods, at most the places).
   */
  u3: number
  /** Of them school children (a group for school children or a Hort group type). */
  school: number
  /** Weekly hours per place: average opening per day × 5 (null = not needed and not known). */
  weeklyHoursPerChild: number | null
  /** Where the hours come from: the entered opening hours, the state's reference hours of the group type, or none. */
  hoursSource: 'opening' | 'reference' | 'none'
}

/** The Personalschlüssel of one group if all its places were taken (planning help). */
export interface StaffingEstimateDto {
  groupType: string | null
  /** The state's name of the group type (null without one, or a type the state does not know). */
  groupTypeLabel: string | null
  capacity: number | null
  /** Why nothing could be computed; null = computed (or a presence-only state, see periodCheck). */
  reason: StaffingEstimateReason | null
  /** false = the state has presence rules only (HB): no FTE, only the presence rules. */
  periodCheck: boolean
  /** Required full-time positions (counting lines); null when not computed. */
  fte: number | null
  /** fte × the state's weekly hours of a full-time position. */
  hoursPerWeek: number | null
  /** Fachkraft FTE demanded by the state's rows (NW); 0 if none. */
  fachkraftFte: number
  /** Every line (Grundbedarf, surcharges; shown-only ones such as Leitungszeit with counts false). */
  lines: RequirementLine[]
  /** FTE if one of the children were under 3, when that changes the result and none was assumed (BW „mit U3“). */
  withU3Fte: number | null
  /** Assumed children no row of the state matched (e.g. school children where the state has no values). */
  unmatchedChildren: number
  assumptions: StaffingEstimateAssumptionsDto | null
  presence: StaffingEstimatePresenceDto[]
}

/** The figures of the current month's Personalschlüssel tab (Soll from the enrolled children). */
export interface StaffingEstimateCurrentDto {
  children: number
  u3: number
  fte: number
}

export interface StaffingEstimateGroupDto extends StaffingEstimateDto {
  /** null = a group not created yet (the preview). */
  groupId: number | null
  name: string
  /** This month's Soll of the group; null in a presence-only state, for a group not created yet, or for a viewer without plan.staffing. */
  current: StaffingEstimateCurrentDto | null
}

/** The facility at full occupancy: the groups with an estimate plus the facility's surcharges (Leitung). */
export interface StaffingEstimateFacilityDto {
  periodCheck: boolean
  /** Groups with an estimate (counted for the facility surcharges) and groups without one. */
  groupCount: number
  groupsWithout: number
  /** null = no group with an estimate (or a presence-only state). */
  fte: number | null
  hoursPerWeek: number | null
  /** The groups' lines summed by key, then the facility lines; shown-only lines (Leitung) have counts false. */
  lines: RequirementLine[]
  /** This month's Soll of the facility (Personalschlüssel tab); null in a presence-only state or for a viewer without plan.staffing. */
  current: StaffingEstimateCurrentDto | null
}

/** GET /api/staffing/estimate: every group of the facility and the facility at full occupancy. */
export interface StaffingEstimatesDto {
  land: GermanState
  fteHoursPerWeek: number
  confidence: Confidence
  groups: StaffingEstimateGroupDto[]
  facility: StaffingEstimateFacilityDto
}

/** GET /api/staffing/estimate/preview: one group with the given type and places, and the facility with it. */
export interface StaffingEstimatePreviewDto {
  land: GermanState
  fteHoursPerWeek: number
  confidence: Confidence
  group: StaffingEstimateGroupDto
  facility: StaffingEstimateFacilityDto
}

/** A cash book (Kasse) of the facility or one of its groups; amounts in cents. */
export interface CashBoxInfoDto {
  id: number
  name: string
  kind: CashKind
  /** null = the whole facility („Einrichtung“). */
  groupId: number | null
  groupName: string | null
  startYear: number
  startMonth: number
  startBalance: number
  /** Archiviert: readable and printable, but no new or changed entries. */
  archived: boolean
  sortOrder: number
}

/** A box in the overview, with its state today. */
export interface CashBoxDto extends CashBoxInfoDto {
  /** Start balance plus all entries up to today. */
  balanceToday: number
  /** The latest closed month („abgeschlossen bis …“), null while none is closed. */
  closedThrough: YearMonth | null
  /** An expense (not a transfer) without receipt dated after the closed months. */
  missingReceipts: boolean
  /** Whether the box has entries (then it can only be archived, not deleted). */
  hasEntries: boolean
  /** No entries and no log lines beyond the box's own (the rule of deleting a box); otherwise it can only be archived. */
  canDelete: boolean
  /**
   * First day an archived box may be deleted for good („Endgültig löschen“): 1 January after the facility's cash
   * period following the year of the last entry or a later log line, such as a correction (without entries: of the
   * last log line or closed month); null
   * without entries and history (deletable at any time).
   */
  deletableFrom: IsoDate | null
}

/** A box's audit log line; `action` is a key (box_created, entry_updated …), `detail` the German text. */
export interface CashLogDto {
  id: number
  at: string
  actor: string
  action: string
  detail: string
}

/** The other side of a transfer row, and the user's text without the „Umbuchung an/von …: “ prefix. */
export interface CashTransferInfo {
  otherBoxId: number
  otherBoxName: string
  text: string
}

export type CashMonthRowDto = CashSheetRow & { receiptId: number | null; transfer: CashTransferInfo | null }

/** One month's sheet of a box (Kassenblatt). */
export interface CashMonthDto {
  box: CashBoxInfoDto
  year: number
  month: number
  opening: number
  income: number
  expense: number
  closing: number
  /** Cash boxes only: a day of the month ended below 0. */
  negative: boolean
  rows: CashMonthRowDto[]
  closed: { at: string; by: string } | null
  /** The box's log lines about this month (entries dated in it, its closing/reopening), plus box-level lines written in it; oldest first. */
  log: CashLogDto[]
}

/** A form template („Bogen“-Vorlage) of the facility, with its content (sections and items with stable ids). */
export interface FormTemplateDto {
  id: number
  kind: FormKind
  /** Whom an accident template's forms are about; null for the other kinds. */
  subject: FormSubject | null
  /** 'u1000': its forms print in the layout of the official Unfallanzeige (the starter and its copies). */
  printLayout: 'u1000' | null
  name: string
  /** Set for the app's starter templates (e.g. 'staff_self_assessment'), null for the facility's own and for copies. */
  starterKey: string | null
  /** Filled in by the employee (Selbstbeurteilung); only staff templates. */
  selfAssessment: boolean
  /** Stillgelegt: offered for no new forms, existing forms stay readable. */
  archived: boolean
  sortOrder: number
  content: FormContent
  updatedAt: string
  /** Name at the last change ('' for a starter template nobody changed yet). */
  updatedBy: string
  /** Forms were made from it (then it can only be archived, not deleted). */
  inUse: boolean
  /**
   * The facility's category of „Vorlagen“ it is filed in (template_categories, shared with the PDF templates; the top
   * one; null = none) and its subcategory (null = directly in it).
   */
  categoryId: number | null
  subcategoryId: number | null
  /** „Kategorie › Unterkategorie“; null without a category. */
  category: string | null
}

export type TalkFormRole = 'self' | 'assessment'
export type FormState = 'draft' | 'released' | 'submitted'

/**
 * A form of a staff talk: its own copy of the template content and the answers. `self` forms go draft → released
 * (the employee fills it in) → submitted; `readReleased` shows an assessment to the employee (read-only).
 */
export interface TalkFormDto {
  id: number
  role: TalkFormRole
  title: string
  content: FormContent
  answers: FormAnswers
  state: FormState
  readReleased: boolean
  updatedAt: string
  /** Name at the last change of the answers. */
  updatedBy: string
  /** Self form: when it was released to the employee (null while in draft). */
  releasedAt: string | null
  /** Self form: when the employee submitted it („abgegeben am“; null unless submitted). */
  submittedAt: string | null
  /** Assessment: when it was released to read („zum Lesen freigegeben am“; null unless released). */
  readReleasedAt: string | null
  /** Per item ever changed (not by the copy): the last change („geändert am … von …“). */
  itemChanges: Record<string, ItemChange>
  /** Items still as copied from the earlier talk („übernommen aus dem Gespräch vom …“): answered, never changed since. */
  carriedOver: string[]
  /**
   * A copy made by „Für ein weiteres Gespräch verwenden“: the form it came from (null once that form was deleted) and
   * the date of its talk; null for any other form. The employee gets all three only on their own self-assessment.
   */
  source: { formId: number | null; talkDate: IsoDate } | null
}

/** The viewer's right on a child observation form: fill it in, or only read it. */
export type ChildFormAccess = 'read' | 'edit'

/** A child observation form („Beobachtungsbogen“) in the child's list, with the viewer's right on it. */
export interface ChildFormListItemDto {
  id: number
  childId: number
  /** The template it was made from (null once that template was deleted or the child moved facility). */
  templateId: number | null
  /** The template's name when the form was made. */
  title: string
  date: IsoDate
  start: Minutes | null
  participants: string
  /** The parent meeting it was filled for (null = none, or the meeting was deleted). */
  parentMeetingId: number | null
  updatedAt: string
  /** Name at the last change. */
  updatedBy: string
  right: ChildFormAccess
  /** Leitung/Träger: may unlock employees for the form and delete it. */
  canManage: boolean
  /** A form of the info visit the child was taken over from (kind `info`): read only in the record. */
  infoVisit?: true
}

/**
 * The child's forms, newest first, and whether the viewer may start a new one (managers, the key educator at the tablet);
 * `templates` are the facility's active child templates to start one from (empty unless `canCreate`).
 */
export interface ChildFormsDto {
  forms: ChildFormListItemDto[]
  /** The PDF templates filled as observations of the child, newest first (by date); the same rights as the Bögen. */
  pdfs: ChildFormPdfDto[]
  canCreate: boolean
  templates: TemplateChoice[]
}

/**
 * A PDF template (Dokumente → Vorlagen) filled as an observation of the child („Beobachtungen“, badge „PDF“), with the
 * viewer's right on it: `edit` = „Bearbeiten“ (fill further, replaces the file), `read` = open only.
 */
export interface ChildFormPdfDto {
  id: number
  childId: number
  /** The template it was filled from (null once that template was deleted or the child moved facility). */
  templateId: number | null
  /** The template's title when it was filled. */
  title: string
  date: IsoDate
  /** The parent meeting it was filled for (null = none, or the meeting was deleted). */
  parentMeetingId: number | null
  size: number
  updatedAt: string
  /** Name at the last save. */
  updatedBy: string
  right: ChildFormAccess
  /** Leitung/Träger: may delete it (not on an archived record). */
  canManage: boolean
}

/** One child form with its own copy of the template content, the answers and what the printout's header needs. */
export interface ChildFormDto extends ChildFormListItemDto {
  content: FormContent
  answers: FormAnswers
  child: { firstName: string; lastName: string; birthDate: IsoDate; groupName: string | null }
  facilityName: string
  /** Per item ever changed since the history began: the last change („geändert am … von …“). */
  itemChanges: Record<string, ItemChange>
  /** The items changed since the viewer last opened the form (none when they open it for the first time). */
  changedSinceSeen: string[]
}

/** One save in „Verlauf“ of a child form: when, by whom, how many items it changed; `initial`: the state before the history. */
export interface FormRevisionListItemDto {
  id: number
  savedAt: string
  savedBy: string
  changedCount: number
  initial: boolean
}

/** A page of „Verlauf“, newest first: `total` revisions in all, this page from `offset` on, `pageSize` per page. */
export interface FormRevisionsDto {
  revisions: FormRevisionListItemDto[]
  total: number
  offset: number
  pageSize: number
}

/** One stored state („Stand vom …“): the answers after that save and the items it changed. */
export interface FormRevisionDto extends FormRevisionListItemDto {
  answers: FormAnswers
  changedItemIds: string[]
}

/** A new child form: from a template with its header, or from a parent meeting (header copied from the meeting). */
export type ChildFormInput =
  | { templateId: number; date: string; start: number | null; participants: string; parentMeetingId?: undefined }
  | { templateId: number; parentMeetingId: number }

/** Saving a child form: the header fields and all answers, with the `updatedAt` the saver had loaded. */
export interface ChildFormSaveInput {
  date: string
  start: number | null
  participants: string
  answers: unknown
  expectedUpdatedAt: string
}

/** The answer to saving a child form: the new last change. */
export type ChildFormSavedDto = Pick<ChildFormListItemDto, 'updatedAt' | 'updatedBy'>

/**
 * An accident report („Unfallbericht“ about a child, „Unfallanzeige“ about an employee) in a list, with its fixed header
 * and what the viewer may do with it.
 */
export interface AccidentListItemDto {
  id: number
  subject: FormSubject
  /** The child (subject child) or the employee (subject employee); the other one is null. */
  childId: number | null
  employeeId: number | null
  /** The child's first and last name, or the employee's name. */
  personName: string
  /** The template it was made from (null once that template is gone or the person moved facility). */
  templateId: number | null
  /** The template's name when the form was made. */
  title: string
  date: IsoDate
  start: Minutes | null
  /** „Arztbesuch“. */
  doctor: boolean
  /** „arbeitsunfähig“ (employees only; always false for a child). */
  unfit: boolean
  /** „an Unfallkasse gemeldet am“ (null = not yet). */
  reportedOn: IsoDate | null
  /** 'u1000': printed in the layout of the official Unfallanzeige. */
  printLayout: 'u1000' | null
  updatedAt: string
  /** Name at the last change. */
  updatedBy: string
  /** 'edit' also needs: for anybody but Leitung/Träger the report is not yet reported to the Unfallkasse. */
  right: 'read' | 'edit'
  /** Leitung/Träger (accidents.manage) delete reports; nobody deletes one of an archived child record. */
  canDelete: boolean
  /** Leitung/Träger (accidents.manage) set „an Unfallkasse gemeldet am“; for everybody else the field is read-only. */
  canReport: boolean
  /** A child's report copied on a move: the facility it was filed in (null = filed here); not in this facility's overview. */
  movedFrom: string | null
}

/** The accident reports of one person, newest first; whether the viewer may fill in a new one and from which templates. */
export interface AccidentsDto {
  forms: AccidentListItemDto[]
  canCreate: boolean
  templates: TemplateChoice[]
}

/** A file attached to an accident report (photo, PDF). */
export interface AccidentAttachmentDto {
  id: number
  fileName: string
  mimeType: string
  size: number
  uploadedAt: string
  uploadedByName: string
  /** The uploader and Leitung/Träger remove it (where the report may be changed). */
  canDelete: boolean
}

/** One accident report with its own copy of the template content, the answers, the attachments and the printout's header. */
export interface AccidentFormDto extends AccidentListItemDto {
  content: FormContent
  answers: FormAnswers
  attachments: AccidentAttachmentDto[]
  /** The person for the header; the birth date only where the viewer may read it (null otherwise or not stored). */
  person: { name: string; birthDate: IsoDate | null; groupName: string | null }
  facilityName: string
}

/** The fixed header of an accident report; the service checks it (date valid and not in the future …). */
export interface AccidentHeaderInput {
  date: string
  start: number | null
  doctor: boolean
  unfit: boolean
  reportedOn: string | null
}

/** A new accident report from an active accident template of the person's subject, with its header. */
export interface AccidentCreateInput extends AccidentHeaderInput {
  templateId: number
}

/** Saving an accident report: the header and all answers, with the `updatedAt` the saver had loaded. */
export interface AccidentSaveInput extends AccidentHeaderInput {
  answers: unknown
  expectedUpdatedAt: string
}

/** The answer to saving an accident report: the new last change. */
export type AccidentSavedDto = Pick<AccidentListItemDto, 'updatedAt' | 'updatedBy'>

/** An employee unlocked to edit one child form at the tablet. */
export interface ChildFormEditorDto {
  employeeId: number
  name: string
  grantedAt: string
  grantedBy: string
}

/** A team meeting is written while `draft`; once Leitung/Träger released it, it is locked until they reopen it. */
export type TeamMeetingState = 'draft' | 'released'

/**
 * A participant chosen from the staff, with the name at the time of choosing (`employeeId` null once the employee was
 * deleted for good) and their confirmation of the released minutes (null = not yet signed).
 */
export interface TeamMeetingSignerDto {
  employeeId: number | null
  name: string
  signedAt: string | null
  signedVia: 'account' | 'tablet' | null
  /** The employee left before today, so they can no longer sign (false once deleted for good: `employeeId` null). */
  left: boolean
}

/** A team meeting (Teamsitzung) in the facility's list. Names (createdBy …) are the names at the time. */
export interface TeamMeetingListItemDto {
  id: number
  /** The template it was made from (null once that template was deleted). */
  templateId: number | null
  /** The template's name when the meeting was made. */
  title: string
  date: IsoDate
  start: Minutes | null
  /** The group it was held for (null = the whole facility). */
  groupId: number | null
  groupName: string | null
  /** Further participants as typed (they do not sign). */
  participants: string
  /** The participants chosen from the staff, in their order. */
  signers: TeamMeetingSignerDto[]
  /** The meeting is released and the member's own employee is a participant who has not signed yet. */
  mineOpen: boolean
  /** Protokollführung. */
  recorder: string
  state: TeamMeetingState
  releasedAt: string | null
  releasedBy: string | null
  /** The last reopening („wieder geöffnet“) with its reason; null when never reopened. */
  reopenReason: string | null
  reopenedAt: string | null
  reopenedBy: string | null
  createdAt: string
  createdBy: string
  /** The minutes' last change („zuletzt geändert von … am …“); the next save sends it as expectedUpdatedAt. */
  updatedAt: string
  updatedBy: string
}

/**
 * The facility's team meetings of a year, newest first; the active team templates, the groups and the staff (not left,
 * in the staff list's order) to choose from (the tablet and staff cannot read the template list); `canManage`:
 * Leitung/Träger, who release, reopen and delete. `toSign`: the released meetings of any year the member still has to
 * sign, with the oldest (none at the tablet or without an employee).
 */
export interface TeamMeetingsDto {
  meetings: TeamMeetingListItemDto[]
  templates: TemplateChoice[]
  groups: { id: number; name: string }[]
  staff: { id: number; name: string; shortName: string }[]
  toSign: { count: number; firstId: number | null }
  canManage: boolean
}


/**
 * A note of the facility (Notizen), optionally until `validUntil`, for the whole facility (`groupId` null) or a group;
 * `canEdit`: the reader may change and delete it (notes.write for the facility, or for the note's group as the own
 * group). `audience` („Sichtbar für“): who reads it (shared/domain/audience.ts).
 */
export interface NoteDto {
  id: number
  groupId: number | null
  groupName: string | null
  validUntil: IsoDate | null
  text: string
  audience: AudienceKey[]
  createdAt: string
  createdBy: string
  updatedAt: string | null
  updatedBy: string | null
  canEdit: boolean
}

/**
 * The page „Notizen“ (filtered by group and search): `current` the notes that apply (no „gilt bis“ or from today on),
 * `expired` those with „gilt bis“ before today, each newest first. `groups`: the facility's groups for the filter and
 * the form. `write`: null without notes.write (and at the tablet); `facility` for every note of the facility, else
 * only for the own group `groupId` (null: none); `locked` the checkboxes of „Sichtbar für“ the writer cannot untick.
 */
export interface NotesDto {
  current: NoteDto[]
  expired: NoteDto[]
  groups: { id: number; name: string; color: GroupColor | null }[]
  write: { facility: boolean; groupId: number | null; locked: AudienceKey[] } | null
}

/**
 * A new or changed note; checked by the service (text, „gilt bis“, group, „Sichtbar für“). Without `audience` a new
 * note is for everyone and a change keeps the stored one.
 */
export interface NoteInput {
  groupId: number | null
  validUntil: string | null
  text: string
  audience?: AudienceKey[]
}

/**
 * One team meeting with its own copy of the template content, the answers, the printout's facility name and the
 * facility's groups and staff to choose from in the header (the staff with those already chosen, even if they left).
 */
export interface TeamMeetingDto extends TeamMeetingListItemDto {
  content: FormContent
  answers: FormAnswers
  facilityName: string
  groups: { id: number; name: string }[]
  staff: { id: number; name: string; shortName: string }[]
  canManage: boolean
}

/** The header of a team meeting; `participantIds`: the employees chosen as participants, in the order shown. */
export interface TeamMeetingHeader {
  date: string
  start: number | null
  groupId: number | null
  participants: string
  recorder: string
  participantIds: number[]
}

/** A new team meeting from an active team template of the facility. */
export interface TeamMeetingInput extends TeamMeetingHeader {
  templateId: number
}

/** Saving a team meeting: the header and all answers, with the `updatedAt` the saver had loaded. */
export interface TeamMeetingSaveInput extends TeamMeetingHeader {
  answers: unknown
  expectedUpdatedAt: string
}

/** The answer to saving a team meeting: the new last change. */
export type TeamMeetingSavedDto = Pick<TeamMeetingListItemDto, 'updatedAt' | 'updatedBy'>

/** The answer to saving a form's answers: the new last change (the next save sends `updatedAt` as expectedUpdatedAt). */
export type FormSavedDto = Pick<TalkFormDto, 'updatedAt' | 'updatedBy' | 'releasedAt' | 'submittedAt' | 'readReleasedAt'>

/** A step of a BEM process: a talk (date, participants, notes), a measure (date, text, status) or a note. */
export interface BemStepDto {
  id: number
  kind: BemStepKind
  date: IsoDate
  participants: string
  text: string
  /** Only for a measure; null for a talk or a note. */
  status: BemMeasureStatus | null
}

/** A BEM process (§ 167 Abs. 2 SGB IX) with its steps, oldest step first. */
export interface BemProcessDto {
  id: number
  status: BemStatus
  /** The day it was started („BEM einleiten“) and by whom (name). */
  createdOn: IsoDate
  createdBy: string
  /** „Verschickt am“ (null = the invitation has not been sent yet). */
  invitedOn: IsoDate | null
  /** The day of the answer, or of „keine Antwort“. */
  answeredOn: IsoDate | null
  /** The day it ended: completed, declined, no answer or consent withdrawn. */
  completedOn: IsoDate | null
  steps: BemStepDto[]
}

/** The sick working days counted for the BEM (only „Krank“, on working days, in the window). */
export interface BemSickDaysDto {
  days: number
  /** More than this many is more than 6 weeks (6 × the working days per week valid today). */
  limit: number
  workdaysPerWeek: number
  from: IsoDate
  to: IsoDate
  /** The end of the last BEM when counting starts after it (later than the rolling 12 months); null otherwise. */
  restartAfter: IsoDate | null
}

/** The BEM part of the employee page (employees.sickness): the count, the running process and the earlier ones. */
export interface EmployeeBemDto {
  sickDays: BemSickDaysDto
  open: BemProcessDto | null
  /** Ended processes, newest first (read-only). */
  history: BemProcessDto[]
}

/** The invitation to print: the facility's letterhead, the employee's name and address, the letter's date and text. */
export interface BemInvitationDto {
  /** The letterhead from Kontakt: name, Träger (the employer), address, phone ('' when not set). */
  facility: { name: string; operator: string; street: string; postalCode: string; city: string; phone: string }
  /** Contact person for questions and sender: the Leitung from Kontakt, otherwise whoever prints; the phone for questions. */
  contact: { name: string; phone: string }
  /** The address only when stored and the viewer may read personal data (employees.personal); '' otherwise. */
  employee: { name: string; street: string; postalCode: string; city: string }
  /** The letter's date: „Verschickt am“ when entered, otherwise today. */
  date: IsoDate
  answerBy: IsoDate
  /** The invitation text with the placeholders filled in. */
  text: string
}

/** The facility's BEM invitation text (Leitung and Träger). */
export interface BemSettingsDto {
  /** The text with ‹Name›, ‹Antwort bis›, ‹Jahre› (the default text while the facility has none of its own). */
  text: string
  isDefaultText: boolean
}

/** A staff talk (Mitarbeitergespräch) with its forms in their order; `start` in minutes after midnight (null = no time). */
export interface StaffTalkDto {
  id: number
  employeeId: number
  date: IsoDate
  start: Minutes | null
  participants: string
  period: string
  forms: TalkFormDto[]
}

/** The talk header as the employee sees it. */
export interface MyTalkHeaderDto {
  id: number
  date: IsoDate
  start: Minutes | null
  participants: string
  period: string
}

/**
 * A talk of the signed-in employee with only the forms visible to them: self forms released or submitted, assessments
 * released to read.
 */
export interface MyTalkDto extends MyTalkHeaderDto {
  forms: TalkFormDto[]
}

/**
 * One form of a talk with what its printout's header needs: the employee's own (they may edit it while `state` is
 * 'released' and `role` 'self'), or for Leitung and Träger any form of the facility's talks.
 */
export interface MyTalkFormDto {
  talk: MyTalkHeaderDto
  form: TalkFormDto
  employeeName: string
  facilityName: string
}

/** A Mutterschutz case (MuSchG) of an employee, as the employee page shows it (employees.sickness, never the own one). */
export interface MaternityCaseDto {
  id: number
  notifiedOn: IsoDate
  expectedBirth: IsoDate
  actualBirth: IsoDate | null
  extendedAfter: boolean
  breastfeedingUntil: IsoDate | null
  authorityNotifiedOn: IsoDate | null
  riskAssessmentOn: IsoDate | null
  employmentBan: EmploymentBanKind
  banFrom: IsoDate | null
  banTo: IsoDate | null
  banNote: string
  banCheckedOn: IsoDate | null
  /** „Schutzfristen eintragen“ / „Beschäftigungsverbot eintragen“ was used: a change of the dates books the plan again. */
  protectionBooked: boolean
  banBooked: boolean
  /** Booked days no longer match the case (it was saved without plan.edit): „Dienstplan muss noch angepasst werden“. */
  planOutdated: boolean
  endedOn: IsoDate | null
  /** A miscarriage (§ 3 Abs. 5 MuSchG): its day, the week of pregnancy, whether the employee declined the protection. */
  miscarriageOn: IsoDate | null
  miscarriageWeek: number | null
  miscarriageWaived: boolean
  createdOn: IsoDate
  createdBy: string
  /**
   * Days of each kind's period (as the case stands) holding the Urlaub a closure booked: „… eintragen“ offers to remove it
   * („Schließtage als Urlaub in der Schutzfrist entfernen“), since no leave is taken there (§ 24 MuSchG).
   */
  closureLeave: { protection: number; ban: number }
}

/** The section „Mutterschutz“ of the employee page: the cases, newest first, and whether the viewer may book the plan. */
export interface EmployeeMaternityDto {
  cases: MaternityCaseDto[]
  /** plan.edit: „Schutzfristen eintragen“ and „Beschäftigungsverbot eintragen“ write the plan. */
  canBook: boolean
}

/** Gefährdungsbeurteilung (§ 10 MuSchG), Meldung an die Aufsichtsbehörde (§ 27), Beschäftigungsverbot prüfen. */
export type MaternityTask = 'riskAssessment' | 'authority' | 'banCheck' | 'planSync'

/** What a case's fields are when saved. */
export interface MaternityCaseInput {
  notifiedOn: IsoDate
  expectedBirth: IsoDate
  actualBirth: IsoDate | null
  extendedAfter: boolean
  breastfeedingUntil: IsoDate | null
  authorityNotifiedOn: IsoDate | null
  riskAssessmentOn: IsoDate | null
  employmentBan: EmploymentBanKind
  banFrom: IsoDate | null
  banTo: IsoDate | null
  banNote: string
  endedOn: IsoDate | null
  miscarriageOn?: IsoDate | null
  miscarriageWeek?: number | null
  miscarriageWaived?: boolean
}

/** What booking (or booking again) the plan did. */
export interface MaternityBookingDto {
  /** Days written with the code. */
  booked: number
  /** Days whose entry of the code was removed (no longer in the period). */
  removed: number
  /** Days kept because another full-day absence holds them (Krank, Urlaub …). */
  keptAbsences: number
  /** Booking again: days with duties on new days before the birth, left as they were. */
  skippedOccupied: number
  /** Booking again: days with duties in the period after the birth (or on a ban day), left in the plan – they must go. */
  protectedDuties: number
  /** „… eintragen“ with confirmation: leave days replaced in the period (given back, § 24 MuSchG). */
  returnedLeave: number
  /** Booking again: leave days on new days of the period, left as they were (give back with „… eintragen“). */
  keptLeave: number
  /** „… eintragen“ with „Schließtage als Urlaub … entfernen“: days whose closure Urlaub was replaced by the code. */
  removedClosureLeave: number
}

/**
 * A long absence on the employee page (server/services/longAbsence.ts): entered (`source` 'entry': Langzeitkrank,
 * Kur/Reha, Sonstiges) or taken over from the Mutterschutz booked in the plan and from a full Elternzeit (changed there).
 */
export interface LongAbsenceDto {
  /** The entry's id; null for a period taken over. */
  id: number | null
  source: 'entry' | 'maternity' | 'parentalLeave'
  reason: LongAbsenceReason
  start: IsoDate
  /** null = „bis auf Weiteres“. */
  end: IsoDate | null
  /** The first working day after a known end (no public holiday, no closure, no further long absence); null otherwise. */
  returnDay: IsoDate | null
  /** Who entered it and when (entries only). */
  createdBy: string | null
  createdOn: IsoDate | null
  /**
   * What the plan still holds in the period, for every kind; for a period taken over (Mutterschutz, Elternzeit) only the
   * leave, the closure's Urlaub, the Pflichttermin's Fortbildung and the open requests (work there counts as it is).
   */
  conflicts: LongAbsenceConflictsDto
}

/**
 * What stands in the way of a long absence: duties still planned (removable unless stamped), leave entries (Urlaub,
 * Sonderurlaub, Überstundenfrei – „bitte prüfen“; on days of Langzeitkrank/Kur they use no leave, § 9 BUrlG), the Urlaub
 * closures of the person's facility booked on its days („Schließtag als Urlaub gebucht – bitte entfernen“, removable;
 * one of a former facility counts among the leave), the Fortbildung Pflichttermine put on its days before the absence
 * was known („Fortbildung im Dienstplan – bitte entfernen“, removable), Schule and „sonstiges“ with times („weitere
 * Einträge – bitte prüfen“, removed by hand in the plan: with „tatsächliche Zeit“ they credit their time), open leave
 * requests overlapping it, and the days of the period with time records (their stamped time does not count). None of it
 * keeps the person in the plan but the duties.
 */
export interface LongAbsenceConflictsDto {
  duties: LongAbsenceDutyDto[]
  leave: { date: IsoDate; label: string }[]
  closureLeave: { date: IsoDate; label: string }[]
  training: { date: IsoDate; label: string }[]
  otherEntries: { date: IsoDate; label: string }[]
  openRequests: { from: IsoDate; to: IsoDate; kind: LeaveRequestKind }[]
  stampedDays: number
}

/** The section „Längere Abwesenheit“ (tab „Gesundheit“, employees.sickness). */
export interface EmployeeLongAbsenceDto {
  items: LongAbsenceDto[]
  /** Duties still planned in a period, the Urlaub closures booked and the Pflichttermin Fortbildung in one can be removed here (plan.edit). */
  canRemoveDuties: boolean
}

/** „entfernen“ at „Schließtag als Urlaub gebucht“ and „Fortbildung im Dienstplan“: the period as the section lists it (its source and first day). */
export interface LongAbsenceClosureLeaveInput {
  source: 'entry' | 'maternity' | 'parentalLeave'
  start: IsoDate
}

export interface LongAbsenceInput {
  reason: StoredLongAbsenceReason
  start: IsoDate
  /** null = „bis auf Weiteres“. */
  end: IsoDate | null
}

/** A duty still planned in a long absence (shift, special shift, VZ, Büro …; this facility's plan only). */
export interface LongAbsenceDutyDto {
  id: number
  date: IsoDate
  label: string
  /** The day has time records: the duty is never removed by „Dienste entfernen“ (it stays, the Leitung decides). */
  stamped: boolean
}

/** Saving: the id and what the plan still holds in the period (nothing is changed or deleted silently). */
export interface LongAbsenceSaveDto extends LongAbsenceConflictsDto {
  id: number
}

/** Saving a case: its id and, when the plan was booked before and the period changed, what booking again did. */
export interface MaternitySaveDto {
  id: number
  protection: MaternityBookingDto | null
  ban: MaternityBookingDto | null
  /** The booked plan no longer matches (saved without plan.edit): „Dienstplan muss noch angepasst werden“. */
  planOutdated: boolean
}

/**
 * A category of the facility's address book („Kontakte“), in the facility's order. `contactCount`: the contacts the
 * viewer sees in it (the facility's own and those for all facilities filed under its name); `ownCount`: the facility's
 * own contacts in it, while there are any it cannot be deleted (only for whoever maintains the contacts, else 0).
 * `audience`: „Wer sieht sie?“ (shared/domain/audience.ts; only categories the viewer sees are listed).
 */
export interface ContactCategoryDto {
  id: number
  name: string
  audience: AudienceKey[]
  contactCount: number
  ownCount: number
}

/** A category's name and „Wer sieht sie?“ (left out: everyone for a new one, unchanged for an existing one). */
export interface ContactCategoryInput {
  name: string
  audience?: AudienceKey[]
}

/**
 * What Leitung or Träger enter about a contact, with „Gilt für“ (shared/domain/documentTargets.ts): left out on create =
 * the facility's own, left out on a change = as it is; 'all' / 'selected' are the Träger's.
 */
export interface ContactInput extends DocumentTargetsInput, CategoryAdoptInput {
  /** A contact of the facility: one of the facility's categories. */
  categoryId?: number | null
  /** A contact of the Träger (all or the chosen facilities): the category name it shows under in each facility (else „Vom Träger“). */
  categoryName?: string | null
  organisation: string
  person: string
  role: string
  phone: string
  mobile: string
  email: string
  street: string
  postalCode: string
  city: string
  website: string
  note: string
  /** „Wer sieht ihn?“ on top of the category's „Wer sieht sie?“ (only those in both); without „Leitung“ only for the Träger. */
  audience: AudienceKey[]
}

/** A contact as the viewer sees it, placed in the facility's categories. */
export interface ContactDto extends Omit<ContactInput, 'scope' | 'facilityIds' | 'groupTargets' | 'createCategories' | 'categoryId' | 'categoryName'> {
  id: number
  /** The facility's category it shows in; null = „Vom Träger“ (for all facilities, no category of its name). */
  categoryId: number | null
  /** Of the Träger (for all or the chosen facilities, only the Träger changes it). */
  global: boolean
  /** For all facilities, also later ones (the Träger's; otherwise for its own facility or the facilities chosen). */
  allFacilities: boolean
  /** „Gilt für“, for whoever maintains the contacts (null for everyone else). */
  targets: DocumentTargetsDto | null
  /** A contact for all facilities: the category name the Träger chose (null for a facility's own). */
  globalCategoryName: string | null
  /** When it was changed last; '' for whoever does not maintain the contacts (contacts.manage). */
  updatedAt: string
  /** Username of whoever changed it last (null when unknown or deleted; always null without contacts.manage). */
  updatedBy: string | null
  /** Whether the viewer may change and delete it. */
  canEdit: boolean
}

/** The address book of the viewer's facility: the categories in their order and the contacts the viewer sees. */
export interface ContactsDto {
  categories: ContactCategoryDto[]
  contacts: ContactDto[]
  /** contacts.manage: sees every contact and maintains them and the categories. */
  canManage: boolean
  /** contacts.global: also contacts for all facilities. */
  canManageGlobal: boolean
}

/** A school to choose as a child's „künftige Schule“: a contact in a category whose name contains „Schule“. */
export interface SchoolOptionDto {
  id: number
  /** The organisation, with the city when there is one („Grundschule Süd, Heidelberg“). */
  name: string
}

// ---- „Wissen“ (Dokumente → Wissen) -------------------------------------------

/**
 * A category or subcategory of „Wissen“ in the viewer's facility (only those the viewer sees, by „Wer sieht sie?“; a
 * subcategory only with its category), each category followed by its subcategories.
 */
export interface KnowledgeCategoryDto {
  id: number
  /** The category of a subcategory; null for a category. */
  parentId: number | null
  name: string
  audience: AudienceKey[]
  /** The entries the viewer sees directly in it (the facility's own and the Träger's shown in it by name). */
  entryCount: number
  /** The facility's own entries filed directly in it; while there are any it cannot be deleted. */
  ownCount: number
  /** The subcategories the viewer does not see: while there are any, the viewer cannot delete the category (0 for a subcategory). */
  hiddenSubcategories: number
}

/** The viewer's own „Gelesen und verstanden“ of an entry (with an own account linked to an employee). */
export interface KnowledgeMyConfirmationDto {
  state: KnowledgeConfirmState
  /** When the person confirmed last (also an earlier version: „frühere Fassung bestätigt am …“); null when never. */
  confirmedAt: string | null
}

/** An entry of „Wissen“ as the viewer sees it. */
export interface KnowledgeEntryDto {
  id: number
  /** The facility's category it shows in; null = „Vom Träger“ (for all facilities, no category of its name). */
  categoryId: number | null
  /** The subcategory it shows in; null when directly in the category („Allgemein“) or under „Vom Träger“. */
  subcategoryId: number | null
  /** Of the Träger (for all or the chosen facilities, only the Träger changes it). */
  global: boolean
  /** For all facilities, also later ones (the Träger's; otherwise for its own facility or the facilities chosen). */
  allFacilities: boolean
  /**
   * An entry for all facilities: the category name, the subcategory name ('' for none) and the audience the Träger
   * chose (null for a facility's own).
   */
  globalCategoryName: string | null
  globalSubcategoryName: string | null
  globalAudience: AudienceKey[] | null
  kind: KnowledgeKind
  title: string
  description: string
  /** „Stand vom“ (null = not given). */
  asOf: IsoDate | null
  /** The link of a link entry ('' otherwise). */
  url: string
  /** The sanitized formatted text of a text entry ('' otherwise). */
  body: string
  /** The PDF's size in bytes (null for links and texts). */
  fileSize: number | null
  /** „Gelesen und verstanden erforderlich“. */
  needsConfirmation: boolean
  /** Counts up with every change of the content (file, link, text); older confirmations then are „frühere Fassung“. */
  version: number
  /** When the current version came (creation or the last change of file, link or text). */
  versionAt: string
  updatedAt: string
  /** The viewer's own confirmation; null at the tablet (the person confirms with the PIN) and without a linked employee. */
  myConfirmation: KnowledgeMyConfirmationDto | null
  /** Whether the viewer may change, move and delete it. */
  canEdit: boolean
  /** Who sees it at most (its own checkboxes; its category's apply on top, only those in both see it). */
  audience: AudienceKey[]
  /** „Gilt für“, for Leitung, Träger and whoever may change it (null for everyone else). */
  targets: DocumentTargetsDto | null
}

/** „Wissen“ of the viewer's facility: the categories in their order and the entries the viewer sees, in order. */
export interface KnowledgeDto {
  categories: KnowledgeCategoryDto[]
  entries: KnowledgeEntryDto[]
  /** knowledge.manage: maintains the entries and categories of the facility and sees who confirmed. */
  canManage: boolean
  /** knowledge.global: also entries for all facilities. */
  canManageGlobal: boolean
  /** How the viewer confirms: with the own account (linked employee), at the tablet with name and PIN, or not at all. */
  confirmVia: 'account' | 'tablet' | null
  /** The entries the viewer (own account) still has to confirm (0 at the tablet). */
  openCount: number
}

/**
 * The fields of a new or changed entry (sent as multipart form fields, with the PDF as `file` for a file entry;
 * `facilityIds` and `groupTargets` as JSON). „Gilt für“: without `scope` a change keeps it as it is, a new entry is the
 * facility's own.
 */
export interface KnowledgeEntryInput extends DocumentTargetsInput, CategoryAdoptInput {
  kind: KnowledgeKind
  title: string
  description: string
  asOf: string
  url: string
  body: string
  needsConfirmation: boolean
  /** A facility's entry: one of its categories or subcategories (the viewer sees). */
  categoryId?: number
  /** An entry of the Träger for all or the chosen facilities: the category name, optionally a subcategory name. */
  categoryName?: string
  subcategoryName?: string
  /** Who sees it at least (not sent: as it was, 'all' for a new entry). */
  audience?: AudienceKey[]
}

/** What the editor enters about a category; `parentId` (only when creating) makes it a subcategory of that category. */
export interface KnowledgeCategoryInput {
  name: string
  audience: AudienceKey[]
  parentId?: number | null
}

/** One person in the overview of who confirmed an entry and who not yet. */
export interface KnowledgeConfirmationRowDto {
  employeeId: number
  name: string
  state: KnowledgeConfirmState
  /** Last confirmation (also of an earlier version); null when never. */
  confirmedAt: string | null
  /** At the tablet (with the PIN) or with the own account (null when never). */
  via: 'tablet' | 'account' | null
  /** Active staff of the facility who see the entry; false for a person who confirmed but left or no longer sees it. */
  expected: boolean
}

/** Who of the facility confirmed an entry and who not yet (knowledge.manage; also printed as „Nachweis“). */
export interface KnowledgeConfirmationsDto {
  entry: Pick<KnowledgeEntryDto, 'id' | 'title' | 'kind' | 'needsConfirmation' | 'version' | 'versionAt' | 'updatedAt' | 'asOf'> & { category: string }
  facilityName: string
  /** Open first, then an earlier version confirmed, then confirmed; each by name. */
  people: KnowledgeConfirmationRowDto[]
}

/** The answer to „Gelesen und verstanden“: who confirmed when. */
export interface KnowledgeConfirmResultDto {
  name: string
  confirmedAt: string
  version: number
}

// ---- Schulbezirke (street lists of the school districts) ----------------------

/** A district of a list: its code, the school's name and the school in the address book (null = none chosen). */
export interface SchoolDistrictInput {
  code: string
  name: string
  contactId: number | null
}

export interface SchoolDistrictDto extends SchoolDistrictInput {
  /** The contact as shown (organisation and city); null together with contactId. */
  contactName: string | null
  /** The contact no longer is a school of the list's facility (its „Gilt für“ changed): it stays, with a hint. */
  contactOutOfScope: boolean
}

/** A list as saved: the facility's own or the Träger's for all facilities. */
export interface SchoolDistrictListDto {
  scope: 'facility' | 'global'
  name: string
  /** „Stand“ as written. */
  asOf: string
  /** In the order they were saved. */
  rows: DistrictRow[]
  /** Every code the rows use, by code. */
  districts: SchoolDistrictDto[]
  updatedAt: string
  updatedBy: string | null
}

/** The settings „Schulbezirke“ of a facility: its own list, the Träger's, and the schools to map the districts to. */
export interface SchoolDistrictSettingsDto {
  own: SchoolDistrictListDto | null
  global: SchoolDistrictListDto | null
  /** The facility's „künftige Schule“ choices (for its own list). */
  schoolOptions: SchoolOptionDto[]
  /** The Träger's school contacts for all facilities (for the Träger's list). */
  globalSchoolOptions: SchoolOptionDto[]
}

/** Saving a list: it replaces the stored one of the same scope as a whole. */
export interface SchoolDistrictListInput {
  name: string
  asOf: string
  rows: DistrictRow[]
  districts: SchoolDistrictInput[]
}

/** An uploaded CSV or PDF read into rows, for the preview; nothing is saved yet. */
export interface SchoolDistrictParseDto {
  /** The file name without its extension, as a name for the list. */
  name: string
  /** A year found in the file name, else ''. */
  asOf: string
  rows: DistrictRow[]
  /** The school names found (the PDF's legend, a CSV's „Schule“ column), by code. */
  legend: DistrictLegendEntry[]
  /** Lines with digits that are no row (the first 100), and how many there were. */
  skipped: string[]
  skippedCount: number
  /** The file had more rows than a list may hold; the rest was left out. */
  truncated: boolean
}

/**
 * A child's school district by the list that applies to its facility (its own, else the Träger's): exactly one
 * (`match`, with the district's school and whether it can be taken over as „künftige Schule“), several (`ambiguous`:
 * overlapping rows, or a street without house number) or none (`none`: the address is not in the list).
 */
export type SchoolDistrictMatchDto =
  | {
    status: 'match'; code: string; name: string; asOf: string; scope: 'facility' | 'global'
    /** The district's school in the address book (null = none mapped). */
    contactId: number | null
    contactName: string | null
    /** The district's school no longer is for the child's facility (its „Gilt für“ changed): shown with a hint. */
    contactOutOfScope: boolean
    /** The child has no „künftige Schule“ yet and the district's school is one of the facility's choices. */
    canAdopt: boolean
  }
  | { status: 'ambiguous'; codes: string[]; asOf: string; scope: 'facility' | 'global' }
  | { status: 'none'; asOf: string; scope: 'facility' | 'global' }

/** An Elternzeit of an employee (contract data, server/services/parentalLeave.ts). */
export interface ParentalLeaveDto {
  id: number
  /** The child of the personnel file it is for (null: entered by birth date only, or the child was removed). */
  childId: number | null
  /** The child's first name, only for viewers of the personal data (employees.personal); null otherwise or without a name. */
  childName: string | null
  childBirthDate: IsoDate
  start: IsoDate
  end: IsoDate
  /** Part-time work during it (minutes per week); null = full Elternzeit. */
  partTimeWeeklyMinutes: number | null
  /** The working days of the part-time work (bitmask, bit 0 = Monday); null without part time. */
  partTimeWorkdays: number | null
  /** The employer cuts the leave by 1/12 per full calendar month (§ 17 Abs. 1 BEEG). */
  reduceLeave: boolean
  note: string
  /** „Erster Arbeitstag danach“: the person's next working day after the end (no public holiday, no closure; null: none found). */
  firstWorkingDay: IsoDate | null
  createdBy: string
}

/** The section „Elternzeit“ of the employee page. */
export interface EmployeeParentalLeaveDto {
  /** The summary of the 36 months per child of the periods (§ 15 Abs. 2 BEEG), oldest child first. */
  summaries: ParentalLeaveChildSummaryDto[]
  /** The viewer sees and enters the Mutterschutz after the birth (employees.sickness, not at the tablet). */
  canEnterProtection: boolean
  periods: ParentalLeaveDto[]
  /** The children of the personnel file to choose from (only with employees.personal, else empty: the birth date is entered). */
  children: { id: number; firstName: string | null; birthDate: IsoDate }[]
  /** The viewer may enter and change (employees.contractEdit). */
  canEdit: boolean
  /** The contract's working days today (bitmask): the default working days of part time in the dialog. */
  contractWorkdays: number
  /**
   * The next TVöD level step moved by the Elternzeit (§ 17 Abs. 3 TVöD) with its hints (never computed in); null without
   * a level, a start of employment, at the top level or without any move.
   */
  levelShift: { level: number; on: IsoDate; days: number; hints: LevelShiftHint[] } | null
}

/** What „Elternzeit eintragen“ saves (the dialog computes the end from a duration in months when given that way). */
export interface ParentalLeaveInput {
  childId: number | null
  childBirthDate: IsoDate
  start: IsoDate
  end: IsoDate
  partTimeWeeklyMinutes: number | null
  /** The working days of the part time (bitmask); null = the contract's working days at the start. Ignored without part time. */
  partTimeWorkdays?: number | null
  /**
   * „Mutterschutz nach der Geburt bis“ for a birth without a Mutterschutz case in the app (only with employees.sickness):
   * a day from the birth to 20 weeks after it, null removes it, left out = unchanged.
   */
  protectionAfterBirthUntil?: IsoDate | null
  reduceLeave: boolean
  note: string
}

/** The dialog's check of a period before saving (nothing is stored). */
export interface ParentalLeaveCheckDto {
  /**
   * Suggested start: for viewers of the health data (employees.sickness) the day after the Mutterschutz period after this
   * birth, else (and without such a case) the birth date.
   */
  suggestedStart: IsoDate
  /** Refuses saving (null = fine). */
  error: ParentalLeaveError | null
  /** Hints that never block: a fourth section, more than 36 months, more than 24 months after the 3rd birthday. */
  hints: ParentalLeaveHint[]
  sections: number
  totalMonths: number
  monthsAfterThird: number
  /** What was still possible for the child before this period, in average months (daysToMonths). */
  remainingMonths: number
  /** `remainingMonths` is exact; false: at most that, the Mutterschutz after the birth comes off on top (viewer without employees.sickness). */
  remainingExact: boolean
  /** The Mutterschutz after the birth counted (only for viewers with employees.sickness; the typed end included). */
  protection: { from: IsoDate; to: IsoDate; source: 'case' | 'manual' } | null
  firstWorkingDay: IsoDate | null
  /** Entries already in the plan on the days of a full Elternzeit (they stay; health codes „abwesend“ without employees.sickness). */
  entries: { date: IsoDate; label: string }[]
}

/** Saving a period answers the entries already in the plan on the days of a full Elternzeit (as in the check). */
/**
 * „36 Monate insgesamt · davon Mutterschutz … · Elternzeit eingetragen … · noch möglich …“ for one child (months: days /
 * (365.25 / 12), one decimal). The Mutterschutz after the birth with dates and months only for viewers with
 * employees.sickness; everybody else learns only that one counts, the months entered and at most what is still possible.
 */
export interface ParentalLeaveChildSummaryDto {
  childId: number | null
  /** Only for viewers of the personal data (employees.personal). */
  childName: string | null
  childBirthDate: IsoDate
  /** From the birth to its last day, from the case or entered by hand; null without one or for viewers without employees.sickness. */
  protection: { from: IsoDate; to: IsoDate; source: 'case' | 'manual' } | null
  /** A Mutterschutz after the birth counts towards the 36 months („Mutterschutzfrist wird angerechnet“). */
  protectionCounted: boolean
  totalMonths: number
  /** Null for viewers without employees.sickness. */
  protectionMonths: number | null
  plannedMonths: number
  /** Still possible (below 0 = too much); with `remainingExact` false at most this (36 minus the Elternzeit). */
  remainingMonths: number
  remainingExact: boolean
}

export interface ParentalLeaveSaveDto {
  id: number
  entries: { date: IsoDate; label: string }[]
}

/** „Elternzeit für alle sichtbar anzeigen“ of the facility. */
export interface ParentalLeaveSettingsDto {
  visibleToAll: boolean
  /** The viewer may change it (employees.contractEdit). */
  canEdit: boolean
}

/** „Zum Unterschreiben senden“ (server/services/signRequests.ts): one recipient of a request, as the senders see it. */
export interface SignRequestRecipientDto {
  id: number
  employeeId: number
  name: string
  status: 'open' | 'signed' | 'declined' | 'withdrawn'
  signedAt: string | null
  declinedAt: string | null
  declineReason: string | null
  withdrawnAt: string | null
  remindedAt: string | null
  /** The signed copy in the personnel file; null when not signed, deleted since, or the viewer may not use its folder now. */
  signedDocumentId: number | null
  /** SHA-256 of the signed copy as it was stored (for the record). */
  signedHash: string | null
  /** The copy in the personnel file no longer has that SHA-256 (replaced since, e.g. via „Bearbeiten“). */
  copyModified: boolean
  /** Signed, but the copy was deleted from the personnel file since. */
  copyDeleted: boolean
  /**
   * The copy must not be kept: its Pflichtdokument is „nur Einsicht vermerken“ (switched after sending), so it was filed
   * unlinked and is on the cleanup list (Datenschutz & Löschen) until deleted.
   */
  copyInspectionOnly?: true
  /**
   * Signed or declined after the viewing account last opened Mitarbeitende → Unterschriften (users.sign_returns_seen_at)
   * and within SIGN_RETURN_DAYS: the list marks it „neu“.
   */
  newReturn?: true
}

/**
 * The senders' counts (GET /api/sign-requests/overdue-count, signRequests.manage) at „Mitarbeitende“ and its tab
 * „Unterschriften“: the overdue requests and what came back since the account last opened the tab, of the requests it sees.
 */
export interface SignRequestCountsDto {
  /** Requests with someone still open after the due date. */
  overdue: number
  /** Recipients who signed since the account last opened the tab (within SIGN_RETURN_DAYS). */
  signReturned: number
  /** Recipients who declined since then (within SIGN_RETURN_DAYS). */
  signDeclined: number
}

/**
 * GET /api/sign-requests: the requests the sender sees, and `listedAt` – the server's time just before they were read,
 * sent back as `seenAt` when the tab marks the returns seen (POST /api/sign-requests/returns-seen), so a return after
 * that stays new.
 */
export interface SignRequestListDto {
  requests: SignRequestDto[]
  listedAt: string
}

/** A request to sign, as the senders see it (Mitarbeitende → Unterschriften). */
export interface SignRequestDto {
  id: number
  title: string
  createdAt: string
  /** The sender's user name; null when the account was deleted. */
  createdBy: string | null
  sourceKind: 'template' | 'document'
  targetFolder: EmployeeDocumentFolder
  dueDate: IsoDate | null
  note: string
  fileSize: number
  /** A recipient is still open after the due date. */
  overdue: boolean
  recipients: SignRequestRecipientDto[]
}

/** An open request of the employee (Meins → Zu unterschreiben, or the unlocked tablet). */
export interface MySignRequestDto {
  recipientId: number
  title: string
  sentAt: string
  sentBy: string | null
  dueDate: IsoDate | null
  note: string
  remindedAt: string | null
  fileSize: number
  overdue: boolean
}

/** The open requests of the own employee and how many of them are overdue (the menu's count). */
export interface MySignRequestCountDto {
  count: number
  overdue: number
}

/**
 * „Offen für dich“ (GET /api/my/open-items): what waits for the account's own linked employee, counted by the services
 * that own each item. All zero (false) without a linked employee.
 */
export interface MyOpenItemsDto {
  /** Entries of „Wissen“ to confirm (never, or only an earlier version). */
  knowledge: number
  /** Requests to sign still open, and how many of them are overdue. */
  sign: number
  signOverdue: number
  /** Own self-assessments released to fill in. */
  selfAssessments: number
  /** Own leave requests decided (approved or rejected) in the last 14 days and not seen on „Mein Urlaub“ since. */
  leaveDecisions: number
  /** The notice on remaining leave is still to be read. */
  leaveNotice: boolean
  /** Own mandatory appointments overdue (one never entered only after the first 4 weeks of employment). */
  requirements: number
  /** Unread messages about changed own duties (the notice on „Mein Dienstplan“). */
  changes: number
  /** Open leave requests the account decides as a planner (the „Kalender & Urlaub“ count; 0 for anybody else). */
  leaveToDecide: number
  /** Overdue requests to sign of the active facility, for whoever sends them (signRequests.manage; the „Mitarbeitende“ count). */
  signOverdueAll: number
  /**
   * For whoever sends requests to sign (signRequests.manage; 0 for anybody else): of the requests of the active facility
   * they see, the recipients who signed (signReturned) or declined (signDeclined) since the account last opened
   * Mitarbeitende → Unterschriften.
   */
  signReturned: number
  signDeclined: number
  /**
   * Pflichttermin appointments of the active facility from their (last) day on whose attendance is not confirmed yet
   * (only with employees.edit and calendar.edit; absent when there are none): how many, and the first to open.
   */
  attendance?: { count: number; eventId: number; year: number }
  /**
   * Days stamped on Urlaub not handled yet, for whoever sees the Zeiterfassung (time.manage; a non-Träger's own days
   * left out): one line each, linking to the day. Absent when there are none.
   */
  vacationStamps?: VacationStampItemDto[]
}

export interface MySignRequestsDto {
  /** The signing person's name (for the line „Elektronisch unterschrieben von …“). */
  employeeName: string
  requests: MySignRequestDto[]
}

// ---- „Infogespräche & Hospitationen“ (server/services/visits.ts) ----------------------------------------------

/** An info visit as the form sends it (status: only open or declined; „waitlisted“ comes with the take-over). */
export interface InfoVisitInput {
  visitDate: IsoDate
  visitStart: Minutes | null
  familyName: string
  phone: string
  email: string
  childFirstName: string
  childLastName: string
  childBirthDate: IsoDate | null
  desiredStart: IsoDate | null
  guidedByEmployeeId: number | null
  guidedByName: string
  notes: string
  status?: 'open' | 'declined'
}

/** A document of a visit (never the file itself). */
export interface VisitDocumentDto {
  id: number
  title: string
  mimeType: string
  size: number
  fillable: boolean
  /** The uploader's user name; null when the account was deleted. */
  uploadedBy: string | null
  uploadedAt: string
}

/** A form of a visit in its list. */
export interface VisitFormListItemDto {
  id: number
  title: string
  templateId: number | null
  updatedAt: string
  updatedBy: string
}

/** A form of a visit with its content and answers; `editable` for visits.manage while the record is not taken over. */
export interface VisitFormDto extends VisitFormListItemDto {
  kind: 'info' | 'applicant'
  content: FormContent
  answers: FormAnswers
  editable: boolean
}

export interface InfoVisitListItemDto {
  id: number
  visitDate: IsoDate
  visitStart: Minutes | null
  familyName: string
  childFirstName: string
  childLastName: string
  status: InfoVisitStatus
  /** The waitlist child it was taken over as (null otherwise, or once that record is gone). */
  childId: number | null
  /** That child's name while it is in this facility (a taken-over record keeps no names of its own). */
  linkedName: string | null
  /** The employee's name, else the free text. */
  guidedBy: string
  phone: string
  email: string
  documentCount: number
  formCount: number
  updatedAt: string
}

/** A person of the facility to choose as guide or mentor. */
export interface VisitStaffDto {
  id: number
  name: string
}

export interface InfoVisitDto extends InfoVisitListItemDto {
  childBirthDate: IsoDate | null
  desiredStart: IsoDate | null
  guidedByEmployeeId: number | null
  guidedByName: string
  notes: string
  createdAt: string
  createdBy: string | null
  updatedBy: string | null
  documents: VisitDocumentDto[]
  forms: VisitFormListItemDto[]
  /** The facility's active templates of the kind „Infogespräch“. */
  templates: TemplateChoice[]
  staff: VisitStaffDto[]
}

/** „Als Vormerkung übernehmen“: the birth date (the record needs one) and the type the documents get in the child's record. */
export interface InfoVisitTakeOverInput {
  birthDate: IsoDate
  documentTypeId: number | null
}

export interface ApplicantDayDto {
  date: IsoDate
  from: Minutes | null
  to: Minutes | null
}

export interface ApplicantVisitInput {
  name: string
  phone: string
  email: string
  kind: ApplicantKind
  notes: string
  mentorEmployeeId: number | null
  days: ApplicantDayDto[]
  status?: 'open' | 'declined'
}

export interface ApplicantVisitListItemDto {
  id: number
  name: string
  kind: ApplicantKind
  status: ApplicantStatus
  declinedAt: IsoDate | null
  /** The employee it was hired as (null otherwise, or once that record is gone). */
  employeeId: number | null
  /** That employee's name while they are in this facility (a hired record keeps no name of its own). */
  linkedName: string | null
  firstDay: IsoDate | null
  lastDay: IsoDate | null
  dayCount: number
  mentorName: string | null
  phone: string
  email: string
  documentCount: number
  formCount: number
  updatedAt: string
}

export interface ApplicantVisitDto extends ApplicantVisitListItemDto {
  notes: string
  mentorEmployeeId: number | null
  days: ApplicantDayDto[]
  createdAt: string
  createdBy: string | null
  updatedBy: string | null
  documents: VisitDocumentDto[]
  forms: VisitFormListItemDto[]
  templates: TemplateChoice[]
  staff: VisitStaffDto[]
  /** visits.manage: may change it (else read only, e.g. visits.applicants.view). */
  canManage: boolean
}

/** „Einstellen“: the employee's first data (the Träger completes the contract) and the folder for the documents. */
export interface ApplicantHireInput {
  shortName: string
  validFrom: IsoDate
  weeklyMinutes: number
  groupId: number | null
  folder: EmployeeDocumentFolder | null
}

/** A form of the application, moved into the personnel file at „Einstellen“ (read only there). */
export interface ApplicationFormDto {
  id: number
  title: string
  content: FormContent
  answers: FormAnswers
  updatedAt: string
  updatedBy: string
}

/** A line of Mehr → Zugriffsprotokoll (shared/domain/accessLog.ts): who, when, where, what, whose data – no contents. */
export interface AccessLogEntryDto {
  id: number
  /** The moment, ISO (UTC). */
  at: string
  actorName: string
  device: AccessDevice
  /** The facility it happened in; null = none (e.g. a sign-in of the Träger). */
  facilityName: string | null
  action: AccessAction
  subjectKind: AccessSubjectKind
  /** The name as shown then; '' for a list, the backup or a role's settings. */
  subjectLabel: string
  detail: string
}

/** One page of the filtered log, newest first; `from`/`to` the period the server used (default: the last 30 days). */
export interface AccessLogPageDto {
  entries: AccessLogEntryDto[]
  total: number
  page: number
  pageSize: number
  from: IsoDate
  to: IsoDate
}

/**
 * „Datensicherung“ (Träger, backup.download): whether a Sicherungs-Passwort is set, what lies in the server's backup
 * folder and the background job of the password, if any (server/services/backupEncryption.ts backupStatus). Every
 * route of the tab answers with it.
 */
export interface BackupStatusDto {
  /** A Sicherungs-Passwort is set: the nightly backups and the download are encrypted. */
  passwordSet: boolean
  /** When it was set or last changed (ISO instant); null without one. */
  setAt: string | null
  /** The server makes nightly backups (BACKUP_DIR is set; always in the container). */
  nightly: boolean
  /** The day of the newest nightly backup; null when there is none. */
  newest: IsoDate | null
  /** Nightly backups on the server: encrypted ones (`.sicherung`) and plain ones (`.db`, from before the password). */
  encrypted: number
  plain: number
  /**
   * Encrypted nightly backups the current Sicherungs-Passwort does not open: made with an earlier one (an interrupted
   * change, a restored database). „Umstellung fortsetzen“ re-encrypts them with the earlier password.
   */
  otherKey: number
  /** Until when „Passwort prüfen“ and „Passwort ändern“ are locked after too many wrong tries (ISO instant); null. */
  lockedUntil: string | null
  /** The running job, or the last one since the server started; null: none. */
  job: BackupJobDto | null
  /** Plain backups the last nightly run could not encrypt (left as they are). */
  problems: BackupProblemDto[]
  /**
   * What is wrong with the server's setup (for the operator): the worker of the background jobs is missing
   * (server/lib/backupWorker.mjs), or the temporary folder is set to the database's or the backups' folder.
   */
  setup: BackupSetupProblem[]
}

export type BackupSetupProblem = 'worker_missing' | 'temp_dir_unsafe'

/** A backup file something could not be done with, and why (an error code such as EACCES, ENOSPC, damaged). */
export interface BackupProblemDto { name: string; reason: string }

/**
 * Work on the backup files in the background (server/services/backupJobs.ts), one at a time:
 * - 'encrypt': the plain backups after the first password;
 * - 'change': re-encrypting them to a changed password;
 * - 'forgotten': a fresh backup with the new password first, then the old ones it opens re-encrypted, the rest deleted;
 * - 'resume': re-encrypting backups of an earlier password („Umstellung fortsetzen“);
 * - 'check': „Passwort prüfen“ – the newest backup decrypted and checked.
 */
export type BackupJobKind = 'encrypt' | 'change' | 'forgotten' | 'resume' | 'check'

export interface BackupJobDto {
  kind: BackupJobKind
  running: boolean
  /** Files done and to do (progress „3 von 14“). */
  done: number
  total: number
  startedAt: string
  finishedAt: string | null
  /** What the job did, once finished. */
  result: BackupPasswordResultDto | null
  /** „Passwort prüfen“: the day of the backup checked (null: none yet) and whether it was intact. */
  check: { date: IsoDate | null; readable: boolean } | null
  /** The job stopped (e.g. the fresh backup after „vergessen“ failed – then nothing was deleted). */
  error: string | null
  /** Files that failed; the others went on. */
  failed: BackupProblemDto[]
}

/** What a job did with the nightly backups on the server. */
export interface BackupPasswordResultDto {
  /** Plain backups encrypted. */
  encrypted: number
  /** Encrypted backups re-encrypted to the current password. */
  reencrypted: number
  /** Backups left as they are: the old password does not open them (damaged, or made with yet another one). */
  skipped: number
  /** Backups deleted („vergessen“: those the new password does not open). */
  deleted: number
  /** A fresh backup was made („vergessen“). */
  created: boolean
}

// ---- Hygieneplan (shared/domain/hygiene.ts) ----

/** A task of a Bereich, as the settings list it. */
export interface HygieneTaskDto {
  id: number
  areaId: number
  text: string
  frequency: HygieneFrequency
}

/** A Bereich with its tasks (not archived), in their order. */
export interface HygieneAreaDto {
  id: number
  name: string
  tasks: HygieneTaskDto[]
}

/** „Hygieneplan“ → Bereiche und Aufgaben: the facility's Bereiche in their order (not archived). */
export interface HygienePlanDto {
  areas: HygieneAreaDto[]
}

/** A tick as the tablet shows it under its task. */
export interface HygieneTickDto {
  id: number
  doneOn: IsoDate
  /** Minutes after midnight; null: entered after the fact in the office without a time. */
  doneAt: number | null
  name: string
  short: string
  /** The person at the tablet may take it back: their own of today, or anyone's with „Hygieneplan bearbeiten“. */
  canUndo: boolean
}

/** A task at the tablet with its ticks of the current period („nach Bedarf“: of today). */
export interface HygieneTabletTaskDto {
  id: number
  text: string
  frequency: HygieneFrequency
  /** Not done in the current period yet (never for „nach Bedarf“). */
  open: boolean
  ticks: HygieneTickDto[]
}

/** The tablet's „Hygieneplan“ after name and PIN: the person, today and every Bereich with its tasks. */
export interface HygieneTabletDto {
  name: string
  today: IsoDate
  areas: { id: number; name: string; tasks: HygieneTabletTaskDto[] }[]
}

/** One tick in a cell of the month overview. */
export interface HygieneMonthTickDto {
  id: number
  short: string
  name: string
  /** Minutes after midnight; null: entered after the fact without a time. */
  doneAt: number | null
  /** The task's text when it was ticked (it may have changed since). */
  taskText: string
  /** Ticked after the fact in the office („Nachtragen“): the account's name and the day it was entered; null at the tablet. */
  entered: { by: string; on: IsoDate } | null
}

/** A row of the month overview: a task with its ticks by day and the periods it stayed open. */
export interface HygieneMonthRowDto {
  taskId: number
  text: string
  frequency: HygieneFrequency
  /** Removed since (shown because it has ticks in the month). */
  archived: boolean
  cells: Partial<Record<IsoDate, HygieneMonthTickDto[]>>
  /** The ticks taken back, by day: the cell's details on the page (never printed). */
  removed: Partial<Record<IsoDate, HygieneMonthRemovedTickDto[]>>
  /** Periods (of the month or reaching into it, begun by today) without a tick: „offen“. */
  open: { from: IsoDate; to: IsoDate; label: string }[]
  /** Periods (once per week or longer) touching the month with a tick: nothing to add after the fact on their days. */
  done: { from: IsoDate; to: IsoDate }[]
}

/** A tick taken back: who took it back (the name as it was) and on which day. */
export interface HygieneMonthRemovedTickDto extends HygieneMonthTickDto {
  removed: { by: string; on: IsoDate }
}

/** „Hygieneplan“ → Monatsübersicht and its printout: per Bereich a table like the paper form. */
export interface HygieneMonthDto {
  year: number
  month: number
  facilityName: string
  /** grey: weekend, public holiday or closure day. */
  days: { date: IsoDate; grey: boolean }[]
  areas: { id: number; name: string; archived: boolean; rows: HygieneMonthRowDto[] }[]
  /** Kürzel = Name of everyone who ticked in the month. */
  legend: { short: string; name: string }[]
  /** The days „Nachtragen“ takes: from the oldest the Löschfrist keeps up to today. */
  backfill: { from: IsoDate; to: IsoDate }
  /** Who can be named when ticking after the fact („Nachtragen“): the facility's staff employed in the month. */
  staff: { id: number; name: string }[]
}

// ---- Betreuungskosten (shared/domain/careFees.ts) ----

/** A price of a Betreuungsform from `validFrom` on (cents). */
export interface CareFeeVersionDto {
  id: number
  careTypeId: number
  validFrom: IsoDate
  parentFeeCents: number
  mealFeeCents: number
  mealsIncluded: boolean
}

/** „Betreuungsformen und Kosten“ in the facility's card: its month rule and each care type's prices (oldest first). */
export interface CareFeeSettingsDto {
  monthMode: CareFeeMonthMode
  careTypes: { id: number; name: string; versions: CareFeeVersionDto[] }[]
}

/** A new price or a changed one. */
export interface CareFeeVersionInput {
  validFrom: IsoDate
  parentFeeCents: number
  mealFeeCents: number
  mealsIncluded: boolean
}

/** Einstellungen → Einrichtung → „Briefe“ (`saved` false: nothing stored yet, the texts come from the facility's Kontakt). */
export interface LetterSettingsDto extends LetterTexts {
  place: string
  signer: string
  headItems: LetterItem[]
  senderItems: LetterItem[]
  footItems: LetterItem[]
  margins: LetterMargins
  /** The facility's own standard text of the „Betreuungskosten-Bescheinigung“; null: the original one. */
  careFeeTexts: LetterTemplateLine[] | null
  /** The same for „Führungszeugnis anfordern“. */
  certificateTexts: LetterTemplateLine[] | null
  saved: boolean
}
/** `careFeeTexts` and `certificateTexts` left out: the standard text stays as it is; null: the original one again. */
export type LetterSettingsInput = Omit<LetterSettingsDto, 'saved' | 'careFeeTexts' | 'certificateTexts'>
  & { careFeeTexts?: LetterTemplateLine[] | null; certificateTexts?: LetterTemplateLine[] | null }

/**
 * What „Führungszeugnis anfordern“ starts with (shared/domain/certificateLetter.ts): the facility's standard text, Kopf,
 * Fußzeile and margins and, for an employee, what the record holds and the viewer may see ('' otherwise). The letter
 * itself is made in the browser and never sent back.
 */
export interface CertificateLetterDraftDto {
  template: LetterTemplateLine[]
  layout: LetterLayout
  facility: string
  place: string
  signer: string
  letterDate: IsoDate
  /** null: a person who is not in the app yet. */
  person: {
    name: string
    /** false: `name` is only the display name („Kim B.“) – no Vorname and Nachname in the record, or not for this viewer. */
    fullName: boolean
    birthDate: IsoDate | ''
    address: string
    job: string
  } | null
}

/**
 * The computed „Betreuungskosten-Bescheinigung“ of a child for a year (or the given period): the letter's values to
 * change by hand, the month table to check them, and what is missing (no care type, no care in the year, months without
 * a price).
 */
export interface CareFeeDraftDto {
  childId: number
  year: number
  careTypeName: string | null
  monthMode: CareFeeMonthMode
  /** The period computed from entry, leaving and move days (null: no care in the year). */
  defaultPeriod: { from: IsoDate; to: IsoDate } | null
  calculation: CareFeeCalculation
  content: CareFeeLetterContent
  warnings: {
    noCareType: boolean
    noPeriod: boolean
    missingMonths: number[]
    /** The meals were included in some counted months and paid on top in others. */
    mixedMeals: boolean
    /** Hints that the Betreuungsform changed in the year (the app prices the whole year with the current one). */
    careTypeChanged: boolean
    /**
     * The child was moved in from / out to another facility in the year: the month of the move is shared. `gap`: it had left
     * the old one before, so nothing is shared (an ordinary exit there and entry here).
     */
    movedIn: { date: IsoDate; facility: string; gap?: true } | null
    movedOut: { date: IsoDate; facility: string; gap?: true } | null
  }
  /** What the letter's texts are made of: the standard text (the facility's own or the original), the child, Kopf and Fußzeile. */
  template: LetterTemplateLine[]
  child: LetterChild
  layout: LetterLayout
  /** The letter of this year already printed (a new one replaces it after asking), or null. */
  existingLetter: { id: number; letterDate: IsoDate } | null
}

/** A printed letter in the dialog's list. */
export interface CareFeeLetterListItemDto {
  id: number
  year: number
  from: IsoDate
  to: IsoDate
  letterDate: IsoDate
  parentTotalCents: number
  /** The PDF copy in the documents; null: none could be made. */
  documentId: number | null
  createdAt: string
  /** The account that printed it (null: deleted since). */
  createdBy: string | null
}

/** POST …/care-fee-letters: the letter as printed; `documentId` null when the PDF copy could not be made. */
export interface CareFeeLetterCreatedDto {
  id: number
  documentId: number | null
}

/**
 * „Bescheinigungen drucken“: the children who were in the facility in the year, by name, each with its computed letter;
 * the standard text and Kopf/Fußzeile are the same for all (the page checks with them whether each letter fits on its page).
 */
export interface CareFeeBulkListDto {
  year: number
  template: LetterTemplateLine[]
  layout: LetterLayout
  groups: { id: number; name: string }[]
  children: CareFeeBulkChildDto[]
}
export interface CareFeeBulkChildDto {
  childId: number
  lastName: string
  firstName: string
  groupId: number | null
  leftOn: IsoDate | null
  /** The computed letter (dated today) and its warnings, as in the letter's dialog. */
  content: CareFeeLetterContent
  warnings: CareFeeDraftDto['warnings']
  child: LetterChild
  /** A Sperrvermerk, and the viewer is not the Träger: no new letter, one already printed can be printed again. */
  locked: boolean
  /** The letter of the year already printed, or null. */
  letter: { id: number; createdAt: string; documentId: number | null; content: CareFeeLetterContent } | null
}
/** POST /api/care-fee-letters/batch, one child: `created` false = the letter already printed, unchanged. */
export interface CareFeeBulkPrintedDto {
  id: number
  documentId: number | null
  created: boolean
}
/** Several printed letters for their common print page; `missing`: ids that are deleted or not the viewer's to read. */
export interface CareFeeLetterBatchDto {
  letters: CareFeeLetterDto[]
  missing: number
}

/** A printed letter for its print page. */
export interface CareFeeLetterDto {
  id: number
  childId: number
  year: number
  content: CareFeeLetterContent
  layout: LetterLayout
  /** The final texts; null: a letter from before they were stored (oldLetterLines). */
  texts: LetterLine[] | null
  createdAt: string
}
