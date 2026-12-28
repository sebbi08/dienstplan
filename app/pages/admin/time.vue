<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'
import { parseIsoDate, todayIso } from '#shared/domain/dates'
import { formatDuration, formatSignedDuration, formatTime } from '#shared/domain/time'
import type {
  CodeDto, EmployeeListItemDto, OfflineStampHintDto, OpenRecordDto, TimeDayDto, TimePageDto, TimeRecordDto,
} from '#shared/types/api'
import type { SickLeaveTarget } from '~/components/sick/SickLeaveModal.vue'
import { de } from '~/locales/de'
import { formatDate, formatDateTime, formatDayShort } from '~/utils/format'
import { isCompactTimeDay } from '~/utils/dayCards'
import { fullDayLine, plannedSpanLine } from '~/utils/homeOffice'
import { offlineHintText } from '~/utils/offlineHints'
import { DEVIATION_MINUTES, markedRecords, shownDifference as difference } from '~/utils/timeSheet'
import { warningText } from '~/utils/warnings'

const route = useRoute()
const router = useRouter()
const todayDate = todayIso()
const today = parseIsoDate(todayDate)
const year = ref(Number(route.query.year) || today.year)
const month = ref(Number(route.query.month) || today.month)
const employeeId = ref<number | null>(Number(route.query.employee) || null)
const focusDate = ref(typeof route.query.date === 'string' ? route.query.date : null)

const { data: employees } = await useFetch<EmployeeListItemDto[]>('/api/employees')
if (employeeId.value === null) employeeId.value = employees.value?.[0]?.id ?? null
const { data: openRecords, refresh: refreshOpen } = await useFetch<OpenRecordDto[]>('/api/time-records/open')
const { data: offlineHints, refresh: refreshHints } = await useFetch<OfflineStampHintDto[]>('/api/time-records/offline-stamps')
const { data, refresh } = await useFetch<TimePageDto>('/api/time-records', {
  query: { employeeId, year, month, summary: 1 }, immediate: employeeId.value !== null, watch: [employeeId, year, month],
})
const run = useAction(async () => {
  await refresh()
  await refreshOpen()
  await refreshHints()
})
const confirm = useConfirm()
const { can } = useCan()

watch([employeeId, year, month], () => router.replace({ query: { employee: employeeId.value ?? undefined, year: year.value, month: month.value } }))

/** „20:00–20:30“ of a home-office entry (read-only on this page). */

const names = computed(() => new Map((employees.value ?? []).map(employee => [employee.id, employee.name])))
const expanded = ref(new Set<string>())

function toggleProtocol(date: string) {
  const next = new Set(expanded.value)
  if (next.has(date)) next.delete(date)
  else next.add(date)
  expanded.value = next
}

const modal = reactive<{ open: boolean; date: string; record: TimeRecordDto | null }>({ open: false, date: '', record: null })
const modalTitle = computed(() => `${modal.record ? de.common.edit : de.time.addRecord} · ${formatDate(modal.date || todayIso())}`)
function addRecord(day: TimeDayDto) {
  Object.assign(modal, { open: true, date: day.date, record: null })
}
function editRecord(day: TimeDayDto, record: TimeRecordDto) {
  Object.assign(modal, { open: true, date: day.date, record })
}
/** The dialog stays open until saving succeeded, so a rejected entry (overlap, future) keeps the typed times. */
async function onSubmit(value: { start: number; end: number }) {
  const record = modal.record
  const shownEmployee = data.value?.employee.id
  let saved = false
  if (record) saved = await run(() => $fetch<unknown>(`/api/time-records/${record.id}`, { method: 'PUT', body: value }), de.common.saved)
  else if (shownEmployee !== undefined) {
    const body = { employeeId: shownEmployee, date: modal.date, ...value }
    saved = await run(() => $fetch<unknown>('/api/time-records', { method: 'POST', body }), de.common.saved)
  }
  if (saved) modal.open = false
}
/** Free-text reason of the day for the admin; saved when the field is left (empty = removed). */
function saveNote(day: TimeDayDto, note: string) {
  const shownEmployee = data.value?.employee.id
  if (shownEmployee === undefined || note.trim() === day.note) return
  run(() => $fetch<unknown>('/api/time-records/notes', { method: 'PUT', body: { employeeId: shownEmployee, date: day.date, note } }), de.common.saved)
}
async function removeRecord(record: TimeRecordDto) {
  if (await confirm(de.time.deleteConfirm)) run(() => $fetch<unknown>(`/api/time-records/${record.id}`, { method: 'DELETE' }), de.common.deleted)
}

