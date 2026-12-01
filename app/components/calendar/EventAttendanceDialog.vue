<script setup lang="ts">
import type { EventAttendanceDto, EventTrainingResultDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { formatDate, formatDateSpan, formatDateTime } from '~/utils/format'

/**
 * „Teilnahme bestätigen“ of a Pflichttermin appointment (whoever may enter Pflichttermine, employees.edit; the dialog is
 * opened from the calendar and the plan): everyone it is meant for, ticked – the first time all of them but those whose
 * Fortbildung from it was removed in the plan by hand (unticked, „im Dienstplan von Hand entfernt“), later as saved.
 * Saving enters the Pflichttermin for the ticked people on the last day and takes it from the others where this
 * appointment entered it (hand-entered ones stay). People past the retention are not listed; a line says how many.
 * People in a long absence on every day of it are not offered either; a line names them as „abwesend“ (no reason).
 * When its Fortbildung is in the plan (eventTraining.ts), the dialog says beforehand at how many unticked people saving
 * removes it (and which released months it changes); without the plan right such a confirmation is not offered.
 */
const props = defineProps<{ eventId: number | null }>()
const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{ saved: [] }>()

const data = ref<EventAttendanceDto | null>(null)
const ticked = ref<number[]>([])
const loadError = ref(false)
const run = useAction()

watch([open, () => props.eventId], async ([isOpen, id]) => {
  if (!isOpen || id === null) return
  data.value = null
  loadError.value = false
  try {
    data.value = await $fetch<EventAttendanceDto>(`/api/calendar-events/${id}/attendance`)
    ticked.value = data.value.people.filter(person => person.attended).map(person => person.employeeId)
  }
  catch {
    loadError.value = true
  }
}, { immediate: true })

function toggle(id: number, on: boolean | 'indeterminate') {
  ticked.value = on === true ? [...new Set([...ticked.value, id])] : ticked.value.filter(item => item !== id)
}

const allTicked = computed(() => !!data.value && data.value.people.every(person => person.handEntered || ticked.value.includes(person.employeeId)))
function toggleAll() {
  if (!data.value) return
  ticked.value = allTicked.value ? data.value.people.filter(person => person.handEntered).map(person => person.employeeId) : data.value.people.map(person => person.employeeId)
}

const { can } = useCan()
const toast = useToast()
/** The appointment's Fortbildung is in the plan for someone listed: the dialog says what the confirmation does to it. */
const hasTraining = computed(() => !!data.value?.people.some(person => person.trainingDates.length > 0))
/** Unticked people with a Fortbildung from it in the plan: saving removes it (said before, with the released months). */
const losingTraining = computed(() => (data.value?.people ?? [])
  .filter(person => person.trainingDates.length > 0 && !person.handEntered && !ticked.value.includes(person.employeeId)))
const releasedMonths = computed(() => {
  const released = new Set(data.value?.releasedTrainingMonths ?? [])
  const months = [...new Set(losingTraining.value.flatMap(person => person.trainingDates.map(date => date.slice(0, 7))))]
    .filter(month => released.has(month)).sort()
  return months.map(month => `${de.months[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`).join(', ')
})
/** Removing a Fortbildung from the plan needs the plan right (the server refuses it otherwise). */
const blocked = computed(() => losingTraining.value.length > 0 && !can('plan.edit'))

async function save() {
  const current = data.value
  if (!current?.canConfirm || blocked.value) return
  const result = { removed: 0 }
  const ok = await run(async () => {
    const answer = await $fetch<{ planEntries: EventTrainingResultDto | null }>(`/api/calendar-events/${current.eventId}/attendance`, {
      method: 'PUT', body: { employeeIds: ticked.value.filter(id => !current.people.find(person => person.employeeId === id)?.handEntered) },
    })
    result.removed = answer.planEntries?.removed ?? 0
  })
  if (ok) {
    toast.add({ title: result.removed ? de.eventTraining.attendanceSaved(result.removed) : de.eventRequirements.saved, color: 'success' })
    open.value = false
    emit('saved')
  }
}
</script>

<template>
  <UModal v-model:open="open" :title="de.eventRequirements.confirmTitle">
    <template #body>
      <p v-if="loadError" class="text-sm text-red-600">{{ de.eventRequirements.loadError }}</p>
      <p v-else-if="!data" class="text-sm text-gray-500">{{ de.eventRequirements.loading }}</p>
      <div v-else class="space-y-3">
        <div>
          <p class="font-medium">{{ data.title }}</p>
          <p class="text-sm text-gray-600">
            {{ de.eventRequirements.badge(data.typeName) }} ·
            {{ data.endDate ? formatDateSpan(data.date, data.endDate) : formatDate(data.date) }}
          </p>
        </div>
        <p v-if="!data.canConfirm" class="rounded-md bg-amber-50 p-2 text-sm text-amber-900 ring-1 ring-amber-200">
          {{ de.eventRequirements.notYet(formatDate(data.recordDate)) }}
        </p>
        <template v-else>
          <p class="text-sm text-gray-700">{{ de.eventRequirements.confirmHint(data.typeName, formatDate(data.recordDate)) }}</p>
          <p v-if="data.confirmedAt" class="rounded-md bg-sky-50 p-2 text-sm text-sky-900 ring-1 ring-sky-200">
            {{ de.eventRequirements.confirmedOn(formatDateTime(data.confirmedAt)) }}. {{ de.eventRequirements.reconfirmHint }}
          </p>
        </template>
        <p v-if="!data.people.length" class="text-sm text-gray-500">{{ de.eventRequirements.nobody }}</p>
        <fieldset v-else class="rounded-md bg-gray-50 p-2" :disabled="!data.canConfirm">
          <legend class="sr-only">{{ de.eventRequirements.confirmTitle }}</legend>
          <UButton
            v-if="data.canConfirm && data.people.length > 1" size="xs" color="neutral" variant="link" class="mb-1 px-0"
            :label="allTicked ? de.eventRequirements.untickAll : de.eventRequirements.tickAll" @click="toggleAll"
          />
          <div class="grid max-h-80 gap-1 overflow-y-auto sm:grid-cols-2">
            <UCheckbox
              v-for="person in data.people" :key="person.employeeId" class="min-h-9 items-center"
              :label="person.name"
              :description="[
                person.groupName, person.handEntered ? de.eventRequirements.handEntered : null,
                person.trainingRemoved ? de.eventTraining.attendanceRemovedByHand : null,
              ].filter(Boolean).join(' · ') || undefined"
              :model-value="person.handEntered || ticked.includes(person.employeeId)"
              :disabled="person.handEntered || !data.canConfirm"
              @update:model-value="toggle(person.employeeId, $event)"
            />
          </div>
        </fieldset>
        <p v-if="data.absent.length" class="text-xs text-gray-600">
          {{ de.eventRequirements.absent(data.absent.map(person => person.name).join(', ')) }}
        </p>
        <p v-if="data.retentionSkipped" class="text-xs text-gray-500">{{ de.eventRequirements.retentionSkipped(data.retentionSkipped) }}</p>
        <p v-if="data.canConfirm && hasTraining && !losingTraining.length" class="text-xs text-gray-600">{{ de.eventTraining.attendanceInfo }}</p>
        <div v-if="data.canConfirm && losingTraining.length" class="rounded-md bg-amber-50 p-2 text-sm text-amber-900 ring-1 ring-amber-200">
          <p class="font-medium">{{ de.eventTraining.attendanceRemoves(losingTraining.length) }}</p>
          <p v-if="releasedMonths">{{ de.eventTraining.attendanceReleased(releasedMonths) }}</p>
          <p v-if="blocked" class="mt-1 text-red-700">{{ de.eventTraining.attendanceNoPlanRight }}</p>
        </div>
        <div class="flex gap-2">
          <UButton class="ml-auto" color="neutral" variant="ghost" :label="de.common.cancel" @click="open = false" />
          <UButton v-if="data.canConfirm" icon="i-lucide-user-check" :label="de.eventRequirements.confirm" :disabled="blocked" @click="save" />
        </div>
      </div>
    </template>
  </UModal>
</template>
