<script setup lang="ts">
import { isValidIsoDate, todayIso } from '#shared/domain/dates'
import type { AdmissionStatus } from '#shared/domain/children'
import { computedSchoolStart } from '#shared/domain/schoolStart'
import type { AgeLimitWarningDto, CapacityWarningDto, ChildMasterInput, ChildMasterUpdateInput, ChildRecordDto, SchoolOptionDto } from '#shared/types/api'
import { de } from '~/locales/de'
import {
  NO_CHILD_GENDER, childGenderItems, childGenderText, joinedText, masterFieldsJson, masterFormDirty, orNull, type ChildGenderField,
} from '~/utils/children'
import { errorMessage } from '~/utils/errors'
import { formatDate } from '~/utils/format'
import { districtField } from '~/utils/schoolDistricts'
import { automaticSchoolStart, openSchoolStart, resyncSchoolStart, schoolStartToSave, type SchoolStartInput } from '~/utils/schoolStartForm'
import { RESTRICTED_TINT } from '~/utils/visibility'

/**
 * Master data (Stammdaten): the section of the record, or, without `child`, the form that creates a new child.
 * Whoever may edit child records can choose a group and care type (`canPickGroup`; the group list for the child pages is
 * readable for everyone who sees child records, with the viewer's right per group); without that right the stored
 * group is kept as it is.
 */
/** `reload` re-reads the record after a save (not needed while creating); the guard in `save` holds until it is done. */
const props = defineProps<{ child?: ChildRecordDto; lookups: ReturnType<typeof useChildLookups>; reload?: () => Promise<unknown>; initialStatus?: AdmissionStatus }>()
const run = useAction(async () => { await props.reload?.() })
/** The yellow hint when a save takes a group or the facility over its Höchstzahl Kinder (the save happened anyway). */
const showCapacityWarnings = useCapacityWarnings()
const { rights, onTablet } = useChildRights()
const { groups, careTypes, staff, schoolCutoff, canPickGroup, groupName, careTypeName } = props.lookups

const creating = !props.child
const editing = ref(creating)
const today = todayIso()

const emptyRestricted = {
  birthPlace: '', nationality: '', secondNationality: '', denomination: '', originCountry: '', livesWith: '', registeredOn: '', careRequest: '',
}
const empty = { lastName: '', firstName: '', birthDate: '', gender: NO_CHILD_GENDER as ChildGenderField, familyLanguage: '', secondFamilyLanguage: '', address: '', cityDistrict: '', ...emptyRestricted, groupId: 0, careTypeId: 0, admissionStatus: 'contract' as AdmissionStatus, waitlistedOn: '', entryDate: '', plannedEntryDate: '', infoMeetingDate: '', schoolStartDate: '', primarySchool: '', schoolDistrict: '', keyEducatorId: 0, note: '', futureSchoolContactId: 0 }
const form = reactive({ ...empty })
/**
 * „Weitere freiwillige Angaben“ (Geburtsort, Staatsangehörigkeit, Konfession …; in the office only): shown and sent only when the
 * record holds them – the server leaves them out for everyone else and refuses them in a save.
 */
const showRestricted = computed(() => (props.child ? props.child.master.nationality !== undefined : !onTablet.value && !!rights.value?.isManager))
/**
 * The group the form was filled with. It goes along with every save, so the server takes only another group than this
 * one as a group change: a form that was open while a planned change was applied does not undo it.
 */
let loadedGroupId: number | null = null
/** The date input for a school start by hand is open (Leitung or Träger chose "Ändern"). */
const schoolStartOpen = ref(false)
/** The computed date "Ändern" put into the input ('' = none, see `SchoolStartInput`). */
const schoolStartPrefill = ref('')
/**
 * The fields as the form was filled (or last saved): while the open form differs, leaving the page asks first
 * (useUnsavedGuard on the record and on „Kind anlegen“; at the tablet also „Zurück“ and „Start“).
 */