/** Absences are plan entries: they replace the day in the plan (shown there as unreleased change). */
async function setAbsence(day: TimeDayDto, code: CodeDto | null) {
  // Employee of the displayed table, not the select (which may already show the next person while loading);
  // read before the confirmations so data arriving meanwhile cannot redirect the write.
  const shownEmployee = data.value?.employee.id
  if (shownEmployee === undefined) return
  if (!code && !await confirm(de.time.removeAbsenceConfirm)) return
  if (code && day.otherEntries && !await confirm(de.time.replaceConfirm, { confirmLabel: code.label, danger: false })) return
  const cells = [{ employeeId: shownEmployee, date: day.date }]
  const body = code ? { cells, mode: 'replace', entry: { kind: 'code', codeId: code.id } } : { cells, mode: 'clear', entry: null }
  run(() => $fetch<unknown>('/api/entries', { method: 'POST', body }), de.common.saved)
}

/** "Im Dienst erkrankt": the duty stays, its planned time is credited; set, changed and removed in one dialog. */
const sickLeave = reactive<{ open: boolean; target: SickLeaveTarget | null }>({ open: false, target: null })
function openSickLeave(day: TimeDayDto) {
  // Employee of the displayed table, as for absences.
  const shown = data.value?.employee
  if (!shown) return
  Object.assign(sickLeave, { open: true, target: { employeeId: shown.id, name: shown.name, date: day.date, mark: day.sickLeave } })
}
/** Only a day with a duty, today or earlier, can be marked (a marked day can always be opened). */
// „Im Dienst erkrankt“ only with the sick days right (the server sends nobody else the marker).
const canMarkSick = (day: TimeDayDto) => can('employees.sickness') && (day.sickLeave !== null || (day.plannedDuty && day.date <= todayDate))

/** One compact menu per day instead of four buttons, so rows stay short on narrow screens. */
function absenceItems(day: TimeDayDto): DropdownMenuItem[][] {
  const codes = (data.value?.absenceCodes ?? []).map(code => ({ label: code.label, onSelect: () => setAbsence(day, code) }))
  const groups: DropdownMenuItem[][] = [codes]
  if (canMarkSick(day)) groups.push([{ label: de.sickLeave.action, icon: 'i-lucide-thermometer', onSelect: () => openSickLeave(day) }])
  if (day.absence) groups.push([{ label: de.time.removeAbsence, icon: 'i-lucide-x', color: 'error', onSelect: () => setAbsence(day, null) }])
  return groups
}

// Scroll to the focused day (deep link, "Offene Zeiträume") once its row has rendered – only then, not after every save.
const scrollPending = ref(focusDate.value !== null)
async function scrollToFocus() {
  if (!scrollPending.value || !focusDate.value) return
  await nextTick()
  // The table row on wide screens, the day card on phones: whichever is shown.
  const row = [`day-${focusDate.value}`, `card-${focusDate.value}`]
    .map(id => document.getElementById(id))
    .find(element => element && element.offsetParent !== null)
  if (!row) return
  scrollPending.value = false
  row.scrollIntoView({ block: 'center' })
}
watch(data, scrollToFocus, { flush: 'post' })
onMounted(scrollToFocus)

/** „Geprüft“: the offline stamp leaves the review list (and the reminders). */
function checkHint(hint: OfflineStampHintDto) {
  run(() => $fetch<{ ok: boolean }>(`/api/time-records/offline-stamps/${hint.id}/checked`, { method: 'POST' }), de.common.saved)
}

function openJump(record: Pick<OpenRecordDto, 'employeeId' | 'date'>) {
  const date = parseIsoDate(record.date)
  year.value = date.year
  month.value = date.month
  employeeId.value = record.employeeId
  focusDate.value = record.date
  scrollPending.value = true
  scrollToFocus()
}

function change(nextYear: number, nextMonth: number) {
  year.value = nextYear
  month.value = nextMonth
}
</script>

