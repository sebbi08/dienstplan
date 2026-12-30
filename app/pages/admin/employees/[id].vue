<script setup lang="ts">
import { mayRequestCertificate } from '#shared/domain/certificateLetter'
import { parseIsoDate, todayIso } from '#shared/domain/dates'
import { PIN_LENGTH, isValidPin, mayManagePins } from '#shared/domain/pin'
import { shareOf } from '#shared/domain/staffing/calc'
import { QUALIFICATIONS } from '#shared/domain/staffing/types'
import { BREAK_MODES, STAMP_CHANNELS, type BreakMode, type StampChannel } from '#shared/domain/stamping'
import { namePartsFit } from '#shared/domain/staffLists'
import { closureOnlyIn } from '#shared/domain/closureOnlyLeave'
import { hasSevereDisabilityIn, leaveBasis, statutoryLeaveOf, statutoryLeaveOverYear } from '#shared/domain/statutoryLeave'
import { tvoedLeaveDays } from '#shared/domain/tvoed'
import { formatSignedDuration, parseDuration } from '#shared/domain/time'
import { birthdayUncertainOn, needsBirthYear, youthLeaveOf } from '#shared/domain/youthProtection'
import type {
  BalanceDto, ChildSickYearDto, EmployeeDetailDto, EmployeeMoveResultDto, LeaveAccountDto, LeaveEntryRange, LeaveRemovalResultDto,
} from '#shared/types/api'
import { de } from '~/locales/de'
import { openShortfall, shortfallSentence } from '~/utils/closureOnlyLeave'
import { balanceClass } from '~/utils/colors'
import { showsComingYear } from '~/utils/comingYear'
import { leaveRemovalQuestion } from '~/utils/leaveEntry'
import { otherRanges, specialDays, specialLeaveReasonText, specialRanges } from '~/utils/specialLeave'
import {
  NO_QUALIFICATION, masterFieldsOf, masterUpdate, qualificationFieldsOf, qualificationUpdate, qualificationValue, reloadedFields,
  type MasterFields, type QualificationFields,
} from '~/utils/employeeForms'
import { formatDate, formatHours, formatNumber, hoursToMinutes, monthTitle, shiftMonth } from '~/utils/format'
import { errorCode, errorMessage } from '~/utils/errors'
import {
  DISABILITY_DEGREES, fieldErrorOf, genderItems, personalFieldsOf, personalInput, sensitiveFieldsOf, sensitiveInput,
  type FieldErrorCode, type PersonalFields, type SensitiveFields,
} from '~/utils/personnel'
import { pinStateText } from '~/utils/pin'
import {
  employeeSections, employeeTabs, requestedEmployeeSection, requestedEmployeeTab, type EmployeeSection, type EmployeeTab,
} from '~/utils/staffList'
import { inState } from '~/utils/states'
import { workdaysText } from '~/utils/workdays'
import { RESTRICTED_TINT } from '~/utils/visibility'

const route = useRoute()
const id = Number(route.params.id)
const { data: employee, refresh: refreshEmployee } = await useFetch<EmployeeDetailDto>(`/api/employees/${id}`)
// What the compact list does not show: the balance today and at the end of a chosen month, the leave account of a
// chosen year (Anspruch, Übertrag, genommen, verplant, frei).
const now = parseIsoDate(todayIso())
const balanceMonth = reactive({ year: now.year, month: now.month })
const leaveYear = ref(now.year)
const { data: todayBalances, refresh: refreshTodayBalances } = await useFetch<BalanceDto[]>('/api/balances', { query: { year: now.year, month: now.month } })
const { data: monthBalances, refresh: refreshMonthBalances } = await useFetch<BalanceDto[]>('/api/balances', {
  query: { year: computed(() => balanceMonth.year), month: computed(() => balanceMonth.month) },
})
const { data: leave, refresh: refreshLeave } = await useFetch<LeaveAccountDto[]>('/api/leave', { query: { year: leaveYear } })
// From 1 October the coming year's account is shown below the current one (a second request, same route).
const showComing = computed(() => showsComingYear(todayIso(), leaveYear.value))
const { data: comingLeave, error: comingLeaveError, refresh: refreshComingLeave } = await useFetch<LeaveAccountDto[]>('/api/leave', {
  query: { year: computed(() => leaveYear.value + 1) }, enabled: showComing,
})
async function refresh() {
  await Promise.all([refreshEmployee(), refreshTodayBalances(), refreshMonthBalances(), refreshLeave(), showComing.value ? refreshComingLeave() : Promise.resolve()])
}
const run = useAction(refresh)
const todayBalance = computed(() => todayBalances.value?.find(row => row.employeeId === id) ?? null)
const monthBalance = computed(() => monthBalances.value?.find(row => row.employeeId === id) ?? null)
/** A month that is over shows its final balance, the current and later ones the expected one. */
const monthIsOver = computed(() => balanceMonth.year * 12 + balanceMonth.month < now.year * 12 + now.month)
function changeBalanceMonth(delta: number) {
  Object.assign(balanceMonth, shiftMonth(balanceMonth.year, balanceMonth.month, delta))
}
const leaveRow = computed(() => leave.value?.find(row => row.employeeId === id) ?? null)
const comingLeaveRow = computed(() => {
  const row = comingLeave.value?.find(entry => entry.employeeId === id) ?? null
  // No entitlement recorded for the year or before: show the "no leave year" text.
  return row?.hasEntitlement ? row : null
})
/**
 * The account lines shown: the viewed year, and from 1 October the coming one below it, each with its own leave periods
 * (Urlaub, Sonderurlaub, ÜF; the coming year's also without an entitlement).
 */
const leaveBlocks = computed(() => [
  { year: leaveYear.value, row: leaveRow.value, coming: false, entries: leaveRow.value?.entryRanges ?? [] },
  ...(showComing.value
    ? [{
        year: leaveYear.value + 1, row: comingLeaveRow.value, coming: true,
        entries: comingLeave.value?.find(entry => entry.employeeId === id)?.entryRanges ?? [],
      }]
    : []),
])
const toast = useToast()
const { user } = useUserSession()
const { can } = useCan()
// Contract data is only sent to the Träger (editable: employees.contractEdit) or, when allowed, to the Leitung (read-only).
const canEditContract = computed(() => can('employees.contractEdit'))
const canMoveFacility = computed(() => can('employees.moveFacility'))
// PINs are set, cleared and unlocked only by the Leitung and the Träger (the server checks this as well).
const canManagePins = computed(() => mayManagePins(user.value?.role, can))
// The own stamping settings feed the own credited time: only the Träger changes them (server: own_account).
const canEditStamping = computed(() => user.value?.employeeId !== id || can('users.providerAccounts'))
// „Abwesenheit eintragen“ / „Bearbeiten“ / „Entfernen“: as editing the plan; the own leave only the Träger (others request it; server: own_leave_entry).
const canEnterLeave = computed(() => can('plan.edit') && (user.value?.employeeId !== id || user.value?.role === 'provider'))
// A Sperrvermerk (Art. 18 DSGVO): for everyone but the Träger the page is only read – every control in a
// <fieldset :disabled> is off (the server refuses the changes, 409 employee_restricted). Not the PIN (time tracking goes
// on by law), the reads (balance months) and „Zugang“ (sign-in, not the personnel file).
const readOnly = computed(() => employee.value?.restriction != null && !employee.value.canRestrict)
// Kinderkrankentage of the viewed year, with the right of the sick days (employees.sickness); shown only with eligible
// children or days taken.
const { data: childSick, refresh: refreshChildSick } = await useFetch<ChildSickYearDto>(`/api/employees/${id}/child-sick-days`, {
  query: { year: leaveYear }, enabled: computed(() => can('employees.sickness')),
})
const showChildSick = computed(() => can('employees.sickness') && !!childSick.value
  && (childSick.value.eligibleChildren > 0 || childSick.value.taken > 0))
/**
 * The dialog „Abwesenheit eintragen“ (`editing`: „Bearbeiten“ of that listed period); the coming year's block allows
 * only that year's dates.
 */
const leaveEntry = reactive<{ open: boolean; min?: string; max?: string; editing: LeaveEntryRange | null }>({ open: false, editing: null })
function openLeaveEntry(block: { year: number; coming: boolean }, editing: LeaveEntryRange | null = null) {
  Object.assign(leaveEntry, block.coming
    ? { open: true, min: `${block.year}-01-01`, max: `${block.year}-12-31`, editing }
    : { open: true, min: undefined, max: undefined, editing })
}
/** A listed period the dialog may change („Bearbeiten“): not an appointment's Fortbildung, not one with a time. */
const editableRange = (range: LeaveEntryRange) => !range.fromEvent && !range.timed
/** „Entfernen“ of a listed period: only its entries of that kind; the leave of closures stays (the server counts it). */
async function removeLeaveRange(range: LeaveEntryRange) {
  const kind = de.leaveEntry.kindNames[range.kind]
  if (!await confirm(leaveRemovalQuestion(kind, range.from, range.to, todayIso(), formatDate), { confirmLabel: de.leaveEntry.remove })) return
  let result: LeaveRemovalResultDto | undefined
  const ok = await run(async () => {
    result = await $fetch<LeaveRemovalResultDto>(`/api/employees/${id}/leave-entries`, {
      method: 'DELETE', query: { from: range.from, to: range.to, kind: range.kind, ...(range.timed ? { timed: 'true' } : {}) },
    })
  })
  if (!ok || !result) return
  toast.add({
    title: result.keptClosureDays
      ? de.leaveEntry.removedKeptClosure(result.removed, result.keptClosureDays)
      : de.leaveEntry.removed(result.removed),
    color: 'success',
  })
}

