<script setup lang="ts">
import { de } from '~/locales/de'

/**
 * The standard text of one letter in Einstellungen → Einrichtung → „Briefe“: whether the facility has its own,
 * „Ursprünglichen Text wiederherstellen“ (asks first) and, opened, the editor (slot: LetterTemplateEditor).
 */
defineProps<{ title: string; hint: string; more: string; own: boolean; problem: string | null }>()
const emit = defineEmits<{ restore: [] }>()
const t = de.careFees.letters
const open = ref(false)
const confirm = useConfirm()
async function restore() {
  if (await confirm(t.restoreConfirm, { confirmLabel: t.restoreYes })) emit('restore')
}
</script>

<template>
  <section class="space-y-3 border-t border-gray-200 pt-4">
    <h3 class="font-medium">{{ title }}</h3>
    <MoreHint class="text-xs text-gray-500" :text="hint" :more="more" />
    <p class="text-sm">{{ own ? t.textOwn : t.textOriginal }}</p>
    <div class="flex flex-wrap gap-2">
      <UButton
        color="neutral" variant="outline" class="min-h-11" :icon="open ? 'i-lucide-chevron-up' : 'i-lucide-pencil'" :label="open ? t.textClose : t.textOpen"
        :aria-expanded="open" @click="open = !open"
      />
      <UButton v-if="own" color="neutral" variant="outline" class="min-h-11" icon="i-lucide-rotate-ccw" :label="t.restore" @click="restore" />
    </div>
    <slot v-if="open" />
    <p v-if="problem" class="text-sm font-medium text-red-700">{{ problem }}</p>
  </section>
</template>