<template>
  <div class="max-w-5xl space-y-4">
    <div class="flex flex-wrap items-center gap-3">
      <span class="text-2xl font-semibold">{{ de.time.title }}</span>
      <HelpLink topic="time" />
      <MonthNav :year="year" :month="month" @change="change" />
      <select v-model="employeeId" class="h-8 min-w-0 max-w-full rounded-md border border-gray-300 bg-white px-2 text-sm" :aria-label="de.time.employee">
        <option v-for="employee in employees ?? []" :key="employee.id" :value="employee.id">{{ employee.name }}</option>
      </select>
      <UButton
        v-if="employeeId !== null" class="ml-auto" color="neutral" variant="outline" icon="i-lucide-printer" :label="de.time.print"
        :to="`/admin/print/time/${employeeId}/${year}/${month}`" target="_blank"
      />
    </div>

    <UAlert v-if="data && !data.trackingFrom" color="neutral" variant="soft" :title="de.time.disabled" />

    <!-- Hours and leave of the chosen person and month (the leave only for whoever may see the person's leave account). -->
    <TimeMonthSummary v-if="data" :summary="data.summary" :days="data.days" :today="todayDate" />

    <section class="rounded-lg bg-white p-3 ring-1 ring-gray-200">
      <h2 class="mb-2 font-semibold">{{ de.time.openRecords }}</h2>
      <p v-if="!openRecords?.length" class="text-sm text-gray-500">{{ de.time.noOpenRecords }}</p>
      <ul v-else class="space-y-1 text-sm">
        <li v-for="record in openRecords" :key="record.id">
          <button type="button" class="hover:underline" @click="openJump(record)">
            {{ formatDate(record.date) }} · {{ record.name }} · {{ formatTime(record.start) }}–…
          </button>
        </li>
      </ul>
    </section>

    <!-- Offline stamps of the tablet not taken over (wrong PIN, not fitting …): shown only while there are any. -->
    <section v-if="offlineHints?.length" class="rounded-lg bg-amber-50 p-3 ring-1 ring-amber-200">
      <h2 class="mb-1 font-semibold">{{ de.time.offlineHints }}</h2>
      <p class="mb-2 text-xs text-gray-600">{{ de.time.offlineHintsInfo }}</p>
      <ul class="space-y-1 text-sm">
        <li v-for="hint in offlineHints" :key="hint.id" class="flex flex-wrap items-center gap-2">
          <button type="button" class="text-left hover:underline" @click="openJump({ employeeId: hint.employeeId, date: hint.date })">
            {{ offlineHintText(hint) }}
          </button>
          <span class="text-xs text-gray-600">({{ de.time.offlineAction(hint.action) }})</span>
          <span v-if="hint.clockSkewMinutes !== null" class="text-xs text-orange-700">{{ de.time.clockSkew(hint.clockSkewMinutes) }}</span>
          <UButton size="xs" color="neutral" variant="outline" icon="i-lucide-check" :label="de.time.offlineChecked" @click="checkHint(hint)" />
        </li>
      </ul>
    </section>

    <!-- Phones: one card per day instead of the wide table; free days without anything stamped are one slim line. -->
    <div v-if="data" class="space-y-2 md:hidden">
      <template v-for="day in data.days" :key="day.date">
        <div
          v-if="isCompactTimeDay(day)" :id="`card-${day.date}`"
          class="flex items-center gap-2 rounded bg-gray-50 px-2 py-1 text-xs text-gray-500 ring-1 ring-gray-200"
          :class="focusDate === day.date ? 'ring-2 ring-sky-500' : ''"
        >
          <span class="whitespace-nowrap font-medium">{{ formatDayShort(day.date, day.weekday) }}</span>
          <span class="min-w-0 flex-1">{{ day.plan && day.plan !== '—' ? day.plan : de.time.free }}</span>
          <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-plus" :aria-label="de.time.addRecord" @click="addRecord(day)" />
          <UDropdownMenu :items="absenceItems(day)">
            <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-chevron-down" :aria-label="de.time.absence" />
          </UDropdownMenu>
        </div>
        <div
          v-else :id="`card-${day.date}`" class="space-y-1.5 rounded-lg p-2 text-sm ring-1 ring-gray-200"
          :class="[day.isWeekend ? 'bg-gray-50' : 'bg-white', focusDate === day.date ? 'ring-2 ring-sky-500' : '']"
        >
          <div class="flex items-baseline gap-2">
            <span class="whitespace-nowrap font-medium">{{ formatDayShort(day.date, day.weekday) }}</span>
            <span class="min-w-0 flex-1 text-xs text-gray-600">{{ day.plan }}</span>
            <span v-if="difference(day) !== null" class="whitespace-nowrap font-medium" :class="Math.abs(difference(day)!) > DEVIATION_MINUTES ? 'text-orange-600' : ''">
              {{ formatSignedDuration(difference(day)!) }}
            </span>
          </div>
          <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
            <div v-for="record in day.records" :key="record.id" class="flex items-center gap-1">
              <button type="button" class="hover:underline" @click="editRecord(day, record)">
                <TimeMarkedSpan :record="record" :late="markedRecords(day).lateId === record.id" :early="markedRecords(day).earlyId === record.id" />
              </button>
              <!-- No hover on a phone: who changed the record and when stands in the text. -->
              <span v-if="record.edited" class="text-xs text-amber-700">
                ({{ record.source === 'admin' ? de.time.edited : de.time.changed }}{{ record.editedAt ? ` · ${record.editedBy ?? ''} ${formatDateTime(record.editedAt)}` : '' }})
              </span>
              <TimeOfflineMarks :record="record" />
              <UButton size="xs" color="error" variant="ghost" icon="i-lucide-trash-2" :aria-label="de.common.delete" @click="removeRecord(record)" />
            </div>
            <span v-for="(span, index) in day.homeOffice" :key="`ho-${index}`" class="inline-flex items-center gap-1 text-xs text-gray-600">
              <UIcon v-if="!span.away" name="i-lucide-house" class="shrink-0" />{{ plannedSpanLine(span) }}
            </span>
            <span v-if="day.fullDay" class="inline-flex items-center gap-1 text-xs text-gray-600">
              <UIcon v-if="day.fullDay.homeOffice" name="i-lucide-house" class="shrink-0" />{{ fullDayLine(day.fullDay) }}
            </span>
            <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-plus" :label="de.time.addRecord" @click="addRecord(day)" />
            <span v-if="day.usesRecords" class="ml-auto text-xs text-gray-500">{{ de.time.recorded }} {{ formatDuration(day.recordedMinutes) }}</span>
            <!-- Today: the time worked so far (not yet in the hours account); an open record counts until now. -->
            <span v-else-if="day.todayRecorded" class="ml-auto text-xs text-gray-500">
              {{ de.time.recorded }} {{ formatDuration(day.todayRecorded.minutes) }}<template v-if="day.todayRecorded.open"> ({{ de.time.stillRunning }})</template>
            </span>
          </div>
          <div v-if="!day.usesRecords" class="text-xs text-gray-400">{{ day.todayRecorded ? de.time.todayNotInBalance : day.date >= todayDate ? de.time.todayPlanned : de.time.beforeStart }}</div>
          <div v-if="day.lateMinutes !== null" class="text-xs text-red-600">{{ de.time.lateBy(day.lateMinutes) }}</div>
          <div v-if="day.earlyMinutes !== null" class="text-xs text-blue-600">{{ de.time.earlyBy(day.earlyMinutes) }}</div>
          <div v-if="day.warnings.length" class="text-xs text-amber-700">
            <div v-for="(warning, index) in day.warnings" :key="index">{{ warningText(warning, names) }}</div>
          </div>
          <div v-if="day.planCounted && !day.sickLeave" class="text-xs text-gray-500">{{ de.time.planCounted }}</div>
          <!-- „Flexible Arbeitszeit“ on a free day, and a day stamped on Urlaub with „Urlaubstag zurückgeben“. -->
          <TimeVacationStampHint :day="day" :employee-id="data.employee.id" @done="refresh" />
          <button
            v-if="day.sickLeave" type="button"
            class="inline-flex items-start gap-1 rounded bg-rose-50 px-1.5 py-0.5 text-left text-xs text-rose-800 ring-1 ring-rose-200"
            @click="openSickLeave(day)"
          >
            <UIcon name="i-lucide-thermometer" class="mt-0.5 shrink-0" />
            <span>{{ de.sickLeave.badge(day.sickLeave.leftAt === null ? null : formatTime(day.sickLeave.leftAt)) }}</span>
          </button>
          <button v-if="day.changes.length" type="button" class="block text-xs text-gray-500 hover:underline" @click="toggleProtocol(day.date)">{{ de.time.protocol }} ({{ day.changes.length }})</button>
          <div v-if="expanded.has(day.date)" class="text-xs text-gray-600">
            <div v-for="(entry, index) in day.changes" :key="index">{{ formatDateTime(entry.at) }} · {{ entry.actor ?? '?' }}: {{ entry.before }} → {{ entry.after }}</div>
          </div>
          <div class="flex items-center gap-2">
            <UDropdownMenu :items="absenceItems(day)">
              <UButton size="xs" color="neutral" variant="soft" :label="de.time.absence" trailing-icon="i-lucide-chevron-down" />
            </UDropdownMenu>
            <input
              :key="`${data.employee.id}-${day.date}-${day.note}`" :value="day.note" maxlength="200" :aria-label="de.time.reason"
              :placeholder="de.time.reasonPlaceholder"
              class="min-w-0 flex-1 rounded border border-gray-200 bg-transparent px-1 py-0.5 text-xs focus:border-sky-500 focus:outline-none"
              @change="saveNote(day, ($event.target as HTMLInputElement).value)"
            >
          </div>
        </div>
      </template>
    </div>

    <table v-if="data" class="hidden w-full overflow-hidden rounded-lg md:table bg-white text-sm ring-1 ring-gray-200">
      <thead class="bg-gray-100 text-left text-xs text-gray-600">
        <tr>
          <th class="px-2 py-2">{{ de.plan.date }}</th><th class="px-2 py-2">{{ de.time.planned }}</th>
          <th class="px-2 py-2">{{ de.time.records }}</th><th class="px-2 py-2 text-right">{{ de.time.recorded }}</th>
          <th class="px-2 py-2 text-right">{{ de.time.difference }}</th><th class="px-2 py-2">{{ de.time.hints }}</th>
          <th class="min-w-40 px-2 py-2">{{ de.time.reason }}</th>
        </tr>
      </thead>
      <tbody>
        <template v-for="day in data.days" :key="day.date">
          <tr :id="`day-${day.date}`" class="border-t border-gray-100 align-top" :class="[day.isWeekend ? 'bg-gray-50 text-gray-500' : '', focusDate === day.date ? 'ring-2 ring-inset ring-sky-500' : '']">
            <td class="whitespace-nowrap px-2 py-1.5 font-medium">{{ formatDayShort(day.date, day.weekday) }}</td>
            <td class="px-2 py-1.5 text-xs">
              {{ day.plan }}
              <div class="mt-1">
                <UDropdownMenu :items="absenceItems(day)">
                  <UButton size="xs" color="neutral" variant="soft" :label="de.time.absence" trailing-icon="i-lucide-chevron-down" />
                </UDropdownMenu>
              </div>
            </td>
            <td class="px-2 py-1.5">
              <div v-for="record in day.records" :key="record.id" class="flex items-center gap-1">
                <button type="button" class="hover:underline" @click="editRecord(day, record)">
                  <TimeMarkedSpan :record="record" :late="markedRecords(day).lateId === record.id" :early="markedRecords(day).earlyId === record.id" />
                </button>
                <span v-if="record.edited" class="text-xs text-amber-700" :title="record.editedAt ? `${record.editedBy ?? ''} ${formatDateTime(record.editedAt)}` : undefined">({{ record.source === 'admin' ? de.time.edited : de.time.changed }})</span>
                <TimeOfflineMarks :record="record" />
                <UButton size="xs" color="error" variant="ghost" icon="i-lucide-trash-2" :aria-label="de.common.delete" @click="removeRecord(record)" />
              </div>
              <!-- Home office counts as stamped; it is changed in the plan, not here. -->
              <div v-for="(span, index) in day.homeOffice" :key="`ho-${index}`" class="flex items-center gap-1 text-xs text-gray-600">
                <UIcon v-if="!span.away" name="i-lucide-house" class="shrink-0" />{{ plannedSpanLine(span) }}
              </div>
              <!-- A whole Büro/home-office day counts its target instead of stamped times. -->
              <div v-if="day.fullDay" class="flex items-center gap-1 text-xs text-gray-600">
                <UIcon v-if="day.fullDay.homeOffice" name="i-lucide-house" class="shrink-0" />{{ fullDayLine(day.fullDay) }}
              </div>
              <div v-if="day.lateMinutes !== null" class="text-xs text-red-600">{{ de.time.lateBy(day.lateMinutes) }}</div>
              <div v-if="day.earlyMinutes !== null" class="text-xs text-blue-600">{{ de.time.earlyBy(day.earlyMinutes) }}</div>
              <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-plus" :label="de.time.addRecord" @click="addRecord(day)" />
              <button v-if="day.changes.length" type="button" class="block text-xs text-gray-500 hover:underline" @click="toggleProtocol(day.date)">{{ de.time.protocol }} ({{ day.changes.length }})</button>
            </td>
            <td class="px-2 py-1.5 text-right">
              <span v-if="day.usesRecords">{{ formatDuration(day.recordedMinutes) }}</span>
              <template v-else-if="day.todayRecorded">
                <span :title="de.time.todayNotInBalance">{{ formatDuration(day.todayRecorded.minutes) }}</span>
                <div v-if="day.todayRecorded.open" class="text-xs text-gray-500">{{ de.time.stillRunning }}</div>
              </template>
              <span v-else class="text-xs text-gray-400" :title="day.date >= todayDate ? de.time.todayPlanned : de.time.beforeStart">–</span>
            </td>
            <td class="px-2 py-1.5 text-right font-medium">
              <span v-if="difference(day) !== null" :class="Math.abs(difference(day)!) > DEVIATION_MINUTES ? 'text-orange-600' : ''">
                {{ formatSignedDuration(difference(day)!) }}
              </span>
            </td>
            <td class="px-2 py-1.5 text-xs text-amber-700">
              <div v-for="(warning, index) in day.warnings" :key="index">{{ warningText(warning, names) }}</div>
              <div v-if="day.planCounted && !day.sickLeave" class="text-gray-500">{{ de.time.planCounted }}</div>
              <TimeVacationStampHint :day="day" :employee-id="data.employee.id" @done="refresh" />
              <button
                v-if="day.sickLeave" type="button" :title="day.sickLeave.note ?? undefined"
                class="inline-flex items-start gap-1 rounded bg-rose-50 px-1.5 py-0.5 text-left text-rose-800 ring-1 ring-rose-200 hover:bg-rose-100"
                @click="openSickLeave(day)"
              >
                <UIcon name="i-lucide-thermometer" class="mt-0.5 shrink-0" />
                <span>{{ de.sickLeave.badge(day.sickLeave.leftAt === null ? null : formatTime(day.sickLeave.leftAt)) }}</span>
              </button>
            </td>
            <td class="px-2 py-1.5">
              <input
                :key="`${data.employee.id}-${day.date}-${day.note}`" :value="day.note" maxlength="200" :aria-label="de.time.reason"
                :placeholder="de.time.reasonPlaceholder"
                class="w-full rounded border border-transparent bg-transparent px-1 py-0.5 text-xs hover:border-gray-300 focus:border-sky-500 focus:outline-none"
                @change="saveNote(day, ($event.target as HTMLInputElement).value)"
              >
            </td>
          </tr>
          <tr v-if="expanded.has(day.date)" class="bg-gray-50 text-xs text-gray-600">
            <td />
            <td colspan="6" class="px-2 py-1.5">
              <div v-for="(entry, index) in day.changes" :key="index">{{ formatDateTime(entry.at) }} · {{ entry.actor ?? '?' }}: {{ entry.before }} → {{ entry.after }}</div>
            </td>
          </tr>
        </template>
      </tbody>
    </table>

    <section v-if="data?.trackingFrom" class="rounded-lg bg-white p-3 ring-1 ring-gray-200">
      <TimeMarksSummary :marks="data.marks" />
    </section>

    <TimeRecordModal v-model:open="modal.open" :title="modalTitle" :initial="modal.record" @submit="onSubmit" />
    <SickLeaveModal v-model:open="sickLeave.open" :target="sickLeave.target" @done="refresh" />
  </div>
</template>
