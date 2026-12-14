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

/** What can be undone (oldest first) and redone (the next one to redo last). */
export interface UndoHistory {
  done: UndoEntry[]
  undone: UndoEntry[]
}

export const emptyHistory = (): UndoHistory => ({ done: [], undone: [] })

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
  return entry ? { done: history.done.slice(0, -1), undone: [...history.undone, entry] } : history
}

/** After redoing: it can be undone again. */
export function afterRedo(history: UndoHistory): UndoHistory {
  const entry = history.undone.at(-1)
  return entry ? { done: [...history.done, entry].slice(-MAX_UNDO_STEPS), undone: history.undone.slice(0, -1) } : history
}

/** A step that can never be undone (redone) any more leaves the history; the ones below it stay. */
export function dropLast(history: UndoHistory, redo: boolean): UndoHistory {
  return redo ? { ...history, undone: history.undone.slice(0, -1) } : { ...history, done: history.done.slice(0, -1) }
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

/**
 * Whether a key press belongs to a field or a dialog rather than to the plan: a text field, a select, an editable text,
 * or anything inside a modal dialog (its own Strg+Z, or a dialog the plan should not change under).
 */
export function isPlanFieldTarget(target: EventTarget | null): boolean {
  const element = target as (Element & { isContentEditable?: boolean }) | null
  if (!element || typeof element.closest !== 'function') return false
  return element.isContentEditable === true || element.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], [aria-modal="true"]') !== null
}

/**
 * The text of a refused undo or redo: the precise one for a step that can no longer succeed (changed by somebody else
 * or by the user elsewhere, something it refers to gone, no longer kept, done already), and whether it is dropped from
 * the history; any other refusal (e.g. „Urlaub nur an Schließtagen“) keeps it, with the usual text.
 */
export function undoRefusal(error: unknown, redo: boolean, fallback: (error: unknown) => string): { text: string; drop: boolean } {
  const code = errorCode(error)
  const by = (error as { data?: { data?: { details?: { by?: unknown } } } } | null)?.data?.data?.details?.by
  switch (code) {
    case 'undo_conflict':
      return { text: by === 'self' ? de.planUndo.conflictSelf(redo) : de.planUndo.conflict(redo), drop: true }
    case 'undo_gone':
      return { text: de.planUndo.gone(redo), drop: true }
    case 'undo_step_not_found':
      return { text: de.planUndo.expired(redo), drop: true }
    case 'undo_state':
      return { text: de.planUndo.already, drop: true }
    default:
      return { text: fallback(error), drop: false }
  }
}
