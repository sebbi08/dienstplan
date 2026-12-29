<script setup lang="ts">
import { todayIso } from '#shared/domain/dates'
import { ONBOARDING_LIMITS, type OnboardingRole } from '#shared/domain/onboarding'
import type { EmployeeOnboardingDto, OnboardingChecklistDto, OnboardingStepDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { errorCode } from '~/utils/errors'
import { formatDate, formatDateTime } from '~/utils/format'
import { ONBOARDING_MANY_STEPS, onboardingBlocks } from '~/utils/onboarding'
import { employeeDocumentUrl } from '~/utils/personnel'

/**
 * „Einarbeitungs-Checkliste“ in the box „Pflichtdokumente“ of a person: „Einarbeitung starten“ from an active Vorlage, and
 * every checklist with its progress; a click opens the steps with who signed when and the history. While it is running:
 * the head (Pat*in, Abschlussgespräch) and the Anmerkungen, the text of an unsigned step, a step „entfällt“ (and back), a step for this person only, taking a signature back, stopping, deleting an unsigned one.
 * A finished one shows its filed PDF („PDF erstellen“ when it is missing); taking back a signature or „entfällt“ opens it again. Any other can be printed as it is. Nobody signs here. Nothing is shown for a person without a checklist and without a Vorlage to start.
 */
const props = defineProps<{ employeeId: number; active: boolean }>()
/** Starting or ending one changes what is asked for among the Pflichtdokumente. */
const emit = defineEmits<{ changed: [] }>()
const t = de.onboarding.box
const confirm = useConfirm()
const toast = useToast()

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
/** A long list shows its Abschnitte closed; these are open. */
const openBlocks = reactive(new Set<string>())
const setBlock = (key: string, open: boolean) => (open ? openBlocks.add(key) : openBlocks.delete(key))

// „Einarbeitung starten“.
const startOpen = ref(false)
const startTemplate = ref<number | undefined>()
const start = reactive({ mentorId: 0, closingTalkOn: '' })
const templateItems = computed(() => (data.value?.templates ?? []).map(template => ({ value: template.id, label: t.templateLabel(template.name, template.steps) })))
function openStart() {
  startTemplate.value = data.value?.templates.length === 1 ? data.value.templates[0]!.id : undefined
  Object.assign(start, { mentorId: 0, closingTalkOn: '' })
  startOpen.value = true
}
async function saveStart() {
  if (startTemplate.value === undefined) return
  if (await run(() => $fetch<unknown>(`/api/employees/${props.employeeId}/onboarding`, { method: 'POST', body: { templateId: startTemplate.value, mentorId: start.mentorId || null, closingTalkOn: start.closingTalkOn || null } }), t.started)) startOpen.value = false
}

// „Angaben und Anmerkungen“.
const editing = ref<OnboardingChecklistDto | null>(null)
const editOpen = ref(false)
const edited = reactive({ mentorId: 0, closingTalkOn: '', remarks: '' })
function openEdit(list: OnboardingChecklistDto) {
  if (refused(list, null)) return
  editing.value = list
  Object.assign(edited, { mentorId: list.head.mentor?.id ?? 0, closingTalkOn: list.head.closingTalkOn ?? '', remarks: list.remarks })
  editOpen.value = true
}
/** Also the one chosen already who works here no more. */
const mentors = computed(() => {
  const people = data.value?.colleagues ?? []
  const mentor = editing.value?.head.mentor
  return mentor && !people.some(person => person.id === mentor.id) ? [{ id: mentor.id, name: de.onboarding.head.gone(mentor.name) }, ...people] : people
})
async function saveEdit() {
  const list = editing.value
  if (!list) return
  const body = { mentorId: edited.mentorId || null, closingTalkOn: edited.closingTalkOn || null, remarks: edited.remarks }
  if (await run(() => $fetch<unknown>(base(list.id), { method: 'PUT', body }), de.common.saved)) editOpen.value = false
}

// The text of a step nobody has signed.
const changing = ref<{ list: OnboardingChecklistDto; step: OnboardingStepDto } | null>(null)
const changeOpen = ref(false)
const changed = reactive({ text: '', hint: '' })
const canChange = (step: OnboardingStepDto) => !step.skipped && !step.newSignature && !step.explainerSignature
function openChange(list: OnboardingChecklistDto, step: OnboardingStepDto) {
  changing.value = { list, step }
  Object.assign(changed, { text: step.text, hint: step.hint })
  changeOpen.value = true
}
async function saveChange() {
  const current = changing.value
  if (!current || changed.text.trim() === '') return
  if (await run(() => $fetch<unknown>(`${base(current.list.id)}/steps/${current.step.id}`, { method: 'PUT', body: { ...changed } }), de.common.saved)) changeOpen.value = false
}

// The changes that need a reason share one dialog.
type Asked = { title: string; hint: () => string; save: (reason: string) => Promise<unknown>; done: string }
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
/** Taking something back above a signed „Bestätigung“, or in a finished list beside a running one, is refused: said before a reason is typed. */
function refused(list: OnboardingChecklistDto, step: OnboardingStepDto | null): boolean {
  const confirmation = list.steps.find(row => row.kind === 'confirmation')
  const confirmed = step?.kind !== 'confirmation' && Boolean(confirmation?.newSignature || confirmation?.explainerSignature)
  const beside = list.status === 'done' && (data.value?.checklists ?? []).some(other => other.status === 'running')
  if (!confirmed && !beside) return false
  toast.add({ title: beside ? de.errors.onboarding_reopen_running : de.errors.onboarding_confirmed, color: 'warning' })
  return true
}
const skip = (list: OnboardingChecklistDto, step: OnboardingStepDto) => ask({
  title: t.skipTitle(step.text), hint: () => t.skipHint, done: de.common.saved,
  save: text => $fetch<unknown>(`${base(list.id)}/steps/${step.id}/skip`, { method: 'PUT', body: { reason: text } }),
})
/** Takes something back; refused because the list was finished meanwhile, the box shows that before the next try. */
async function takeBack(request: () => Promise<unknown>) {
  try {
    await request()
  }
  catch (error) {
    if (errorCode(error) === 'onboarding_finished_meanwhile') {
      await refresh()
      emit('changed')
    }
    throw error
  }
}
async function unskip(list: OnboardingChecklistDto, step: OnboardingStepDto) {
  if (refused(list, step)) return
  if (list.status === 'done' && !(await confirm(t.reopenConfirm(step.text), { confirmLabel: t.unskip }))) return
  await run(() => takeBack(() => $fetch<unknown>(`${base(list.id)}/steps/${step.id}/skip`, { method: 'PUT', body: { reason: null, status: list.status } })), de.common.saved)
}
function removeSignature(list: OnboardingChecklistDto, step: OnboardingStepDto, role: OnboardingRole, name: string) {
  if (refused(list, step)) return
  // As the box shows it now: refused because it was finished meanwhile, the open dialog names the warning and can be saved again.
  const status = () => data.value?.checklists.find(row => row.id === list.id)?.status ?? list.status
  ask({
    title: t.removeTitle(name), hint: () => (status() === 'done' ? `${t.removeHint} ${t.reopenHint}` : t.removeHint), done: de.common.saved,
    save: text => takeBack(() => $fetch<unknown>(`${base(list.id)}/steps/${step.id}/remove-signature`, { method: 'POST', body: { role, reason: text, status: status() } })),
  })
}
const stop = (list: OnboardingChecklistDto) => ask({
  title: t.stopTitle(list.name), hint: () => t.stopHint, done: t.stoppedDone,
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
  ...[...new Set((adding.value?.steps ?? []).filter(step => step.kind === 'step').map(step => step.section).filter(section => section !== ''))].map(section => ({ value: `s${section}`, label: section })),
])
function openAdd(list: OnboardingChecklistDto) {
  if (refused(list, null)) return
  adding.value = list
  const last = list.steps.findLast(step => step.kind === 'step')?.section ?? ''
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
  if (step.locked) return t.locked
  const missing = [
    step.newSignature ? '' : t.waitsNew,
    step.explainerSignature ? '' : step.declinedBy ? t.declinedBy(step.declinedBy)
      : step.explainer === null ? t.noExplainer : step.explainer.gone ? t.explainerGone(step.explainer.name)
        : step.explainer.noAccess ? t.waitsNoAccess(step.explainer.name) : t.waitsExplainer(step.explainer.name),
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
        <OnboardingDetails :head="list.head" :intro="list.intro" :remarks="list.remarks" />
        <OnboardingBlock
          v-for="(block, index) in onboardingBlocks(list.steps)" :key="index" :title="block.section" :done="block.steps.filter(step => step.done).length" :total="block.steps.length"
          :collapsible="list.steps.length > ONBOARDING_MANY_STEPS" :open="openBlocks.has(`${list.id} ${index}`)" @update:open="value => setBlock(`${list.id} ${index}`, value)"
        >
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
                    v-if="list.status !== 'stopped'" size="xs" variant="link" color="neutral" class="p-0" :label="t.removeSignature" :disabled="busy"
                    :aria-label="t.removeTitle(step.newSignature.name)" @click="removeSignature(list, step, 'new', step.newSignature.name)"
                  />
                </p>
                <p v-if="step.explainerSignature" class="text-xs text-gray-700">
                  {{ t.signedExplainer(step.explainerSignature.name, formatDateTime(step.explainerSignature.signedAt)) }}
                  <UButton
                    v-if="list.status !== 'stopped'" size="xs" variant="link" color="neutral" class="p-0" :label="t.removeSignature" :disabled="busy"
                    :aria-label="t.removeTitle(step.explainerSignature.name)" @click="removeSignature(list, step, 'explainer', step.explainerSignature.name)"
                  />
                </p>
                <p v-if="step.skipped" class="text-xs text-gray-600 break-words">{{ t.skippedLine(step.skipped.reason, step.skipped.by, formatDateTime(step.skipped.at)) }}</p>
                <p v-else-if="list.status === 'running' && !step.done" class="text-xs text-amber-800">{{ openLine(step) }}</p>
              </div>
              <template v-if="list.status !== 'stopped'">
                <UButton v-if="list.status === 'running' && canChange(step)" size="xs" color="neutral" variant="ghost" icon="i-lucide-pencil" :label="t.editStep" :disabled="busy" @click="openChange(list, step)" />
                <UButton v-if="step.skipped" size="xs" color="neutral" variant="ghost" icon="i-lucide-undo-2" :label="t.unskip" :disabled="busy" @click="unskip(list, step)" />
                <UButton v-else-if="!step.done" size="xs" color="neutral" variant="ghost" icon="i-lucide-ban" :label="t.skip" :disabled="busy" @click="skip(list, step)" />
              </template>
            </li>
          </ul>
        </OnboardingBlock>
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
          <UButton size="xs" color="neutral" variant="outline" icon="i-lucide-notebook-pen" :label="t.edit" :disabled="busy" @click="openEdit(list)" />
          <UButton size="xs" color="neutral" variant="outline" icon="i-lucide-plus" :label="t.addStep" :disabled="busy" @click="openAdd(list)" />
          <UButton size="xs" color="neutral" variant="outline" icon="i-lucide-circle-stop" :label="t.stop" :disabled="busy" @click="stop(list)" />
        </template>
        <UButton v-if="list.deletable" size="xs" color="error" variant="ghost" icon="i-lucide-trash-2" :label="de.common.delete" :disabled="busy" @click="remove(list)" />
      </div>
    </div>

    <UModal v-model:open="startOpen" :title="t.start">
      <template #body>
        <form class="space-y-3" @submit.prevent="saveStart">
          <p class="text-sm text-gray-600">{{ t.startHint }}</p>
          <UFormField :label="t.template" required>
            <USelect v-model="startTemplate" :items="templateItems" :placeholder="t.chooseTemplate" class="w-full" />
          </UFormField>
          <OnboardingHeadFields v-model:mentor-id="start.mentorId" v-model:closing-talk-on="start.closingTalkOn" :people="data.colleagues" />
          <p v-if="data.noAccess" class="rounded-md bg-amber-50 p-2 text-sm text-amber-900 ring-1 ring-amber-200">{{ t.noAccess }}</p>
          <div class="flex gap-2">
            <UButton type="submit" :label="t.start" :loading="busy" :disabled="busy || startTemplate === undefined" />
            <UButton type="button" color="neutral" variant="ghost" :label="de.common.cancel" @click="startOpen = false" />
          </div>
        </form>
      </template>
    </UModal>

    <UModal v-model:open="editOpen" :title="t.edit">
      <template #body>
        <form class="space-y-3" @submit.prevent="saveEdit">
          <OnboardingHeadFields v-model:mentor-id="edited.mentorId" v-model:closing-talk-on="edited.closingTalkOn" :people="mentors" />
          <UFormField :label="de.onboarding.head.remarks" :description="de.onboarding.head.remarksHint">
            <UTextarea v-model="edited.remarks" :rows="5" autoresize :maxrows="14" :maxlength="ONBOARDING_LIMITS.remarks" class="w-full" />
          </UFormField>
          <div class="flex gap-2">
            <UButton type="submit" :label="de.common.save" :loading="busy" :disabled="busy" />
            <UButton type="button" color="neutral" variant="ghost" :label="de.common.cancel" @click="editOpen = false" />
          </div>
        </form>
      </template>
    </UModal>

    <UModal v-model:open="changeOpen" :title="t.editStep">
      <template #body>
        <form class="space-y-3" @submit.prevent="saveChange">
          <p class="text-sm text-gray-600">{{ t.editStepHint }}</p>
          <UFormField :label="changing?.step.kind === 'confirmation' ? de.onboarding.confirmation : de.onboarding.editor.step" required>
            <UTextarea v-model="changed.text" :rows="2" autoresize :maxlength="changing?.step.kind === 'confirmation' ? ONBOARDING_LIMITS.confirmation : ONBOARDING_LIMITS.text" class="w-full" autofocus />
          </UFormField>
          <UFormField v-if="changing?.step.kind === 'step'" :label="de.onboarding.editor.hintPlaceholder">
            <UInput v-model="changed.hint" :maxlength="ONBOARDING_LIMITS.hint" class="w-full" />
          </UFormField>
          <div class="flex gap-2">
            <UButton type="submit" :label="de.common.save" :loading="busy" :disabled="busy || !changed.text.trim()" />
            <UButton type="button" color="neutral" variant="ghost" :label="de.common.cancel" @click="changeOpen = false" />
          </div>
        </form>
      </template>
    </UModal>

    <UModal v-model:open="askOpen" :title="asked?.title ?? ''">
      <template #body>
        <form class="space-y-3" @submit.prevent="saveReason">
          <p class="text-sm text-gray-600">{{ asked?.hint() }}</p>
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
