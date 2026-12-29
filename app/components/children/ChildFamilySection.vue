<script setup lang="ts">
import { SIBLINGS_MAX } from '#shared/domain/children'
import type { ChildFamilyDto, ChildRecordDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { NO_PARENTS_STATUS, parentFromAbroadText, parentsStatusItems, parentsStatusText, type ParentsStatusField } from '~/utils/children'

/**
 * „Familie“ (Leitung and Träger in the office; the server sends the section to nobody else): „Eltern sind“, the
 * siblings, whether a parent comes from abroad, a comment. Only information, all of it optional.
 */
/** `reload` re-reads the record; the busy flag stays on until it is done, so the next action works on fresh data. */
const props = defineProps<{ child: ChildRecordDto; family: ChildFamilyDto; reload: () => Promise<unknown> }>()
const { busy, run } = useBusyAction(() => props.reload())
const f = de.children.fields

const editing = ref(false)
const fieldsOf = (family: ChildFamilyDto) => ({
  parentsStatus: (family.parentsStatus ?? NO_PARENTS_STATUS) as ParentsStatusField,
  siblingsTotal: String(family.siblingsTotal ?? ''), siblingsHere: String(family.siblingsHere ?? ''),
  parentFromAbroad: (family.parentFromAbroad === null ? 'open' : family.parentFromAbroad ? 'yes' : 'no') as 'open' | 'yes' | 'no',
  familyNote: family.familyNote,
})
const form = reactive(fieldsOf(props.family))
const reset = () => { Object.assign(form, fieldsOf(props.family)) }
// Another section's save refreshes the record; do not wipe what is being typed here.
watch(() => props.family, () => { if (!editing.value) reset() })
watch(editing, (value) => { if (value) reset() })
useDirty(() => editing.value && JSON.stringify(form) !== JSON.stringify(fieldsOf(props.family)))

const statusItems = parentsStatusItems()
const choices = de.children.parentFromAbroadChoices
const abroadItems = (['open', 'yes', 'no'] as const).map(value => ({ label: choices[value], value }))

// A number input hands over a number (or '').
const count = (value: string | number) => (String(value).trim() === '' ? null : Number(value))
async function save() {
  const body = {
    parentsStatus: form.parentsStatus === NO_PARENTS_STATUS ? null : form.parentsStatus,
    siblingsTotal: count(form.siblingsTotal), siblingsHere: count(form.siblingsHere),
    parentFromAbroad: form.parentFromAbroad === 'open' ? null : form.parentFromAbroad === 'yes', familyNote: form.familyNote,
  }
  const ok = await run(() => $fetch<unknown>(`/api/children/${props.child.id}/family`, { method: 'PUT', body }), de.common.saved)
  if (ok) editing.value = false
}
function cancel() {
  reset()
  editing.value = false
}

const rows = computed(() => [
  { label: f.parentsStatus, value: parentsStatusText(props.family.parentsStatus) },
  { label: f.siblingsTotal, value: String(props.family.siblingsTotal ?? de.children.noSelection) },
  { label: f.siblingsHere, value: String(props.family.siblingsHere ?? de.children.noSelection) },
  { label: f.parentFromAbroad, value: parentFromAbroadText(props.family.parentFromAbroad) },
  { label: f.familyNote, value: props.family.familyNote || de.children.noValue, wide: true },
])
</script>

<template>
  <ChildrenChildSection v-model:editing="editing" :title="de.children.sections.family" :stamp="family.stamp" :can-edit="child.canEdit">
    <p class="text-xs text-gray-500">{{ de.children.familyHint }}</p>
    <dl class="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
      <div v-for="row in rows" :key="row.label" :class="row.wide ? 'sm:col-span-2' : ''">
        <dt class="text-xs text-gray-500">{{ row.label }}</dt>
        <dd class="whitespace-pre-line">{{ row.value }}</dd>
      </div>
    </dl>

    <template #edit>
      <form class="grid gap-3 sm:grid-cols-2" @submit.prevent="save">
        <p class="text-xs text-gray-500 sm:col-span-2">{{ de.children.familyHint }}</p>
        <UFormField :label="f.parentsStatus"><USelect v-model="form.parentsStatus" :items="statusItems" class="w-full" /></UFormField>
        <UFormField :label="f.parentFromAbroad"><USelect v-model="form.parentFromAbroad" :items="abroadItems" class="w-full" /></UFormField>
        <UFormField :label="f.siblingsTotal"><UInput v-model="form.siblingsTotal" type="number" min="0" :max="SIBLINGS_MAX" step="1" class="w-full" /></UFormField>
        <UFormField :label="f.siblingsHere"><UInput v-model="form.siblingsHere" type="number" min="0" :max="SIBLINGS_MAX" step="1" class="w-full" /></UFormField>
        <UFormField :label="f.familyNote" class="sm:col-span-2"><UTextarea v-model="form.familyNote" :rows="3" maxlength="2000" class="w-full" /></UFormField>
        <div class="flex gap-2 sm:col-span-2">
          <UButton type="submit" :label="de.common.save" :loading="busy" :disabled="busy" />
          <UButton type="button" color="neutral" variant="ghost" :label="de.common.cancel" @click="cancel" />
        </div>
      </form>
    </template>
  </ChildrenChildSection>
</template>
