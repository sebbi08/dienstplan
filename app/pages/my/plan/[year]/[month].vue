<script setup lang="ts">
import { cellFillColor, shownCellEntries } from '#shared/domain/cells'
import { parseIsoDate, todayIso, weekday } from '#shared/domain/dates'
import { formatDuration } from '#shared/domain/time'
import type { MyPlanDayDto, MyPlanDto, MyTimeDto, RecordedDayDto, TimeRecordDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { cellFillClasses } from '~/utils/colors'
import { errorMessage } from '~/utils/errors'
import { releasedChangeText } from '~/utils/changes'
import { isCompactMyPlanDay } from '~/utils/dayCards'
import { formatDayMonth, formatDayShort, formatSpan } from '~/utils/format'
import { plannedSpanLine } from '~/utils/homeOffice'
import { leaveHintText, myPlanLines, splitMyPlanDays } from '~/utils/myPlanDays'

const route = useRoute()
const year = computed(() => Number(route.params.year))
const month = computed(() => Number(route.params.month))
const { data, error } = await useFetch<MyPlanDto>(() => `/api/my/plan/${year.value}/${month.value}`)
const { data: time, refresh: refreshTime } = await useFetch<MyTimeDto>('/api/my/time', { query: { year, month } })
const recordsByDate = computed(() => {
  const map = new Map<string, TimeRecordDto[]>()
  for (const record of time.value?.records ?? []) map.set(record.date, [...(map.get(record.date) ?? []), record])
  return map
})
/** „Erfasst“ of a day as on the admin time page (records plus home office of the tracking range); none = nothing recorded. */
const recordedOf = (date: string): RecordedDayDto | undefined => time.value?.recordedDays[date]
/** The days with something recorded, in order (records, or home office of the tracking range). */
const recordedDates = computed(() => Object.keys(time.value?.recordedDays ?? {}).sort())
/** How many lines the day's time tracking shows (records and home office). */
const recordedLines = (date: string) => (recordsByDate.value.get(date)?.length ?? 0) + (recordedOf(date)?.homeOffice.length ?? 0)

// Today and whether this page shows its month: only then „Heute“ with the stamping and „Offen für dich“ (another month
// shows its days in order, without either).
const today = todayIso()
const isCurrentMonth = computed(() => {
  const now = parseIsoDate(today)
  return now.year === year.value && now.month === month.value
})
// Phones: „Heute“ first, then tomorrow and the days after it; the days before today behind „frühere Tage (n)“.
const split = computed(() => splitMyPlanDays(data.value?.days ?? [], today))
const showEarlier = ref(false)
watch(() => route.fullPath, () => {
  showEarlier.value = false
})
const compactDay = (day: MyPlanDayDto) => isCompactMyPlanDay(day, time.value?.enabled ? recordedLines(day.date) : 0)
const earlierLines = computed(() => myPlanLines(split.value.past, compactDay))
const upcomingLines = computed(() => myPlanLines(split.value.upcoming, compactDay))
/** „Morgen“ on the first day after today (only while today is in this month). */
const dayLabel = (day: MyPlanDayDto) => (split.value.today && day === split.value.upcoming[0] ? de.myPlan.tomorrow : undefined)

/** admin-created records are "nachgetragen", other admin-changed ones "geändert". */
const recordMarker = (record: TimeRecordDto) => (record.source === 'admin' ? de.time.edited : record.edited ? de.time.changed : null)

function navigate(nextYear: number, nextMonth: number) {
  return navigateTo(`/my/plan/${nextYear}/${nextMonth}`)
}

function changeTitle(day: MyPlanDayDto): string | undefined {
  return releasedChangeText(day.changes)
}

/** The facilities the day's help-out duties are in ("Aushilfe in …"), once each. */
function helpFacilityNames(day: MyPlanDayDto): string[] {
  return [...new Set(day.entries.flatMap(entry => entry.helpFacilityName ?? []))]
}

function fillClass(day: MyPlanDayDto): string {
  const fill = cellFillColor(day.entries)
  return fill ? cellFillClasses[fill] : ''
}

/** A public holiday, or a closure that frees the person (not one that is a working day for them, closureWorkday). */
function isClosedDay(day: MyPlanDayDto): boolean {
  return !!day.holidayKey || (!!day.closureLabel && !day.closureWorkday)
}

/** The closure's name, with „für dich ein Arbeitstag“ when it does not free the person. */
function closureText(day: MyPlanDayDto): string {
  return day.closureWorkday ? `${day.closureLabel} – ${de.closureOnlyLeave.myPlanWorkday}` : day.closureLabel ?? ''
}

function rowClass(day: MyPlanDayDto): string {
  if (day.date === today) return 'bg-sky-50'
  if (day.changes.length > 0) return 'bg-orange-50'
  if (isClosedDay(day)) return 'bg-blue-50'
  return day.isWeekend ? 'bg-gray-50 text-gray-500' : 'bg-white'
}
</script>

<template>
  <div class="max-w-3xl space-y-3">
    <div class="flex flex-wrap items-center gap-3">
      <MonthNav :year="year" :month="month" @change="navigate" />
      <span v-if="data" class="text-gray-600">{{ data.employee.name }}</span>
      <UBadge v-if="data?.release.changeCount" color="warning" variant="soft" :label="de.plan.changesCount(data.release.changeCount)" />
    </div>
    <!-- Phones, current month: „Heute“ on top – today's duties, the stamping right below, today's times once. -->
    <MyPlanTodayCard
      v-if="isCurrentMonth && (split.today || time?.enabled)" class="md:hidden" :date="today" :day="split.today" :time="time ?? null"
      :records="recordsByDate.get(today) ?? []" :recorded="recordedOf(today)" :home-group-name="data?.homeGroupName ?? null" :refresh="refreshTime"
    />
    <!-- What waits for the person (to sign, to confirm, to fill in …), with links; hidden while nothing is open and in
         other months. Phones: one line, a tap shows the list. -->
    <OpenItemsCard v-if="isCurrentMonth" />
    <MyNotifications />
    <UAlert v-if="error" color="warning" variant="soft" :title="errorMessage(error)" />
    <TimeMyTimeCard v-if="isCurrentMonth && time?.enabled" class="hidden md:block" :time="time" :refresh="refreshTime" />
    <!-- Phones: one card per day instead of the table; days with nothing on them are one slim line, a free weekend one
         line „Sa/So frei“. -->
    <div v-if="data" class="space-y-1.5 md:hidden">
      <template v-if="split.past.length">
        <UButton
          color="neutral" variant="outline" size="md" class="min-h-10"
          :icon="showEarlier ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right'" :aria-expanded="showEarlier"
          :label="showEarlier ? de.myPlan.hideEarlierDays : de.myPlan.earlierDays(split.past.length)" @click="showEarlier = !showEarlier"
        />
        <template v-if="showEarlier">
          <template v-for="line in earlierLines" :key="line.kind === 'day' ? line.day.date : line.days[0].date">
            <MyPlanDayCard
              v-if="line.kind === 'day'" :day="line.day" :records="recordsByDate.get(line.day.date) ?? []"
              :recorded="recordedOf(line.day.date)" :time-enabled="!!time?.enabled"
            />
            <div v-else class="rounded bg-gray-50 px-2 py-1 text-xs font-medium text-gray-500 ring-1 ring-gray-200">
              {{ de.myPlan.weekendFree(formatDayMonth(line.days[0].date).slice(0, 3), formatDayMonth(line.days[1].date)) }}
            </div>
          </template>
        </template>
      </template>
      <template v-for="line in upcomingLines" :key="line.kind === 'day' ? line.day.date : line.days[0].date">
        <MyPlanDayCard
          v-if="line.kind === 'day'" :day="line.day" :records="recordsByDate.get(line.day.date) ?? []"
          :recorded="recordedOf(line.day.date)" :time-enabled="!!time?.enabled" :label="dayLabel(line.day)"
        />
        <div v-else class="rounded bg-gray-50 px-2 py-1 text-xs font-medium text-gray-500 ring-1 ring-gray-200">
          <span v-if="dayLabel(line.days[0])" class="font-semibold text-gray-700">{{ dayLabel(line.days[0]) }} · </span>
          {{ de.myPlan.weekendFree(formatDayMonth(line.days[0].date).slice(0, 3), formatDayMonth(line.days[1].date)) }}
        </div>
      </template>
    </div>
    <table v-if="data" class="hidden w-full overflow-hidden rounded-lg text-sm ring-1 ring-gray-200 md:table">
      <thead class="bg-gray-100 text-left text-xs text-gray-600">
        <tr>
          <th class="px-3 py-2">{{ de.plan.date }}</th>
          <th class="px-3 py-2">{{ de.myPlan.shift }}</th>
          <th v-if="time?.enabled" class="px-3 py-2">{{ de.time.records }}</th>
          <th class="px-3 py-2">{{ de.plan.info1 }}</th>
          <th class="px-3 py-2">{{ de.plan.info2 }}</th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="day in data.days" :key="day.date" class="border-t border-gray-200" :class="rowClass(day)" :title="changeTitle(day)"
          :aria-current="day.date === today ? 'date' : undefined"
        >
          <td class="px-3 py-1.5 font-medium" :class="day.changes.length ? 'border-l-4 border-orange-400' : day.date === today ? 'border-l-4 border-sky-500' : ''">
            {{ formatDayShort(day.date, day.weekday) }}
            <div v-if="day.date === today" class="text-xs font-semibold text-sky-800">{{ de.myPlan.today }}</div>
            <div v-if="day.holidayKey" class="text-xs font-normal text-blue-700">{{ de.holidays[day.holidayKey] }}</div>
            <div v-else-if="day.closureLabel" class="text-xs font-normal text-blue-700">{{ closureText(day) }}</div>
            <div v-if="day.parentalLeave" class="text-xs font-normal text-gray-600">{{ de.parentalLeave.planLabel }}</div>
            <div v-if="day.longAbsence" class="text-xs font-normal text-gray-600">{{ de.longAbsence.myPlanLabel }}</div>
          </td>
          <td class="px-3 py-1.5" :class="fillClass(day)">
            <div class="flex flex-wrap items-center gap-1">
              <PlanEntryChip v-for="entry in shownCellEntries(day.entries)" :key="entry.id" :entry="entry" :group-name="entry.groupName" />
              <span v-for="name in helpFacilityNames(day)" :key="name" class="text-xs text-gray-600">{{ de.myPlan.helpOutIn(name) }}</span>
            </div>
            <div v-if="day.leaveHint" class="mt-0.5 text-xs font-medium text-emerald-800">{{ leaveHintText(day.leaveHint) }}</div>
          </td>
          <td v-if="time?.enabled" class="px-3 py-1.5 text-xs">
            <div v-for="span in recordedOf(day.date)?.homeOffice ?? []" :key="`${span.start}-${span.end}`" class="flex items-center gap-1 text-gray-600">
              <UIcon v-if="!span.away" name="i-lucide-house" class="shrink-0" />{{ plannedSpanLine(span) }}
            </div>
            <div v-for="record in recordsByDate.get(day.date) ?? []" :key="record.id">
              {{ formatSpan(record) }} <span v-if="recordMarker(record)" class="text-amber-700">({{ recordMarker(record) }})</span> <TimeOfflineMarks :record="record" />
            </div>
            <div v-if="recordedOf(day.date)" class="font-semibold">
              {{ de.time.recorded }}: {{ formatDuration(recordedOf(day.date)!.recordedMinutes) }}
            </div>
          </td>
          <!-- Like the plan: the appointments and automatic events under Info 1's own text; Info 2 only its own text. -->
          <td class="min-w-40 px-3 py-1.5 text-xs break-words">
            {{ day.info1 }}
            <PlanDayEvents :events="day.events" :date="day.date" :class="day.info1 ? 'mt-0.5' : ''" />
            <PlanAutoEvents :events="day.autoEvents" :class="day.info1 || day.events.length ? 'mt-0.5' : ''" />
          </td>
          <td class="min-w-40 px-3 py-1.5 text-xs break-words">{{ day.info2 }}</td>
        </tr>
      </tbody>
    </table>
    <!-- Stamped times are live: shown even while the month's plan is not released. -->
    <table v-else-if="time?.enabled && recordedDates.length" class="w-full overflow-hidden rounded-lg bg-white text-sm ring-1 ring-gray-200">
      <thead class="bg-gray-100 text-left text-xs text-gray-600">
        <tr>
          <th class="px-3 py-2">{{ de.plan.date }}</th>
          <th class="px-3 py-2">{{ de.time.records }}</th>
          <th class="px-3 py-2 text-right">{{ de.time.recorded }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="date in recordedDates" :key="date" class="border-t border-gray-200 align-top">
          <td class="whitespace-nowrap px-3 py-1.5 font-medium">{{ formatDayShort(date, weekday(date)) }}</td>
          <td class="px-3 py-1.5 text-xs">
            <div v-for="span in recordedOf(date)?.homeOffice ?? []" :key="`${span.start}-${span.end}`" class="flex items-center gap-1 text-gray-600">
              <UIcon v-if="!span.away" name="i-lucide-house" class="shrink-0" />{{ plannedSpanLine(span) }}
            </div>
            <div v-for="record in recordsByDate.get(date) ?? []" :key="record.id">
              {{ formatSpan(record) }} <span v-if="recordMarker(record)" class="text-amber-700">({{ recordMarker(record) }})</span> <TimeOfflineMarks :record="record" />
            </div>
          </td>
          <td class="px-3 py-1.5 text-right font-semibold">{{ formatDuration(recordedOf(date)!.recordedMinutes) }}</td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
