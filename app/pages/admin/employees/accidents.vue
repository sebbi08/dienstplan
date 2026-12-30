<script setup lang="ts">
import { de } from '~/locales/de'

/**
 * Mitarbeitende → „Unfälle“ (accidents.manage): the employees' accident reports of a year with the printable list. The
 * children's are the tab „Unfälle“ of Kinder; the former page Mehr → „Unfälle“ (/admin/accidents) sends to one of them.
 */
useHead({ title: de.nav.accidents })
const tabs = useStaffAreaTabs()
</script>

<template>
  <div class="max-w-5xl space-y-4">
    <AreaTabs :tabs="tabs" />
    <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
      <h1 class="text-2xl font-semibold">{{ de.nav.accidents }}</h1>
      <VisibilityBadge right="accidents.manage" self />
    </div>
    <AccidentsYearList subject="employee" />
  </div>
</template>
