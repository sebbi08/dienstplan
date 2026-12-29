<script setup lang="ts">
import type { LetterFit, LetterSheetData } from '#shared/domain/letterTexts'
import { letterFits } from '#shared/domain/letterTexts'
import { de } from '~/locales/de'

/**
 * The letter as it prints (LetterSheet), scaled down to the width it has, with a clear warning when a text does not fit
 * on the page. A click on a text says which one it is (`select`): the caller jumps to its field. On the keyboard the
 * fields next to it do the same, so the preview adds no stops of its own.
 */
const props = defineProps<{ sheet: LetterSheetData; active?: string | null; marked?: readonly string[] }>()
const emit = defineEmits<{ select: [id: string] }>()
/** Whether everything fits on the page (true until measured). */
const fits = defineModel<boolean>('fits', { default: true })
const t = de.careFees.texts

const fit = ref<LetterFit>({ body: true, head: true, foot: true })
function onFit(value: LetterFit) {
  fit.value = value
  fits.value = letterFits(value)
}
const problems = computed(() => (['body', 'head', 'foot'] as const).filter(part => !fit.value[part]).map(part => t.tooLong[part]))

const frame = useTemplateRef<HTMLElement>('frame')
const scale = ref(1)
/** 210 mm and 296 mm in CSS pixels. */
const SHEET_WIDTH = 210 * 96 / 25.4
const SHEET_HEIGHT = 296 * 96 / 25.4
let observer: ResizeObserver | null = null
onMounted(() => {
  observer = new ResizeObserver(([entry]) => {
    if (entry && entry.contentRect.width > 0) scale.value = Math.min(1, entry.contentRect.width / SHEET_WIDTH)
  })
  if (frame.value) observer.observe(frame.value)
})
onBeforeUnmount(() => observer?.disconnect())
</script>

<template>
  <section :aria-label="t.previewLabel" class="space-y-2">
    <!-- Stays in view while the letter is scrolled. -->
    <div v-if="problems.length" class="sticky top-0 z-10 space-y-1">
      <p v-for="problem in problems" :key="problem" class="rounded bg-red-50 p-2 text-sm font-medium text-red-800" role="alert">{{ problem }}</p>
    </div>
    <div ref="frame" class="w-full overflow-hidden p-px">
      <div class="mx-auto overflow-hidden ring-1 ring-gray-300" :style="{ width: `${SHEET_WIDTH * scale}px`, height: `${SHEET_HEIGHT * scale}px` }">
        <LetterSheet
          :sheet="props.sheet" selectable :active="active" :marked="marked" class="origin-top-left" :style="{ transform: `scale(${scale})` }"
          @select="emit('select', $event)" @fit="onFit"
        />
      </div>
    </div>
  </section>
</template>