/**
 * The forms „Stammdaten“ and „Qualifikation“ of the tab „Stammdaten“ (one route, but each form saves only its own
 * fields). A reload keeps what is typed and not saved yet in a form; the form just saved shows the saved values.
 */
const master = reactive<MasterFields>({ name: '', shortName: '', leftOn: '', groupId: 0, birthday: '' })
const qualificationForm = reactive<QualificationFields>({ qualification: NO_QUALIFICATION, staffingShare: '' })
// Personalakte: the personal block (employees.personal) and the sensitive one (employees.sensitive) are part of
// „Stammdaten“ and saved with it, each only when the employee answer holds it (sending a block without its key is 403).
const personal = reactive<PersonalFields>(personalFieldsOf(undefined))
const sensitive = reactive<SensitiveFields>(sensitiveFieldsOf(undefined))
// The stored values as last loaded; the Stammdaten form compares against them (see useDirty below).
const loadedMaster = shallowRef<MasterFields | null>(null)
let loadedQualification: QualificationFields | null = null
const loadedPersonal = shallowRef<PersonalFields | null>(null)
const loadedSensitive = shallowRef<SensitiveFields | null>(null)
const justSaved = { master: false, qualification: false }
watch(employee, (value) => {
  if (!value) return
  const nextMaster = masterFieldsOf(value)
  const nextQualification = qualificationFieldsOf(value)
  const nextPersonal = personalFieldsOf(value.personal)
  const nextSensitive = sensitiveFieldsOf(value.sensitive)
  Object.assign(master, reloadedFields({ ...master }, loadedMaster.value, nextMaster, justSaved.master))
  Object.assign(qualificationForm, reloadedFields({ ...qualificationForm }, loadedQualification, nextQualification, justSaved.qualification))
  Object.assign(personal, reloadedFields({ ...personal }, loadedPersonal.value, nextPersonal, justSaved.master))
  Object.assign(sensitive, reloadedFields({ ...sensitive }, loadedSensitive.value, nextSensitive, justSaved.master))
  loadedMaster.value = nextMaster
  loadedQualification = nextQualification
  loadedPersonal.value = nextPersonal
  loadedSensitive.value = nextSensitive
  justSaved.master = justSaved.qualification = false
}, { immediate: true })
// Typed and not saved yet in „Stammdaten“ (master, personal and sensitive fields): leaving the page or the tab asks first.
useDirty(() => !!loadedMaster.value
  && !(sameValue({ ...master }, loadedMaster.value) && sameValue({ ...personal }, loadedPersonal.value) && sameValue({ ...sensitive }, loadedSensitive.value)))
/** Format errors of the personal and sensitive fields, shown at the field (from here or from the server). */
const masterErrors = ref<Record<string, FieldErrorCode>>({})
const masterError = (field: string) => (masterErrors.value[field] ? de.errors[masterErrors.value[field]] : undefined)
/** The birthday field: „TT.MM.JJJJ“ with the personal block, else „TT.MM.“; the error shows under it. */
const birthdayInvalid = ref(false)
const birthdayError = computed(() => birthdayInvalid.value
  ? (employee.value?.personal ? de.employees.birthdayInvalidWithYear : de.employees.birthdayInvalid)
  : masterError('birthYear'))
watch(() => master.birthday, () => { birthdayInvalid.value = false })
const disabilityDegreeItems = [
  { label: de.personnel.disabilityDegreeNone, value: 0 },
  ...DISABILITY_DEGREES.map(degree => ({ label: String(degree), value: degree })),
]

// Personalschlüssel: the qualification and the counting share (empty = the state's default, shown as placeholder).
const { data: staffingSettings } = useStaffingSettings()
const qualificationItems = [
  { label: de.staffing.qualificationNone, value: NO_QUALIFICATION },
  ...QUALIFICATIONS.map(key => ({ label: de.staffing.qualifications[key], value: key })),
]
// Baden-Württemberg: Kinderpfleger/innen and SPA are Fachkräfte there, Ergänzungskraft counts 0 % (KiTaG BW § 7 Abs. 2 Nr. 6).
const qualificationHelp = computed(() => (staffingSettings.value?.effective.land === 'BW'
  ? `${de.staffing.qualificationHint} ${de.staffing.qualificationHintBw}` : de.staffing.qualificationHint))
const sharePlaceholder = computed(() => {
  const rules = staffingSettings.value?.effective
  return rules ? de.staffing.sharePlaceholder(shareOf(rules, qualificationValue(qualificationForm), null)) : ''
})
const { data: groups, hasGroups } = useGroups()
const groupItems = computed(() => [
  ...(groups.value ?? []).map(group => ({ label: group.name, value: group.id })),
  { label: de.groups.springerOption, value: 0 },
])

const confirm = useConfirm()
const hoursForm = reactive({ weeklyHours: 39, validFrom: todayIso(), workdays: 31 })
const adjustmentForm = reactive({ date: todayIso(), sign: 1, amount: '', reason: '', paidOut: false })
const entitlementForm = reactive({ year: parseIsoDate(todayIso()).year, days: 30, carriedOverDays: 0 })
/**
 * Gesetzlicher Mindesturlaub of a year, only a hint (null outside the employment). The severe disability counts only
 * from the personnel file block the viewer was sent (employees.sensitive), so nothing about it shows without the right.
 */
function statutoryLeaveIn(year: number): number | null {
  if (!employee.value || !Number.isInteger(year) || year < 2000 || year > 2100) return null
  const sensitive = employee.value.sensitive
  const days = statutoryLeaveOf(employee.value, year, hasSevereDisabilityIn(sensitive, year), sensitive?.disabilityUntil ?? null).inYear
  return days > 0 ? days : null
}
/** The minimum per year of the saved entitlements (missing outside the employment). */
const statutoryMinimums = computed(() => {
  const byYear: Record<number, number> = {}
  for (const { year } of employee.value?.entitlements ?? []) {
    const days = statutoryLeaveIn(year)
    if (days !== null) byYear[year] = days
  }
  return byYear
})
const formStatutoryLeave = computed(() => statutoryLeaveIn(entitlementForm.year))
/**
 * The TVöD leave of a full year as the suggestion of the form (30, from 2027 on 31 days per 5-day week, converted to the
 * working days valid on 1 January of that year or on the first day); null for a year out of range.
 */
function tvoedLeaveIn(year: number): number | null {
  if (!employee.value || !Number.isInteger(year) || year < 2000 || year > 2100) return null
  return tvoedLeaveDays(year, leaveBasis(employee.value, year).workdaysPerWeek)
}
const formTvoedLeave = computed(() => tvoedLeaveIn(entitlementForm.year))
// The form starts with the suggestion and follows a changed year while it still holds the suggestion of the old one.
watch(() => employee.value?.id, () => {
  const days = tvoedLeaveIn(entitlementForm.year)
  if (days !== null) entitlementForm.days = days
}, { immediate: true })
watch(() => entitlementForm.year, (year, previous) => {
  const days = tvoedLeaveIn(year)
  if (days !== null && entitlementForm.days === tvoedLeaveIn(previous)) entitlementForm.days = days
})
/**
 * Mindesturlaub für Jugendliche (§ 19 JArbSchG) of a year, only a hint: by the age on 1 January, so only with the birth
 * year from the personal block (employees.personal); null for 18 and older, without the full birth date or outside the
 * employment.
 */
function youthLeaveIn(year: number): number | null {
  if (!employee.value?.personal || !Number.isInteger(year) || year < 2000 || year > 2100) return null
  const days = youthLeaveOf(employee.value, year, employee.value.birthday, employee.value.personal.birthYear)?.inYear ?? 0
  return days > 0 ? days : null
}
const youthMinimums = computed(() => {
  const byYear: Record<number, number> = {}
  for (const { year } of employee.value?.entitlements ?? []) {
    const days = youthLeaveIn(year)
    if (days !== null) byYear[year] = days
  }
  return byYear
})
const formYouthLeave = computed(() => youthLeaveIn(entitlementForm.year))
/** „Geburtsjahr fehlt“ for whoever can enter it, when the person may well be under 18 (by the qualification). */
const birthYearMissing = computed(() => !!employee.value?.personal && employee.value.personal.birthYear === null
  && needsBirthYear(employee.value.qualification))
/** „Geburtstag fehlt“: a birth year without a birthday in the year of the 18th birthday (still under 18 is unknown). */
const birthdayMissing = computed(() => !!employee.value?.personal
  && birthdayUncertainOn(employee.value.birthday, employee.value.personal.birthYear, todayIso()))

// Where the person clocks in and out, whether breaks are clocked or deducted automatically, and „Flexible Arbeitszeit“
// (Leitung decides; on the own record only the Träger).
const stamping = reactive<{ stampVia: StampChannel; breakMode: BreakMode; flexibleHours: boolean }>({
  stampVia: 'both', breakMode: 'stamp', flexibleHours: false,
})
watch(employee, (value) => {
  if (value) Object.assign(stamping, { stampVia: value.stampVia, breakMode: value.breakMode, flexibleHours: value.flexibleHours })
}, { immediate: true })
const stampViaItems = STAMP_CHANNELS.map(channel => ({ label: de.employees.stampChannels[channel], value: channel }))
const breakModeItems = BREAK_MODES.map(mode => ({ label: de.employees.breakModes[mode], value: mode }))
function saveStamping() {
  run(() => $fetch<unknown>(`/api/employees/${id}/stamping`, { method: 'PUT', body: { ...stamping } }), de.common.saved)
}

