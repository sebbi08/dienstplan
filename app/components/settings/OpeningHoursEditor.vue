<script setup lang="ts">
import { todayIso } from '#shared/domain/dates'
import { carePeriodState, clearCare, hasCareTimes, type HoursForm } from '~/utils/openingHours'
import { de } from '~/locales/de'

/**
 * The table Monday to Friday (opening, closing, „Betreuung nur bis“, closed), the period of the care times and the
 * minimum counts of one scope: the facility or a group.
 */
// `dirty`: the form differs from the stored hours (only then is there anything to save).
defineProps<{ busy?: boolean; removable?: boolean; dirty?: boolean }>()
const emit = defineEmits<{ save: []; remove: [] }>()
const form = defineModel<HoursForm>({ required: true })

const o = de.openingHours
// Care times whose period is over (or not begun) stay in the table: say that they do not apply today.
const periodState = computed(() => carePeriodState(form.value, todayIso()))
const cell = 'px-1 py-1'
const countInput = 'w-16 rounded border border-gray-300 px-1 py-0.5'
</script>

<template>
  <form class="space-y-3" @submit.prevent="emit('save')">
    <div class="overflow-x-auto">
      <table class="text-sm">
        <thead class="text-left text-xs text-gray-500">
          <tr>
            <th :class="cell">{{ o.weekday }}</th><th :class="cell">{{ o.open }}</th><th :class="cell">{{ o.close }}</th>
            <th :class="cell">{{ o.careUntil }}</th>
            <th :class="cell">{{ o.closed }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(day, index) in form.days" :key="index" class="border-t border-gray-100">
            <td :class="cell" class="pr-3 font-medium">{{ o.weekdays[index] }}</td>
            <td :class="cell">
              <TimeInput v-model="day.open" class="w-20" :disabled="day.closed" :aria-label="`${o.weekdays[index]} ${o.open}`" />
            </td>
            <td :class="cell">
              <TimeInput v-model="day.close" class="w-20" :disabled="day.closed" :aria-label="`${o.weekdays[index]} ${o.close}`" />
            </td>
            <td :class="cell">
              <TimeInput v-model="day.careUntil" class="w-20" :disabled="day.closed" :aria-label="`${o.weekdays[index]} ${o.careUntil}`" />
            </td>
            <td :class="cell" class="text-center">
              <input v-model="day.closed" type="checkbox" :aria-label="`${o.weekdays[index]} ${o.closed}`">
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <p class="text-xs text-gray-500">{{ o.careHint }}</p>
    <!-- The period of the care times: only while a care time is typed (saved without one, it is removed). -->
    <div v-if="hasCareTimes(form)" class="flex flex-wrap items-center gap-2 text-sm">
      <span>{{ o.careUntil }}: {{ o.careFrom }}</span>
      <DateTextInput v-model="form.careFrom" class="w-44" :aria-label="`${o.careUntil} ${o.careFrom}`" />
      <span>{{ o.careTo }}</span>
      <DateTextInput v-model="form.careTo" class="w-44" :min="form.careFrom || undefined" :aria-label="`${o.careUntil} ${o.careTo}`" />
      <span class="text-xs text-gray-500">({{ o.careOpenEnd }})</span>
      <span v-if="periodState === 'expired'" class="text-xs font-medium text-amber-700">{{ o.careExpired }}</span>
      <span v-else-if="periodState === 'notYet'" class="text-xs font-medium text-amber-700">{{ o.careNotYet }}</span>
      <UButton size="xs" color="neutral" variant="outline" :label="o.removeCare" :disabled="busy" @click="clearCare(form)" />
    </div>
    <div class="flex flex-wrap gap-4">
      <label class="flex items-center gap-2 text-sm">
        {{ o.minAtOpening }}
        <input v-model.number="form.minAtOpening" type="number" min="1" max="20" :class="countInput">
      </label>
      <label class="flex items-center gap-2 text-sm">
        {{ o.minAtClosing }}
        <input v-model.number="form.minAtClosing" type="number" min="1" max="20" :class="countInput">
      </label>
    </div>
    <div class="flex flex-wrap gap-2">
      <UButton type="submit" :label="de.common.save" :loading="busy" :disabled="busy || !dirty" />
      <UButton v-if="removable" color="neutral" variant="outline" :label="o.removeOwn" :disabled="busy" @click="emit('remove')" />
    </div>
  </form>
</template>
