<script setup lang="ts">
import type { EditorToolbarItem } from '@nuxt/ui'
import { FORM_LIMITS } from '#shared/domain/forms'
import { isRichText, richTextFromAnswer, sameTextAnswer, sanitizeRichText, textAnswerLength } from '#shared/domain/richText'
import { de } from '~/locales/de'
import { ContinueNumbering } from '~/utils/richTextLists'
import {
  focusLeaves, RICH_TEXT_TOOLBAR_HIDE_MS, RICH_TEXT_TOOLBAR_PHONE_CLASS, RICH_TEXT_TOOLBAR_TOP_CLASS, richTextScrollBottom, showsPhoneToolbar,
} from '~/utils/richTextToolbar'
import { TaskItem, TaskList } from '~/utils/richTextTaskList'

/**
 * The field of a free-text answer: a small editor (Nuxt UI's UEditor, TipTap) with a toolbar for Fett, Kursiv,
 * Unterstrichen, Aufzählung, nummerierte Liste, Rückgängig and Wiederholen; Strg+B/I/U, „- “ and „1. “ at the start of a
 * line start a list. A numbered list started with the button continues the numbering of the one above it (also after an
 * empty line; „1. “ typed restarts at 1 — app/utils/richTextLists.ts); Umschalt+Enter is a new line in the same item.
 * The model is the sanitized HTML (shared/domain/richText.ts), so it equals what the server stores;
 * an old plain-text answer is shown as paragraphs and stays as it is until its content changes (then it is saved as
 * HTML). Pasted text keeps only what the editor knows (the formatting above); the toolbar wraps on small screens and
 * its buttons are 40 px. Below 1024 px the toolbar shows only while the field has the focus, after the text (also in
 * the order of the page) and sticky at the bottom of the visible part of the field, above a form's „Speichern“ bar
 * (app/utils/richTextToolbar.ts: a form with many free texts stays short, nothing above the caret moves, and in a long
 * text the bar stays in reach); a tap on it keeps the focus in the text.
 *
 * `taskList` (only the team meetings) adds the „Abhakliste“: a button (and „[ ] “ / „[x] “ at the start of a line) for
 * a flat list of items with a box each, ticked by a click; it is stored as such only there (sanitizeRichText's
 * `taskList`), any other field keeps such a list as a bullet list.
 */
const props = defineProps<{ labelledby?: string; taskList?: boolean }>()
const model = defineModel<string>({ required: true })
const r = de.forms.richText

/** What the editor holds (its own HTML); the model only gets the sanitized form of it. */
const content = ref(richTextFromAnswer(model.value))
/** The model value this field gave out last: any other value comes from outside (a reload) and replaces the content. */
let given = model.value
watch(model, (value) => {
  if (value === given) return
  given = value
  content.value = richTextFromAnswer(value)
})

function onUpdate(value: unknown) {
  const html = typeof value === 'string' ? value : ''
  content.value = html
  const clean = sanitizeRichText(html, { taskList: props.taskList })
  // The same content as before (e.g. bold on and off again, or an old plain text unchanged) keeps the stored string.
  const next = sameTextAnswer(clean, model.value) ? model.value : clean
  given = next
  if (next !== model.value) model.value = next
}

/** The focus is in the field (its text or a button of its bar): below 1024 px only then the bar shows. */
const focused = ref(false)
/** The editor (UEditor exposes it), for the phone's bar after the text. */
const editorRef = useTemplateRef<{ editor?: unknown }>('editorRef')
const phoneEditor = computed(() => (editorRef.value?.editor ?? undefined) as never)
let hideTimer: ReturnType<typeof setTimeout> | undefined
function onFocusIn() {
  clearTimeout(hideTimer)
  focused.value = true
}
function onFocusOut(event: FocusEvent) {
  if (!focusLeaves(event.currentTarget as HTMLElement | null, event.relatedTarget)) return
  clearTimeout(hideTimer)
  hideTimer = setTimeout(() => {
    focused.value = false
  }, RICH_TEXT_TOOLBAR_HIDE_MS)
}
onBeforeUnmount(() => clearTimeout(hideTimer))

const length = computed(() => textAnswerLength(model.value))
/** Too many characters, or (rarely, with very much formatting) too big as HTML: the server refuses both. */
const tooManyCharacters = computed(() => length.value > FORM_LIMITS.textAnswer)
const tooMuchFormatting = computed(() => isRichText(model.value) && model.value.length > FORM_LIMITS.textAnswerHtml)
const tooLong = computed(() => tooManyCharacters.value || tooMuchFormatting.value)
const showCount = computed(() => tooLong.value || length.value > FORM_LIMITS.textAnswer * 0.9)
const limitText = computed(() => (tooManyCharacters.value
  ? r.tooLong(FORM_LIMITS.textAnswer)
  : tooMuchFormatting.value ? r.tooMuchFormatting : r.count(length.value, FORM_LIMITS.textAnswer)))

/** Only what is kept on saving: no headings, quotes, code, links, strike-through, images. */
const starterKit = {
  heading: false, blockquote: false, codeBlock: false, code: false, horizontalRule: false, strike: false, link: false,
} as const
/** Typing shortcuts (input and paste rules) only of the allowed formatting (UEditor always adds code and a rule). */
const rules = ['bold', 'italic', 'underline', 'bulletList', 'orderedList', 'listItem', ...(props.taskList ? ['taskItem'] : [])]
/**
 * Numbered lists continue the one above (the line break of Umschalt+Enter comes with the starter kit); with `taskList`
 * the flat Abhakliste, its boxes named for screen readers („Erledigt: …“ / „Offen: …“).
 */