const pin = ref('')
async function savePin() {
  if (!isValidPin(pin.value)) {
    toast.add({ title: de.errors.pin_format, color: 'error' })
    return
  }
  const ok = await run(() => $fetch<unknown>(`/api/employees/${id}/pin`, { method: 'PUT', body: { pin: pin.value } }), de.common.saved)
  if (ok) pin.value = ''
}
/**
 * „PIN freischalten“ whenever there was a lock since the last right PIN: ends a running or lasting lock and starts the
 * escalation again at 15 minutes. A new PIN does the same.
 */
function unlockPin() {
  run(() => $fetch<unknown>(`/api/employees/${id}/pin/unlock`, { method: 'POST' }), de.employees.pinUnlocked)
}
/** The locks as loaded; a timed lock that has run out meanwhile still shows as running until the next refresh. */
const pinLock = computed(() => (employee.value ? pinStateText(employee.value) : null))
async function removePin() {
  if (await confirm(de.common.confirmDelete)) run(() => $fetch<unknown>(`/api/employees/${id}/pin`, { method: 'DELETE' }), de.common.deleted)
}

/**
 * Saves one form's fields („Stammdaten“ or „Qualifikation“); a check that fails is shown right away.
 * „Stammdaten“ adds the personal and sensitive blocks the viewer was sent (and only those).
 */
async function saveEmployee(part: 'master' | 'qualification') {
  if (!employee.value) return
  const update = part === 'master' ? masterUpdate(master, hasGroups.value, !!employee.value.personal, loadedMaster.value?.birthday ?? master.birthday) : qualificationUpdate(employee.value, qualificationForm)
  if ('error' in update) {
    if (update.error === 'employee_birthday_invalid') return void (birthdayInvalid.value = true)
    return void toast.add({ title: de.errors[update.error], color: 'error' })
  }
  let body: object = update.body
  if (part === 'master' && 'birthYear' in update) {
    masterErrors.value = {}
    // The year is part of the birthday field; it goes to the personal block like before.
    const personalBlock = employee.value.personal
      ? personalInput(update.birthYear === undefined ? personal : { ...personal, birthYear: update.birthYear === null ? '' : String(update.birthYear) })
      : null
    if (personalBlock && 'error' in personalBlock) return void (masterErrors.value = { birthYear: personalBlock.error })
    body = {
      ...update.body,
      ...(personalBlock ? { personal: personalBlock.value } : {}),
      ...(employee.value.sensitive ? { sensitive: sensitiveInput(sensitive) } : {}),
    }
  }
  justSaved[part] = true
  const ok = await run(async () => {
    try {
      await $fetch<unknown>(`/api/employees/${id}`, { method: 'PUT', body })
    }
    catch (failure) {
      if (part === 'master') masterErrors.value = fieldErrorOf(errorCode(failure))
      throw failure
    }
  }, de.common.saved)
  if (!ok) justSaved[part] = false
}

// Träger only: move the person to another facility (the employee is then no longer part of the active one).
const { data: facilities } = useFacilities()
const runMove = useAction()
const targetFacilityId = ref<number | undefined>(undefined)
const otherFacilities = computed(() => (facilities.value?.facilities ?? [])
  .filter(facility => facility.id !== facilities.value?.activeId)
  .map(facility => ({ label: facility.name, value: facility.id, state: facility.state })))
async function moveFacility() {
  const target = otherFacilities.value.find(item => item.value === targetFacilityId.value)
  if (!target) return
  // Other holidays then apply to this person, also for past days.
  const current = facilities.value?.facilities.find(facility => facility.id === facilities.value?.activeId)
  const stateHint = current && current.state !== target.state ? ` ${de.facilities.moveStateHint(inState(target.state))}` : ''
  if (!await confirm(de.facilities.moveConfirm(target.label) + stateHint, { confirmLabel: de.facilities.moveAction, danger: false })) return
  // No `run`: it would refresh this employee, who is no longer part of the active facility.
  let result: EmployeeMoveResultDto | null = null
  const moved = await runMove(async () => {
    result = await $fetch<EmployeeMoveResultDto>(`/api/employees/${id}/facility`, { method: 'PUT', body: { facilityId: target.value } })
  }, de.common.saved)
  if (moved) {
    // Inspection records the new facility cannot show were removed: said so (with an entry, if one was recorded – the
    // server lists only those whose folder the mover may use, who may see the result), and kept on screen a while.
    for (const removed of (result as EmployeeMoveResultDto | null)?.inspectionsRemoved ?? []) {
      toast.add({
        title: de.facilities.inspectionRemoved(removed.typeName, removed.certificate, target.label, removed.entry), color: 'warning',
        icon: 'i-lucide-triangle-alert', duration: 20000,
      })
    }
    await navigateTo('/admin/employees')
  }
}

function addHours() {
  run(() => $fetch<unknown>(`/api/employees/${id}/hours`, {
    method: 'POST', body: { weeklyMinutes: hoursToMinutes(hoursForm.weeklyHours), validFrom: hoursForm.validFrom, workdays: hoursForm.workdays },
  }), de.common.saved)
}

// „Stundenkonto ab“ and „Schließzeiten nachtragen“ need the right of the weekly hours (the server checks it too).
const canManageTime = computed(() => can('time.manage'))
/**
 * „Stundenkonto ab“ as typed ('' = empty: the account starts with the weekly hours). A reload (after any other save on
 * the page) keeps a date typed and not saved yet; the field follows the saved value only while it still shows the
 * value last loaded, or right after its own save.
 */
const balanceFrom = ref('')
let loadedBalanceFrom: string | null = null
let balanceFromJustSaved = false
watch(employee, (value) => {
  if (!value) return
  const saved = value.balanceFrom ?? ''
  if (balanceFromJustSaved || loadedBalanceFrom === null || balanceFrom.value === loadedBalanceFrom) balanceFrom.value = saved
  loadedBalanceFrom = saved
  balanceFromJustSaved = false
}, { immediate: true })
async function saveBalanceFrom() {
  balanceFromJustSaved = true
  const ok = await run(() => $fetch<unknown>(`/api/employees/${id}/balance-from`, {
    method: 'PUT', body: { balanceFrom: balanceFrom.value || null },
  }), de.common.saved)
  if (!ok) balanceFromJustSaved = false
}

/** „Schließzeiten nachtragen“: all closures from closuresFrom on (first weekly hours or move-in day), in empty days only. */
async function bookClosures() {
  const from = employee.value?.closuresFrom
  if (!employee.value || !from) return
  if (!await confirm(de.employees.bookClosuresConfirm(formatDate(from), employee.value.name), { confirmLabel: de.employees.bookClosures, danger: false })) return
  let booked = 0
  const ok = await run(async () => {
    booked = (await $fetch<{ booked: number }>(`/api/employees/${id}/book-closures`, { method: 'POST' })).booked
  })
  if (ok) toast.add({ title: de.employees.bookClosuresDone(booked), color: 'success' })
}

async function deleteHours(hoursId: number) {
  if (await confirm(de.common.confirmDelete)) run(() => $fetch<unknown>(`/api/employee-hours/${hoursId}`, { method: 'DELETE' }))
}

async function addAdjustment() {
  const minutes = parseDuration(adjustmentForm.amount)
  if (minutes === null) {
    toast.add({ title: de.employees.invalidDuration, color: 'error' })
    return
  }
  const ok = await run(() => $fetch<unknown>(`/api/employees/${id}/adjustments`, {
    method: 'POST',
    body: { date: adjustmentForm.date, minutes: minutes * adjustmentForm.sign, reason: adjustmentForm.reason, paidOut: adjustmentForm.paidOut },
  }), de.common.saved)
  if (ok) Object.assign(adjustmentForm, { amount: '', reason: '', paidOut: false })
}

/** „ausgezahlt“ on a booked adjustment, also afterwards (it keeps the booking for the longer period after leaving). */
async function setPaidOut(adjustmentId: number, paidOut: boolean) {
  const ok = await run(() => $fetch<unknown>(`/api/employees/${id}/adjustments/${adjustmentId}`, { method: 'PATCH', body: { paidOut } }), de.common.saved)
  // On failure the checkbox would still show the new state: reload what is saved.
  if (!ok) await refresh()
}

async function deleteAdjustment(adjustmentId: number) {
  if (await confirm(de.common.confirmDelete)) run(() => $fetch<unknown>(`/api/balance-adjustments/${adjustmentId}`, { method: 'DELETE' }))
}

function saveEntitlement() {
  run(() => $fetch<unknown>(`/api/employees/${id}/leave/${entitlementForm.year}`, {
    method: 'PUT', body: { days: entitlementForm.days, carriedOverDays: entitlementForm.carriedOverDays },
  }), de.common.saved)
}

/** Whether an entitlement counts for the year (recorded for it or carried into it), with `without` left out. */
function hasEntitlementIn(year: number, without?: number): boolean {
  return (employee.value?.entitlements ?? []).some(entitlement => entitlement.year <= year && entitlement.year !== without)
}

async function deleteEntitlement(year: number) {
  if (!employee.value) return
  // Extra days of years that would be left without any entitlement no longer count: said in the question.
  const uncounted = [...new Set(employee.value.leaveExtraDays
    .filter(extra => hasEntitlementIn(extra.year) && !hasEntitlementIn(extra.year, year)).map(extra => extra.year))]
  const question = de.employees.deleteEntitlementConfirm(year, employee.value.name)
    + (uncounted.length ? de.leaveExtraDays.entitlementDeleteNote(uncounted.join(', ')) : '')
  if (!await confirm(question, { confirmLabel: de.common.delete })) return
  run(() => $fetch<unknown>(`/api/employees/${id}/leave/${year}`, { method: 'DELETE' }), de.common.deleted)
}

