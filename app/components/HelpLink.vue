<script setup lang="ts">
import { de } from '~/locales/de'
import { helpLinkTarget, type HelpTopic } from '~/utils/handbook'

/**
 * The small „?“ next to a page title: opens the matching chapter of the handbook (Träger and Leitung) or of the staff
 * guide (accounts with a linked employee) in a new tab, so nothing on the page gets lost. Nothing at the tablet.
 */
const props = defineProps<{ topic: HelpTopic }>()
const { user } = useUserSession()
const target = computed(() => (user.value
  ? helpLinkTarget(props.topic, { role: user.value.role, employeeId: user.value.employeeId ?? null })
  : null))
</script>

<template>
  <UButton
    v-if="target" :to="target" target="_blank" size="xs" color="neutral" variant="ghost" icon="i-lucide-circle-help"
    class="print:hidden" :aria-label="de.handbook.helpLink" :title="de.handbook.helpLink"
  />
</template>
