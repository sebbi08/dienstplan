<script setup lang="ts">
import type { DayTemplateApplyMode, DayTemplateApplyResult, GroupDto, WeekTemplateDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { dayTemplateResultToast, RESULT_TOAST_UI, resultToastDuration } from '~/utils/dayTemplates'
import { formatDate } from '~/utils/format'

/**
 * From the plan's day overview: saves the day as a Tagesvorlage (mode 'save'; „Für“ starts with the group chosen above
 * the plan) or inserts one into it (mode 'apply') „Nur leere Felder füllen“ or „Dienste ersetzen“. The result names
 * whom it skipped and why.
 */
const open = defineModel<boolean>('open', { required: true })
const props = withDefaults(defineProps<{
  mode: 'save' | 'apply'; date: string; groups?: GroupDto[]
  /** The group chosen above the plan (null = all). */
  groupId?: number | null
}>(), { groups: () => [], groupId: null })
const emit = defineEmits<{ done: [] }>()

const t = de.dayTemplates
const toast = useToast()
const confirm = useConfirm()
const run = useAction(async () => emit('done'))
const planUndo = usePlanUndo()
const templates = ref<WeekTemplateDto[] | null>(null)
const name = ref('')
const templateId = ref<number | undefined>(undefined)
const applyMode = ref<DayTemplateApplyMode>('fill')
/** 0 = the whole facility (the select needs a non-null value). */
const scope = ref(0)
const scopeItems = computed(() => [
  { label: de.weekTemplates.wholeFacility, value: 0 },
  ...props.groups.map(group => ({ label: group.name, value: group.id })),
])
const modeItems = computed(() => (['fill', 'replace'] as const).map(value => ({ label: t.modes[value], description: t.modeHints[value], value })))
const groupName = (groupId: number | null) => props.groups.find(group => group.id === groupId)?.name ?? null
/** Tagesvorlagen of the chosen scope: their names are offered, and saving under one of them replaces it. */
const sameScope = computed(() => (templates.value ?? []).filter(template => (template.groupId ?? 0) === scope.value))

watch(open, async (isOpen) => {
  if (!isOpen) return
  name.value = ''
  templateId.value = undefined
  applyMode.value = 'fill'
  scope.value = props.groups.some(group => group.id === props.groupId) ? props.groupId! : 0
  templates.value = null
  templates.value = await $fetch<WeekTemplateDto[]>('/api/week-templates', { query: { kind: 'day' } }).catch(() => [])
})

/** Empty while no day is chosen yet (the dialog is rendered closed). */
const title = computed(() => (props.date ? (props.mode === 'save' ? t.saveTitle : t.applyTitle)(formatDate(props.date)) : ''))
const items = computed(() => (templates.value ?? []).map((template) => {
  const group = groupName(template.groupId)
  return { label: group ? de.weekTemplates.groupLabel(template.name, group) : template.name, value: template.id }
}))
const chosen = computed(() => templates.value?.find(template => template.id === templateId.value))

async function save() {
  const trimmed = name.value.trim()
  if (!trimmed) return
  if (sameScope.value.some(template => template.name === trimmed)
    && !await confirm(t.replaceConfirm(trimmed), { danger: false, confirmLabel: de.weekTemplates.replace })) return
  const body = { name: trimmed, date: props.date, ...(props.groups.length ? { groupId: scope.value || null } : {}) }
  const ok = await run(() => $fetch<WeekTemplateDto>('/api/day-templates', { method: 'POST', body }), de.weekTemplates.saved)
  if (ok) open.value = false
}

async function apply() {
  if (templateId.value === undefined) return
  let result: DayTemplateApplyResult | undefined
  const ok = await run(async () => {
    // A step of „Rückgängig“ in the plan (usePlanUndo); saving a Tagesvorlage is none.
    result = await planUndo.send<DayTemplateApplyResult>(`/api/day-templates/${templateId.value}/apply`, {
      method: 'POST', body: { date: props.date, mode: applyMode.value },
    })
  })
  if (!ok || !result) return
  const message = dayTemplateResultToast(result)
  toast.add({ ...message, duration: resultToastDuration(message.description), ui: RESULT_TOAST_UI })
  open.value = false
}
</script>

<template>
  <UModal v-model:open="open" :ui="{ content: 'sm:max-w-2xl' }" :title="title">
    <template #body>
      <form v-if="mode === 'save'" class="space-y-3" @submit.prevent="save">
        <p class="text-sm text-gray-500">{{ t.saveHint }}</p>
        <template v-if="groups.length">
          <UFormField :label="de.weekTemplates.scope">
            <USelect v-model="scope" :items="scopeItems" class="w-full" />
          </UFormField>
          <p class="text-xs text-gray-500">{{ t.scopeHint }}</p>
        </template>
        <UFormField :label="de.weekTemplates.name">
          <UInput v-model="name" maxlength="100" list="day-template-names" class="w-full" autofocus required />
          <datalist id="day-template-names">
            <option v-for="template in sameScope" :key="template.id" :value="template.name" />
          </datalist>
        </UFormField>
        <div class="flex justify-end gap-2">
          <UButton color="neutral" variant="ghost" :label="de.common.cancel" @click="open = false" />
          <UButton type="submit" :label="de.common.save" />
        </div>
      </form>
      <form v-else class="space-y-3" @submit.prevent="apply">
        <MoreHint class="text-sm text-gray-500" :text="t.applyHint" :more="t.applyHintMore" />
        <p v-if="templates && !templates.length" class="text-sm">{{ t.none }}</p>
        <template v-else>
          <UFormField :label="de.weekTemplates.template">
            <USelect v-model="templateId" :items="items" class="w-full" />
          </UFormField>
          <WeekTemplatePreview v-if="chosen" :template="chosen" />
          <UFormField :label="t.mode">
            <URadioGroup v-model="applyMode" :items="modeItems" />
          </UFormField>
        </template>
        <div class="flex justify-end gap-2">
          <UButton color="neutral" variant="ghost" :label="de.common.cancel" @click="open = false" />
          <UButton type="submit" :label="t.apply" :disabled="templateId === undefined" />
        </div>
      </form>
    </template>
  </UModal>
</template>
