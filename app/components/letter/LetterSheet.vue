<script setup lang="ts">
import { isCenteredLine, isConfirmLine, isRuledLine, letterLineGap, type LetterFit, type LetterLineKind, type LetterSheetData } from '#shared/domain/letterTexts'

/**
 * The sheet of a letter („Betreuungskosten-Bescheinigung“, „Führungszeugnis anfordern“, docs/BETRIEB.md), A4 portrait,
 * text only for the facility's letterhead paper. The one component for the print page (and so the server's PDF copy), the preview in the
 * letter's dialog and the preview of the standard text in the settings: a preview cannot differ from the print.
 *
 * The margins frame the text, the Kopf stands in the top margin, the Fußzeile small and centred in the bottom one. The
 * sheet never grows over its page; what does not fit is reported (`fit`, and data-letter-fit for the server's PDF), so
 * it can be refused before anything is cut. All sizes are fixed units: screen, print and PDF measure the same.
 *
 * `selectable` (previews): a click on a text says which one (`select`); `active` and `marked` colour texts, never in print.
 */
const props = defineProps<{ sheet: LetterSheetData; selectable?: boolean; active?: string | null; marked?: readonly string[] }>()
const emit = defineEmits<{ select: [id: string]; fit: [fit: LetterFit] }>()

const sheetStyle = computed(() => {
  const { top, right, bottom, left } = props.sheet.margins
  return { padding: `${top}mm ${right}mm ${bottom}mm ${left}mm` }
})
/**
 * Kopf and Fuß stay inside their margin whatever its size: 12 mm (10 mm) from the edge, less in a narrow margin, and
 * at least a small gap to the text.
 */
function inMargin(margin: number, edge: number) {
  const offset = Math.min(edge, margin / 4)
  return { offset, height: Math.max(margin - offset - Math.min(4, margin / 4), 1) }
}
const headStyle = computed(() => {
  const { margins } = props.sheet
  const { offset, height } = inMargin(margins.top, 12)
  return { top: `${offset}mm`, left: `${margins.left}mm`, right: `${margins.right}mm`, maxHeight: `${height}mm` }
})
const footStyle = computed(() => {
  const { margins } = props.sheet
  const { offset, height } = inMargin(margins.bottom, 10)
  return { bottom: `${offset}mm`, left: `${margins.left}mm`, right: `${margins.right}mm`, maxHeight: `${height}mm` }
})

const LINE_CLASSES: Partial<Record<LetterLineKind, string>> = {
  subject: 'font-bold', born: 'font-bold', total: 'font-bold', year: 'text-[13pt] font-bold italic', range: 'text-[9pt]', amount: 'text-[13pt] font-bold',
  confirmTitle: 'font-bold', person: 'font-bold', confirm: 'pt-[2mm]',
}
/** The confirmation of the Führungszeugnis letter along a line; a line to write on with its small text below. */
const frameClass = (kind: LetterLineKind) =>
  (isConfirmLine(kind) ? 'border-l-[1mm] border-gray-900 pl-[4mm]' : isRuledLine(kind) ? 'w-[80mm] border-t border-gray-900 pt-[1mm] text-[9pt]' : '')
const partClasses = (id: string) => [
  props.selectable ? 'cursor-pointer rounded-sm hover:bg-sky-50 print:bg-transparent' : '',
  props.active === id ? 'bg-sky-100 ring-2 ring-sky-300 print:bg-transparent print:ring-0' : '',
  props.active !== id && props.marked?.includes(id) ? 'bg-amber-100 ring-2 ring-amber-400 print:bg-transparent print:ring-0' : '',
]
function select(id: string) {
  if (props.selectable) emit('select', id)
}

const article = useTemplateRef<HTMLElement>('article')
const body = useTemplateRef<HTMLElement>('body')
const head = useTemplateRef<HTMLElement>('head')
const foot = useTemplateRef<HTMLElement>('foot')
const fit = ref<LetterFit | null>(null)
/** Layout sizes: a scaled preview measures like the print. One pixel of rounding is allowed. */
function measure() {
  // Not laid out (hidden): measured once it is.
  if (!article.value || !body.value || article.value.clientHeight === 0) return
  const style = getComputedStyle(article.value)
  const space = article.value.clientHeight - Number.parseFloat(style.paddingTop) - Number.parseFloat(style.paddingBottom)
  const inside = (element: HTMLElement | null) =>
    !element || (element.scrollHeight <= element.clientHeight + 1 && element.scrollWidth <= element.clientWidth + 1)
  fit.value = {
    body: body.value.scrollHeight <= space + 1 && body.value.scrollWidth <= body.value.clientWidth + 1, head: inside(head.value), foot: inside(foot.value),
  }
  emit('fit', fit.value)
}
let observer: ResizeObserver | null = null
onMounted(() => {
  measure()
  document.fonts?.ready.then(measure).catch(() => undefined)
  observer = new ResizeObserver(measure)
  if (article.value) observer.observe(article.value)
})
onBeforeUnmount(() => observer?.disconnect())
watch(() => props.sheet, measure, { deep: true, flush: 'post' })
/** For the server's PDF: whether everything fits (absent until measured in the browser). */
const fitMark = computed(() => (fit.value === null ? undefined : fit.value.body && fit.value.head && fit.value.foot ? 'yes' : 'no'))
</script>

<template>
  <article
    ref="article" :data-letter-fit="fitMark" :style="sheetStyle"
    class="relative box-border h-[296mm] w-[210mm] overflow-hidden bg-white text-left text-[11pt] leading-snug text-gray-900 [overflow-wrap:break-word]"
  >
    <header v-if="sheet.headLines.length" ref="head" class="absolute overflow-hidden text-right text-[9pt] leading-tight" :class="partClasses('head')" :style="headStyle" @click="select('head')">
      <p v-for="(line, index) in sheet.headLines" :key="index">{{ line }}</p>
    </header>

    <div ref="body">
      <div class="min-h-[40mm]">
        <p v-if="sheet.senderLine" class="mb-[8px] text-[7pt] text-gray-700 underline" :class="partClasses('sender')" @click="select('sender')">{{ sheet.senderLine }}</p>
        <div :class="partClasses('address')" @click="select('address')">
          <p v-for="(line, index) in sheet.addressLines" :key="index">{{ line }}</p>
        </div>
      </div>
      <p
        v-for="(line, index) in sheet.lines" :key="line.id" class="whitespace-pre-line"
        :class="[LINE_CLASSES[line.kind], isCenteredLine(line.kind) ? 'text-center' : '', frameClass(line.kind), partClasses(line.id)]"
        :style="{ marginTop: letterLineGap(line.kind, sheet.lines[index - 1]?.kind) }" @click="select(line.id)"
      >{{ line.text }}</p>
    </div>

    <footer v-if="sheet.footLines.length" ref="foot" class="absolute overflow-hidden text-center text-[8pt] leading-tight text-gray-800" :class="partClasses('foot')" :style="footStyle" @click="select('foot')">
      <p v-for="(line, index) in sheet.footLines" :key="index">{{ line }}</p>
    </footer>
  </article>
</template>
