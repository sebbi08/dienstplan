<script setup lang="ts">
import {
  CHILD_IMPORT_LIMITS, defaultMainSheet, importSheetProblems, isEmptyImportRow, missingImportFields, sheetMatchMode, withFirstRowAsChild,
  type ChildImportField, type ChildImportFileDto, type ChildImportInput, type ChildImportPreviewDto, type ChildImportResultDto,
  type ChildImportPersonDto, type ChildImportRowDto, type ChildImportSheetDto,
} from '#shared/domain/childImport'
import { de } from '~/locales/de'
import { importExample } from '~/utils/children'
import { errorCode, errorMessage } from '~/utils/errors'
import { formatDate } from '~/utils/format'
import { pickedFile } from '~/utils/uploads'

/**
 * „Kinder übernehmen“ (docs/BETRIEB.md „Kinder aus einer Excel-Liste übernehmen“): many children at once from an Excel
 * list or a CSV file – upload (read on the server, never stored), tick the sheets of a workbook with several, assign the
 * columns of each sheet (one is the Hauptblatt: a row per child; the others are matched to the children by a
 * Kind-Nummer or by name), check the preview (errors red, existing children and rows of other sheets without a child
 * yellow, a tick per child), take over (all in one go). Leitung and Träger in the office only; the server checks
 * children.manage, refuses the tablet and checks everything again.
 */
const t = de.childImport
const { rights, onTablet } = useChildRights()
if (!rights.value?.isManager || onTablet.value) await navigateTo('/children')

const { activeName } = useFacilities()
const toast = useToast()
const confirm = useConfirm()

type Step = 'upload' | 'sheets' | 'map' | 'preview' | 'done'
const step = ref<Step>('upload')

const file = ref<ChildImportFileDto | null>(null)
/** Per sheet of the file: ticked, its assignment, „Die erste Zeile ist schon ein Kind“. */
const ticked = ref<boolean[]>([])
const mappings = ref<(ChildImportField | null)[][]>([])
const firstRowIsChild = ref<boolean[]>([])
/** The Hauptblatt and the sheet shown in the step „Spalten zuordnen“ (indexes into the file's sheets). */
const mainSheet = ref(0)
const shownSheet = ref(0)
const preview = ref<ChildImportPreviewDto | null>(null)
const included = ref<Set<number>>(new Set())
/** What „Übernehmen“ answered, for the last step. */
const result = ref<ChildImportResultDto | null>(null)
const busy = ref<'reading' | 'checking' | 'creating' | null>(null)
const onlyProblems = ref(false)

// A list read or assigned asks before the page is left (nothing is stored until „Übernehmen“).
useDirty(() => step.value === 'sheets' || step.value === 'map' || step.value === 'preview')
useUnsavedGuard()

/** A sheet that can be taken: it has rows and no limit of its own refused it. */
const usable = (sheet: ChildImportSheetDto) => sheet.unusable === null && sheet.rows.length > 0
/** The step „Blätter auswählen“ is shown when there is something to choose: two sheets with rows (or a refused one). */
const chooseSheets = computed(() => (file.value?.sheets ?? []).filter(sheet => sheet.rows.length > 0 || sheet.unusable).length > 1)
const steps = computed<Step[]>(() => (chooseSheets.value ? ['upload', 'sheets', 'map', 'preview', 'done'] : ['upload', 'map', 'preview', 'done']))

/** The server's refusal as text: with the row, the limit, the sheet or the reason its details carry. */
function importError(error: unknown): string {
  const details = (error as { data?: { data?: { details?: { line?: unknown; max?: unknown; reason?: unknown; sheet?: unknown } } } } | null)?.data?.data?.details
  const code = errorCode(error)
  if (code === 'child_import_row_failed' && typeof details?.line === 'number') return t.rowFailed(details.line, String(details.reason ?? ''))
  if (code === 'child_import_too_many_rows' && typeof details?.max === 'number') return t.tooManyRows(details.max)
  if (code === 'child_import_too_many_columns' && typeof details?.max === 'number') return t.tooManyColumns(details.max)
  if (code === 'child_import_too_many_sheets' && typeof details?.max === 'number') return t.tooManySheets(details.max)
  if (code === 'child_import_sheet_unmatched' && typeof details?.sheet === 'string') return t.sheetUnmatched(details.sheet)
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
    // Ticked: every sheet with rows that Excel shows (a hidden one is often a list for drop-downs); else the first with rows.
    ticked.value = read.sheets.map(sheet => usable(sheet) && !sheet.hidden)
    if (!ticked.value.includes(true)) ticked.value = read.sheets.map((_, index) => index === read.sheets.findIndex(usable))
    mappings.value = read.sheets.map(sheet => [...sheet.mapping])
    firstRowIsChild.value = read.sheets.map(() => false)
    preview.value = null
    mainSheet.value = -1
    chooseMain()
    shownSheet.value = mainSheet.value
    step.value = chooseSheets.value ? 'sheets' : 'map'
  }
  catch (error) {
    toast.add({ title: importError(error), color: 'error' })
  }
  finally {
    busy.value = null
  }
}

