<script setup lang="ts">
import { CHILD_MOVE_BLOCKS, type ChildMoveBlock, type ChildMovePreviewDto } from '#shared/domain/childMoves'
import { de } from '~/locales/de'
import {
  allEntryKeys, documentGroups, formGroups, groupCount, groupState, moveItemText, selectionOf, withEntries, type MoveEntry,
  type MoveGroup,
} from '~/utils/childMoves'
import { errorMessage } from '~/utils/errors'

/**
 * „In andere Einrichtung verschieben“ (Träger, office only): after choosing the target facility the preview lists what
 * can be taken – the documents by document type, the Bögen by category and the parent meetings, each category with
 * its own box (all / some „–“ / none) and opened with the arrow to tick single items, the other parts as blocks – all
 * ticked to begin with; master data and contact bans always go along, group, care type, Bezugserzieher and a planned
 * group change are cleared. The server does the move in one step (and refuses it as a whole, e.g. 409
 * school_start_reached).
 */
const props = defineProps<{ childId: number; targets: { id: number; name: string }[] }>()
const emit = defineEmits<{ moved: [] }>()
const open = defineModel<boolean>('open', { required: true })
const m = de.childMove

const targetId = ref<number | undefined>(undefined)
const targetItems = computed(() => props.targets.map(facility => ({ label: facility.name, value: facility.id })))
const preview = ref<ChildMovePreviewDto | null>(null)
const loadError = ref<string | null>(null)
const loading = ref(false)

const docGroups = computed(() => (preview.value ? documentGroups(preview.value.documents) : []))
const formAndMeetingGroups = computed(() => (preview.value ? formGroups(preview.value) : []))
/** The ticked documents, Bögen and meetings („document:12“ …); a new set on each change, so the boxes follow. */
const selected = ref(new Set<string>())
const blocks = ref(new Set<ChildMoveBlock>())
/** The categories opened with the arrow (closed to begin with). */
const opened = ref(new Set<string>())

function tickAll(value: boolean) {
  selected.value = new Set(value ? allEntryKeys([...docGroups.value, ...formAndMeetingGroups.value]) : [])
  blocks.value = new Set(value ? CHILD_MOVE_BLOCKS : [])
}
const tickGroup = (group: Pick<MoveGroup, 'entries'>, value: boolean | 'indeterminate') => {
  selected.value = withEntries(selected.value, group, value === true)
}
const partlyHints = (group: MoveGroup) => [...new Set(group.entries.flatMap(entry => (entry.hint ? [entry.hint] : [])))]
const tickEntry = (entry: MoveEntry, value: boolean | 'indeterminate') => tickGroup({ entries: [entry] }, value)
const toggleOpen = (key: string) => {
  opened.value = toggled(opened.value, key, !opened.value.has(key))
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
  opened.value = new Set()
  if (targetId.value === undefined) return
  loading.value = true
  try {
    preview.value = await $fetch<ChildMovePreviewDto>(`/api/children/${props.childId}/move-preview`, { query: { facilityId: targetId.value } })
    tickAll(true)
  }
  catch (error) {
    loadError.value = errorMessage(error)
  }
  finally {
    loading.value = false
  }
}
watch(targetId, loadPreview)
// Each opening starts afresh.
watch(open, (value) => {
  if (value) {
    targetId.value = undefined
    preview.value = null
    loadError.value = null
  }
})

const blockCount = (key: ChildMoveBlock) => preview.value?.blocks.find(block => block.key === key)
const sections = computed(() => [
  { key: 'documents', title: m.sections.documents, groups: docGroups.value },
  { key: 'formsAndMeetings', title: m.sections.formsAndMeetings, groups: formAndMeetingGroups.value },
])

const { busy, run } = useBusyAction()
const confirm = useConfirm()
async function move() {
  const target = props.targets.find(facility => facility.id === targetId.value)
  if (!target || !preview.value) return
  if (!await confirm(de.childLifecycle.confirmMove(target.name), { confirmLabel: de.childLifecycle.moveAction, danger: false })) return
  const selection = selectionOf(selected.value, blocks.value)
  const ok = await run(() => $fetch<{ ok: boolean; childId: number }>(`/api/children/${props.childId}/facility`, {
    method: 'PUT', body: { facilityId: target.id, selection },
  }))
  if (ok) {
    open.value = false
    emit('moved')
  }
}

