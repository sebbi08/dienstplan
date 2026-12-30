<script setup lang="ts">
import { confirmsName } from '#shared/domain/confirmName'
import { isValidIsoDate, parseIsoDate, todayIso } from '#shared/domain/dates'
import { entryYearLeave } from '#shared/domain/entryYearLeave'
import { mayDeleteEmployeeByHand, type RetentionSettings } from '#shared/domain/retention'
import { statutoryMinimumLeave } from '#shared/domain/statutoryLeave'
import { MONDAY_TO_FRIDAY, workdayCount } from '#shared/domain/targets'
import { tvoedLeaveDays } from '#shared/domain/tvoed'
import { formatSignedDuration, parseDuration } from '#shared/domain/time'
import type {
  BalanceDto, EmployeeDetailDto, EmployeeListExtrasDto, EmployeeListItemDto, LeaveAccountDto, OnboardingTemplateDto, RightsExceptionsDto,
  UserDto,
} from '#shared/types/api'
import { de } from '~/locales/de'
import { closureOnlyNotice } from '~/utils/closureOnlyLeave'
import {
  entryYearDaysToSend, entryYearEditApplies, entryYearFieldShown, entryYearFieldValue, type EntryYearHandEdit,
} from '~/utils/entryYearField'
import { entryYearLeaveText } from '~/utils/entryYearLeave'
import { parseBirthday } from '~/utils/birthday'
import { birthYearOnlyUpdate } from '~/utils/employeeForms'
import { balanceClass } from '~/utils/colors'
import { forfeitText, levelText, levelToTake, levelTone, probationText, requirementBadges, type ExtraTone } from '~/utils/employeeExtras'
import { formatDate, formatHours, formatNumber, hoursToMinutes } from '~/utils/format'
import { splitLeavers } from '~/utils/leavers'
import { archiveRetentionText } from '~/utils/retentionText'
import { staffBadges, type StaffBadge } from '~/utils/staffList'
import { workdaysText } from '~/utils/workdays'
import { openSignHints } from '~/utils/signRequestsOpen'

/**
 * All employees in one compact list: group, weekly hours, overtime balance today and the leave left in the chosen
 * month's year, plus small badges for what is missing. Everything else is on the person's page.
 */
const today = parseIsoDate(todayIso())
const { user } = useUserSession()
const { can } = useCan()
// The tab „Bewerbungen & Hospitationen“ (?tab=applicants), for whoever may see the applicants.
const route = useRoute()
const seesApplicants = computed(() => can('visits.applicants.view'))
const tab = computed(() => (seesApplicants.value && route.query.tab === 'applicants' ? 'applicants' : 'staff'))
const year = ref(today.year)
const month = ref(today.month)

const { data: list, refresh } = await useFetch<EmployeeListItemDto[]>('/api/employees')
/** Who left before today is listed apart at the end (the move arrows work on the active list only). */
const split = computed(() => splitLeavers(list.value ?? [], todayIso()))
// The home group, only when the facility has groups (null = Springer).
const { data: groups, hasGroups } = useGroups()
const groupText = (groupId: number | null) => groups.value?.find(group => group.id === groupId)?.name ?? de.groups.springer
/** 0 = Springer (the select needs a non-null value). */
const groupItems = computed(() => [
  ...(groups.value ?? []).map(group => ({ label: group.name, value: group.id })),
  { label: de.groups.springerOption, value: 0 },
])
// „Stundenkonto heute“ does not depend on the month chosen above (only Resturlaub follows it): always today's month.
const { data: balances, refresh: refreshBalances } = await useFetch<BalanceDto[]>('/api/balances', { query: { year: today.year, month: today.month } })
const { data: leave, refresh: refreshLeave } = await useFetch<LeaveAccountDto[]>('/api/leave', { query: { year } })
// For the badges: the accounts (linked to whom).
const { data: users, refresh: refreshUsers } = await useFetch<UserDto[]>('/api/users')
// Next level step, open mandatory appointments and the leave notice of everyone: one request, filtered by rights on the server.
const { data: extras, refresh: refreshExtras } = await useFetch<EmployeeListExtrasDto[]>('/api/employees/list-extras')
const run = useAction(async () => {
  await Promise.all([refresh(), refreshBalances(), refreshLeave(), refreshUsers(), refreshExtras()])
})

// Column „Sonderrechte“: who was given or lost single switches beyond the role; only the Träger and the Leitung see it.
const seesSpecialRights = computed(() => can('rights.manage') || user.value?.role === 'admin')
const { data: specialRights } = await useFetch<RightsExceptionsDto[]>('/api/employees/rights-exceptions', { immediate: seesSpecialRights.value })
const specialRightsOf = computed(() => new Map((specialRights.value ?? []).map(row => [row.employeeId, row.overrides])))
const balanceOf = computed(() => new Map((balances.value ?? []).map(balance => [balance.employeeId, balance])))
const leaveOf = computed(() => new Map((leave.value ?? []).map(row => [row.employeeId, row.account])))
/**
 * „Urlaub nur an Schließtagen“: the line under „Resturlaub“, short and in full – neutral while the year's closures are not
 * entered, the warning while days up to the minimum or the contract are still free (missing = nothing to say).
 */
