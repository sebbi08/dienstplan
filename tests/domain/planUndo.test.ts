import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { de } from '../../app/locales/de'
import {
  afterRedo, afterUndo, dropLast, emptyHistory, entryOf, isMacPlatform, isModalOpen, isPlanFieldTarget, pushEdit, shortcutText, tooLargeHistory,
  undoLabelText, undoRefusal, undoShortcut, type UndoEntry,
} from '../../app/utils/planUndo'
import { MAX_UNDO_STEPS } from '../../shared/domain/planUndo'

/** „Rückgängig“ / „Wiederholen“ on the plan page: the history of the window, the names, the shortcuts, the refusals. */
const source = (path: string) => readFileSync(new URL(`../../app/${path}`, import.meta.url), 'utf8')
const entry = (id: number): UndoEntry => ({ ids: [id], label: { kind: 'cells', count: 1, name: 'Anna', date: '2027-01-18' } })
const failed = (code: string, details?: Record<string, unknown>, statusCode = 409) => ({ statusCode, data: { data: { code, details } } })

describe('the history', () => {
  it('keeps the last 50 edits (the oldest goes) and forgets what could be redone after a new edit, like Word', () => {
    let history = emptyHistory()
    for (let id = 1; id <= MAX_UNDO_STEPS + 5; id++) history = pushEdit(history, entry(id))
    expect(history.done).toHaveLength(50)
    expect(history.done[0]!.ids).toEqual([6])
    history = afterUndo(afterUndo(history))
    expect(history.undone.map(item => item.ids[0])).toEqual([55, 54])
    history = afterRedo(history)
    expect(history.done.at(-1)!.ids).toEqual([54])
    expect(history.undone.map(item => item.ids[0])).toEqual([55])
    history = pushEdit(history, entry(56))
    expect(history.undone).toEqual([])
    expect(afterUndo(emptyHistory())).toEqual(emptyHistory())
  })

  it('drops a step that can never succeed, and keeps the ones below it – all of them when the server no longer keeps it', () => {
    const history = afterUndo(pushEdit(pushEdit(pushEdit(emptyHistory(), entry(1)), entry(2)), entry(3)))
    expect(dropLast(history, false).done.map(item => item.ids[0])).toEqual([1])
    expect(dropLast(history, true).undone).toEqual([])
    expect(dropLast(history, false, 'stack')).toEqual({ done: [], undone: history.undone })
  })

  it('forgets everything before an edit too big to be remembered, and says so until the next edit', () => {
    expect(tooLargeHistory()).toEqual({ done: [], undone: [], tooLarge: true })
    expect(pushEdit(tooLargeHistory(), entry(7))).toEqual({ done: [entry(7)], undone: [] })
  })

  it('makes one entry of several steps (times and group of one entry), none of no step', () => {
    expect(entryOf([])).toBeNull()
    expect(entryOf([{ id: 4, label: entry(0).label }, { id: 5, label: entry(0).label }])).toEqual({ ids: [4, 5], label: entry(0).label })
  })
})

describe('the names of the steps', () => {
  it('name the person and the day of one cell, count several, name the Info field, the template, the helper', () => {
    expect(undoLabelText({ kind: 'cells', count: 1, name: 'Anna', date: '2027-01-18' })).toBe('Anna, Mo 18.01. geändert')
    expect(undoLabelText({ kind: 'cells', count: 3, name: null, date: null })).toBe('3 Felder geändert')
    expect(undoLabelText({ kind: 'note', field: 'info1', date: '2027-01-19' })).toBe('Info 1, Di 19.01. geändert')
    expect(undoLabelText({ kind: 'week_template', name: 'A-Woche', weekStart: '2027-01-18' })).toBe('Vorlage ‚A-Woche‘ eingesetzt')
    expect(undoLabelText({ kind: 'day_template', name: 'Kurz', date: '2027-01-18' })).toBe('Tagesvorlage ‚Kurz‘ eingesetzt')
    expect(undoLabelText({ kind: 'helper_add', name: 'Hanna', year: 2027, month: 1 })).toBe('Aushilfe Hanna hinzugefügt')
    expect(undoLabelText({ kind: 'helper_remove', name: 'Hanna', year: 2027, month: 1 })).toBe('Aushilfe Hanna entfernt')
    expect(de.planUndo.undoTitle('Anna, Mo 18.01. geändert', shortcutText(false, false))).toBe('Rückgängig: Anna, Mo 18.01. geändert (Strg+Z)')
    expect(de.planUndo.redoTitle('3 Felder geändert', shortcutText(true, true))).toBe('Wiederholen: 3 Felder geändert (⌘Y)')
    expect([isMacPlatform('macOS'), isMacPlatform('MacIntel'), isMacPlatform('iPad'), isMacPlatform('Win32')]).toEqual([true, true, true, false])
  })
})