const h3 = 'text-sm font-semibold text-gray-800'
const hint = 'text-xs text-amber-800'
</script>

<template>
  <UModal v-model:open="open" :title="m.dialogTitle" :ui="{ content: 'sm:max-w-2xl' }">
    <template #body>
      <div class="space-y-4">
        <p class="text-sm text-gray-600">{{ m.intro }}</p>
        <UFormField :label="de.childLifecycle.moveTarget">
          <USelect v-model="targetId" :items="targetItems" class="w-full sm:w-72" :placeholder="de.childLifecycle.moveTarget" />
        </UFormField>
        <p v-if="loading" class="text-sm text-gray-600">{{ m.loading }}</p>
        <p v-else-if="loadError" class="text-sm text-red-700" role="alert">{{ loadError }}</p>

        <template v-else-if="preview">
          <p v-if="preview.presentToday" class="rounded bg-amber-50 p-2 text-sm text-amber-900 ring-1 ring-amber-200" role="alert">{{ m.presentToday }}</p>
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

          <p v-if="preview.documents.length || preview.forms.length || preview.meetings.length" class="text-xs text-gray-600">{{ m.groupsHelp }}</p>
          <section v-for="section in sections" :key="section.key" class="space-y-1">
            <h3 :class="h3">{{ section.title }}</h3>
            <p v-if="!section.groups.length" class="text-sm text-gray-500">{{ m.none }}</p>
            <div v-for="group in section.groups" :key="group.key" :data-testid="`move-group-${group.key}`">
              <div class="flex items-center gap-1">
                <UCheckbox
                  :model-value="groupState(group, selected)" class="min-h-11 items-center" :label="`${group.label} (${groupCount(group, selected)})`"
                  :ui="{ label: 'font-medium' }" @update:model-value="value => tickGroup(group, value)"
                />
                <UButton
                  color="neutral" variant="ghost" size="sm" class="min-h-11 min-w-11 justify-center"
                  :icon="opened.has(group.key) ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
                  :aria-label="opened.has(group.key) ? m.collapse(group.label) : m.expand(group.label)" :aria-expanded="opened.has(group.key)"
                  @click="toggleOpen(group.key)"
                />
              </div>
              <p v-if="group.hint" :class="hint" class="ml-7">{{ m.hints[group.hint] }}</p>
              <!-- A hint of only some items: named at the closed group, at the items once it is open. -->
              <template v-if="!opened.has(group.key)">
                <p v-for="itemHint in partlyHints(group)" :key="itemHint" :class="hint" class="ml-7">{{ m.partly(m.hints[itemHint]) }}</p>
              </template>
              <div v-if="opened.has(group.key)" class="ml-7">
                <div v-for="entry in group.entries" :key="entry.key">
                  <UCheckbox
                    :model-value="selected.has(entry.key)" class="min-h-11 items-center" :label="entry.label"
                    @update:model-value="value => tickEntry(entry, value)"
                  />
                  <p v-if="entry.hint" :class="hint" class="ml-7">{{ m.hints[entry.hint] }}</p>
                </div>
              </div>
            </div>
          </section>

          <section class="space-y-1">
            <h3 :class="h3">{{ m.sections.blocks }}</h3>
            <div v-for="key in CHILD_MOVE_BLOCKS" :key="key">
              <UCheckbox
                :model-value="blocks.has(key)" class="min-h-11 items-center" :disabled="!blockCount(key)?.count"
                :label="`${m.blocks[key]} (${blockCount(key)?.count ? m.count(blockCount(key)!.count) : m.none})`"
                @update:model-value="value => blocks = toggled(blocks, key, value)"
              />
              <p v-if="blockCount(key)?.hint" :class="hint" class="ml-7">{{ m.hints[blockCount(key)!.hint!] }}</p>
            </div>
          </section>

          <section v-if="preview.cleared.length" class="space-y-1">
            <h3 :class="h3">{{ m.sections.cleared }}</h3>
            <ul class="list-disc pl-5 text-sm text-gray-700">
              <li v-for="(item, index) in preview.cleared" :key="index">{{ moveItemText(item) }}</li>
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
          <UButton class="min-h-11" :label="de.childLifecycle.moveAction" :disabled="busy || !preview || preview.presentToday" @click="move" />
        </div>
      </div>
    </template>
  </UModal>
</template>
