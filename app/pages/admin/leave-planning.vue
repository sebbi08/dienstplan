<script setup lang="ts">
import { leavePlanningLocation } from '~/utils/areaTabs'

/**
 * The old address of „Urlaubsplanung“: now part of „Kalender & Urlaub“ – `?tab=all` its tab „Alle Anträge und Urlaube“,
 * anything else the year calendar with the open requests and the limit (bookmarks and old links keep working).
 */
definePageMeta({ redirect: to => leavePlanningLocation(to) })
</script>

<template>
  <div />
</template>
