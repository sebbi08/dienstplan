<script setup lang="ts">
import { de } from '~/locales/de'

/**
 * „+ zweite Pause“ and the „2. Pause von / bis“ fields of the entry dialogs (two cells of their two-column grid). The
 * fields show once the link is pressed, or when the dialog opens with a second break; empty fields = none. Saved as the
 * day's separate break („Zusätzliche Pause“), so everything counts it as before.
 */
/** `problem`: what is wrong with the typed second break (secondBreakProblem), shown in place of the live line's numbers. */
defineProps<{ problem?: string | null }>()
const start = defineModel<string>('start', { required: true })
const end = defineModel<string>('end', { required: true })
const shown = defineModel<boolean>('shown', { required: true })
/** Only a press of the link moves the focus to the new field (an opening dialog keeps it on „Von“). */
const pressed = ref(false)

watch(shown, (value) => {
  if (!value) pressed.value = false
})

function reveal() {
  pressed.value = true
  shown.value = true
}
</script>

<template>
  <template v-if="shown">
    <UFormField :label="de.modal.break2Start"><TimeInput v-model="start" :autofocus="pressed" /></UFormField>
    <UFormField :label="de.modal.break2End"><TimeInput v-model="end" /></UFormField>
    <p class="col-span-2 text-xs text-gray-500">{{ de.modal.secondBreakHint }}</p>
    <p v-if="problem" class="col-span-2 text-sm text-amber-700" aria-live="polite">{{ problem }}</p>
  </template>
  <div v-else class="col-span-2 -mt-1">
    <UButton variant="link" size="sm" class="px-0" :label="de.modal.addSecondBreak" @click="reveal" />
  </div>
</template>
