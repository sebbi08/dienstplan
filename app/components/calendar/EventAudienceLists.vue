<script setup lang="ts">
import type { EventVisibility } from '#shared/domain/calendarEvents'
import type { CalendarEventAudienceDto } from '#shared/types/api'
import { de } from '~/locales/de'

/**
 * The lists under „Wer sieht den Termin?“ / „Für wen gilt er?“: the groups for „Bestimmte Gruppen“, the staff for
 * „Bestimmte Personen“ (people who left shown ticked and greyed, `former`). Shared by the Termin dialog and the closure
 * form's „Ist ein Pflichttermin“. `formerOnlyNote`: only people who left are chosen and saving makes it „Nur Leitung und
 * Träger“ (the Termin dialog says so).
 */
const props = defineProps<{ audience: CalendarEventAudienceDto | null; visibility: EventVisibility | null; formerOnlyNote?: boolean; disabled?: boolean }>()
const groupIds = defineModel<number[]>('groupIds', { required: true })
const employeeIds = defineModel<number[]>('employeeIds', { required: true })

const groupNames = computed(() => new Map(props.audience?.groups.map(group => [group.id, group.name]) ?? []))
const former = computed(() => props.audience?.former ?? [])

function toggle(list: 'groups' | 'employees', id: number, on: boolean | 'indeterminate') {
  const model = list === 'groups' ? groupIds : employeeIds
  model.value = on === true ? [...new Set([...model.value, id])] : model.value.filter(item => item !== id)
}
</script>

<template>
  <fieldset v-if="visibility === 'groups'" class="col-span-2 rounded-md bg-gray-50 p-2">
    <legend class="sr-only">{{ de.calendar.visibilityLabels.groups }}</legend>
    <p v-if="!audience" class="text-sm text-gray-500">{{ de.calendar.audienceLoading }}</p>
    <p v-else-if="!audience.groups.length" class="text-sm text-gray-500">{{ de.calendar.noGroups }}</p>
    <div v-else class="grid gap-1 sm:grid-cols-2">
      <UCheckbox
        v-for="group in audience.groups" :key="group.id" :label="group.name" class="min-h-9 items-center" :disabled="disabled"
        :model-value="groupIds.includes(group.id)" @update:model-value="toggle('groups', group.id, $event)"
      />
    </div>
  </fieldset>
  <fieldset v-if="visibility === 'employees'" class="col-span-2 rounded-md bg-gray-50 p-2">
    <legend class="sr-only">{{ de.calendar.visibilityLabels.employees }}</legend>
    <p v-if="!audience" class="text-sm text-gray-500">{{ de.calendar.audienceLoading }}</p>
    <div v-else class="grid max-h-64 gap-1 overflow-y-auto sm:grid-cols-2">
      <UCheckbox
        v-for="employee in audience.employees" :key="employee.id" class="min-h-9 items-center" :disabled="disabled"
        :label="employee.name" :description="employee.groupId === null ? undefined : groupNames.get(employee.groupId)"
        :model-value="employeeIds.includes(employee.id)" @update:model-value="toggle('employees', employee.id, $event)"
      />
      <UCheckbox
        v-for="person in former" :key="`former-${person.id}`" class="min-h-9 items-center opacity-70"
        :label="de.calendar.formerEmployee(person.name)" :model-value="true" disabled
      />
    </div>
    <p v-if="audience && former.length" class="mt-2 text-xs text-amber-800">
      {{ de.calendar.formerNote(former.map(person => person.name).join(', ')) }}
      <template v-if="formerOnlyNote">{{ de.calendar.formerOnlyNote }}</template>
    </p>
  </fieldset>
</template>