// ---- 2. sheets ------------------------------------------------------------------

/** The ticked sheets (indexes into the file's sheets), in the order of the file. */
const selected = computed(() => ticked.value.flatMap((on, index) => (on ? [index] : [])))

/** The Hauptblatt stays when it is still ticked, else the first ticked one with a name and a birth date (or the first). */
function chooseMain() {
  if (selected.value.includes(mainSheet.value)) return
  mainSheet.value = selected.value[defaultMainSheet(selected.value.map(index => mappings.value[index]!))] ?? 0
}
function tick(index: number, value: boolean | 'indeterminate') {
  ticked.value = ticked.value.map((on, at) => (at === index ? value === true : on))
}
function toMap() {
  if (selected.value.length === 0) return
  chooseMain()
  shownSheet.value = mainSheet.value
  step.value = 'map'
}

// ---- 3. assignment --------------------------------------------------------------

/** A sheet's table as it is sent: the file's, or with its first row as a child. */
function tableOf(index: number) {
  const sheet = file.value!.sheets[index]!
  return firstRowIsChild.value[index] ? withFirstRowAsChild(sheet) : { headings: sheet.headings, rows: sheet.rows, lines: sheet.lines }
}
const shown = computed(() => (file.value && selected.value.includes(shownSheet.value)
  ? { index: shownSheet.value, sheet: file.value.sheets[shownSheet.value]!, table: tableOf(shownSheet.value) }
  : null))
/** Rows of the shown sheet with nothing to take over, as the columns are assigned now (prepared rows with only a number). */
const emptyRows = computed(() => (shown.value
  ? shown.value.table.rows.filter(row => isEmptyImportRow(row, mappings.value[shown.value!.index]!)).length
  : 0))
