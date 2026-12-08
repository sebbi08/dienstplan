<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'
import type { EmployeeDocumentDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { formatSize } from '~/utils/children'
import { formatDateTime } from '~/utils/format'
import { employeeDocumentUrl } from '~/utils/personnel'
import { fileMenuActions, type FileMenuAction } from '~/utils/requiredDocuments'

/**
 * One file in the box „Pflichtdokumente“ (under its row, in the yellow box of a type „nur Einsicht vermerken“, or under
 * „Weitere Dateien im Fach“): title and date, the mark „nicht aufbewahren“, below it size, „hochgeladen von … am …“ and
 * the note – as the folder list shows them – then „Öffnen“ (new tab) and „⋯“ with every other action the folder list
 * offers (fileMenuActions): Herunterladen, „Im PDF bearbeiten“, „Zum Unterschreiben senden“, Ändern, Löschen (not with
 * `removable` false: the yellow box puts its own „Datei jetzt löschen“ into the slot) and – for a file of „Weitere
 * Dateien“ that can count for a type – „Einem Pflichtdokument zuordnen“. The box does the requests, dialogs and questions.
 */
const props = withDefaults(defineProps<{
  document: EmployeeDocumentDto; label: string; busy: boolean; canSend: boolean; linkable?: boolean; removable?: boolean
}>(), { linkable: false, removable: true })
const emit = defineEmits<{
  edit: [EmployeeDocumentDto]; remove: [EmployeeDocumentDto]; link: [EmployeeDocumentDto]; refill: [EmployeeDocumentDto]; send: [EmployeeDocumentDto]
}>()
const t = de.requiredDocuments
const docs = de.personnel.documents
const title = computed(() => props.document.title || docs.untitled)

const ITEMS: Record<FileMenuAction, () => DropdownMenuItem> = {
  // The download as in the folder list: an attachment, the page stays.
  download: () => ({ label: docs.download, icon: 'i-lucide-download', onSelect: () => window.location.assign(employeeDocumentUrl(props.document.id, true)) }),
  refill: () => ({ label: t.refillFile, icon: 'i-lucide-pencil-line', onSelect: () => emit('refill', props.document) }),
  send: () => ({ label: de.signRequests.send, icon: 'i-lucide-signature', onSelect: () => emit('send', props.document) }),
  edit: () => ({ label: t.changeFile, icon: 'i-lucide-pencil', onSelect: () => emit('edit', props.document) }),
  remove: () => ({ label: de.common.delete, icon: 'i-lucide-trash-2', color: 'error', onSelect: () => emit('remove', props.document) }),
  link: () => ({ label: t.linkFile, icon: 'i-lucide-link', onSelect: () => emit('link', props.document) }),
}
const items = computed<DropdownMenuItem[]>(() =>
  fileMenuActions(props.document, { canSend: props.canSend, linkable: props.linkable, removable: props.removable }).map(action => ITEMS[action]()))
</script>

<template>
  <div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
    <UIcon :name="document.mimeType === 'application/pdf' ? 'i-lucide-file-text' : 'i-lucide-image'" class="size-4 shrink-0 text-gray-500" aria-hidden="true" />
    <!-- At least 12rem wide: next to the buttons the title would otherwise shrink to a word per line; the buttons wrap instead. -->
    <div class="min-w-0 flex-1 basis-48 break-words">
      <span class="text-gray-700">{{ label }}</span>
      <span
        v-if="document.inspectionFile" class="ml-1 rounded bg-amber-100 px-1.5 py-0.5 font-medium text-amber-900"
        :title="docs.inspectionFileTitle"
      >{{ docs.inspectionFile }}</span>
      <div class="text-gray-500">
        {{ formatSize(document.size) }} · {{ docs.uploadedBy(document.uploadedBy ?? docs.unknownUploader, formatDateTime(document.uploadedAt)) }}
      </div>
      <div v-if="document.note" class="whitespace-pre-line text-gray-600">{{ document.note }}</div>
    </div>
    <div class="flex flex-wrap gap-1">
      <UButton size="xs" color="neutral" variant="outline" icon="i-lucide-external-link" :label="t.open" :to="employeeDocumentUrl(document.id)" target="_blank" />
      <UDropdownMenu :items="items" :disabled="busy" :content="{ align: 'end' }">
        <UButton
          size="xs" color="neutral" variant="ghost" icon="i-lucide-ellipsis" :disabled="busy"
          :aria-label="t.moreActions(title)" :title="t.moreActions(title)"
        />
      </UDropdownMenu>
      <slot />
    </div>
  </div>
</template>
