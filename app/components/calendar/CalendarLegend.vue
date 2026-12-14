<script setup lang="ts">
import type { CalendarKind, YearCalendarDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { legendShowsKind, presentKinds } from '~/utils/calendarKinds'
import { REQUEST_CLASSES } from '~/utils/calendarRequests'

/** `planning`: the leave planning calendar (open wishes and a count row instead of appointments). */
/** `requests`: the year calendar shows open requests („beantragt“) and the days above the limit. */
/** `counts`: it has the row of people on leave per day (the leave planners), purple above the limit. */
/**
 * `days`: the calendar's days. „Mutterschutz / Beschäftigungsverbot“ and „abwesend“ are listed only when such a day
 * occurs (calendarKinds.ts), so a viewer without the right never sees the first line.
 */
/**
 * `personEvents`: some row carries the yellow strip of a Termin for persons (showsPersonEventLegend) – only then is
 * „Termin einer Person“ listed (the leave planning never shows Termine, so it never lists it).
 */
const props = defineProps<{ planning?: boolean; requests?: boolean; counts?: boolean; days?: YearCalendarDto['days'] | null; personEvents?: boolean }>()
const present = computed(() => presentKinds(props.days))

const COMMON = [
  { class: 'bg-red-500', label: de.calendar.kinds.sick },
  { class: 'bg-green-500', label: de.calendar.kinds.vacation },
  { class: 'bg-teal-500', label: de.calendar.kinds.overtime_off },
  { class: 'bg-lime-300', label: de.calendar.kinds.special_leave },
  { class: 'bg-sky-500', label: de.calendar.kinds.training },
  { class: 'bg-pink-400', label: de.calendar.kinds.maternity, kind: 'maternity' as CalendarKind },
  { class: 'bg-stone-400', label: de.calendar.kinds.absent, kind: 'absent' as CalendarKind },
  { class: 'bg-violet-300', label: de.calendar.kinds.parental_leave, kind: 'parental_leave' as CalendarKind },
  { class: 'bg-gray-400', label: de.calendar.kinds.closed },
  { class: 'bg-gray-100 ring-1 ring-gray-300', label: de.calendar.weekend },
]
const shown = (item: { kind?: CalendarKind }) => item.kind === undefined || legendShowsKind(item.kind, present.value)
const items = computed(() => (props.planning
  ? [
      COMMON[1]!,
      { class: 'bg-[repeating-linear-gradient(45deg,var(--color-green-200)_0_3px,var(--color-green-400)_3px_6px)]', label: de.calendar.kinds.requested },
      ...COMMON.filter((_, index) => index !== 1),
      { class: 'bg-purple-600', label: de.leavePlanning.overLimitLegend },
    ]
  : [
      ...COMMON,
      ...(props.requests
        ? [
            { class: REQUEST_CLASSES.vacation, label: de.calendar.requested },
            { class: REQUEST_CLASSES.overtime_off, label: de.calendar.requestedOvertimeOff },
            { class: REQUEST_CLASSES.training, label: de.calendar.requestedTraining },
            { class: 'bg-purple-600', label: de.calendar.overLimitLegend },
          ]
        : props.counts ? [{ class: 'bg-purple-600', label: de.leavePlanning.overLimitLegend }] : []),
      { class: 'bg-yellow-300', label: de.calendar.events },
      // A Termin of a person: the yellow strip at the foot of the day in the person's row.
      ...(props.personEvents
        ? [{ class: 'bg-white ring-1 ring-gray-300 shadow-[inset_0_-4px_0_var(--color-yellow-400)]', label: de.calendar.personEventLegend }]
        : []),
    ]).filter(shown))
</script>

<template>
  <div class="flex flex-wrap gap-x-4 gap-y-1 text-xs" style="print-color-adjust: exact; -webkit-print-color-adjust: exact">
    <span v-for="item in items" :key="item.label" class="inline-flex items-center gap-1">
      <span class="inline-block h-3 w-3 rounded-sm" :class="item.class" /> {{ item.label }}
    </span>
  </div>
</template>
