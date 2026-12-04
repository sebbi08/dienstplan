<script setup lang="ts">
import { formatDuration, formatTime, parseTime, validateSpan } from '#shared/domain/time'
import { isTargetGapCode } from '#shared/domain/warnings'
import { canBeHomeOffice, isWorkEntry } from '#shared/domain/balance'
import type { EntryDto, EntryTimesInput, MonthPlanDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { cellSecondBreak, secondBreakChange, secondBreakInput } from '~/utils/timeEntry'
import { exceedsMaxDailyWith, secondBreakProblem, workTime } from '~/utils/workTime'

/**
 * Changes the times of one clicked entry; a fixed shift with other start/end becomes a special shift. With groups, a
 * working duty (shift, special shift, VZ, Büro) can also count for another group than the person's home group.
 * Emits the new times only when they changed and the group only when it changed (null = the home group again). An
 * entry with working time can be marked „Homeoffice – zählt ohne Stempeln“; a changed mark goes with the times. The
 * „2. Pause“ is the cell's separate break inside the entry (cellSecondBreak); a changed one goes with the times.
 */
const props = defineProps<{
  entry: EntryDto | null
  plan?: MonthPlanDto | null
  /** The entry's day can be marked "Im Dienst erkrankt" (a duty of the own staff, today or earlier). */
  canMarkSick?: boolean
}>()
const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{
  submit: [id: number, times: EntryTimesInput | null, groupId: number | null | undefined]
  sickLeave: [entry: EntryDto]
}>()

/** groupId 0 = the home group (the select needs a non-null value). */
const form = reactive({
  start: '', end: '', breakStart: '', breakEnd: '', break2Start: '', break2End: '', groupId: 0, homeOffice: false, fullCredit: false,
})
const error = ref('')
const isBreak = computed(() => props.entry?.kind === 'break')
/** The person's other entries of the entry's day in the plan. */
const others = computed(() => {
  const entry = props.entry
  if (!entry) return []
  return (props.plan?.entries ?? []).filter(other => other.employeeId === entry.employeeId && other.date === entry.date && other.id !== entry.id)
})
/** „2. Pause“: the day's separate break inside the duty, as the server finds it (secondBreakOf); others stay chips. */
const loadedSecond = computed(() => (props.entry ? cellSecondBreak(others.value, props.entry) : null))
const secondShown = ref(false)
/** What is wrong with the typed „2. Pause“ (outside the times, overlapping the first break), live. */
const secondProblem = computed(() => {
  const problem = secondBreakProblem(form)
  return problem ? de.spanErrors[problem] : null
})
/** „Volle Dauer anrechnen“: a Fortbildung (crediting the daily target) with times. */
const fullCreditAllowed = computed(() => props.entry?.kind === 'code' && props.entry.codeKey === 'training' && props.entry.creditMode === 'daily_target')
/** Shifts, special shifts and timed codes (Büro, VZ) can be home office; breaks cannot. */
const homeOfficeAllowed = computed(() => props.entry !== null && isWorkEntry(props.entry) && canBeHomeOffice(props.entry.codeKey))
/** Working time and legal break of the typed times (not for a break entry, which is no working time). */
const hint = computed(() => (isBreak.value ? null : workTime(form)))
/** § 3 ArbZG: the typed times with the person's other entries of the day (a shortened break counts too). */
const overMaxDaily = computed(() => {
  const entry = props.entry
  if (!entry) return false
  // The shown second break counts as typed, not as the stored one.
  const day = others.value.filter(other => other.id !== loadedSecond.value?.id)
  const times = isBreak.value ? { ...form, breakStart: '', breakEnd: '', break2Start: '', break2End: '' } : form
  return exceedsMaxDailyWith(times, { kind: entry.kind, creditMode: entry.creditMode, codeKey: entry.codeKey, homeOffice: form.homeOffice }, [day])
})
const title = computed(() => {
  const entry = props.entry
  if (!entry) return ''
  const name = entry.kind === 'break' ? de.plan.breakEntry(entry.label.slice(1, -1)) : [entry.shortLabel, entry.label].filter(Boolean).join(' ')
  return de.modal.editTitle(name)
})
const timeText = (minutes: number | null) => (minutes === null ? '' : formatTime(minutes))

// Absences and breaks belong to no group, so they never get the choice.
const groupable = computed(() => {
  const entry = props.entry
  if (!entry || !props.plan?.groups.length || entry.kind === 'break') return false
  return entry.kind !== 'code' || isTargetGapCode(entry.codeKey)
})
const homeGroupId = computed(() => props.plan?.employees.find(employee => employee.id === props.entry?.employeeId)?.groupId ?? null)
/** The select's value for a stored group: the home group is the first item (0), so it never shows blank. */
const selectValue = (groupId: number | null) => (groupId === null || groupId === homeGroupId.value ? 0 : groupId)
const groupItems = computed(() => {
  const groups = props.plan?.groups ?? []
  const home = groups.find(group => group.id === homeGroupId.value)
  return [
    { label: home ? de.groups.homeGroup(home.name) : de.groups.noGroup, value: 0 },
    ...groups.filter(group => group.id !== home?.id).map(group => ({ label: group.name, value: group.id })),
  ]
})

const becomesSpecial = computed(() => props.entry?.kind === 'shift'
  && (parseTime(form.start) !== props.entry.start || parseTime(form.end) !== props.entry.end))

watch(open, (isOpen) => {
  const entry = props.entry
  if (!isOpen || !entry) return
  const second = loadedSecond.value
  Object.assign(form, {
    start: timeText(entry.start), end: timeText(entry.end),
    breakStart: timeText(entry.breakStart), breakEnd: timeText(entry.breakEnd),
    break2Start: timeText(second?.start ?? null), break2End: timeText(second?.end ?? null),
    groupId: selectValue(entry.groupId), homeOffice: entry.homeOffice, fullCredit: entry.fullCredit === true,
  })
  secondShown.value = second !== null
  error.value = ''
})

function submit() {
  if (!props.entry) return
  if ([form.start, form.end, form.breakStart, form.breakEnd].some(value => value.trim() && parseTime(value) === null)) {
    error.value = de.common.invalidTime
    return
  }
  const start = parseTime(form.start)
  const end = parseTime(form.end)
  if (start === null || end === null) {
    error.value = de.spanErrors.missing_times
    return
  }
  const breakStart = !isBreak.value && form.breakStart.trim() ? parseTime(form.breakStart) : null
  const breakEnd = !isBreak.value && form.breakEnd.trim() ? parseTime(form.breakEnd) : null
  const spanError = validateSpan({ start, end, breakStart, breakEnd })
  if (spanError) {
    error.value = de.spanErrors[spanError]
    return
  }
  const typedSecond = isBreak.value ? { value: null } : secondBreakInput(form.break2Start, form.break2End, { start, end, breakStart, breakEnd })
  if ('error' in typedSecond) {
    error.value = typedSecond.error
    return
  }
  const entry = props.entry
  const timesChanged = start !== entry.start || end !== entry.end
    || (!isBreak.value && (breakStart !== entry.breakStart || breakEnd !== entry.breakEnd))
  const secondBreak = secondBreakChange(typedSecond.value, loadedSecond.value)
  const groupId = groupable.value && form.groupId !== selectValue(entry.groupId) ? form.groupId || null : undefined
  const homeOffice = homeOfficeAllowed.value && form.homeOffice !== entry.homeOffice ? form.homeOffice : undefined
  const fullCredit = fullCreditAllowed.value && form.fullCredit !== (entry.fullCredit === true) ? form.fullCredit : undefined
  const times: EntryTimesInput = {
    start, end, breakStart, breakEnd,
    ...(homeOffice === undefined ? {} : { homeOffice }), ...(fullCredit === undefined ? {} : { fullCredit }),
    ...(secondBreak === undefined ? {} : { secondBreak }),
  }
  // Nothing changed: save the times as before (the dialog has always done so).
  const changed = timesChanged || homeOffice !== undefined || fullCredit !== undefined || secondBreak !== undefined
  emit('submit', entry.id, changed || groupId === undefined ? times : null, groupId)
  open.value = false
}

/** Leaves this dialog (unsaved times are dropped) for the "Im Dienst erkrankt" dialog of the entry's day. */
function markSick() {
  if (!props.entry) return
  open.value = false
  emit('sickLeave', props.entry)
}
</script>

<template>
  <UModal v-model:open="open" :title="title">
    <template #body>
      <form class="grid grid-cols-2 gap-3" @submit.prevent="submit">
        <UFormField :label="de.modal.start"><TimeInput v-model="form.start" autofocus /></UFormField>
        <UFormField :label="de.modal.end"><TimeInput v-model="form.end" /></UFormField>
        <template v-if="!isBreak">
          <UFormField :label="de.modal.breakStart"><TimeInput v-model="form.breakStart" /></UFormField>
          <UFormField :label="de.modal.breakEnd"><TimeInput v-model="form.breakEnd" /></UFormField>
          <p class="col-span-2 text-xs text-gray-500">{{ de.modal.editBreakHint }}</p>
          <PlanSecondBreakFields v-model:start="form.break2Start" v-model:end="form.break2End" v-model:shown="secondShown" :problem="secondProblem" />
        </template>
        <p v-if="hint" class="col-span-2 text-sm text-gray-700" aria-live="polite">
          {{ de.modal.workTime(formatDuration(hint.present), formatDuration(hint.worked)) }} ·
          <span :class="hint.ok ? 'text-green-700' : 'text-amber-700'">{{ de.modal.legalBreak(hint.required, hint.ok) }}</span>
        </p>
        <p v-if="overMaxDaily" class="col-span-2 text-sm text-amber-700" aria-live="polite">{{ de.modal.maxDailyHours }}</p>
        <UFormField v-if="groupable" :label="de.groups.countsFor" class="col-span-2">
          <USelect v-model="form.groupId" :items="groupItems" class="w-full" />
        </UFormField>
        <UCheckbox
          v-if="homeOfficeAllowed" v-model="form.homeOffice" class="col-span-2" :label="de.modal.homeOffice"
          :description="de.modal.homeOfficeHint"
        />
        <UCheckbox
          v-if="fullCreditAllowed" v-model="form.fullCredit" class="col-span-2" :label="de.modal.fullCredit"
          :description="de.modal.fullCreditHint"
        />
        <p v-if="becomesSpecial" class="col-span-2 text-sm text-amber-700">{{ de.modal.becomesSpecial }}</p>
        <p v-if="error" class="col-span-2 text-sm text-red-600">{{ error }}</p>
        <div class="col-span-2 flex flex-wrap justify-end gap-2">
          <UButton
            v-if="canMarkSick" class="mr-auto" color="neutral" variant="soft" icon="i-lucide-thermometer"
            :label="de.sickLeave.action" @click="markSick"
          />
          <UButton color="neutral" variant="ghost" :label="de.common.cancel" @click="open = false" />
          <UButton type="submit" :label="de.common.save" />
        </div>
      </form>
    </template>
  </UModal>
</template>
