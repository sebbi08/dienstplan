<script setup lang="ts">
import type { TemplateKind, WeekTemplateDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { formatDateTime } from '~/utils/format'
import { areaPath } from '~/utils/settingsAreas'

/**
 * Settings section of the week templates and, listed apart, the Tagesvorlagen (one day, e.g. the Teamsitzung): preview,
 * create and edit (own page), rename and delete (saving a plan week or day and inserting a template happen in the plan:
 * the week rows and the day overview).
 */
const editorPath = (id: number | 'new', kind: TemplateKind = 'week') =>
  `${areaPath('roster')}/week-templates/${id}${id === 'new' && kind === 'day' ? '?kind=day' : ''}`
const { data: weekTemplates, refresh: refreshWeeks } = await useFetch<WeekTemplateDto[]>('/api/week-templates', { key: 'settings-week-templates' })
const { data: dayTemplates, refresh: refreshDays } = await useFetch<WeekTemplateDto[]>('/api/week-templates', {
  key: 'settings-day-templates', query: { kind: 'day' },
})
const run = useAction(async () => {
  await Promise.all([refreshWeeks(), refreshDays()])
})
const confirm = useConfirm()
const renaming = reactive<{ id: number | null; name: string }>({ id: null, name: '' })
const lists = computed(() => [
  { kind: 'week' as const, title: de.weekTemplates.title, templates: weekTemplates.value ?? [], none: de.weekTemplates.none },
  { kind: 'day' as const, title: de.dayTemplates.title, templates: dayTemplates.value ?? [], none: de.dayTemplates.none },
])
const allTemplates = computed(() => [...(weekTemplates.value ?? []), ...(dayTemplates.value ?? [])])
// With groups, each template says whom it is for.
const { data: groups, hasGroups } = useGroups()
function scopeText(template: WeekTemplateDto): string {
  const group = groups.value?.find(candidate => candidate.id === template.groupId)
  return group ? de.weekTemplates.forGroup(group.name) : de.weekTemplates.forGroup(de.weekTemplates.wholeFacility)
}

// Only a changed, non-empty name can be saved.
const renameDirty = (template: WeekTemplateDto) => renaming.id === template.id && renaming.name.trim() !== '' && renaming.name !== template.name
useDirty(() => allTemplates.value.some(template => renaming.id === template.id && renaming.name !== template.name))

function startRename(template: WeekTemplateDto) {
  Object.assign(renaming, { id: template.id, name: template.name })
}

async function saveRename() {
  const id = renaming.id
  const template = allTemplates.value.find(candidate => candidate.id === id)
  if (id === null || !template || !renameDirty(template)) return
  const ok = await run(() => $fetch<unknown>(`/api/week-templates/${id}`, { method: 'PUT', body: { name: renaming.name } }), de.common.saved)
  if (ok) renaming.id = null
}

async function remove(template: WeekTemplateDto) {
  const question = template.kind === 'day' ? de.dayTemplates.deleteConfirm(template.name) : de.weekTemplates.deleteConfirm(template.name)
  if (!await confirm(question)) return
  run(() => $fetch<unknown>(`/api/week-templates/${template.id}`, { method: 'DELETE' }), de.common.deleted)
}
</script>

<template>
  <section class="space-y-3 rounded-lg bg-white p-4 ring-1 ring-gray-200">
    <div class="flex flex-wrap items-center gap-2">
      <h2 class="font-semibold">{{ de.weekTemplates.title }}</h2>
      <HelpLink topic="templates" />
      <div class="ml-auto flex flex-wrap gap-2">
        <UButton size="sm" icon="i-lucide-plus" :label="de.weekTemplates.create" :to="editorPath('new')" />
        <UButton size="sm" icon="i-lucide-calendar-plus" color="neutral" variant="outline" :label="de.dayTemplates.create" :to="editorPath('new', 'day')" />
      </div>
    </div>
    <template v-for="list in lists" :key="list.kind">
      <h3 v-if="list.kind === 'day'" class="pt-2 font-semibold">{{ list.title }}</h3>
      <MoreHint v-if="list.kind === 'week'" class="text-xs text-gray-500" :text="de.weekTemplates.hint" :more="de.weekTemplates.hintMore" />
      <MoreHint v-else class="text-xs text-gray-500" :text="de.dayTemplates.hint" :more="de.dayTemplates.hintMore" />
      <p v-if="!list.templates.length" class="text-sm text-gray-500">{{ list.none }}</p>
      <div
        v-for="template in list.templates" :key="template.id"
        class="space-y-3 rounded-md p-3 ring-1 ring-gray-200"
      >
        <div class="flex flex-wrap items-center gap-2">
          <form v-if="renaming.id === template.id" class="flex flex-wrap items-center gap-2" @submit.prevent="saveRename">
            <UInput v-model="renaming.name" maxlength="100" autofocus required />
            <UButton type="submit" size="sm" :label="de.common.save" :disabled="!renameDirty(template)" />
            <UButton size="sm" color="neutral" variant="ghost" :label="de.common.cancel" @click="renaming.id = null" />
          </form>
          <h3 v-else class="font-semibold">{{ template.name }}</h3>
          <UBadge v-if="hasGroups" color="neutral" variant="soft" :label="scopeText(template)" />
          <span class="text-xs text-gray-500">{{ de.weekTemplates.updated }} {{ formatDateTime(template.updatedAt) }}</span>
          <div class="ml-auto flex flex-wrap gap-1">
            <UButton
              size="xs" color="neutral" variant="ghost" icon="i-lucide-table-2" :label="de.weekTemplates.edit"
              :to="editorPath(template.id)"
            />
            <UButton
              v-if="renaming.id !== template.id" size="xs" color="neutral" variant="ghost" icon="i-lucide-pencil"
              :label="de.weekTemplates.rename" @click="startRename(template)"
            />
            <UButton size="xs" color="error" variant="ghost" icon="i-lucide-trash-2" :label="de.common.delete" @click="remove(template)" />
          </div>
        </div>
        <WeekTemplatePreview :template="template" />
      </div>
    </template>
  </section>
</template>
