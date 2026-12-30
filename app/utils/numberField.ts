/**
 * The value of a number field for saving: null when it is empty. `<UInput type="number">` hands over a number as soon as
 * something is typed, whatever the form started with – so its value must never be read as a text (`.trim()` fails).
 */
export function numberOrNull(value: string | number | null | undefined): number | null {
  const text = String(value ?? '').trim()
  return text === '' ? null : Number(text)
}
