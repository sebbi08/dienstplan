<script setup lang="ts">
import { onboardingTitle, type OnboardingStepKind } from '#shared/domain/onboarding'
import type { MyOnboardingDto, OnboardingStepDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { errorCode, errorMessage } from '~/utils/errors'
import { formatDateTime } from '~/utils/format'
import { ONBOARDING_MANY_STEPS, onboardingBlocks, onboardingPersonLabel } from '~/utils/onboarding'

/**
 * The Einarbeitungs-Checklisten under „Zu unterschreiben“ (own account: `base` /api/my/onboarding; the tablet unlocked for
 * signing: /api/terminal/onboarding): the own one with all its steps, and per new person the steps this person explained.
 * The signature is drawn once; then one tap per step signs it, each tap a request of its own. The drawing lives only here,
 * in memory: it goes with the page, with „Fertig“, with the end of the tablet's unlock and with „Neu zeichnen“.
 */
const props = defineProps<{ base: string }>()
/** `loaded`: whether there is anything to show. `locked`: the tablet's sign unlock is over. */
const emit = defineEmits<{ changed: []; locked: []; loaded: [filled: boolean] }>()
const t = de.onboarding.sign
const toast = useToast()
const confirm = useConfirm()

const data = ref<MyOnboardingDto | null>(null)
const loadError = ref<string | null>(null)
let unmounted = false

async function load() {
  loadError.value = null
  try {
    const answer = await $fetch<MyOnboardingDto>(props.base)
    if (unmounted) return
    data.value = answer
    emit('loaded', answer.own !== null || answer.explained.length > 0)
  }
  catch (error) {
    if (!unmounted && !lockedBy(error)) loadError.value = errorMessage(error)
  }
}
onMounted(load)

function lockedBy(error: unknown): boolean {
  if (errorCode(error) !== 'sign_locked') return false
  forget()
  emit('locked')
  return true
}

// ---- the drawn signature, only in memory ------------------------------------------
const signature = shallowRef<{ file: File; url: string } | null>(null)
const padOpen = ref(false)
/** Drawn because a step was tapped: that step is signed right after. */
let waiting: (() => void) | null = null

function forget() {
  if (signature.value) URL.revokeObjectURL(signature.value.url)
  signature.value = null
  waiting = null
}
onBeforeUnmount(() => {
  unmounted = true
  forget()
})
function draw(then: (() => void) | null = null) {
  waiting = then
  padOpen.value = true
}
function onDrawn(picture: { file: File }) {
  const then = waiting
  forget()
  signature.value = { file: picture.file, url: URL.createObjectURL(picture.file) }
  then?.()
}

// ---- signing ----------------------------------------------------------------------
const busy = ref<number | null>(null)

async function act(stepId: number, request: () => Promise<unknown>) {
  if (busy.value !== null) return
  busy.value = stepId
  try {
    await request()
    emit('changed')
  }
  catch (error) {
    if (lockedBy(error)) return
    toast.add({ title: errorMessage(error), color: 'error' })
  }
  finally {
    // Also after a refusal: somebody else may have changed the step meanwhile.
    if (!unmounted) await load()
    busy.value = null
  }
}

/** The fingerprint of the step as it is shown at the tap goes along: a text changed meanwhile is refused and shown anew. */
function sign({ id, fingerprint }: { id: number; fingerprint: string }, explainerId: number | null) {
  const drawn = signature.value
  if (!drawn) return draw(() => sign({ id, fingerprint }, explainerId))
  void act(id, async () => {
    const body = new FormData()
    body.append('file', drawn.file, 'Unterschrift.png')
    body.append('explainerId', explainerId === null ? '' : String(explainerId))
    body.append('fingerprint', fingerprint)
    await $fetch<unknown>(`${props.base}/${id}/sign`, { method: 'POST', body })
    // Stored now: should the step be opened again, it is not suggested from here.
    picked.delete(id)
  })
}

// The own checklist: who explained a step – chosen here, else named already, else the last one named.
const ownOpen = ref(false)
const picked = reactive(new Map<number, number>())
const colleagues = computed(() => (data.value?.own?.colleagues ?? []).map(person => ({ value: person.id, label: onboardingPersonLabel(person) })))
/** At the „Bestätigung“ only the Ansprechperson and the Leitung. */
const confirmers = computed(() => (data.value?.own?.confirmers ?? []).map(person => ({ value: person.id, label: onboardingPersonLabel(person) })))
/** Only somebody who can sign is suggested. */
const canSign = (id: number | null | undefined): id is number => id != null && data.value?.own?.colleagues.find(person => person.id === id)?.noAccess === false
const lastPicked = ref<number | null>(null)
function explainerOf(step: OnboardingStepDto): number | undefined {
  const own = picked.get(step.id)
  if (own !== undefined) return own
  if (step.explainer) return step.explainer.gone ? undefined : step.explainer.id
  // The Ansprechperson comes first there; with several of the Leitung nobody is suggested, nor anybody who cannot sign.
  if (step.kind === 'confirmation') {
    const able = (data.value?.own?.confirmers ?? []).filter(person => !person.noAccess)
    const mentor = able.find(person => person.id === data.value?.own?.head.mentor?.id)
    return step.declinedBy ? undefined : (mentor ?? (able.length === 1 ? able[0] : undefined))?.id
  }
  // Somebody who declined is not suggested again.
  return step.declinedBy ? undefined : [lastPicked.value, data.value?.own?.lastExplainerId].find(canSign)
}
function pick(step: OnboardingStepDto, explainerId: number | undefined) {
  if (explainerId === undefined) return
  picked.set(step.id, explainerId)
  // Signed already: the choice is stored at once; else it goes with the signature.
  if (step.newSignature) void choose(step, explainerId)
}
const choose = (step: OnboardingStepDto, explainerId: number) => act(step.id, async () => {
  await $fetch<unknown>(`${props.base}/${step.id}/explainer`, { method: 'PUT', body: { explainerId } })
  picked.delete(step.id)
  changing.value = null
  toast.add({ title: t.chosen, color: 'success' })
})
function signOwn(step: OnboardingStepDto) {
  const explainerId = explainerOf(step)
  // Whoever explained it has signed already: nothing to choose.
  if (step.explainerSignature) return sign(step, null)
  if (explainerId === undefined) return void toast.add({ title: de.errors.onboarding_explainer_required, color: 'warning' })
  if (step.kind === 'step' && canSign(explainerId)) lastPicked.value = explainerId
  sign(step, explainerId)
}
/** The step signed by the new person whose „erklärt von“ is being changed. */
const changing = ref<number | null>(null)
const needsChoice = (step: OnboardingStepDto) => !step.explainerSignature && (step.explainer === null || step.explainer.gone)
const showsChoice = (step: OnboardingStepDto) => !step.skipped && !step.explainerSignature && (!step.newSignature || needsChoice(step) || changing.value === step.id)
const blocks = computed(() => onboardingBlocks(data.value?.own?.steps ?? []))
/** A long list shows its Abschnitte closed, the first one that waits for the person open; an opened one stays open. */
const many = computed(() => (data.value?.own?.steps.length ?? 0) > ONBOARDING_MANY_STEPS)
const openBlocks = reactive(new Map<number, boolean>())
const nextBlock = computed(() => blocks.value.findIndex(block => block.steps.some(step => !step.skipped && !step.locked && (!step.newSignature || needsChoice(step)))))
watch(nextBlock, (index) => { if (index >= 0 && !openBlocks.has(index)) openBlocks.set(index, true) }, { immediate: true })

// Steps of others.
const opened = reactive(new Set<number>())
const toggle = (id: number) => (opened.has(id) ? opened.delete(id) : opened.add(id))
async function decline(step: { id: number; kind: OnboardingStepKind }, name: string) {
  const whole = step.kind === 'confirmation'
  const agreed = await confirm(whole ? t.declineConfirmationConfirm(name) : t.declineConfirm(name), { confirmLabel: whole ? t.declineConfirmation : t.decline })
  if (!agreed) return
  const stepId = step.id
  await act(stepId, () => $fetch<unknown>(`${props.base}/${stepId}/decline`, { method: 'POST' }))
}

const signatureShown = computed(() => (data.value?.own && ownOpen.value) || opened.size > 0)
defineExpose({ reload: load })
</script>

<template>
  <div v-if="loadError || data?.own || data?.explained.length" class="space-y-3">
    <UAlert v-if="loadError" color="warning" variant="soft" :title="loadError" />

    <div v-if="signatureShown" class="flex flex-wrap items-center gap-3 rounded-xl bg-white p-3 ring-1 ring-gray-200">
      <template v-if="signature">
        <img :src="signature.url" :alt="t.mySignature" class="h-10 max-w-40 object-contain">
        <p class="min-w-0 flex-1 basis-40 text-sm text-gray-600">{{ t.ready }}</p>
        <UButton color="neutral" variant="outline" icon="i-lucide-eraser" :label="t.redraw" @click="draw()" />
      </template>
      <template v-else>
        <p class="min-w-0 flex-1 basis-40 text-sm text-gray-600">{{ t.drawHint }}</p>
        <UButton icon="i-lucide-signature" :label="t.draw" @click="draw()" />
      </template>
    </div>

    <!-- The own Einarbeitung. -->
    <section v-if="data?.own" class="space-y-3 rounded-xl bg-white p-4 ring-1 ring-gray-200">
      <div class="flex flex-wrap items-center gap-2">
        <h2 class="min-w-0 flex-1 basis-48 text-lg font-semibold break-words">{{ onboardingTitle(data.own.name) }}</h2>
        <UButton
          size="lg" :color="ownOpen ? 'neutral' : 'primary'" :variant="ownOpen ? 'outline' : 'solid'" :icon="ownOpen ? 'i-lucide-chevron-up' : 'i-lucide-list-checks'"
          :label="ownOpen ? t.hideSteps : t.showSteps" :aria-expanded="ownOpen" @click="ownOpen = !ownOpen"
        />
      </div>
      <OnboardingProgress :progress="data.own.progress" />
      <template v-if="ownOpen">
        <OnboardingDetails :head="data.own.head" :intro="data.own.intro" :remarks="data.own.remarks" />
        <p class="text-sm text-gray-600">{{ t.ownHint }}</p>
        <OnboardingBlock
          v-for="(block, index) in blocks" :key="index" :title="block.section" :done="block.steps.filter(step => step.done).length" :total="block.steps.length"
          :collapsible="many" :open="openBlocks.get(index) ?? false" @update:open="value => openBlocks.set(index, value)"
        >
          <ul class="divide-y divide-gray-100">
            <li v-for="step in block.steps" :key="step.id" class="space-y-2 py-3">
              <div class="flex items-start gap-2">
                <UIcon
                  :name="step.done ? 'i-lucide-circle-check' : 'i-lucide-circle'" class="mt-0.5 size-5 shrink-0"
                  :class="step.done ? 'text-green-600' : 'text-gray-400'" aria-hidden="true"
                />
                <div class="min-w-0 flex-1">
                  <p class="font-medium break-words" :class="step.skipped ? 'text-gray-500 line-through' : ''">{{ step.text }}</p>
                  <p v-if="step.hint" class="text-sm text-gray-600 break-words">{{ step.hint }}</p>
                  <!-- Signed together with the Bestätigung. -->
                  <p v-if="step.kind === 'confirmation' && data.own.remarks" class="mt-1 whitespace-pre-line break-words rounded-md bg-sky-50 p-2 text-sm ring-1 ring-sky-200">
                    <span class="font-medium">{{ de.onboarding.head.remarks }}:</span> {{ data.own.remarks }}
                  </p>
                  <p v-if="step.skipped" class="text-sm text-gray-600">{{ t.skipped(step.skipped.reason) }}</p>
                  <template v-else>
                    <p v-if="step.newSignature" class="text-sm text-gray-700">{{ t.youSigned(formatDateTime(step.newSignature.signedAt)) }}</p>
                    <p v-if="step.explainerSignature" class="text-sm text-gray-700">
                      {{ t.otherSigned(step.explainerSignature.name, formatDateTime(step.explainerSignature.signedAt)) }}
                    </p>
                    <p v-else-if="step.declinedBy" class="text-sm font-medium text-amber-800">{{ t.declinedBy(step.declinedBy) }}</p>
                    <p v-else-if="step.explainer?.gone" class="text-sm font-medium text-amber-800">{{ t.gone(step.explainer.name) }}</p>
                    <p v-else-if="step.explainer" class="text-sm text-amber-800">{{ step.explainer.noAccess ? t.waitingNoAccess(step.explainer.name) : t.waitingFor(step.explainer.name) }}</p>
                  </template>
                </div>
              </div>
              <p v-if="step.locked && !step.done" class="pl-7 text-sm text-gray-600">{{ t.locked }}</p>
              <div v-else-if="!step.done" class="flex flex-wrap items-end gap-2 pl-7">
                <UFormField v-if="showsChoice(step)" :label="step.kind === 'confirmation' ? t.confirmedBy : t.explainedBy" class="w-full sm:w-64">
                  <USelectMenu
                    :model-value="explainerOf(step)" :items="step.kind === 'confirmation' ? confirmers : colleagues" value-key="value" size="lg" class="w-full" :placeholder="t.choosePerson"
                    :search-input="{ placeholder: t.searchPerson }" :disabled="busy !== null" @update:model-value="(value: number | undefined) => pick(step, value)"
                  />
                </UFormField>
                <UButton v-if="!step.newSignature" size="lg" icon="i-lucide-signature" :label="t.sign" :loading="busy === step.id" :disabled="busy !== null" @click="signOwn(step)" />
                <UButton
                  v-else-if="!needsChoice(step) && !step.explainerSignature && changing !== step.id" color="neutral" variant="outline" icon="i-lucide-user-pen"
                  :label="t.change" :disabled="busy !== null" @click="changing = step.id"
                />
              </div>
            </li>
          </ul>
        </OnboardingBlock>
      </template>
    </section>

    <!-- What this person explained to others. -->
    <section v-for="group in data?.explained ?? []" :key="group.checklistId" class="space-y-3 rounded-xl bg-white p-4 ring-1 ring-gray-200">
      <div class="flex flex-wrap items-center gap-2">
        <h2 class="min-w-0 flex-1 basis-48 text-lg font-semibold break-words">{{ t.otherTitle(group.employeeName, group.steps.length) }}</h2>
        <UButton
          size="lg" :color="opened.has(group.checklistId) ? 'neutral' : 'primary'" :variant="opened.has(group.checklistId) ? 'outline' : 'solid'"
          :icon="opened.has(group.checklistId) ? 'i-lucide-chevron-up' : 'i-lucide-list-checks'" :label="opened.has(group.checklistId) ? t.hideSteps : t.showSteps"
          :aria-expanded="opened.has(group.checklistId)" @click="toggle(group.checklistId)"
        />
      </div>
      <template v-if="opened.has(group.checklistId)">
        <p class="text-sm text-gray-600">{{ t.otherHint(group.employeeName) }}</p>
        <div v-for="(block, index) in onboardingBlocks(group.steps)" :key="index" class="space-y-2">
          <h3 v-if="block.section" class="pt-2 font-semibold text-gray-800">{{ block.section }}</h3>
          <ul class="divide-y divide-gray-100">
            <li v-for="step in block.steps" :key="step.id" class="space-y-2 py-3">
              <p class="font-medium break-words">{{ step.text }}</p>
              <p v-if="step.hint" class="text-sm text-gray-600 break-words">{{ step.hint }}</p>
              <p v-if="step.kind === 'confirmation' && group.remarks" class="text-sm text-gray-600">{{ t.remarksElsewhere }}</p>
              <div class="flex flex-wrap gap-2">
                <UButton size="lg" icon="i-lucide-signature" :label="t.sign" :loading="busy === step.id" :disabled="busy !== null" @click="sign(step, null)" />
                <UButton
                  size="lg" color="neutral" variant="outline" icon="i-lucide-circle-x" :label="step.kind === 'confirmation' ? t.declineConfirmation : t.decline" :disabled="busy !== null"
                  @click="decline(step, group.employeeName)"
                />
              </div>
            </li>
          </ul>
        </div>
      </template>
    </section>

    <p v-if="signatureShown" class="text-xs text-gray-500">{{ t.simpleSignature }}</p>

    <PdfSignaturePad v-model:open="padOpen" @done="onDrawn" />
  </div>
</template>
