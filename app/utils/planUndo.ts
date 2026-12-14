import { weekday } from '#shared/domain/dates'
import { MAX_UNDO_STEPS } from '#shared/domain/planUndo'
import type { PlanUndoLabel, PlanUndoStepDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { errorCode } from './errors'
import { formatDayShort } from './format'

// „Rückgängig“ / „Wiederholen“ in the Dienstplan (user decision 2026-12-14), like Word: the history of the open plan
// page (usePlanUndo keeps it while the page is open, also across months and group filters). The server keeps the steps
// themselves (server/services/planUndo.ts); here only their ids and names.

/** One entry of the history: the steps of one edit (new times and a new group of an entry are two) and its name. */
export interface UndoEntry {
  ids: number[]
  label: PlanUndoLabel
}

/**
 * What can be undone (oldest first) and redone (the next one to redo last); `tooLarge`: the last edit was too big to be
 * remembered (so nothing before it can be undone either) – the button says so until the next edit.
 */
export interface UndoHistory {
  done: UndoEntry[]
  undone: UndoEntry[]
  tooLarge?: boolean
}

export const emptyHistory = (): UndoHistory => ({ done: [], undone: [] })

/** An edit too big to be remembered: the history before it is gone (undoing it would skip that edit). */
export const tooLargeHistory = (): UndoHistory => ({ done: [], undone: [], tooLarge: true })

/** The steps an edit answered (none: it changed nothing) as one history entry, named by the first. */
export function entryOf(steps: readonly PlanUndoStepDto[]): UndoEntry | null {
  return steps.length === 0 ? null : { ids: steps.map(step => step.id), label: steps[0]!.label }
}

/** A new edit: remembered last (at most MAX_UNDO_STEPS, the oldest goes); what could be redone is gone, as in Word. */
export function pushEdit(history: UndoHistory, entry: UndoEntry): UndoHistory {
  return { done: [...history.done, entry].slice(-MAX_UNDO_STEPS), undone: [] }
}

/** After undoing the last edit: it can be redone. */
export function afterUndo(history: UndoHistory): UndoHistory {
  const entry = history.done.at(-1)
  return entry ? { ...history, done: history.done.slice(0, -1), undone: [...history.undone, entry] } : history
}

/** After redoing: it can be undone again. */
export function afterRedo(history: UndoHistory): UndoHistory {
  const entry = history.undone.at(-1)
  return entry ? { ...history, done: [...history.done, entry].slice(-MAX_UNDO_STEPS), undone: history.undone.slice(0, -1) } : history
}

/**
 * A step that can never be undone (redone) any more leaves the history (`drop` 'entry'); the ones below it stay. A step
 * the server no longer keeps ('stack'): neither does it keep the older ones (it deletes the oldest first), so the whole
 * list of what could be undone (redone) goes.
 */
export function dropLast(history: UndoHistory, redo: boolean, drop: 'entry' | 'stack' = 'entry'): UndoHistory {
  const rest = (list: UndoEntry[]) => (drop === 'stack' ? [] : list.slice(0, -1))
  return redo ? { ...history, undone: rest(history.undone) } : { ...history, done: rest(history.done) }
}

const dayOf = (date: string) => formatDayShort(date, weekday(date))

/** The step's name for the tooltip and the toast: „Anna, Mo 18.01. geändert“, „3 Felder geändert“, „Vorlage ‚A-Woche‘ eingesetzt“. */
export function undoLabelText(label: PlanUndoLabel): string {
  switch (label.kind) {
    case 'cells':
      return label.count === 1 && label.name && label.date ? de.planUndo.cell(label.name, dayOf(label.date)) : de.planUndo.cells(label.count)
    case 'note':
      return de.planUndo.note(de.plan[label.field], dayOf(label.date))
    case 'week_template':
      return de.planUndo.weekTemplate(label.name)
    case 'day_template':
      return de.planUndo.dayTemplate(label.name)
    case 'helper_add':
      return de.planUndo.helperAdd(label.name)
    case 'helper_remove':
      return de.planUndo.helperRemove(label.name)
  }
}

/**
 * The shortcut a key press asks for: Strg+Z (Cmd+Z on a Mac) undoes, Strg+Y and Strg+Umschalt+Z redo; null for anything
 * else. Never while typing in a field (`typing`: its own undo belongs to it), never with Alt (AltGr on German keyboards).
 */
export function undoShortcut(
  event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>, typing: boolean,
): 'undo' | 'redo' | null {
  if (typing || event.altKey || !(event.ctrlKey || event.metaKey)) return null
  const key = event.key.toLowerCase()
  if (key === 'y') return 'redo'
  if (key === 'z') return event.shiftKey ? 'redo' : 'undo'
  return null
}

/** The tooltips' shortcut: Strg+Z / Strg+Y, on a Mac ⌘Z / ⌘Y. */
export function shortcutText(redo: boolean, mac: boolean): string {
  return `${mac ? '⌘' : 'Strg+'}${redo ? 'Y' : 'Z'}`
}

/** Whether the device is a Mac (or iPad/iPhone with a keyboard), for shortcutText. */
export function isMacPlatform(platform: string): boolean {
  return /mac|iphone|ipad/i.test(platform)
}

/**
 * Whether a key press belongs to a field or a dialog rather than to the plan: a text field, a select, an editable text,
 * or anything inside a dialog (Nuxt UI's windows and confirmations are role="dialog" / "alertdialog", also the day
 * overview beside the plan): its own Strg+Z, or a dialog whose values the plan should not change under.
 */
export function isPlanFieldTarget(target: EventTarget | null): boolean {
  const element = target as (Element & { isContentEditable?: boolean }) | null
  if (!element || typeof element.closest !== 'function') return false
  return element.isContentEditable === true
    || element.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="dialog"], [role="alertdialog"]') !== null
}

