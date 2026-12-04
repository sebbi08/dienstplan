import type { CodeKey } from '#shared/domain/types'
import type { CodeDto } from '#shared/types/api'

/**
 * The plan's editing toolbar (PlanToolbar, inline in the header row): which codes get a button of their own and which
 * sit in „Weitere ▾“, and „Leiste einklappen“ remembered per device, with the toolbar opening by itself for a selection.
 */

/** The codes used most, by key (a renamed code keeps its place); every other and every custom code goes to „Weitere“. */
export const FREQUENT_CODE_KEYS: readonly CodeKey[] = ['vacation', 'sick', 'child_sick', 'overtime_off', 'office', 'prep_time', 'doctor', 'training']

/** Splits the toolbar's codes into buttons and „Weitere“, each keeping the given order (the codes' sortOrder). */
export function splitToolbarCodes(codes: readonly CodeDto[]): { visible: CodeDto[]; more: CodeDto[] } {
  const visible: CodeDto[] = []
  const more: CodeDto[] = []
  for (const code of codes) (FREQUENT_CODE_KEYS.includes(code.key) ? visible : more).push(code)
  return { visible, more }
}

/** The one storage key: read and written here and by the head script before hydration (prefoldScript). */
export const TOOLBAR_COLLAPSED_KEY = 'dienstplan.planToolbarCollapsed'
const COLLAPSED_KEY = TOOLBAR_COLLAPSED_KEY

/** „Leiste einklappen“, remembered per browser (storage may be unavailable or throw: then the toolbar is expanded). */
export function readToolbarCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === '1'
  }
  catch {
    return false
  }
}

export function writeToolbarCollapsed(collapsed: boolean): void {
  try {
    if (collapsed) localStorage.setItem(COLLAPSED_KEY, '1')
    else localStorage.removeItem(COLLAPSED_KEY)
  }
  catch {
    // Not remembered; the chevron still works on this page.
  }
}

/**
 * collapsed: the remembered choice. held: folded again by hand while a selection had opened it – stays folded until
 * the selection changes (another cell opens it again, no selection leaves it folded). A selection never changes the
 * remembered choice.
 */
export interface ToolbarFold { collapsed: boolean; held: boolean }

/**
 * How the toolbar shows: 'expanded' in the header row (chosen by hand), 'collapsed', or – folded, while cells are
 * selected and not folded again by hand – 'overlay': the buttons float over the plan below the header row, so the plan
 * never moves under the pointer (the second click of a double click must hit the same cell). `auto` is false on phones:
 * there a selection leaves a folded toolbar folded (the overlay would cover several rows).
 */
export type ToolbarView = 'expanded' | 'overlay' | 'collapsed'
export function foldView(fold: ToolbarFold, selectedCount: number, auto: boolean): ToolbarView {
  if (!fold.collapsed) return 'expanded'
  return selectedCount > 0 && !fold.held && auto ? 'overlay' : 'collapsed'
}

/** The chevron: folds what is shown (held while cells are selected), unfolds for good what is folded. */
export function toggleFold(fold: ToolbarFold, selectedCount: number, auto: boolean): ToolbarFold {
  return foldView(fold, selectedCount, auto) !== 'collapsed'
    ? { collapsed: true, held: selectedCount > 0 }
    : { collapsed: false, held: false }
}

/** Set on <html> before the body paints for a folded choice: the buttons stay hidden until the toolbar mounts. */
export const TOOLBAR_FOLDED_ATTRIBUTE = 'data-plan-toolbar-folded'

/**
 * The inline head script of a server-rendered plan page (a full page load): marks <html> with TOOLBAR_FOLDED_ATTRIBUTE
 * when the stored choice is folded, before the body paints. Built from the shared constants; storage may throw.
 */
export function prefoldScript(): string {
  return `try{if(localStorage.getItem(${JSON.stringify(TOOLBAR_COLLAPSED_KEY)})==='1')`
    + `document.documentElement.setAttribute(${JSON.stringify(TOOLBAR_FOLDED_ATTRIBUTE)},'')}catch(e){}`
}

/** The number of selected cells in the toolbar's fixed slot (four characters at most, so the slot never grows). */
export function selectionBadge(count: number): string {
  return count > 999 ? '999+' : String(count)
}

/**
 * The overlay ignores the pointer this long after it appears: the second click of a double click (that selected the cell
 * and so brought the overlay) must reach the cell, never a toolbar button. A bit above Windows' default double-click
 * time (500 ms).
 */
export const OVERLAY_ARM_MS = 600

/** „Löschen ▾“: „Leeren“, plus „Nur Dienste löschen“ only where the parent handles it (the plan, not the template editor). */
export function deleteActions(clearDuties: boolean): ('clear' | 'clearDuties')[] {
  return clearDuties ? ['clear', 'clearDuties'] : ['clear']
}

/** After the selection changed: a hand-folded toolbar opens again for the new selection (with none it stays folded). */
export function foldAfterSelection(fold: ToolbarFold): ToolbarFold {
  return fold.held ? { ...fold, held: false } : fold
}
