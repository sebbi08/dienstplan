<script setup lang="ts">
import { NO_PARENTS, groupByArea, parentsText, shownParents } from '#shared/domain/childConsents'
import type { ChildRecordDto, ConsentAnswerInput, ConsentParents, ConsentQuestionDto, TriState } from '#shared/types/api'
import { de } from '~/locales/de'
import { consentSinceText, consentValueText } from '~/utils/consentSettings'
import { formatDateTime } from '~/utils/format'

/**
 * Consents and permissions (Einwilligungen & Erlaubnisse) of the parents: the facility's own questions grouped by area,
 * each ja / nein / offen; the open ones are grey. A question the facility hid shows only where this child has an
 * answer, under „ausgeblendete Fragen“: the answer stays as proof and can only be withdrawn (nein) or cleared, a stored
 * ja may stay but no new one is given. Beside each answer: since when and by whom (`consentSinceText`); „Verlauf“ lists
 * every change of the child's answers (Einwilligungen nachweisbar). A question with „Mama / Papa auswählen“ shows behind
 * a „ja“ two boxes Mama and Papa (for whom of the parents it is given); nein / offen clear them (the server does the same).
 * A hidden question's ja keeps or loses them, a box not ticked before cannot be ticked.
 */
/** `reload` re-reads the record; the busy flag stays on until it is done, so the next action works on fresh data. */
const props = defineProps<{ child: ChildRecordDto; reload: () => Promise<unknown> }>()
const { busy, run } = useBusyAction(() => props.reload())

const visible = computed(() => props.child.consentQuestions.filter(question => !question.hidden))
const hidden = computed(() => props.child.consentQuestions.filter(question => question.hidden))
const blocks = computed(() => groupByArea(visible.value))
const answerOf = (id: number): TriState => props.child.consents[id] ?? null
const sinceOf = (id: number) => consentSinceText(props.child.consentSince[id])
const storedParentsOf = (id: number): ConsentParents => props.child.consentParents[id] ?? NO_PARENTS
/** „Mama, Papa“ behind a stored ja of a question that asks it ('' otherwise). */
const parentsShownOf = (question: ConsentQuestionDto) =>
  parentsText(shownParents(question, answerOf(question.id), props.child.consentParents[question.id]))
const cp = de.children.consentParents
const h = de.children.consentHistory
const historyOpen = ref(false)

const editing = ref(false)
const form = reactive<Record<number, TriState>>({})
const parentsForm = reactive<Record<number, ConsentParents>>({})
function reset() {
  for (const key of Object.keys(form)) delete form[Number(key)]
  for (const key of Object.keys(parentsForm)) delete parentsForm[Number(key)]
  for (const question of props.child.consentQuestions) {
    form[question.id] = answerOf(question.id)
    parentsForm[question.id] = { ...storedParentsOf(question.id) }
  }
}
/** The boxes show behind a ja of a question with Mama / Papa. */
const asksParents = (question: ConsentQuestionDto) => question.parentsChoice && form[question.id] === true
// Leaving ja (nein / offen) clears the boxes at once, as the save would: a later ja in the same edit starts empty.
watch(form, () => {
  for (const [key, value] of Object.entries(form)) {
    const parents = parentsForm[Number(key)]
    if (value !== true && parents && (parents.mother || parents.father)) parentsForm[Number(key)] = { ...NO_PARENTS }
  }
}, { deep: true })
reset()
// Another section's save refreshes the record; do not wipe what is being typed here.
watch(() => [props.child.consents, props.child.consentParents], () => { if (!editing.value) reset() })
watch(editing, (value) => { if (value) reset() })

async function save() {
  const answers: ConsentAnswerInput[] = props.child.consentQuestions.map((question) => {
    const value = form[question.id] ?? null
    return asksParents(question) ? { questionId: question.id, value, ...parentsForm[question.id]! } : { questionId: question.id, value }
  })
  const ok = await run(() => $fetch<unknown>(`/api/children/${props.child.id}/consents`, { method: 'PUT', body: { answers } }), de.common.saved)
  if (ok) editing.value = false
}
function cancel() {
  reset()
  editing.value = false
}
</script>

