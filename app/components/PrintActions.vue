<script setup lang="ts">
import { de } from '~/locales/de'
import { isTabletChildPrintPath } from '~/utils/routeAccess'

/**
 * "Jetzt drucken" and "PDF herunterladen" for a print view; the server renders this very page as a PDF.
 * `search`: a query the PDF page needs too ("?group=3" for the plan of one group). `noDownload`: a page the server cannot
 * render as a PDF (drawn in the browser, e.g. a PDF observation's pages).
 */
const props = defineProps<{ fileName: string; search?: string; noDownload?: boolean }>()
const route = useRoute()
// The facility's tablet only prints: the PDF download is for personal accounts.
const { user } = useUserSession()
const downloading = ref(false)
// The Bögen's printouts at the tablet have the unlock bar with „← Zurück“ and „Start“ instead (TerminalTabletPrintBar).
const backToStart = computed(() => user.value?.role === 'terminal' && !isTabletChildPrintPath(route.path))
const toast = useToast()

// File names may only contain letters, digits, dots and dashes (umlauts and spaces become dashes), at most 80 characters.
const safeName = computed(() => props.fileName.replace(/[^A-Za-z0-9.-]+/g, '-').slice(0, 80))
const pdfUrl = computed(() => `/api/pdf?${new URLSearchParams({ path: route.path + (props.search ?? ''), name: safeName.value })}`)

function print() {
  window.print()
}

/** Fetches the file first (it takes a few seconds), so the button can show progress and errors. */
async function download() {
  downloading.value = true
  try {
    const blob = await $fetch<Blob>(pdfUrl.value, { responseType: 'blob' })
    const link = document.createElement('a')
    link.href = URL.createObjectURL(blob)
    link.download = `${safeName.value}.pdf`
    link.click()
    URL.revokeObjectURL(link.href)
  }
  catch (error) {
    // The answer is read as a file, so the error's code is not at hand: the status says it.
    toast.add({ title: (error as { statusCode?: number }).statusCode === 504 ? de.errors.pdf_timeout : de.common.pdfFailed, color: 'error' })
  }
  finally {
    downloading.value = false
  }
}
</script>

<template>
  <div class="ml-auto flex gap-2 print:hidden">
    <UButton v-if="backToStart" size="xl" color="neutral" variant="outline" icon="i-lucide-arrow-left" :label="de.terminal.backToStart" @click="navigateTo('/terminal')" />
    <UButton v-if="user?.role !== 'terminal' && !noDownload" color="neutral" variant="outline" icon="i-lucide-file-down" :loading="downloading" :label="de.common.pdf" @click="download" />
    <UButton icon="i-lucide-printer" :label="de.plan.printNow" @click="print" />
  </div>
</template>
