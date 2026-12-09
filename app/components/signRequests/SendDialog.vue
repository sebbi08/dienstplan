<script setup lang="ts">
import { todayIso } from '#shared/domain/dates'
import type { EmployeeDocumentFolder } from '#shared/domain/personnel'
import { SIGN_REQUEST_NOTE_MAX, SIGN_REQUEST_TITLE_MAX, writtenFormHint } from '#shared/domain/signRequests'
import type { EmployeeListItemDto, RequiredDocumentTypeDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { errorMessage } from '~/utils/errors'
import { searchTargets, usableFolders } from '~/utils/pdfFill'
import { openedChoice, requiredChoice, signedCopyTypes, type RequiredChoice, type RequiredChoiceEvent } from '~/utils/requiredDocuments'

/**
 * „Zum Unterschreiben senden“ (signRequests.manage): a PDF template of „Vorlagen“ to employees of the facility, or a PDF of a
 * personnel file to its own employee (`recipient` fixed). Title, recipients, the folder of the personnel file for the
 * signed copies (one the sender may use), due date and note; a warning when the title suggests a document that needs the
 * written form. „Als Pflichtdokument ablegen“ offers every Pflichtdokument that keeps a file in a folder the sender may
 * use; choosing one moves the copy into its folder, and one the title names is preselected until the sender chooses a
 * type or folder by hand (a type preset from the box always stays) – the signed copies are then linked by themselves. „Senden“ sends the PDF as it is, „Vorher ausfüllen“ opens it in the fill view first and sends exactly that
 * filled-in PDF to everyone.
 */
const props = defineProps<{
  source: { kind: 'template' | 'document'; id: number; title: string; url: string }
  /** A personnel document: only to this person. */
  recipient?: { id: number; name: string }
  /** Sent for a Pflichtdokument (the box under Nachweise): its folder and type preset. */
  requiredType?: { id: number; folder: EmployeeDocumentFolder }
}>()
const open = defineModel<boolean>('open', { default: false })
const emit = defineEmits<{ sent: [] }>()
const t = de.signRequests
const toast = useToast()
const { can } = useCan()

const form = reactive({ title: '', recipientIds: [] as number[], dueDate: '', note: '' })
const folders = computed(() => usableFolders(can))
// „Als Pflichtdokument ablegen“: the active Pflichtdokumente that keep a file, in any folder the sender may use
// (signedCopyTypes; loaded when the dialog opens; null until then, so the preset from the box is not dropped before they
// are there). The folder and the type change only through requiredChoice (app/utils/requiredDocuments.ts): a type chosen
// moves the copy into its folder, a folder changed to another one drops the type, „keins“ after a type had moved the
// folder puts it back, and the title preselects until something is chosen by hand (never over the box's type).
const requiredTypes = ref<RequiredDocumentTypeDto[] | null>(null)
const offeredTypes = computed(() => signedCopyTypes(requiredTypes.value, folders.value))
const loadedTypes = computed(() => (requiredTypes.value === null ? null : offeredTypes.value))
const requiredItems = computed(() => [
  { label: t.requiredTypeNone, value: 0 },
  ...offeredTypes.value.map(type => ({ label: type.name, value: type.id })),
])
const choice = ref<RequiredChoice>(openedChoice(folders.value, props.requiredType))
function apply(event: RequiredChoiceEvent) {
  choice.value = requiredChoice(choice.value, event)
}
watch(() => form.title, title => apply({ kind: 'title', types: loadedTypes.value, title }))
const staff = ref<EmployeeListItemDto[] | null>(null)
const loadError = ref<string | null>(null)
const query = ref('')
const busy = ref(false)
const filling = ref(false)

const folderItems = computed(() => folders.value.map(folder => ({ label: de.personnel.folders[folder], value: folder })))
const active = computed(() => (staff.value ?? []).filter(person => person.leftOn === null || person.leftOn >= todayIso())
  .sort((a, b) => a.name.localeCompare(b.name, 'de')))
const shown = computed(() => searchTargets(active.value.map(person => ({ id: person.id, name: person.name })), query.value, 500))
const warning = computed(() => writtenFormHint(form.title))
const ready = computed(() => form.title.trim() !== '' && (props.recipient !== undefined || form.recipientIds.length > 0) && folders.value.length > 0)

async function loadStaff() {
  staff.value = null
  loadError.value = null
  try {
    staff.value = await $fetch<EmployeeListItemDto[]>('/api/employees')
  }
  catch (error) {
    loadError.value = errorMessage(error)
  }
}

watch(open, (isOpen) => {
  if (!isOpen) return
  requiredTypes.value = null
  choice.value = openedChoice(folders.value, props.requiredType)
  Object.assign(form, {
    title: props.source.title.slice(0, SIGN_REQUEST_TITLE_MAX), recipientIds: props.recipient ? [props.recipient.id] : [], dueDate: '', note: '',
  })
  query.value = ''
  void $fetch<RequiredDocumentTypeDto[]>('/api/required-document-types').catch(() => [] as RequiredDocumentTypeDto[]).then((types) => {
    requiredTypes.value = types
    apply({ kind: 'typesLoaded', types: offeredTypes.value, title: form.title })
  })
  if (!props.recipient) void loadStaff()
}, { immediate: true })

function toggle(id: number) {
  form.recipientIds = form.recipientIds.includes(id) ? form.recipientIds.filter(other => other !== id) : [...form.recipientIds, id]
}
function selectAll(all: boolean) {
  form.recipientIds = all ? active.value.map(person => person.id) : []
}

/** Sends the request: with the filled-in PDF, or (null) the source as it is. */
async function send(pdf: Blob | null) {
  const recipients = props.recipient ? [props.recipient.id] : form.recipientIds
  if (recipients.length === 0) throw new Error(t.noRecipients)
  const body = new FormData()
  body.append('title', form.title.trim())
  body.append('sourceKind', props.source.kind)
  body.append('sourceId', String(props.source.id))
  body.append('recipients', recipients.join(','))
  body.append('folder', choice.value.folder)
  body.append('dueDate', form.dueDate)
  body.append('note', form.note)
  body.append('requiredTypeId', choice.value.requiredTypeId ? String(choice.value.requiredTypeId) : '')
  if (pdf) body.append('file', pdf, 'Dokument.pdf')
  await $fetch<{ id: number }>('/api/sign-requests', { method: 'POST', body })
  toast.add({ title: t.sent(recipients.length), color: 'success' })
  open.value = false
  emit('sent')
}

async function sendNow() {
  if (!ready.value || busy.value) return
  busy.value = true
  try {
    await send(null)
  }
  catch (error) {
    toast.add({ title: errorMessage(error), color: 'error' })
  }
  finally {
    busy.value = false
  }
}

/** „Vorher ausfüllen“: the fill view; its „Senden“ sends the filled-in PDF (errors stay in the fill view). */
function prefill() {
  if (!ready.value) return
  filling.value = true
}
const submit = computed(() => ({ label: t.prefillSend, icon: 'i-lucide-send', handler: (pdf: Blob) => send(pdf) }))
</script>

<template>
  <UModal v-model:open="open" :title="t.sendTitle(source.title)" :dismissible="!busy">
    <template #body>
      <form class="space-y-3" @submit.prevent="sendNow">
        <UFormField :label="t.titleLabel" required>
          <UInput v-model="form.title" :maxlength="SIGN_REQUEST_TITLE_MAX" class="w-full" required />
        </UFormField>
        <UAlert v-if="warning" color="warning" variant="soft" icon="i-lucide-triangle-alert" :title="t.writtenForm" />

        <p v-if="recipient" class="text-sm text-gray-700">{{ t.fixedRecipient(recipient.name) }}</p>
        <fieldset v-else class="space-y-2">
          <legend class="text-sm font-medium">{{ t.recipients }} <span class="text-gray-500">({{ t.chosen(form.recipientIds.length) }})</span></legend>
          <UAlert v-if="loadError" color="error" variant="soft" :title="loadError" />
          <p v-else-if="staff === null" class="text-sm text-gray-500">{{ t.loadingStaff }}</p>
          <p v-else-if="!active.length" class="text-sm text-gray-600">{{ t.noStaffAvailable }}</p>
          <template v-else>
            <div class="flex flex-wrap items-center gap-2">
              <UInput v-model="query" icon="i-lucide-search" :placeholder="t.searchStaff" :aria-label="t.searchStaff" class="min-w-48 flex-1" />
              <UButton type="button" size="xs" color="neutral" variant="outline" :label="t.allStaff" @click="selectAll(true)" />
              <UButton type="button" size="xs" color="neutral" variant="ghost" :label="t.noStaff" @click="selectAll(false)" />
            </div>
            <ul class="max-h-56 divide-y divide-gray-100 overflow-y-auto rounded-lg ring-1 ring-gray-200">
              <li v-for="person in shown" :key="person.id">
                <label class="flex min-h-10 cursor-pointer items-center gap-2 px-3 py-1.5 text-sm hover:bg-gray-50">
                  <input type="checkbox" class="size-4" :checked="form.recipientIds.includes(person.id)" @change="toggle(person.id)">
                  {{ person.name }}
                </label>
              </li>
            </ul>
          </template>
        </fieldset>

        <UFormField v-if="requiredItems.length > 1" :label="t.requiredType" :description="t.requiredTypeHint">
          <USelect
            :model-value="choice.requiredTypeId" :items="requiredItems" class="w-full"
            @update:model-value="value => apply({ kind: 'typeByHand', types: loadedTypes, typeId: Number(value) })"
          />
        </UFormField>
        <p v-if="!folders.length" class="text-sm text-red-700" role="alert">{{ t.noFolders }}</p>
        <UFormField v-else :label="t.folder" :description="t.folderHint" required>
          <USelect
            :model-value="choice.folder" :items="folderItems" class="w-full"
            @update:model-value="value => apply({ kind: 'folderByHand', types: loadedTypes, folder: value as EmployeeDocumentFolder })"
          />
        </UFormField>
        <UFormField :label="t.due">
          <DateTextInput v-model="form.dueDate" :label="t.due" :min="todayIso()" class="w-full" />
        </UFormField>
        <UFormField :label="t.note">
          <UTextarea v-model="form.note" :rows="2" :maxlength="SIGN_REQUEST_NOTE_MAX" class="w-full" />
        </UFormField>
        <p class="text-xs text-gray-600">{{ t.prefillHint }}</p>
        <div class="flex flex-wrap gap-2">
          <UButton type="submit" icon="i-lucide-send" :label="t.sendNow" :loading="busy" :disabled="busy || !ready" />
          <UButton type="button" color="neutral" variant="outline" icon="i-lucide-pencil-line" :label="t.prefill" :disabled="busy || !ready" @click="prefill" />
          <UButton type="button" color="neutral" variant="ghost" :label="de.common.cancel" :disabled="busy" @click="open = false" />
        </div>
      </form>
    </template>
  </UModal>

  <PdfFillDialog
    v-if="filling" v-model:open="filling" :source="{ url: source.url, title: form.title || source.title }" :submit="submit"
    :subtitle="t.send"
  />
</template>
