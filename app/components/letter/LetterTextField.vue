<script setup lang="ts">
import { LETTER_LINE_MAX } from '#shared/domain/letterTexts'
import { de } from '~/locales/de'

/**
 * One text of a letter: its name, a field with line breaks and, for a paragraph, moving and removing. Used by the
 * letter's dialog and by the standard text in the settings; what belongs to only one of them (the hint of a text changed
 * by hand, the placeholders) goes into the slot under the field.
 */
const props = defineProps<{ label: string; note?: string; movable?: boolean; canUp?: boolean; canDown?: boolean; highlight?: 'active' | 'warning' | 'error' | null }>()
const emit = defineEmits<{ up: []; down: []; remove: []; focus: [] }>()
const text = defineModel<string>({ required: true })
const t = de.careFees.texts
const id = useId()
const noteId = useId()
const field = useTemplateRef<HTMLTextAreaElement>('field')

const rows = computed(() => Math.min(12, Math.max(1, text.value.split('\n').length)))
/** As high as the text (long lines wrap). */
function grow() {
  const element = field.value
  if (!element) return
  element.style.height = 'auto'
  if (element.scrollHeight > 0) element.style.height = `${element.scrollHeight + 2}px`
}
onMounted(grow)
watch(text, grow, { flush: 'post' })

function focus() {
  field.value?.focus({ preventScroll: true })
  field.value?.scrollIntoView({ block: 'center' })
}
/** Puts a text where the cursor is (a placeholder's button) and the cursor behind it. */
async function insert(value: string) {
  const element = field.value
  const start = element?.selectionStart ?? text.value.length
  const end = element?.selectionEnd ?? start
  text.value = text.value.slice(0, start) + value + text.value.slice(end)
  await nextTick()
  element?.focus({ preventScroll: true })
  element?.setSelectionRange(start + value.length, start + value.length)
}
const up = useTemplateRef<{ $el: HTMLElement }>('up')
const down = useTemplateRef<{ $el: HTMLElement }>('down')
/** After a move the browser drops the focus: back to the same arrow, or to the text when it cannot go further. */
function focusMove(by: -1 | 1) {
  const button = (by === -1 ? up.value : down.value)?.$el as HTMLButtonElement | undefined
  if (button && !button.disabled) button.focus()
  else field.value?.focus({ preventScroll: true })
}
defineExpose({ focus, focusMove, insert })

const border = computed(() => ({
  active: 'border-sky-500', warning: 'border-amber-500 bg-amber-50', error: 'border-red-500',
})[props.highlight ?? 'active'])
</script>

<template>
  <div class="space-y-1">
    <div class="flex items-end gap-1">
      <label :for="id" class="min-w-0 flex-1 text-sm font-medium text-gray-700">{{ label }}</label>
      <template v-if="movable">
        <UButton ref="up" class="pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:justify-center" size="sm" color="neutral" variant="ghost" icon="i-lucide-chevron-up" :aria-label="t.upOf(label)" :title="t.up" :disabled="!canUp" @click="emit('up')" />
        <UButton ref="down" class="pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:justify-center" size="sm" color="neutral" variant="ghost" icon="i-lucide-chevron-down" :aria-label="t.downOf(label)" :title="t.down" :disabled="!canDown" @click="emit('down')" />
        <UButton class="pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:justify-center" size="sm" color="neutral" variant="ghost" icon="i-lucide-trash-2" :aria-label="t.removeOf(label)" :title="t.remove" @click="emit('remove')" />
      </template>
    </div>
    <p v-if="note" :id="noteId" class="text-xs text-gray-500">{{ note }}</p>
    <textarea
      :id="id" ref="field" v-model="text" :rows="rows" :maxlength="LETTER_LINE_MAX" :aria-describedby="note ? noteId : undefined"
      class="block w-full resize-none overflow-hidden rounded border px-2 py-1.5 text-base sm:text-sm" :class="highlight ? border : 'border-gray-300'" @focus="emit('focus')"
    />
    <slot />
  </div>
</template>
