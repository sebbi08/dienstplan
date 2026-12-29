<script setup lang="ts">
import { todayIso } from '#shared/domain/dates'
import type { OnboardingOverviewDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { formatDate } from '~/utils/format'
import { errorMessage } from '~/utils/errors'

/**
 * Mitarbeitende → Unterschriften: the running Einarbeitungs-Checklisten with their progress and whose signature is
 * missing, who of them cannot sign at all, and the finished ones without a filed PDF („PDF erstellen“); the name leads to
 * the person's tab „Nachweise“. Nothing without one of them.
 */
const t = de.onboarding.overview
const toast = useToast()
const { data, refresh } = useFetch<OnboardingOverviewDto[]>('/api/onboarding-checklists', { key: 'onboarding-checklists', default: () => [] })
const personLink = (employeeId: number) => ({ path: `/admin/employees/${employeeId}`, query: { tab: 'records' } })
/** Who should sign here and has neither an account nor a PIN. */
const withoutAccess = (row: OnboardingOverviewDto) => [...(row.noAccess ? [row.employeeName] : []), ...row.waitingFor.filter(person => person.noAccess).map(person => person.name)]

const busy = ref<number | null>(null)
async function createPdf(row: OnboardingOverviewDto) {
  if (busy.value !== null) return
  busy.value = row.checklistId
  try {
    await $fetch<{ documentId: number }>(`/api/employees/${row.employeeId}/onboarding/${row.checklistId}/pdf`, { method: 'POST' })
    toast.add({ title: de.onboarding.box.pdfCreated, color: 'success' })
  }
  catch (error) {
    toast.add({ title: errorMessage(error), color: 'error' })
  }
  finally {
    await refresh()
    busy.value = null
  }
}
</script>

<template>
  <section v-if="data.length" class="space-y-2 rounded-lg bg-white p-4 ring-1 ring-gray-200" aria-labelledby="onboarding-open-title">
    <h2 id="onboarding-open-title" class="text-lg font-semibold">{{ t.title }}</h2>
    <ul class="divide-y divide-gray-100">
      <li v-for="row in data" :key="row.checklistId" class="space-y-1 py-2">
        <div class="flex flex-wrap items-baseline gap-x-2">
          <NuxtLink :to="personLink(row.employeeId)" class="font-semibold text-sky-700 hover:underline">{{ row.employeeName }}</NuxtLink>
          <span class="text-sm text-gray-600">{{ t.line(row.name, formatDate(todayIso(new Date(row.startedAt)))) }}</span>
        </div>
        <OnboardingProgress :progress="row.progress" />
        <div v-if="row.pdfMissing" class="flex flex-wrap items-center gap-2">
          <p class="min-w-0 flex-1 basis-48 text-sm text-amber-800">{{ t.pdfMissing }}</p>
          <UButton size="xs" icon="i-lucide-file-check" :label="de.onboarding.box.createPdf" :loading="busy === row.checklistId" :disabled="busy !== null" @click="createPdf(row)" />
        </div>
        <template v-else>
          <p class="text-sm text-gray-700">{{ t.waiting(row.openForPerson, row.waitingFor) }}</p>
          <p v-if="withoutAccess(row).length" class="text-sm text-amber-800">{{ t.noAccess(withoutAccess(row)) }}</p>
        </template>
      </li>
    </ul>
  </section>
</template>
