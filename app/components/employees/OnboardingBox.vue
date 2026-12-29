<script setup lang="ts">
import { todayIso } from '#shared/domain/dates'
import { ONBOARDING_LIMITS, type OnboardingRole } from '#shared/domain/onboarding'
import type { EmployeeOnboardingDto, OnboardingChecklistDto, OnboardingStepDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { formatDate, formatDateTime } from '~/utils/format'
import { onboardingBlocks } from '~/utils/onboarding'
import { employeeDocumentUrl } from '~/utils/personnel'

/**
 * „Einarbeitungs-Checkliste“ in the box „Pflichtdokumente“ of a person: „Einarbeitung starten“ from an active Vorlage, and
 * every checklist with its progress; a click opens the steps with who signed when and the history. While it is running:
 * a step „entfällt“ (and back), a step for this person only, taking a signature back, stopping, deleting an unsigned one.
 * A finished one shows its filed PDF („PDF erstellen“ when it is missing), any other can be printed as it is. Nobody signs here. Nothing is shown for a person without a checklist and without a Vorlage to start.
 */
const props = defineProps<{ employeeId: number; active: boolean }>()
/** Starting or ending one changes what is asked for among the Pflichtdokumente. */
const emit = defineEmits<{ changed: [] }>()
const t = de.onboarding.box
const confirm = useConfirm()

const { data, refresh, execute } = useFetch<EmployeeOnboardingDto>(() => `/api/employees/${props.employeeId}/onboarding`, {
  key: `employee-onboarding-${props.employeeId}`, immediate: false, watch: false,
})
// Only in the browser: the server would send the page before the answer is there.
watch(() => props.active, (active) => { if (import.meta.client && active && !data.value) void execute() }, { immediate: true })
const { busy, run } = useBusyAction(async () => {
  await refresh()
  emit('changed')
})
const base = (checklistId: number) => `/api/employees/${props.employeeId}/onboarding/${checklistId}`

const opened = reactive(new Set<number>())
const toggle = (id: number) => (opened.has(id) ? opened.delete(id) : opened.add(id))

// „Einarbeitung starten“.
const startOpen = ref(false)
const startTemplate = ref<number | undefined>()
const templateItems = computed(() => (data.value?.templates ?? []).map(template => ({ value: template.id, label: t.templateLabel(template.name, template.steps) })))
function openStart() {
  startTemplate.value = data.value?.templates.length === 1 ? data.value.templates[0]!.id : undefined
  startOpen.value = true
}
async function start() {
  if (startTemplate.value === undefined) return
  if (await run(() => $fetch<unknown>(`/api/employees/${props.employeeId}/onboarding`, { method: 'POST', body: { templateId: startTemplate.value } }), t.started)) startOpen.value = false
}

// The changes that need a reason share one dialog.
type Asked = { title: string; hint: string; save: (reason: string) => Promise<unknown>; done: string }
const asked = ref<Asked | null>(null)
const askOpen = ref(false)
const reason = ref('')
function ask(next: Asked) {
  asked.value = next
  reason.value = ''
  askOpen.value = true
}
async function saveReason() {
  const current = asked.value
  if (!current || reason.value.trim() === '') return
  if (await run(() => current.save(reason.value), current.done)) askOpen.value = false
}
const skip = (list: OnboardingChecklistDto, step: OnboardingStepDto) => ask({
  title: t.skipTitle(step.text), hint: t.skipHint, done: de.common.saved,
  save: text => $fetch<unknown>(`${base(list.id)}/steps/${step.id}/skip`, { method: 'PUT', body: { reason: text } }),
})
const unskip = (list: OnboardingChecklistDto, step: OnboardingStepDto) =>
  run(() => $fetch<unknown>(`${base(list.id)}/steps/${step.id}/skip`, { method: 'PUT', body: { reason: null } }), de.common.saved)
const removeSignature = (list: OnboardingChecklistDto, step: OnboardingStepDto, role: OnboardingRole, name: string) => ask({
  title: t.removeTitle(name), hint: t.removeHint, done: de.common.saved,
  save: text => $fetch<unknown>(`${base(list.id)}/steps/${step.id}/remove-signature`, { method: 'POST', body: { role, reason: text } }),
})
const stop = (list: OnboardingChecklistDto) => ask({
  title: t.stopTitle(list.name), hint: t.stopHint, done: t.stoppedDone,
  save: text => $fetch<unknown>(`${base(list.id)}/stop`, { method: 'POST', body: { reason: text } }),
})
async function remove(list: OnboardingChecklistDto) {
  if (!(await confirm(t.deleteConfirm(list.name), { confirmLabel: de.common.delete, danger: true }))) return
  await run(() => $fetch<unknown>(base(list.id), { method: 'DELETE' }), de.common.deleted)
}

/** The filed PDF is missing (it failed, is being made, or was deleted). */
const createPdf = (list: OnboardingChecklistDto) => run(() => $fetch<{ documentId: number }>(`${base(list.id)}/pdf`, { method: 'POST' }), t.pdfCreated)

// „Schritt ergänzen“, for this person only.
const adding = ref<OnboardingChecklistDto | null>(null)
const addOpen = ref(false)
const added = reactive({ section: '', text: '', hint: '' })
/** „Kein Abschnitt“ is '-' here: a select has no empty value. */
const NO_SECTION = '-'
const sectionItems = computed(() => [
  { value: NO_SECTION, label: t.noSection },
  ...[...new Set((adding.value?.steps ?? []).map(step => step.section).filter(section => section !== ''))].map(section => ({ value: `s${section}`, label: section })),
])
function openAdd(list: OnboardingChecklistDto) {
  adding.value = list
  const last = list.steps.at(-1)?.section ?? ''
  Object.assign(added, { section: last === '' ? NO_SECTION : `s${last}`, text: '', hint: '' })
  addOpen.value = true
}
async function saveAdd() {
  const list = adding.value
  if (!list || added.text.trim() === '') return
  const body = { section: added.section === NO_SECTION ? '' : added.section.slice(1), text: added.text, hint: added.hint }
  if (await run(() => $fetch<unknown>(`${base(list.id)}/steps`, { method: 'POST', body }), t.stepAdded)) addOpen.value = false
}

const statusColor = { running: 'warning', done: 'success', stopped: 'neutral' } as const
function statusLine(list: OnboardingChecklistDto): string {
  const started = t.startedOn(formatDate(todayIso(new Date(list.startedAt))), list.startedBy)
  if (!list.finishedAt) return started
  const day = formatDate(todayIso(new Date(list.finishedAt)))
  return `${started} · ${list.status === 'done' ? t.doneOn(day) : t.stoppedOn(day, list.stopReason ?? '')}`
}
/** „… wartet auf Tom“, for a step that is not done. */
function openLine(step: OnboardingStepDto): string {
  if (step.done) return ''
  const missing = [
    step.newSignature ? '' : t.waitsNew,
    step.explainerSignature ? '' : step.declinedBy ? t.declinedBy(step.declinedBy)
      : step.explainer === null ? t.noExplainer : step.explainer.gone ? t.explainerGone(step.explainer.name) : t.waitsExplainer(step.explainer.name),
  ]
  return missing.filter(text => text !== '').join(' · ')
}
</script>

<template>
  <div v-if="data && (data.checklists.length || data.templates.length)" class="space-y-3 border-t border-gray-100 pt-3">
    <div class="flex flex-wrap items-center gap-2">
      <h3 class="min-w-0 flex-1 basis-40 text-sm font-semibold">{{ t.title }}</h3>
      <UButton v-if="data.templates.length" size="xs" icon="i-lucide-play" :label="t.start" :disabled="busy" @click="openStart" />
    </div>
    <p v-if="!data.checklists.length" class="text-sm text-gray-500">{{ t.none }}</p>

    <div v-for="list in data.checklists" :key="list.id" class="space-y-2 rounded-md p-3 ring-1 ring-gray-200">
      <div class="flex flex-wrap items-center gap-2">
        <span class="min-w-0 flex-1 basis-40 font-medium break-words">{{ list.name }}</span>
        <UBadge size="sm" variant="soft" :color="statusColor[list.status]" :label="t.status[list.status]" />
        <UButton
          size="xs" color="neutral" variant="outline" :icon="opened.has(list.id) ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
          :label="opened.has(list.id) ? t.hideSteps : t.showSteps" :aria-expanded="opened.has(list.id)" @click="toggle(list.id)"
        />
      </div>
      <OnboardingProgress :progress="list.progress" />
      <p class="text-xs text-gray-600 break-words">{{ statusLine(list) }}</p>
      <p v-if="list.status === 'running' && data.noAccess" class="rounded-md bg-amber-50 p-2 text-xs text-amber-900 ring-1 ring-amber-200">{{ t.noAccess }}</p>

      <p v-if="list.status === 'done' && list.documentId === null" class="rounded-md bg-amber-50 p-2 text-xs text-amber-900 ring-1 ring-amber-200">{{ t.pdfMissing }}</p>

      <template v-if="opened.has(list.id)">
        <div v-for="(block, index) in onboardingBlocks(list.steps)" :key="index">
          <h4 v-if="block.section" class="pt-2 text-sm font-semibold text-gray-800">{{ block.section }}</h4>
          <ul class="divide-y divide-gray-100">
            <li v-for="step in block.steps" :key="step.id" class="flex flex-wrap items-start gap-x-3 gap-y-1.5 py-2 text-sm">
              <UIcon
                :name="step.done ? 'i-lucide-circle-check' : 'i-lucide-circle'" class="mt-0.5 size-4 shrink-0"
                :class="step.done ? 'text-green-600' : 'text-gray-400'" aria-hidden="true"
              />
              <div class="min-w-0 flex-1 basis-48">
                <p class="break-words" :class="step.skipped ? 'text-gray-500 line-through' : 'font-medium'">{{ step.text }}</p>
                <p v-if="step.hint" class="text-xs text-gray-500 break-words">{{ step.hint }}</p>
                <p v-if="step.added" class="text-xs text-gray-500">{{ t.addedStep }}</p>
                <p v-if="step.newSignature" class="text-xs text-gray-700">
                  {{ t.signedNew(step.newSignature.name, formatDateTime(step.newSignature.signedAt)) }}
                  <UButton
                    v-if="list.status === 'running'" size="xs" variant="link" color="neutral" class="p-0" :label="t.removeSignature" :disabled="busy"
                    :aria-label="t.removeTitle(step.newSignature.name)" @click="removeSignature(list, step, 'new', step.newSignature.name)"
                  />
                </p>
                <p v-if="step.explainerSignature" class="text-xs text-gray-700">
                  {{ t.signedExplainer(step.explainerSignature.name, formatDateTime(step.explainerSignature.signedAt)) }}
                  <UButton
                    v-if="list.status === 'running'" size="xs" variant="link" color="neutral" class="p-0" :label="t.removeSignature" :disabled="busy"
                    :aria-label="t.removeTitle(step.explainerSignature.name)" @click="removeSignature(list, step, 'explainer', step.explainerSignature.name)"
                  />
                </p>
                <p v-if="step.skipped" class="text-xs text-gray-600 break-words">{{ t.skippedLine(step.skipped.reason, step.skipped.by, formatDateTime(step.skipped.at)) }}</p>
                <p v-else-if="list.status === 'running' && !step.done" class="text-xs text-amber-800">{{ openLine(step) }}</p>
              </div>
              <template v-if="list.status === 'running'">
                <UButton v-if="step.skipped" size="xs" color="neutral" variant="ghost" icon="i-lucide-undo-2" :label="t.unskip" :disabled="busy" @click="unskip(list, step)" />
                <UButton v-else-if="!step.done" size="xs" color="neutral" variant="ghost" icon="i-lucide-ban" :label="t.skip" :disabled="busy" @click="skip(list, step)" />
              </template>
            </li>
          </ul>
        </div>
        <details class="text-xs text-gray-600">
          <summary class="cursor-pointer py-1">{{ t.historyTitle }}</summary>
          <ul class="space-y-0.5">
            <li v-for="line in list.history" :key="line.id" class="break-words">{{ t.historyLine(formatDateTime(line.at), t.actions[line.action], line.step, line.detail, line.by) }}</li>
          </ul>
        </details>
      </template>

      <div class="flex flex-wrap gap-1">
        <UButton
          v-if="list.documentId !== null" size="xs" color="neutral" variant="outline" icon="i-lucide-external-link" :label="t.openPdf"
          :to="employeeDocumentUrl(list.documentId)" target="_blank"
        />
        <template v-else>
          <UButton v-if="list.status === 'done'" size="xs" icon="i-lucide-file-check" :label="t.createPdf" :loading="busy" :disabled="busy" @click="createPdf(list)" />
          <UButton size="xs" color="neutral" variant="outline" icon="i-lucide-printer" :label="t.print" :to="`${base(list.id)}/print`" external target="_blank" />
        </template>
        <template v-if="list.status === 'running'">
          <UButton size="xs" color="neutral" variant="outline" icon="i-lucide-plus" :label="t.addStep" :disabled="busy" @click="openAdd(list)" />
          <UButton size="xs" color="neutral" variant="outline" icon="i-lucide-circle-stop" :label="t.stop" :disabled="busy" @click="stop(list)" />
        </template>
        <UButton v-if="list.deletable" size="xs" color="error" variant="ghost" icon="i-lucide-trash-2" :label="de.common.delete" :disabled="busy" @click="remove(list)" />
      </div>
    </div>

    <UModal v-model:open="startOpen" :title="t.start">
      <template #body>
        <form class="space-y-3" @submit.prevent="start">
          <p class="text-sm text-gray-600">{{ t.startHint }}</p>
          <UFormField :label="t.template" required>
            <USelect v-model="startTemplate" :items="templateItems" :placeholder="t.chooseTemplate" class="w-full" />
          </UFormField>
          <p v-if="data.noAccess" class="rounded-md bg-amber-50 p-2 text-sm text-amber-900 ring-1 ring-amber-200">{{ t.noAccess }}</p>
          <div class="flex gap-2">
            <UButton type="submit" :label="t.start" :loading="busy" :disabled="busy || startTemplate === undefined" />
            <UButton type="button" color="neutral" variant="ghost" :label="de.common.cancel" @click="startOpen = false" />
          </div>
        </form>
      </template>
    </UModal>

    <UModal v-model:open="askOpen" :title="asked?.title ?? ''">
      <template #body>
        <form class="space-y-3" @submit.prevent="saveReason">
          <p class="text-sm text-gray-600">{{ asked?.hint }}</p>
          <UFormField :label="t.reason" required>
            <UTextarea v-model="reason" :rows="2" :maxlength="ONBOARDING_LIMITS.reason" class="w-full" autofocus />
          </UFormField>
          <div class="flex gap-2">
            <UButton type="submit" :label="de.common.save" :loading="busy" :disabled="busy || !reason.trim()" />
            <UButton type="button" color="neutral" variant="ghost" :label="de.common.cancel" @click="askOpen = false" />
          </div>
        </form>
      </template>
    </UModal>

    <UModal v-model:open="addOpen" :title="t.addStep">
      <template #body>
        <form class="space-y-3" @submit.prevent="saveAdd">
          <p class="text-sm text-gray-600">{{ t.addHint }}</p>
          <UFormField v-if="sectionItems.length > 1" :label="de.onboarding.editor.section">
            <USelect v-model="added.section" :items="sectionItems" class="w-full" />
          </UFormField>
          <UFormField :label="de.onboarding.editor.step" required>
            <UInput v-model="added.text" :maxlength="ONBOARDING_LIMITS.text" class="w-full" :placeholder="de.onboarding.editor.stepPlaceholder" />
          </UFormField>
          <UFormField :label="de.onboarding.editor.hintPlaceholder">
            <UInput v-model="added.hint" :maxlength="ONBOARDING_LIMITS.hint" class="w-full" />
          </UFormField>
          <div class="flex gap-2">
            <UButton type="submit" :label="de.common.save" :loading="busy" :disabled="busy || !added.text.trim()" />
            <UButton type="button" color="neutral" variant="ghost" :label="de.common.cancel" @click="addOpen = false" />
          </div>
        </form>
      </template>
    </UModal>
  </div>
</template>
