<script setup lang="ts">
import {
  CHILD_IMPORT_LIMITS, missingImportFields, withFirstRowAsChild,
  type ChildImportField, type ChildImportFileDto, type ChildImportPreviewDto, type ChildImportResultDto, type ChildImportRowDto,
} from '#shared/domain/childImport'
import { de } from '~/locales/de'
import { errorCode, errorMessage } from '~/utils/errors'
import { formatDate } from '~/utils/format'
import { pickedFile } from '~/utils/uploads'

/**
 * „Kinder übernehmen“ (docs/BETRIEB.md „Kinder aus einer Excel-Liste übernehmen“): many children at once from an Excel
 * list or a CSV file, in four steps – upload (read on the server, never stored), assign the columns, check the preview
 * (errors red, existing children yellow, a tick per child), take over (all in one go). Leitung and Träger in the
 * office only; the server checks children.manage and refuses the tablet.
 */
const t = de.childImport
const { rights, onTablet } = useChildRights()
if (!rights.value?.isManager || onTablet.value) await navigateTo('/children')

const { activeName } = useFacilities()
const toast = useToast()
const confirm = useConfirm()

type Step = 'upload' | 'map' | 'preview' | 'done'
const step = ref<Step>('upload')
const STEPS: Step[] = ['upload', 'map', 'preview', 'done']

const file = ref<ChildImportFileDto | null>(null)
const mapping = ref<(ChildImportField | null)[]>([])
const preview = ref<ChildImportPreviewDto | null>(null)
const included = ref<Set<number>>(new Set())
const created = ref(0)
const createdPlanned = ref(0)
/** „Die erste Zeile ist schon ein Kind“: the file has no headings, the row read as them is the first child. */
const firstRowIsChild = ref(false)
const busy = ref<'reading' | 'checking' | 'creating' | null>(null)
const onlyProblems = ref(false)

// A list read or assigned asks before the page is left (nothing is stored until „Übernehmen“).
useDirty(() => step.value === 'map' || step.value === 'preview')
useUnsavedGuard()

/** The server's refusal as text: with the row, the limit or the reason its details carry. */
function importError(error: unknown): string {
  const details = (error as { data?: { data?: { details?: { line?: unknown; max?: unknown; reason?: unknown } } } } | null)?.data?.data?.details
  const code = errorCode(error)
  if (code === 'child_import_row_failed' && typeof details?.line === 'number') return t.rowFailed(details.line, String(details.reason ?? ''))
  if (code === 'child_import_too_many_rows' && typeof details?.max === 'number') return t.tooManyRows(details.max)
  if (code === 'child_import_too_many_columns' && typeof details?.max === 'number') return t.tooManyColumns(details.max)
  if (code === 'child_import_cell_too_long' && typeof details?.line === 'number' && typeof details.max === 'number') {
    return t.cellTooLong(details.line, details.max)
  }
  return errorMessage(error)
}

// ---- 1. upload ----------------------------------------------------------------

const fileInput = ref<HTMLInputElement | null>(null)
async function onFile(event: Event) {
  const picked = pickedFile(event, toast, CHILD_IMPORT_LIMITS.maxFileBytes)
  ;(event.target as HTMLInputElement).value = ''
  if (!picked) return
  busy.value = 'reading'
  try {
    const body = new FormData()
    body.append('file', picked)
    const read = await $fetch<ChildImportFileDto>('/api/children/import/parse', { method: 'POST', body })
    file.value = read
    firstRowIsChild.value = false
    mapping.value = [...read.mapping]
    preview.value = null
    step.value = 'map'
  }
  catch (error) {
    toast.add({ title: importError(error), color: 'error' })
  }
  finally {
    busy.value = null
  }
}

// ---- 2. assignment --------------------------------------------------------------

/** The table as it is sent: the file's, or with its first row as a child. */
const table = computed(() => {
  if (!file.value) return null
  return firstRowIsChild.value ? withFirstRowAsChild(file.value) : { headings: file.value.headings, rows: file.value.rows, lines: file.value.lines }
})

/** The fields by their part of the list, for the select's groups. */
const fieldGroups = computed(() => {
  const groups: { label: string; fields: { key: string; label: string }[] }[] = []
  for (const field of file.value?.fields ?? []) {
    let group = groups.find(entry => entry.label === field.group)
    if (!group) groups.push(group = { label: field.group, fields: [] })
    group.fields.push({ key: field.key, label: field.label })
  }
  return groups
})
/** Up to three values of the column, as an example. */
function examples(column: number): string {
  const values = (table.value?.rows ?? []).map(row => row[column] ?? '').filter(value => value !== '')
  return values.slice(0, 3).map(value => (value.length > 40 ? `${value.slice(0, 40)} …` : value)).join(' · ')
}
/** A field goes to one column only: choosing it here takes it from the column that had it. */
function choose(column: number, value: string) {
  const field = value === '' ? null : value
  mapping.value = mapping.value.map((current, index) => (index === column ? field : current === field ? null : current))
}
const missing = computed(() => missingImportFields(mapping.value))
const noEntryColumn = computed(() => !mapping.value.includes('entryDate'))

