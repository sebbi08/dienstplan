<script setup lang="ts">
import { fullCreditBreakMinutes, fullCreditMinutes } from '#shared/domain/balance'
import { EVENT_VISIBILITIES, type EventVisibility } from '#shared/domain/calendarEvents'
import { isEventRequirementKind } from '#shared/domain/requirements'
import { formatDuration, parseTime } from '#shared/domain/time'
import { weekday } from '#shared/domain/dates'
import type { CalendarEventAudienceDto, EventTrainingRemovedDayDto, RequirementTypeDto } from '#shared/types/api'
import { formatDayShort } from '~/utils/format'
import { de } from '~/locales/de'
import type { ClosureRequirementForm } from '~/utils/closureRequirement'

/**
 * „Ist ein Pflichttermin“ of a Schließzeit in „Schließtag“ mode (create form and edit dialog): the Termin dialog's
 * Pflichttermin part with „Ist eine Fortbildung – im Dienstplan eintragen“ always on – kind (the same kinds as there),
 * title (the closure's name to start with), time von–bis, optional break, „Ganze Dauer als Arbeitszeit anrechnen“ and
 * „Für wen gilt er?“ with the same lists (CalendarEventAudienceLists). Checked by closureRequirementInput and again on
 * the server with the Termin's rules. `eventId`: the linked Termin (its people who left show as „ausgeschieden“).
 */
const props = defineProps<{ eventId?: number | null; removed?: EventTrainingRemovedDayDto[] }>()
const form = defineModel<ClosureRequirementForm>({ required: true })

const kinds = ref<RequirementTypeDto[] | null>(null)
const audience = ref<CalendarEventAudienceDto | null>(null)
/** The kinds and the people to choose from, once the box is ticked (as the Termin dialog loads them on opening). */
async function load() {
  if (kinds.value === null) {
    $fetch<RequirementTypeDto[]>('/api/requirement-types').then((list) => { kinds.value = list }).catch(() => { kinds.value = [] })
  }
  if (audience.value === null) {
    try {
      // The closures' own route: the closures, Pflichttermin and plan rights suffice (no calendar right needed).
      audience.value = await $fetch<CalendarEventAudienceDto>('/api/closures/audience', { query: props.eventId ? { eventId: props.eventId } : {} })
      // Only what can still be chosen, as the Termin dialog does: people who left show as „ausgeschieden“ and go on saving.
      const groups = new Set(audience.value.groups.map(group => group.id))
      const people = new Set(audience.value.employees.map(employee => employee.id))
      form.value.groupIds = form.value.groupIds.filter(id => groups.has(id))
      form.value.employeeIds = form.value.employeeIds.filter(id => people.has(id))
    }
    catch {
      audience.value = { groups: [], employees: [], former: [] }
    }
  }
}
watch(() => form.value.on, (on) => { if (on) void load() }, { immediate: true })

/** Days whose Fortbildung was removed in the plan by hand, with „wieder eintragen“ (as in the Termin dialog). */
const removedDays = computed(() => (props.removed ?? []).map(day => ({
  key: `${day.employeeId}|${day.date}`, text: de.eventTraining.removedLine(day.name, formatDayShort(day.date, weekday(day.date))),
})))
function setRestore(key: string, on: boolean | 'indeterminate') {
  form.value.restore = on === true ? [...form.value.restore, key] : form.value.restore.filter(item => item !== key)
}
const kindItems = computed(() => (kinds.value ?? []).filter(kind => isEventRequirementKind(kind.builtinKey)).map(kind => ({ label: kind.name, value: kind.id })))
const requirementTypeId = computed({
  get: () => form.value.requirementTypeId ?? undefined,
  set: (value: number | undefined) => { form.value.requirementTypeId = value ?? null },
})
const visibilityItems = EVENT_VISIBILITIES.filter(value => value !== 'leaders').map(value => ({
  label: de.eventRequirements.participantLabels[value as Exclude<EventVisibility, 'leaders'>],
  description: de.eventRequirements.participantHints[value as Exclude<EventVisibility, 'leaders'>], value,
}))
const visibility = computed({
  get: () => form.value.visibility ?? undefined,
  set: (value: EventVisibility | undefined) => { form.value.visibility = (value ?? null) as ClosureRequirementForm['visibility'] },
})
/** „Angerechnet je Tag: 6:30 Std.“ with „Ganze Dauer“ and valid times, as in the Termin dialog. */
const creditedText = computed(() => {
  const start = parseTime(form.value.start)
  const end = parseTime(form.value.end)
  if (!form.value.trainingFullCredit || start === null || end === null || end <= start) return ''
  const breakStart = form.value.breakStart.trim() ? parseTime(form.value.breakStart) : null
  const breakEnd = form.value.breakEnd.trim() ? parseTime(form.value.breakEnd) : null
  const both = breakStart !== null && breakEnd !== null
  const span = { start, end, breakStart: both ? breakStart : null, breakEnd: both ? breakEnd : null }
  return de.eventTraining.credited(formatDuration(fullCreditMinutes(span)), fullCreditBreakMinutes(span))
})
</script>

