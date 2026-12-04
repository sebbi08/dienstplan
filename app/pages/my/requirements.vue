<script setup lang="ts">
import type { MyRequirementsDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { errorMessage } from '~/utils/errors'
import { formatDate } from '~/utils/format'
import { intervalText, myDueKinds, myDueLine, myNextText } from '~/utils/requirements'

/**
 * The viewer's own mandatory appointments and trainings, read-only. On top a red box „Fällig“ with exactly what the
 * start page counts (overdue, or never entered after the first 4 weeks: „Betriebsarzt – seit 01.01.2026 fällig“,
 * „Erste-Hilfe-Kurs – noch nie, geplant am 15.12.2026“); „Nächster Termin“ names the appointment planned for the
 * person in the calendar („geplant am …“, as in the employee list), else the due date. The finer early warning (due
 * soon) stays with Leitung and Träger. The own emergency contacts have their own page (Meins → Meine Notfallkontakte).
 */
const { data, error } = await useFetch<MyRequirementsDto>('/api/my/requirements')
const due = computed(() => myDueKinds(data.value?.kinds ?? []))
</script>

<template>
  <div class="max-w-3xl space-y-4">
    <h1 class="text-2xl font-semibold">{{ de.requirements.myTitle }}</h1>
    <UAlert v-if="error" color="warning" variant="soft" :title="errorMessage(error)" />
    <template v-if="data">
      <section v-if="due.length" class="rounded-lg bg-red-50 p-4 ring-1 ring-red-300" aria-labelledby="my-requirements-due">
        <h2 id="my-requirements-due" class="flex items-center gap-2 font-semibold text-red-800">
          <UIcon name="i-lucide-circle-alert" class="size-5 shrink-0" aria-hidden="true" />{{ de.requirements.myDueTitle }}
        </h2>
        <ul class="mt-2 space-y-1 text-sm text-red-900">
          <li v-for="kind in due" :key="kind.type.id" class="break-words">{{ myDueLine(kind) }}</li>
        </ul>
        <p class="mt-2 text-xs text-red-800">{{ de.requirements.myDueHint }}</p>
      </section>
      <p class="text-sm text-gray-500">{{ de.requirements.myHint }}</p>
      <section class="rounded-lg bg-white p-4 ring-1 ring-gray-200">
        <h2 class="mb-2 font-semibold">{{ de.requirements.kinds }}</h2>
        <!-- A list, not a table: most employees read this on their phone. -->
        <ul class="divide-y divide-gray-100 text-sm">
          <li v-for="kind in data.kinds" :key="kind.type.id" class="py-2">
            <div class="flex flex-wrap items-baseline justify-between gap-x-3">
              <span class="font-medium">{{ kind.type.name }}</span>
              <span class="text-xs text-gray-500">{{ intervalText(kind.type.intervalMonths, kind.type.firstIntervalMonths) }}</span>
            </div>
            <dl class="mt-1 grid grid-cols-2 gap-x-3">
              <div>
                <dt class="text-xs text-gray-500">{{ de.requirements.lastDate }}</dt>
                <dd>{{ kind.lastDate ? formatDate(kind.lastDate) : de.requirements.none }}</dd>
              </div>
              <div>
                <dt class="text-xs text-gray-500">{{ de.requirements.myDueOn }}</dt>
                <dd :class="kind.due && !kind.planned ? 'font-medium text-red-700' : kind.planned ? 'text-sky-800' : ''">{{ myNextText(kind) }}</dd>
              </div>
            </dl>
          </li>
        </ul>
      </section>
      <section class="rounded-lg bg-white p-4 ring-1 ring-gray-200">
        <h2 class="mb-2 font-semibold">{{ de.requirements.trainings }}</h2>
        <p v-if="data.trainings.length === 0" class="text-sm text-gray-500">{{ de.requirements.noTrainings }}</p>
        <ul v-else class="divide-y divide-gray-100 text-sm">
          <li v-for="training in data.trainings" :key="training.id" class="flex gap-3 py-1.5">
            <span class="whitespace-nowrap">{{ formatDate(training.date) }}</span>
            <span>{{ training.title }}</span>
          </li>
        </ul>
      </section>
    </template>
  </div>
</template>