const filledJson = ref('')
const fieldsJson = () => masterFieldsJson(form, schoolStartPrefill.value)
useDirty(() => masterFormDirty(editing.value, fieldsJson(), filledJson.value))
/** Saved or discarded on purpose: the navigation that follows must not ask. */
function markClean() {
  filledJson.value = fieldsJson()
}
function reset() {
  const master = props.child?.master
  loadedGroupId = master?.groupId ?? null
  schoolStartOpen.value = false
  schoolStartPrefill.value = ''
  Object.assign(form, master
    ? {
        ...master, gender: master.gender ?? NO_CHILD_GENDER, birthPlace: master.birthPlace ?? '', nationality: master.nationality ?? '',
        secondNationality: master.secondNationality ?? '', denomination: master.denomination ?? '', originCountry: master.originCountry ?? '',
        livesWith: master.livesWith ?? '', registeredOn: master.registeredOn ?? '', careRequest: master.careRequest ?? '',
        familyLanguage: master.familyLanguage ?? '', secondFamilyLanguage: master.secondFamilyLanguage ?? '', cityDistrict: master.cityDistrict ?? '',
        groupId: master.groupId ?? 0, careTypeId: master.careTypeId ?? 0, keyEducatorId: master.keyEducatorId ?? 0,
        futureSchoolContactId: master.futureSchoolContactId ?? 0,
        waitlistedOn: master.waitlistedOn ?? '', entryDate: master.entryDate ?? '', plannedEntryDate: master.plannedEntryDate ?? '',
        infoMeetingDate: master.infoMeetingDate ?? '', schoolStartDate: master.schoolStartDate ?? '',
      }
    : { ...empty, admissionStatus: props.initialStatus ?? 'contract', waitlistedOn: props.initialStatus === 'waitlist' ? today : '' })
  markClean()
}
reset()
// Another section's save refreshes the record; do not wipe what is being typed here.
watch(() => props.child?.master, () => { if (!editing.value) reset() })
watch(editing, (value) => { if (value) reset() })

const waitlisted = computed(() => form.admissionStatus === 'waitlist')
/** Saving ends a planned move to another facility (updateChildMaster); told to whoever may see that there is one. */
const endsPlannedMove = computed(() => waitlisted.value && !!(props.child?.plannedMove || props.child?.plannedMoveHint))
// A waitlist entry has no entry date (the wish goes into "geplanter Eintritt") and is dated; the date is pre-filled with today.
watch(waitlisted, (value) => {
  if (!value) return
  form.entryDate = ''
  if (!form.waitlistedOn) form.waitlistedOn = today
})
// A child that has already started cannot become a waitlist entry again (the server refuses it); for such a record the
// "Stand" is only shown.
// At the tablet, whoever may not see the waitlist cannot make a child one either (it would vanish for them); the
// "Stand" is then only shown.
const mayChooseStatus = computed(() => (creating || props.child?.status === 'planned') && !!rights.value?.showWaitlist)
const statusItems = [
  { label: de.children.admission.waitlist, value: 'waitlist' },
  { label: de.children.admission.contract, value: 'contract' },
]

/** Managers plan group changes; a Vormerkung only has a desired group and an archived record cannot change. */
const canPlanChange = computed(() =>
  !!props.child && !!props.reload && !!rights.value?.isManager
  && props.child.master.admissionStatus !== 'waitlist' && props.child.status !== 'archived')
const changeDialog = ref(false)
const confirm = useConfirm()
const { busy: changeBusy, run: runChange } = useBusyAction(async () => { await props.reload?.() })
async function removeChange() {
  const change = props.child?.pendingGroupChange
  if (change && await confirm(de.groupChange.confirmDelete)) {
    runChange(() => $fetch<unknown>(`/api/child-group-changes/${change.id}`, { method: 'DELETE' }).then(showCapacityWarnings), de.common.deleted)
  }
}

const showGroup = computed(() => (canPickGroup.value && groups.value.length > 0) || (!creating && props.child!.master.groupId !== null))
/**
 * The groups a child can be put into: "Keine Gruppe" and the viewer's writable groups (the server refuses the others).
 * The child's current group stays in the list as the current value, but cannot be picked again once left if the
 * viewer may not write it.
 */