const shortfallOf = computed(() => new Map((leave.value ?? []).flatMap((row) => {
  const notice = closureOnlyNotice(row.year, row.closureOnly, row.account)
  return notice ? [[row.employeeId, notice] as const] : []
})))
const linked = computed(() => new Set((users.value ?? []).map(account => account.employeeId).filter(id => id !== null)))
const extrasOf = computed(() => new Map((extras.value ?? []).map(row => [row.employeeId, row])))
/** „Pflichttermine“: the open kinds and the Pflichttermin appointments ahead („geplant am …“). */
const requirementBadgesOf = (id: number) => {
  const row = extrasOf.value.get(id)
  return row ? requirementBadges(row) : []
}
const badgesOf = computed(() => new Map(split.value.active.map(employee => [employee.id, staffBadges(employee, {
  hasAccount: linked.value.has(employee.id),
})])))
const BADGE_COLOR: Record<StaffBadge, 'warning' | 'error' | 'neutral'> = {
  pinMissing: 'warning', pinLocked: 'error', qualificationMissing: 'warning', noAccess: 'neutral',
}
// „2 offen“: the open requests to sign of each person (signRequests.manage; only the requests the viewer sees in
// Mitarbeitende → Unterschriften), red once one is overdue; leads to the person's „Nachweise“.
const { data: signRequests } = useSignRequests()
const signHintOf = computed(() => openSignHints(signRequests.value ?? [], todayIso()))
// The tab bar, with the overdue requests to sign counted at „Unterschriften“.
const staffTabs = useStaffAreaTabs()

// Column „Nächste Stufe“: only for who may see the contract data (the server sends no level data otherwise).
const seesLevel = computed(() => can('employees.contractView'))
const canEnterLevel = computed(() => can('employees.contractEdit'))
const TONE_TEXT: Record<ExtraTone, string> = { error: 'font-medium text-red-700', warning: 'font-medium text-amber-700', neutral: 'text-gray-700' }
/** „übernehmen“: enters the level that is due as the pay level (the contract is read and sent back whole, as on the contract tab). */
function takeLevel(employee: EmployeeListItemDto, level: number) {
  run(async () => {
    const { contract } = await $fetch<EmployeeDetailDto>(`/api/employees/${employee.id}`)
    await $fetch<unknown>(`/api/employees/${employee.id}/contract`, { method: 'PUT', body: { ...contract, payLevel: level } })
  }, de.common.saved)
}
const recordsLink = (employee: EmployeeListItemDto) => ({ path: `/admin/employees/${employee.id}`, query: { tab: 'records' } })
// Column „Pflichtdokumente“: the missing or expired ones (types in folders the viewer may use; absent without a folder key),
// with the filter „Nur mit fehlenden Pflichtdokumenten“ (rows hidden, so the order buttons keep working).
const seesRequiredDocs = computed(() => (extras.value ?? []).some(row => row.requiredDocuments !== undefined))
const missingDocsOf = (id: number) => extrasOf.value.get(id)?.requiredDocuments ?? []
/** The names for the tooltip, the expired ones marked. */
const missingDocNames = (id: number) => missingDocsOf(id).map((row) => {
  if (row.state === 'expired') return de.requiredDocuments.expiredName(row.name)
  if (row.state !== 'entry') return row.name
  return row.certificate ? de.requiredDocuments.entryName(row.name) : de.requiredDocuments.entryNameGeneric(row.name)
})
const onlyMissingDocs = ref(false)
const shownRow = (id: number) => !onlyMissingDocs.value || missingDocsOf(id).length > 0

const toast = useToast()
const emptyForm = () => ({
  name: '', shortName: '', weeklyHours: 39, validFrom: todayIso(), workdays: MONDAY_TO_FRIDAY,
  vacationDays: null as number | null, carriedOverDays: null as number | null, openingBalance: '', groupId: 0, birthday: '',
  closureOnlyLeave: false,
  // „Davon im Eintrittsjahr“: follows the computed value until it is typed by hand („neu berechnen“ makes it follow again).
  entryYearEdit: null as EntryYearHandEdit | null,
  /** „Einarbeitungs-Checkliste“ to start (0 = none). */
  onboardingTemplateId: 0, onboardingMentorId: 0, onboardingClosingTalkOn: '',
})
const form = reactive(emptyForm())
const createOpen = ref(false)
// The active Vorlagen of the „Einarbeitungs-Checkliste“ (those in folders the viewer may use), loaded with the dialog.
const { data: onboardingTemplates, execute: loadOnboardingTemplates } = useFetch<OnboardingTemplateDto[]>('/api/onboarding-templates', {
  key: 'employees-onboarding-templates', immediate: false, default: () => [],
})
watch(createOpen, (open) => { if (open) void loadOnboardingTemplates() })
const withAccount = computed(() => new Set((users.value ?? []).filter(account => account.active).map(account => account.employeeId)))
const onboardingPeople = computed(() => split.value.active.map(({ id, name, hasPin }) => ({ id, name, noAccess: !hasPin && !withAccount.value.has(id) })))
const onboardingItems = computed(() => [
  { value: 0, label: de.onboarding.create.none },
  ...onboardingTemplates.value.filter(template => template.active).map(template => ({ value: template.id, label: template.name })),
])
/**
 * The birthday field of the dialog: „TT.MM.JJJJ“ for who may edit the personal data (employees.personal; the year then
 * goes with a follow-up update, the create route has no personnel file block), else „TT.MM.“ only.
 */
const withBirthYear = computed(() => can('employees.personal'))
const birthdayInvalid = ref(false)
watch(() => form.birthday, () => { birthdayInvalid.value = false })

/** Gesetzlicher Mindesturlaub as a hint, once the working days and „gültig ab“ are known (nothing is filled in). */
const statutoryLeaveHint = computed(() => {
  if (form.workdays === 0 || !isValidIsoDate(form.validFrom)) return null
  const year = parseIsoDate(form.validFrom).year
  const leave = statutoryMinimumLeave({ workdaysPerWeek: workdayCount(form.workdays), year, employedFrom: form.validFrom })
  return de.employees.statutoryLeave(formatNumber(leave.perYear), year, leave.inYear === leave.perYear ? null : formatNumber(leave.inYear))
})