// „Zusatztag nur für dieses Jahr“: whoever may save the entitlement (employees.edit; a Mitarbeiter with that right not on
// the own record, server: own_account).
const canEditEntitlement = computed(() => can('employees.edit')
  && (user.value?.employeeId !== id || user.value?.role === 'admin' || user.value?.role === 'provider'))
const extraDaysOpen = ref(false)

/**
 * „Urlaub nur an Schließtagen“, switched on or off from a year on (last, this or next year; this one first): the years
 * before stay as they are. Who may save the entitlement switches it (server: employees.edit, own_account).
 */
const closureOnlyYear = ref(now.year)
const closureOnlyYearOptions = [now.year - 1, now.year, now.year + 1].map(year => ({ label: String(year), value: year }))
const closureOnlyOnIn = (year: number) => !!employee.value && closureOnlyIn(employee.value, year)
async function switchClosureOnly() {
  if (!employee.value) return
  const year = closureOnlyYear.value
  const enabled = !closureOnlyOnIn(year)
  const question = enabled
    ? de.closureOnlyLeave.switchOnConfirm(employee.value.name, year)
    : de.closureOnlyLeave.switchOffConfirm(employee.value.name, year)
  const label = enabled ? de.closureOnlyLeave.switchOn(year) : de.closureOnlyLeave.switchOff(year)
  if (!await confirm(question, { confirmLabel: label })) return
  run(() => $fetch<unknown>(`/api/employees/${id}/closure-only-leave`, { method: 'PUT', body: { enabled, fromYear: year } }), de.common.saved)
}
/**
 * The counted entitlement leaves out the additional leave of a severe disability and the youth minimum (personnel file
 * data): whoever was sent that data sees here when it asks for more than the counted entitlement and its extra days.
 * Counted over every weekly-hours entry of the year, as the server counts the minimum.
 */
function higherMinimumOf(row: LeaveAccountDto): { minimum: number; missing: number } | null {
  if (!row.closureOnly || !employee.value) return null
  const sensitive = employee.value.sensitive
  if (!hasSevereDisabilityIn(sensitive, row.year) && youthLeaveIn(row.year) === null) return null
  const statutory = statutoryLeaveOverYear(employee.value, row.year, hasSevereDisabilityIn(sensitive, row.year), sensitive?.disabilityUntil ?? null).inYear
  const minimum = Math.max(statutory, youthLeaveIn(row.year) ?? 0)
  const missing = Math.round((minimum - row.account.entitlement - row.account.extraDays) * 100) / 100
  return minimum > row.closureOnly.statutoryMinimum && missing > 0 ? { minimum, missing } : null
}

async function deleteExtraDays(extra: EmployeeDetailDto['leaveExtraDays'][number]) {
  if (!employee.value || !await confirm(de.leaveExtraDays.deleteConfirm(extra.year, extra.days, employee.value.name), { confirmLabel: de.common.delete })) return
  run(() => $fetch<unknown>(`/api/employees/${id}/leave-extra-days/${extra.id}`, { method: 'DELETE' }), de.common.deleted)
}

function editEntitlement(entitlement: EmployeeDetailDto['entitlements'][number]) {
  Object.assign(entitlementForm, { year: entitlement.year, days: entitlement.days, carriedOverDays: entitlement.carriedOverDays })
}

// The page's tabs; `?tab=` opens one directly (nothing is remembered). A former tab key (`?tab=stamping`) opens the tab
// that holds its section now and scrolls to it; the old anchor #requirements still leads to its tab.
const router = useRouter()
const visibleSections = computed(() => employeeSections(can, user.value?.employeeId === id))
const visibleTabs = computed(() => employeeTabs(can, user.value?.employeeId === id))
const shows = (section: EmployeeSection) => visibleSections.value.includes(section)
// A form of a talk opened in „Gespräche“ may hold unsaved answers: leaving the page asks first.
useUnsavedGuard()
const requestedTab = () => requestedEmployeeTab(route.query.tab, route.hash, visibleTabs.value)
const tab = ref<EmployeeTab>(requestedTab())
function scrollToRequestedSection() {
  const section = requestedEmployeeSection(route.query.tab, visibleSections.value)
  if (section) nextTick(() => document.getElementById(`employee-section-${section}`)?.scrollIntoView({ block: 'start' }))
}
onMounted(scrollToRequestedSection)
watch(() => [route.query.tab, route.hash], () => {
  tab.value = requestedTab()
  scrollToRequestedSection()
})
/** The attributes of a tab's panel (all panels stay mounted, only the open one shows). */
const panel = (key: EmployeeTab) => ({ id: `employee-panel-${key}`, role: 'tabpanel', 'aria-labelledby': `employee-tab-${key}`, class: 'space-y-4' })
async function selectTab(next: EmployeeTab) {
  // Unsaved edits (e.g. an open form in „Gespräche“) survive another tab, but are not saved yet: ask before leaving.
  if (next !== tab.value && hasUnsavedChanges()
    && !await confirm(de.forms.tabSwitchConfirm, { confirmLabel: de.forms.tabSwitch, danger: false })) return
  tab.value = next
  router.replace({ query: { ...route.query, tab: next }, hash: '' })
}
/** Arrow keys, Home and End move between the tabs (and open the one reached), as in a tab list. */
async function onTabKey(event: KeyboardEvent) {
  const keys = visibleTabs.value
  const index = keys.indexOf(tab.value)
  const last = keys.length - 1
  const next = { ArrowRight: index === last ? 0 : index + 1, ArrowLeft: index <= 0 ? last : index - 1, Home: 0, End: last }[event.key]
  if (next === undefined || !keys[next]) return
  event.preventDefault()
  const target = keys[next]
  await selectTab(target)
  if (tab.value === target) nextTick(() => document.getElementById(`employee-tab-${target}`)?.focus())
}
</script>

