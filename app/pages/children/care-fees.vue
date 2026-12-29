<script setup lang="ts">
import { formatEuro, type CareFeeLetterContent } from '#shared/domain/careFees'
import {
  bulkContent, bulkLetterKind, bulkPortions, bulkPrintPath, bulkSelectable, firstBulkSelection, firstNames, needsCheck, recomputes, retryReplaceId,
} from '#shared/domain/careFeeBulk'
import { isValidIsoDate, parseIsoDate, todayIso } from '#shared/domain/dates'
import { finalLetter, startLetterEntries, type LetterSheetData } from '#shared/domain/letterTexts'
import type { CareFeeBulkChildDto, CareFeeBulkListDto, CareFeeBulkPrintedDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { errorMessage } from '~/utils/errors'
import { formatDate } from '~/utils/format'

/**
 * „Bescheinigungen drucken“ (docs/BETRIEB.md „Betreuungskosten-Bescheinigung“): the letters of all or some children of a
 * year in one go. The list shows who was there with the computed figures; children with something to check are not ticked
 * at first and open in their letter's dialog. A letter already printed is printed again as it is, unless „neu berechnen“
 * is ticked. Printing sends one child after the other (progress, a failing child stops no other, leaving the page stops
 * after the current one – what is made is found again); then one page opens with all letters. Leitung and Träger in the
 * office only; the server computes every letter itself.
 */
const t = de.careFees.bulk
const { rights, onTablet } = useChildRights()
if (!rights.value?.isManager || onTablet.value) await navigateTo('/children')
useHead({ title: t.title })
const confirm = useConfirm()

const thisYear = parseIsoDate(todayIso()).year
const year = ref(thisYear - 1)
const yearItems = Array.from({ length: 7 }, (_, index) => thisYear - index).map(value => ({ label: String(value), value }))
const letterDate = ref(todayIso())
const { data, error, status, refresh } = await useFetch<CareFeeBulkListDto>('/api/care-fee-letters/batch/children', { query: { year }, key: 'care-fee-bulk' })
const list = computed(() => data.value?.children ?? [])

// ---- What is ticked ----

const selected = ref(new Set<number>())
/**
 * „neu berechnen“ instead of printing the stored letter again, child -> the letter it was ticked for: only ever by hand,
 * never by „Alle auswählen“, and void as soon as the child has another letter (recomputes).
 */
const recompute = ref(new Map<number, number>())
const tooLong = ref(new Set<number>())
/** Something was chosen, opened or printed: from then on nothing changes the choice but the user. */
let touched = false
const nameOf = (child: Pick<CareFeeBulkChildDto, 'lastName' | 'firstName'>) => `${child.lastName}, ${child.firstName}`

function setIn(target: Ref<Set<number>>, ids: readonly number[], on: boolean) {
  const next = new Set(target.value)
  for (const id of ids) {
    if (on) next.add(id)
    else next.delete(id)
  }
  target.value = next
}
function tick(ids: readonly number[], on: boolean) {
  touched = true
  setIn(selected, ids, on)
}
function setRecompute(child: CareFeeBulkChildDto, on: boolean) {
  touched = true
  const next = new Map(recompute.value)
  if (on && child.letter) next.set(child.childId, child.letter.id)
  else next.delete(child.childId)
  recompute.value = next
}
watch(year, () => {
  touched = false
  selected.value = new Set()
  recompute.value = new Map()
  tooLong.value = new Set()
  results.value = null
})
/** A new list keeps the choice (without children who are gone); an untouched one is ticked by the rule. */
watch([data, tooLong], () => {
  if (!data.value || data.value.year !== year.value) return
  const known = new Set(list.value.map(child => child.childId))
  if (!touched) selected.value = firstBulkSelection(list.value, tooLong.value)
  else if ([...selected.value].some(id => !known.has(id))) selected.value = new Set([...selected.value].filter(id => known.has(id)))
}, { immediate: true })

// ---- The list ----

/** -1 = all groups, 0 = no group, otherwise the group id. */
const groupFilter = ref(-1)
const groupNames = computed(() => new Map((data.value?.groups ?? []).map(group => [group.id, group.name])))
const groupItems = computed(() => [
  { label: de.children.allGroups, value: -1 },
  ...(data.value?.groups ?? []).filter(group => list.value.some(child => child.groupId === group.id)).map(group => ({ label: group.name, value: group.id })),
  ...(list.value.some(child => child.groupId === null || !groupNames.value.has(child.groupId)) ? [{ label: de.children.noGroup, value: 0 }] : []),
])
const groupKey = (child: CareFeeBulkChildDto) => (child.groupId !== null && groupNames.value.has(child.groupId) ? child.groupId : 0)
const shown = computed(() => (groupFilter.value === -1 ? list.value : list.value.filter(child => groupKey(child) === groupFilter.value)))
const rows = computed(() => shown.value.map((child) => {
  const again = recomputes(child, recompute.value)
  return {
    child, name: nameOf(child), again, kind: bulkLetterKind(child, again), content: bulkContent(child, again), selectable: bulkSelectable(child),
    hints: needsCheck(child, again, tooLong.value.has(child.childId)) ? hintsOf(child) : [],
  }
}))
/** Only children in the list are printed: ticked ones of another group wait until the filter shows them. */
const chosen = computed(() => rows.value.filter(row => row.selectable && selected.value.has(row.child.childId)))
const hiddenChosen = computed(() => list.value.filter(child => selected.value.has(child.childId)).length - chosen.value.length)
const count = (kind: 'new' | 'stored' | 'replace') => chosen.value.filter(row => row.kind === kind).length

function hintsOf(child: CareFeeBulkChildDto): string[] {
  const { warnings } = child
  return [
    warnings.noCareType && t.hints.noCareType,
    warnings.missingMonths.length > 0 && t.hints.missing(warnings.missingMonths.map(month => de.months[month - 1]).join(', ')),
    warnings.movedIn && t.hints.movedIn(formatDate(warnings.movedIn.date), warnings.movedIn.facility),
    warnings.movedOut && t.hints.movedOut(formatDate(warnings.movedOut.date), warnings.movedOut.facility),
    warnings.careTypeChanged && t.hints.careTypeChanged,
    warnings.mixedMeals && t.hints.mixedMeals,
    tooLong.value.has(child.childId) && t.hints.tooLong,
  ].filter((hint): hint is string => !!hint)
}
function mealsText(content: CareFeeLetterContent): string {
  const included = content.mealsIncluded && content.monthlyMealCents > 0 ? t.mealsIncluded : ''
  const onTop = content.mealTotalCents > 0 ? t.mealsOnTop(formatEuro(content.mealTotalCents)) : ''
  return [included, onTop].filter(Boolean).join(', ') || '–'
}

/** The letters that would be made new, laid out unseen: does each fit on its page? */
const checked = computed(() => {
  const value = data.value
  if (!value) return []
  const day = isValidIsoDate(letterDate.value) ? letterDate.value : todayIso()
  const entries = startLetterEntries(value.template)
  return value.children.filter(child => bulkLetterKind(child, recomputes(child, recompute.value)) !== 'stored').map(child => ({
    id: child.childId,
    sheet: {
      ...finalLetter(entries, { content: { ...child.content, letterDate: day }, child: child.child, layout: value.layout }), margins: value.layout.margins,
    } satisfies LetterSheetData,
  }))
})
function onFit(id: number, fits: boolean) {
  if (tooLong.value.has(id) === fits) setIn(tooLong, [id], !fits)
}

// ---- One child's dialog ----

const dialogChild = ref<number | null>(null)
function openLetter(id: number) {
  touched = true
  dialogChild.value = id
}
const dialogOpen = computed({
  get: () => dialogChild.value !== null,
  // The letter may have been printed, replaced or deleted there.
  set: (open) => {
    if (open) return
    dialogChild.value = null
    refresh()
  },
})

// ---- Printing ----

interface Item { childId: number; name: string; replaceLetterId: number | null; locked: boolean }
interface Failure { item: Item; reason: string }
const running = ref<{ done: number; total: number; name: string } | null>(null)
const results = ref<{ letters: Map<number, number>; withoutCopy: number; failures: Failure[] } | null>(null)
const stopping = ref(false)
/** The letters made or found, in the order of the list (a retried child comes last otherwise; matters for several pages). */
const finished = computed(() => {
  const place = new Map(list.value.map((child, index) => [child.childId, index]))
  return [...(results.value?.letters ?? [])].sort(([a], [b]) => (place.get(a) ?? 0) - (place.get(b) ?? 0)).map(([, id]) => id)
})

async function start() {
  if (!isValidIsoDate(letterDate.value) || !chosen.value.length) return
  // Exactly what the question names, whatever the list does meanwhile.
  const items: Item[] = chosen.value.map(row => ({
    childId: row.child.childId, name: row.name, replaceLetterId: row.kind === 'replace' ? row.child.letter!.id : null, locked: row.child.locked,
  }))
  const replaced = chosen.value.filter(row => row.kind === 'replace').map(row => `${row.child.firstName} ${row.child.lastName}`)
  if (replaced.length && !await confirm(t.replaceConfirm(replaced.length, firstNames(replaced)), { confirmLabel: t.replaceYes })) return
  touched = true
  results.value = { letters: new Map(), withoutCopy: 0, failures: [] }
  await run(items)
}
function retry() {
  const failures = results.value?.failures ?? []
  if (!results.value || !failures.length || !isValidIsoDate(letterDate.value)) return
  results.value = { ...results.value, failures: [] }
  // One that has another letter by now (replaced after all, or by hand) prints that one as it is.
  const children = new Map(list.value.map(child => [child.childId, child]))
  return run(failures.map(({ item }) => ({ ...item, replaceLetterId: retryReplaceId(item.replaceLetterId, children.get(item.childId)) })))
}
async function run(items: Item[]) {
  const target = results.value
  if (!target || running.value) return
  stopping.value = false
  running.value = { done: 0, total: items.length, name: '' }
  for (const [index, item] of items.entries()) {
    if (stopping.value) {
      target.failures.push(...items.slice(index).map(rest => ({ item: rest, reason: t.stopped })))
      break
    }
    running.value = { done: index, total: items.length, name: item.name }
    try {
      const printed = await $fetch<CareFeeBulkPrintedDto>('/api/care-fee-letters/batch', {
        method: 'POST', body: { childId: item.childId, year: year.value, letterDate: letterDate.value, replaceLetterId: item.replaceLetterId },
      })
      target.letters.set(item.childId, printed.id)
      // With a Sperrvermerk the Leitung cannot make the missing copy: no use to ask for it.
      if (printed.documentId === null && !item.locked) target.withoutCopy++
    }
    catch (failed) {
      target.failures.push({ item, reason: errorMessage(failed) })
      // Signed out: every further child would fail the same way.
      if ((failed as { statusCode?: number }).statusCode === 401) stopping.value = true
    }
  }
  results.value = { ...target }
  running.value = null
  await refresh()
}
onBeforeUnmount(() => { stopping.value = true })
const busy = computed(() => running.value !== null)
</script>

<template>
  <div class="max-w-6xl space-y-4">
    <div class="flex flex-wrap items-center gap-3">
      <UButton color="neutral" variant="ghost" class="min-h-11" icon="i-lucide-arrow-left" :label="de.children.title" to="/children?tab=list" />
      <h1 class="text-xl font-semibold">{{ t.title }}</h1>
    </div>
    <MoreHint class="text-sm text-gray-600" :text="t.intro" :more="t.introMore" />

    <div class="flex flex-wrap items-end gap-3 rounded-lg bg-white p-4 text-sm ring-1 ring-gray-200">
      <UFormField :label="t.year"><USelect v-model="year" :items="yearItems" class="w-28" :disabled="busy" /></UFormField>
      <UFormField :label="t.letterDate" :help="t.letterDateHint">
        <DateTextInput v-model="letterDate" :label="t.letterDate" :disabled="busy" />
      </UFormField>
      <UFormField :label="de.children.fields.group"><USelect v-model="groupFilter" :items="groupItems" class="w-48" :disabled="busy" /></UFormField>
    </div>

    <p v-if="error" class="rounded-lg bg-white p-4 text-sm text-red-700 ring-1 ring-gray-200" role="alert">{{ errorMessage(error) }}</p>
    <p v-else-if="!list.length && status !== 'pending'" class="text-sm text-gray-600">{{ t.empty(year) }}</p>
    <template v-else>
      <div class="flex flex-wrap items-center gap-2">
        <UButton class="min-h-11" color="neutral" variant="outline" :label="t.all" :disabled="busy" @click="tick(rows.filter(row => row.selectable).map(row => row.child.childId), true)" />
        <UButton class="min-h-11" color="neutral" variant="outline" :label="t.none" :disabled="busy" @click="tick(rows.map(row => row.child.childId), false)" />
        <p class="text-sm text-gray-600" role="status">{{ t.chosen(chosen.length, rows.length) }}<template v-if="hiddenChosen"> {{ t.hidden(hiddenChosen) }}</template></p>
      </div>

      <!-- On a phone the table scrolls sideways in its box, never the page. -->
      <div class="overflow-x-auto rounded-lg bg-white ring-1 ring-gray-200" :class="status === 'pending' ? 'opacity-60' : ''">
        <table class="w-full text-sm">
          <thead class="bg-gray-100 text-left text-xs text-gray-600">
            <tr>
              <th class="px-3 py-2">{{ t.columns.child }}</th><th class="px-3 py-2">{{ de.children.fields.group }}</th><th class="px-3 py-2">{{ t.columns.period }}</th>
              <th class="px-3 py-2 text-right">{{ t.columns.fee }}</th><th class="px-3 py-2">{{ t.columns.meals }}</th><th class="px-3 py-2">{{ t.columns.state }}</th><th class="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in rows" :key="row.child.childId" class="border-t border-gray-100 align-top" :class="row.hints.length ? 'bg-amber-50' : ''">
              <td class="px-3">
                <label class="flex min-h-11 items-center gap-2 font-medium" :class="row.selectable ? 'cursor-pointer' : 'text-gray-500'">
                  <input
                    type="checkbox" class="size-5 shrink-0" :checked="row.selectable && selected.has(row.child.childId)" :disabled="busy || !row.selectable"
                    @change="tick([row.child.childId], ($event.target as HTMLInputElement).checked)"
                  >
                  {{ row.name }}
                </label>
              </td>
              <td class="px-3 py-3">{{ row.child.groupId === null ? '–' : groupNames.get(row.child.groupId) ?? '–' }}</td>
              <td class="px-3 py-3 whitespace-nowrap">{{ formatDate(row.content.from) }} – {{ formatDate(row.content.to) }}</td>
              <td class="px-3 py-3 text-right whitespace-nowrap">{{ formatEuro(row.content.parentTotalCents) }}</td>
              <td class="px-3 py-3">{{ mealsText(row.content) }}</td>
              <td class="min-w-56 px-3 py-3">
                <template v-if="row.child.letter">
                  <p>{{ t.printedOn(formatDate(todayIso(new Date(row.child.letter.createdAt)))) }}</p>
                  <label v-if="!row.child.locked" class="flex min-h-11 cursor-pointer items-center gap-2">
                    <input
                      type="checkbox" class="size-5 shrink-0" :checked="row.again" :disabled="busy" :aria-label="t.recomputeOf(row.name)"
                      @change="setRecompute(row.child, ($event.target as HTMLInputElement).checked)"
                    >
                    {{ t.recompute }}
                  </label>
                </template>
                <p v-if="row.child.locked" class="text-gray-600">{{ t.locked }}</p>
                <div v-if="row.hints.length" class="text-amber-900">
                  <p class="font-medium">{{ t.check }}</p>
                  <ul class="list-disc pl-4"><li v-for="hint in row.hints" :key="hint">{{ hint }}</li></ul>
                </div>
              </td>
              <td class="px-3 py-1 text-right">
                <UButton
                  v-if="!row.child.locked" class="min-h-11" size="sm" color="neutral" variant="outline" icon="i-lucide-file-pen-line" :label="t.openLetter"
                  :aria-label="t.openLetterOf(row.name)" :disabled="busy" @click="openLetter(row.child.childId)"
                />
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="sticky bottom-0 z-10 space-y-3 rounded-lg bg-white p-4 text-sm shadow ring-1 ring-gray-200">
        <div v-if="running" class="space-y-2" role="status">
          <p class="font-medium">{{ t.progress(running.done, running.total) }} <span class="font-normal text-gray-600">{{ running.name }}</span></p>
          <progress class="h-2 w-full" :value="running.done" :max="running.total" :aria-label="t.title" />
          <div class="flex flex-wrap items-center gap-3">
            <UButton class="min-h-11" color="neutral" variant="outline" icon="i-lucide-square" :label="stopping ? t.stopsNow : t.stop" :disabled="stopping" @click="stopping = true" />
            <p class="text-gray-600">{{ t.leaving }}</p>
          </div>
        </div>
        <template v-else>
          <div v-if="results" class="space-y-2">
            <template v-if="finished.length">
              <p class="font-medium" role="status">{{ t.done(finished.length) }}</p>
              <p v-if="results.withoutCopy" class="text-amber-900">{{ t.withoutCopy(results.withoutCopy) }}</p>
              <div class="flex flex-wrap gap-2">
                <UButton
                  v-for="(portion, index) in bulkPortions(finished)" :key="index" class="min-h-11" icon="i-lucide-printer" :to="bulkPrintPath(portion)" target="_blank"
                  :label="t.openAll(portion.length)"
                />
              </div>
            </template>
            <div v-if="results.failures.length" class="space-y-2 rounded bg-red-50 p-2 text-red-800" role="alert">
              <p class="font-medium">{{ t.failed(results.failures.length) }}</p>
              <!-- Up to all children after „Anhalten“: scrolls in itself, or the panel would cover the list. -->
              <ul class="max-h-40 list-disc overflow-y-auto pl-4" tabindex="0"><li v-for="failure in results.failures" :key="failure.item.childId">{{ failure.item.name }}: {{ failure.reason }}</li></ul>
              <UButton class="min-h-11" color="neutral" variant="outline" icon="i-lucide-rotate-ccw" :label="t.retry" :disabled="!isValidIsoDate(letterDate) || status === 'pending'" @click="retry" />
            </div>
          </div>
          <div class="flex flex-wrap items-center gap-3">
            <UButton
              class="min-h-11" icon="i-lucide-files" :color="finished.length ? 'neutral' : 'primary'" :variant="finished.length ? 'outline' : 'solid'" :label="t.start(chosen.length)"
              :disabled="!chosen.length || !isValidIsoDate(letterDate) || status === 'pending'" @click="start"
            />
            <p v-if="chosen.length" class="text-gray-600">{{ t.summary(count('new'), count('stored'), count('replace')) }}</p>
          </div>
        </template>
      </div>
    </template>

    <LetterFitCheck :letters="checked" @fit="onFit" />
    <ChildrenCareFeeDialog v-if="dialogChild !== null" v-model:open="dialogOpen" :child-id="dialogChild" :start-year="year" />
  </div>
</template>
