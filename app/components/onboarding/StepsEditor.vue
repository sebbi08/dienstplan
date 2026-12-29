<script setup lang="ts">
import { CHILD_IMPORT_LIMITS } from '#shared/domain/childImport'
import { ONBOARDING_LIMITS, parseOnboardingText, type OnboardingRow, type OnboardingSheet } from '#shared/domain/onboarding'
import type { OnboardingFileDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { errorMessage } from '~/utils/errors'
import { pickedFile } from '~/utils/uploads'

/**
 * The steps of an Einarbeitungs-Checkliste as rows: Abschnitt headings and the steps below them. Steps are typed, pasted
 * (one per line) or read from an Excel/CSV file (read on the server, never stored); pasted and read rows are added here
 * and can be corrected before the form is saved – this list is the preview. Every row can be switched between
 * „Schritt“ and „Abschnitt“.
 */
const t = de.onboarding.editor
const rows = defineModel<OnboardingRow[]>({ required: true })
const toast = useToast()

/** A key per row that stays while rows move, so an input keeps its focus. */
const keys = new WeakMap<OnboardingRow, number>()
let lastKey = 0
function keyOf(row: OnboardingRow): number {
  const raw = toRaw(row)
  if (!keys.has(raw)) keys.set(raw, ++lastKey)
  return keys.get(raw)!
}
const stepCount = computed(() => rows.value.filter(row => row.kind === 'step' && row.text.trim() !== '').length)
/** The number of a step among the steps. */
const numbers = computed(() => {
  let number = 0
  return rows.value.map(row => (row.kind === 'step' ? ++number : 0))
})
const reordering = ref(false)

const list = ref<HTMLElement | null>(null)
async function add(kind: OnboardingRow['kind']) {
  rows.value.push({ kind, text: '', hint: '' })
  await nextTick()
  list.value?.querySelector<HTMLElement>('li:last-child textarea, li:last-child input')?.focus()
}
function remove(index: number) {
  rows.value.splice(index, 1)
}
function move(index: number, by: 1 | -1) {
  const [row] = rows.value.splice(index, 1)
  if (row) rows.value.splice(index + by, 0, row)
}
function toggleKind(row: OnboardingRow) {
  row.kind = row.kind === 'step' ? 'section' : 'step'
}
const tooLong = (row: OnboardingRow) =>
  row.text.trim().length > (row.kind === 'section' ? ONBOARDING_LIMITS.section : ONBOARDING_LIMITS.text) || row.hint.trim().length > ONBOARDING_LIMITS.hint

function take(added: OnboardingRow[]) {
  const count = added.filter(row => row.kind === 'step').length
  if (count === 0) {
    toast.add({ title: t.nothingFound, color: 'warning' })
    return false
  }
  // An empty first row of a new Vorlage goes.
  rows.value = [...rows.value.filter(row => row.text.trim() !== '' || row.hint.trim() !== ''), ...added.map(row => ({ ...row }))]
  toast.add({ title: t.taken(count), color: 'success' })
  return true
}

// ---- pasted text ------------------------------------------------------------------

const pasting = ref(false)
const pasted = ref('')
function takePasted() {
  if (!take(parseOnboardingText(pasted.value))) return
  pasted.value = ''
  pasting.value = false
}

// ---- Excel / CSV --------------------------------------------------------------------

const fileInput = ref<HTMLInputElement | null>(null)
const reading = ref(false)
/** The sheets of a file with several, until one is chosen. */
const sheets = ref<OnboardingSheet[]>([])
async function onFile(event: Event) {
  const picked = pickedFile(event, toast, CHILD_IMPORT_LIMITS.maxFileBytes)
  ;(event.target as HTMLInputElement).value = ''
  if (!picked) return
  reading.value = true
  sheets.value = []
  try {
    const body = new FormData()
    body.append('file', picked)
    const read = await $fetch<OnboardingFileDto>('/api/onboarding-templates/parse', { method: 'POST', body })
    const only = read.sheets.length === 1 ? read.sheets[0]! : null
    if (only && only.unusable === null) take(only.rows)
    else sheets.value = read.sheets
  }
  catch (error) {
    toast.add({ title: errorMessage(error), color: 'error' })
  }
  finally {
    reading.value = false
  }
}
function takeSheet(sheet: OnboardingSheet) {
  if (take(sheet.rows)) sheets.value = []
}
</script>

<template>
  <div class="space-y-3">
    <div class="flex flex-wrap gap-2">
      <UButton size="sm" color="neutral" variant="outline" icon="i-lucide-clipboard-paste" :label="t.paste" :aria-expanded="pasting" @click="pasting = !pasting" />
      <UButton size="sm" color="neutral" variant="outline" icon="i-lucide-file-spreadsheet" :label="t.fromFile" :loading="reading" @click="fileInput?.click()" />
      <input ref="fileInput" type="file" accept=".xlsx,.csv,.txt" class="hidden" :aria-label="t.fromFile" @change="onFile">
      <ReorderToggle v-if="rows.length > 1" v-model="reordering" />
    </div>
    <p class="text-xs text-gray-500">{{ t.fileHint }}</p>

    <div v-if="pasting" class="space-y-2 rounded-md bg-gray-50 p-3 ring-1 ring-gray-200">
      <UFormField :label="t.pasteLabel" :description="t.pasteHint">
        <UTextarea v-model="pasted" :rows="6" :placeholder="t.pasteExample" class="w-full" />
      </UFormField>
      <div class="flex gap-2">
        <UButton size="sm" :label="t.takeOver" :disabled="pasted.trim() === ''" @click="takePasted" />
        <UButton size="sm" color="neutral" variant="ghost" :label="de.common.cancel" @click="pasting = false" />
      </div>
    </div>

    <div v-if="sheets.length" class="space-y-2 rounded-md bg-gray-50 p-3 ring-1 ring-gray-200">
      <p class="text-sm font-medium">{{ t.chooseSheet }}</p>
      <div v-for="(sheet, index) in sheets" :key="index" class="flex flex-wrap items-center gap-2 text-sm">
        <span class="min-w-0 flex-1 break-words">
          {{ sheet.name }}
          <span class="text-xs text-gray-500">{{ sheet.unusable ?? t.stepCount(sheet.rows.filter(row => row.kind === 'step').length) }}</span>
        </span>
        <UButton v-if="sheet.unusable === null" size="xs" :label="t.takeOver" :aria-label="`${t.takeOver}: ${sheet.name}`" @click="takeSheet(sheet)" />
      </div>
    </div>

    <p v-if="!rows.length" class="text-sm text-gray-500">{{ t.empty }}</p>
    <ol v-else ref="list" class="space-y-1.5">
      <li
        v-for="(row, index) in rows" :key="keyOf(row)" class="flex items-start gap-1.5 rounded-md p-1.5 ring-1"
        :class="[row.kind === 'section' ? 'bg-gray-100 ring-gray-300' : 'bg-white ring-gray-200', tooLong(row) ? '!ring-red-400' : '']"
      >
        <span class="w-6 shrink-0 pt-1.5 text-right text-xs text-gray-500">{{ row.kind === 'step' ? `${numbers[index]}.` : '' }}</span>
        <div class="min-w-0 flex-1 space-y-1">
          <UInput
            v-if="row.kind === 'section'" v-model="row.text" :placeholder="t.sectionPlaceholder" :aria-label="t.section" :maxlength="2000" class="w-full font-medium"
          />
          <template v-else>
            <UTextarea v-model="row.text" :rows="1" autoresize :placeholder="t.stepPlaceholder" :aria-label="`${t.step} ${numbers[index]}`" :maxlength="2000" class="w-full" />
            <UInput v-model="row.hint" size="xs" variant="soft" :placeholder="t.hintPlaceholder" :aria-label="`${t.hint} ${numbers[index]}`" :maxlength="2000" class="w-full" />
          </template>
          <p v-if="tooLong(row)" class="text-xs text-red-700">{{ de.errors.onboarding_step_too_long }}</p>
        </div>
        <div class="flex shrink-0 flex-col sm:flex-row">
          <template v-if="reordering">
            <UButton icon="i-lucide-arrow-up" color="neutral" variant="ghost" class="min-h-10 min-w-10 justify-center" :aria-label="t.moveUp" :disabled="index === 0" @click="move(index, -1)" />
            <UButton icon="i-lucide-arrow-down" color="neutral" variant="ghost" class="min-h-10 min-w-10 justify-center" :aria-label="t.moveDown" :disabled="index === rows.length - 1" @click="move(index, 1)" />
          </template>
          <template v-else>
            <UButton
              :icon="row.kind === 'step' ? 'i-lucide-heading' : 'i-lucide-list'" color="neutral" variant="ghost" class="min-h-10 min-w-10 justify-center"
              :aria-label="row.kind === 'step' ? t.makeSection : t.makeStep" :title="row.kind === 'step' ? t.makeSection : t.makeStep" @click="toggleKind(row)"
            />
            <UButton icon="i-lucide-trash-2" color="error" variant="ghost" class="min-h-10 min-w-10 justify-center" :aria-label="t.removeRow" :title="t.removeRow" @click="remove(index)" />
          </template>
        </div>
      </li>
    </ol>
    <div class="flex flex-wrap items-center gap-2">
      <UButton size="sm" color="neutral" variant="outline" icon="i-lucide-plus" :label="t.addStep" @click="add('step')" />
      <UButton size="sm" color="neutral" variant="outline" icon="i-lucide-heading" :label="t.addSection" @click="add('section')" />
      <span class="text-xs" :class="stepCount > ONBOARDING_LIMITS.steps ? 'text-red-700' : 'text-gray-500'">
        {{ stepCount > ONBOARDING_LIMITS.steps ? de.errors.onboarding_too_many_steps : t.stepCount(stepCount) }}
      </span>
    </div>
  </div>
</template>
