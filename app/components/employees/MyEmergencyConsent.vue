<script setup lang="ts">
import type { EmergencyConsentDto } from '#shared/types/api'
import { de } from '~/locales/de'

/**
 * „Meins“ → „Meine Notfallkontakte“ (/my/emergency-contacts): the employee's own switch for showing their emergency contacts to
 * colleagues at the facility tablet (the contacts themselves are listed right above it, as the tablet would show them
 * except for the note). Only the employee themselves set it here (the API takes the employee from the session). The
 * switch takes effect at once.
 */
const { data: consent, error, refresh } = await useFetch<EmergencyConsentDto>('/api/my/emergency-consent')
const { busy, run } = useBusyAction(() => refresh())
const t = de.staffEmergency

function toggle(next: boolean) {
  run(() => $fetch<unknown>('/api/my/emergency-consent', { method: 'PUT', body: { consent: next } }), de.common.saved)
}
</script>

<template>
  <div v-if="consent && !error" class="space-y-2 rounded-md bg-gray-50 p-3 text-sm">
    <h3 class="font-medium">{{ t.myTitle }}</h3>
    <USwitch :model-value="consent.consent" :label="t.myLabel" :disabled="busy" @update:model-value="toggle($event)" />
    <p class="text-gray-500">{{ t.myHint }}</p>
  </div>
</template>