function tableBody() {
  return { ...table.value!, mapping: mapping.value }
}

async function toPreview() {
  if (!file.value || missing.value.length > 0) return
  busy.value = 'checking'
  try {
    const checked = await $fetch<ChildImportPreviewDto>('/api/children/import/preview', { method: 'POST', body: tableBody() })
    preview.value = checked
    included.value = new Set(checked.rows.filter(row => row.status === 'ok').map(row => row.index))
    onlyProblems.value = false
    step.value = 'preview'
  }
  catch (error) {
    toast.add({ title: importError(error), color: 'error' })
  }
  finally {
    busy.value = null
  }
}

// ---- 3. preview -----------------------------------------------------------------

const creatable = computed(() => (preview.value?.rows ?? []).filter(row => row.status === 'ok'))
const toCreate = computed(() => creatable.value.filter(row => included.value.has(row.index)).length)
const skipped = computed(() => (preview.value?.rows.length ?? 0) - toCreate.value)
const shownRows = computed(() => (preview.value?.rows ?? [])
  .filter(row => !onlyProblems.value || row.status !== 'ok' || !included.value.has(row.index)))

function toggle(row: ChildImportRowDto, value: boolean | 'indeterminate') {
  const next = new Set(included.value)
  if (value === true) next.add(row.index)
  else next.delete(row.index)
  included.value = next
}
function selectAll(all: boolean) {
  included.value = new Set(all ? creatable.value.map(row => row.index) : [])
}
function statusText(row: ChildImportRowDto): string {
  if (row.status !== 'ok') return row.problems.join(' · ')
  return included.value.has(row.index) ? [t.statusOk, ...row.notes].join(' · ') : t.statusUnticked
}
const rowClass = (row: ChildImportRowDto) => (row.status === 'error' ? 'bg-red-50' : row.status === 'duplicate' ? 'bg-amber-50' : '')
const statusClass = (row: ChildImportRowDto) => (row.status === 'error'
  ? 'text-red-800'
  : row.status === 'duplicate' ? 'text-amber-900' : included.value.has(row.index) ? 'text-green-800' : 'text-gray-500')

async function submit() {
  if (!file.value || toCreate.value === 0) return
  if (!await confirm(t.confirm(toCreate.value), { confirmLabel: t.confirmLabel, danger: false })) return
  busy.value = 'creating'
  try {
    const result = await $fetch<ChildImportResultDto>('/api/children/import', {
      method: 'POST', body: { ...tableBody(), include: [...included.value].sort((a, b) => a - b) },
    })
    created.value = result.created
    createdPlanned.value = result.planned
    // Leaving to the list is free now: the step is no longer dirty.
    step.value = 'done'
    file.value = null
    preview.value = null
    await refreshNuxtData(['children-active', 'children-overview', 'children-birthdays'])
  }
  catch (error) {
    toast.add({ title: importError(error), color: 'error' })
  }
  finally {
    busy.value = null
  }
}

function restart() {
  file.value = null
  preview.value = null
  mapping.value = []
  step.value = 'upload'
}

const th = 'px-2 py-1.5 text-left font-medium'
const td = 'px-2 py-1.5 align-top'
</script>

