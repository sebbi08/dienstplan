<script setup lang="ts">
import { formatDuration, formatSignedDuration, formatTime } from '#shared/domain/time'
import type { MyTimeDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { balanceClass } from '~/utils/colors'
import { formatDate, formatSpan } from '~/utils/format'
import { balanceDisplay } from '~/utils/myPlanDays'

/**
 * Clock in/out for the signed-in employee, today's records with „Heute gearbeitet (bisher)“ and the own balance (wider
 * screens; phones show the same in the „Heute“ card, MyPlanStampBox). While „Stundenkonto ab“ is missing
 * (balanceNotSetUp) a sentence replaces the numbers.
 */
const props = defineProps<{ time: MyTimeDto; refresh: () => Promise<unknown> }>()
const { busy, action, stampNow } = useStamp(() => props.time, props.refresh)
const balance = computed(() => balanceDisplay(props.time))
</script>

<template>
  <section class="space-y-3 rounded-lg bg-white p-4 ring-1 ring-gray-200">
    <div class="flex flex-wrap items-center gap-3">
      <UButton
        v-if="time.stampVia !== 'tablet'"
        size="xl" :loading="busy" :color="action === 'in' ? 'success' : 'warning'"
        :icon="action === 'in' ? 'i-lucide-log-in' : 'i-lucide-log-out'"
        :label="action === 'in' ? de.time.clockIn : de.time.clockOut" @click="stampNow"
      />
      <span v-else class="text-sm font-medium">{{ de.time.tabletOnly }}</span>
      <span class="text-sm text-gray-600">
        {{ time.clockedInSince === null ? de.time.notClockedIn : de.time.clockedInSince(formatTime(time.clockedInSince)) }}
      </span>
    </div>
    <p v-if="time.breakMode === 'auto'" class="text-xs text-gray-500">{{ de.time.autoBreakHint }}</p>
    <p class="text-sm">
      <span class="text-gray-500">{{ de.time.todayRecords }}:</span>
      {{ time.todayRecords.length ? time.todayRecords.map(formatSpan).join(' · ') : de.time.none }}
    </p>
    <p v-if="time.todayWorked" class="text-sm">
      {{ de.time.todayWorked(formatDuration(time.todayWorked.minutes), time.todayWorked.open) }}
    </p>
    <UAlert v-for="date in time.openEarlier" :key="date" color="warning" variant="soft" :title="de.time.openEarlier(formatDate(date))" />
    <p v-if="balance.notSetUp" class="text-sm text-gray-600">{{ de.time.balanceNotSetUp }}</p>
    <div v-else class="flex flex-wrap gap-6 text-sm">
      <div>{{ de.time.balanceToday }}: <span class="font-semibold" :class="balanceClass(balance.today)">{{ formatSignedDuration(balance.today) }}</span></div>
      <div>{{ de.time.balanceMonthEnd }}: <span class="font-semibold" :class="balanceClass(balance.monthEnd)">{{ formatSignedDuration(balance.monthEnd) }}</span></div>
    </div>
  </section>
</template>