const several = computed(() => selected.value.length > 1)
const mainItems = computed(() => selected.value.map(index => ({ label: file.value!.sheets[index]!.name, value: String(index) })))
const mainModel = computed({
  get: () => String(mainSheet.value),
  set: (value: string) => {
    mainSheet.value = Number(value)
  },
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
/** Up to three values of the shown sheet's column, as an example; an IBAN only masked, whatever its column is assigned to. */
function examples(column: number): string {
  const ibanColumn = shown.value !== null && mappings.value[shown.value.index]![column] === 'iban'
  const values = (shown.value?.table.rows ?? []).map(row => row[column] ?? '').filter(value => value !== '')
  return values.slice(0, 3).map(value => importExample(value, ibanColumn)).join(' · ')
}
/** A field goes to one column of a sheet only: choosing it here takes it from the column that had it. */
function choose(sheet: number, column: number, value: string) {
  const field = value === '' ? null : value
  mappings.value = mappings.value.map((mapping, index) => (index !== sheet
    ? mapping
    : mapping.map((current, at) => (at === column ? field : current === field ? null : current))))
}
function setFirstRow(sheet: number, value: boolean | 'indeterminate') {
  firstRowIsChild.value = firstRowIsChild.value.map((on, index) => (index === sheet ? value === true : on))
}

/** What each ticked sheet still lacks (the Hauptblatt a name and birth date, the others a way to their child). */
const problems = computed(() => {
  if (!file.value) return []
  if (!several.value) {
    const missing = missingImportFields(mappings.value[mainSheet.value] ?? [])
    return missing.length > 0 ? [{ sheet: mainSheet.value, text: t.missing(missing.join(', ')) }] : []
  }
  const sheets = selected.value.map(index => ({ name: file.value!.sheets[index]!.name, mapping: mappings.value[index]! }))
  return importSheetProblems(sheets, selected.value.indexOf(mainSheet.value))
    .map(problem => ({ sheet: selected.value[problem.sheet]!, text: problem.text }))
})
const sheetHasProblem = (index: number) => problems.value.some(problem => problem.sheet === index)
const matchMode = computed(() => (shown.value && shown.value.index !== mainSheet.value
  ? sheetMatchMode(mappings.value[shown.value.index]!, mappings.value[mainSheet.value]!)
  : null))
/** Bezugspersonen without a column for one of the two: said once in the preview, nobody is guessed to have them. */
const custodyHint = computed(() => {
  if (!(preview.value?.rows ?? []).some(row => row.status === 'ok' && row.contacts > 0)) return ''
  const [guardian, pickUp] = ['isGuardian', 'mayPickUp']
    .map(part => !selected.value.some(index => mappings.value[index]!.some(field => field?.endsWith(`.${part}`))))
  return guardian || pickUp ? t.custodyHint(guardian!, pickUp!) : ''
})
const noEntryColumn = computed(() => !selected.value.some(index => mappings.value[index]!.includes('entryDate')))

function body(): ChildImportInput {
  const workbook = file.value!.workbook
  return {
    sheets: selected.value.map(index => ({ name: workbook ? file.value!.sheets[index]!.name : '', ...tableOf(index), mapping: mappings.value[index]! })),
    main: selected.value.indexOf(mainSheet.value),
  }
}

async function toPreview() {
  if (!file.value || problems.value.length > 0) return
  busy.value = 'checking'
  try {
    const checked = await $fetch<ChildImportPreviewDto>('/api/children/import/preview', { method: 'POST', body: body() })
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

// ---- 4. preview -----------------------------------------------------------------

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
/** A Bezugsperson: „Anna Sonne (Mutter) – Blatt „Eltern“, Zeile 4“; where from only with several sheets. */
function personText(person: ChildImportPersonDto): string {
  const name = person.name || t.personNoName
  const text = [person.relation ? `${name} (${person.relation})` : name, ...person.details].join(' · ')
  if (!several.value) return person.sources.length > 1 ? `${text} – ${t.personMerged(person.sources.length)}` : text
  const from = person.sources.join('; ')
  return person.sources.length > 1 ? `${text} – ${t.personMerged(person.sources.length)}: ${from}` : `${text} – ${from}`
}
function filledText(row: ChildImportRowDto): string {
  const parts = [...row.filled]
  if (row.sheets.length > 0) parts.push(t.fromSheets(row.sheets.map(name => `„${name}“`).join(', ')))
  return parts.join(' · ') || '–'
}
const rowClass = (row: ChildImportRowDto) => (row.status === 'error' ? 'bg-red-50' : row.status === 'duplicate' || row.status === 'left' ? 'bg-amber-50' : '')
const statusClass = (row: ChildImportRowDto) => (row.status === 'error'
  ? 'text-red-800'
  : row.status === 'duplicate' || row.status === 'left' ? 'text-amber-900' : included.value.has(row.index) ? 'text-green-800' : 'text-gray-500')

async function submit() {
  if (!file.value || toCreate.value === 0) return
  if (!await confirm(t.confirm(toCreate.value), { confirmLabel: t.confirmLabel, danger: false })) return
  busy.value = 'creating'
  try {
    result.value = await $fetch<ChildImportResultDto>('/api/children/import', {
      method: 'POST', body: { ...body(), include: [...included.value].sort((a, b) => a - b) },
    })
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
  ticked.value = []
  mappings.value = []
  firstRowIsChild.value = []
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
        v-for="(key, index) in steps" :key="key" class="rounded-full px-3 py-1 ring-1"
        :class="key === step ? 'bg-sky-600 text-white ring-sky-600' : steps.indexOf(step) > index ? 'bg-white text-gray-700 ring-gray-300' : 'bg-white text-gray-400 ring-gray-200'"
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

    <!-- 2. Blätter auswählen (only for a workbook with several sheets) -->
    <section v-else-if="step === 'sheets' && file" class="space-y-3 rounded-lg bg-white p-4 ring-1 ring-gray-200">
      <p class="text-sm">{{ t.sheetsIntro(file.fileName) }}</p>
      <ul class="divide-y divide-gray-100 rounded ring-1 ring-gray-200">
        <li v-for="(sheet, index) in file.sheets" :key="index" class="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm">
          <UCheckbox
            :model-value="ticked[index]" :disabled="!usable(sheet) || busy !== null" :label="sheet.name"
            @update:model-value="tick(index, $event)"
          />
          <span class="tabular-nums text-gray-500">{{ sheet.rows.length > 0 ? t.sheetRows(sheet.rows.length) : t.sheetEmpty }}</span>
          <span v-if="sheet.hidden" class="text-xs text-gray-500">{{ t.sheetHidden }}</span>
          <span v-if="sheet.unusable" class="text-xs text-red-800">{{ t.sheetUnusable(sheet.unusable) }}</span>
        </li>
      </ul>
      <p v-if="selected.length === 0" class="rounded bg-red-50 px-3 py-2 text-sm text-red-800 ring-1 ring-red-200" role="alert">{{ t.noSheetTicked }}</p>
      <div class="flex flex-wrap gap-2">
        <UButton icon="i-lucide-arrow-right" :label="t.toMap" :disabled="busy !== null || selected.length === 0" class="min-h-11" @click="toMap" />
        <UButton color="neutral" variant="outline" icon="i-lucide-file-up" :label="t.otherFile" :disabled="busy !== null" class="min-h-11" @click="restart" />
      </div>
    </section>

    <!-- 3. Spalten zuordnen -->
    <section v-else-if="step === 'map' && file" class="space-y-3 rounded-lg bg-white p-4 ring-1 ring-gray-200">
      <template v-if="several">
        <div class="space-y-1">
          <p class="text-sm font-medium">{{ t.mainSheet }}</p>
          <URadioGroup v-model="mainModel" orientation="horizontal" :items="mainItems" :disabled="busy !== null" />
          <p class="text-xs text-gray-600">{{ t.mainSheetHint }}</p>
        </div>
        <div class="flex flex-wrap gap-2" role="tablist" :aria-label="t.sheetTabs">
          <button
            v-for="index in selected" :key="index" type="button" role="tab" :aria-selected="index === shownSheet"
            class="flex min-h-9 items-center gap-1.5 rounded-full px-3 py-1 text-sm ring-1"
            :class="index === shownSheet ? 'bg-sky-600 text-white ring-sky-600' : 'bg-white text-gray-700 ring-gray-300 hover:bg-gray-50'"
            @click="shownSheet = index"
          >
            <UIcon v-if="sheetHasProblem(index)" name="i-lucide-circle-alert" class="size-4" :class="index === shownSheet ? 'text-white' : 'text-red-700'" aria-hidden="true" />
            {{ file.sheets[index]!.name }}
            <span v-if="index === mainSheet" class="rounded px-1 text-xs" :class="index === shownSheet ? 'bg-white/20' : 'bg-sky-50 text-sky-900'">{{ t.mainBadge }}</span>
          </button>
        </div>
      </template>

      <template v-if="shown">
        <p class="text-sm font-medium">{{ t.fileRead(several ? shown.sheet.name : file.fileName, shown.table.rows.length, emptyRows) }}</p>
        <p class="text-sm text-gray-600">{{ t.mapHint }}</p>
        <div v-if="several && shown.index !== mainSheet" class="rounded bg-gray-50 px-3 py-2 text-sm text-gray-700 ring-1 ring-gray-200">
          <MoreHint :text="t.otherSheetHint" :more="t.otherSheetHintMore" />
          <p v-if="matchMode" class="mt-1 font-medium">{{ matchMode === 'number' ? t.matchByNumber : t.matchByName }}</p>
        </div>
        <p v-if="shown.sheet.remembered" class="rounded bg-sky-50 px-3 py-2 text-sm text-sky-900 ring-1 ring-sky-200">{{ t.remembered }}</p>
        <p v-if="shown.sheet.headingsLookLikeData && !firstRowIsChild[shown.index]" class="rounded bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200" role="alert">
          {{ t.headingsLookLikeData }}
        </p>
        <UCheckbox :model-value="firstRowIsChild[shown.index]" :label="t.firstRowIsChild" :disabled="busy !== null" @update:model-value="setFirstRow(shown.index, $event)" />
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
              <tr
                v-for="(heading, column) in shown.table.headings" :key="`${shown.index}-${column}`" class="border-t border-gray-100"
                :class="mappings[shown.index]![column] ? '' : 'text-gray-500'"
              >
                <td :class="td" class="font-medium">{{ heading }}</td>
                <td :class="td" class="max-w-xs break-words text-xs text-gray-500">{{ examples(column) }}</td>
                <td :class="td">
                  <select
                    :value="mappings[shown.index]![column] ?? ''" class="h-9 w-full min-w-56 rounded-md border border-gray-300 bg-white px-2 text-sm"
                    :aria-label="`${t.becomes} ${heading}`" @change="choose(shown.index, column, ($event.target as HTMLSelectElement).value)"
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
      </template>

      <div v-if="problems.length" class="space-y-1 rounded bg-red-50 px-3 py-2 text-sm text-red-800 ring-1 ring-red-200" role="alert">
        <p v-if="several" class="font-medium">{{ t.sheetProblems }}</p>
        <p v-for="problem in problems" :key="problem.sheet">{{ problem.text }}</p>
      </div>
      <p v-if="noEntryColumn" class="rounded bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200">{{ t.noEntryColumn }}</p>
      <div class="flex flex-wrap gap-2">
        <UButton icon="i-lucide-arrow-right" :label="t.toPreview" :loading="busy === 'checking'" :disabled="busy !== null || problems.length > 0" class="min-h-11" @click="toPreview" />
        <UButton
          v-if="chooseSheets" color="neutral" variant="outline" icon="i-lucide-arrow-left" :label="t.steps.sheets" :disabled="busy !== null"
          class="min-h-11" @click="step = 'sheets'"
        />
        <UButton color="neutral" variant="outline" icon="i-lucide-file-up" :label="t.otherFile" :disabled="busy !== null" class="min-h-11" @click="restart" />
      </div>
      <p v-if="busy === 'checking'" class="text-sm text-gray-500" role="status">{{ t.checking }}</p>
    </section>

    <!-- 4. Vorschau prüfen -->
    <section v-else-if="step === 'preview' && preview" class="space-y-3 rounded-lg bg-white p-4 ring-1 ring-gray-200">
      <p class="text-base font-semibold" role="status">{{ t.summary(toCreate, skipped) }}</p>
      <p class="text-sm text-gray-600">{{ t.previewHint }}</p>
      <p v-if="several" class="text-sm text-gray-600">{{ t.previewSheetsHint }}</p>
      <p v-if="custodyHint" class="rounded bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200">{{ custodyHint }}</p>
      <p v-if="preview.emptyRows > 0" class="text-sm text-gray-600">{{ t.emptyRows(preview.emptyRows) }}</p>
      <div v-if="preview.skipped.length" class="space-y-1 rounded bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200">
        <p class="font-medium">{{ t.skippedTitle(preview.skippedCount) }}</p>
        <p class="text-xs">{{ t.skippedHint }}</p>
        <ul class="max-h-48 list-disc space-y-0.5 overflow-auto pl-5 text-xs">
          <li v-for="row in preview.skipped" :key="`${row.sheet}-${row.line}`">{{ t.skippedLine(row.sheet, row.line) }}: {{ row.reason }}</li>
          <li v-if="preview.skippedCount > preview.skipped.length">{{ t.skippedOverflow(preview.skippedCount - preview.skipped.length) }}</li>
        </ul>
      </div>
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
              <th :class="th">{{ t.cols.filled }}</th>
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
                <UIcon v-else :name="row.status === 'error' ? 'i-lucide-circle-x' : row.status === 'left' ? 'i-lucide-log-out' : 'i-lucide-copy'" class="size-4" :class="statusClass(row)" aria-hidden="true" />
              </td>
              <td :class="td" class="tabular-nums text-gray-500">{{ row.line }}</td>
              <td :class="td" class="font-medium">{{ row.name }}</td>
              <td :class="td" class="tabular-nums">{{ row.birthDate ? formatDate(row.birthDate) : '–' }}</td>
              <td :class="td">{{ row.group || '–' }}</td>
              <td :class="td" class="text-xs" :style="{ minWidth: '12rem' }">
                <ul v-if="row.people.length" class="space-y-0.5">
                  <li v-for="(person, at) in row.people" :key="at">{{ personText(person) }}</li>
                </ul>
                <span v-else class="text-gray-500">–</span>
              </td>
              <td :class="td" class="text-xs text-gray-600" :style="{ minWidth: '10rem' }">{{ filledText(row) }}</td>
              <td :class="[td, statusClass(row)]" :style="{ minWidth: '14rem' }" class="text-xs">{{ statusText(row) }}</td>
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

    <!-- 5. Übernommen -->
    <section v-else-if="step === 'done' && result" class="space-y-3 rounded-lg bg-white p-4 ring-1 ring-gray-200">
      <p class="text-base font-semibold text-green-800" role="status">{{ t.done(result.created) }}</p>
      <p v-if="result.planned > 0" class="rounded bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200">{{ t.donePlanned(result.planned) }}</p>
      <div v-if="t.doneTodo(result).length" class="space-y-1 rounded bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200">
        <p class="font-medium">{{ t.doneTodoTitle }}</p>
        <ul class="list-disc space-y-0.5 pl-5">
          <li v-for="item in t.doneTodo(result)" :key="item">{{ item }}</li>
        </ul>
      </div>
      <p class="text-sm text-gray-600">{{ t.doneHint }}</p>
      <div class="flex flex-wrap gap-2">
        <UButton icon="i-lucide-users" :label="t.toList" to="/children?tab=list" class="min-h-11" />
        <UButton v-if="result.planned > 0" color="neutral" variant="outline" icon="i-lucide-calendar-clock" :label="t.toPlanned" to="/children?tab=planned" class="min-h-11" />
        <UButton color="neutral" variant="outline" icon="i-lucide-file-up" :label="t.again" class="min-h-11" @click="restart" />
      </div>
    </section>
  </div>
</template>
