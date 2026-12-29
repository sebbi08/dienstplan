<script setup lang="ts">
import { todayIso } from '#shared/domain/dates'
import type { OnboardingOverviewDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { formatDate } from '~/utils/format'

/**
 * Mitarbeitende → Unterschriften: the running Einarbeitungs-Checklisten with their progress and whose signature is
 * missing; the name leads to the person's tab „Nachweise“. Nothing without a running one.
 */
const t = de.onboarding.overview
const { data } = useFetch<OnboardingOverviewDto[]>('/api/onboarding-checklists', { key: 'onboarding-checklists', default: () => [] })
const personLink = (employeeId: number) => ({ path: `/admin/employees/${employeeId}`, query: { tab: 'records' } })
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
        <p class="text-sm text-gray-700">{{ t.waiting(row.openForPerson, row.waitingFor) }}</p>
      </li>
    </ul>
  </section>
</template>
