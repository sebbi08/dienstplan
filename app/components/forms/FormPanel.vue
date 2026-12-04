<script setup lang="ts">
import type { ItemChange } from '#shared/domain/formHistory'
import type { FormAnswers } from '#shared/domain/forms'
import { de } from '~/locales/de'
import { errorMessage } from '~/utils/errors'
import { formatDateTime } from '~/utils/format'
import {
  filledAnswers, panelDirty, putAnswersTo, saveAnswers, type FormFetch, type FormPanelForm, type FormPanelSave,
} from '~/utils/forms'

/**
 * A form with its answers and an explicit „Speichern“ (with a hint while something is unsaved). Saving sends the
 * updatedAt the form was loaded with; when someone else saved in between (409 form_changed) it says so and offers
 * „Neu laden“, which discards the own edits (asked first). `refresh` reloads the form from the parent.
 *
 * Saving is a PUT of `{ answers, expectedUpdatedAt }` to `saveUrl`, or the `save` handler (e.g. one that sends header
 * fields along). Fields of the parent's own (slot `before`, above the answers) count as unsaved through `extraDirty`;
 * `check` may refuse a save with a message first; `handlesError` marks failed saves the parent tells about itself (then
 * the panel shows no message of its own); `reset` is emitted when the panel goes back to the stored form, so
 * the parent can reset its fields too. The slot `actions` gets `dirty`, `save` and `base` (the updatedAt the answers on
 * screen are based on, read after a save) (e.g. for „Abgeben“, which saves first). `dirty` is also emitted, so a
 * parent can ask before it closes the panel. `changes` and `marked` go to the filler (child forms: the last change per
 * item and the items changed since the viewer last opened the form), as do `carriedOver` and `originLabel` (a copied
 * staff talk form: the answers still as copied, „übernommen aus dem Gespräch vom …“), and `foldedSections` with
 * `foldedHint` (sections folded up at first; their answers are kept and saved as they are).
 */
const props = defineProps<{
  form: FormPanelForm
  saveUrl?: string
  save?: FormPanelSave
  editable: boolean
  refresh: () => Promise<unknown>
  extraDirty?: boolean
  check?: () => string | null
  handlesError?: (error: unknown) => boolean
  changes?: Record<string, ItemChange>
  marked?: readonly string[]
  carriedOver?: readonly string[]
  originLabel?: string
  /** Free texts get the „Abhakliste“ (team meetings only). */
  taskList?: boolean
  foldedSections?: readonly string[]
  foldedHint?: string
}>()
const emit = defineEmits<{ dirty: [value: boolean]; reset: [] }>()
const toast = useToast()
const confirm = useConfirm()

const answers = ref(filledAnswers(props.form.content, props.form.answers))
const savedJson = ref(JSON.stringify(answers.value))
const base = ref(props.form.updatedAt)
const conflict = ref(false)
const saving = ref(false)
const dirty = useDirty(() => panelDirty(props.editable, JSON.stringify(answers.value), savedJson.value, props.extraDirty))
watch(dirty, value => emit('dirty', value), { immediate: true })

function reset() {
  answers.value = filledAnswers(props.form.content, props.form.answers)
  savedJson.value = JSON.stringify(answers.value)
  base.value = props.form.updatedAt
  conflict.value = false
  emit('reset')
}
// Someone else's save (seen on a reload) is taken over while nothing is typed here.
watch(() => props.form.updatedAt, () => {
  if (!dirty.value && !saving.value) reset()
})

/**
 * The height of the sticky bar with „Speichern“ (it wraps on a phone), as --form-actions-height: a free text's
 * formatting bar sticks right above it while typing (app/utils/richTextToolbar.ts).
 */
const actionsEl = ref<HTMLElement | null>(null)
const actionsHeight = ref(0)
let actionsObserver: ResizeObserver | null = null
onMounted(() => {
  if (typeof ResizeObserver === 'undefined') return
  actionsObserver = new ResizeObserver(() => {
    actionsHeight.value = actionsEl.value?.offsetHeight ?? 0
  })
  watch(actionsEl, (element, before) => {
    if (before) actionsObserver?.unobserve(before)
    if (element) actionsObserver?.observe(element)
    actionsHeight.value = element?.offsetHeight ?? 0
  }, { immediate: true })
})
onBeforeUnmount(() => actionsObserver?.disconnect())

const saveHandler = (): FormPanelSave => props.save ?? putAnswersTo(props.saveUrl!, $fetch as FormFetch)

/** Saves the answers; true on success. */
async function save(): Promise<boolean> {
  if (!dirty.value) return true
  const refused = props.check?.()
  if (refused) {
    toast.add({ title: refused, color: 'error' })
    return false
  }
  saving.value = true
  const sent = JSON.stringify(answers.value)
  try {
    const outcome = await saveAnswers(saveHandler(), JSON.parse(sent) as FormAnswers, base.value)
    if (!outcome.ok) {
      if (outcome.conflict) conflict.value = true
      else if (!props.handlesError?.(outcome.error)) toast.add({ title: errorMessage(outcome.error), color: 'error' })
      return false
    }
    savedJson.value = sent
    // The next save is checked against the time of this very save (not against a reload that may lag behind).
    base.value = outcome.base
    await props.refresh()
    toast.add({ title: de.common.saved, color: 'success' })
    return true
  }
  finally {
    saving.value = false
  }
}

async function reload() {
  if (dirty.value && !await confirm(de.forms.reloadConfirm, { confirmLabel: de.forms.reload })) return
  await props.refresh()
  reset()
}
</script>

<template>
  <div class="space-y-3" :style="{ '--form-actions-height': `${actionsHeight}px` }">
    <UAlert v-if="conflict" color="warning" variant="soft" :title="de.errors.form_changed" :description="de.forms.reloadHint">
      <template #actions>
        <UButton size="sm" color="neutral" variant="outline" icon="i-lucide-refresh-cw" :label="de.forms.reload" @click="reload" />
      </template>
    </UAlert>
    <slot name="before" />
    <FormsFormFiller
      v-model:answers="answers" :content="props.form.content" :readonly="!props.editable" :changes="props.changes"
      :marked="props.marked" :carried-over="props.carriedOver" :origin-label="props.originLabel"
      :task-list="props.taskList" :folded-sections="props.foldedSections" :folded-hint="props.foldedHint"
    />
    <p class="text-xs text-gray-500">{{ de.forms.lastChanged(props.form.updatedBy, formatDateTime(props.form.updatedAt)) }}</p>
    <div
      v-if="props.editable || $slots.actions" ref="actionsEl"
      class="sticky bottom-0 z-10 -mx-1 flex flex-wrap items-center gap-2 border-t border-gray-200 bg-white/95 px-1 py-2 print:hidden"
    >
      <UButton
        v-if="props.editable" icon="i-lucide-save" :label="de.common.save" :loading="saving" :disabled="!dirty || conflict"
        @click="save"
      />
      <span v-if="dirty" class="text-sm text-amber-700">{{ de.forms.unsaved }}</span>
      <slot name="actions" :dirty="dirty" :save="save" :base="() => base" />
    </div>
  </div>
</template>
