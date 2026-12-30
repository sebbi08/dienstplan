<script setup lang="ts">
import {
  addIndex, contextValues, expandLetterText, finalLetter, isOriginalTemplate, moveShown, originalLetterTemplate, placeholderProblem, restoreTemplateLine,
  startLetterEntries, templateLineIds, type AnyLetterContext, type LetterDefinition, type LetterLineKind, type LetterSheetData, type LetterTemplateLine,
} from '#shared/domain/letterTexts'
import { de } from '~/locales/de'
import { letterProblemText } from '~/utils/errors'
import LetterTextField from './LetterTextField.vue'

/**
 * The facility's standard text of one `letter` (Einstellungen → Einrichtung → „Briefe“): the same list of texts as in
 * the letter's dialog, here with placeholders in square brackets, put in by buttons under the text the cursor is in.
 * Sentences with a condition say so (`notes`). Next to it the letter of an example (`context`: its values with the Kopf,
 * Fußzeile and margins as they are in the form now; the slot: what to choose about it). The model is null while it is the
 * original text.
 */
const props = defineProps<{ letter: LetterDefinition; context: AnyLetterContext; exampleTitle: string; notes: Partial<Record<LetterLineKind, string>> }>()
const model = defineModel<LetterTemplateLine[] | null>({ required: true })
const t = de.careFees.texts
const s = de.careFees.letters

const lines = computed(() => model.value ?? originalLetterTemplate(props.letter))
const ids = computed(() => templateLineIds(lines.value))
/** Stores the changed list (the model itself changes with the next render) and returns the ids of its lines. */
function store(next: LetterTemplateLine[]): string[] {
  model.value = isOriginalTemplate(next, props.letter) ? null : next
  return templateLineIds(next)
}

const labelOf = (index: number) => {
  const kind = lines.value[index]!.kind
  const own = lines.value.filter(line => line.kind === 'text').length
  return kind === 'text' && own > 1 ? t.numbered(t.kinds.text, lines.value.slice(0, index + 1).filter(line => line.kind === 'text').length) : t.kinds[kind]
}
const noteOf = (kind: LetterTemplateLine['kind']) => (kind === 'address' ? undefined : props.notes[kind])
const problemOf = (text: string) => {
  const problem = placeholderProblem(text, props.letter)
  return problem ? letterProblemText(problem) : null
}
const missing = computed(() => props.letter.original.map(line => line.kind)
  .filter((kind): kind is LetterLineKind => kind !== 'address' && !lines.value.some(line => line.kind === kind)))

const active = ref<string | null>(null)
const fields = new Map<string, InstanceType<typeof LetterTextField>>()
function setField(id: string, field: unknown) {
  if (field) fields.set(id, field as InstanceType<typeof LetterTextField>)
  else fields.delete(id)
}
const focusField = (id: string | undefined) => nextTick(() => { if (id) fields.get(id)?.focus() })

const edit = (index: number, text: string) => store(lines.value.map((line, at) => (at === index ? { ...line, text } : line)))
function add() {
  const index = addIndex(lines.value.map(line => line.kind))
  focusField(store([...lines.value.slice(0, index), { kind: 'text', text: '' }, ...lines.value.slice(index)])[index])
}
function remove(index: number) {
  const next = store(lines.value.filter((_, at) => at !== index))
  focusField(next[Math.min(index, next.length - 1)])
}
function putBack(kind: LetterLineKind) {
  store(restoreTemplateLine(lines.value, kind, props.letter))
  focusField(kind)
}
/** The address keeps its place at the top. */
function move(index: number, by: -1 | 1) {
  const moved = store(moveShown(lines.value, index, by, line => line.kind !== 'address'))[index + by]
  nextTick(() => { if (moved) fields.get(moved)?.focusMove(by) })
}
const firstMovable = computed(() => lines.value.findIndex(line => line.kind !== 'address'))

const values = computed(() => contextValues(props.context))
const sheet = computed<LetterSheetData>(() => ({
  ...finalLetter(startLetterEntries(lines.value, props.letter), props.context), margins: props.context.layout.margins,
}))
const placeholderText = (name: string) => `[${name}]`
/** What a placeholder gives in the example (its button's hint). */
const exampleOf = (name: string) => s.placeholderExample(expandLetterText(placeholderText(name), values.value).replaceAll('\n', ', '))
</script>

<template>
  <div class="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
    <div class="space-y-3">
      <LetterTextField
        v-for="(line, index) in lines" :key="ids[index]" :ref="field => setField(ids[index]!, field)" :model-value="line.text" :label="labelOf(index)" :note="noteOf(line.kind)"
        :movable="line.kind !== 'address'" :can-up="index > firstMovable" :can-down="index < lines.length - 1"
        :highlight="problemOf(line.text) ? 'error' : active === ids[index] ? 'active' : null"
        @update:model-value="edit(index, $event)" @focus="active = ids[index]!" @up="move(index, -1)" @down="move(index, 1)" @remove="remove(index)"
      >
        <p v-if="problemOf(line.text)" class="text-xs font-medium text-red-700" role="alert">{{ problemOf(line.text) }}</p>
        <div v-if="active === ids[index]" class="flex flex-wrap items-center gap-1 rounded bg-gray-50 p-2">
          <span class="w-full text-xs text-gray-600">{{ s.placeholders }}</span>
          <UButton
            v-for="name in letter.placeholders" :key="name" class="pointer-coarse:min-h-11" size="xs" color="neutral" variant="outline" :label="name" :title="exampleOf(name)"
            @click="fields.get(ids[index]!)?.insert(placeholderText(name))"
          />
        </div>
      </LetterTextField>
      <UButton color="neutral" variant="outline" class="min-h-11" icon="i-lucide-plus" :label="t.add" @click="add" />
      <div v-if="missing.length" class="flex flex-wrap items-center gap-2 text-xs text-gray-600">
        <span>{{ t.removed }}</span>
        <UButton
          v-for="kind in missing" :key="kind" class="pointer-coarse:min-h-11" size="xs" color="neutral" variant="outline" icon="i-lucide-undo-2" :label="t.putBack(t.kinds[kind])"
          @click="putBack(kind)"
        />
      </div>
    </div>
    <div>
      <div class="space-y-2 lg:sticky lg:top-4 lg:max-h-[90dvh] lg:overflow-y-auto">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h4 class="text-sm font-medium">{{ exampleTitle }}</h4>
          <slot />
        </div>
        <LetterPreview :sheet="sheet" :active="active" @select="focusField" />
      </div>
    </div>
  </div>
</template>