<template>
  <div class="max-w-6xl space-y-4">
    <UButton color="neutral" variant="ghost" size="xs" icon="i-lucide-arrow-left" :label="t.back" to="/children" />
    <div class="flex items-center gap-2">
      <h1 class="text-xl font-semibold">{{ t.title }}</h1>
      <HelpLink topic="childImport" />
    </div>
    <p v-if="activeName" class="rounded-lg bg-sky-50 px-3 py-2 text-sm font-medium text-sky-900 ring-1 ring-sky-200">{{ t.createIn(activeName) }}</p>

    <ol class="flex flex-wrap gap-2 text-sm" :aria-label="t.title">
      <li
        v-for="(key, index) in STEPS" :key="key" class="rounded-full px-3 py-1 ring-1"
        :class="key === step ? 'bg-sky-600 text-white ring-sky-600' : STEPS.indexOf(step) > index ? 'bg-white text-gray-700 ring-gray-300' : 'bg-white text-gray-400 ring-gray-200'"
        :aria-current="key === step ? 'step' : undefined"
      >
        {{ index + 1 }}. {{ t.steps[key] }}
      </li>
    </ol>

    <!-- 1. Datei hochladen -->
    <section v-if="step === 'upload'" class="space-y-3 rounded-lg bg-white p-4 ring-1 ring-gray-200">
      <p class="text-sm">{{ t.intro }}</p>
      <div class="space-y-1 text-sm">
        <p class="font-medium">{{ t.howTo }}</p>
        <ul class="list-disc space-y-0.5 pl-5 text-gray-700">
          <li v-for="item in t.howToItems" :key="item">{{ item }}</li>
        </ul>
      </div>
      <div class="space-y-1">
        <p class="text-sm font-medium">{{ t.exampleTitle }}</p>
        <div class="overflow-x-auto">
          <table class="min-w-max border-collapse text-xs">
            <tbody>
              <tr v-for="(line, index) in t.example" :key="index" :class="index === 0 ? 'bg-gray-100 font-medium' : ''">
                <td v-for="cell in line" :key="cell" class="border border-gray-300 px-2 py-1">{{ cell }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <p class="text-xs text-gray-500">{{ t.skippedRules }}</p>
      <input ref="fileInput" type="file" accept=".xlsx,.csv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" class="hidden" @change="onFile">
      <UButton icon="i-lucide-upload" :label="t.pick" :loading="busy === 'reading'" :disabled="busy !== null" class="min-h-11" @click="fileInput?.click()" />
      <p v-if="busy === 'reading'" class="text-sm text-gray-500" role="status">{{ t.reading }}</p>
    </section>

    <!-- 2. Spalten zuordnen -->
    <section v-else-if="step === 'map' && file" class="space-y-3 rounded-lg bg-white p-4 ring-1 ring-gray-200">
      <p class="text-sm font-medium">{{ t.fileRead(file.fileName, table?.rows.length ?? 0) }}</p>
      <p class="text-sm text-gray-600">{{ t.mapHint }}</p>
      <p v-if="file.remembered" class="rounded bg-sky-50 px-3 py-2 text-sm text-sky-900 ring-1 ring-sky-200">{{ t.remembered }}</p>
      <p v-if="file.headingsLookLikeData && !firstRowIsChild" class="rounded bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200" role="alert">
        {{ t.headingsLookLikeData }}
      </p>
      <UCheckbox v-model="firstRowIsChild" :label="t.firstRowIsChild" :disabled="busy !== null" />
      <div class="overflow-x-auto">
        <table class="w-full text-sm">
          <thead class="bg-gray-50 text-gray-600">
            <tr>
              <th :class="th">{{ t.column }}</th>
              <th :class="th">{{ t.examples }}</th>
              <th :class="th">{{ t.becomes }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(heading, column) in table?.headings ?? []" :key="column" class="border-t border-gray-100" :class="mapping[column] ? '' : 'text-gray-500'">
              <td :class="td" class="font-medium">{{ heading }}</td>
              <td :class="td" class="max-w-xs break-words text-xs text-gray-500">{{ examples(column) }}</td>
              <td :class="td">
                <select
                  :value="mapping[column] ?? ''" class="h-9 w-full min-w-56 rounded-md border border-gray-300 bg-white px-2 text-sm"
                  :aria-label="`${t.becomes} ${heading}`" @change="choose(column, ($event.target as HTMLSelectElement).value)"
                >
                  <option value="">{{ t.skip }}</option>
                  <optgroup v-for="group in fieldGroups" :key="group.label" :label="group.label">
                    <option v-for="field in group.fields" :key="field.key" :value="field.key">{{ field.label }}</option>
                  </optgroup>
                </select>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="missing.length" class="rounded bg-red-50 px-3 py-2 text-sm text-red-800 ring-1 ring-red-200" role="alert">{{ t.missing(missing.join(', ')) }}</p>
      <p v-if="noEntryColumn" class="rounded bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200">{{ t.noEntryColumn }}</p>
      <div class="flex flex-wrap gap-2">
        <UButton icon="i-lucide-arrow-right" :label="t.toPreview" :loading="busy === 'checking'" :disabled="busy !== null || missing.length > 0" class="min-h-11" @click="toPreview" />
        <UButton color="neutral" variant="outline" icon="i-lucide-file-up" :label="t.otherFile" :disabled="busy !== null" class="min-h-11" @click="restart" />
      </div>
      <p v-if="busy === 'checking'" class="text-sm text-gray-500" role="status">{{ t.checking }}</p>
    </section>

    <!-- 3. Vorschau prüfen -->
    <section v-else-if="step === 'preview' && preview" class="space-y-3 rounded-lg bg-white p-4 ring-1 ring-gray-200">
      <p class="text-base font-semibold" role="status">{{ t.summary(toCreate, skipped) }}</p>
      <p class="text-sm text-gray-600">{{ t.previewHint }}</p>
      <div class="flex flex-wrap items-center gap-2">
        <UButton size="xs" color="neutral" variant="outline" :label="t.selectAll" :disabled="busy !== null" @click="selectAll(true)" />
        <UButton size="xs" color="neutral" variant="outline" :label="t.selectNone" :disabled="busy !== null" @click="selectAll(false)" />
        <UButton
          size="xs" color="neutral" variant="ghost" :label="onlyProblems ? t.filterAll : t.filterProblems"
          :icon="onlyProblems ? 'i-lucide-list' : 'i-lucide-filter'" @click="onlyProblems = !onlyProblems"
        />
      </div>
      <div class="max-h-[60vh] overflow-auto rounded ring-1 ring-gray-200">
        <table class="w-full text-sm">
          <thead class="sticky top-0 bg-gray-50 text-gray-600">
            <tr>
              <th :class="th">{{ t.cols.include }}</th>
              <th :class="th">{{ t.cols.line }}</th>
              <th :class="th">{{ t.cols.name }}</th>
              <th :class="th">{{ t.cols.birthDate }}</th>
              <th :class="th">{{ t.cols.group }}</th>
              <th :class="th">{{ t.cols.contacts }}</th>
              <th :class="th">{{ t.cols.status }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in shownRows" :key="row.index" class="border-t border-gray-100" :class="rowClass(row)">
              <td :class="td">
                <UCheckbox
                  v-if="row.status === 'ok'" :model-value="included.has(row.index)" :aria-label="`${t.cols.include}: ${row.name}`"
                  :disabled="busy !== null" @update:model-value="toggle(row, $event)"
                />
                <UIcon v-else :name="row.status === 'error' ? 'i-lucide-circle-x' : 'i-lucide-copy'" class="size-4" :class="statusClass(row)" aria-hidden="true" />
              </td>
              <td :class="td" class="tabular-nums text-gray-500">{{ row.line }}</td>
              <td :class="td" class="font-medium">{{ row.name }}</td>
              <td :class="td" class="tabular-nums">{{ row.birthDate ? formatDate(row.birthDate) : '–' }}</td>
              <td :class="td">{{ row.group || '–' }}</td>
              <td :class="td" class="tabular-nums">{{ row.contacts }}</td>
              <td :class="td" :style="{ minWidth: '14rem' }" class="text-xs" :class="statusClass(row)">{{ statusText(row) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="flex flex-wrap gap-2">
        <UButton icon="i-lucide-user-plus" :label="t.submit(toCreate)" :loading="busy === 'creating'" :disabled="busy !== null || toCreate === 0" class="min-h-11" @click="submit" />
        <UButton color="neutral" variant="outline" icon="i-lucide-arrow-left" :label="t.backToMap" :disabled="busy !== null" class="min-h-11" @click="step = 'map'" />
        <UButton color="neutral" variant="ghost" icon="i-lucide-file-up" :label="t.otherFile" :disabled="busy !== null" class="min-h-11" @click="restart" />
      </div>
      <p v-if="busy === 'creating'" class="text-sm text-gray-500" role="status">{{ t.creating }}</p>
    </section>

    <!-- 4. Übernommen -->
    <section v-else-if="step === 'done'" class="space-y-3 rounded-lg bg-white p-4 ring-1 ring-gray-200">
      <p class="text-base font-semibold text-green-800" role="status">{{ t.done(created) }}</p>
      <p v-if="createdPlanned > 0" class="rounded bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200">{{ t.donePlanned(createdPlanned) }}</p>
      <p class="text-sm text-gray-600">{{ t.doneHint }}</p>
      <div class="flex flex-wrap gap-2">
        <UButton icon="i-lucide-users" :label="t.toList" to="/children?tab=list" class="min-h-11" />
        <UButton v-if="createdPlanned > 0" color="neutral" variant="outline" icon="i-lucide-calendar-clock" :label="t.toPlanned" to="/children?tab=planned" class="min-h-11" />
        <UButton color="neutral" variant="outline" icon="i-lucide-file-up" :label="t.again" class="min-h-11" @click="restart" />
      </div>
    </section>
  </div>
</template>
