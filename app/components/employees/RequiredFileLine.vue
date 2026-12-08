<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'
import type { EmployeeDocumentDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { employeeDocumentUrl } from '~/utils/personnel'
import { fileMenuActions, type FileMenuAction } from '~/utils/requiredDocuments'

/**
 * One file in the box „Pflichtdokumente“ (under its row, or under „Weitere Dateien im Fach“): title and date, the mark
 * „nicht aufbewahren“ like in the folder list, „Öffnen“ (new tab) and „⋯“ with every other action the folder list
 * offers (fileMenuActions): Herunterladen, „Im PDF bearbeiten“, „Zum Unterschreiben senden“, Ändern, Löschen and – for a
 * file of „Weitere Dateien“ that can count for a type – „Einem Pflichtdokument zuordnen“. The box does the requests,
 * dialogs and questions.
 */
const props = defineProps<{ document: EmployeeDocumentDto; label: string; busy: boolean; canSend: boolean; linkable?: boolean }>()
const emit = defineEmits<{
  edit: [EmployeeDocumentDto]; remove: [EmployeeDocumentDto]; link: [EmployeeDocumentDto]; refill: [EmployeeDocumentDto]; send: [EmployeeDocumentDto]
}>()
const t = de.requiredDocuments
const title = computed(() => props.document.title || de.personnel.documents.untitled)

const ITEMS: Record<FileMenuAction, () => DropdownMenuItem> = {
  // The download as in the folder list: an attachment, the page stays.
  download: () => ({ label: de.personnel.documents.download, icon: 'i-lucide-download', onSelect: () => window.location.assign(employeeDocumentUrl(props.document.id, true)) }),
  refill: () => ({ label: t.refillFile, icon: 'i-lucide-pencil-line', onSelect: () => emit('refill', props.document) }),
  send: () => ({ label: de.signRequests.send, icon: 'i-lucide-signature', onSelect: () => emit('send', props.document) }),
  edit: () => ({ label: t.changeFile, icon: 'i-lucide-pencil', onSelect: () => emit('edit', props.document) }),
  remove: () => ({ label: de.common.delete, icon: 'i-lucide-trash-2', color: 'error', onSelect: () => emit('remove', props.document) }),
  link: () => ({ label: t.linkFile, icon: 'i-lucide-link', onSelect: () => emit('link', props.document) }),
}
const items = computed<DropdownMenuItem[]>(() =>
  fileMenuActions(props.document, { canSend: props.canSend, linkable: props.linkable ?? false }).map(action => ITEMS[action]()))
</script>

<template>
  <div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
    <UIcon :name="document.mimeType === 'application/pdf' ? 'i-lucide-file-text' : 'i-lucide-image'" class="size-4 shrink-0 text-gray-500" aria-hidden="true" />
    <!-- At least 12rem wide: next to the buttons the title would otherwise shrink to a word per line; the buttons wrap instead. -->
    <span class="min-w-0 flex-1 basis-48 break-words text-gray-700">
      {{ label }}
      <span
        v-if="document.inspectionFile" class="ml-1 rounded bg-amber-100 px-1.5 py-0.5 font-medium text-amber-900"
        :title="de.personnel.documents.inspectionFileTitle"
      >{{ de.personnel.documents.inspectionFile }}</span>
    </span>
    <div class="flex flex-wrap gap-1">
      <UButton size="xs" color="neutral" variant="outline" icon="i-lucide-external-link" :label="t.open" :to="employeeDocumentUrl(document.id)" target="_blank" />
      <UDropdownMenu :items="items" :disabled="busy" :content="{ align: 'end' }">
        <UButton
          size="xs" color="neutral" variant="ghost" icon="i-lucide-ellipsis" :disabled="busy"
          :aria-label="t.moreActions(title)" :title="t.moreActions(title)"
        />
      </UDropdownMenu>
    </div>
  </div>
</template>
