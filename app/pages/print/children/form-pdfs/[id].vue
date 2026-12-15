<script setup lang="ts">
import type { PDFDocumentLoadingTask } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { de } from '~/locales/de'
import { formPdfFileUrl } from '~/utils/children'
import { pdfjsFileOptions } from '~/utils/pdfjsFiles'

/**
 * The printout of a PDF observation (a filled PDF template) at the unlocked tablet, where the file never opens as a
 * download or in the browser's own PDF viewer: its pages are drawn on canvases, one per printed page, and „Jetzt drucken“
 * prints them. The file is read with print=1 (a print in the Zugriffsprotokoll) and only lives in memory. In the office
 * the PDF opens in the browser instead (its own print there); the address works with the own account too.
 */
definePageMeta({ layout: false })
useHead({ title: de.childForms.pdfPrintTitle, style: [{ innerHTML: '@page { size: A4 portrait !important; margin: 0 !important; }' }] })

const route = useRoute()
const id = Number(route.params.id)
const status = ref<'loading' | 'ready' | 'failed'>('loading')
const pageCount = ref(0)
const pagesEl = ref<HTMLElement | null>(null)
let task: PDFDocumentLoadingTask | null = null
let unmounted = false

/** About 190 dpi on A4: sharp enough on paper, small enough for a tablet's memory. */
const PRINT_WIDTH = 1600

async function load() {
  try {
    const data = await $fetch<ArrayBuffer>(`${formPdfFileUrl(id)}?print=1`, { responseType: 'arrayBuffer' })
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url).toString()
    task = pdfjs.getDocument({ data: new Uint8Array(data), enableXfa: false, ...pdfjsFileOptions })
    const document = await task.promise
    if (unmounted) return
    pageCount.value = document.numPages
    await nextTick()
    for (let number = 1; number <= document.numPages; number++) {
      const canvas = pagesEl.value?.querySelector<HTMLCanvasElement>(`canvas[data-page="${number}"]`)
      if (!canvas || unmounted) return
      const page = await document.getPage(number)
      const viewport = page.getViewport({ scale: PRINT_WIDTH / page.getViewport({ scale: 1 }).width })
      canvas.width = Math.floor(viewport.width)
      canvas.height = Math.floor(viewport.height)
      await page.render({ canvas, viewport }).promise
      page.cleanup()
    }
    status.value = 'ready'
  }
  catch {
    if (!unmounted) status.value = 'failed'
  }
}

onMounted(load)
onBeforeUnmount(() => {
  unmounted = true
  void task?.destroy()
  for (const canvas of pagesEl.value?.querySelectorAll('canvas') ?? []) {
    canvas.width = 0
    canvas.height = 0
  }
})
</script>

<template>
  <div>
    <TerminalTabletPrintBar />
    <div class="mx-auto max-w-3xl bg-white p-6 text-sm text-gray-900 print:max-w-none print:p-0">
      <div class="mb-3 flex flex-wrap items-baseline gap-3 print:hidden">
        <h1 class="text-2xl font-bold">{{ de.childForms.pdfPrintTitle }}</h1>
        <!-- No „PDF herunterladen“: the server's render would draw the pages again (another print) or catch them half drawn. -->
        <PrintActions v-if="status === 'ready'" :file-name="`PDF-Beobachtung-${id}`" no-download />
      </div>
      <p v-if="status === 'failed'" class="text-red-700" role="alert">{{ de.childDocuments.viewerFailed }}</p>
      <p v-else-if="status === 'loading'" class="text-gray-500 print:hidden">{{ de.childDocuments.viewerLoading }}</p>
      <!-- One canvas per page of the PDF, each on its own printed page; no long-press menu, no dragging the pages out. -->
      <div ref="pagesEl" class="space-y-3 select-none print:space-y-0" style="-webkit-touch-callout: none" @contextmenu.prevent @dragstart.prevent>
        <canvas
          v-for="number in pageCount" :key="number" :data-page="number" draggable="false"
          class="block w-full bg-white ring-1 ring-gray-200 print:ring-0 print:not-last:break-after-page"
        />
      </div>
    </div>
  </div>
</template>
