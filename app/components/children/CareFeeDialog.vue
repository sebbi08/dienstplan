<script setup lang="ts">
import { CHILD_WORDS, euroInput, formatEuro, parseEuro, type ChildWord } from '#shared/domain/careFees'
import { isValidIsoDate, parseIsoDate, todayIso } from '#shared/domain/dates'
import {
  finalLetter, hasHandChanges, letterViews, startLetterEntries, type LetterContext, type LetterEntry,
} from '#shared/domain/letterTexts'
import type { CareFeeDraftDto, CareFeeLetterCreatedDto, CareFeeLetterListItemDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { errorMessage } from '~/utils/errors'
import { formatDate } from '~/utils/format'

/**
 * „Betreuungskosten-Bescheinigung“ (Leitung and Träger, office only): the year (last year to begin with), then the
 * computed letter with every value changeable by hand – period, letter date, how the child is named, the amounts and
 * whether the meals are included – and the month table to check the numbers. Below, the letter as it prints with every
 * text of it changeable (LetterEditor): an untouched text follows the values, one changed by hand stays. Another year and
 * „Neu berechnen“ reset everything to the computed values and the standard text, after asking when texts were changed by
 * hand. A letter that does not fit on its page cannot be printed. „Drucken / PDF“ stores the letter, files its PDF in the child's documents
 * and opens the print page in a new tab; a letter of the same year is replaced after asking (one per year). Below, the
 * printed letters of the child: open again, or delete with their PDF copy.
 */
/** `startYear`: the year it opens with („Bescheinigungen drucken“); left out, last year. */
const props = defineProps<{ childId: number; startYear?: number }>()
const open = defineModel<boolean>('open', { required: true })
const t = de.careFees.dialog
const toast = useToast()
const confirm = useConfirm()

const thisYear = parseIsoDate(todayIso()).year
const firstYear = () => props.startYear ?? thisYear - 1
const year = ref(firstYear())
const yearItems = Array.from({ length: 8 }, (_, index) => thisYear - 6 + index).map(value => ({ label: String(value), value }))
const draft = ref<CareFeeDraftDto | null>(null)
const loadError = ref<unknown>(null)
const loading = ref(false)
const printing = ref(false)
/** A letter of this year exists: the print button first asks (in the dialog, so the new tab still opens on a click). */
const confirmingReplace = ref(false)

interface Form {
  from: string; to: string; letterDate: string; childWord: ChildWord
  monthlyParent: string; parentTotal: string; monthlyMeal: string; mealTotal: string; mealsOnTopMonthly: string
  mealsOnTopMonths: string; mealsIncluded: boolean; place: string
}
const form = reactive<Form>({
  from: '', to: '', letterDate: '', childWord: 'child', monthlyParent: '', parentTotal: '',
  monthlyMeal: '', mealTotal: '', mealsOnTopMonthly: '', mealsOnTopMonths: '', mealsIncluded: true, place: '',
})

/** The letter's texts: following the values, or changed by hand (shared/domain/letterTexts.ts). */
const entries = ref<LetterEntry[]>([])
const fits = ref(true)

/** Fills the form from the computed letter: all of it with the standard text, or only the amounts (a period and texts changed by hand stay). */
function fill(value: CareFeeDraftDto, amountsOnly = false) {
  const content = value.content
  Object.assign(form, {
    monthlyParent: euroInput(content.monthlyParentCents), parentTotal: euroInput(content.parentTotalCents),
    monthlyMeal: euroInput(content.monthlyMealCents), mealTotal: euroInput(content.mealTotalCents), mealsIncluded: content.mealsIncluded,
    mealsOnTopMonthly: euroInput(content.mealsOnTopMonthlyCents), mealsOnTopMonths: content.mealsOnTopMonths,
  })
  if (amountsOnly) return
  Object.assign(form, {
    from: content.from, to: content.to, letterDate: content.letterDate, childWord: content.childWord, place: content.place,
  })
  entries.value = startLetterEntries(value.template)
}

/** What the untouched texts are made of now; a field that is not readable (yet) counts with its computed value. */
const context = computed<LetterContext | null>(() => {
  if (!draft.value) return null
  const { content, child, layout } = draft.value
  const day = (value: string, computedDay: string) => (isValidIsoDate(value) ? value : computedDay)
  return {
    child, layout,
    content: {
      ...content, from: day(form.from, content.from), to: day(form.to, content.to), letterDate: day(form.letterDate, content.letterDate),
      childWord: form.childWord, parentTotalCents: parseEuro(form.parentTotal) ?? content.parentTotalCents,
      monthlyParentCents: parseEuro(form.monthlyParent) ?? content.monthlyParentCents, mealTotalCents: parseEuro(form.mealTotal) ?? content.mealTotalCents,
      monthlyMealCents: parseEuro(form.monthlyMeal) ?? content.monthlyMealCents, mealsIncluded: form.mealsIncluded,
      mealsOnTopMonthlyCents: parseEuro(form.mealsOnTopMonthly) ?? content.mealsOnTopMonthlyCents, mealsOnTopMonths: form.mealsOnTopMonths, place: form.place,
    },
  }
})
const handChanges = computed(() => !!draft.value && hasHandChanges(entries.value, draft.value.template))
/** Texts changed by hand whose values have changed since. */
const toCheck = computed(() => (context.value ? letterViews(entries.value, context.value).filter(view => view.outdated).length : 0))

/** The printed letters of the child (all years). */
const letterList = ref<CareFeeLetterListItemDto[]>([])
async function loadLetters() {
  try {
    letterList.value = await $fetch<CareFeeLetterListItemDto[]>(`/api/children/${props.childId}/care-fee-letters`)
  }
  catch {
    letterList.value = []
  }
}

async function load(period: { from: string; to: string } | null = null) {
  confirmingReplace.value = false
  loading.value = true
  loadError.value = null
  try {
    const value = await $fetch<CareFeeDraftDto>(`/api/children/${props.childId}/care-fees`, { query: { year: year.value, ...(period ?? {}) } })
    draft.value = value
    fill(value, period !== null)
  }
  catch (error) {
    loadError.value = error
  }
  finally {
    loading.value = false
  }
}
// Each opening starts with the computed letter of the first year.
watch(open, (value) => {
  if (!value) return
  entries.value = []
  draft.value = null
  // A changed year loads by its own watcher.
  loadLetters()
  if (year.value !== firstYear()) year.value = firstYear()
  else load()
}, { immediate: true })
watch(year, () => { if (open.value) load() })

/** Texts changed by hand would be lost: asks first. */
const mayDiscard = async (question: string, confirmLabel: string) => !handChanges.value || await confirm(question, { confirmLabel })
async function chooseYear(value: number) {
  if (value !== year.value && await mayDiscard(t.discardConfirm, t.discard)) year.value = value
}
async function recompute() {
  if (await mayDiscard(t.discardConfirm, t.discard)) load()
}
let closing = false
async function setOpen(value: boolean) {
  if (value || closing) return
  closing = true
  if (await mayDiscard(t.closeConfirm, t.close)) open.value = false
  closing = false
}

const periodChanged = computed(() => !!draft.value && (form.from !== draft.value.content.from || form.to !== draft.value.content.to))
const periodValid = computed(() => isValidIsoDate(form.from) && isValidIsoDate(form.to) && form.from <= form.to
  && parseIsoDate(form.from).year === year.value && parseIsoDate(form.to).year === year.value)
function recomputePeriod() {
  if (periodValid.value) load({ from: form.from, to: form.to })
}

/** A field differs from the computed value. */
type AmountField = 'monthlyParent' | 'parentTotal' | 'monthlyMeal' | 'mealTotal' | 'mealsOnTopMonthly'
const changed = (field: AmountField) => {
  const content = draft.value?.content
  if (!content) return false
  const computedCents = {
    monthlyParent: content.monthlyParentCents, parentTotal: content.parentTotalCents, monthlyMeal: content.monthlyMealCents,
    mealTotal: content.mealTotalCents, mealsOnTopMonthly: content.mealsOnTopMonthlyCents,
  }[field]
  return parseEuro(form[field]) !== computedCents
}
const monthNames = computed(() => (draft.value?.warnings.missingMonths ?? []).map(month => de.months[month - 1]).join(', '))
const shareText = (share: number) => (share === 1 ? t.full : share === 0.5 ? t.half : share === 0 ? t.moveShare : `${Math.round(share * 1000) / 10} %`)

function startPrint() {
  if (draft.value?.existingLetter && !confirmingReplace.value) confirmingReplace.value = true
  else print(confirmingReplace.value)
}

async function print(replace: boolean) {
  if (!context.value) return
  const amounts = [form.monthlyParent, form.parentTotal, form.monthlyMeal, form.mealTotal, form.mealsOnTopMonthly].map(parseEuro)
  if (amounts.some(value => value === null)) {
    toast.add({ title: t.invalidAmount, color: 'error' })
    return
  }
  if (!periodValid.value || !isValidIsoDate(form.letterDate)) {
    toast.add({ title: t.invalidPeriod, color: 'error' })
    return
  }
  const letter = finalLetter(entries.value, context.value)
  const { salutation, signer } = context.value.content
  const [monthlyParentCents, parentTotalCents, monthlyMealCents, mealTotalCents, mealsOnTopMonthlyCents] = amounts as number[]
  // Opened now (a click), filled once the letter exists – a window opened after the request would be blocked.
  const target = window.open('', '_blank')
  printing.value = true
  try {
    const created = await $fetch<CareFeeLetterCreatedDto>(`/api/children/${props.childId}/care-fee-letters`, {
      method: 'POST',
      body: {
        year: year.value, from: form.from, to: form.to, letterDate: form.letterDate, address: letter.addressLines.join('\n'), salutation,
        childWord: form.childWord, parentTotalCents, monthlyParentCents, mealTotalCents, monthlyMealCents, mealsIncluded: form.mealsIncluded,
        mealsOnTopMonthlyCents, mealsOnTopMonths: form.mealsOnTopMonths, place: form.place, signer, replace,
        texts: {
          head: letter.headLines.join('\n'), sender: letter.senderLine, foot: letter.footLines.join('\n'),
          lines: letter.lines.map(({ kind, text }) => ({ kind, text })),
        },
      },
    })
    toast.add({ title: created.documentId ? t.stored : t.notStored, color: created.documentId ? 'success' : 'warning' })
    await refreshNuxtData()
    const path = `/print/children/care-fees/${created.id}`
    if (target) target.location.href = path
    else {
      toast.add({ title: t.popupBlocked })
      await navigateTo(path)
    }
    open.value = false
  }
  catch (error) {
    target?.close()
    toast.add({ title: errorMessage(error), color: 'error' })
  }
  finally {
    printing.value = false
    confirmingReplace.value = false
  }
}

async function deleteLetter(letter: CareFeeLetterListItemDto) {
  if (!await confirm(t.confirmDeleteLetter)) return
  try {
    await $fetch(`/api/care-fee-letters/${letter.id}`, { method: 'DELETE' })
    toast.add({ title: de.common.deleted, color: 'success' })
    await Promise.all([loadLetters(), refreshNuxtData()])
    if (draft.value?.existingLetter?.id === letter.id) draft.value = { ...draft.value, existingLetter: null }
  }
  catch (error) {
    toast.add({ title: errorMessage(error), color: 'error' })
  }
}

const amountInput = 'w-28 rounded border border-gray-300 px-1 py-1 text-right'
const childWordItems = CHILD_WORDS.map(word => ({ value: word, label: t.childWords[word] }))
</script>

<template>
  <UModal :open="open" :title="t.title" :ui="{ content: 'sm:max-w-6xl' }" @update:open="setOpen">
    <template #body>
      <div class="space-y-4 text-sm">
        <div class="flex flex-wrap items-end gap-3">
          <UFormField :label="t.year">
            <USelect :model-value="year" :items="yearItems" class="w-28" @update:model-value="chooseYear($event as number)" />
          </UFormField>
          <p v-if="draft" class="text-gray-600">
            {{ t.careType }}: {{ draft.careTypeName ?? '–' }} · {{ t.monthMode }}: {{ de.careFees.settings.modes[draft.monthMode] }}
          </p>
        </div>
        <p v-if="loadError" class="text-red-700" role="alert">{{ errorMessage(loadError) }}</p>
        <template v-if="draft">
          <p v-if="draft.warnings.noCareType" class="rounded bg-amber-50 p-2 text-amber-900" role="alert">{{ t.noCareType }}</p>
          <p v-if="draft.warnings.noPeriod" class="rounded bg-amber-50 p-2 text-amber-900" role="alert">{{ t.noPeriod }}</p>
          <p v-if="draft.warnings.missingMonths.length" class="rounded bg-amber-50 p-2 text-amber-900" role="alert">{{ t.missing(monthNames) }}</p>
          <p v-if="draft.warnings.movedIn" class="rounded bg-amber-50 p-2 text-amber-900" role="alert">
            {{ t.movedIn(formatDate(draft.warnings.movedIn.date), draft.warnings.movedIn.facility, !!draft.warnings.movedIn.gap) }}
          </p>
          <p v-if="draft.warnings.movedOut" class="rounded bg-amber-50 p-2 text-amber-900" role="alert">
            {{ t.movedOut(formatDate(draft.warnings.movedOut.date), draft.warnings.movedOut.facility, !!draft.warnings.movedOut.gap) }}
          </p>
          <p v-if="draft.warnings.mixedMeals" class="rounded bg-amber-50 p-2 text-amber-900" role="alert">{{ t.mixedMeals }}</p>
          <p v-if="draft.warnings.careTypeChanged" class="rounded bg-amber-50 p-2 text-amber-900" role="alert">{{ t.careTypeChanged }}</p>
          <p v-else-if="!draft.warnings.noCareType" class="text-xs text-gray-600">{{ t.careTypeHint }}</p>

          <div class="grid gap-3 sm:grid-cols-3">
            <UFormField :label="t.from"><DateTextInput v-model="form.from" :label="t.from" /></UFormField>
            <UFormField :label="t.to"><DateTextInput v-model="form.to" :label="t.to" /></UFormField>
            <UFormField :label="t.letterDate"><DateTextInput v-model="form.letterDate" :label="t.letterDate" /></UFormField>
          </div>
          <div v-if="periodChanged" class="flex flex-wrap items-center gap-2">
            <UButton size="xs" color="neutral" variant="outline" icon="i-lucide-calculator" :label="t.recomputePeriod" :disabled="loading || !periodValid" @click="recomputePeriod" />
            <span v-if="!periodValid" class="text-xs text-red-700">{{ t.invalidPeriod }}</span>
          </div>

          <div class="grid gap-3 sm:grid-cols-2">
            <UFormField :label="t.childWord"><USelect v-model="form.childWord" :items="childWordItems" class="w-full" /></UFormField>
            <UFormField :label="t.place"><UInput v-model="form.place" class="w-full" /></UFormField>
          </div>

          <div class="grid gap-3 sm:grid-cols-2">
            <UFormField :label="t.monthlyParent" :hint="changed('monthlyParent') ? t.changed : undefined">
              <input v-model="form.monthlyParent" inputmode="decimal" :class="amountInput"> €
            </UFormField>
            <UFormField :label="t.parentTotal" :hint="changed('parentTotal') ? t.changed : undefined">
              <input v-model="form.parentTotal" inputmode="decimal" :class="amountInput"> €
            </UFormField>
            <UFormField :label="t.monthlyMeal" :hint="changed('monthlyMeal') ? t.changed : undefined">
              <input v-model="form.monthlyMeal" inputmode="decimal" :class="amountInput"> €
            </UFormField>
            <UCheckbox v-model="form.mealsIncluded" :label="t.mealsIncluded" class="self-end" />
            <UFormField :label="t.mealTotal" :hint="changed('mealTotal') ? t.changed : undefined" :help="t.mealsOnTopHint">
              <input v-model="form.mealTotal" inputmode="decimal" :class="amountInput"> €
            </UFormField>
            <UFormField :label="t.mealsOnTopMonthly" :hint="changed('mealsOnTopMonthly') ? t.changed : undefined">
              <input v-model="form.mealsOnTopMonthly" inputmode="decimal" :class="amountInput"> €
            </UFormField>
            <UFormField :label="t.mealsOnTopMonths" class="sm:col-span-2"><UInput v-model="form.mealsOnTopMonths" class="w-full" /></UFormField>
          </div>

          <details v-if="draft.calculation.months.length" class="rounded border border-gray-200 p-2" open>
            <summary class="cursor-pointer font-medium">{{ t.table }}</summary>
            <table class="mt-2 w-full text-xs">
              <thead class="text-left text-gray-500">
                <tr><th class="py-0.5">{{ t.month }}</th><th>{{ t.share }}</th><th class="text-right">{{ t.fee }}</th><th class="text-right">{{ t.meal }}</th></tr>
              </thead>
              <tbody>
                <tr v-for="line in draft.calculation.months" :key="line.month" class="border-t border-gray-100" :class="line.missing ? 'text-amber-800' : ''">
                  <td class="py-0.5">{{ de.months[line.month - 1] }} <span class="text-gray-500">({{ t.days(formatDate(line.from), formatDate(line.to)) }})</span></td>
                  <td>{{ shareText(line.share) }}</td>
                  <td class="text-right">{{ line.missing && line.mealsIncluded === null ? t.noPrice : `${formatEuro(line.parentCents)}${line.missing ? ` (${t.noPrice})` : ''}` }}</td>
                  <td class="text-right">{{ line.mealsIncluded === null ? '' : `${formatEuro(line.mealCents)} (${line.mealsIncluded ? de.careFees.settings.included : de.careFees.settings.extra})` }}</td>
                </tr>
                <tr class="border-t border-gray-300 font-medium">
                  <td class="py-0.5">{{ t.sum }}</td><td />
                  <td class="text-right">{{ formatEuro(draft.calculation.parentTotalCents) }}</td>
                  <td class="text-right">{{ formatEuro(draft.calculation.mealTotalCents) }} ({{ de.careFees.settings.extra }})</td>
                </tr>
              </tbody>
            </table>
          </details>

          <section v-if="context" class="space-y-3 border-t border-gray-200 pt-4">
            <h3 class="font-medium">{{ t.letter }}</h3>
            <MoreHint class="text-xs text-gray-600" :text="t.letterHint" :more="t.letterHintMore" />
            <LetterEditor v-model="entries" v-model:fits="fits" :context="context" />
          </section>
        </template>

        <section v-if="letterList.length" class="space-y-1">
          <h3 class="font-medium">{{ t.letters }}</h3>
          <ul class="divide-y divide-gray-100 rounded border border-gray-200">
            <li v-for="letter in letterList" :key="letter.id" class="flex flex-wrap items-center gap-2 p-2">
              <div class="min-w-0 flex-1">
                <p>{{ t.letterLine(letter.year, formatDate(letter.from), formatDate(letter.to), formatEuro(letter.parentTotalCents)) }}</p>
                <p class="text-xs text-gray-600">
                  {{ t.letterBy(formatDate(letter.letterDate), letter.createdBy) }}<template v-if="letter.documentId === null"> · {{ t.noCopy }}</template>
                </p>
              </div>
              <UButton size="xs" color="neutral" variant="outline" icon="i-lucide-printer" :label="t.open" :to="`/print/children/care-fees/${letter.id}`" target="_blank" />
              <UButton size="xs" color="error" variant="ghost" icon="i-lucide-trash-2" :label="de.common.delete" @click="deleteLetter(letter)" />
            </li>
          </ul>
        </section>

        <p v-if="confirmingReplace && draft?.existingLetter" class="rounded bg-amber-50 p-2 text-amber-900" role="alert">
          {{ t.replaceQuestion(year, formatDate(draft.existingLetter.letterDate)) }}
        </p>
        <p v-if="draft && !fits" class="rounded bg-red-50 p-2 font-medium text-red-800" role="alert">{{ t.tooLong }}</p>
        <p v-if="toCheck" class="rounded bg-amber-50 p-2 text-amber-900" role="status">{{ t.checkTexts(toCheck) }}</p>
        <div class="flex flex-wrap justify-end gap-2">
          <UButton color="neutral" variant="ghost" class="min-h-11" :label="de.common.cancel" @click="setOpen(false)" />
          <UButton
            color="neutral" variant="outline" class="min-h-11" icon="i-lucide-rotate-ccw" :label="t.recompute" :title="t.recomputeHint"
            :disabled="loading || printing" @click="recompute"
          />
          <UButton
            class="min-h-11" icon="i-lucide-printer" :color="confirmingReplace ? 'warning' : 'primary'"
            :label="printing ? t.printing : confirmingReplace ? t.replaceAndPrint : t.print" :loading="printing" :disabled="!draft || loading || !fits" @click="startPrint"
          />
        </div>
      </div>
    </template>
  </UModal>
</template>
