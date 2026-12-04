/**
 * The formatting bar of a free-text field (app/components/forms/RichTextInput.vue). From 1024 px (Tailwind's lg) it
 * stays on top of every field as before. Below, a form with many free texts (Selbstbeurteilung, Unfallanzeige) would be
 * twice as long with a bar on each field, so the bar shows only at the field being typed in – after its text (so also
 * after it in the order of the page, for Tab and screen readers) and sticky at the bottom of the visible part of the
 * field: in a long text (a protocol of 25 lines, the caret in line 2) it stays in reach above the form's „Speichern“
 * bar instead of below the end of the text. When it appears, the field and the caret stay where they are; only what
 * is below the field moves (once, on entering the field, never while typing).
 */

/** How long after the focus left the field its bar goes (ms): a tap that moved the focus lands before the page shifts. */
export const RICH_TEXT_TOOLBAR_HIDE_MS = 200

/** The bar on top of the field: only from 1024 px. */
export const RICH_TEXT_TOOLBAR_TOP_CLASS = 'max-lg:hidden'

/**
 * The bar after the text below 1024 px: sticky at the bottom of the screen while the field reaches below it, above a
 * form's sticky „Speichern“ bar (FormPanel sets --form-actions-height to that bar's height), framed like the field.
 */
export const RICH_TEXT_TOOLBAR_PHONE_CLASS
  = 'lg:hidden sticky bottom-[var(--form-actions-height,0px)] z-10 rounded-md bg-default shadow-sm ring ring-accented'

/** About the height of the phone's bar (40 px buttons and its padding and frame). */
const PHONE_TOOLBAR_PX = 48
/** A little air between the line being typed and the bars below it. */
const SCROLL_AIR_PX = 16
/** ProseMirror's own margin when scrolling the caret into view. */
const DEFAULT_SCROLL_MARGIN_PX = 5

/**
 * How far above the bottom of the screen the editor keeps the line being typed (ProseMirror's scrollMargin bottom):
 * below 1024 px above the sticky bar and the form's „Speichern“ bar (`actionsHeight`, --form-actions-height), so typing
 * at the end of a long text never disappears behind them; from 1024 px ProseMirror's own small margin.
 */
export function richTextScrollBottom(viewportWidth: number, actionsHeight: number): number {
  if (viewportWidth >= 1024) return DEFAULT_SCROLL_MARGIN_PX
  return (Number.isFinite(actionsHeight) ? actionsHeight : 0) + PHONE_TOOLBAR_PX + SCROLL_AIR_PX
}

/** Whether the bar after the text is there (below 1024 px CSS hides it from 1024 px on): only while the field has the focus. */
export const showsPhoneToolbar = (focused: boolean): boolean => focused

/** Whether the focus moving to `next` leaves the field (`root`): not when it moves within it (e.g. to a bar button). */
export function focusLeaves(root: { contains: (node: never) => boolean } | null, next: unknown): boolean {
  return !root || next === null || next === undefined || !root.contains(next as never)
}
