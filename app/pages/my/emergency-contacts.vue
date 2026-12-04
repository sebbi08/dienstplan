<script setup lang="ts">
import { de } from '~/locales/de'

/**
 * Meins → Meine Notfallkontakte: the employee keeps their own emergency contacts (add, change, delete, order) and the
 * own switch for showing them at the tablet. Before, this sat on „Meine Pflichttermine“. Only with a linked employee
 * (the menu shows the entry only then; the API answers 403 otherwise, and the section hides).
 */
useHead({ title: de.nav.myEmergencyContacts })
const { user } = useUserSession()
</script>

<template>
  <div class="max-w-3xl space-y-4">
    <h1 class="text-2xl font-semibold">{{ de.nav.myEmergencyContacts }}</h1>
    <UAlert v-if="user?.employeeId == null" color="warning" variant="soft" :title="de.errors.no_employee" />
    <EmployeesEmergencyContactsSection v-else own />
  </div>
</template>
