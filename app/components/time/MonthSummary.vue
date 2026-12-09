<script setup lang="ts">
import { daysInMonth, parseIsoDate, toIsoDate } from '#shared/domain/dates'
import { formatDuration, formatSignedDuration } from '#shared/domain/time'
import type { TimeDayDto, TimeSummaryDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { balanceClass } from '~/utils/colors'
import { formatDayMonth, monthTitle } from '~/utils/format'
import { differenceSum } from '~/utils/timeSheet'

/**
 * The box „Übersicht“ of the time page: the hours account „Stand heute“ (and „mit heute“ once today is stamped to the
 * end), the month's Ist − Soll (with the column
 * „Differenz“ added up below it) and – when the server sends it – the leave of the month's year. Tiles wrap on phones.
 */
const props = defineProps<{ summary: TimeSummaryDto; days: TimeDayDto[]; today: string }>()

// The month of the answer itself (not the month picker, which may already show the next month while loading).
const shown = computed(() => parseIsoDate(props.days[0]?.date ?? props.today))
const year = computed(() => shown.value.year)
const month = computed(() => shown.value.month)
const isCurrentMonth = computed(() => props.today.slice(0, 7) === (props.days[0]?.date ?? props.today).slice(0, 7))
const monthLabel = computed(() => (isCurrentMonth.value ? de.time.summary.thisMonth : monthTitle(year.value, month.value)))
const monthText = computed(() => {
  const delta = props.summary.monthDelta
  if (delta === null) return de.time.summary.noTimes
  if (delta === 0) return de.time.summary.even
  return delta > 0 ? de.time.summary.built(formatSignedDuration(delta)) : de.time.summary.reduced(formatDuration(delta))
})
const monthSpan = computed(() => {
  const until = props.summary.monthUntil
  if (until === null) return null
  return until === toIsoDate(year.value, month.value, daysInMonth(year.value, month.value))
    ? de.time.summary.wholeMonth
    : de.time.summary.monthUntil(formatDayMonth(until))
})
// Exactly the values the column „Differenz“ shows; null (line hidden) while it shows none.
const columnSum = computed(() => differenceSum(props.days))
const hint = computed(() => de.time.summary.hint(
  isCurrentMonth.value, props.summary.balanceUntil < props.today, columnSum.value !== null, props.summary.balanceWithToday !== null,
))
const leave = computed(() => props.summary.leave)
const closureOnlyNote = computed(() => {
  const closureOnly = leave.value?.closureOnly
  if (!closureOnly) return null
  return closureOnly.closuresEntered
    ? de.closureOnlyLeave.breakdown(closureOnly.closureDays, closureOnly.shortfall)
    : de.closureOnlyLeave.listNotEntered(leave.value!.year)
})
</script>

<template>
  <section class="rounded-lg bg-white p-3 ring-1 ring-gray-200">
    <h2 class="mb-2 font-semibold">{{ de.time.summary.title }}</h2>
    <div class="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
      <div class="rounded-md bg-gray-50 px-2.5 py-2">
        <div class="text-xs text-gray-600">{{ de.time.summary.balance }}</div>
        <div class="font-semibold" :class="balanceClass(summary.balance)">{{ formatSignedDuration(summary.balance) }} h</div>
        <div class="text-xs text-gray-500">{{ de.time.summary.until(formatDayMonth(summary.balanceUntil)) }}</div>
        <!-- Today stamped to the end (nothing open): the account with today's Ist − Soll; whatever month is shown. -->
        <div v-if="summary.balanceWithToday !== null" class="text-xs font-medium" :class="balanceClass(summary.balanceWithToday)">
          {{ de.time.summary.withToday(formatSignedDuration(summary.balanceWithToday)) }}
        </div>
      </div>
      <div class="rounded-md bg-gray-50 px-2.5 py-2">
        <div class="text-xs text-gray-600">{{ monthLabel }}</div>
        <div class="font-semibold" :class="summary.monthDelta === null ? 'font-normal text-gray-500' : balanceClass(summary.monthDelta)">{{ monthText }}</div>
        <div v-if="monthSpan" class="text-xs text-gray-500">{{ monthSpan }}</div>
        <div v-if="columnSum !== null" class="text-xs text-gray-500">{{ de.time.summary.differenceSum(formatSignedDuration(columnSum)) }}</div>
      </div>
      <template v-if="leave">
        <div class="rounded-md bg-gray-50 px-2.5 py-2">
          <div class="text-xs text-gray-600">{{ de.time.summary.leaveTotal(leave.year) }}</div>
          <div v-if="leave.hasEntitlement" class="font-semibold">{{ de.time.summary.leaveLine(leave.entitlement, leave.carriedOver, leave.extraDays) }}</div>
          <div v-else class="text-gray-500">{{ de.time.summary.noEntitlement }}</div>
          <template v-if="closureOnlyNote">
            <div class="text-xs text-gray-500">{{ de.closureOnlyLeave.label }}</div>
            <div class="text-xs text-gray-500">{{ closureOnlyNote }}</div>
          </template>
        </div>
        <div class="rounded-md bg-gray-50 px-2.5 py-2">
          <div class="text-xs text-gray-600">{{ de.time.summary.takenIn(de.months[month - 1]!) }}</div>
          <div class="font-semibold">{{ de.leave.days(leave.takenInMonth) }}</div>
          <div v-if="leave.plannedInMonth" class="text-xs text-gray-500">{{ de.time.summary.plannedLater(leave.plannedInMonth) }}</div>
        </div>
        <div v-if="leave.hasEntitlement" class="rounded-md bg-gray-50 px-2.5 py-2">
          <div class="text-xs text-gray-600">{{ de.time.summary.available }}</div>
          <div class="font-semibold" :class="leave.available < 0 ? 'text-red-700' : ''">{{ de.leave.days(leave.available) }}</div>
        </div>
      </template>
    </div>
    <p class="mt-2 text-xs text-gray-500">{{ hint }}</p>
  </section>
</template>