/** The TVöD leave of a full year (30, from 2027 on 31 days per 5-day week) for the typed working days: placeholder and hint. */
const tvoedLeave = computed(() => {
  const year = isValidIsoDate(form.validFrom) ? parseIsoDate(form.validFrom).year : today.year
  return { year, days: tvoedLeaveDays(year, form.workdays === 0 ? 5 : workdayCount(form.workdays)) }
})

const daysInRange = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100

/**
 * The entry year of someone joining during the year (shared/domain/entryYearLeave.ts): the pro rata share of the typed
 * yearly value, at least the statutory minimum as the hint above counts it (working days of the form, no severe
 * disability: the create form has no personnel file), at most the yearly value. Null until the yearly value, the working
 * days and „gültig ab“ are valid, and with „Urlaub nur an Schließtagen“ (no entitlement is recorded then).
 */
const entryYear = computed(() => {
  if (form.closureOnlyLeave || form.workdays === 0 || !isValidIsoDate(form.validFrom) || !daysInRange(form.vacationDays)) return null
  return entryYearLeave(form.vacationDays, form.validFrom, workdayCount(form.workdays))
})
/** Only a partial entry year gets the second field (from 1 January there is just the yearly value). */
const showEntryYear = computed(() => entryYearFieldShown(entryYear.value))
const entryYearText = computed(() => (entryYear.value ? entryYearLeaveText(entryYear.value) : null))
// The field follows the computed value until typed by hand; the hand value holds for its „gültig ab“ only (app/utils/entryYearField.ts).
const entryYearEdited = computed(() => entryYearEditApplies(form.entryYearEdit, form.validFrom))
const entryYearField = computed({
  get: () => entryYearFieldValue(entryYear.value, form.entryYearEdit, form.validFrom) as number | null,
  set: (value: unknown) => {
    form.entryYearEdit = { days: value, entryDay: form.validFrom }
  },
})
const entryYearToSend = computed(() => entryYearDaysToSend(entryYear.value, form.entryYearEdit, form.validFrom))
// Another „gültig ab“ (or year) starts from the computed value again: the hand value was meant for the old date.
watch(() => form.validFrom, () => {
  form.entryYearEdit = null
})
function recalculateEntryYear() {
  form.entryYearEdit = null
}

/**
 * The typed values for „Schließzeiten als Urlaub“ (null until working days and „gültig ab“ are valid). A number field
 * left empty or out of range counts as not entered; the weekly hours only go along when valid (they change nothing).
 */
const closurePreviewInput = computed(() => {
  if (form.workdays === 0 || !isValidIsoDate(form.validFrom)) return null
  const inRange = (value: unknown, max: number): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= max
  return {
    weeklyMinutes: inRange(form.weeklyHours, 80) ? hoursToMinutes(form.weeklyHours) : undefined,
    workdays: form.workdays, validFrom: form.validFrom,
    // „Urlaub nur an Schließtagen“ records no entitlement: every closure day is leave, the entitlement is counted from them.
    vacationDays: !form.closureOnlyLeave && inRange(form.vacationDays, 100) ? form.vacationDays : null,
    entryYearVacationDays: entryYearToSend.value ?? null,
    carriedOverDays: !form.closureOnlyLeave && inRange(form.carriedOverDays, 100) ? form.carriedOverDays : null,
    closureOnlyLeave: form.closureOnlyLeave,
  }
})

/** "12:30" → 750, "-3:00" → -180, empty → null, invalid → undefined. */
function signedDuration(text: string): number | null | undefined {
  const trimmed = text.trim().replace('−', '-')
  if (!trimmed) return null
  const negative = trimmed.startsWith('-')
  const minutes = parseDuration(trimmed.replace(/^[+-]/, ''))
  return minutes === null ? undefined : negative ? -minutes : minutes
}

async function create() {
  if (form.workdays === 0) {
    toast.add({ title: de.employees.workdaysRequired, color: 'error' })
    return
  }
  const openingBalanceMinutes = signedDuration(form.openingBalance)
  if (openingBalanceMinutes === undefined) {
    toast.add({ title: de.employees.invalidDuration, color: 'error' })
    return
  }
  const birthday = parseBirthday(form.birthday, withBirthYear.value, today.year)
  if (!birthday.ok) {
    birthdayInvalid.value = true
    return
  }
  const ok = await run(async () => {
    const created = await $fetch<{ id: number }>('/api/employees', {
      method: 'POST',
      body: {
        name: form.name, shortName: form.shortName, weeklyMinutes: hoursToMinutes(form.weeklyHours), validFrom: form.validFrom,
        workdays: form.workdays, openingBalanceMinutes, closureOnlyLeave: form.closureOnlyLeave,
        ...(form.closureOnlyLeave ? {} : { vacationDays: form.vacationDays, carriedOverDays: form.carriedOverDays }),
        // A partial entry year: its own value, the yearly one then counts from the year after.
        ...(entryYearToSend.value === undefined ? {} : { entryYearVacationDays: entryYearToSend.value }),
        ...(hasGroups.value ? { groupId: form.groupId || null } : {}), birthday: birthday.birthday,
        ...(form.onboardingTemplateId ? {
          onboardingTemplateId: form.onboardingTemplateId, onboardingMentorId: form.onboardingMentorId || null, onboardingClosingTalkOn: form.onboardingClosingTalkOn || null,
        } : {}),
      },
    })
    if (birthday.year !== null) {
      // The employee exists now: a failing year is reported, it does not undo (or repeat) the creation.
      try {
        await $fetch<unknown>(`/api/employees/${created.id}`, { method: 'PUT', body: birthYearOnlyUpdate(form.name, form.shortName, birthday.year) })
      }
      catch {
        toast.add({ title: de.employees.birthYearNotSaved, color: 'warning' })
      }
    }
  }, de.common.saved)
  if (ok) {
    Object.assign(form, emptyForm())
    createOpen.value = false
  }
}