<template>
  <div v-if="employee" class="max-w-4xl space-y-4">
    <NuxtLink to="/admin/employees" class="text-sm text-sky-700 hover:underline">← {{ de.employees.back }}</NuxtLink>
    <h1 class="text-2xl font-semibold">{{ employee.name }}</h1>
    <RestrictionBanner :restriction="employee.restriction" :can-restrict="employee.canRestrict" :url="`/api/employees/${id}/restriction`" kind="employee" :reload="refresh" />

    <!-- The tabs wrap on a phone instead of scrolling the page sideways. -->
    <div role="tablist" :aria-label="de.employees.tabsLabel" class="flex flex-wrap gap-1.5">
      <button
        v-for="key in visibleTabs" :id="`employee-tab-${key}`" :key="key" type="button" role="tab"
        :aria-selected="tab === key" :tabindex="tab === key ? 0 : -1" :aria-controls="`employee-panel-${key}`"
        class="min-h-10 rounded-full px-3.5 text-sm ring-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        :class="tab === key ? 'bg-sky-50 font-semibold text-sky-800 ring-sky-400' : 'bg-white text-gray-700 ring-gray-200 hover:bg-gray-50'"
        @click="selectTab(key)" @keydown="onTabKey"
      >
        {{ de.employees.tabs[key] }}
      </button>
    </div>

    <!-- All tabs stay mounted (v-show): what is typed in one survives a look at another. -->
    <div v-show="tab === 'master'" v-bind="panel('master')">
    <fieldset :disabled="readOnly" class="min-w-0 space-y-4">
    <form class="grid gap-3 rounded-lg bg-white p-4 ring-1 ring-gray-200 sm:grid-cols-4 sm:items-end" @submit.prevent="saveEmployee('master')">
      <h2 class="font-semibold sm:col-span-4">{{ de.employees.masterData }}</h2>
      <UFormField :label="de.employees.name" class="sm:col-span-2"><UInput v-model="master.name" class="w-full" required /></UFormField>
      <UFormField :label="de.employees.shortName"><UInput v-model="master.shortName" maxlength="10" class="w-full" /></UFormField>
      <UFormField :label="de.employees.leftOn"><DateTextInput v-model="master.leftOn" :label="de.employees.leftOn" class="w-full" /></UFormField>
      <UFormField v-if="hasGroups" :label="de.groups.employeeGroup" class="sm:col-span-2">
        <USelect v-model="master.groupId" :items="groupItems" class="w-full" />
      </UFormField>
      <UFormField
        :label="de.employees.birthday" :help="employee.personal ? de.employees.birthdayHintWithYear : de.employees.birthdayHint"
        :error="birthdayError" class="sm:col-span-2"
      >
        <UInput
          v-model="master.birthday" inputmode="numeric" maxlength="10" class="w-full"
          :placeholder="employee.personal ? de.employees.birthdayPlaceholderWithYear : de.employees.birthdayPlaceholder"
        />
        <p v-if="employee.personal?.birthYear != null && !employee.birthday" class="mt-1 text-xs text-gray-500">
          {{ de.employees.birthYearOnly(employee.personal.birthYear) }}
        </p>
        <p v-if="birthYearMissing" class="mt-1 rounded-md bg-amber-50 px-2 py-1 text-xs text-amber-800">{{ de.youth.birthYearMissing }}</p>
        <p v-if="birthdayMissing" class="mt-1 rounded-md bg-amber-50 px-2 py-1 text-xs text-amber-800">{{ de.youth.birthdayMissing }}</p>
      </UFormField>

      <!-- Personalakte §2: only when the answer holds the block (employees.personal / employees.sensitive). -->
      <template v-if="employee.personal">
        <UFormField :label="de.personnel.firstName" class="sm:col-span-2">
          <UInput v-model="personal.firstName" maxlength="100" autocomplete="off" class="w-full" />
        </UFormField>
        <UFormField :label="de.personnel.lastName" class="sm:col-span-2">
          <UInput v-model="personal.lastName" maxlength="100" autocomplete="off" class="w-full" />
        </UFormField>
        <p class="text-xs text-gray-500 sm:col-span-4">{{ de.personnel.namePartsHint }}</p>
        <p v-if="!namePartsFit(employee.name, personal.firstName, personal.lastName)" class="rounded-md bg-amber-50 px-2 py-1 text-xs text-amber-800 sm:col-span-4">
          {{ de.personnel.namePartsMismatch }}
        </p>
        <div class="grid gap-3 rounded-lg p-3 sm:col-span-4 sm:grid-cols-4 sm:items-end" :class="RESTRICTED_TINT">
          <div class="space-y-1 sm:col-span-4">
            <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
              <h3 class="font-semibold">{{ de.personnel.personalTitle }}</h3>
              <VisibilityBadge :right="['employees.personal', 'accidents.manage']" self />
            </div>
            <p class="text-xs text-gray-500">{{ de.personnel.personalHint }}</p>
          </div>
          <UFormField :label="de.personnel.gender" class="sm:col-span-4">
            <USelect v-model="personal.gender" :items="genderItems()" class="w-full sm:w-60" />
          </UFormField>
          <UFormField :label="de.personnel.street" class="sm:col-span-2">
            <UInput v-model="personal.street" maxlength="200" autocomplete="off" class="w-full" />
          </UFormField>
          <UFormField :label="de.personnel.postalCode" :error="masterError('postalCode')">
            <UInput v-model="personal.postalCode" inputmode="numeric" maxlength="5" autocomplete="off" class="w-full" />
          </UFormField>
          <UFormField :label="de.personnel.city">
            <UInput v-model="personal.city" maxlength="100" autocomplete="off" class="w-full" />
          </UFormField>
          <UFormField :label="de.personnel.phone" class="sm:col-span-2">
            <UInput v-model="personal.phone" type="tel" maxlength="50" autocomplete="off" class="w-full" />
          </UFormField>
          <UFormField :label="de.personnel.email" :error="masterError('email')" class="sm:col-span-2">
            <UInput v-model="personal.email" type="email" maxlength="200" autocomplete="off" class="w-full" />
          </UFormField>
        </div>
      </template>

      <div
        v-if="employee.sensitive" class="grid gap-3 rounded-lg p-3 sm:col-span-4 sm:grid-cols-4 sm:items-end"
        :class="RESTRICTED_TINT"
      >
        <div class="space-y-1 sm:col-span-4">
          <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h3 class="font-semibold">{{ de.personnel.sensitiveTitle }}</h3>
            <VisibilityBadge right="employees.sensitive" />
          </div>
          <p class="text-xs text-gray-500">{{ de.personnel.sensitiveHint }}</p>
        </div>
        <UFormField :label="de.personnel.nationality" class="sm:col-span-2">
          <UInput v-model="sensitive.nationality" maxlength="100" autocomplete="off" class="w-full" />
        </UFormField>
        <UFormField :label="de.personnel.disability" class="sm:col-span-2">
          <USwitch v-model="sensitive.disability" :label="sensitive.disability ? de.personnel.disabilityYes : de.personnel.disabilityNo" class="pt-1.5" />
        </UFormField>
        <template v-if="sensitive.disability">
          <UFormField :label="de.personnel.disabilityDegree" :error="masterError('disabilityDegree')">
            <USelect v-model="sensitive.disabilityDegree" :items="disabilityDegreeItems" class="w-full" />
          </UFormField>
          <UFormField :label="de.personnel.disabilityUntil" :help="de.personnel.disabilityUntilHint" :error="masterError('disabilityUntil')">
            <DateTextInput v-model="sensitive.disabilityUntil" :label="de.personnel.disabilityUntil" class="w-full" />
          </UFormField>
          <UCheckbox v-model="sensitive.disabilityEqual" :label="de.personnel.disabilityEqual" class="sm:col-span-2 sm:pb-2" />
        </template>
      </div>
      <div class="sm:col-span-4"><UButton type="submit" :label="de.common.save" /></div>
    </form>

    <!-- „Kinder“: the same right as the personal data (the answer holds `personal` only with employees.personal). -->
    <EmployeesChildrenSection v-if="employee.personal" :employee-id="id" @saved="refreshChildSick" />

    <EmployeesEmergencyContactsSection :employee-id="id" />

    <!-- The same route as the master data, but only the qualification and the share are sent from here. -->
    <form
      id="employee-section-qualification" class="grid scroll-mt-32 gap-3 rounded-lg bg-white p-4 ring-1 ring-gray-200 sm:grid-cols-4 sm:items-end"
      @submit.prevent="saveEmployee('qualification')"
    >
      <h2 class="font-semibold sm:col-span-4">{{ de.staffing.qualification }}</h2>
      <UFormField :label="de.staffing.qualification" :help="qualificationHelp" class="sm:col-span-2">
        <USelect v-model="qualificationForm.qualification" :items="qualificationItems" class="w-full" />
      </UFormField>
      <UFormField :label="de.staffing.share" :help="de.staffing.shareHint" class="sm:col-span-2">
        <UInput v-model="qualificationForm.staffingShare" type="number" min="0" max="100" step="1" :placeholder="sharePlaceholder" class="w-full" />
      </UFormField>
      <div class="sm:col-span-4"><UButton type="submit" :label="de.common.save" /></div>
    </form>

    <form v-if="canMoveFacility && otherFacilities.length" class="flex flex-wrap items-end gap-3 rounded-lg bg-white p-4 ring-1 ring-gray-200" @submit.prevent="moveFacility">
      <h2 class="w-full font-semibold">{{ de.facilities.move }}</h2>
      <UFormField :label="de.facilities.active">
        <USelect v-model="targetFacilityId" :items="otherFacilities" class="w-56" />
      </UFormField>
      <UButton type="submit" :disabled="targetFacilityId === undefined" :label="de.facilities.moveAction" />
    </form>
    </fieldset>
    </div>

    <div v-show="tab === 'contract'" v-bind="panel('contract')">
    <fieldset :disabled="readOnly" class="min-w-0 space-y-4">
    <!-- Vertragsangaben with Probezeit and Elternzeit: only with the contract data (employees.contractView). -->
    <div v-if="employee.contract" id="employee-section-contract" class="scroll-mt-32">
      <EmployeesContractSection
        :employee-id="id" :contract="employee.contract" :qualification="employee.qualification"
        :editable="canEditContract" @saved="refresh"
      />
    </div>
    <div v-if="employee.contract" id="employee-section-parentalLeave" class="scroll-mt-32">
      <EmployeesParentalLeaveSection :employee-id="id" />
    </div>

    <!-- Personalakte: mounted only with the right, loaded in the browser only once the tab is opened. -->
    <div v-if="shows('payroll')" id="employee-section-payroll" class="scroll-mt-32">
      <EmployeesPayrollSection :employee-id="id" :active="tab === 'contract'" />
    </div>
    </fieldset>
    </div>

    <div v-show="tab === 'times'" v-bind="panel('times')">
    <fieldset :disabled="readOnly" class="min-w-0">
    <section id="employee-section-hours" class="scroll-mt-32 space-y-3 rounded-lg bg-white p-4 ring-1 ring-gray-200">
      <h2 class="font-semibold">{{ de.employees.hoursHistory }}</h2>
      <table class="w-full text-sm">
        <thead class="text-left text-xs text-gray-500"><tr><th>{{ de.employees.validFrom }}</th><th>{{ de.employees.weeklyHours }}</th><th>{{ de.employees.workdays }}</th><th /></tr></thead>
        <tbody>
          <tr v-for="period in employee.hours" :key="period.id" class="border-t border-gray-100">
            <td class="py-1">{{ formatDate(period.validFrom) }}</td>
            <td class="py-1">{{ formatHours(period.weeklyMinutes) }}</td>
            <td class="py-1">{{ workdaysText(period.workdays) }}</td>
            <td class="py-1 text-right"><UButton size="xs" color="error" variant="ghost" icon="i-lucide-trash-2" :aria-label="de.common.delete" @click="deleteHours(period.id)" /></td>
          </tr>
        </tbody>
      </table>
      <form class="flex flex-wrap items-end gap-3" @submit.prevent="addHours">
        <UFormField :label="de.employees.weeklyHours"><UInput v-model.number="hoursForm.weeklyHours" type="number" step="0.25" min="0" /></UFormField>
        <UFormField :label="de.employees.validFrom"><DateTextInput v-model="hoursForm.validFrom" :label="de.employees.validFrom" class="w-44" required /></UFormField>
        <UFormField :label="de.employees.workdays"><WorkdayPicker v-model="hoursForm.workdays" /></UFormField>
        <UButton type="submit" icon="i-lucide-plus" :label="de.employees.addHours" />
      </form>
      <p class="text-xs text-gray-500">{{ de.employees.validFromHint }}</p>
    </section>
    </fieldset>

    <section id="employee-section-balance" class="scroll-mt-32 space-y-2 rounded-lg bg-white px-4 py-3 text-sm ring-1 ring-gray-200">
      <h2 class="font-semibold">{{ de.balances.account }}</h2>
      <p>
        {{ de.balances.today }}:
        <span v-if="todayBalance" class="font-semibold" :class="balanceClass(todayBalance.today)">{{ formatSignedDuration(todayBalance.today) }}</span>
        <span v-else class="text-gray-400">–</span>
      </p>
      <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span>{{ monthIsOver ? de.employees.monthEndOver : de.balances.monthEnd }}</span>
        <span class="flex items-center">
          <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-chevron-left" :aria-label="de.common.previousMonth" @click="changeBalanceMonth(-1)" />
          <span class="min-w-32 text-center font-medium">{{ monthTitle(balanceMonth.year, balanceMonth.month) }}</span>
          <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-chevron-right" :aria-label="de.common.nextMonth" @click="changeBalanceMonth(1)" />
        </span>
        <span v-if="monthBalance" class="font-semibold" :class="balanceClass(monthBalance.monthEnd)">{{ formatSignedDuration(monthBalance.monthEnd) }}</span>
        <span v-else class="text-gray-400">–</span>
      </div>
      <fieldset v-if="canManageTime" :disabled="readOnly" class="min-w-0">
        <form class="flex flex-wrap items-end gap-3 pt-1" @submit.prevent="saveBalanceFrom">
          <UFormField :label="de.employees.balanceFrom">
            <DateTextInput v-model="balanceFrom" :label="de.employees.balanceFrom" class="w-44" />
          </UFormField>
          <UButton type="submit" color="neutral" variant="outline" :label="de.common.save" />
        </form>
      </fieldset>
      <p v-else-if="employee.balanceFrom">{{ de.employees.balanceFrom }}: {{ formatDate(employee.balanceFrom) }}</p>
      <p class="text-xs text-gray-500">{{ de.employees.balanceFromHint }}</p>
    </section>
    <fieldset :disabled="readOnly" class="min-w-0 space-y-4">
    <section class="space-y-3 rounded-lg bg-white p-4 ring-1 ring-gray-200">
      <h2 class="font-semibold">{{ de.employees.adjustments }}</h2>
      <p class="text-xs text-gray-500">{{ de.employees.adjustmentsHint }}</p>
      <p v-if="employee.adjustments.length === 0" class="text-sm text-gray-500">{{ de.employees.noEntries }}</p>
      <table v-else class="w-full text-sm">
        <tbody>
          <tr v-for="adjustment in employee.adjustments" :key="adjustment.id" class="border-t border-gray-100">
            <td class="py-1">{{ formatDate(adjustment.date) }}</td>
            <td class="py-1 font-medium" :class="balanceClass(adjustment.minutes)">{{ formatSignedDuration(adjustment.minutes) }}</td>
            <td class="py-1">{{ adjustment.reason }}</td>
            <td class="py-1">
              <UCheckbox
                size="xs" :model-value="adjustment.paidOut" :label="de.employees.paidOut"
                @update:model-value="setPaidOut(adjustment.id, $event === true)"
              />
            </td>
            <td class="py-1 text-right"><UButton size="xs" color="error" variant="ghost" icon="i-lucide-trash-2" :aria-label="de.common.delete" @click="deleteAdjustment(adjustment.id)" /></td>
          </tr>
        </tbody>
      </table>
      <form class="flex flex-wrap items-end gap-3" @submit.prevent="addAdjustment">
        <UFormField :label="de.employees.date"><DateTextInput v-model="adjustmentForm.date" :label="de.employees.date" class="w-44" required /></UFormField>
        <UFormField :label="de.employees.sign">
          <select v-model.number="adjustmentForm.sign" class="h-8 rounded-md border border-gray-300 bg-white px-2 text-sm">
            <option :value="1">{{ de.employees.plus }}</option>
            <option :value="-1">{{ de.employees.minus }}</option>
          </select>
        </UFormField>
        <UFormField :label="de.employees.amount"><UInput v-model="adjustmentForm.amount" placeholder="12:30" required /></UFormField>
        <UFormField :label="de.employees.reason"><UInput v-model="adjustmentForm.reason" maxlength="200" required /></UFormField>
        <UCheckbox v-model="adjustmentForm.paidOut" :label="de.employees.paidOut" class="pb-1.5" />
        <UButton type="submit" icon="i-lucide-plus" :label="de.employees.addAdjustment" />
      </form>
      <p class="text-xs text-gray-500">{{ de.employees.paidOutHint }}</p>
    </section>

    <section id="employee-section-leave" class="scroll-mt-32 space-y-1 rounded-lg bg-white px-4 py-3 text-sm ring-1 ring-gray-200">
      <div class="flex flex-wrap items-center gap-x-2">
        <h2 class="font-semibold">{{ de.leave.title }}</h2>
        <YearNav v-model="leaveYear" />
      </div>
      <template v-for="block in leaveBlocks" :key="block.year">
        <h3 v-if="leaveBlocks.length > 1" class="pt-1 font-semibold">{{ block.year }}</h3>
        <p v-if="block.row">
          {{ de.leave.entitlement }} {{ formatNumber(block.row.account.entitlement) }}
          <span v-if="block.row.inheritedFrom !== null" class="text-xs text-gray-500">{{ de.leave.inheritedFrom(block.row.inheritedFrom) }}</span>
          <span v-if="block.row.closureOnly" class="text-xs text-gray-500">{{ de.closureOnlyLeave.breakdown(block.row.closureOnly.closureDays, block.row.closureOnly.shortfall) }}</span>
          <span v-if="block.row.account.extraDays">{{ de.leaveExtraDays.plus(block.row.account.extraDays) }}</span>
          <span class="mx-1.5 text-gray-300">|</span>{{ de.leave.carriedOver }} {{ formatNumber(block.row.account.carriedOver) }}
          <span class="mx-1.5 text-gray-300">|</span>{{ de.leave.taken }} {{ formatNumber(block.row.account.taken) }}
          <span class="mx-1.5 text-gray-300">|</span>{{ de.leave.planned }} {{ formatNumber(block.row.account.planned) }}
          <span class="mx-1.5 text-gray-300">|</span>{{ de.leave.available }}
          <span class="font-semibold" :class="block.row.account.available < 0 ? 'text-red-700' : ''">{{ formatNumber(block.row.account.available) }}</span>
        </p>
        <p v-else-if="block.coming && comingLeaveError" class="text-red-700">{{ errorMessage(comingLeaveError) }}</p>
        <p v-else class="text-gray-500">{{ de.employees.noLeaveYear }}</p>
        <!-- „Zusatztag nur für dieses Jahr“ with its reasons, below the account line. -->
        <p v-if="block.row?.extraDays.length" class="text-xs text-gray-500">
          {{ block.row.extraDays.map(extra => de.leaveExtraDays.item(extra.days, extra.reason)).join(' · ') }}
        </p>
        <p v-if="block.coming && block.row?.carriedAutomatically" class="text-xs text-gray-500">{{ de.leave.carryForecast(block.year - 1) }}</p>
        <!-- Elternzeit: the cut of the entitlement (§ 17 Abs. 1 BEEG) and the remaining leave that does not lapse (Abs. 2). -->
        <p v-if="block.row?.parentalLeaveCut" class="text-xs text-gray-600">{{ de.parentalLeave.leaveCut(formatNumber(block.row.parentalLeaveCut)) }}</p>
        <p v-if="block.row?.parentalLeaveProtectedUntil" class="text-xs text-gray-600">
          {{ de.parentalLeave.leaveProtected(formatDate(block.row.parentalLeaveProtectedUntil)) }}
        </p>
        <div v-if="otherRanges(block.entries).length" class="pt-1">
          <p class="text-xs font-medium text-gray-500">{{ de.leaveEntry.ranges }}</p>
          <ul>
            <li v-for="range in otherRanges(block.entries)" :key="`${range.kind}-${range.from}-${range.fromEvent?.id ?? (range.timed ? 't' : 'h')}`" class="flex flex-wrap items-center gap-x-2">
              <span>{{ formatDate(range.from) }}–{{ formatDate(range.to) }}</span>
              <span class="text-gray-500">{{ de.leaveEntry.kindNames[range.kind] }}, {{ de.leave.days(range.days) }}</span>
              <span v-if="range.fromEvent" class="text-xs text-gray-500">{{ de.leaveEntry.fromEvent(range.fromEvent.title) }}</span>
              <span v-else-if="range.timed" class="text-xs text-gray-500">{{ de.leaveEntry.timedNote }}</span>
              <template v-if="canEnterLeave && !range.fromEvent">
                <UButton
                  v-if="editableRange(range)" size="xs" color="neutral" variant="ghost" icon="i-lucide-pencil" :label="de.leaveEntry.edit"
                  @click="openLeaveEntry(block, range)"
                />
                <UButton size="xs" color="error" variant="ghost" icon="i-lucide-trash-2" :label="de.leaveEntry.remove" @click="removeLeaveRange(range)" />
              </template>
            </li>
          </ul>
        </div>
        <!-- Sonderurlaub with its reason (the reason only for Leitung and Träger: the server leaves it out otherwise). -->
        <div v-if="specialRanges(block.entries).length" class="pt-1">
          <p class="text-xs font-medium text-gray-500">
            {{ de.specialLeave.yearTitle(block.year, de.leave.days(specialDays(block.entries))) }}
          </p>
          <ul>
            <li v-for="range in specialRanges(block.entries)" :key="`${range.kind}-${range.from}`" class="flex flex-wrap items-center gap-x-2">
              <span>{{ formatDate(range.from) }}–{{ formatDate(range.to) }}</span>
              <span class="text-gray-500">{{ de.leave.days(range.days) }}</span>
              <span v-if="specialLeaveReasonText(range)" class="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md px-1.5 py-0.5" :class="RESTRICTED_TINT">
                {{ specialLeaveReasonText(range) }} <VisibilityBadge right="employees.sickness" self />
              </span>
              <UButton
                v-if="canEnterLeave" size="xs" color="neutral" variant="ghost" icon="i-lucide-pencil" :label="de.leaveEntry.edit"
                @click="openLeaveEntry(block, range)"
              />
              <UButton v-if="canEnterLeave" size="xs" color="error" variant="ghost" icon="i-lucide-trash-2" :label="de.leaveEntry.remove" @click="removeLeaveRange(range)" />
            </li>
          </ul>
        </div>
        <div v-if="canEnterLeave" class="pt-1">
          <UButton size="xs" color="neutral" variant="outline" icon="i-lucide-calendar-plus" :label="de.leaveEntry.add" @click="openLeaveEntry(block)" />
        </div>
      </template>
      <p v-if="showChildSick && childSick" class="pt-1" :class="childSick.taken > childSick.entitlement ? 'text-amber-800' : ''" :title="de.staffChildren.sickYearHint">
        {{ de.staffChildren.sickYear(childSick.year, childSick.taken, childSick.entitlement) }}
      </p>
      <LeaveClosureList v-if="leaveRow" :closures="leaveRow.closures" class="pt-1" />
      <p v-if="canEnterLeave && leaveRow?.closures.some(closure => closure.days > 0)" class="text-xs text-gray-500">{{ de.leaveEntry.closureNote }}</p>
      <LeaveEntryDialog
        v-if="canEnterLeave" v-model:open="leaveEntry.open" :employee-id="id" :name="employee.name"
        :min="leaveEntry.min" :max="leaveEntry.max" :editing="leaveEntry.editing" @saved="refresh"
      />
      <div v-if="canManageTime && employee.closuresFrom" class="pt-2">
        <UButton size="sm" color="neutral" variant="outline" icon="i-lucide-calendar-plus" :label="de.employees.bookClosures" @click="bookClosures" />
      </div>
    </section>
    <section class="space-y-3 rounded-lg bg-white p-4 ring-1 ring-gray-200">
      <h2 class="font-semibold">{{ de.employees.entitlements }}</h2>
      <!-- „Urlaub nur an Schließtagen“ from a year on (the years before stay as they are). -->
      <div class="space-y-1 text-sm">
        <p class="font-medium">
          {{ de.closureOnlyLeave.label }}
          <span class="font-normal text-gray-600">{{ de.closureOnlyLeave.period(employee.closureOnlyFromYear, employee.closureOnlyUntilYear) }}</span>
        </p>
        <MoreHint class="text-xs text-gray-500" :text="de.closureOnlyLeave.hint" :more="de.closureOnlyLeave.hintMore" />
        <div v-if="canEditEntitlement" class="flex flex-wrap items-end gap-2">
          <UFormField :label="de.closureOnlyLeave.fromYear">
            <USelect v-model="closureOnlyYear" :items="closureOnlyYearOptions" class="w-28" />
          </UFormField>
          <UButton
            size="sm" color="neutral" variant="outline"
            :label="closureOnlyOnIn(closureOnlyYear) ? de.closureOnlyLeave.switchOff(closureOnlyYear) : de.closureOnlyLeave.switchOn(closureOnlyYear)"
            @click="switchClosureOnly"
          />
        </div>
        <!-- No contract tops the closures up while the setting is on (the stored value is kept); a tariff may give more. -->
        <div v-if="employee.closureOnlyFromYear !== null" class="space-y-0.5 pt-1 text-xs text-gray-600">
          <p>{{ de.closureOnlyLeave.contractNotApplied }}</p>
          <p>{{ de.closureOnlyLeave.tariffHint }}</p>
        </div>
      </div>
      <!-- The counted entitlement of the years shown above that have it (read-only), with the warning while the closures
           give less than the statutory minimum and some of those days are still free. -->
      <div v-if="leaveBlocks.some(block => closureOnlyOnIn(block.year))" class="space-y-2 text-sm">
        <div v-for="block in leaveBlocks.filter(item => closureOnlyOnIn(item.year))" :key="block.year" class="space-y-1">
          <template v-if="block.row?.closureOnly">
            <template v-if="block.row.closureOnly.closuresEntered">
              <p>
                {{ de.closureOnlyLeave.entitlement(block.year, block.row.closureOnly.closureDays) }}
                <span class="text-xs text-gray-500">{{ de.closureOnlyLeave.minimum(block.row.closureOnly.statutoryMinimum) }}</span>
              </p>
              <div v-if="openShortfall(block.row.closureOnly, block.row.account) > 0" class="rounded-md bg-amber-50 px-3 py-2 text-amber-800">
                <p class="font-medium">{{ shortfallSentence(block.row.closureOnly, openShortfall(block.row.closureOnly, block.row.account)) }}</p>
                <p class="text-xs">{{ de.closureOnlyLeave.shortfallHint }}</p>
              </div>
              <p v-else-if="block.row.closureOnly.shortfall > 0" class="text-xs text-gray-500">{{ de.closureOnlyLeave.shortfallPlanned(block.row.closureOnly.shortfall) }}</p>
            </template>
            <p v-else class="text-gray-700">{{ de.closureOnlyLeave.notEntered(block.year) }}</p>
            <p v-if="higherMinimumOf(block.row)" class="rounded-md bg-amber-50 px-3 py-2 text-amber-800">
              {{ de.closureOnlyLeave.higherMinimum(formatNumber(higherMinimumOf(block.row)!.minimum), higherMinimumOf(block.row)!.missing) }}
            </p>
          </template>
          <p v-else class="text-gray-500">{{ block.year }}: {{ de.employees.noLeaveYear }}</p>
        </div>
        <p v-if="employee.entitlements.length" class="text-xs text-gray-500">{{ de.closureOnlyLeave.recordedIgnored }}</p>
      </div>
      <p v-if="!closureOnlyOnIn(leaveYear)" class="text-sm text-gray-500">{{ de.employees.entitlementsHint }}</p>
      <table v-if="employee.entitlements.length || !closureOnlyOnIn(leaveYear)" class="w-full text-sm">
        <thead class="text-left text-xs text-gray-500"><tr><th>{{ de.employees.year }}</th><th>{{ de.employees.days }}</th><th>{{ de.employees.carriedOver }}</th><th /></tr></thead>
        <tbody>
          <tr v-for="entitlement in employee.entitlements" :key="entitlement.id" class="border-t border-gray-100">
            <td class="py-1">{{ entitlement.year }}</td>
            <td class="py-1">
              {{ formatNumber(entitlement.days) }}
              <template v-if="statutoryMinimums[entitlement.year] !== undefined">
                <span class="ml-1 text-xs text-gray-500">{{ de.employees.statutoryLeaveAtLeast(formatNumber(statutoryMinimums[entitlement.year]!)) }}</span>
                <span
                  v-if="entitlement.days < statutoryMinimums[entitlement.year]! && !(entitlement.days < (youthMinimums[entitlement.year] ?? 0))"
                  class="mt-1 block rounded-md bg-amber-50 px-2 py-1 text-xs text-amber-800"
                >{{ de.employees.statutoryLeaveBelow }}</span>
              </template>
              <template v-if="youthMinimums[entitlement.year] !== undefined">
                <span class="ml-1 text-xs text-gray-500">{{ de.youth.leaveAtLeast(formatNumber(youthMinimums[entitlement.year]!)) }}</span>
                <span v-if="entitlement.days < youthMinimums[entitlement.year]!" class="mt-1 block rounded-md bg-amber-50 px-2 py-1 text-xs text-amber-800">{{ de.youth.leaveBelow(formatNumber(youthMinimums[entitlement.year]!)) }}</span>
              </template>
            </td>
            <td class="py-1">
              {{ formatNumber(entitlement.carriedOverDays) }}
              <span v-if="entitlement.carriedAutomatically" class="text-xs text-gray-500">{{ de.employees.carriedAutomatically }}</span>
            </td>
            <td class="py-1 text-right">
              <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-pencil" :aria-label="de.common.edit" @click="editEntitlement(entitlement)" />
              <UButton size="xs" color="error" variant="ghost" icon="i-lucide-trash-2" :aria-label="de.common.delete" @click="deleteEntitlement(entitlement.year)" />
            </td>
          </tr>
        </tbody>
      </table>
      <!-- „Zusatztag nur für dieses Jahr“: counts only in its year (the entitlement of later years stays). -->
      <div v-if="employee.leaveExtraDays.length" class="text-sm">
        <p class="text-xs font-medium text-gray-500">{{ de.leaveExtraDays.listTitle }}</p>
        <ul>
          <li v-for="extra in employee.leaveExtraDays" :key="extra.id" class="flex flex-wrap items-center gap-x-2">
            <span>{{ de.leaveExtraDays.line(extra.year, extra.days, extra.reason) }}</span>
            <span class="text-xs text-gray-500">{{ de.leaveExtraDays.by(extra.createdBy, formatDate(todayIso(new Date(extra.createdAt)))) }}</span>
            <span v-if="!closureOnlyOnIn(extra.year) && !hasEntitlementIn(extra.year)" class="rounded-md bg-amber-50 px-1.5 text-xs text-amber-800">{{ de.leaveExtraDays.notCounted(extra.year) }}</span>
            <UButton v-if="canEditEntitlement" size="xs" color="error" variant="ghost" icon="i-lucide-trash-2" :aria-label="de.common.delete" @click="deleteExtraDays(extra)" />
          </li>
        </ul>
      </div>
      <div v-if="canEditEntitlement">
        <UButton size="xs" color="neutral" variant="outline" icon="i-lucide-gift" :label="de.leaveExtraDays.add" @click="extraDaysOpen = true" />
        <EmployeesLeaveExtraDaysDialog v-model:open="extraDaysOpen" :employee-id="id" :name="employee.name" @saved="refresh" />
      </div>
      <form class="flex flex-wrap items-end gap-3" @submit.prevent="saveEntitlement">
        <UFormField :label="de.employees.year"><UInput v-model.number="entitlementForm.year" type="number" min="2000" max="2100" /></UFormField>
        <UFormField :label="de.employees.days"><UInput v-model.number="entitlementForm.days" type="number" step="0.5" min="0" /></UFormField>
        <UFormField :label="de.employees.carriedOver"><UInput v-model.number="entitlementForm.carriedOverDays" type="number" step="0.5" min="0" /></UFormField>
        <UButton type="submit" :label="de.employees.saveEntitlement" :disabled="closureOnlyOnIn(entitlementForm.year)" />
      </form>
      <p v-if="closureOnlyOnIn(entitlementForm.year)" class="text-xs text-gray-600">{{ de.closureOnlyLeave.formYear(entitlementForm.year) }}</p>
      <!-- The hints for a recorded entitlement; none while „Urlaub nur an Schließtagen“ counts the year (no TVöD top-up). -->
      <template v-else>
        <p v-if="formTvoedLeave !== null" class="text-xs text-gray-500">{{ de.employees.tvoedLeave(formatNumber(formTvoedLeave), entitlementForm.year) }}</p>
        <template v-if="formStatutoryLeave !== null">
          <p class="text-xs text-gray-500">{{ de.employees.statutoryLeaveAtLeast(formatNumber(formStatutoryLeave)) }}</p>
          <p v-if="entitlementForm.days < formStatutoryLeave && !(entitlementForm.days < (formYouthLeave ?? 0))" class="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">{{ de.employees.statutoryLeaveBelow }}</p>
        </template>
        <template v-if="formYouthLeave !== null">
          <p class="text-xs text-gray-500">{{ de.youth.leaveAtLeast(formatNumber(formYouthLeave)) }}</p>
          <p v-if="entitlementForm.days < formYouthLeave" class="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">{{ de.youth.leaveBelow(formatNumber(formYouthLeave)) }}</p>
        </template>
      </template>
      <!-- From the stored hours and entitlement; reloaded with the page's data (after saving hours, entitlement, leave). -->
      <EmployeesClosurePreview v-if="can('employees.edit')" :name="employee.name" :employee-id="id" :stamp="employee" />
    </section>
    </fieldset>

    <section id="employee-section-stamping" class="scroll-mt-32 space-y-3 rounded-lg bg-white p-4 ring-1 ring-gray-200">
      <h2 class="font-semibold">{{ de.employees.pin }}</h2>
      <p class="text-sm text-gray-600">{{ employee.hasPin ? de.employees.pinSet : de.employees.pinNotSet }}</p>
      <div
        v-if="pinLock" class="flex flex-wrap items-center gap-3 rounded-md px-3 py-2 text-sm"
        :class="pinLock.locked ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-800'"
      >
        <span>{{ pinLock.text }}</span>
        <UButton v-if="canManagePins" size="sm" color="neutral" variant="outline" icon="i-lucide-lock-open" :label="de.employees.unlockPin" @click="unlockPin" />
      </div>
      <form v-if="canManagePins" class="flex flex-wrap items-end gap-3" @submit.prevent="savePin">
        <UFormField :label="de.employees.pin">
          <UInput v-model="pin" inputmode="numeric" :maxlength="PIN_LENGTH" autocomplete="off" required />
        </UFormField>
        <UButton type="submit" :label="de.employees.savePin" />
        <UButton v-if="employee.hasPin" color="error" variant="ghost" :label="de.employees.removePin" @click="removePin" />
      </form>
      <p v-if="canManagePins" class="text-xs text-gray-500">{{ de.employees.pinHint }} {{ de.employees.pinLockHint }}</p>
      <p v-else class="text-xs text-gray-500">{{ de.errors.pin_managers_only }}</p>
    </section>

    <fieldset :disabled="readOnly" class="min-w-0">
    <form class="space-y-3 rounded-lg bg-white p-4 ring-1 ring-gray-200" @submit.prevent="saveStamping">
      <h2 class="font-semibold">{{ de.employees.stamping }}</h2>
      <div class="grid gap-3 sm:grid-cols-2">
        <UFormField :label="de.employees.stampVia">
          <USelect v-model="stamping.stampVia" :items="stampViaItems" :disabled="!canEditStamping" class="w-full" />
        </UFormField>
        <UFormField :label="de.employees.breakMode">
          <USelect v-model="stamping.breakMode" :items="breakModeItems" :disabled="!canEditStamping" class="w-full" />
        </UFormField>
      </div>
      <MoreHint class="text-xs text-gray-500" :text="de.employees.stampingHint" :more="de.employees.stampingHintMore" />
      <div class="space-y-1">
        <USwitch v-model="stamping.flexibleHours" :label="de.employees.flexibleHours" :disabled="!canEditStamping" />
        <MoreHint class="text-xs text-gray-500" :text="de.employees.flexibleHoursHint" :more="de.employees.flexibleHoursHintMore" />
      </div>
      <UButton v-if="canEditStamping" type="submit" :label="de.common.save" />
      <p v-else class="text-xs text-gray-500">{{ de.errors.own_account }}</p>
    </form>
    </fieldset>
    </div>

    <div v-show="tab === 'records'" v-bind="panel('records')">
    <fieldset :disabled="readOnly" class="min-w-0 space-y-4">
      <!-- „Noch zu unterschreiben“: the open requests to sign of the person (signRequests.manage), shown only while one is
           open; not without a folder of the personnel file (every request files into one, so none could be seen). -->
      <EmployeesSignRequestsSection v-if="can('signRequests.manage') && shows('documents')" :employee-id="id" :active="tab === 'records'" />
      <!-- „Führungszeugnis anfordern“ above the Pflichtdokumente, also without a Pflichtdokument for it: Leitung and Träger. -->
      <section v-if="mayRequestCertificate(user?.role)" class="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg bg-white p-4 ring-1 ring-gray-200">
        <p class="min-w-0 flex-1 basis-60 text-sm text-gray-600">{{ de.careFees.certificate.boxHint }}</p>
        <EmployeesCertificateLetterButton :employee-id="id" />
      </section>
      <!-- Pflichtdokumente: only with a folder of the personnel file (the rows follow the folder keys), loaded once the tab is opened;
           it also shows the files of the folder „Pflichtdokumente“, which the Personalakte below leaves out (same condition). -->
      <div v-if="shows('requiredDocuments')" id="employee-section-requiredDocuments" class="scroll-mt-32">
        <EmployeesRequiredDocumentsSection :employee-id="id" :employee-name="employee.name" :active="tab === 'records'" />
      </div>
      <div id="employee-section-requirements" class="scroll-mt-32">
        <EmployeesRequirementsSection :employee-id="id" />
      </div>
      <!-- Personalakte: mounted only with the rights, loaded in the browser only once the tab is opened. -->
      <div v-if="shows('documents')" id="employee-section-documents" class="scroll-mt-32 space-y-4">
        <EmployeesDocumentsSection :employee-id="id" :employee-name="employee.name" :active="tab === 'records'" />
      </div>
    </fieldset>
    </div>

    <!-- „Gesundheit“: each part mounted only with its right (never BEM, Mutterschutz, Krankheitstage and Längere
         Abwesenheit on the own page), loaded once the tab is opened. -->
    <div v-if="visibleTabs.includes('health')" v-show="tab === 'health'" v-bind="panel('health')">
    <fieldset :disabled="readOnly" class="min-w-0 space-y-4">
      <div v-if="shows('accidents')" id="employee-section-accidents" class="scroll-mt-32 space-y-4">
        <EmployeesAccidentsSection :employee-id="id" :active="tab === 'health'" />
      </div>
      <div v-if="shows('sickDays')" id="employee-section-sickDays" class="scroll-mt-32">
        <EmployeesSickDaysSection :employee-id="id" :active="tab === 'health'" />
      </div>
      <div v-if="shows('longAbsence')" id="employee-section-longAbsence" class="scroll-mt-32 space-y-4">
        <EmployeesLongAbsenceSection :employee-id="id" :active="tab === 'health'" />
      </div>
      <div v-if="shows('bem')" id="employee-section-bem" class="scroll-mt-32 space-y-4">
        <EmployeesBemSection :employee-id="id" :active="tab === 'health'" />
      </div>
      <div v-if="shows('maternity')" id="employee-section-maternity" class="scroll-mt-32 space-y-4">
        <EmployeesMaternitySection :employee-id="id" :active="tab === 'health'" />
      </div>
    </fieldset>
    </div>

    <div v-if="visibleTabs.includes('talks')" v-show="tab === 'talks'" v-bind="panel('talks')">
      <fieldset :disabled="readOnly" class="min-w-0">
        <EmployeesTalksSection :employee-id="id" />
      </fieldset>
    </div>

    <div v-if="visibleTabs.includes('access')" v-show="tab === 'access'" v-bind="panel('access')">
      <EmployeesAccessSection :employee-id="id" :employee-name="employee.name" />
    </div>
  </div>
</template>