<template>
  <ChildrenChildSection v-model:editing="editing" :title="de.children.sections.consents" :stamp="child.stamps.consents" :can-edit="child.canEdit">
    <template #banner><ChildrenReviewBanner :child="child" section="consents" :reload="reload" /></template>

    <p v-if="!child.consentQuestions.length" class="text-sm text-gray-500">{{ de.children.noConsentQuestions }}</p>
    <div class="grid gap-4 md:grid-cols-2">
      <div v-for="block in blocks" :key="block.area" class="space-y-1">
        <h3 class="text-xs font-semibold uppercase tracking-wide text-gray-500">{{ block.area }}</h3>
        <ul class="divide-y divide-gray-100 text-sm">
          <li v-for="question in block.questions" :key="question.id" class="flex items-center justify-between gap-3 py-1.5">
            <span>
              {{ question.text }}
              <span v-if="sinceOf(question.id)" class="block text-xs text-gray-500">{{ sinceOf(question.id) }}</span>
            </span>
            <span class="whitespace-nowrap">
              <ChildrenTriStateSelect :model-value="answerOf(question.id)" readonly /><template v-if="parentsShownOf(question)"> ({{ parentsShownOf(question) }})</template>
            </span>
          </li>
        </ul>
      </div>
    </div>

    <template #edit>
      <form class="space-y-4" @submit.prevent="save">
        <div class="grid gap-4 md:grid-cols-2">
          <div v-for="block in blocks" :key="block.area" class="space-y-1">
            <h3 class="text-xs font-semibold uppercase tracking-wide text-gray-500">{{ block.area }}</h3>
            <ul class="divide-y divide-gray-100 text-sm">
              <li v-for="question in block.questions" :key="question.id" class="flex flex-wrap items-center justify-between gap-2 py-1.5">
                <span>{{ question.text }}</span>
                <ChildrenTriStateSelect v-model="form[question.id]!" :label="question.text" />
                <div v-if="asksParents(question)" class="flex w-full justify-end gap-4" role="group" :aria-label="cp.label(question.text)">
                  <UCheckbox v-model="parentsForm[question.id]!.mother" class="min-h-11 items-center" :label="cp.mother" />
                  <UCheckbox v-model="parentsForm[question.id]!.father" class="min-h-11 items-center" :label="cp.father" />
                </div>
              </li>
            </ul>
          </div>
        </div>
        <div v-if="hidden.length" class="space-y-1 border-t border-gray-100 pt-3">
          <h3 class="text-xs font-semibold uppercase tracking-wide text-gray-500">{{ de.children.consentsHidden }}</h3>
          <p class="text-xs text-gray-500">{{ de.children.consentsHiddenEditHint }}</p>
          <ul class="divide-y divide-gray-100 text-sm">
            <li v-for="question in hidden" :key="question.id" class="flex flex-wrap items-center justify-between gap-2 py-1.5 text-gray-600">
              <span>{{ question.text }} <span class="text-xs text-gray-400">({{ question.area }})</span></span>
              <ChildrenTriStateSelect v-model="form[question.id]!" :label="question.text" :allow-yes="answerOf(question.id) === true" />
              <!-- No new tick for a hidden question: a box not ticked before stays off. -->
              <div v-if="asksParents(question)" class="flex w-full justify-end gap-4" role="group" :aria-label="cp.label(question.text)">
                <UCheckbox
                  v-model="parentsForm[question.id]!.mother" class="min-h-11 items-center" :label="cp.mother"
                  :disabled="!storedParentsOf(question.id).mother"
                />
                <UCheckbox
                  v-model="parentsForm[question.id]!.father" class="min-h-11 items-center" :label="cp.father"
                  :disabled="!storedParentsOf(question.id).father"
                />
              </div>
            </li>
          </ul>
        </div>
        <div class="flex gap-2">
          <UButton type="submit" :label="de.common.save" :loading="busy" :disabled="busy" />
          <UButton type="button" color="neutral" variant="ghost" :label="de.common.cancel" @click="cancel" />
        </div>
      </form>
    </template>

    <!-- A hidden question is no longer asked; its answer stays as proof (the edit form offers only nein / offen). -->
    <div v-if="hidden.length && !editing" class="space-y-1 border-t border-gray-100 pt-3">
      <h3 class="text-xs font-semibold uppercase tracking-wide text-gray-500">{{ de.children.consentsHidden }}</h3>
      <p class="text-xs text-gray-500">{{ de.children.consentsHiddenHint }}</p>
      <ul class="divide-y divide-gray-100 text-sm">
        <li v-for="question in hidden" :key="question.id" class="flex items-center justify-between gap-3 py-1.5 text-gray-600">
          <span>
            {{ question.text }} <span class="text-xs text-gray-400">({{ question.area }})</span>
            <span v-if="sinceOf(question.id)" class="block text-xs text-gray-500">{{ sinceOf(question.id) }}</span>
          </span>
          <span class="whitespace-nowrap">
            <ChildrenTriStateSelect :model-value="answerOf(question.id)" readonly /><template v-if="parentsShownOf(question)"> ({{ parentsShownOf(question) }})</template>
          </span>
        </li>
      </ul>
    </div>

    <div v-if="!editing && child.consentQuestions.length" class="pt-3">
      <UButton size="sm" color="neutral" variant="outline" icon="i-lucide-history" :label="h.button" @click="historyOpen = true" />
    </div>
    <UModal v-model:open="historyOpen" :title="h.title">
      <template #body>
        <p class="mb-2 text-xs text-gray-500">{{ h.intro }}</p>
        <p v-if="!child.consentHistory.length" class="text-sm text-gray-500">{{ h.empty }}</p>
        <ul v-else class="max-h-[60vh] divide-y divide-gray-100 overflow-y-auto">
          <li v-for="entry in child.consentHistory" :key="entry.id" class="py-2">
            <p class="text-sm font-medium">{{ entry.questionText }}</p>
            <p class="text-sm">
              <span class="text-gray-500">{{ consentValueText(entry.before, entry.beforeParents) }}</span>
              <span class="px-1" aria-hidden="true">→</span>
              <span>{{ consentValueText(entry.after, entry.afterParents) }}</span>
            </p>
            <p class="text-xs text-gray-500">
              {{ h.by(entry.changedByName, formatDateTime(entry.changedAt)) }}<template v-if="entry.fromFacility"> · {{ h.fromFacility(entry.fromFacility) }}</template>
            </p>
          </li>
        </ul>
        <div class="mt-4 flex justify-end">
          <UButton color="neutral" variant="ghost" :label="de.common.close" @click="historyOpen = false" />
        </div>
      </template>
    </UModal>
  </ChildrenChildSection>
</template>