<template>
  <div class="space-y-2 rounded-md bg-amber-50 p-2 ring-1 ring-amber-200">
    <UCheckbox v-model="form.on" :label="de.closures.requirementCheckbox" :description="de.closures.requirementHint" />
    <div v-if="form.on" class="grid grid-cols-2 gap-3">
      <UFormField :label="de.eventRequirements.type" class="col-span-2" required>
        <p v-if="!kinds" class="text-sm text-gray-500">{{ de.eventRequirements.typesLoading }}</p>
        <USelect
          v-else v-model="requirementTypeId" :items="kindItems" :placeholder="de.eventRequirements.typePlaceholder" class="w-full"
          :aria-label="de.eventRequirements.type"
        />
      </UFormField>
      <UFormField :label="de.closures.requirementTitle" class="col-span-2" required>
        <UInput v-model="form.title" maxlength="200" class="w-full" />
      </UFormField>
      <UFormField :label="de.closures.requirementFrom" :help="de.closures.requirementTimes" required><TimeInput v-model="form.start" /></UFormField>
      <UFormField :label="de.closures.requirementTo" required><TimeInput v-model="form.end" /></UFormField>
      <UFormField :label="de.eventTraining.breakFrom"><TimeInput v-model="form.breakStart" /></UFormField>
      <UFormField :label="de.eventTraining.breakTo"><TimeInput v-model="form.breakEnd" /></UFormField>
      <p class="col-span-2 text-xs text-gray-600">{{ de.eventTraining.breakHint }}</p>
      <UCheckbox v-model="form.trainingFullCredit" class="col-span-2" :label="de.eventTraining.fullCredit" :description="de.eventTraining.fullCreditHint" />
      <p v-if="creditedText" class="col-span-2 text-xs font-medium text-amber-900">{{ creditedText }}</p>
      <UFormField :label="de.eventRequirements.participants" class="col-span-2" required :help="de.eventRequirements.participantsHint">
        <URadioGroup v-model="visibility" :items="visibilityItems" />
      </UFormField>
      <div v-if="removedDays.length" class="col-span-2 rounded-md bg-white/70 p-2 ring-1 ring-amber-200">
        <p class="text-sm font-semibold text-amber-900">{{ de.eventTraining.removedTitle }}</p>
        <p class="text-xs text-gray-600">{{ de.eventTraining.removedHint }}</p>
        <ul class="mt-1 max-h-40 space-y-1 overflow-y-auto">
          <li v-for="day in removedDays" :key="day.key" class="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span>{{ day.text }}</span>
            <UCheckbox :label="de.eventTraining.restore" :model-value="form.restore.includes(day.key)" @update:model-value="setRestore(day.key, $event)" />
          </li>
        </ul>
      </div>
      <CalendarEventAudienceLists v-model:group-ids="form.groupIds" v-model:employee-ids="form.employeeIds" :audience="audience" :visibility="form.visibility" />
    </div>
  </div>
</template>
