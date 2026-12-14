<script setup lang="ts">
import { daysInMonth, isWeekend, toIsoDate, weekday } from '#shared/domain/dates'
import { holidayIn, isHolidayIn } from '#shared/domain/holidays'
import type { CalendarEventDto, CalendarKind, CalendarRequestsDto, YearCalendarDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { REQUEST_CLASSES, requestCells, requestText } from '~/utils/calendarRequests'
import {
  type CalendarLabelItem, LANE_HEIGHT, PRINT_LANE_HEIGHT, calendarEventText, calendarEventTitle, calendarLanes, eventRowHeight, eventsInDays,
} from '~/utils/calendarLanes'
import { groupColorClasses } from '~/utils/groups'
import { personEventLines } from '~/utils/personEvents'
import { personEventDays } from '#shared/domain/calendarEvents'

/** One month of the year calendar: rows = employees, columns = days, coloured by absence; a last row marks appointments. */
/** `editable`: clicking emits dayClick (employee day), eventDayClick (day number in the header) or eventClick (appointment text). */
/**
 * With `counts` (the leave planners of „Kalender & Urlaub“) a row shows people on leave per day, purple above `limit`
 * (instead of the row of days above the limit). `noEvents`: no row of appointments (a planner without calendar.edit, who
 * gets none).
 */
/** `rowHeight` (print): fixed height of the employee rows in px, with names and day numbers sized to fit. */
/**
 * `requests` (year calendar, „Anträge zeigen“): open leave requests hatched and lighter on their days (with the text as
 * tooltip and label), and – without `counts` – a row marking the days above the limit with an icon and the number.
 */
/**
 * A Termin for „Bestimmte Personen“ shows as a yellow strip at the foot of its days in the row of each person it names
 * (only the people the server passed on: shownEmployeeIds), the tooltip naming it with its time. `editable`: the strip
 * opens it (eventClick). `openEvents` (Mein Kalender, read-only): a day with a strip and a Termin text emit eventClick
 * for a read-only view.
 */
const props = defineProps<{
  calendar: YearCalendarDto; month: number; editable?: boolean; counts?: Record<string, number>; limit?: number | null
  rowHeight?: number; requests?: CalendarRequestsDto | null; openEvents?: boolean; noEvents?: boolean
}>()
const emit = defineEmits<{
  dayClick: [employeeId: number, date: string]
  eventDayClick: [date: string]
  eventClick: [event: CalendarEventDto]
}>()

const KIND_CLASSES: Record<CalendarKind, string> = {
  sick: 'bg-red-500', maternity: 'bg-pink-400', absent: 'bg-stone-400', parental_leave: 'bg-violet-300', vacation: 'bg-green-500', overtime_off: 'bg-teal-500', special_leave: 'bg-lime-300', training: 'bg-sky-500', closed: 'bg-gray-400',
  requested: 'bg-[repeating-linear-gradient(45deg,var(--color-green-200)_0_3px,var(--color-green-400)_3px_6px)]',
}

const dates = computed(() => Array.from({ length: daysInMonth(props.calendar.year, props.month) },
  (_, index) => toIsoDate(props.calendar.year, props.month, index + 1)))
/** The appointments touching the month (also those over several days that began earlier or end later). */
const events = computed(() => eventsInDays(props.calendar.events, dates.value))
/** Written appointments, then the day's automatic events (read-only), in lanes; see calendarLanes. */
const eventLayout = computed(() => {
  const { labels, laneCount } = calendarLanes(dates.value, events.value, calendarEventText, props.calendar.autoEvents)
  return { labels, height: eventRowHeight(laneCount, !!props.rowHeight) }
})

/**
 * Print (`rowHeight` set): compact layout. Rows are `rowHeight` px as printed, i.e. the cell is 2 px lower because the
 * global print styles add 1 px padding above and below; names grow with the row (9–14 px). Inline styles, since the
 * print styles force line-height 1.25 on all table content. The screen keeps its classes.
 */
const nameStyle = computed(() => (props.rowHeight
  ? { height: `${props.rowHeight - 2}px`, fontSize: `${Math.min(14, Math.max(9, props.rowHeight - 3))}px`, lineHeight: 1 }
  : undefined))
/** The name inside its cell (print): the cell's line height, which the print styles would set to 1.25 for the span. */
const nameLineStyle = computed(() => (props.rowHeight ? { lineHeight: 1 } : undefined))
const dayStyle = computed(() => (props.rowHeight ? { height: `${props.rowHeight - 2}px` } : undefined))
const weekdayStyle = computed(() => (props.rowHeight ? { fontSize: '8px', lineHeight: 1 } : undefined))
const dayNumberStyle = computed(() => (props.rowHeight ? { fontSize: '11px', lineHeight: 1 } : undefined))
const eventsLabelStyle = computed(() => (props.rowHeight ? { fontSize: '10px', lineHeight: 1 } : undefined))
const laneHeight = computed(() => (props.rowHeight ? PRINT_LANE_HEIGHT : LANE_HEIGHT))
function labelStyle(label: { start: number; width: number; lane: number; days: number }) {
  // An appointment over several days fills all its days (its bar), a longer text may run on to `width`.
  const place = {
    left: percent(label.start), maxWidth: percent(label.width), top: `${label.lane * laneHeight.value + (props.rowHeight ? 1 : 2)}px`,
    ...(label.days > 1 ? { minWidth: percent(label.days) } : {}),
  }
  return props.rowHeight ? { ...place, fontSize: '10px', lineHeight: `${PRINT_LANE_HEIGHT}px` } : place
}
function onLabelClick(item: CalendarLabelItem) {
  if ((props.editable || props.openEvents) && item.kind === 'event') emit('eventClick', item.event)
}

/** The Termine for persons per person and day of the month (the yellow strips). */
const personDays = computed(() => personEventDays(events.value, dates.value))
const personEventsOn = (employeeId: number, date: string) => personDays.value.get(employeeId)?.get(date)
const personEventText = (employeeId: number, date: string) => personEventLines(personEventsOn(employeeId, date) ?? []).join('\n')
/** A click on a person's day: the picker (editable), or the day's first Termin of the person (openEvents). */
function onDayClick(employeeId: number, date: string) {
  if (props.editable) emit('dayClick', employeeId, date)
  else if (props.openEvents) {
    const first = personEventsOn(employeeId, date)?.[0]
    if (first) emit('eventClick', first)
  }
}
/**
 * The first column (month name, names, the labels of the rows below) stays at the left while the month scrolls sideways
 * (phone and computer; the page's wrapper around the months is the scroll container), above the day cells and with an
 * opaque background (white, or the name's group colour), like the Dienstplan's date column. In a table with collapsed
 * borders a sticky cell's background leaves out its borders, so a layer behind its content, a little larger than the
 * cell, with its background and border closes the gaps. Not in print (the printout never scrolls).
 */
const STICKY_COLUMN = 'sticky left-0 z-10 print:static before:pointer-events-none before:absolute before:-inset-px before:-z-10 '
  + 'before:border before:border-gray-300 before:bg-inherit print:before:hidden'
const percent = (days: number) => `${(days / dates.value.length) * 100}%`
const onHoliday = (date: string) => isHolidayIn(date, props.calendar.holidays)
const isOff = (date: string) => isWeekend(date) || onHoliday(date)

/** Days off of part-time staff look like weekends. */
const freeDays = computed(() => new Map(Object.entries(props.calendar.freeDays).map(([id, dates]) => [Number(id), new Set(dates)])))

/** Name of the public holiday on that date, if any (holidays are computed, not entered). */
function holidayName(date: string): string | undefined {
  const key = holidayIn(date, props.calendar.holidays)
  return key ? de.holidays[key] : undefined
}

/** The open requests per person and day (only while shown). */
const requestsByCell = computed(() => requestCells(props.requests?.requests ?? []))
const requestOn = (employeeId: number, date: string) => requestsByCell.value.get(employeeId)?.get(date)

/**
 * The days of the month above the limit with their number (planned leave and open requests); none without requests, and
 * none with the counts (their row marks them).
 */
const overLimitDays = computed(() => (props.requests && !props.counts ? dates.value.filter(date => props.requests!.overLimit[date] !== undefined) : []))

function cellClass(employeeId: number, date: string): string {
  const kind = props.calendar.days[employeeId]?.[date]
  if (kind) return KIND_CLASSES[kind]
  const request = requestOn(employeeId, date)
  if (request) return REQUEST_CLASSES[request.kind]
  if (onHoliday(date)) return KIND_CLASSES.closed
  return isWeekend(date) || freeDays.value.get(employeeId)?.has(date) ? 'bg-gray-100' : ''
}

function cellTitle(employeeId: number, name: string, date: string): string | undefined {
  const kind = props.calendar.days[employeeId]?.[date]
  const request = requestOn(employeeId, date)
  const requested = request ? requestText(request) : undefined
  const own = personEventText(employeeId, date)
  const lines = kind
    ? [`${name}: ${de.calendar.kinds[kind]}`, requested]
    : requested ? [`${name}: ${requested}`] : [own ? name : undefined, holidayName(date)]
  if (own) lines.push(own, props.openEvents ? de.calendar.personEventOpenHint : undefined)
  return lines.filter(Boolean).join('\n') || undefined
}

function overLimitText(date: string): string {
  return de.calendar.overLimit(props.requests?.overLimit[date] ?? 0, props.requests?.maxConcurrent ?? 0)
}

function headerTitle(date: string): string | undefined {
  return [holidayName(date), props.editable ? de.calendar.addEventHint : undefined].filter(Boolean).join('\n') || undefined
}
</script>

<template>
  <table class="w-full table-fixed border-collapse text-[11px]" style="print-color-adjust: exact; -webkit-print-color-adjust: exact">
    <colgroup>
      <col class="w-24">
      <col v-for="date in dates" :key="date">
      <col v-for="n in 31 - dates.length" :key="`pad-${n}`">
    </colgroup>
    <thead>
      <tr>
        <th :class="STICKY_COLUMN" class="border border-gray-300 bg-gray-50 px-1 py-0.5 text-left text-xs">{{ de.months[month - 1] }}</th>
        <th
          v-for="date in dates" :key="date" class="border border-gray-300 px-0 py-0.5 text-center"
          :class="[
            onHoliday(date) ? 'bg-gray-400 font-semibold text-white' : isWeekend(date) ? 'bg-gray-100 font-normal text-gray-500' : 'bg-gray-50 font-normal',
            editable ? 'cursor-pointer hover:bg-yellow-200' : '',
          ]"
          :title="headerTitle(date)"
          @click="editable && emit('eventDayClick', date)"
        >
          <div class="text-[9px] leading-none opacity-75" :style="weekdayStyle">{{ de.weekdaysShort[weekday(date)] }}</div>
          <div :style="dayNumberStyle">{{ Number(date.slice(8)) }}</div>
        </th>
        <th v-for="n in 31 - dates.length" :key="`pad-${n}`" class="border-0" />
      </tr>
    </thead>
    <tbody>
      <tr v-for="employee in calendar.employees" :key="employee.id">
        <td
          class="border border-gray-300 px-1" :class="[STICKY_COLUMN, employee.color ? groupColorClasses[employee.color] : 'bg-white', rowHeight ? 'py-0' : 'py-0.5']"
          :style="nameStyle" :title="employee.name"
        >
          <!--
            Cut off inside, so the cell itself does not clip the layer that covers its borders. In print the span needs the
            cell's line height inline too: the print styles give every element of a table 1.25 (taller rows, a month
            spilling onto the next page).
          -->
          <span class="block truncate" :style="nameLineStyle">{{ employee.name }}</span>
        </td>
        <td
          v-for="date in dates" :key="date" class="relative border border-gray-300 p-0" :style="dayStyle"
          :class="[
            cellClass(employee.id, date), rowHeight ? '' : 'h-5',
            editable || (openEvents && personEventsOn(employee.id, date)) ? 'cursor-pointer hover:outline-2 hover:-outline-offset-2 hover:outline-sky-500' : '',
          ]"
          :title="cellTitle(employee.id, employee.name, date)"
          @click="onDayClick(employee.id, date)"
        >
          <!-- Hatching plus text: screen readers read „beantragt: …“, not only a colour. -->
          <span v-if="requestOn(employee.id, date)" class="sr-only">{{ cellTitle(employee.id, employee.name, date) }}</span>
          <!--
            A Termin of the person: a yellow strip at the foot of the day (the managers open it with a click). On a touch
            screen (pointer: coarse, no hover) it is half the day tall, so a finger hits it; the upper half opens the picker.
          -->
          <template v-if="personEventsOn(employee.id, date)">
            <button
              v-if="editable" type="button"
              class="absolute inset-x-0 bottom-0 h-1.5 cursor-pointer bg-yellow-400 ring-1 ring-yellow-600 ring-inset hover:h-2.5 hover:bg-yellow-500 pointer-coarse:h-2.5"
              :title="`${personEventText(employee.id, date)}\n${de.calendar.editEventHint}`" :aria-label="personEventText(employee.id, date)"
              @click.stop="emit('eventClick', personEventsOn(employee.id, date)![0]!)"
            />
            <span
              v-else class="pointer-events-none absolute inset-x-0 bottom-0 bg-yellow-400 ring-1 ring-yellow-600 ring-inset"
              :class="rowHeight ? 'h-[3px]' : 'h-1.5'"
            ><span class="sr-only">{{ personEventText(employee.id, date) }}</span></span>
          </template>
        </td>
        <td v-for="n in 31 - dates.length" :key="`pad-${n}`" class="border-0" />
      </tr>
      <tr v-if="overLimitDays.length">
        <td :class="STICKY_COLUMN" class="border border-gray-300 bg-gray-50 px-1 py-0.5 font-medium">{{ de.calendar.overLimitRow }}</td>
        <td
          v-for="date in dates" :key="date" class="border border-gray-300 p-0 text-center"
          :class="requests?.overLimit[date] !== undefined ? 'bg-purple-600 font-semibold text-white' : isOff(date) ? 'bg-gray-100' : ''"
          :title="requests?.overLimit[date] !== undefined ? overLimitText(date) : undefined"
        >
          <template v-if="requests?.overLimit[date] !== undefined">
            <UIcon name="i-lucide-triangle-alert" class="size-2.5 align-[-1px]" aria-hidden="true" />{{ requests.overLimit[date] }}
            <span class="sr-only">{{ overLimitText(date) }}</span>
          </template>
        </td>
        <td v-for="n in 31 - dates.length" :key="`pad-${n}`" class="border-0" />
      </tr>
      <tr v-if="counts">
        <td :class="STICKY_COLUMN" class="border border-gray-300 bg-gray-50 px-1 py-0.5 font-medium">{{ de.leavePlanning.countRow }}</td>
        <td
          v-for="date in dates" :key="date" class="border border-gray-300 p-0 text-center"
          :class="limit != null && (counts[date] ?? 0) > limit ? 'bg-purple-600 font-semibold text-white' : isOff(date) ? 'bg-gray-100' : ''"
          :title="limit != null && (counts[date] ?? 0) > limit ? de.leavePlanning.overLimit(counts[date] ?? 0, limit) : undefined"
        >
          {{ counts[date] || '' }}
        </td>
        <td v-for="n in 31 - dates.length" :key="`pad-${n}`" class="border-0" />
      </tr>
      <tr v-if="!noEvents">
        <td :class="STICKY_COLUMN" class="border border-gray-300 bg-gray-50 px-1 py-0.5 font-medium" :style="eventsLabelStyle">{{ de.calendar.events }}</td>
        <td :colspan="dates.length" class="relative border border-gray-300 p-0" :style="{ height: `${eventLayout.height}px` }">
          <!-- day grid behind the texts (same columns and shading as the rows above) -->
          <div
            v-for="(date, index) in dates" :key="date" class="absolute inset-y-0 border-r border-gray-300 last:border-r-0"
            :class="isOff(date) ? 'bg-gray-100' : ''" :style="{ left: percent(index), width: percent(1) }"
          />
          <template v-for="label in eventLayout.labels" :key="label.key">
            <div
              v-if="label.item.kind === 'event'"
              class="absolute truncate rounded-sm bg-yellow-300 px-0.5 leading-[14px]" :class="editable || openEvents ? 'cursor-pointer hover:bg-yellow-400' : ''"
              :title="[calendarEventTitle(label.item.event), editable ? de.calendar.editEventHint : ''].filter(Boolean).join('\n')"
              :style="labelStyle(label)"
              @click="onLabelClick(label.item)"
            >
              {{ label.text }}
            </div>
            <!-- Automatic events: read-only, grey italic with a small icon, never clickable. -->
            <div
              v-else
              class="absolute truncate rounded-sm bg-white px-0.5 italic leading-[14px] text-gray-600 ring-1 ring-inset ring-gray-300"
              :title="`${label.text}\n${de.plan.autoEventsHint}`"
              :style="labelStyle(label)"
            >
              <UIcon name="i-lucide-sparkles" class="mr-0.5 size-2.5 align-[-1px]" aria-hidden="true" />{{ label.text }}
            </div>
          </template>
        </td>
        <td v-for="n in 31 - dates.length" :key="`pad-${n}`" class="border-0" />
      </tr>
    </tbody>
  </table>
</template>
