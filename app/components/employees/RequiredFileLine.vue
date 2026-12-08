<script setup lang="ts">
import type { EmployeeDocumentDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { employeeDocumentUrl } from '~/utils/personnel'

/**
 * One file in the box „Pflichtdokumente“ (under its row, or under „Weitere Dateien im Fach“): title and date, the mark
 * „nicht aufbewahren“ like in the folder list, „Öffnen“ (new tab), „Ändern“, „Löschen“ and – for a file of „Weitere
 * Dateien“ that can count for a type – „Einem Pflichtdokument zuordnen“. The box does the requests.
 */
defineProps<{ document: EmployeeDocumentDto; label: string; busy: boolean; linkable?: boolean }>()
const emit = defineEmits<{ edit: [EmployeeDocumentDto]; remove: [EmployeeDocumentDto]; link: [EmployeeDocumentDto] }>()
const t = de.requiredDocuments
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
      <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-pencil" :label="t.changeFile" :disabled="busy" @click="emit('edit', document)" />
      <UButton size="xs" color="error" variant="ghost" icon="i-lucide-trash-2" :label="de.common.delete" :disabled="busy" @click="emit('remove', document)" />
      <UButton v-if="linkable" size="xs" color="neutral" variant="ghost" icon="i-lucide-link" :label="t.linkFile" :disabled="busy" @click="emit('link', document)" />
    </div>
  </div>
</template>
