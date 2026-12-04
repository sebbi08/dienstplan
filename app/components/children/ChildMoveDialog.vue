<script setup lang="ts">
import { CHILD_MOVE_BLOCKS, fullSelection, type ChildMoveBlock, type ChildMovePreviewDto } from '#shared/domain/childMoves'
import { de } from '~/locales/de'
import { moveItemText } from '~/utils/childMoves'
import { errorMessage } from '~/utils/errors'
import { formatDate } from '~/utils/format'

/**
 * „In andere Einrichtung verschieben“ (Träger, office only): after choosing the target facility the preview lists what
 * can be taken – every document, Bogen and parent meeting one by one, the other parts as blocks – all ticked to begin
 * with; master data and contact bans always go along, group, care type, Bezugserzieher and a planned group change are
 * cleared. The server does the move in one step (and refuses it as a whole, e.g. 409 school_start_reached).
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

const documents = ref(new Set<number>())
const forms = ref(new Set<number>())
const meetings = ref(new Set<number>())
const blocks = ref(new Set<ChildMoveBlock>())

function tickAll(value: boolean) {
  const all = preview.value ? fullSelection(preview.value) : { documentIds: [], formIds: [], meetingIds: [], blocks: [] }
  documents.value = new Set(value ? all.documentIds : [])
  forms.value = new Set(value ? all.formIds : [])
  meetings.value = new Set(value ? all.meetingIds : [])
  blocks.value = new Set(value ? all.blocks : [])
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
const formsAndMeetings = computed(() => (preview.value?.forms.length ?? 0) + (preview.value?.meetings.length ?? 0))

const { busy, run } = useBusyAction()
const confirm = useConfirm()
async function move() {
  const target = props.targets.find(facility => facility.id === targetId.value)
  if (!target || !preview.value) return
  if (!await confirm(de.childLifecycle.confirmMove(target.name), { confirmLabel: de.childLifecycle.moveAction, danger: false })) return
  const selection = {
    documentIds: [...documents.value], formIds: [...forms.value], meetingIds: [...meetings.value],
    blocks: CHILD_MOVE_BLOCKS.filter(block => blocks.value.has(block)),
  }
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

          <section class="space-y-1">
            <h3 :class="h3">{{ m.sections.documents }}</h3>
            <p v-if="!preview.documents.length" class="text-sm text-gray-500">{{ m.none }}</p>
            <div v-for="doc in preview.documents" :key="doc.id">
              <UCheckbox
                :model-value="documents.has(doc.id)" class="min-h-11 items-center"
                :label="`${doc.title || doc.typeName}${doc.date ? ` (${formatDate(doc.date)})` : ''} · ${doc.typeName}`"
                @update:model-value="value => documents = toggled(documents, doc.id, value)"
              />
              <p v-if="doc.otherType" :class="hint" class="ml-7">{{ m.hints.otherType }}</p>
            </div>
          </section>

          <section class="space-y-1">
            <h3 :class="h3">{{ m.sections.formsAndMeetings }}</h3>
            <p v-if="!formsAndMeetings" class="text-sm text-gray-500">{{ m.none }}</p>
            <UCheckbox
              v-for="meeting in preview.meetings" :key="`m${meeting.id}`" :model-value="meetings.has(meeting.id)" class="min-h-11 items-center"
              :label="moveItemText({ kind: 'meeting', label: meeting.kind, date: meeting.date })"
              @update:model-value="value => meetings = toggled(meetings, meeting.id, value)"
            />
            <div v-for="form in preview.forms" :key="`f${form.id}`">
              <UCheckbox
                :model-value="forms.has(form.id)" class="min-h-11 items-center"
                :label="moveItemText({ kind: 'form', label: form.title, date: form.date })"
                @update:model-value="value => forms = toggled(forms, form.id, value)"
              />
              <p v-if="form.noTemplate" :class="hint" class="ml-7">{{ m.hints.noTemplate }}</p>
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
