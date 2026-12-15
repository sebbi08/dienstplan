<script setup lang="ts">
/**
 * „Datenschutzhinweise“ (or the Träger's text): a small link to the Träger's privacy notice, in a new tab without
 * passing on where it came from (rel noopener noreferrer). Nothing while no address is set (Mehr → Datenschutz &
 * Löschen → Datenschutzhinweise). On the login page, the tablet's start page and in the menu.
 */
const notice = usePrivacyNotice()
</script>

<template>
  <a
    v-if="notice" :href="notice.url" target="_blank" rel="noopener noreferrer" data-testid="privacy-notice-link"
    class="text-sm text-gray-600 underline-offset-2 hover:text-sky-700 hover:underline print:hidden"
  >{{ notice.label }}</a>
</template>