const groupItems = computed(() => {
  const current = props.child?.master.groupId ?? null
  const items = groups.value.filter(group => group.right === 'write' || group.id === current)
    .map(group => ({ label: group.name, value: group.id, disabled: group.right !== 'write' }))
  if (current !== null && !items.some(item => item.value === current)) items.push({ label: groupName(current), value: current, disabled: true })
  return [{ label: de.children.noGroup, value: 0, disabled: false }, ...items]
})
const genderItems = childGenderItems()
const staffItems = computed(() => [{ label: de.children.noKeyEducator, value: 0 }, ...staff.value.map(person => ({ label: person.name, value: person.id }))])
const careTypeItems = computed(() => [{ label: de.children.noSelection, value: 0 }, ...careTypes.value.map(type => ({ label: type.name, value: type.id }))])

/**
 * „künftige Schule“: the schools of the address book (contacts in a category with „Schule“ in its name), loaded once the
 * form opens. A stored school that is no longer one of them (its category was renamed) stays selectable as it is.
 */
const schoolOptions = ref<SchoolOptionDto[]>([])
/** The options have arrived (an empty answer means: no school contact yet). */
const schoolsReady = ref(false)
let schoolsLoaded = false
async function loadSchools() {
  if (schoolsLoaded) return
  schoolsLoaded = true
  try {
    schoolOptions.value = await $fetch<SchoolOptionDto[]>('/api/contacts/schools')
    schoolsReady.value = true
  }
  catch {
    schoolsLoaded = false
  }
}
/**
 * The old free text „Grundschule“, now „Grundschule (Notiz)“: the list of school children uses „künftige Schule“. The
 * field stays for a record that has a text in it, and while the address book holds no school to choose.
 */
const showSchoolNote = computed(() => !!props.child?.master.primarySchool || (schoolsReady.value && schoolOptions.value.length === 0))
watch(editing, (value) => { if (value) loadSchools() })
onMounted(() => { if (editing.value) loadSchools() })
/** The stored „künftige Schule“ as shown: with a hint when its „Gilt für“ no longer includes the facility (it stays). */
const futureSchoolLabel = computed(() => {
  const name = props.child?.futureSchoolName ?? ''
  return props.child?.futureSchoolOutOfScope ? `${name} (${de.contacts.schoolOutOfScope})` : name
})
const schoolItems = computed(() => {
  const items = schoolOptions.value.map(option => ({ label: option.name, value: option.id }))
  const stored = props.child?.master.futureSchoolContactId ?? null
  if (stored !== null && !items.some(item => item.value === stored)) items.push({ label: futureSchoolLabel.value, value: stored })
  return [{ label: de.contacts.noFutureSchool, value: 0 }, ...items]
})

/**
 * The school start: the one the facility's cutoff yields for the birth date in the form, unless Leitung or Träger set
 * another one by hand (`form.schoolStartDate`, '' = automatic). Only they may change it, the server refuses it from
 * everyone else.
 */
const mayChangeSchoolStart = computed(() => !!rights.value?.isManager)
/** '' while there is no valid birth date yet or the cutoff is still loading. */
const autoSchoolStart = computed(() =>
  isValidIsoDate(form.birthDate) && schoolCutoff.value ? computedSchoolStart(form.birthDate, schoolCutoff.value) : '')
const schoolStartInput = (): SchoolStartInput => ({ value: form.schoolStartDate, prefill: schoolStartPrefill.value })
function setSchoolStartInput(input: SchoolStartInput) {
  form.schoolStartDate = input.value
  schoolStartPrefill.value = input.prefill
}
/**
 * The school start set by hand that a save stores, null = automatic. An untouched prefill of "Ändern" is no choice: the
 * school start keeps following later changes of cutoff or birth date.
 */
