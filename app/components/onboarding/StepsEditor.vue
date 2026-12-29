<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'
import { CHILD_IMPORT_LIMITS } from '#shared/domain/childImport'
import { ONBOARDING_LIMITS, parseOnboardingText, type OnboardingRow, type OnboardingSheet } from '#shared/domain/onboarding'
import type { OnboardingFileDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { errorMessage } from '~/utils/errors'
import { ONBOARDING_MANY_STEPS } from '~/utils/onboarding'
import { pickedFile } from '~/utils/uploads'

/**
 * The steps of an Einarbeitungs-Checkliste under their Abschnitte. Steps are typed, pasted (one per line) or read from a
 * Word, Excel or CSV file (read on the server, never stored); pasted and read rows are added here and can be corrected
 * before the form is saved – this list is the preview. Every text can be changed, a step or an Abschnitt inserted at any
 * place, moved (an Abschnitt with its steps) and removed. The model stays one flat list of rows; only the opened
 * Abschnitte are drawn, and in a long list all are closed at first.
 */
const t = de.onboarding.editor
const rows = defineModel<OnboardingRow[]>({ required: true })
/** What a Word file says besides its steps. */
const emit = defineEmits<{ texts: [texts: Pick<OnboardingFileDto, 'title' | 'intro' | 'confirmation'>] }>()
const toast = useToast()
const confirm = useConfirm()

/** A key per row that stays while rows move, so an input keeps its focus. */
const keys = new WeakMap<OnboardingRow, number>()
let lastKey = 0
function keyOf(row: OnboardingRow): number {
  const raw = toRaw(row)
  if (!keys.has(raw)) keys.set(raw, ++lastKey)
  return keys.get(raw)!
}

interface Section { key: number; heading: OnboardingRow | null; at: number; steps: { row: OnboardingRow; index: number; number: number }[] }
/** The rows as Abschnitte; steps before the first heading are one without (key 0). */
const sections = computed(() => {
  const list: Section[] = [{ key: 0, heading: null, at: -1, steps: [] }]
  let number = 0
  rows.value.forEach((row, index) => {
    if (row.kind === 'section') list.push({ key: keyOf(row), heading: row, at: index, steps: [] })
    else list.at(-1)!.steps.push({ row, index, number: ++number })
  })
  return list.filter(section => section.heading !== null || section.steps.length > 0)
})
const stepCount = computed(() => rows.value.filter(row => row.kind === 'step' && row.text.trim() !== '').length)
const reordering = ref(false)

const closed = reactive(new Set<number>())
const toggle = (section: Section) => (closed.has(section.key) ? closed.delete(section.key) : closed.add(section.key))
const allClosed = computed(() => sections.value.every(section => closed.has(section.key)))
function closeAll() {
  for (const section of sections.value) closed.add(section.key)
}
const closeMany = () => { if (stepCount.value > ONBOARDING_MANY_STEPS && sections.value.length > 1) closeAll() }
closeMany()

const list = ref<HTMLElement | null>(null)
/** The row just inserted, while a menu may still close and take the cursor back to its button. */
let inserted: number | null = null
function focusInserted(event?: Event) {
  const field = inserted === null ? null : list.value?.querySelector<HTMLElement>(`[data-row="${inserted}"] textarea`)
  if (!field) return
  event?.preventDefault()
  field.scrollIntoView({ block: 'nearest' })
  field.focus()
}
const menuContent = { align: 'end' as const, onCloseAutoFocus: focusInserted }
/** Puts a new row at a place and the cursor into it. */
async function insert(kind: OnboardingRow['kind'], index: number, section?: Section) {
  if (section) closed.delete(section.key)
  rows.value.splice(index, 0, { kind, text: '', hint: '' })
  const key = keyOf(rows.value[index]!)
  inserted = key
  await nextTick()
  focusInserted()
  setTimeout(() => { if (inserted === key) inserted = null }, 500)
}
const endOf = (section: Section) => (section.steps.at(-1)?.index ?? section.at) + 1
function remove(index: number) {
  rows.value.splice(index, 1)
}
async function removeSection(section: Section) {
  if (section.steps.some(step => step.row.text.trim() !== '') && !(await confirm(t.removeSectionConfirm(section.heading?.text ?? '', section.steps.length), { confirmLabel: de.common.delete, danger: true }))) return
  rows.value.splice(section.at, 1 + section.steps.length)
}
function move(index: number, by: 1 | -1) {
  const [row] = rows.value.splice(index, 1)
  if (row) rows.value.splice(index + by, 0, row)
  // Over a heading into the neighbour: open it, so the step does not disappear.
  const target = sections.value.find(section => section.steps.some(step => step.index === index + by))
  if (target) closed.delete(target.key)
}
/** Whether an Abschnitt can move there (nothing goes above steps without an Abschnitt: they would become its steps). */
const sectionCanMove = (at: number, by: 1 | -1) => sections.value[at]?.heading !== null && (sections.value[at + by]?.heading ?? null) !== null
function moveSection(at: number, by: 1 | -1) {
  const order = [...sections.value]
  const [moved] = order.splice(at, 1)
  order.splice(at + by, 0, moved!)
  rows.value = order.flatMap(section => [...(section.heading ? [section.heading] : []), ...section.steps.map(step => step.row)]).map(row => toRaw(row))
}

const tooLong = (row: OnboardingRow) =>
  row.text.trim().length > (row.kind === 'section' ? ONBOARDING_LIMITS.section : ONBOARDING_LIMITS.text) || row.hint.trim().length > ONBOARDING_LIMITS.hint
const sectionTooLong = (section: Section) => (section.heading !== null && tooLong(section.heading)) || section.steps.some(step => tooLong(step.row))

const sectionMenu = (section: Section): DropdownMenuItem[][] => [
  [
    { label: t.insertFirst, icon: 'i-lucide-plus', onSelect: () => void insert('step', section.at + 1, section) },
    { label: t.insertSectionBefore, icon: 'i-lucide-heading', onSelect: () => void insert('section', section.at) },
    { label: t.makeStep, icon: 'i-lucide-list', onSelect: () => { section.heading!.kind = 'step' } },
  ],
  [
    { label: t.removeHeading, icon: 'i-lucide-heading-off', onSelect: () => remove(section.at) },
    { label: t.removeSection, icon: 'i-lucide-trash-2', color: 'error', onSelect: () => void removeSection(section) },
  ],
]
const stepMenu = (section: Section, step: Section['steps'][number]): DropdownMenuItem[][] => [
  [
    { label: t.insertAbove, icon: 'i-lucide-arrow-up-to-line', onSelect: () => void insert('step', step.index, section) },
    { label: t.insertBelow, icon: 'i-lucide-arrow-down-to-line', onSelect: () => void insert('step', step.index + 1, section) },
    { label: t.makeSection, icon: 'i-lucide-heading', onSelect: () => { step.row.kind = 'section' } },
  ],
  [{ label: t.removeRow, icon: 'i-lucide-trash-2', color: 'error', onSelect: () => remove(step.index) }],
]

function take(added: OnboardingRow[]) {
  const count = added.filter(row => row.kind === 'step').length
  if (count === 0) {
    toast.add({ title: t.nothingFound, color: 'warning' })
    return false
  }
  // An empty first row of a new Vorlage goes.
  rows.value = [...rows.value.filter(row => row.text.trim() !== '' || row.hint.trim() !== '').map(row => toRaw(row)), ...added.map(row => ({ ...row }))]
  // The model holds the new rows once the form has taken them.
  void nextTick(closeMany)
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

// ---- Word / Excel / CSV -------------------------------------------------------------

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
    if (only && only.unusable === null) {
      if (take(only.rows)) emit('texts', { title: read.title, intro: read.intro, confirmation: read.confirmation })
    }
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
      <UButton size="sm" color="neutral" variant="outline" icon="i-lucide-file-input" :label="t.fromFile" :loading="reading" @click="fileInput?.click()" />
      <UButton size="sm" color="neutral" variant="outline" icon="i-lucide-clipboard-paste" :label="t.paste" :aria-expanded="pasting" @click="pasting = !pasting" />
      <input ref="fileInput" type="file" accept=".docx,.xlsx,.csv,.txt" class="hidden" :aria-label="t.fromFile" @change="onFile">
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
    <div v-else ref="list" class="space-y-2">
      <div v-if="sections.length > 1" class="flex items-center justify-between gap-2">
        <span class="text-xs text-gray-500">{{ t.summary(sections.filter(section => section.heading).length, stepCount) }}</span>
        <UButton
          size="xs" color="neutral" variant="ghost" :icon="allClosed ? 'i-lucide-chevrons-up-down' : 'i-lucide-chevrons-down-up'"
          :label="allClosed ? t.openAll : t.closeAll" @click="allClosed ? closed.clear() : closeAll()"
        />
      </div>
      <section
        v-for="(section, at) in sections" :key="section.key" class="rounded-md ring-1"
        :class="sectionTooLong(section) ? 'ring-red-400' : 'ring-gray-200'"
      >
        <div v-if="section.heading" class="flex items-center gap-1 rounded-t-md bg-gray-100 p-1.5" :data-row="section.key">
          <UButton
            :icon="closed.has(section.key) ? 'i-lucide-chevron-right' : 'i-lucide-chevron-down'" color="neutral" variant="ghost" class="min-h-10 min-w-10 justify-center"
            :aria-expanded="!closed.has(section.key)" :aria-label="`${closed.has(section.key) ? t.openSection : t.closeSection}: ${section.heading.text}`" @click="toggle(section)"
          />
          <!-- Drawn anew when the arrows take room, so its height fits the narrower text. -->
          <UTextarea
            :key="String(reordering)" v-model="section.heading.text" :rows="1" autoresize :placeholder="t.sectionPlaceholder" :aria-label="t.section" :maxlength="2000" class="min-w-0 flex-1"
            :ui="{ base: 'font-medium' }" @keydown.enter.prevent="insert('step', section.at + 1, section)"
          />
          <span class="w-6 shrink-0 text-center text-xs text-gray-500" :title="t.stepCount(section.steps.length)">{{ section.steps.length }}</span>
          <template v-if="reordering">
            <UButton icon="i-lucide-arrow-up" color="neutral" variant="ghost" class="min-h-10 min-w-10 justify-center" :aria-label="`${t.moveUp}: ${section.heading.text}`" :disabled="!sectionCanMove(at, -1)" @click="moveSection(at, -1)" />
            <UButton icon="i-lucide-arrow-down" color="neutral" variant="ghost" class="min-h-10 min-w-10 justify-center" :aria-label="`${t.moveDown}: ${section.heading.text}`" :disabled="!sectionCanMove(at, 1)" @click="moveSection(at, 1)" />
          </template>
          <UDropdownMenu v-else :items="sectionMenu(section)" :content="menuContent">
            <UButton icon="i-lucide-ellipsis" color="neutral" variant="ghost" class="min-h-10 min-w-10 justify-center" :aria-label="de.common.moreActions(section.heading.text || t.section)" />
          </UDropdownMenu>
        </div>
        <div v-if="!closed.has(section.key)" class="space-y-1 p-1.5">
          <ol class="space-y-1">
            <li v-for="step in section.steps" :key="keyOf(step.row)" class="flex items-start gap-1.5" :data-row="keyOf(step.row)">
              <span class="w-6 shrink-0 pt-1.5 text-right text-xs text-gray-500">{{ step.number }}.</span>
              <div class="min-w-0 flex-1 space-y-1">
                <UTextarea
                  :key="String(reordering)" v-model="step.row.text" :rows="1" autoresize :placeholder="t.stepPlaceholder" :aria-label="`${t.step} ${step.number}`" :maxlength="2000" class="w-full"
                  @keydown.enter.prevent="insert('step', step.index + 1)"
                />
                <UInput v-model="step.row.hint" size="xs" variant="soft" :placeholder="t.hintPlaceholder" :aria-label="`${t.hint} ${step.number}`" :maxlength="2000" class="w-full" />
                <p v-if="tooLong(step.row)" class="text-xs text-red-700">{{ de.errors.onboarding_step_too_long }}</p>
              </div>
              <div v-if="reordering" class="flex shrink-0">
                <UButton icon="i-lucide-arrow-up" color="neutral" variant="ghost" class="min-h-10 min-w-10 justify-center" :aria-label="`${t.moveUp}: ${step.number}`" :disabled="step.index === 0" @click="move(step.index, -1)" />
                <UButton icon="i-lucide-arrow-down" color="neutral" variant="ghost" class="min-h-10 min-w-10 justify-center" :aria-label="`${t.moveDown}: ${step.number}`" :disabled="step.index === rows.length - 1" @click="move(step.index, 1)" />
              </div>
              <UDropdownMenu v-else :items="stepMenu(section, step)" :content="menuContent">
                <UButton icon="i-lucide-ellipsis" color="neutral" variant="ghost" class="min-h-10 min-w-10 shrink-0 justify-center" :aria-label="de.common.moreActions(`${t.step} ${step.number}`)" />
              </UDropdownMenu>
            </li>
          </ol>
          <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-plus" class="min-h-10" :label="t.addStep" @click="insert('step', endOf(section), section)" />
        </div>
      </section>
    </div>
    <div class="flex flex-wrap items-center gap-2">
      <UButton v-if="!rows.length" size="sm" color="neutral" variant="outline" icon="i-lucide-plus" :label="t.addStep" @click="insert('step', 0)" />
      <UButton size="sm" color="neutral" variant="outline" icon="i-lucide-heading" :label="t.addSection" @click="insert('section', rows.length)" />
      <span class="text-xs" :class="stepCount > ONBOARDING_LIMITS.steps ? 'text-red-700' : 'text-gray-500'">
        {{ stepCount > ONBOARDING_LIMITS.steps ? de.errors.onboarding_too_many_steps : t.stepCount(stepCount) }}
      </span>
    </div>
  </div>
</template>
