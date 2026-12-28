<script setup lang="ts">
import { CHILD_WORDS, euroInput, formatEuro, parseEuro, type ChildWord } from '#shared/domain/careFees'
import { isValidIsoDate, parseIsoDate, todayIso } from '#shared/domain/dates'
import type { CareFeeDraftDto, CareFeeLetterCreatedDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { errorMessage } from '~/utils/errors'
import { formatDate } from '~/utils/format'

/**
 * „Betreuungskosten-Bescheinigung“ (Leitung and Träger, office only): the year (last year to begin with), then the
 * computed letter with every value changeable by hand – period, letter date, address, salutation, how the child is
 * named, the amounts and whether the meals are included – and the month table to check the numbers. „Neu berechnen“
 * resets everything to the computed values. „Drucken / PDF“ stores the letter, files its PDF in the child's documents
 * and opens the print page in a new tab.
 */
const props = defineProps<{ childId: number }>()
const open = defineModel<boolean>('open', { required: true })
const t = de.careFees.dialog
const toast = useToast()

const thisYear = parseIsoDate(todayIso()).year
const year = ref(thisYear - 1)
const yearItems = Array.from({ length: 8 }, (_, index) => thisYear - 6 + index).map(value => ({ label: String(value), value }))
const draft = ref<CareFeeDraftDto | null>(null)
const loadError = ref<unknown>(null)
const loading = ref(false)
const printing = ref(false)

interface Form {
  from: string; to: string; letterDate: string; address: string; salutation: string; childWord: ChildWord
  monthlyParent: string; parentTotal: string; monthlyMeal: string; mealTotal: string; mealsIncluded: boolean; place: string; signer: string
}
const form = reactive<Form>({
  from: '', to: '', letterDate: '', address: '', salutation: '', childWord: 'child', monthlyParent: '', parentTotal: '',
  monthlyMeal: '', mealTotal: '', mealsIncluded: true, place: '', signer: '',
})

/** Fills the form from the computed letter: all of it, or only the amounts (a period changed by hand stays). */
function fill(value: CareFeeDraftDto, amountsOnly = false) {
  const content = value.content
  Object.assign(form, {
    monthlyParent: euroInput(content.monthlyParentCents), parentTotal: euroInput(content.parentTotalCents),
    monthlyMeal: euroInput(content.monthlyMealCents), mealTotal: euroInput(content.mealTotalCents), mealsIncluded: content.mealsIncluded,
  })
  if (amountsOnly) return
  Object.assign(form, {
    from: content.from, to: content.to, letterDate: content.letterDate, address: content.address, salutation: content.salutation,
    childWord: content.childWord, place: content.place, signer: content.signer,
  })
}

async function load(period: { from: string; to: string } | null = null) {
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
// Each opening starts with last year's computed letter.
watch(open, (value) => {
  if (!value) return
  // A changed year loads by its own watcher.
  if (year.value !== thisYear - 1) year.value = thisYear - 1
  else load()
}, { immediate: true })
watch(year, () => { if (open.value) load() })

const periodChanged = computed(() => !!draft.value && (form.from !== draft.value.content.from || form.to !== draft.value.content.to))
const periodValid = computed(() => isValidIsoDate(form.from) && isValidIsoDate(form.to) && form.from <= form.to
  && parseIsoDate(form.from).year === year.value && parseIsoDate(form.to).year === year.value)
function recomputePeriod() {
  if (periodValid.value) load({ from: form.from, to: form.to })
}

/** A field differs from the computed value. */
const changed = (field: 'monthlyParent' | 'parentTotal' | 'monthlyMeal' | 'mealTotal') => {
  const content = draft.value?.content
  if (!content) return false
  const computedCents = { monthlyParent: content.monthlyParentCents, parentTotal: content.parentTotalCents, monthlyMeal: content.monthlyMealCents, mealTotal: content.mealTotalCents }[field]
  return parseEuro(form[field]) !== computedCents
}
const monthNames = computed(() => (draft.value?.warnings.missingMonths ?? []).map(month => de.months[month - 1]).join(', '))
const shareText = (share: number) => (share === 1 ? t.full : share === 0.5 ? t.half : `${Math.round(share * 1000) / 10} %`)

async function print() {
  const amounts = [form.monthlyParent, form.parentTotal, form.monthlyMeal, form.mealTotal].map(parseEuro)
  if (amounts.some(value => value === null)) {
    toast.add({ title: t.invalidAmount, color: 'error' })
    return
  }
  if (!periodValid.value || !isValidIsoDate(form.letterDate)) {
    toast.add({ title: t.invalidPeriod, color: 'error' })
    return
  }
  const [monthlyParentCents, parentTotalCents, monthlyMealCents, mealTotalCents] = amounts as number[]
  // Opened now (a click), filled once the letter exists – a window opened after the request would be blocked.
  const target = window.open('', '_blank')
  printing.value = true
  try {
    const created = await $fetch<CareFeeLetterCreatedDto>(`/api/children/${props.childId}/care-fee-letters`, {
      method: 'POST',
      body: {
        year: year.value, from: form.from, to: form.to, letterDate: form.letterDate, address: form.address, salutation: form.salutation,
        childWord: form.childWord, parentTotalCents, monthlyParentCents, mealTotalCents, monthlyMealCents, mealsIncluded: form.mealsIncluded,
        place: form.place, signer: form.signer,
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
  }
}

const amountInput = 'w-28 rounded border border-gray-300 px-1 py-1 text-right'
const childWordItems = CHILD_WORDS.map(word => ({ value: word, label: t.childWords[word] }))
</script>

<template>
  <UModal v-model:open="open" :title="t.title" :ui="{ content: 'sm:max-w-3xl' }">
    <template #body>
      <div class="space-y-4 text-sm">
        <div class="flex flex-wrap items-end gap-3">
          <UFormField :label="t.year">
            <USelect v-model="year" :items="yearItems" class="w-28" />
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
            <UFormField :label="t.address"><UTextarea v-model="form.address" :rows="4" autoresize class="w-full" /></UFormField>
            <div class="space-y-3">
              <UFormField :label="t.salutation"><UInput v-model="form.salutation" class="w-full" /></UFormField>
              <UFormField :label="t.childWord"><USelect v-model="form.childWord" :items="childWordItems" class="w-full" /></UFormField>
            </div>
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
            <UFormField :label="t.mealTotal" :hint="changed('mealTotal') ? t.changed : undefined">
              <input v-model="form.mealTotal" inputmode="decimal" :class="amountInput"> €
            </UFormField>
          </div>
          <UCheckbox v-model="form.mealsIncluded" :label="t.mealsIncluded" />
          <div class="grid gap-3 sm:grid-cols-2">
            <UFormField :label="t.place"><UInput v-model="form.place" class="w-full" /></UFormField>
            <UFormField :label="t.signer"><UInput v-model="form.signer" class="w-full" /></UFormField>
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
                  <td class="text-right">{{ line.missing ? t.noPrice : formatEuro(line.parentCents) }}</td>
                  <td class="text-right">{{ line.missing ? '' : `${formatEuro(line.mealCents)}${line.mealsIncluded ? ` (${de.careFees.settings.included})` : ''}` }}</td>
                </tr>
                <tr class="border-t border-gray-300 font-medium">
                  <td class="py-0.5">{{ t.sum }}</td><td />
                  <td class="text-right">{{ formatEuro(draft.calculation.parentTotalCents) }}</td>
                  <td class="text-right">{{ formatEuro(draft.calculation.mealTotalCents) }}</td>
                </tr>
              </tbody>
            </table>
          </details>
        </template>

        <div class="flex flex-wrap justify-end gap-2">
          <UButton color="neutral" variant="ghost" class="min-h-11" :label="de.common.cancel" @click="open = false" />
          <UButton
            color="neutral" variant="outline" class="min-h-11" icon="i-lucide-rotate-ccw" :label="t.recompute" :title="t.recomputeHint"
            :disabled="loading || printing" @click="load()"
          />
          <UButton class="min-h-11" icon="i-lucide-printer" :label="printing ? t.printing : t.print" :loading="printing" :disabled="!draft || loading" @click="print" />
        </div>
      </div>
    </template>
  </UModal>
</template>
