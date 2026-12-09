<script setup lang="ts">
import type { StaffListSummaryDto, StaffListViewDto, StaffListDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { formatDateTime } from '~/utils/format'

/**
 * Mitarbeitende → „Listen“ (employees.view, Leitung and Träger by default): the facility's saved lists with „Öffnen“,
 * „Bearbeiten“, „Kopieren“ and „Löschen“, and „Neue Liste“. Every list shows the data of the moment it is opened.
 */
useHead({ title: de.staffLists.title })
const t = de.staffLists
const tabs = useStaffAreaTabs()
// Saving, changing and deleting lists: „Mitarbeiter bearbeiten“; „ansehen“ alone opens, prints and downloads them.
const { can } = useCan()
const mayEdit = computed(() => can('employees.edit'))
const { data: lists, refresh } = await useFetch<StaffListSummaryDto[]>('/api/staff-lists', { default: () => [] })
const run = useAction(refresh)
const confirm = useConfirm()

const editor = reactive({ open: false, mode: 'new' as 'new' | 'edit' | 'copy', list: null as StaffListDto | null })
function newList() {
  Object.assign(editor, { open: true, mode: 'new', list: null })
}
/** „Bearbeiten“ and „Kopieren“ need the saved definition (the columns in order, the groups and persons). */
async function openEditor(id: number, mode: 'edit' | 'copy') {
  await run(async () => {
    const view = await $fetch<StaffListViewDto>(`/api/staff-lists/${id}`)
    Object.assign(editor, { open: true, mode, list: view.list })
  })
}
async function remove(list: StaffListSummaryDto) {
  if (!await confirm(t.deleteConfirm(list.name), { danger: true })) return
  run(() => $fetch<{ ok: true }>(`/api/staff-lists/${list.id}`, { method: 'DELETE' }), de.common.deleted)
}
async function saved(id: number) {
  await refresh()
  if (editor.mode !== 'edit') await navigateTo(`/admin/employees/lists/${id}`)
}
</script>

<template>
  <div class="max-w-4xl space-y-4">
    <AreaTabs :tabs="tabs" />
    <div class="flex flex-wrap items-center gap-3">
      <h1 class="text-2xl font-semibold">{{ t.title }}</h1>
      <UButton v-if="mayEdit" class="ml-auto" icon="i-lucide-plus" :label="t.newList" @click="newList" />
    </div>
    <p class="text-sm text-gray-500">{{ t.hint }}</p>
    <p v-if="!lists.length" class="rounded-lg bg-white p-4 text-sm text-gray-500 ring-1 ring-gray-200">{{ t.none }}</p>
    <ul v-else class="divide-y divide-gray-100 rounded-lg bg-white ring-1 ring-gray-200">
      <li v-for="list in lists" :key="list.id" class="flex flex-wrap items-center gap-2 p-3">
        <div class="min-w-0 flex-1">
          <NuxtLink :to="`/admin/employees/lists/${list.id}`" class="font-medium text-sky-700 hover:underline">{{ list.name }}</NuxtLink>
          <p class="text-xs text-gray-500">
            {{ t.columnCount(list.columnCount, list.hiddenCount) }} · {{ t.audienceText[list.audience] }} ·
            {{ t.updated(formatDateTime(list.updatedAt), list.updatedBy) }}
          </p>
        </div>
        <UButton size="sm" color="neutral" variant="outline" icon="i-lucide-table" :label="t.open" :to="`/admin/employees/lists/${list.id}`" />
        <template v-if="mayEdit">
          <UButton size="sm" color="neutral" variant="ghost" icon="i-lucide-pencil" :label="t.edit" @click="openEditor(list.id, 'edit')" />
          <UButton size="sm" color="neutral" variant="ghost" icon="i-lucide-copy" :label="t.copy" @click="openEditor(list.id, 'copy')" />
          <UButton size="sm" color="error" variant="ghost" icon="i-lucide-trash-2" :label="de.common.delete" @click="remove(list)" />
        </template>
      </li>
    </ul>
    <StaffListsEditorDialog v-model:open="editor.open" :list="editor.list" :mode="editor.mode" @saved="saved" />
  </div>
</template>
