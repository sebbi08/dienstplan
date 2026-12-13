<script setup lang="ts">
import { todayIso } from '#shared/domain/dates'
import type { StaffListViewDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { errorMessage } from '~/utils/errors'
import { formatDate } from '~/utils/format'
import { hiddenLabels, LANDSCAPE_FROM_COLUMNS } from '~/utils/staffLists'

/**
 * A list of Mitarbeitende → „Listen“ printed: A4, landscape from LANDSCAPE_FROM_COLUMNS columns on (portrait below), with
 * the data of now as the viewer may see them and „Gedruckt am … von …“.
 */
definePageMeta({ layout: false })
const t = de.staffLists
const route = useRoute()
const { data: view, error } = await useFetch<StaffListViewDto>(`/api/staff-lists/${Number(route.params.id)}`, { query: { print: '1' } })
const landscape = computed(() => (view.value?.table.columns.length ?? 0) >= LANDSCAPE_FROM_COLUMNS)
useHead({
  title: computed(() => view.value?.list.name ?? t.title),
  style: [{ innerHTML: computed(() => `@page { size: A4 ${landscape.value ? 'landscape' : 'portrait'} !important; margin: 12mm !important; }`) }],
})
const hidden = computed(() => hiddenLabels((view.value?.table.columns ?? []).filter(column => column.hidden).map(column => column.label)))
</script>

<template>
  <div class="mx-auto max-w-5xl bg-white p-6 text-gray-900 print:max-w-none print:p-0">
    <p v-if="error" class="text-red-700">{{ errorMessage(error) }}</p>
    <template v-else-if="view">
      <div class="mb-4 flex flex-wrap items-baseline gap-3">
        <h1 class="text-2xl font-semibold">{{ view.list.name }}</h1>
        <span class="text-sm text-gray-600">{{ t.people(view.table.rows.length) }}</span>
        <PrintActions :file-name="`Liste-${view.list.name}`" />
      </div>
      <p v-if="hidden" class="mb-2 text-xs text-gray-600">{{ t.hiddenHint(hidden) }}</p>
      <p v-if="!view.table.rows.length" class="text-sm text-gray-500">{{ t.empty }}</p>
      <StaffListsTable v-else :table="view.table" />
      <p class="mt-3 text-xs text-gray-500">{{ t.printedBy(formatDate(todayIso()), view.viewerName) }}</p>
    </template>
  </div>
</template>
