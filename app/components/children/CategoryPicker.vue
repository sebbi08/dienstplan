<script setup lang="ts">
import { de } from '~/locales/de'
import { groupCount, groupState, partlyHints, withEntries, type MoveGroup } from '~/utils/childMoves'

/**
 * Items to tick per category (the facility move, the group change): each group with its own box – all, some („–“ with
 * „1 von 3“) or none – and an arrow that opens it to tick single items. A hint of all items stands at the group, one of
 * only some as „teils: …“ under the closed group and at the items once open. The opened items form a labelled group
 * for screen readers. `selected` holds the ticked keys („document:12“ …); each change is a new set.
 */
const props = defineProps<{ groups: MoveGroup[] }>()
const selected = defineModel<Set<string>>('selected', { required: true })
const m = de.childMove
const hint = 'text-xs text-amber-800'

/** The groups opened with the arrow: closed to begin with, and again for another list (e.g. another target). */
const opened = ref(new Set<string>())
watch(() => props.groups.map(group => group.key).join('|'), () => {
  opened.value = new Set()
})
function toggleOpen(key: string) {
  const next = new Set(opened.value)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  opened.value = next
}
const uid = useId()
const tick = (group: Pick<MoveGroup, 'entries'>, value: boolean | 'indeterminate') => {
  selected.value = withEntries(selected.value, group, value)
}
</script>

<template>
  <div v-for="(group, index) in groups" :key="group.key">
    <div class="flex items-center gap-1">
      <UCheckbox
        :model-value="groupState(group, selected)" class="min-h-11 items-center" :label="`${group.label} (${groupCount(group, selected)})`"
        :ui="{ label: 'font-medium' }" @update:model-value="value => tick(group, value)"
      />
      <UButton
        color="neutral" variant="ghost" size="sm" class="min-h-11 min-w-11 justify-center"
        :icon="opened.has(group.key) ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
        :aria-label="opened.has(group.key) ? m.collapse(group.label) : m.expand(group.label)" :aria-expanded="opened.has(group.key)"
        :aria-controls="`${uid}-${index}`" @click="toggleOpen(group.key)"
      />
    </div>
    <p v-if="group.hint" :class="hint" class="ml-7">{{ m.hints[group.hint] }}</p>
    <template v-if="!opened.has(group.key)">
      <p v-for="itemHint in partlyHints(group)" :key="itemHint" :class="hint" class="ml-7">{{ m.partly(m.hints[itemHint]) }}</p>
    </template>
    <div v-show="opened.has(group.key)" :id="`${uid}-${index}`" role="group" :aria-label="group.label" class="ml-7">
      <div v-for="entry in group.entries" :key="entry.key">
        <UCheckbox
          :model-value="selected.has(entry.key)" class="min-h-11 items-center" :label="entry.label"
          @update:model-value="value => tick({ entries: [entry] }, value)"
        />
        <p v-if="entry.hint" :class="hint" class="ml-7">{{ m.hints[entry.hint] }}</p>
      </div>
    </div>
  </div>
</template>
