<script setup lang="ts">
import { de } from '~/locales/de'

/**
 * „Rückgängig“ and „Wiederholen“ in the plan's header row (usePlanUndo; also Strg+Z / Strg+Y, handled by the page). The
 * tooltip and name tell which step (with ⌘ on a Mac); the label only on wide screens (the icon stays). Disabled while
 * there is nothing to undo (redo), while an edit or an undo is on its way. `refresh` reloads the plan afterwards.
 */
const props = defineProps<{ refresh: () => Promise<unknown> }>()
const { canUndo, canRedo, undoTitle, redoTitle, busy, undo, redo, detectPlatform } = usePlanUndo()
onMounted(detectPlatform)
</script>

<template>
  <div class="flex items-center gap-1 print:hidden" role="group" :aria-label="de.planUndo.group" :title="de.planUndo.hint">
    <UButton
      size="sm" color="neutral" variant="outline" icon="i-lucide-undo" data-plan-undo :disabled="!canUndo || busy"
      :aria-label="undoTitle" :title="undoTitle" @click="undo(props.refresh)"
    >
      <span class="hidden xl:inline">{{ de.planUndo.undo }}</span>
    </UButton>
    <UButton
      size="sm" color="neutral" variant="outline" icon="i-lucide-redo" data-plan-redo :disabled="!canRedo || busy"
      :aria-label="redoTitle" :title="redoTitle" @click="redo(props.refresh)"
    >
      <span class="hidden xl:inline">{{ de.planUndo.redo }}</span>
    </UButton>
  </div>
</template>
