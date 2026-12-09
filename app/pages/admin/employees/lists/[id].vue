<script setup lang="ts">
import type { StaffListViewDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { errorMessage } from '~/utils/errors'
import { hiddenLabels, staffListExcelUrl, staffListPrintPath } from '~/utils/staffLists'

/**
 * An opened list of Mitarbeitende → „Listen“: the table with the data of now (only the columns the viewer may see in
 * the personnel file filled, the others „—“), with „Drucken“, „Excel-Datei“, „Bearbeiten“ and „Kopieren“.
 */
const t = de.staffLists
const route = useRoute()
const id = Number(route.params.id)
const tabs = useStaffAreaTabs()
// „Bearbeiten“ and „Kopieren“ only with „Mitarbeiter bearbeiten“ (the server checks it too).
const { can } = useCan()
const mayEdit = computed(() => can('employees.edit'))
const { data: view, error, refresh } = await useFetch<StaffListViewDto>(`/api/staff-lists/${id}`)
useHead({ title: computed(() => view.value?.list.name ?? t.title) })
const hidden = computed(() => hiddenLabels((view.value?.table.columns ?? []).filter(column => column.hidden).map(column => column.label)))

const editor = reactive({ open: false, mode: 'edit' as 'edit' | 'copy' })
async function saved(newId: number) {
  if (editor.mode === 'copy') await navigateTo(`/admin/employees/lists/${newId}`)
  else await refresh()
}
</script>

<template>
  <div class="space-y-4">
    <AreaTabs :tabs="tabs" />
    <NuxtLink to="/admin/employees/lists" class="text-sm text-sky-700 hover:underline">← {{ t.back }}</NuxtLink>
    <p v-if="error" class="text-red-700">{{ errorMessage(error) }}</p>
    <template v-else-if="view">
      <div class="flex flex-wrap items-center gap-2">
        <h1 class="mr-auto text-2xl font-semibold">{{ view.list.name }}</h1>
        <UButton color="neutral" variant="outline" icon="i-lucide-printer" :label="t.print" :to="staffListPrintPath(id)" target="_blank" />
        <UButton color="neutral" variant="outline" icon="i-lucide-file-spreadsheet" :label="t.excel" :to="staffListExcelUrl(id)" external />
        <UButton v-if="mayEdit" color="neutral" variant="ghost" icon="i-lucide-pencil" :label="t.edit" @click="Object.assign(editor, { open: true, mode: 'edit' })" />
        <UButton v-if="mayEdit" color="neutral" variant="ghost" icon="i-lucide-copy" :label="t.copy" @click="Object.assign(editor, { open: true, mode: 'copy' })" />
      </div>
      <p class="text-sm text-gray-500">{{ t.people(view.table.rows.length) }} · {{ t.audienceText[view.list.audience] }}</p>
      <p v-if="hidden" class="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">{{ t.hiddenHint(hidden) }}</p>
      <p v-if="!view.table.rows.length" class="rounded-lg bg-white p-4 text-sm text-gray-500 ring-1 ring-gray-200">{{ t.empty }}</p>
      <div v-else class="overflow-x-auto rounded-lg bg-white p-2 ring-1 ring-gray-200">
        <StaffListsTable :table="view.table" />
      </div>
      <StaffListsEditorDialog v-model:open="editor.open" :list="view.list" :mode="editor.mode" @saved="saved" />
    </template>
  </div>
</template>
