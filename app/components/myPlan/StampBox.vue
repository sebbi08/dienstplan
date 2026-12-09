<script setup lang="ts">
import { formatDuration, formatSignedDuration, formatTime } from '#shared/domain/time'
import type { MyTimeDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { balanceClass } from '~/utils/colors'
import { formatDate } from '~/utils/format'
import { balanceDisplay } from '~/utils/myPlanDays'

/**
 * The stamping inside the phone's „Heute“ card: the big stamp button, since when clocked in, forgotten clock-outs,
 * „Heute gearbeitet (bisher)“ (today is not in the account yet) and one line „Stundenkonto heute“; a tap on it shows
 * „Voraussichtlich Monatsende“. Today's times stand once, in the card's
 * own line below (not here again). While „Stundenkonto ab“ is missing a sentence replaces the numbers.
 */
const props = defineProps<{ time: MyTimeDto; refresh: () => Promise<unknown> }>()
const { busy, action, stampNow } = useStamp(() => props.time, props.refresh)
const details = ref(false)
const balance = computed(() => balanceDisplay(props.time))
</script>

<template>
  <div class="space-y-2">
    <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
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
    <UAlert v-for="date in time.openEarlier" :key="date" color="warning" variant="soft" :title="de.time.openEarlier(formatDate(date))" />
    <p v-if="time.todayWorked" class="text-sm">
      {{ de.time.todayWorked(formatDuration(time.todayWorked.minutes), time.todayWorked.open) }}
    </p>
    <p v-if="balance.notSetUp" class="text-sm text-gray-600">{{ de.time.balanceNotSetUp }}</p>
    <div v-else class="text-sm">
      <button
        type="button" class="inline-flex min-h-10 items-center gap-1 rounded text-left focus-visible:outline-2 focus-visible:outline-primary"
        :aria-expanded="details" :title="details ? de.myPlan.balanceDetailsHide : de.myPlan.balanceDetails" @click="details = !details"
      >
        <span>{{ de.time.balanceTodayShort }}:</span>
        <span class="font-semibold" :class="balanceClass(balance.today)">{{ formatSignedDuration(balance.today) }}</span>
        <UIcon :name="details ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right'" class="size-4 shrink-0 text-gray-500" aria-hidden="true" />
      </button>
      <p v-if="details">
        {{ de.time.balanceMonthEnd }}: <span class="font-semibold" :class="balanceClass(balance.monthEnd)">{{ formatSignedDuration(balance.monthEnd) }}</span>
      </p>
    </div>
  </div>
</template>
