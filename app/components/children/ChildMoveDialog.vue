<script setup lang="ts">
import { CHILD_MOVE_BLOCKS, dayRanges, PLANNED_MOVE_MAX_YEARS, type ChildMoveBlock, type ChildMovePreviewDto, type PlannedMoveEditDto } from '#shared/domain/childMoves'
import { purgeDate } from '#shared/domain/children'
import { todayIso } from '#shared/domain/dates'
import { de } from '~/locales/de'
import { allEntryKeys, clearedOn, documentGroups, entryKeysOf, formGroups, moveItemText, rangesText, selectionOf } from '~/utils/childMoves'
import { errorMessage } from '~/utils/errors'

/**
 * „In andere Einrichtung verschieben“ (Träger, office only): after choosing the target facility the preview lists what
 * can be taken – the documents by document type, the Bögen by category and the parent meetings, each category with
 * its own box (all / some „–“ / none) and opened with the arrow to tick single items, the other parts as blocks – none
 * ticked to begin with (privacy by default, Art. 25 DSGVO: only what the Träger chooses goes along); master data and contact bans always go along, group, care type, Bezugserzieher and a planned
 * group change are cleared. The server does the move in one step (and refuses it as a whole, e.g. 409
 * school_start_reached). „Verschieben am“ starts with today; on a later day the move is only planned (the daily run does
 * it) and the dialog saves the plan. With `planned` it changes the child's planned move.
 */
/**
 * `notStarted`: the record has no entry day or its first day (recordStart) is today or later, so after the move it is
 * shown without a leaving day (ArchivedChildDto.movedBeforeStart); the intro then does not name „Austritt gestern“.
 * `canPlan`: a contract child that has not left; others (a Vormerkung) are moved today, without the day field.
 */
const props = defineProps<{
  childId: number; targets: { id: number; name: string }[]; notStarted: boolean; canPlan: boolean; planned: boolean
}>()
const emit = defineEmits<{ moved: []; planned: [] }>()
const open = defineModel<boolean>('open', { required: true })
const m = de.childMove

const targetId = ref<number | undefined>(undefined)
const targetItems = computed(() => props.targets.map(facility => ({ label: facility.name, value: facility.id })))
const today = ref(todayIso())
const day = ref(today.value)
const lastDay = computed(() => purgeDate(today.value, PLANNED_MOVE_MAX_YEARS))
const later = computed(() => day.value > today.value)
/** The new group; 0 = none. */
const groupId = ref(0)
/** The planned move being changed, as the server has it. */
const stored = ref<PlannedMoveEditDto | null>(null)
const preview = ref<ChildMovePreviewDto | null>(null)
const loadError = ref<string | null>(null)
const loading = ref(false)

const groupItems = computed(() => [
  { label: m.noNewGroup, value: 0 }, ...(preview.value?.groups ?? []).map(group => ({ label: group.name, value: group.id })),
])
const cleared = computed(() => clearedOn(preview.value?.cleared ?? [], day.value || today.value))
/** Absences entered after the move day, to be entered anew in the new facility. */
const absences = computed(() => dayRanges((preview.value?.absences ?? []).filter(date => date > (day.value || today.value))))
const docGroups = computed(() => (preview.value ? documentGroups(preview.value.documents) : []))
const formAndMeetingGroups = computed(() => (preview.value ? formGroups(preview.value) : []))
/** The ticked documents, Bögen and meetings („document:12“ …); a new set on each change, so the boxes follow. */
const selected = ref(new Set<string>())
const blocks = ref(new Set<ChildMoveBlock>())

function tickAll(value: boolean) {
  selected.value = new Set(value ? allEntryKeys([...docGroups.value, ...formAndMeetingGroups.value]) : [])
  blocks.value = new Set(value ? CHILD_MOVE_BLOCKS : [])
}
/** A copy of the set with the item ticked or not (a new set, so the checkboxes follow). */
function toggled<T>(set: Set<T>, id: T, on: boolean | 'indeterminate'): Set<T> {
  const next = new Set(set)
  if (on === true) next.add(id)
  else next.delete(id)
  return next
}