const extensions = [
  ContinueNumbering,
  ...(props.taskList
    ? [TaskList, TaskItem.configure({ checkboxLabel: (node, checked) => r.taskBox(checked, node.textContent) })]
    : []),
]
/** The field's wrapper: where the form's --form-actions-height is read (see scrollMargin). */
const rootEl = useTemplateRef<HTMLElement>('rootEl')
/** The height of the form's sticky „Speichern“ bar (FormPanel's --form-actions-height), 0 outside a form. */
function actionsHeight(): number {
  const element = rootEl.value
  return element ? Number.parseFloat(getComputedStyle(element).getPropertyValue('--form-actions-height')) || 0 : 0
}
/**
 * How far from the screen's edges ProseMirror keeps the caret when it scrolls it into view: at the bottom above the
 * phone's sticky bar and the „Speichern“ bar (richTextScrollBottom), read each time, as the bars change their height.
 */
const scrollEdges = {
  top: 5, left: 5, right: 5,
  get bottom() {
    return import.meta.client ? richTextScrollBottom(window.innerWidth, actionsHeight()) : 5
  },
}
const editorProps = {
  scrollMargin: scrollEdges,
  scrollThreshold: scrollEdges,
  attributes: {
    role: 'textbox', 'aria-multiline': 'true', ...(props.labelledby ? { 'aria-labelledby': props.labelledby } : {}),
    // Free texts are prose: spell checking and capitals as in any text field (UEditor turns them off).
    autocorrect: 'on', autocapitalize: 'sentences', spellcheck: 'true',
  },
  /** Code and rules (which the editor would keep) go before pasting; the rest is left to the editor's own rules. */
  transformPastedHTML: (html: string) => html.replace(/<\/?(?:code|kbd|samp|tt)\b[^>]*>/gi, '').replace(/<hr\b[^>]*>/gi, ''),
  /** Strg+E (code, from UEditor's own Code extension) would show formatting that saving drops: it does nothing here. */
  handleKeyDown: (_view: unknown, event: KeyboardEvent) =>
    (event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'e',
}

/** A toolbar button of 40 px with its name (and shortcut) as label for screen readers and as tooltip. */
const button = (item: EditorToolbarItem & { 'aria-label': string }): EditorToolbarItem =>
  ({ ...item, tooltip: { text: item['aria-label'] }, class: 'size-10 justify-center' })
const items: EditorToolbarItem[][] = [
  [
    button({ kind: 'mark', mark: 'bold', icon: 'i-lucide-bold', 'aria-label': r.bold }),
    button({ kind: 'mark', mark: 'italic', icon: 'i-lucide-italic', 'aria-label': r.italic }),
    button({ kind: 'mark', mark: 'underline', icon: 'i-lucide-underline', 'aria-label': r.underline }),
  ],
  [
    button({ kind: 'bulletList', icon: 'i-lucide-list', 'aria-label': r.bulletList }),
    button({ kind: 'orderedList', icon: 'i-lucide-list-ordered', 'aria-label': r.orderedList }),
    ...(props.taskList ? [button({ kind: 'taskList', icon: 'i-lucide-list-checks', 'aria-label': r.taskList })] : []),
  ],
  [
    button({ kind: 'undo', icon: 'i-lucide-undo-2', 'aria-label': r.undo }),
    button({ kind: 'redo', icon: 'i-lucide-redo-2', 'aria-label': r.redo }),
  ],
]
</script>

<template>
  <div ref="rootEl" class="space-y-1" @focusin="onFocusIn" @focusout="onFocusOut">
    <UEditor
      ref="editorRef" v-slot="{ editor }" :model-value="content" content-type="html" :starter-kit="starterKit" :image="false"
      :mention="false" :extensions="extensions" :enable-input-rules="rules" :enable-paste-rules="rules" :editor-props="editorProps"
      :ui="{
        root: ['flex flex-col rounded-md bg-default ring ring-inset focus-within:ring-2', tooLong ? 'ring-error focus-within:ring-error' : 'ring-accented focus-within:ring-primary'],
        content: 'min-h-16',
        base: 'min-h-16 px-3 py-2 text-sm sm:px-3 *:my-0 *:first:mt-0 *:last:mb-0 [&_p]:leading-6 [&_li]:my-0.5 [&_li]:ps-1',
      }"
      @update:model-value="onUpdate"
    >
      <!-- From 1024 px: the bar on top of the field, as always. A tap on it keeps the focus in the text. -->
      <UEditorToolbar
        :editor="editor" :items="items" size="md" role="toolbar" :aria-label="r.toolbar"
        :ui="{ base: ['flex-wrap gap-y-0.5 border-b border-default px-1 py-0.5', RICH_TEXT_TOOLBAR_TOP_CLASS] }"
        @mousedown.prevent
      />
    </UEditor>
    <!-- Below 1024 px: only while typing, after the text and sticky in reach (see richTextToolbar.ts). -->
    <UEditorToolbar
      v-if="showsPhoneToolbar(focused) && phoneEditor" :editor="phoneEditor" :items="items" size="md" role="toolbar" :aria-label="r.toolbar"
      :ui="{ base: ['flex-wrap gap-y-0.5 px-1 py-0.5', RICH_TEXT_TOOLBAR_PHONE_CLASS] }"
      @mousedown.prevent
    />
    <p v-if="showCount" class="text-xs" :class="tooLong ? 'text-error' : 'text-muted'" aria-live="polite">
      {{ limitText }}
    </p>
  </div>
</template>
