<script setup lang="ts">
import { mayRequestCertificate } from '#shared/domain/certificateLetter'
import { de } from '~/locales/de'

/**
 * „Führungszeugnis anfordern“ with its window, for an employee or, without `employeeId`, for a person who is not in the
 * app yet. Shown to Leitung and Träger only (the server checks the role as well).
 */
defineProps<{ employeeId?: number }>()
const { user } = useUserSession()
const open = ref(false)
</script>

<template>
  <template v-if="mayRequestCertificate(user?.role)">
    <UButton color="neutral" variant="outline" icon="i-lucide-file-badge" :label="de.careFees.certificate.button" @click="open = true" />
    <EmployeesCertificateLetterDialog v-if="open" v-model:open="open" :employee-id="employeeId" />
  </template>
</template>