const chosenSchoolStart = computed(() => schoolStartToSave(schoolStartInput()))
const shownSchoolStart = computed(() => {
  const value = chosenSchoolStart.value ?? autoSchoolStart.value
  return value ? formatDate(value) : ''
})
const schoolStartHelp = computed(() => [
  chosenSchoolStart.value !== null && autoSchoolStart.value ? de.schoolChildren.computed(formatDate(autoSchoolStart.value)) : '',
  mayChangeSchoolStart.value ? '' : de.schoolChildren.managersOnly,
].filter(Boolean).join(' · '))
// A prefill the user has not touched moves along with the birth date.
watch(autoSchoolStart, value => setSchoolStartInput(resyncSchoolStart(schoolStartInput(), value)))
/** Opens the date input, starting from the school start shown. */
function changeSchoolStart() {
  setSchoolStartInput(openSchoolStart(schoolStartInput(), autoSchoolStart.value))
  schoolStartOpen.value = true
}
function backToAutomatic() {
  setSchoolStartInput(automaticSchoolStart())
  schoolStartOpen.value = false
}

function payload(): ChildMasterInput {
  return {
    lastName: form.lastName, firstName: form.firstName, birthDate: form.birthDate, address: form.address,
    gender: form.gender === NO_CHILD_GENDER ? null : form.gender,
    familyLanguage: form.familyLanguage, secondFamilyLanguage: form.secondFamilyLanguage, cityDistrict: form.cityDistrict,
    ...(showRestricted.value && {
      birthPlace: form.birthPlace, nationality: form.nationality, secondNationality: form.secondNationality, denomination: form.denomination,
      originCountry: form.originCountry, livesWith: form.livesWith, registeredOn: orNull(form.registeredOn), careRequest: form.careRequest,
    }),
    // Without the right to read the groups the form keeps the group it was filled with (null for a new child).
    groupId: canPickGroup.value ? form.groupId || null : loadedGroupId,
    careTypeId: form.careTypeId || null,
    entryDate: waitlisted.value ? null : orNull(form.entryDate), plannedEntryDate: orNull(form.plannedEntryDate),
    admissionStatus: form.admissionStatus, waitlistedOn: waitlisted.value ? orNull(form.waitlistedOn) : null,
    // Others than Leitung and Träger create a child with the automatic school start (and leave it out when saving).
    infoMeetingDate: orNull(form.infoMeetingDate), schoolStartDate: mayChangeSchoolStart.value ? chosenSchoolStart.value : null,
    primarySchool: form.primarySchool, schoolDistrict: form.schoolDistrict, keyEducatorId: form.keyEducatorId || null,
    note: form.note, futureSchoolContactId: form.futureSchoolContactId || null,
  }
}

const { busy, guard } = useBusy()
/**
 * Why the child as saved is hidden from the current viewer (only at the tablet, by the facility's switches), or null:
 * a Vormerkung without the waitlist switch, a contract without an entry date or starting after today without the switch
 * for future contracts. Its record would then answer "not found", so creating or saving goes back to the list.
 */
