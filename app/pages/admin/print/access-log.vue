<script setup lang="ts">
import { ACCESS_ACTION_LABELS, ACCESS_DEVICE_LABELS, ACCESS_SUBJECT_LABELS } from '#shared/domain/accessLog'
import { todayIso } from '#shared/domain/dates'
import type { AccessLogEntryDto, AccessLogPageDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { errorMessage } from '~/utils/errors'
import { formatDate, formatDateTime } from '~/utils/format'

/**
 * Mehr → Zugriffsprotokoll → „Drucken“: the whole filtered view (the filters come in the address, as the page sends
 * them), A4 landscape. The server answers it with `print=1` and logs the printout itself. Only „Jetzt drucken“: a PDF
 * rendered by the server would not carry the filters.
 */
definePageMeta({ layout: false })
const t = de.accessLog
const route = useRoute()
const filters = computed(() => Object.fromEntries(
  ['from', 'to', 'actor', 'subject', 'group', 'facilityId']
    .map(key => [key, route.query[key]])
    .filter((pair): pair is [string, string] => typeof pair[1] === 'string' && pair[1] !== ''),
))
const { data, error } = await useFetch<AccessLogPageDto>('/api/access-log', { query: computed(() => ({ ...filters.value, print: '1' })) })
useHead({
  title: t.title,
  style: [{ innerHTML: '@page { size: A4 landscape !important; margin: 12mm !important; }' }],
})
function printNow() {
  window.print()
}
const subjectOf = (entry: AccessLogEntryDto) => {
  const kind = ACCESS_SUBJECT_LABELS[entry.subjectKind]
  return kind && entry.subjectLabel ? `${kind}: ${entry.subjectLabel}` : entry.subjectLabel
}
</script>

<template>
  <div class="mx-auto max-w-6xl bg-white p-6 text-gray-900 print:max-w-none print:p-0">
    <p v-if="error" class="text-red-700">{{ errorMessage(error) }}</p>
    <template v-else-if="data">
      <div class="mb-3 flex flex-wrap items-baseline gap-3">
        <h1 class="text-2xl font-semibold">{{ t.title }}</h1>
        <span class="text-sm text-gray-600">{{ t.period(formatDate(data.from), formatDate(data.to)) }} · {{ t.count(data.total) }}</span>
        <UButton class="print:hidden" color="neutral" variant="outline" icon="i-lucide-printer" :label="t.printNow" @click="printNow" />
      </div>
      <p v-if="data.total > data.entries.length" class="mb-2 text-xs text-orange-700">{{ t.truncated(data.entries.length, data.total) }}</p>
      <p v-if="!data.entries.length" class="text-sm text-gray-500">{{ t.empty }}</p>
      <table v-else class="w-full border-collapse text-left text-xs">
        <thead>
          <tr class="border-b border-gray-400">
            <th class="py-1 pr-2 font-semibold">{{ t.columns.at }}</th>
            <th class="py-1 pr-2 font-semibold">{{ t.columns.actor }}</th>
            <th class="py-1 pr-2 font-semibold">{{ t.columns.action }}</th>
            <th class="py-1 pr-2 font-semibold">{{ t.columns.subject }}</th>
            <th class="py-1 font-semibold">{{ t.columns.detail }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="entry in data.entries" :key="entry.id" class="break-inside-avoid border-b border-gray-200 align-top">
            <td class="whitespace-nowrap py-1 pr-2">{{ formatDateTime(entry.at) }}</td>
            <td class="py-1 pr-2">
              {{ entry.actorName }} ({{ ACCESS_DEVICE_LABELS[entry.device] }}<template v-if="entry.facilityName">, {{ entry.facilityName }}</template>)
            </td>
            <td class="py-1 pr-2">{{ ACCESS_ACTION_LABELS[entry.action] }}</td>
            <td class="py-1 pr-2">{{ subjectOf(entry) }}</td>
            <td class="py-1">{{ entry.detail }}</td>
          </tr>
        </tbody>
      </table>
      <p class="mt-3 text-xs text-gray-500">{{ t.printedOn(formatDate(todayIso())) }}</p>
    </template>
  </div>
</template>
