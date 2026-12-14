<script setup lang="ts">
import type { DataExportPeople } from '#shared/domain/dataExport'
import { de } from '~/locales/de'
import { errorMessage, errorTextOf } from '~/utils/errors'

/**
 * „Datenschutz & Löschen“ → Datenauskunft (the Träger, retention.delete): choose a child, an employee, an applicant never
 * hired or a family of an Infogespräch, of any facility, and download their data as a ZIP (Art. 15/20 DSGVO;
 * server/services/dataExport.ts). The page fetches the file itself (the server refuses requests of other sites), so it
 * can show the progress, an error, and „fertig“ only once the file is there. The whole ZIP is held in memory before it
 * is saved (Chrome spills large blobs to disk); fine for the usual sizes of a record.
 */
const t = de.dataExport
const { data, error } = await useFetch<DataExportPeople>('/api/retention/export-people')

type Choice = 'child' | 'employee' | 'applicant' | 'infoVisit'
const kind = ref<Choice>('child')
const kindItems = (['child', 'employee', 'applicant', 'infoVisit'] as const).map(value => ({ value, label: t.kinds[value] }))
const hints: Record<Choice, string> = { child: t.childHint, employee: t.employeeHint, applicant: t.applicantHint, infoVisit: t.infoVisitHint }
const lists: Record<Choice, keyof DataExportPeople> = { child: 'children', employee: 'employees', applicant: 'applicants', infoVisit: 'infoVisits' }
/** The chosen person as `kind:id` (an account without employee is `user:id`). */
const chosen = ref<string | undefined>()
watch(kind, () => { chosen.value = undefined })

const items = computed(() => (data.value?.[lists[kind.value]] ?? [])
  .map(person => ({ value: `${person.kind}:${person.id}`, label: person.name, description: person.detail })))

type Status = { state: 'idle' } | { state: 'working' } | { state: 'done'; name: string } | { state: 'failed'; text: string }
const status = ref<Status>({ state: 'idle' })
watch(chosen, () => { status.value = { state: 'idle' } })

/** The UTF-8 file name of `Content-Disposition` (`filename*`), else the ASCII one. */
function fileNameOf(header: string | null): string {
  const utf8 = header?.match(/filename\*=UTF-8''([^;]+)/i)?.[1]
  if (utf8) {
    try {
      return decodeURIComponent(utf8)
    }
    catch { /* the ASCII name below */ }
  }
  return header?.match(/filename="([^"]+)"/i)?.[1] ?? 'Datenauskunft.zip'
}

async function create() {
  if (!chosen.value || status.value.state === 'working') return
  const [personKind, id] = chosen.value.split(':')
  status.value = { state: 'working' }
  try {
    // The header tells the server the app's own page asks (server/lib/documentHttp.ts, refuseWithoutPageHeader).
    const response = await fetch(`/api/retention/export?kind=${personKind}&id=${id}`, { credentials: 'same-origin', headers: { 'x-data-export': '1' } })
    if (!response.ok) {
      const body = await response.json().catch(() => null) as { data?: { code?: string } } | null
      status.value = { state: 'failed', text: errorTextOf(body?.data?.code) }
      return
    }
    const name = fileNameOf(response.headers.get('content-disposition'))
    const link = document.createElement('a')
    link.href = URL.createObjectURL(await response.blob())
    link.download = name
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
    status.value = { state: 'done', name }
  }
  catch (failure) {
    status.value = { state: 'failed', text: errorMessage(failure) }
  }
}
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
      <UFormField :label="t.person" :help="hints[kind]">
        <USelectMenu
          v-model="chosen" :items="items" value-key="value" class="w-full max-w-md" :placeholder="t.choose"
          :loading="!data" :search-input="{ placeholder: t.search }"
        >
          <template #empty>{{ t.none }}</template>
        </USelectMenu>
      </UFormField>
      <UAlert color="warning" variant="soft" icon="i-lucide-shield-alert" :title="t.safetyTitle" :description="t.safety" />
      <div class="flex flex-wrap items-center gap-3">
        <UButton
          icon="i-lucide-download" :label="t.create" :disabled="!chosen" :loading="status.state === 'working'" @click="create"
        />
        <p v-if="status.state === 'working'" class="text-sm text-gray-600" role="status">{{ t.creating }}</p>
        <p v-else-if="status.state === 'done'" class="text-sm text-green-700" role="status">{{ t.done(status.name) }}</p>
        <p v-else-if="status.state === 'failed'" class="text-sm text-red-700" role="alert">{{ status.text }}</p>
      </div>
    </template>
  </section>
</template>