type HiddenReason = 'waitlist' | 'future' | 'noEntry'
function hiddenAtTablet(input: ChildMasterInput): HiddenReason | null {
  if (input.admissionStatus === 'waitlist') return rights.value?.showWaitlist ? null : 'waitlist'
  if (rights.value?.showFutureContracts) return null
  if (input.entryDate === null) return 'noEntry'
  return input.entryDate > todayIso() ? 'future' : null
}
const HIDDEN_CREATED: Record<HiddenReason, string> = {
  waitlist: de.children.createdHiddenWaitlist, future: de.children.createdHiddenFuture, noEntry: de.children.createdHiddenNoEntry,
}
const HIDDEN_SAVED: Record<HiddenReason, string> = {
  waitlist: de.children.savedHiddenWaitlist, future: de.children.savedHiddenFuture, noEntry: de.children.savedHiddenNoEntry,
}
async function create(): Promise<boolean> {
  try {
    const input = payload()
    const answer = await $fetch<{ id: number; capacityWarnings: CapacityWarningDto[]; ageLimitWarnings: AgeLimitWarningDto[] }>('/api/children', { method: 'POST', body: input })
    const { id } = answer
    showCapacityWarnings(answer)
    markClean()
    // The guard in save() holds until the navigation is done, so the child cannot be created twice.
    const hidden = hiddenAtTablet(input)
    if (hidden) {
      useToast().add({ title: HIDDEN_CREATED[hidden], color: 'success' })
      await navigateTo('/children')
    }
    else {
      await navigateTo(`/children/${id}`)
    }
    return true
  }
  catch (error) {
    useToast().add({ title: errorMessage(error), color: 'error' })
    return false
  }
}
// Saving a child that the save hides at the tablet: no reload (it would be "not found").
const runWithoutReload = useAction()
async function update(): Promise<boolean> {
  const input = payload()
  // Without the right to change it the school start is left out: the server keeps the stored one, even if Leitung or
  // Träger changed it while this form was open.
  const { schoolStartDate, ...fields } = input
  const body: ChildMasterUpdateInput = { ...fields, ...(mayChangeSchoolStart.value ? { schoolStartDate } : {}), baseGroupId: loadedGroupId }
  const request = () => $fetch<unknown>(`/api/children/${props.child!.id}/master`, { method: 'PUT', body }).then(showCapacityWarnings)
  const hidden = hiddenAtTablet(input)
  if (!hidden) return run(request, de.common.saved)
  const ok = await runWithoutReload(request, HIDDEN_SAVED[hidden])
  if (ok) {
    markClean()
    await navigateTo('/children')
  }
  return ok
}
async function save() {
  const ok = await guard(() => creating ? create() : update())
  if (ok && !creating) editing.value = false
}

function cancel() {
  if (creating) {
    markClean()
    navigateTo('/children')
    return
  }
  reset()
  editing.value = false
}

const f = de.children.fields
const a = de.children.admission
interface Row { label: string; value: string; multiline?: boolean; hint?: string; district?: boolean }
/** The part „Weitere freiwillige Angaben“ (empty for everyone else). */
const restrictedRows = computed<Row[]>(() => {
  const master = props.child?.master
  if (!master || !showRestricted.value) return []
  return [
    { label: f.birthPlace, value: master.birthPlace ?? '' },
    { label: f.nationality, value: joinedText(master.nationality, master.secondNationality) },
    { label: f.denomination, value: master.denomination ?? '' },
    { label: f.originCountry, value: master.originCountry ?? '' },
    { label: f.livesWith, value: master.livesWith ?? '' },
    { label: f.registeredOn, value: master.registeredOn ? formatDate(master.registeredOn) : '' },
    { label: f.careRequest, value: master.careRequest ?? '', multiline: true },
  ]
})
/** „Schulbezirk“: typed by hand, else by the facility's street list. */
const district = computed(() => districtField(props.child?.master.schoolDistrict ?? '', props.child?.districtMatch ?? null))
const rows = computed<Row[]>(() => {
  const master = props.child?.master
  if (!master) return []
  // The effective school start: the one set by hand wins over the one the facility's cutoff yields.
  const computedStart = props.child!.computedSchoolStart
  const schoolStartHint = master.schoolStartDate === null
    ? de.schoolChildren.automatic
    : `${de.schoolChildren.manual} · ${de.schoolChildren.computed(formatDate(computedStart))}`
  const date = (value: string | null) => (value ? formatDate(value) : '')
  return [
    { label: f.birthDate, value: date(master.birthDate) },
    { label: f.gender, value: childGenderText(master.gender) },
    { label: f.familyLanguage, value: joinedText(master.familyLanguage, master.secondFamilyLanguage) },
    { label: f.address, value: master.address, multiline: true },
    { label: f.cityDistrict, value: master.cityDistrict ?? '' },
    ...(showGroup.value ? [{ label: f.group, value: groupName(master.groupId) }] : []),
    { label: f.careType, value: careTypeName(master.careTypeId) ?? '' },
    { label: a.label, value: master.admissionStatus === 'waitlist' ? a.waitlist : a.contract },
    ...(master.admissionStatus === 'waitlist' ? [{ label: a.waitlistedOn, value: date(master.waitlistedOn) }] : []),
    { label: f.entryDate, value: date(master.entryDate) },
    { label: f.plannedEntryDate, value: date(master.plannedEntryDate) },
    { label: f.infoMeetingDate, value: date(master.infoMeetingDate) },
    { label: f.schoolStartDate, value: date(master.schoolStartDate ?? computedStart), hint: schoolStartHint },
    ...(master.primarySchool ? [{ label: de.contacts.primarySchoolNote, value: master.primarySchool }] : []),
    { label: f.schoolDistrict, value: district.value.text, hint: district.value.hint, district: true },
    { label: de.contacts.futureSchool, value: futureSchoolLabel.value },
    { label: f.keyEducator, value: props.child?.keyEducatorName ?? '' },
    { label: f.note, value: master.note, multiline: true },
  ]
})
</script>

