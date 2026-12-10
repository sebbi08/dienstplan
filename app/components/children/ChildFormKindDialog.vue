<script setup lang="ts">
import { de } from '~/locales/de'

/**
 * The choice „Bogen“ / „PDF-Vorlage“ before an observation is started: „Bogen anlegen“ in „Beobachtungen“ and „Bogen
 * ausfüllen“ at a parent meeting (useObservationStart says when to ask). Choosing closes it and emits the kind.
 */
defineProps<{ title: string; description?: string }>()
const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{ choose: [kind: 'form' | 'pdf'] }>()
const c = de.childForms

function choose(kind: 'form' | 'pdf') {
  open.value = false
  emit('choose', kind)
}
</script>

<template>
  <UModal v-model:open="open" :title="title" :description="description ?? c.chooseKind">
    <template #body>
      <p v-if="description" class="mb-3 text-sm text-gray-600">{{ c.chooseKind }}</p>
      <div class="grid gap-2 sm:grid-cols-2">
        <button
          type="button" class="flex min-h-11 flex-col items-start gap-0.5 rounded-lg bg-white px-3 py-2 text-left text-sm ring-1 ring-gray-200 hover:bg-gray-50 focus-visible:outline-2 focus-visible:outline-primary"
          @click="choose('form')"
        >
          <span class="font-semibold">{{ c.kindForm }}</span>
          <span class="text-xs text-gray-600">{{ c.kindFormHint }}</span>
        </button>
        <button
          type="button" class="flex min-h-11 flex-col items-start gap-0.5 rounded-lg bg-white px-3 py-2 text-left text-sm ring-1 ring-gray-200 hover:bg-gray-50 focus-visible:outline-2 focus-visible:outline-primary"
          @click="choose('pdf')"
        >
          <span class="font-semibold">{{ c.kindPdf }}</span>
          <span class="text-xs text-gray-600">{{ c.kindPdfHint }}</span>
        </button>
      </div>
    </template>
  </UModal>
</template>