describe('the shortcuts', () => {
  const key = (key: string, extra: Partial<KeyboardEvent> = {}) => ({ key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...extra })

  it('Strg+Z (Cmd+Z) undoes, Strg+Y and Strg+Umschalt+Z redo', () => {
    expect(undoShortcut(key('z', { ctrlKey: true }), false)).toBe('undo')
    expect(undoShortcut(key('z', { metaKey: true }), false)).toBe('undo')
    expect(undoShortcut(key('y', { ctrlKey: true }), false)).toBe('redo')
    expect(undoShortcut(key('Z', { ctrlKey: true, shiftKey: true }), false)).toBe('redo')
    expect(undoShortcut(key('z'), false)).toBeNull()
    expect(undoShortcut(key('z', { ctrlKey: true, altKey: true }), false)).toBeNull()
    expect(undoShortcut(key('c', { ctrlKey: true }), false)).toBeNull()
  })

  it('never fire while typing in a field (its own undo), inside a dialog or while a window is open', () => {
    expect(undoShortcut(key('z', { ctrlKey: true }), true)).toBeNull()
    const element = (inside: string | null, editable = false) => ({
      isContentEditable: editable, closest: (selector: string) => (inside && selector.includes(inside) ? {} : null),
    }) as unknown as EventTarget
    expect(isPlanFieldTarget(element('input'))).toBe(true)
    expect(isPlanFieldTarget(element('textarea'))).toBe(true)
    expect(isPlanFieldTarget(element('[role="dialog"]'))).toBe(true)
    expect(isPlanFieldTarget(element('[role="alertdialog"]'))).toBe(true)
    expect(isModalOpen({ style: { pointerEvents: 'none' } })).toBe(true)
    expect(isModalOpen({ style: { pointerEvents: '' } })).toBe(false)
    expect(isPlanFieldTarget(element(null, true))).toBe(true)
    expect(isPlanFieldTarget(element(null))).toBe(false)
    expect(isPlanFieldTarget(null)).toBe(false)
  })
})

describe('a refused undo or redo', () => {
  const fallback = () => 'anders'

  it('says why and drops a step that can never succeed; „jemand anderes“ only when the server could tell', () => {
    expect(undoRefusal(failed('undo_conflict', { by: 'other' }), false, fallback))
      .toEqual({ text: 'Inzwischen von jemand anderem geändert – kann nicht rückgängig gemacht werden', drop: 'entry' })
    expect(undoRefusal(failed('undo_conflict', { by: 'other' }), true, fallback).text).toBe('Inzwischen von jemand anderem geändert – kann nicht wiederholt werden')
    expect(undoRefusal(failed('undo_conflict', { by: 'unknown' }), false, fallback).text).toBe('Inzwischen geändert – kann nicht rückgängig gemacht werden')
    expect(undoRefusal(failed('undo_conflict', { by: 'context' }), false, fallback).text).toContain('Schließzeit oder ein Termin')
    expect(undoRefusal(failed('undo_gone'), false, fallback).drop).toBe('entry')
    expect(undoRefusal(failed('undo_step_not_found', undefined, 404), true, fallback)).toEqual({ text: de.planUndo.expired(true), drop: 'stack' })
    expect(undoRefusal(failed('undo_state'), false, fallback).drop).toBe('entry')
  })

  it('drops it for any other refusal too (it would block every older step), keeps it when there was no answer', () => {
    expect(undoRefusal(failed('protected_cell', undefined, 403), false, fallback)).toEqual({ text: `anders ${de.planUndo.dropped}`, drop: 'entry' })
    expect(undoRefusal(failed('closure_only_leave', undefined, 422), false, fallback).drop).toBe('entry')
    expect(undoRefusal(failed('session_expired', undefined, 401), false, fallback).drop).toBe(false)
    expect(undoRefusal(failed('generic', undefined, 500), false, fallback).drop).toBe(false)
    expect(undoRefusal(new Error('offline'), false, fallback)).toEqual({ text: 'anders', drop: false })
  })
})

describe('the plan page', () => {
  it('has the two buttons, disabled while there is nothing to undo or redo, wherever the editing buttons are', () => {
    const buttons = source('components/plan/PlanUndoButtons.vue')
    expect(buttons).toContain(':disabled="!canUndo || busy"')
    expect(buttons).toContain('onMounted(detectPlatform)')
    expect(buttons).toContain(':disabled="!canRedo || busy"')
    expect(buttons).toContain(':aria-label="undoTitle" :title="undoTitle"')
    const page = source('pages/plan/[year]/[month].vue')
    expect(page).toContain('<PlanUndoButtons v-if="undoShown" :refresh="refresh" />')
    expect(page).toContain('v-if="undoShown" inline clear-duties')
    expect(page).toContain('onBeforeRouteLeave(() => planUndo.clear())')
    expect(page).toContain('undoShortcut(event, isPlanFieldTarget(event.target) || isModalOpen(document.body))')
    expect(page).toContain('if (planUndo.busy.value) return')
    // The composable: busy while an edit is on its way; the edit dialog's group only takes its own requests.
    const composable = source('composables/usePlanUndo.ts')
    expect(composable).toContain('const busy = computed(() => replaying.value || pending.value > 0)')
    expect(page).toContain('planUndo.group(async (send) => {')
  })

  it('sends every plan edit so that it is remembered – the cells, chips, Info fields, helpers and templates', () => {
    const page = source('pages/plan/[year]/[month].vue')
    expect(page).not.toMatch(/\$fetch<[^>]*>\(['`]\/api\/(entries|day-notes|help-outs)/)
    expect(page.match(/planUndo\.send</g)).toHaveLength(5)
    expect(page.match(/ send</g)).toHaveLength(2)
    for (const modal of ['PlanHelperModal', 'PlanWeekTemplateModal', 'PlanDayTemplateModal']) {
      expect(source(`components/plan/${modal}.vue`)).toContain('planUndo.send<')
    }
  })
})
