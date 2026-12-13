<script setup lang="ts">
import {
  ACCESS_ACTION_LABELS, ACCESS_DEVICE_LABELS, ACCESS_GROUP_LABELS, ACCESS_GROUPS, ACCESS_SUBJECT_LABELS, type AccessGroup,
} from '#shared/domain/accessLog'
import { addDays, todayIso } from '#shared/domain/dates'
import type { AccessLogEntryDto, AccessLogPageDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { errorMessage } from '~/utils/errors'
import { formatDate, formatDateTime } from '~/utils/format'

/**
 * Mehr → Zugriffsprotokoll (the Träger only; the server checks accessLog.view on every request): who opened, changed,
 * printed, exported or deleted which child record or personnel file, and the sign-ins and changes of access – across
 * every facility, newest first, a page at a time. Filters: Person (wer), betroffene Person, Zeitraum (default the last
 * 30 days), Art, Einrichtung. „Drucken“ and „Excel-Datei“ take the whole filtered view (the server logs both). Nothing
 * here changes or deletes an entry: there is no such route.
 */
const t = de.accessLog
useHead({ title: t.title })

const today = todayIso()
const defaults = () => ({ from: addDays(today, -29), to: today, actor: '', subject: '', group: 'all' as AccessGroup | 'all', facilityId: 0 })
const filter = reactive(defaults())
const page = ref(1)

const { data: facilities } = useFacilities()
const facilityItems = computed(() => [
  { label: t.allFacilities, value: 0 },
  ...(facilities.value?.facilities ?? []).map(facility => ({ label: facility.name, value: facility.id })),
])
const groupItems = computed(() => [
  { label: t.allGroups, value: 'all' },
  ...ACCESS_GROUPS.map(group => ({ label: ACCESS_GROUP_LABELS[group], value: group })),
])

/** The typed names count once the person stops typing (the server searches every keystroke otherwise). */
const actorText = ref('')
const subjectText = ref('')
let typing: ReturnType<typeof setTimeout> | undefined
watch([actorText, subjectText], () => {
  clearTimeout(typing)
  typing = setTimeout(() => {
    filter.actor = actorText.value.trim()
    filter.subject = subjectText.value.trim()
  }, 400)
})

/** The filter as the server reads it (empty parts left out). */
const query = computed(() => {
  const params: Record<string, string> = {}
  if (filter.from) params.from = filter.from
  if (filter.to) params.to = filter.to
  if (filter.actor) params.actor = filter.actor
  if (filter.subject) params.subject = filter.subject
  if (filter.group !== 'all') params.group = filter.group
  if (filter.facilityId) params.facilityId = String(filter.facilityId)
  return params
})
watch(query, () => {
  page.value = 1
})

const { data, error, pending } = await useFetch<AccessLogPageDto>('/api/access-log', {
  query: computed(() => ({ ...query.value, page: String(page.value) })),
})
const pages = computed(() => Math.max(1, Math.ceil((data.value?.total ?? 0) / (data.value?.pageSize ?? 1))))
const search = computed(() => new URLSearchParams(query.value).toString())
const printPath = computed(() => `/admin/print/access-log${search.value ? `?${search.value}` : ''}`)
const csvUrl = computed(() => `/api/access-log/csv${search.value ? `?${search.value}` : ''}`)

function reset() {
  Object.assign(filter, defaults())
  actorText.value = ''
  subjectText.value = ''
}

const subjectOf = (entry: AccessLogEntryDto) => {
  const kind = ACCESS_SUBJECT_LABELS[entry.subjectKind]
  return kind && entry.subjectLabel ? `${kind}: ${entry.subjectLabel}` : entry.subjectLabel
}
</script>

<template>
  <div class="max-w-6xl space-y-4">
    <div class="space-y-1">
      <h1 class="text-2xl font-semibold">{{ t.title }}</h1>
      <MoreHint :text="t.intro" :more="t.introMore" class="text-sm text-gray-600" />
    </div>

    <section class="grid gap-3 rounded-lg bg-white p-3 ring-1 ring-gray-200 sm:grid-cols-2 lg:grid-cols-3">
      <UFormField :label="t.actor">
        <UInput v-model="actorText" :placeholder="t.namePlaceholder" class="w-full" />
      </UFormField>
      <UFormField :label="t.subject">
        <UInput v-model="subjectText" :placeholder="t.namePlaceholder" class="w-full" />
      </UFormField>
      <UFormField :label="t.group">
        <USelect v-model="filter.group" :items="groupItems" class="w-full" />
      </UFormField>
      <UFormField :label="t.from">
        <DateTextInput v-model="filter.from" :label="t.from" class="w-full" />
      </UFormField>
      <UFormField :label="t.to">
        <DateTextInput v-model="filter.to" :label="t.to" class="w-full" />
      </UFormField>
      <UFormField v-if="facilityItems.length > 2" :label="t.facility">
        <USelect v-model="filter.facilityId" :items="facilityItems" class="w-full" />
      </UFormField>
      <div class="flex flex-wrap items-center gap-2 sm:col-span-2 lg:col-span-3">
        <UButton color="neutral" variant="ghost" icon="i-lucide-rotate-ccw" :label="t.reset" @click="reset" />
        <span class="flex-1" />
        <UButton color="neutral" variant="outline" icon="i-lucide-printer" :label="t.print" :to="printPath" target="_blank" />
        <UButton color="neutral" variant="outline" icon="i-lucide-file-spreadsheet" :label="t.csv" :to="csvUrl" external />
      </div>
      <p class="text-xs text-gray-500 sm:col-span-2 lg:col-span-3">{{ t.exportHint }}</p>
    </section>

    <p v-if="error" class="text-red-700">{{ errorMessage(error) }}</p>
    <template v-else-if="data">
      <p class="text-sm text-gray-600">
        {{ t.period(formatDate(data.from), formatDate(data.to)) }} · {{ t.count(data.total) }}
      </p>
      <p v-if="!data.entries.length" class="text-sm text-gray-500">{{ t.empty }}</p>
      <div v-else class="overflow-x-auto rounded-lg bg-white ring-1 ring-gray-200" :class="{ 'opacity-60': pending }">
        <table class="w-full text-left text-sm">
          <thead class="bg-gray-50 text-xs text-gray-600">
            <tr>
              <th class="px-3 py-2 font-medium">{{ t.columns.at }}</th>
              <th class="px-3 py-2 font-medium">{{ t.columns.actor }}</th>
              <th class="px-3 py-2 font-medium">{{ t.columns.action }}</th>
              <th class="px-3 py-2 font-medium">{{ t.columns.subject }}</th>
              <th class="px-3 py-2 font-medium">{{ t.columns.detail }}</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-gray-100">
            <tr v-for="entry in data.entries" :key="entry.id" class="align-top">
              <td class="whitespace-nowrap px-3 py-2">{{ formatDateTime(entry.at) }}</td>
              <td class="px-3 py-2">
                {{ entry.actorName }}
                <span class="block text-xs text-gray-500">
                  {{ ACCESS_DEVICE_LABELS[entry.device] }}<template v-if="entry.facilityName"> · {{ entry.facilityName }}</template>
                </span>
              </td>
              <td class="px-3 py-2">{{ ACCESS_ACTION_LABELS[entry.action] }}</td>
              <td class="px-3 py-2">{{ subjectOf(entry) }}</td>
              <td class="px-3 py-2 text-gray-600">{{ entry.detail }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-if="pages > 1" class="flex items-center gap-2 text-sm">
        <UButton color="neutral" variant="outline" icon="i-lucide-chevron-left" :label="t.previous" :disabled="page <= 1" @click="page--" />
        <span>{{ t.page(page, pages) }}</span>
        <UButton color="neutral" variant="outline" trailing-icon="i-lucide-chevron-right" :label="t.next" :disabled="page >= pages" @click="page++" />
      </div>
    </template>
  </div>
</template>
