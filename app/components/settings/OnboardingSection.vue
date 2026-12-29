<script setup lang="ts">
import { ONBOARDING_LIMITS, onboardingRows, onboardingSteps, type OnboardingRow } from '#shared/domain/onboarding'
import { ONBOARDING_DOCUMENT_NAME } from '#shared/domain/requiredDocuments'
import type { OnboardingTemplateDto, OnboardingTemplateInput, RequiredDocumentTypeDto } from '#shared/types/api'
import { de } from '~/locales/de'

/**
 * Einstellungen → Mitarbeitende → Einarbeitungs-Checklisten (Leitung and Träger, like the Pflichtdokumente): the Vorlagen
 * that can be started for a new employee – several, with their steps (typed, pasted or read from a file; corrected in
 * the same list before saving) and the Pflichtdokument the finished checklist is filed as. Changing or deleting one
 * leaves checklists already started as they are.
 */
const t = de.onboarding.settings
const { data: templates, refresh } = await useFetch<OnboardingTemplateDto[]>('/api/onboarding-templates', { key: 'onboarding-templates', default: () => [] })
const { busy, run } = useBusyAction(refresh)
const confirm = useConfirm()
const toast = useToast()
const reordering = ref(false)

const types = ref<RequiredDocumentTypeDto[]>([])
/** Active Pflichtdokumente kept as a file (and the one already chosen). */
const typeItems = computed(() => [
  { label: t.noType, value: 0 },
  ...types.value.filter(type => type.mode === 'file' && (type.active || type.id === form.requiredTypeId)).map(type => ({ label: type.name, value: type.id })),
])
/** Preset for a new Vorlage: the Pflichtdokument made for it, else one of that name. */
const defaultType = computed(() => {
  const usable = types.value.filter(type => type.mode === 'file' && type.active)
  return (usable.find(type => type.onboarding) ?? usable.find(type => type.name.trim().toLocaleLowerCase('de') === ONBOARDING_DOCUMENT_NAME.toLocaleLowerCase('de')))?.id ?? 0
})

const open = ref(false)
const editing = ref<OnboardingTemplateDto | null>(null)
const form = reactive<{ name: string; requiredTypeId: number; active: boolean; rows: OnboardingRow[] }>({ name: '', requiredTypeId: 0, active: true, rows: [] })
/** The form as opened, to ask before closing it with changes. */
const opened = ref('')
const snapshot = () => JSON.stringify(form)

async function openDialog(template: OnboardingTemplateDto | null) {
  types.value = await $fetch<RequiredDocumentTypeDto[]>('/api/required-document-types').catch(() => [])
  editing.value = template
  Object.assign(form, template
    ? { name: template.name, requiredTypeId: template.requiredTypeId ?? 0, active: template.active, rows: onboardingRows(template.steps) }
    : { name: '', requiredTypeId: defaultType.value, active: true, rows: [] })
  opened.value = snapshot()
  open.value = true
}
async function setOpen(value: boolean) {
  if (!value && snapshot() !== opened.value && !await confirm(t.discardConfirm, { confirmLabel: t.discard })) return
  open.value = value
}

async function save() {
  const body: OnboardingTemplateInput = {
    name: form.name, steps: onboardingSteps(form.rows), requiredTypeId: form.requiredTypeId || null, active: form.active,
  }
  const id = editing.value?.id
  const ok = await run(() => (id
    ? $fetch<{ ok: boolean }>(`/api/onboarding-templates/${id}`, { method: 'PUT', body })
    : $fetch<{ id: number }>('/api/onboarding-templates', { method: 'POST', body })))
  if (!ok) return
  toast.add({ title: de.common.saved, color: 'success' })
  open.value = false
}
const copy = (template: OnboardingTemplateDto) => run(() => $fetch<{ id: number }>(`/api/onboarding-templates/${template.id}/copy`, { method: 'POST' }), t.copied)
async function remove(template: OnboardingTemplateDto) {
  if (!await confirm(t.deleteConfirm(template.name))) return
  await run(() => $fetch<{ ok: boolean }>(`/api/onboarding-templates/${template.id}`, { method: 'DELETE' }), de.common.deleted)
}
const move = (template: OnboardingTemplateDto, direction: 'up' | 'down') =>
  run(() => $fetch<{ ok: boolean }>(`/api/onboarding-templates/${template.id}/move`, { method: 'POST', body: { direction } }))

