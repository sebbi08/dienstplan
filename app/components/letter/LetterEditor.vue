<script setup lang="ts">
import {
  addLetterEntry, checkLetterEntry, editLetterEntry, finalLetter, isLetterZone, letterViews, moveLetterEntry, removeLetterEntry, resetLetterEntry,
  restoreLetterEntry, type AnyLetterContext, type LetterEntry, type LetterEntryView, type LetterSheetData,
} from '#shared/domain/letterTexts'
import { de } from '~/locales/de'
import LetterTextField from './LetterTextField.vue'

/**
 * The texts of one letter to change by hand (docs/BETRIEB.md „Betreuungskosten-Bescheinigung“): every text of the letter
 * as a field, next to it the letter as it prints; a click on a text of the letter goes to its field. An untouched text
 * follows the values of the dialog; one changed by hand stays, and says so when the values have changed since. The rules
 * are shared/domain/letterTexts.ts.
 */
/** `outdatedText`: what a text changed by hand says once the fields have changed (left out: the Bescheinigung's). */
const props = defineProps<{ context: AnyLetterContext; outdatedText?: string }>()
const entries = defineModel<LetterEntry[]>({ required: true })
/** Whether the letter fits on its page. */
const fits = defineModel<boolean>('fits', { default: true })
const t = de.careFees.texts

const views = computed(() => letterViews(entries.value, props.context))
const sheet = computed<LetterSheetData>(() => ({ ...finalLetter(entries.value, props.context), margins: props.context.layout.margins }))
const outdated = computed(() => views.value.filter(view => view.outdated).map(view => view.entry.id))
const removed = computed(() => entries.value.filter(entry => entry.removed))
const movable = computed(() => views.value.filter(view => !isLetterZone(view.entry.kind)).map(view => view.entry.id))
const labels = computed(() => {
  const own = entries.value.filter(entry => entry.kind === 'text')
  return new Map(entries.value.map(entry => [
    entry.id, entry.kind === 'text' && own.length > 1 ? t.numbered(t.kinds.text, own.indexOf(entry) + 1) : t.kinds[entry.kind],
  ]))
})
const labelOf = (id: string) => labels.value.get(id) ?? ''

const active = ref<string | null>(null)
const fields = new Map<string, InstanceType<typeof LetterTextField>>()
function setField(id: string, field: unknown) {
  if (field) fields.set(id, field as InstanceType<typeof LetterTextField>)
  else fields.delete(id)
}
const focusField = (id: string) => nextTick(() => fields.get(id)?.focus())

const edit = (id: string, text: string) => { entries.value = editLetterEntry(entries.value, id, text, props.context) }
function add() {
  const added = addLetterEntry(entries.value, props.context)
  entries.value = added.entries
  focusField(added.id)
}
function remove(id: string) {
  const index = views.value.findIndex(view => view.entry.id === id)
  const next = views.value[index + 1] ?? views.value[index - 1]
  entries.value = removeLetterEntry(entries.value, id)
  if (next) focusField(next.entry.id)
}
function restore(id: string) {
  entries.value = restoreLetterEntry(entries.value, id)
  focusField(id)
}
function move(id: string, by: -1 | 1) {
  entries.value = moveLetterEntry(entries.value, id, by, props.context)
  nextTick(() => fields.get(id)?.focusMove(by))
}
function reset(id: string) {
  entries.value = resetLetterEntry(entries.value, id)
  focusField(id)
}
function check(id: string) {
  entries.value = checkLetterEntry(entries.value, id, props.context)
  focusField(id)
}
const highlight = (view: LetterEntryView) => (view.outdated ? 'warning' : active.value === view.entry.id ? 'active' : null)
</script>

<template>
  <div class="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
    <div class="order-2 space-y-3 lg:order-1">
      <LetterTextField
        v-for="view in views" :key="view.entry.id" :ref="field => setField(view.entry.id, field)" :model-value="view.text" :label="labelOf(view.entry.id)"
        :movable="!isLetterZone(view.entry.kind)" :can-up="movable[0] !== view.entry.id" :can-down="movable.at(-1) !== view.entry.id" :highlight="highlight(view)"
        @update:model-value="edit(view.entry.id, $event)" @focus="active = view.entry.id" @up="move(view.entry.id, -1)" @down="move(view.entry.id, 1)"
        @remove="remove(view.entry.id)"
      >
        <div v-if="view.outdated || (view.byHand && view.entry.template !== null)" class="flex flex-wrap items-center gap-x-2 gap-y-1">
          <p class="text-xs" :class="view.outdated ? 'font-medium text-amber-900' : 'text-gray-600'" :role="view.outdated ? 'status' : undefined">
            {{ view.outdated ? outdatedText ?? t.outdated : t.byHand }}
          </p>
          <UButton
            v-if="view.entry.template !== null" class="pointer-coarse:min-h-11" size="xs" color="neutral" variant="outline" icon="i-lucide-undo-2" :label="t.reset" :aria-label="t.resetOf(labelOf(view.entry.id))"
            @click="reset(view.entry.id)"
          />
          <UButton
            v-if="view.outdated" class="pointer-coarse:min-h-11" size="xs" color="neutral" variant="outline" icon="i-lucide-check" :label="t.checked" :aria-label="t.checkedOf(labelOf(view.entry.id))"
            @click="check(view.entry.id)"
          />
        </div>
      </LetterTextField>
      <UButton color="neutral" variant="outline" class="min-h-11" icon="i-lucide-plus" :label="t.add" @click="add" />
      <div v-if="removed.length" class="flex flex-wrap items-center gap-2 text-xs text-gray-600">
        <span>{{ t.removed }}</span>
        <UButton
          v-for="entry in removed" :key="entry.id" class="pointer-coarse:min-h-11" size="xs" color="neutral" variant="outline" icon="i-lucide-undo-2" :label="t.putBack(labelOf(entry.id))"
          @click="restore(entry.id)"
        />
      </div>
    </div>
    <div class="order-1 lg:order-2">
      <LetterPreview v-model:fits="fits" class="lg:sticky lg:top-0 lg:max-h-[85dvh] lg:overflow-y-auto" :sheet="sheet" :active="active" :marked="outdated" @select="focusField" />
    </div>
  </div>
</template>
