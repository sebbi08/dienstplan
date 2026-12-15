<script setup lang="ts">
import type { TabletStaffEmergencyDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { errorMessage } from '~/utils/errors'

/**
 * The tile „Notfallkontakte Team“ at the unlocked tablet and the list behind it: the colleagues who agreed, with their
 * contacts as phone links (big touch targets). The server asks for the unlock again on every request (403 tablet_locked
 * otherwise) and returns nothing but names, relations and numbers; a withdrawal is gone with the next opening. The start
 * page has its own tile for it (name and PIN, without unlocking: pages/terminal.vue).
 */
/** `compact`: a small button for the unlock bar (reachable from every unlocked page) instead of the big tile. */
defineProps<{ compact?: boolean }>()
const t = de.staffEmergency
const open = ref(false)
const rows = ref<TabletStaffEmergencyDto[]>([])
const failure = ref('')
const loading = ref(false)

async function show() {
  open.value = true
  failure.value = ''
  loading.value = true
  rows.value = []
  try {
    rows.value = await $fetch<TabletStaffEmergencyDto[]>('/api/terminal/staff-emergency-contacts')
  }
  catch (caught) {
    failure.value = errorMessage(caught)
  }
  finally {
    loading.value = false
  }
}
</script>

<template>
  <UButton v-if="compact" size="lg" color="neutral" variant="outline" icon="i-lucide-phone-call" :label="t.tile" @click="show" />
  <button
    v-else type="button" class="flex min-h-14 w-full items-center justify-center gap-3 rounded-xl bg-white px-4 py-3 text-lg font-semibold ring-1 ring-gray-200 hover:bg-sky-50"
    @click="show"
  >
    <UIcon name="i-lucide-phone-call" class="size-7 text-sky-700" aria-hidden="true" />
    {{ t.tile }}
  </button>
  <UModal v-model:open="open" :title="t.tabletTitle" :ui="{ content: 'max-w-3xl' }">
    <template #body>
      <p class="mb-3 text-sm text-gray-500">{{ t.tabletHint }}</p>
      <UAlert v-if="failure" color="warning" variant="soft" :title="failure" />
      <p v-else-if="loading" class="text-gray-500">{{ t.loading }}</p>
      <TerminalStaffEmergencyList v-else :rows="rows" />
      <div class="mt-4">
        <UButton size="xl" color="neutral" variant="outline" :label="t.close" @click="open = false" />
      </div>
    </template>
  </UModal>
</template>