// The facility's Löschfristen: from when the data of each person in the archive may be deleted, and who may delete by hand.
const { data: retention } = await useFetch<RetentionSettings>('/api/retention-settings', { key: 'employees-retention-settings' })
const retentionLine = (employee: EmployeeListItemDto) =>
  retention.value && employee.leftOn
    ? archiveRetentionText(employee.leftOn, retention.value, todayIso(), employee.hasPaidOut ?? true)
    : null

/**
 * „Endgültig löschen“ in the archive: the dialog lists what goes, warns that the Löschfristen are not kept, and asks
 * for the exact name. Only as far as the Träger setting allows it for the role, not for the own record, and for a
 * Leitung not for a person with a Träger account (the server refuses all of these as well).
 */
const deleting = ref<EmployeeListItemDto | null>(null)
const deleteName = ref('')
const accountOf = (employeeId: number) => users.value?.find(account => account.employeeId === employeeId) ?? null
const mayDelete = (employee: EmployeeListItemDto) => !!retention.value
  && mayDeleteEmployeeByHand(retention.value.employeeDelete, user.value?.role)
  && employee.id !== user.value?.employeeId
  && (can('users.providerAccounts') || accountOf(employee.id)?.role !== 'provider')
const deleteAccount = computed(() => deleting.value ? accountOf(deleting.value.id) : null)
const nameConfirmed = computed(() => deleting.value !== null && confirmsName(deleteName.value, deleting.value.name))
/** While the request runs the button waits (a second click would only bring „nicht gefunden“). */
const deletePending = ref(false)
function askDelete(employee: EmployeeListItemDto) {
  deleting.value = employee
  deleteName.value = ''
}
async function confirmDelete() {
  const employee = deleting.value
  if (!employee || !nameConfirmed.value || deletePending.value) return
  deletePending.value = true
  try {
    const ok = await run(() => $fetch<unknown>(`/api/employees/${employee.id}`, { method: 'DELETE', body: { confirm: deleteName.value } }),
      de.employees.deleteDone(employee.name))
    if (ok) deleting.value = null
  }
  finally {
    deletePending.value = false
  }
}

/** The move arrows only show while „Reihenfolge ändern“ is on. */
const reordering = ref(false)
function move(id: number, direction: 'up' | 'down') {
  run(() => $fetch<unknown>(`/api/employees/${id}/move`, { method: 'POST', body: { direction } }))
}

function change(nextYear: number, nextMonth: number) {
  year.value = nextYear
  month.value = nextMonth
}

const groupTitle = 'mb-1 text-xs font-semibold uppercase tracking-wide text-gray-500'
const hint = 'text-xs text-gray-500'
const th = 'px-3 py-2 font-medium'
const td = 'px-3 py-2'
</script>

