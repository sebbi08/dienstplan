<script setup lang="ts">
import { LETTER_ITEMS, type LetterItem } from '#shared/domain/careFees'
import { de } from '~/locales/de'

/**
 * Which parts of the letter settings a place of the letter shows (Kopf, Absenderzeile, Fußzeile) and in which order:
 * the ticked parts first in their order (▲/▼ move them), the others after them. The model is the ordered list of the
 * ticked parts; an empty list prints nothing there.
 */
const props = defineProps<{ label: string }>()
const model = defineModel<LetterItem[]>({ required: true })
const t = de.careFees.letters

const rows = computed(() => [...model.value, ...LETTER_ITEMS.filter(item => !model.value.includes(item))])
function toggle(item: LetterItem, on: boolean) {
  model.value = on ? [...model.value, item] : model.value.filter(entry => entry !== item)
}
function move(item: LetterItem, by: -1 | 1) {
  const list = [...model.value]
  const index = list.indexOf(item)
  const target = index + by
  if (index < 0 || target < 0 || target >= list.length) return
  list.splice(index, 1)
  list.splice(target, 0, item)
  model.value = list
}
</script>

<template>
  <fieldset class="space-y-1">
    <legend class="text-sm font-medium">{{ props.label }}</legend>
    <ul class="divide-y divide-gray-100 rounded border border-gray-200">
      <li v-for="item in rows" :key="item" class="flex items-center gap-2 px-2 py-1">
        <UCheckbox :model-value="model.includes(item)" :label="t.fields[item]" class="flex-1" @update:model-value="toggle(item, $event === true)" />
        <template v-if="model.includes(item)">
          <UButton
            size="xs" color="neutral" variant="ghost" icon="i-lucide-chevron-up" :aria-label="`${t.fields[item]}: ${t.up}`"
            :disabled="model.indexOf(item) === 0" @click="move(item, -1)"
          />
          <UButton
            size="xs" color="neutral" variant="ghost" icon="i-lucide-chevron-down" :aria-label="`${t.fields[item]}: ${t.down}`"
            :disabled="model.indexOf(item) === model.length - 1" @click="move(item, 1)"
          />
        </template>
      </li>
    </ul>
  </fieldset>
</template>