/**
 * Whether a modal window (or menu) is open, wherever the focus is: Nuxt UI (reka) then makes the rest of the page
 * unclickable with `pointer-events: none` on the body.
 */
export function isModalOpen(body: { style: { pointerEvents: string } } | null | undefined): boolean {
  return body?.style.pointerEvents === 'none'
}

/** The HTTP status of a failed API call ($fetch error), if any. */
function statusOf(error: unknown): number | undefined {
  const failed = error as { statusCode?: unknown; status?: unknown } | null
  const status = failed?.statusCode ?? failed?.status
  return typeof status === 'number' ? status : undefined
}

/**
 * The text of a refused undo or redo and what leaves the history (`drop`, see dropLast):
 * - a step that can no longer succeed: changed since (by another person only when provably so, a closure or Pflichttermin
 *   changed), something it refers to gone, done already – that entry;
 * - no longer kept: the whole list (older ones are gone too);
 * - any other refusal (e.g. „Krank“ without the right to sick days, a helper who still has duties, „Urlaub nur an
 *   Schließtagen“): the entry too, with the usual text – it would block every older step, and trying again does not help;
 * - no answer, a server error, an expired session: nothing (try again).
 */
export function undoRefusal(
  error: unknown, redo: boolean, fallback: (error: unknown) => string,
): { text: string; drop: 'entry' | 'stack' | false } {
  const code = errorCode(error)
  const by = (error as { data?: { data?: { details?: { by?: unknown } } } } | null)?.data?.data?.details?.by
  switch (code) {
    case 'undo_conflict':
      return { text: by === 'other' ? de.planUndo.conflict(redo) : by === 'context' ? de.planUndo.conflictContext(redo) : de.planUndo.changed(redo), drop: 'entry' }
    case 'undo_gone':
      return { text: de.planUndo.gone(redo), drop: 'entry' }
    case 'undo_step_not_found':
      return { text: de.planUndo.expired(redo), drop: 'stack' }
    case 'undo_state':
      return { text: de.planUndo.already, drop: 'entry' }
  }
  const status = statusOf(error)
  if (status !== undefined && status >= 400 && status < 500 && status !== 401 && status !== 429) {
    return { text: `${fallback(error)} ${de.planUndo.dropped}`, drop: 'entry' }
  }
  return { text: fallback(error), drop: false }
}