async function loadPreview() {
  preview.value = null
  loadError.value = null
  if (targetId.value === undefined) return
  loading.value = true
  try {
    preview.value = await $fetch<ChildMovePreviewDto>(`/api/children/${props.childId}/move-preview`, { query: { facilityId: targetId.value } })
    // Nothing optional is ticked at first: only what the Träger chooses goes along (Art. 25 DSGVO).
    tickAll(false)
    groupId.value = 0
    // Changing a planned move: what was ticked for this facility.
    if (stored.value?.facilityId === targetId.value) {
      selected.value = new Set<string>(entryKeysOf(stored.value.selection))
      blocks.value = new Set(stored.value.selection.blocks)
      groupId.value = preview.value.groups.some(group => group.id === stored.value!.groupId) ? stored.value.groupId! : 0
    }
  }
  catch (error) {
    loadError.value = errorMessage(error)
  }
  finally {
    loading.value = false
  }
}
watch(targetId, loadPreview)
// Each opening starts afresh, or from the planned move.
watch(open, async (value) => {
  if (!value) return
  targetId.value = undefined
  preview.value = null
  loadError.value = null
  stored.value = null
  groupId.value = 0
  today.value = todayIso()
  day.value = today.value
  if (!props.planned) return
  loading.value = true
  try {
    stored.value = await $fetch<PlannedMoveEditDto>(`/api/children/${props.childId}/planned-move`)
    // A day that has passed (the move did not work) is not kept: today is offered.
    if (stored.value.date > today.value) day.value = stored.value.date
    targetId.value = stored.value.facilityId
  }
  catch (error) {
    loadError.value = errorMessage(error)
  }
  finally {
    loading.value = false
  }
})

const blockCount = (key: ChildMoveBlock) => preview.value?.blocks.find(block => block.key === key)
const sections = computed(() => [
  { key: 'documents', title: m.sections.documents, groups: docGroups.value },
  { key: 'formsAndMeetings', title: m.sections.formsAndMeetings, groups: formAndMeetingGroups.value },
])

const { busy, run } = useBusyAction()
const confirm = useConfirm()
const showCapacityWarnings = useCapacityWarnings()
const blocked = computed(() => busy.value || !preview.value || !day.value || (!later.value && preview.value.presentToday))
async function move() {
  const target = props.targets.find(facility => facility.id === targetId.value)
  if (!target || blocked.value) return
  if (later.value) return plan(target.id)
  if (!await confirm(de.childLifecycle.confirmMove(target.name), { confirmLabel: de.childLifecycle.moveAction, danger: false })) return
  const selection = selectionOf(selected.value, blocks.value)
  const ok = await run(() => $fetch<{ ok: boolean; childId: number }>(`/api/children/${props.childId}/facility`, {
    method: 'PUT', body: { facilityId: target.id, selection, groupId: groupId.value || null },
  }))
  if (ok) {
    open.value = false
    emit('moved')
  }
}
/** A later day: stored until then, so it needs no question first (it can be changed or deleted any time). */
async function plan(facilityId: number) {
  const body = { facilityId, date: day.value, groupId: groupId.value || null, selection: selectionOf(selected.value, blocks.value) }
  const ok = await run(() => $fetch<unknown>(`/api/children/${props.childId}/planned-move`, { method: 'PUT', body }).then(showCapacityWarnings))
  if (ok) {
    open.value = false
    emit('planned')
  }
}

const h3 = 'text-sm font-semibold text-gray-800'
const hint = 'text-xs text-amber-800'
</script>

