<script setup lang="ts">
import type { DataExportPerson } from '#shared/domain/dataExport'
import { de } from '~/locales/de'
import { errorMessage } from '~/utils/errors'

/**
 * „Datenschutz & Löschen“ → Datenauskunft (the Träger, retention.delete): choose a child or an employee of any facility
 * and download their data as a ZIP (Art. 15/20 DSGVO; server/services/dataExport.ts). The download is a plain link, so
 * the browser streams the file to disk; the server checks the right again and writes the Zugriffsprotokoll.
 */
const t = de.dataExport
const { data, error } = await useFetch<{ children: DataExportPerson[]; employees: DataExportPerson[] }>('/api/retention/export-people')

const kind = ref<'child' | 'employee'>('child')
const kindItems = [{ value: 'child', label: t.kinds.child }, { value: 'employee', label: t.kinds.employee }]
/** The chosen person as `kind:id` (an account without employee is `user:id`). */
const chosen = ref<string | undefined>()
watch(kind, () => { chosen.value = undefined })

const items = computed(() => ((kind.value === 'child' ? data.value?.children : data.value?.employees) ?? [])
  .map(person => ({ value: `${person.kind}:${person.id}`, label: person.name, description: person.detail })))
const href = computed(() => {
  if (!chosen.value) return undefined
  const [personKind, id] = chosen.value.split(':')
  return `/api/retention/export?kind=${personKind}&id=${id}`
})
const started = ref(false)
watch(chosen, () => { started.value = false })
</script>

<template>
  <section class="space-y-4 rounded-lg bg-white p-4 ring-1 ring-gray-200">
    <h2 class="font-semibold">{{ t.title }}</h2>
    <MoreHint class="text-sm text-gray-600" :text="t.intro" :more="t.introMore" />
    <UAlert v-if="error" color="error" variant="soft" :title="errorMessage(error)" />
    <template v-else>
      <UFormField :label="t.kind">
        <URadioGroup v-model="kind" orientation="horizontal" :items="kindItems" />
      </UFormField>
      <UFormField :label="t.person" :help="kind === 'child' ? t.childHint : t.employeeHint">
        <USelectMenu
          v-model="chosen" :items="items" value-key="value" class="w-full max-w-md" :placeholder="t.choose"
          :loading="!data" :search-input="{ placeholder: t.search }"
        >
          <template #empty>{{ t.none }}</template>
        </USelectMenu>
      </UFormField>
      <UAlert color="warning" variant="soft" icon="i-lucide-shield-alert" :title="t.safetyTitle" :description="t.safety" />
      <div class="flex flex-wrap items-center gap-3">
        <a
          v-if="href" :href="href" download
          class="inline-flex items-center gap-1 rounded-md bg-sky-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-sky-700"
          @click="started = true"
        >
          <UIcon name="i-lucide-download" /> {{ t.create }}
        </a>
        <UButton v-else icon="i-lucide-download" :label="t.create" disabled />
        <p v-if="started" class="text-sm text-gray-600" role="status">{{ t.creating }}</p>
      </div>
    </template>
  </section>
</template>
