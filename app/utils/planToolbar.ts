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

const COLLAPSED_KEY = 'dienstplan.planToolbarCollapsed'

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

/** Expanded when not collapsed, or – collapsed – while cells are selected (unless folded again by hand). */
export function foldExpanded(fold: ToolbarFold, selectedCount: number): boolean {
  return !fold.collapsed || (selectedCount > 0 && !fold.held)
}

/** The chevron: folds what is shown expanded (held while cells are selected), unfolds for good what is folded. */
export function toggleFold(fold: ToolbarFold, selectedCount: number): ToolbarFold {
  return foldExpanded(fold, selectedCount) ? { collapsed: true, held: selectedCount > 0 } : { collapsed: false, held: false }
}

/** After the selection changed: a hand-folded toolbar opens again for the new selection (with none it stays folded). */
export function foldAfterSelection(fold: ToolbarFold): ToolbarFold {
  return fold.held ? { ...fold, held: false } : fold
}