<template>
  <div class="max-w-6xl space-y-4">
    <!-- Mitarbeitende | Bewerbungen & Hospitationen (?tab=applicants) | Krankheitstage | Unterschriften | Unfälle: one tab bar. -->
    <AreaTabs :tabs="staffTabs" />
    <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
      <h1 class="text-2xl font-semibold">{{ de.employees.title }}</h1>
      <MonthNav :year="year" :month="month" @change="change" />
      <div class="flex flex-wrap gap-2 sm:ml-auto">
        <UButton icon="i-lucide-plus" :label="de.employees.create" @click="createOpen = true" />
        <UButton
          color="neutral" :variant="reordering ? 'solid' : 'outline'" :icon="reordering ? 'i-lucide-check' : 'i-lucide-arrow-up-down'"
          :label="reordering ? de.employees.reorderDone : de.employees.reorder" :aria-pressed="reordering" @click="reordering = !reordering"
        />
        <UButton
          color="neutral" variant="outline" icon="i-lucide-printer" :label="de.emergencyContacts.print"
          to="/admin/print/emergency-contacts" target="_blank"
        />
        <!-- For a person who is not in the app yet (an employee has it under „Nachweise“). -->
        <EmployeesCertificateLetterButton />
      </div>
    </div>

    <VisitsApplicantList v-if="tab === 'applicants'" />
    <template v-else>
    <UCheckbox v-if="seesRequiredDocs" v-model="onlyMissingDocs" :label="de.requiredDocuments.filter" />
    <!-- From sm on a table, on a phone one compact card per person. -->
    <table class="hidden w-full overflow-hidden rounded-lg bg-white text-sm shadow-sm ring-1 ring-gray-200 sm:table">
      <thead class="bg-gray-50 text-left text-xs text-gray-500">
        <tr>
          <th :class="th">{{ de.employees.name }}</th>
          <th v-if="hasGroups" :class="th">{{ de.employees.group }}</th>
          <th :class="[th, 'text-right']">{{ de.employees.weeklyHours }}</th>
          <th :class="[th, 'text-right']">{{ de.employees.balanceToday }}</th>
          <th :class="[th, 'text-right']">{{ de.employees.leaveLeft(year) }}</th>
          <th v-if="seesLevel" :class="th">{{ de.employees.nextLevel }}</th>
          <th :class="th">{{ de.employees.requirementsColumn }}</th>
          <th v-if="seesRequiredDocs" :class="th">{{ de.requiredDocuments.column }}</th>
          <th :class="th"><span class="sr-only">{{ de.employees.badgesLabel }}</span></th>
          <th v-if="seesSpecialRights" :class="th">{{ de.employees.specialRights }}</th>
          <th v-if="reordering" :class="th"><span class="sr-only">{{ de.employees.order }}</span></th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="(employee, index) in split.active" v-show="shownRow(employee.id)" :key="employee.id" class="border-t border-gray-100 align-top">
          <td :class="td">
            <NuxtLink :to="`/admin/employees/${employee.id}`" class="font-semibold text-sky-700 hover:underline">{{ employee.name }}</NuxtLink>
            <span v-if="employee.shortName" class="ml-1.5 text-gray-500">{{ employee.shortName }}</span>
            <div v-if="employee.leftOn" class="text-xs text-gray-500">{{ de.employees.leftOn }} {{ formatDate(employee.leftOn) }}</div>
          </td>
          <td v-if="hasGroups" :class="td">{{ groupText(employee.groupId) }}</td>
          <td :class="[td, 'whitespace-nowrap text-right']" :title="workdaysText(employee.currentWorkdays)">{{ formatHours(employee.currentWeeklyMinutes) }}</td>
          <td :class="[td, 'whitespace-nowrap text-right']">
            <span v-if="balanceOf.get(employee.id)" class="font-semibold" :class="balanceClass(balanceOf.get(employee.id)!.today)">
              {{ formatSignedDuration(balanceOf.get(employee.id)!.today) }}
            </span>
            <span v-else class="text-gray-400">–</span>
          </td>
          <td :class="[td, 'whitespace-nowrap text-right']">
            <span v-if="leaveOf.get(employee.id)" :class="leaveOf.get(employee.id)!.available < 0 ? 'font-semibold text-red-700' : ''">
              {{ formatNumber(leaveOf.get(employee.id)!.available) }}
            </span>
            <span v-else class="text-gray-400">–</span>
            <div v-if="shortfallOf.get(employee.id)" class="whitespace-normal text-xs" :class="shortfallOf.get(employee.id)!.warn ? 'font-medium text-amber-700' : 'text-gray-500'" :title="shortfallOf.get(employee.id)!.full">
              <span aria-hidden="true">{{ shortfallOf.get(employee.id)!.short }}</span><span class="sr-only">{{ shortfallOf.get(employee.id)!.full }}</span>
            </div>
            <div v-if="forfeitText(extrasOf.get(employee.id)?.forfeit, year)" class="whitespace-normal text-xs font-normal text-gray-500">
              {{ forfeitText(extrasOf.get(employee.id)?.forfeit, year) }}
            </div>
          </td>
          <td v-if="seesLevel" :class="td">
            <template v-if="extrasOf.get(employee.id)?.level">
              <span :class="TONE_TEXT[levelTone(extrasOf.get(employee.id)!.level!)]">{{ levelText(extrasOf.get(employee.id)!.level!) }}</span>
              <UButton
                v-if="canEnterLevel && levelToTake(extrasOf.get(employee.id)!.level!) !== null" size="xs" color="warning" variant="outline" class="ml-2"
                :label="de.employees.takeLevel" :aria-label="de.employees.takeLevelLabel(employee.name, levelToTake(extrasOf.get(employee.id)!.level!)!)"
                @click="takeLevel(employee, levelToTake(extrasOf.get(employee.id)!.level!)!)"
              />
            </template>
            <span v-else class="text-gray-400">–</span>
            <UBadge
              v-if="probationText(extrasOf.get(employee.id))" size="sm" variant="soft" color="info" class="ml-2"
              :label="probationText(extrasOf.get(employee.id))!"
            />
          </td>
          <td :class="td">
            <NuxtLink :to="recordsLink(employee)" class="flex flex-wrap gap-1 hover:opacity-80">
              <UBadge
                v-for="badge in requirementBadgesOf(employee.id)" :key="badge.key" size="sm" variant="soft"
                :color="badge.tone" :label="badge.text"
              />
              <span v-if="extrasOf.get(employee.id) && !extrasOf.get(employee.id)!.requirements.length" class="font-medium text-green-700" :title="de.employees.requirementsOkLabel">
                <span aria-hidden="true">{{ de.employees.requirementsOk }}</span><span class="sr-only">{{ de.employees.requirementsOkLabel }}</span>
              </span>
            </NuxtLink>
          </td>
          <td v-if="seesRequiredDocs" :class="td">
            <NuxtLink v-if="extrasOf.get(employee.id)" :to="recordsLink(employee)" class="hover:opacity-80">
              <UBadge
                v-if="missingDocsOf(employee.id).length" size="sm" variant="soft" color="error" :label="de.requiredDocuments.badge(missingDocsOf(employee.id).length)"
                :title="de.requiredDocuments.tooltip(missingDocNames(employee.id))"
              />
              <span v-else class="font-medium text-green-700" :title="de.requiredDocuments.okLabel">
                <span aria-hidden="true">{{ de.requiredDocuments.ok }}</span><span class="sr-only">{{ de.requiredDocuments.okLabel }}</span>
              </span>
            </NuxtLink>
          </td>
          <td :class="td">
            <span class="flex flex-wrap gap-1">
              <UBadge v-for="badge in badgesOf.get(employee.id)" :key="badge" size="sm" variant="soft" :color="BADGE_COLOR[badge]" :label="de.employees.badges[badge]" />
              <NuxtLink
                v-if="signHintOf.get(employee.id)" :to="recordsLink(employee)" class="hover:opacity-80"
                :title="de.signRequests.listHintTitle(signHintOf.get(employee.id)!.count, signHintOf.get(employee.id)!.overdue)"
              >
                <UBadge
                  size="sm" variant="soft" icon="i-lucide-signature" :color="signHintOf.get(employee.id)!.color"
                  :label="de.signRequests.listHint(signHintOf.get(employee.id)!.count)" aria-hidden="true"
                />
                <span class="sr-only">{{ de.signRequests.listHintTitle(signHintOf.get(employee.id)!.count, signHintOf.get(employee.id)!.overdue) }}</span>
              </NuxtLink>
            </span>
          </td>
          <td v-if="seesSpecialRights" :class="td">
            <EmployeesSpecialRights v-if="specialRightsOf.get(employee.id)" :employee-id="employee.id" :overrides="specialRightsOf.get(employee.id)!" />
            <span v-else class="text-gray-400">–</span>
          </td>
          <td v-if="reordering" :class="[td, 'whitespace-nowrap py-1']">
            <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-arrow-up" :aria-label="de.employees.moveUp" :disabled="index === 0" @click="move(employee.id, 'up')" />
            <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-arrow-down" :aria-label="de.employees.moveDown" :disabled="index === split.active.length - 1" @click="move(employee.id, 'down')" />
          </td>
        </tr>
      </tbody>
    </table>

    <ul class="space-y-2 sm:hidden">
      <li v-for="(employee, index) in split.active" v-show="shownRow(employee.id)" :key="employee.id" class="rounded-lg bg-white px-3 py-2 text-sm shadow-sm ring-1 ring-gray-200">
        <div class="flex items-start gap-2">
          <div class="min-w-0 flex-1">
            <NuxtLink :to="`/admin/employees/${employee.id}`" class="font-semibold text-sky-700 hover:underline">{{ employee.name }}</NuxtLink>
            <span v-if="employee.shortName" class="ml-1.5 text-gray-500">{{ employee.shortName }}</span>
          </div>
          <span v-if="reordering" class="-my-1 flex shrink-0">
            <UButton size="sm" color="neutral" variant="ghost" icon="i-lucide-arrow-up" :aria-label="de.employees.moveUp" :disabled="index === 0" @click="move(employee.id, 'up')" />
            <UButton size="sm" color="neutral" variant="ghost" icon="i-lucide-arrow-down" :aria-label="de.employees.moveDown" :disabled="index === split.active.length - 1" @click="move(employee.id, 'down')" />
          </span>
        </div>
        <div class="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-gray-600">
          <span v-if="hasGroups">{{ groupText(employee.groupId) }}</span>
          <span>{{ formatHours(employee.currentWeeklyMinutes) }} {{ de.employees.hoursShort }}</span>
          <span>
            {{ de.employees.balanceShort }}
            <span v-if="balanceOf.get(employee.id)" class="font-semibold" :class="balanceClass(balanceOf.get(employee.id)!.today)">{{ formatSignedDuration(balanceOf.get(employee.id)!.today) }}</span>
            <span v-else class="text-gray-400">–</span>
          </span>
          <span>
            {{ de.employees.leaveLeftShort }}
            <span v-if="leaveOf.get(employee.id)" :class="leaveOf.get(employee.id)!.available < 0 ? 'font-semibold text-red-700' : 'font-semibold'">{{ formatNumber(leaveOf.get(employee.id)!.available) }}</span>
            <span v-else class="text-gray-400">–</span>
          </span>
          <span v-if="employee.leftOn" class="text-xs">{{ de.employees.leftOn }} {{ formatDate(employee.leftOn) }}</span>
        </div>
        <div v-if="shortfallOf.get(employee.id)" class="text-xs" :class="shortfallOf.get(employee.id)!.warn ? 'font-medium text-amber-700' : 'text-gray-500'">{{ shortfallOf.get(employee.id)!.full }}</div>
        <div v-if="forfeitText(extrasOf.get(employee.id)?.forfeit, year)" class="text-xs text-gray-500">
          {{ de.employees.leaveLeftShort }}: {{ forfeitText(extrasOf.get(employee.id)?.forfeit, year) }}
        </div>
        <div v-if="seesLevel && extrasOf.get(employee.id)?.level" class="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
          <span class="text-gray-600">{{ de.employees.nextLevel }}:</span>
          <span :class="TONE_TEXT[levelTone(extrasOf.get(employee.id)!.level!)]">{{ levelText(extrasOf.get(employee.id)!.level!) }}</span>
          <UButton
            v-if="canEnterLevel && levelToTake(extrasOf.get(employee.id)!.level!) !== null" size="xs" color="warning" variant="outline"
            :label="de.employees.takeLevel" :aria-label="de.employees.takeLevelLabel(employee.name, levelToTake(extrasOf.get(employee.id)!.level!)!)"
            @click="takeLevel(employee, levelToTake(extrasOf.get(employee.id)!.level!)!)"
          />
        </div>
        <div v-if="seesLevel && probationText(extrasOf.get(employee.id))" class="mt-0.5">
          <UBadge size="sm" variant="soft" color="info" :label="probationText(extrasOf.get(employee.id))!" />
        </div>
        <NuxtLink
          v-if="extrasOf.get(employee.id)" :to="recordsLink(employee)" class="mt-1 flex flex-wrap items-center gap-1"
        >
          <span class="text-gray-600">{{ de.employees.requirementsColumn }}:</span>
          <UBadge
            v-for="badge in requirementBadgesOf(employee.id)" :key="badge.key" size="sm" variant="soft"
            :color="badge.tone" :label="badge.text"
          />
          <span v-if="!extrasOf.get(employee.id)!.requirements.length" class="font-medium text-green-700" :title="de.employees.requirementsOkLabel"><span aria-hidden="true">{{ de.employees.requirementsOk }}</span><span class="sr-only">{{ de.employees.requirementsOkLabel }}</span></span>
        </NuxtLink>
        <NuxtLink
          v-if="seesRequiredDocs && missingDocsOf(employee.id).length" :to="recordsLink(employee)" class="mt-1 flex flex-wrap items-center gap-1"
        >
          <span class="text-gray-600">{{ de.requiredDocuments.column }}:</span>
          <UBadge size="sm" variant="soft" color="error" :label="de.requiredDocuments.badge(missingDocsOf(employee.id).length)" />
          <span class="text-xs text-gray-600">{{ de.requiredDocuments.tooltip(missingDocNames(employee.id)) }}</span>
        </NuxtLink>
        <NuxtLink v-if="signHintOf.get(employee.id)" :to="recordsLink(employee)" class="mt-1 flex flex-wrap items-center gap-1">
          <UBadge
            size="sm" variant="soft" icon="i-lucide-signature" :color="signHintOf.get(employee.id)!.color"
            :label="de.signRequests.listHint(signHintOf.get(employee.id)!.count)" aria-hidden="true"
          />
          <span class="text-xs" :class="signHintOf.get(employee.id)!.overdue ? 'font-medium text-red-700' : 'text-gray-600'">
            {{ de.signRequests.listHintTitle(signHintOf.get(employee.id)!.count, signHintOf.get(employee.id)!.overdue) }}
          </span>
        </NuxtLink>
        <div v-if="badgesOf.get(employee.id)?.length" class="mt-1.5 flex flex-wrap gap-1">
          <UBadge v-for="badge in badgesOf.get(employee.id)" :key="badge" size="sm" variant="soft" :color="BADGE_COLOR[badge]" :label="de.employees.badges[badge]" />
        </div>
        <div v-if="seesSpecialRights && specialRightsOf.get(employee.id)" class="mt-1.5">
          <span class="text-xs text-gray-500">{{ de.employees.specialRights }}:</span>
          <EmployeesSpecialRights :employee-id="employee.id" :overrides="specialRightsOf.get(employee.id)!" class="mt-0.5" />
        </div>
      </li>
    </ul>
    <p :class="hint">{{ de.employees.listHint(can('employees.contractView')) }}</p>

    <!-- Who already left: closed by default; the detail page stays as it is until someone deletes the person for good. -->
    <details v-if="split.archived.length" class="rounded-lg bg-white px-4 py-3 text-sm shadow-sm ring-1 ring-gray-200">
      <summary class="cursor-pointer font-semibold text-gray-700">{{ de.employees.archived(split.archived.length) }}</summary>
      <ul class="mt-2 divide-y divide-gray-100">
        <li v-for="employee in split.archived" :key="employee.id" class="flex flex-wrap items-center gap-x-4 gap-y-1 py-1.5">
          <NuxtLink :to="`/admin/employees/${employee.id}`" class="font-medium text-sky-700 hover:underline">{{ employee.name }}</NuxtLink>
          <span v-if="employee.shortName" class="text-gray-600">{{ employee.shortName }}</span>
          <span v-if="hasGroups" class="text-gray-600">{{ de.groups.employeeGroup }}: {{ groupText(employee.groupId) }}</span>
          <span class="text-gray-600">{{ de.employees.leftOn }} {{ formatDate(employee.leftOn!) }}</span>
          <UButton
            v-if="mayDelete(employee)" size="xs" color="error" variant="ghost" icon="i-lucide-trash-2" class="sm:ml-auto"
            :label="de.employees.deleteForGood" @click="askDelete(employee)"
          />
          <p v-if="retentionLine(employee)" class="basis-full text-xs text-gray-500">{{ retentionLine(employee) }}</p>
        </li>
      </ul>
    </details>
    </template>

    <UModal
      :open="deleting !== null" :title="deleting ? de.employees.deleteTitle(deleting.name) : ''"
      @update:open="open => { if (!open && !deletePending) deleting = null }"
    >
      <template #body>
        <form v-if="deleting" class="space-y-3 text-sm" @submit.prevent="confirmDelete">
          <p class="font-medium">{{ de.employees.deleteIntro }}</p>
          <ul class="list-disc space-y-0.5 pl-5 text-gray-700">
            <li v-for="item in de.employees.deleteItems" :key="item">{{ item }}</li>
            <li v-if="deleteAccount && deleteAccount.role !== 'provider'">{{ de.employees.deleteAccount(deleteAccount.username) }}</li>
          </ul>
          <p v-if="deleteAccount?.role === 'provider'" class="text-gray-700">{{ de.employees.deleteProviderAccount(deleteAccount.username) }}</p>
          <p class="text-gray-600">{{ de.employees.deleteKept }}</p>
          <p class="font-medium text-red-700">{{ de.employees.deleteRetentionWarning }}</p>
          <p class="font-medium text-amber-800">{{ de.employees.deleteBackupHint }}</p>
          <UFormField :label="de.employees.deleteTypeName(deleting.name)">
            <UInput v-model="deleteName" class="w-full" autocomplete="off" />
          </UFormField>
          <div class="flex flex-wrap justify-end gap-2 border-t border-gray-100 pt-3">
            <UButton color="neutral" variant="ghost" :label="de.common.cancel" @click="deleting = null" />
            <UButton
              type="submit" color="error" icon="i-lucide-trash-2" :label="de.employees.deleteForGood"
              :loading="deletePending" :disabled="!nameConfirmed || deletePending"
            />
          </div>
        </form>
      </template>
    </UModal>

    <UModal v-model:open="createOpen" :title="de.employees.create" :ui="{ content: 'sm:max-w-2xl' }">
      <template #body>
        <form class="space-y-5" @submit.prevent="create">
          <fieldset class="space-y-3">
            <legend :class="groupTitle">{{ de.employees.groupPerson }}</legend>
            <div class="grid gap-3 sm:grid-cols-4">
              <UFormField :label="de.employees.name" class="sm:col-span-3"><UInput v-model="form.name" class="w-full" required /></UFormField>
              <UFormField :label="de.employees.shortName"><UInput v-model="form.shortName" maxlength="10" class="w-full" /></UFormField>
              <UFormField v-if="hasGroups" :label="de.groups.employeeGroup" class="sm:col-span-2">
                <USelect v-model="form.groupId" :items="groupItems" class="w-full" />
              </UFormField>
              <UFormField
                :label="de.employees.birthday" class="sm:col-span-2"
                :help="withBirthYear ? de.employees.birthdayHintWithYear : de.employees.birthdayHint"
                :error="birthdayInvalid ? (withBirthYear ? de.employees.birthdayInvalidWithYear : de.employees.birthdayInvalid) : undefined"
              >
                <UInput
                  v-model="form.birthday" inputmode="numeric" maxlength="10" class="w-full"
                  :placeholder="withBirthYear ? de.employees.birthdayPlaceholderWithYear : de.employees.birthdayPlaceholder"
                />
              </UFormField>
            </div>
          </fieldset>

          <fieldset class="space-y-3 border-t border-gray-100 pt-4">
            <legend :class="groupTitle">{{ de.employees.groupContract }}</legend>
            <div class="grid gap-3 sm:grid-cols-4 sm:items-end">
              <UFormField :label="de.employees.weeklyHours"><UInput v-model.number="form.weeklyHours" type="number" step="0.25" min="0" class="w-full" /></UFormField>
              <UFormField :label="de.employees.validFrom"><DateTextInput v-model="form.validFrom" :label="de.employees.validFrom" class="w-full" required /></UFormField>
              <UFormField :label="de.employees.workdays" class="sm:col-span-2"><WorkdayPicker v-model="form.workdays" /></UFormField>
            </div>
            <p :class="hint">{{ de.employees.contractHint }}</p>
          </fieldset>

          <fieldset class="space-y-3 border-t border-gray-100 pt-4">
            <legend :class="groupTitle">{{ de.employees.groupCarryOver }}</legend>
            <UCheckbox v-model="form.closureOnlyLeave" :label="de.closureOnlyLeave.label" :description="de.closureOnlyLeave.createHint" />
            <p v-if="form.closureOnlyLeave" class="text-sm text-gray-700">{{ de.closureOnlyLeave.tariffHint }}</p>
            <div class="grid gap-3" :class="showEntryYear ? 'sm:grid-cols-2' : 'sm:grid-cols-3'">
              <template v-if="!form.closureOnlyLeave">
                <UFormField :label="de.employees.vacationDays" :help="entryYearText ?? undefined">
                  <UInput v-model.number="form.vacationDays" type="number" step="0.5" min="0" max="100" :placeholder="String(tvoedLeave.days)" class="w-full" />
                </UFormField>
                <!-- A partial entry year: its own value (statutory fractions such as 8,33 allowed), the yearly one from the next year on. -->
                <UFormField v-if="showEntryYear" :label="de.employees.entryYearDays(entryYear!.year)">
                  <UInput
                    v-model.number="entryYearField" type="number" step="any" min="0" max="100" :placeholder="formatNumber(entryYear!.days)"
                    class="w-full"
                  />
                  <template v-if="entryYearEdited" #help>
                    <UButton variant="link" size="xs" class="p-0" :label="de.employees.entryYearRecalculate" @click="recalculateEntryYear" />
                  </template>
                </UFormField>
                <UFormField :label="de.employees.carriedOverDays">
                  <UInput v-model.number="form.carriedOverDays" type="number" step="0.5" min="0" max="100" placeholder="0" class="w-full" />
                </UFormField>
              </template>
              <UFormField :label="de.employees.openingBalance">
                <UInput v-model="form.openingBalance" placeholder="0:00" class="w-full" />
              </UFormField>
            </div>
            <p v-if="statutoryLeaveHint" class="text-sm text-gray-700">{{ statutoryLeaveHint }}</p>
            <p v-if="!form.closureOnlyLeave" class="text-sm text-gray-700">{{ de.employees.tvoedLeave(formatNumber(tvoedLeave.days), tvoedLeave.year) }}</p>
            <EmployeesClosurePreview :name="form.name" :input="closurePreviewInput" />
            <MoreHint :class="hint" :text="de.employees.carryOverHint" :more="de.employees.carryOverHintMore" />
          </fieldset>

          <div v-if="onboardingItems.length > 1" class="border-t border-gray-100 pt-4">
            <UFormField :label="de.onboarding.create.label" :help="de.onboarding.create.hint">
              <USelect v-model="form.onboardingTemplateId" :items="onboardingItems" class="w-full sm:w-80" />
            </UFormField>
            <OnboardingHeadFields
              v-if="form.onboardingTemplateId" v-model:mentor-id="form.onboardingMentorId" v-model:closing-talk-on="form.onboardingClosingTalkOn"
              :people="onboardingPeople" class="mt-3"
            />
          </div>

          <div class="flex flex-wrap justify-end gap-2 border-t border-gray-100 pt-4">
            <UButton color="neutral" variant="ghost" :label="de.common.cancel" @click="createOpen = false" />
            <UButton type="submit" icon="i-lucide-plus" :label="de.employees.create" />
          </div>
        </form>
      </template>
    </UModal>
  </div>
</template>
