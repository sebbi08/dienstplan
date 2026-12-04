<script setup lang="ts">
import { cellFillColor, shownCellEntries } from '#shared/domain/cells'
import { formatDuration } from '#shared/domain/time'
import type { MyPlanDayDto, RecordedDayDto, TimeRecordDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { releasedChangeText } from '~/utils/changes'
import { cellFillClasses } from '~/utils/colors'
import { isCompactMyPlanDay } from '~/utils/dayCards'
import { formatDayShort, formatSpan } from '~/utils/format'
import { plannedSpanLine } from '~/utils/homeOffice'
import { leaveHintText } from '~/utils/myPlanDays'

/**
 * One day of „Mein Dienstplan“ on a phone: a card with the duties, the stamped times and the day's texts, or one slim
 * line for a day with nothing on it (isCompactMyPlanDay). `label` names it („Heute“, „Morgen“); `today` keeps the card
 * and highlights it, the slot (the stamping) sits between the duties and today's times. An own leave request shows as a
 * hint („Urlaub beantragt“ …), the plan itself stays as released.
 */
const props = defineProps<{
  day: MyPlanDayDto
  records: TimeRecordDto[]
  recorded?: RecordedDayDto
  timeEnabled: boolean
  label?: string
  today?: boolean
}>()

const recordCount = computed(() => props.records.length + (props.recorded?.homeOffice.length ?? 0))
const compact = computed(() => !props.today && isCompactMyPlanDay(props.day, props.timeEnabled ? recordCount.value : 0))
/** The facilities the day's help-out duties are in ("Aushilfe in …"), once each. */
const helpFacilityNames = computed(() => [...new Set(props.day.entries.flatMap(entry => entry.helpFacilityName ?? []))])
const fillClass = computed(() => {
  const fill = cellFillColor(props.day.entries)
  return fill ? cellFillClasses[fill] : ''
})
/** A public holiday, or a closure that frees the person (not one that is a working day for them, closureWorkday). */
const closedDay = computed(() => !!props.day.holidayKey || (!!props.day.closureLabel && !props.day.closureWorkday))
/** The closure's name, with „für dich ein Arbeitstag“ when it does not free the person. */
const closureText = computed(() => (props.day.closureWorkday
  ? `${props.day.closureLabel} – ${de.closureOnlyLeave.myPlanWorkday}`
  : props.day.closureLabel ?? ''))
const cardClass = computed(() => {
  if (props.today) return 'bg-sky-50 ring-2 ring-sky-500'
  const ring = 'ring-1 ring-gray-200'
  if (props.day.changes.length > 0) return `bg-orange-50 border-l-4 border-orange-400 ${ring}`
  if (closedDay.value) return `bg-blue-50 ${ring}`
  return props.day.isWeekend ? `bg-gray-50 text-gray-500 ${ring}` : `bg-white ${ring}`
})
/** admin-created records are "nachgetragen", other admin-changed ones "geändert". */
const recordMarker = (record: TimeRecordDto) => (record.source === 'admin' ? de.time.edited : record.edited ? de.time.changed : null)
</script>

<template>
  <div
    v-if="compact"
    class="flex items-center gap-2 rounded px-2 py-1 text-xs text-gray-500 ring-1 ring-gray-200"
    :class="closedDay ? 'bg-blue-50' : 'bg-gray-50'"
  >
    <span v-if="label" class="whitespace-nowrap font-semibold text-gray-700">{{ label }}</span>
    <span class="whitespace-nowrap font-medium">{{ formatDayShort(day.date, day.weekday) }}</span>
    <span v-if="day.holidayKey" class="truncate text-blue-700">{{ de.holidays[day.holidayKey] }}</span>
    <span v-else-if="day.closureLabel" class="truncate text-blue-700">{{ closureText }}</span>
    <span v-if="day.parentalLeave" class="truncate text-gray-600">{{ de.parentalLeave.planLabel }}</span>
    <span v-if="day.longAbsence" class="truncate text-gray-600">{{ de.longAbsence.myPlanLabel }}</span>
  </div>
  <section v-else class="space-y-1 rounded-lg p-2 text-sm" :class="cardClass" :title="releasedChangeText(day.changes)">
    <div class="flex flex-wrap items-baseline gap-x-2">
      <span v-if="label" class="font-semibold" :class="today ? 'text-sky-800' : ''">{{ label }}</span>
      <span class="font-medium">{{ formatDayShort(day.date, day.weekday) }}</span>
      <span v-if="day.holidayKey" class="text-xs text-blue-700">{{ de.holidays[day.holidayKey] }}</span>
      <span v-else-if="day.closureLabel" class="text-xs text-blue-700">{{ closureText }}</span>
      <span v-if="day.parentalLeave" class="text-xs text-gray-600">{{ de.parentalLeave.planLabel }}</span>
      <span v-if="day.longAbsence" class="text-xs text-gray-600">{{ de.longAbsence.myPlanLabel }}</span>
    </div>
    <p v-if="day.leaveHint" class="inline-flex items-center gap-1 rounded bg-emerald-50 px-1.5 py-0.5 text-xs font-medium text-emerald-800 ring-1 ring-emerald-200">
      <UIcon name="i-lucide-plane" class="size-3.5 shrink-0" aria-hidden="true" />{{ leaveHintText(day.leaveHint) }}
    </p>
    <div v-if="day.entries.length || helpFacilityNames.length" class="flex flex-wrap items-center gap-1 rounded px-1 py-0.5" :class="fillClass">
      <PlanEntryChip v-for="entry in shownCellEntries(day.entries)" :key="entry.id" :entry="entry" :group-name="entry.groupName" />
      <span v-for="name in helpFacilityNames" :key="name" class="text-xs text-gray-600">{{ de.myPlan.helpOutIn(name) }}</span>
    </div>
    <p v-else-if="today" class="text-sm text-gray-600">{{ de.myPlan.noDutyToday }}</p>
    <slot />
    <div v-if="timeEnabled && recorded" class="text-xs">
      <span v-for="span in recorded.homeOffice" :key="`${span.start}-${span.end}`" class="mr-2 inline-flex items-center gap-1 text-gray-600">
        <UIcon v-if="!span.away" name="i-lucide-house" class="shrink-0" />{{ plannedSpanLine(span) }}
      </span>
      <span v-for="record in records" :key="record.id" class="mr-2 inline-block">
        {{ formatSpan(record) }} <span v-if="recordMarker(record)" class="text-amber-700">({{ recordMarker(record) }})</span> <TimeOfflineMarks :record="record" />
      </span>
      <span class="font-semibold">{{ de.time.recorded }}: {{ formatDuration(recorded.recordedMinutes) }}</span>
    </div>
    <!-- In the plan's order: Info 1 with the appointments and automatic events under it, then Info 2. -->
    <div v-if="day.info1" class="text-xs break-words">{{ day.info1 }}</div>
    <PlanDayEvents :events="day.events" :date="day.date" />
    <PlanAutoEvents :events="day.autoEvents" />
    <div v-if="day.info2" class="text-xs break-words">{{ day.info2 }}</div>
  </section>
</template>
