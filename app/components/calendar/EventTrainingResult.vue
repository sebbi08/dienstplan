<script setup lang="ts">
import type { EventTrainingResultDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { trainingDaysOffLines, trainingSkippedLines, trainingSummary } from '~/utils/eventTraining'

/**
 * After saving a Pflichttermin with „im Dienstplan eintragen“: what went into the plan, per person the days that got no
 * Fortbildung and why (abwesend, Urlaub, Feiertag, von Hand entfernt …, overlaps with an entry first), and – without
 * „Ganze Dauer als Arbeitszeit anrechnen“ – the days off it went on, which credit no hours.
 */
const props = defineProps<{ result: EventTrainingResultDto | null }>()
const open = defineModel<boolean>('open', { required: true })
const lines = computed(() => (props.result ? trainingSkippedLines(props.result) : []))
const daysOff = computed(() => (props.result ? trainingDaysOffLines(props.result) : []))
</script>

<template>
  <UModal v-model:open="open" :title="de.eventTraining.resultTitle">
    <template #body>
      <div v-if="result" class="space-y-3">
        <p class="text-sm font-medium">{{ trainingSummary(result) }}</p>
        <div v-if="lines.length">
          <h3 class="text-sm font-semibold">{{ de.eventTraining.skippedTitle }}</h3>
          <ul class="mt-1 max-h-72 space-y-1 overflow-y-auto text-sm">
            <li v-for="line in lines" :key="line.text" :class="line.conflict ? 'text-amber-800' : 'text-gray-700'">
              <UIcon v-if="line.conflict" name="i-lucide-triangle-alert" class="mr-1 align-[-2px]" />{{ line.text }}
            </li>
          </ul>
          <p class="mt-2 text-xs text-gray-500">{{ de.eventTraining.skippedHint }}</p>
        </div>
        <div v-if="daysOff.length">
          <h3 class="text-sm font-semibold">{{ de.eventTraining.daysOffTitle }}</h3>
          <ul class="mt-1 max-h-48 space-y-1 overflow-y-auto text-sm text-gray-700">
            <li v-for="line in daysOff" :key="line">{{ line }}</li>
          </ul>
          <p class="mt-2 text-xs text-gray-500">{{ de.eventTraining.daysOffHint }}</p>
        </div>
        <div class="flex justify-end">
          <UButton :label="de.common.close" @click="open = false" />
        </div>
      </div>
    </template>
  </UModal>
</template>
