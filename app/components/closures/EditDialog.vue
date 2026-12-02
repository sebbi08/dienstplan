<script setup lang="ts">
import { formatTime } from '#shared/domain/time'
import type { ClosureListItemDto, ClosureMode, ClosureUpdateDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { closureRequirementForm, closureRequirementInput } from '~/utils/closureRequirement'
import { formatDate } from '~/utils/format'

/**
 * Changes a closure (the create form's fields; the server checks them the same way, 366 days at most). New dates or a
 * new mode change the plan, so they are confirmed first; a new label alone is saved straight away. Past days on which
 * someone with „Urlaub nur an Schließtagen“ worked keep their entries when the closure turns into „Urlaub“: they are
 * named in a warning to be checked.
 *
 * „Ist ein Pflichttermin“ (only „Schließtag“; ClosuresRequirementFields): ticking makes the linked Termin, changing the
 * fields changes it, new dates move it. Unticking it or turning the closure into „Urlaub“ removes it – asked first
 * („Der Pflichttermin … wird entfernt. Bestätigte Teilnahmen bleiben …“). Without the Pflichttermin and the plan right
 * the Termin is only named; the dates and the mode of such a closure are then refused by the server (said here).
 */
const props = defineProps<{ closure: ClosureListItemDto | null }>()
const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{ saved: [closure: ClosureUpdateDto] }>()

const run = useAction()
const confirm = useConfirm()
const toast = useToast()
const { can } = useCan()
const mayRequirement = computed(() => can('employees.edit') && can('plan.edit'))
const form = reactive<{ startDate: string; endDate: string; label: string; mode: ClosureMode }>({
  startDate: '', endDate: '', label: '', mode: 'vacation',
})
const requirement = ref(closureRequirementForm(null, ''))
const error = ref('')
const modeItems = (['vacation', 'closure_day'] as const).map(mode => ({ label: de.closures.modes[mode], value: mode }))

watch(open, (isOpen) => {
  const closure = props.closure
  if (!isOpen || !closure) return
  Object.assign(form, { startDate: closure.startDate, endDate: closure.endDate, label: closure.label, mode: closure.mode })
  requirement.value = closureRequirementForm(closure.requirement, closure.label)
  error.value = ''
})
watch([form, requirement], () => { error.value = '' }, { deep: true })

/** The linked Termin as one line (for whoever may not change it). */
const readOnly = computed(() => {
  const linked = props.closure?.requirement
  return linked ? de.closures.requirementReadOnly(linked.title, linked.typeName, `${formatTime(linked.start)}–${formatTime(linked.end)}`) : ''
})

async function save() {
  const closure = props.closure
  if (!closure) return
  const linked = closure.requirement
  const body: Record<string, unknown> = { ...form }
  // What happens to the Pflichttermin: kept (left out), made or changed (object), removed (null).
  let removes = false
  if (mayRequirement.value) {
    if (form.mode === 'closure_day' && requirement.value.on) {
      const checked = closureRequirementInput(requirement.value)
      if ('error' in checked) {
        error.value = checked.error
        return
      }
      body.requirement = checked.input
    }
    else if (linked) {
      body.requirement = null
      removes = true
    }
  }
  const replans = form.startDate !== closure.startDate || form.endDate !== closure.endDate || form.mode !== closure.mode
  if (removes && linked && !await confirm(de.closures.requirementRemove(linked.title), { confirmLabel: de.common.save })) return
  if (replans && !await confirm(de.closures.confirmReplan, { confirmLabel: de.common.save, danger: false })) return
  const result: { saved?: ClosureUpdateDto } = {}
  await run(async () => {
    result.saved = await $fetch<ClosureUpdateDto>(`/api/closures/${closure.id}`, { method: 'PUT', body })
  }, de.common.saved)
  const kept = result.saved?.keptWorkDays ?? []
  if (kept.length) {
    toast.add({ title: de.closures.keptWorkDays(kept.map(day => `${day.name} ${formatDate(day.date)}`)), color: 'warning', icon: 'i-lucide-triangle-alert', duration: 20_000 })
  }
  if (result.saved) {
    open.value = false
    emit('saved', result.saved)
  }
}
</script>

<template>
  <UModal v-model:open="open" :title="de.closures.edit">
    <template #body>
      <form class="grid gap-3 sm:grid-cols-2" @submit.prevent="save()">
        <UFormField :label="de.closures.from"><DateTextInput v-model="form.startDate" :label="de.closures.from" class="w-full" required /></UFormField>
        <UFormField :label="de.closures.to"><DateTextInput v-model="form.endDate" :label="de.closures.to" class="w-full" required /></UFormField>
        <UFormField :label="de.closures.label"><UInput v-model="form.label" maxlength="100" class="w-full" required /></UFormField>
        <UFormField :label="de.closures.mode"><USelect v-model="form.mode" :items="modeItems" class="w-full" /></UFormField>
        <ClosuresRequirementFields
          v-if="mayRequirement && form.mode === 'closure_day'" v-model="requirement" :event-id="closure?.requirement?.eventId ?? null" :removed="closure?.requirement?.removed"
          class="sm:col-span-2"
        />
        <div v-else-if="closure?.requirement && !mayRequirement" class="rounded-md bg-amber-50 p-2 text-sm text-amber-900 ring-1 ring-amber-200 sm:col-span-2">
          <p class="font-medium">{{ readOnly }}</p>
          <p class="text-xs">{{ de.closures.requirementNoRight }}</p>
        </div>
        <p v-if="mayRequirement && closure?.requirement && form.mode === 'vacation'" class="text-xs text-amber-900 sm:col-span-2">
          {{ de.closures.requirementRemove(closure.requirement.title) }}
        </p>
        <p v-if="error" class="text-sm text-red-600 sm:col-span-2">{{ error }}</p>
        <div class="flex gap-2 sm:col-span-2">
          <UButton class="ml-auto" color="neutral" variant="ghost" :label="de.common.cancel" @click="open = false" />
          <UButton type="submit" icon="i-lucide-check" :label="de.common.save" />
        </div>
      </form>
    </template>
  </UModal>
</template>