<template>
  <UModal v-model:open="open" :title="planned ? m.planTitle : m.dialogTitle" :ui="{ content: 'sm:max-w-2xl' }">
    <template #body>
      <div class="space-y-4">
        <p class="text-sm text-gray-600">{{ later ? m.introPlanned : notStarted ? m.introNotStarted : m.intro }}</p>
        <div class="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
          <UFormField :label="de.childLifecycle.moveTarget">
            <USelect v-model="targetId" :items="targetItems" class="w-full sm:w-72" :placeholder="de.childLifecycle.moveTarget" />
          </UFormField>
          <UFormField v-if="canPlan" :label="m.day">
            <DateTextInput v-model="day" :label="m.day" :min="today" :max="lastDay" required />
          </UFormField>
          <UFormField v-if="preview" :label="m.newGroup">
            <USelect v-model="groupId" :items="groupItems" class="w-full sm:w-72" />
          </UFormField>
        </div>
        <p v-if="loading" class="text-sm text-gray-600">{{ m.loading }}</p>
        <p v-else-if="loadError" class="text-sm text-red-700" role="alert">{{ loadError }}</p>

        <template v-else-if="preview">
          <p v-if="preview.presentToday && !later" class="rounded bg-amber-50 p-2 text-sm text-amber-900 ring-1 ring-amber-200" role="alert">{{ m.presentToday }}</p>
          <div class="flex flex-wrap gap-2">
            <UButton size="xs" color="neutral" variant="outline" :label="m.all" @click="tickAll(true)" />
            <UButton size="xs" color="neutral" variant="outline" :label="m.noneTicked" @click="tickAll(false)" />
          </div>

          <section class="space-y-1">
            <h3 :class="h3">{{ m.sections.fixed }}</h3>
            <UCheckbox :model-value="true" disabled class="min-h-11 items-center" :label="`${m.master} – ${m.alwaysIncluded}`" />
            <UCheckbox
              v-for="ban in preview.contactBans" :key="ban.name" :model-value="true" disabled class="min-h-11 items-center"
              :label="`${m.contactBan(ban.name)} – ${m.alwaysIncluded}`" :ui="{ label: 'font-semibold text-red-800' }"
            />
            <UCheckbox
              v-if="preview.ifsgOpen" :model-value="true" disabled class="min-h-11 items-center"
              :label="`${m.ifsgOpen(preview.ifsgOpen)} – ${m.alwaysIncluded}`" :ui="{ label: 'font-semibold text-red-800' }"
            />
          </section>

          <p v-if="preview.documents.length || preview.forms.length || preview.pdfs.length || preview.meetings.length" class="text-xs text-gray-600">{{ m.groupsHelp }}</p>
          <section v-for="section in sections" :key="section.key" class="space-y-1">
            <h3 :class="h3">{{ section.title }}</h3>
            <p v-if="!section.groups.length" class="text-sm text-gray-500">{{ m.none }}</p>
            <ChildrenCategoryPicker v-model:selected="selected" :groups="section.groups" />
          </section>

          <section class="space-y-1">
            <h3 :class="h3">{{ m.sections.blocks }}</h3>
            <div v-for="key in CHILD_MOVE_BLOCKS" :key="key">
              <UCheckbox
                :model-value="blocks.has(key)" class="min-h-11 items-center" :disabled="!later && !blockCount(key)?.count"
                :label="`${m.blocks[key]} (${blockCount(key)?.count ? m.count(blockCount(key)!.count) : m.none})`"
                @update:model-value="value => blocks = toggled(blocks, key, value)"
              />
              <p v-if="blockCount(key)?.hint" :class="hint" class="ml-7">{{ m.hints[blockCount(key)!.hint!] }}</p>
            </div>
          </section>

          <p v-if="absences.length" class="rounded bg-amber-50 p-2 text-sm text-amber-900 ring-1 ring-amber-200">{{ m.absencesStay(rangesText(absences)) }}</p>
          <section v-if="cleared.length" class="space-y-1">
            <h3 :class="h3">{{ m.sections.cleared }}</h3>
            <ul class="list-disc pl-5 text-sm text-gray-700">
              <li v-for="(item, index) in cleared" :key="index">{{ moveItemText(item) }}</li>
            </ul>
          </section>
          <section class="space-y-1">
            <h3 :class="h3">{{ m.sections.stays }}</h3>
            <ul class="list-disc pl-5 text-sm text-gray-700">
              <li v-for="kind in preview.stays" :key="kind">{{ m.kinds[kind] }}</li>
            </ul>
          </section>
        </template>
        <p v-else class="text-sm text-gray-600">{{ m.chooseTarget }}</p>

        <div class="flex justify-end gap-2">
          <UButton color="neutral" variant="ghost" class="min-h-11" :label="de.common.cancel" @click="open = false" />
          <UButton class="min-h-11" :label="later ? (planned ? de.common.save : m.plan) : de.childLifecycle.moveAction" :disabled="blocked" @click="move" />
        </div>
      </div>
    </template>
  </UModal>
</template>