const details = (template: OnboardingTemplateDto) => [
  de.onboarding.editor.stepCount(template.steps.length), template.requiredTypeName ? t.filedAs(template.requiredTypeName) : t.filedInFolder,
  template.active ? '' : t.inactive,
].filter(Boolean).join(' · ')
</script>

<template>
  <section class="space-y-3 rounded-lg bg-white p-4 ring-1 ring-gray-200">
    <div class="flex flex-wrap items-center gap-2">
      <h2 class="font-semibold">{{ t.title }}</h2>
      <div class="flex flex-wrap gap-2 sm:ml-auto">
        <ReorderToggle v-if="templates.length > 1" v-model="reordering" />
        <UButton icon="i-lucide-plus" size="sm" :label="t.add" @click="openDialog(null)" />
      </div>
    </div>
    <p class="text-xs text-gray-500">{{ t.hint }}</p>
    <p v-if="!templates.length" class="text-sm text-gray-500">{{ t.none }}</p>
    <ul v-else class="divide-y divide-gray-100">
      <li v-for="(template, index) in templates" :key="template.id" class="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
        <div class="min-w-48 flex-1">
          <div class="font-medium break-words" :class="template.active ? '' : 'text-gray-500'">{{ template.name }}</div>
          <div class="text-xs text-gray-500">{{ details(template) }}</div>
        </div>
        <div class="flex items-center gap-1">
          <template v-if="reordering">
            <UButton icon="i-lucide-arrow-up" color="neutral" variant="ghost" class="min-h-10 min-w-10 justify-center" :aria-label="`${de.requiredDocuments.moveUp}: ${template.name}`" :disabled="busy || index === 0" @click="move(template, 'up')" />
            <UButton icon="i-lucide-arrow-down" color="neutral" variant="ghost" class="min-h-10 min-w-10 justify-center" :aria-label="`${de.requiredDocuments.moveDown}: ${template.name}`" :disabled="busy || index === templates.length - 1" @click="move(template, 'down')" />
          </template>
          <RowActions
            v-else :name="template.name" :actions="[
              { key: 'edit', label: de.common.edit, icon: 'i-lucide-pencil', variant: 'ghost', iconOnly: true, disabled: busy, onClick: () => openDialog(template) },
              { key: 'copy', label: t.copy, icon: 'i-lucide-copy', variant: 'ghost', iconOnly: true, disabled: busy, onClick: () => copy(template) },
              { key: 'delete', label: de.common.delete, icon: 'i-lucide-trash-2', color: 'error', variant: 'ghost', iconOnly: true, disabled: busy, onClick: () => remove(template) },
            ]"
          />
        </div>
      </li>
    </ul>

    <UModal :open="open" :title="editing ? t.edit : t.add" :ui="{ content: 'sm:max-w-3xl' }" @update:open="setOpen">
      <template #body>
        <form class="space-y-4" @submit.prevent="save">
          <UFormField :label="t.name" required>
            <UInput v-model="form.name" :maxlength="ONBOARDING_LIMITS.name" :placeholder="t.namePlaceholder" class="w-full" required />
          </UFormField>
          <UFormField :label="t.type" :description="t.typeHint">
            <USelect v-model="form.requiredTypeId" :items="typeItems" class="w-full" />
          </UFormField>
          <UFormField :label="t.steps" :description="t.stepsHint">
            <OnboardingStepsEditor v-model="form.rows" />
          </UFormField>
          <UCheckbox v-model="form.active" :label="t.active" />
          <p v-if="editing" class="text-xs text-gray-500">{{ t.startedStay }}</p>
          <div class="flex gap-2">
            <UButton type="submit" :label="de.common.save" :loading="busy" :disabled="busy" />
            <UButton type="button" color="neutral" variant="ghost" :label="de.common.cancel" @click="setOpen(false)" />
          </div>
        </form>
      </template>
    </UModal>
  </section>
</template>
