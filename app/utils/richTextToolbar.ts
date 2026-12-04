/**
 * The formatting bar of a free-text field (app/components/forms/RichTextInput.vue). From 1024 px (Tailwind's lg) it
 * stays on top of every field as before. Below, a form with many free texts (Selbstbeurteilung, Unfallanzeige) would be
 * twice as long with a bar on each field, so the bar shows only at the field being typed in – under its text: when it
 * appears, the field and the caret stay where they are, only what is below the field moves down (once, on entering the
 * field, never while typing).
 */

/** How long after the focus left the field its bar goes (ms): a tap that moved the focus lands before the page shifts. */
export const RICH_TEXT_TOOLBAR_HIDE_MS = 200

/** The bar's classes for screens below 1024 px: hidden unless the field has the focus, then under the text. */
export function richTextToolbarClass(focused: boolean): string {
  return focused ? 'max-lg:order-last max-lg:border-t max-lg:border-b-0' : 'max-lg:hidden'
}

/** Whether the focus moving to `next` leaves the field (`root`): not when it moves within it (e.g. to a bar button). */
export function focusLeaves(root: { contains: (node: never) => boolean } | null, next: unknown): boolean {
  return !root || next === null || next === undefined || !root.contains(next as never)
}