<template>
  <ChildrenChildSection
    v-model:editing="editing" :title="creating ? de.children.createTitle : de.children.sections.master"
    :stamp="child?.stamps.master ?? { updatedAt: null, updatedBy: null }" :can-edit="!!child?.canEdit"
  >
    <template v-if="canPlanChange && !child!.pendingGroupChange" #actions>
      <UButton size="xs" color="neutral" variant="outline" icon="i-lucide-arrow-right-left" :label="de.groupChange.plan" @click="changeDialog = true" />
    </template>
    <template v-if="child && reload" #banner>
      <ChildrenReviewBanner :child="child" section="careType" :reload="reload" named />
      <ChildrenReviewBanner :child="child" section="keyEducator" :reload="reload" named />
    </template>

    <!-- The planned change stands in the record for everyone who reads it; only managers change or delete it. -->
    <div v-if="child?.pendingGroupChange" class="mb-3 flex flex-wrap items-center gap-2 rounded-lg bg-sky-50 p-3 text-sm text-sky-900 ring-1 ring-sky-200">
      <UIcon name="i-lucide-arrow-right-left" class="size-4 shrink-0" aria-hidden="true" />
      <span class="min-w-0 flex-1">{{ de.groupChange.pending(formatDate(child.pendingGroupChange.date), child.pendingGroupChange.groupName) }}</span>
      <template v-if="canPlanChange">
        <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-pencil" :aria-label="de.common.edit" :disabled="changeBusy" @click="changeDialog = true" />
        <UButton size="xs" color="error" variant="ghost" icon="i-lucide-trash-2" :aria-label="de.common.delete" :loading="changeBusy" :disabled="changeBusy" @click="removeChange" />
      </template>
    </div>

    <dl class="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
      <div v-for="row in rows" :key="row.label" :class="row.multiline ? 'sm:col-span-2' : ''">
        <dt class="text-xs text-gray-500">{{ row.label }}</dt>
        <dd :class="row.multiline ? 'whitespace-pre-line' : ''">
          {{ row.value || de.children.noValue }}
        </dd>
        <p v-if="row.hint" class="text-xs text-gray-500">{{ row.hint }}</p>
        <!-- The list's school is offered only while the list's district is the one that counts. -->
        <ChildrenSchoolDistrictHint
          v-if="row.district && child?.districtMatch && !district.differs" :child="child" :match="child.districtMatch" :reload="reload"
        />
      </div>
    </dl>
    <div v-if="restrictedRows.length" class="space-y-2 rounded-lg p-3" :class="RESTRICTED_TINT">
      <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
        <h3 class="text-sm font-medium">{{ de.children.restrictedTitle }}</h3>
        <VisibilityBadge right="children.manage" />
      </div>
      <dl class="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
        <div v-for="row in restrictedRows" :key="row.label" :class="row.multiline ? 'sm:col-span-2' : ''">
          <dt class="text-xs text-gray-500">{{ row.label }}</dt>
          <dd :class="row.multiline ? 'whitespace-pre-line' : ''">{{ row.value || de.children.noSelection }}</dd>
        </div>
      </dl>
    </div>

    <template #edit>
      <form class="grid gap-3 sm:grid-cols-2" @submit.prevent="save">
        <UFormField :label="f.lastName" required><UInput v-model="form.lastName" maxlength="100" class="w-full" required /></UFormField>
        <UFormField :label="f.firstName" required><UInput v-model="form.firstName" maxlength="100" class="w-full" required /></UFormField>
        <UFormField :label="f.birthDate" required><DateTextInput :label="f.birthDate" v-model="form.birthDate" :max="today" class="w-full" required /></UFormField>
        <UFormField :label="f.gender"><USelect v-model="form.gender" :items="genderItems" class="w-full" /></UFormField>
        <UFormField :label="f.familyLanguage" :help="de.children.familyLanguageHint">
          <UInput v-model="form.familyLanguage" maxlength="100" autocomplete="off" list="child-family-languages" class="w-full" />
          <datalist id="child-family-languages"><option v-for="item in de.children.familyLanguages" :key="item" :value="item" /></datalist>
        </UFormField>
        <UFormField :label="f.secondFamilyLanguage">
          <UInput v-model="form.secondFamilyLanguage" maxlength="100" autocomplete="off" list="child-family-languages" class="w-full" />
        </UFormField>
        <UFormField v-if="showGroup && canPickGroup" :label="f.group"><USelect v-model="form.groupId" :items="groupItems" class="w-full" /></UFormField>
        <UFormField :label="f.careType"><USelect v-model="form.careTypeId" :items="careTypeItems" class="w-full" /></UFormField>
        <UFormField :label="f.address" class="sm:col-span-2"><UTextarea v-model="form.address" :rows="3" maxlength="500" class="w-full" /></UFormField>
        <UFormField :label="f.cityDistrict"><UInput v-model="form.cityDistrict" maxlength="100" autocomplete="off" class="w-full" /></UFormField>
        <UFormField v-if="mayChooseStatus" :label="a.label" :help="endsPlannedMove ? de.childLifecycle.leaveEndsPlannedMoveNoDate : undefined"><USelect v-model="form.admissionStatus" :items="statusItems" class="w-full" /></UFormField>
        <UFormField v-else :label="a.label"><p class="py-1.5 text-sm">{{ form.admissionStatus === 'waitlist' ? a.waitlist : a.contract }}</p></UFormField>
        <UFormField v-if="waitlisted" :label="a.waitlistedOn"><DateTextInput :label="a.waitlistedOn" v-model="form.waitlistedOn" class="w-full" /></UFormField>
        <UFormField :label="f.entryDate"><DateTextInput :label="f.entryDate" v-model="form.entryDate" :disabled="waitlisted" class="w-full" /></UFormField>
        <UFormField :label="f.plannedEntryDate"><DateTextInput :label="f.plannedEntryDate" v-model="form.plannedEntryDate" class="w-full" /></UFormField>
        <UFormField :label="f.infoMeetingDate"><DateTextInput :label="f.infoMeetingDate" v-model="form.infoMeetingDate" class="w-full" /></UFormField>
        <UFormField :label="f.schoolStartDate" :help="schoolStartHelp || undefined">
          <div class="flex flex-wrap items-center gap-2">
            <DateTextInput v-if="schoolStartOpen" v-model="form.schoolStartDate" :label="f.schoolStartDate" class="min-w-0 flex-1" />
            <p v-else class="py-1.5 text-sm">
              {{ shownSchoolStart || de.children.noValue }}
              <span v-if="shownSchoolStart" class="text-xs text-gray-500">
                ({{ chosenSchoolStart !== null ? de.schoolChildren.manual : de.schoolChildren.automaticByCutoff }})
              </span>
            </p>
            <UButton
              v-if="mayChangeSchoolStart && !schoolStartOpen" type="button" size="xs" color="neutral" variant="outline"
              icon="i-lucide-pencil" :label="de.schoolChildren.change" @click="changeSchoolStart"
            />
            <UButton
              v-if="mayChangeSchoolStart && (schoolStartOpen || chosenSchoolStart !== null)" type="button" size="xs" color="neutral"
              variant="ghost" icon="i-lucide-rotate-ccw" :label="de.schoolChildren.backToAutomatic" @click="backToAutomatic"
            />
          </div>
        </UFormField>
        <UFormField v-if="showSchoolNote" :label="de.contacts.primarySchoolNote" :help="de.contacts.primarySchoolNoteHint">
          <UInput v-model="form.primarySchool" maxlength="200" class="w-full" />
        </UFormField>
        <UFormField :label="f.schoolDistrict" :help="de.schoolDistricts.record.fieldHelp">
          <UInput v-model="form.schoolDistrict" maxlength="100" class="w-full" />
        </UFormField>
        <UFormField :label="de.contacts.futureSchool" :help="schoolItems.length > 1 ? de.contacts.futureSchoolHint : de.contacts.noSchoolOptions">
          <USelect v-model="form.futureSchoolContactId" :items="schoolItems" class="w-full" />
        </UFormField>
        <UFormField :label="f.keyEducator"><USelect v-model="form.keyEducatorId" :items="staffItems" class="w-full" /></UFormField>
        <UFormField :label="f.note" class="sm:col-span-2"><UTextarea v-model="form.note" :rows="3" maxlength="2000" class="w-full" /></UFormField>
        <fieldset v-if="showRestricted" class="grid gap-3 rounded-lg p-3 sm:col-span-2 sm:grid-cols-2" :class="RESTRICTED_TINT">
          <legend class="float-left mb-1 flex w-full flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium sm:col-span-2">
            {{ de.children.restrictedTitle }} <VisibilityBadge right="children.manage" />
          </legend>
          <p class="clear-both text-xs text-gray-500 sm:col-span-2">{{ de.children.restrictedHint }}</p>
          <UFormField :label="f.birthPlace"><UInput v-model="form.birthPlace" maxlength="100" autocomplete="off" class="w-full" /></UFormField>
          <UFormField :label="f.originCountry"><UInput v-model="form.originCountry" maxlength="100" autocomplete="off" class="w-full" /></UFormField>
          <UFormField :label="f.nationality">
            <UInput v-model="form.nationality" maxlength="100" autocomplete="off" list="child-nationalities" class="w-full" />
          </UFormField>
          <UFormField :label="f.secondNationality">
            <UInput v-model="form.secondNationality" maxlength="100" autocomplete="off" list="child-nationalities" class="w-full" />
          </UFormField>
          <datalist id="child-nationalities"><option v-for="item in de.children.nationalities" :key="item" :value="item" /></datalist>
          <UFormField :label="f.denomination">
            <UInput v-model="form.denomination" maxlength="100" autocomplete="off" list="child-denominations" class="w-full" />
            <datalist id="child-denominations"><option v-for="item in de.children.denominations" :key="item" :value="item" /></datalist>
          </UFormField>
          <UFormField :label="f.livesWith" :help="de.children.livesWithHint"><UInput v-model="form.livesWith" maxlength="200" autocomplete="off" class="w-full" /></UFormField>
          <UFormField :label="f.registeredOn"><DateTextInput :label="f.registeredOn" v-model="form.registeredOn" class="w-full" /></UFormField>
          <UFormField :label="f.careRequest" class="sm:col-span-2"><UTextarea v-model="form.careRequest" :rows="2" maxlength="2000" class="w-full" /></UFormField>
        </fieldset>
        <div class="flex gap-2 sm:col-span-2">
          <UButton type="submit" :label="creating ? (waitlisted ? a.createWaitlist : de.children.create) : de.common.save" :loading="busy" :disabled="busy" />
          <UButton type="button" color="neutral" variant="ghost" :label="de.common.cancel" @click="cancel" />
        </div>
      </form>
    </template>
  </ChildrenChildSection>
  <ChildrenGroupChangeDialog v-if="canPlanChange && child && reload" v-model:open="changeDialog" :child="child" :groups="groups" :reload="reload" />
</template>
