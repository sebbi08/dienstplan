import type { PermissionKey } from '#shared/domain/permissions'
import {
  allowedColumns, columnDef, mayViewColumn, STAFF_LIST_CATEGORIES, STAFF_LIST_LIMITS, type StaffListCategory, type StaffListColumnDef,
  type StaffListColumnKey, type StaffListDefinition,
} from '#shared/domain/staffLists'
import type { StaffListDto } from '#shared/types/api'

/**
 * The editor of Mitarbeitende → „Listen“ („Neue Liste“, „Bearbeiten“, „Kopieren“): the form, the column picker and the
 * order arrows. The server checks everything again (staffListSchema, server/services/staffLists.ts).
 */

type Can = (key: PermissionKey) => boolean

/** The form of a list; the default is „Betriebsarzt“-like empty: no columns, everyone current, by Nachname. */
export type StaffListForm = StaffListDefinition

export const emptyStaffListForm = (): StaffListForm => ({
  name: '', columns: [], audience: 'all', groupIds: [], employeeIds: [], withLeft: false, sort: 'lastName',
})

/**
 * The form of a saved list: for „Bearbeiten“ as saved (columns the viewer may not see stay, shown as „kein Recht“); for
 * „Kopieren“ named „Kopie von …“ (`copyName`) and without those columns – the copy is a new list, and a new list only
 * takes columns the person may see.
 */
export function staffListFormOf(list: StaffListDto, can: Can, copyName?: string): StaffListForm {
  return {
    // „Kopie von …“ of a long name is cut to what a name may hold.
    name: (copyName ?? list.name).slice(0, STAFF_LIST_LIMITS.name),
    columns: copyName === undefined ? [...list.columns] : list.columns.filter(key => mayViewColumn(key, can)),
    audience: list.audience, groupIds: [...list.groupIds], employeeIds: [...list.employeeIds], withLeft: list.withLeft, sort: list.sort,
  }
}

/** The columns to tick, by category (only the categories the viewer may see, each in catalogue order). */
export function columnPicker(can: Can): { category: StaffListCategory; columns: StaffListColumnDef[] }[] {
  const allowed = allowedColumns(can)
  return STAFF_LIST_CATEGORIES
    .map(category => ({ category, columns: allowed.filter(def => def.category === category) }))
    .filter(group => group.columns.length > 0)
}

/** Ticks or unticks a column: ticked ones go to the end of the order. */
export function toggleColumn(columns: readonly StaffListColumnKey[], key: StaffListColumnKey, on: boolean): StaffListColumnKey[] {
  if (on) return columns.includes(key) ? [...columns] : [...columns, key]
  return columns.filter(other => other !== key)
}

/** „Nach oben“ / „Nach unten“: swaps the column with its neighbour (nothing at the ends). */
export function moveColumn(columns: readonly StaffListColumnKey[], index: number, direction: -1 | 1): StaffListColumnKey[] {
  const target = index + direction
  if (index < 0 || index >= columns.length || target < 0 || target >= columns.length) return [...columns]
  const next = [...columns]
  ;[next[index], next[target]] = [next[target]!, next[index]!]
  return next
}

/** The labels of the columns a viewer may not see, for the hint above the table („Für Geschlecht und PLZ …“). */
export function hiddenLabels(labels: readonly string[]): string {
  if (labels.length <= 1) return labels[0] ?? ''
  return `${labels.slice(0, -1).join(', ')} und ${labels.at(-1)}`
}

export const columnLabel = (key: StaffListColumnKey): string => columnDef(key).label

/** The body for POST / PUT /api/staff-lists: the choices of the other modes left empty, the name trimmed. */
export function staffListBody(form: StaffListForm): StaffListDefinition {
  return {
    name: form.name.trim(), columns: [...form.columns], audience: form.audience,
    groupIds: form.audience === 'groups' ? [...form.groupIds] : [],
    employeeIds: form.audience === 'persons' ? [...form.employeeIds] : [],
    withLeft: form.withLeft, sort: form.sort,
  }
}

/** Whether „Speichern“ can be pressed: a name, a column, and a choice for „nur Gruppen …“ / „einzelne Personen“. */
export function staffListFormValid(form: StaffListForm): boolean {
  if (!form.name.trim() || form.columns.length === 0) return false
  if (form.audience === 'groups') return form.groupIds.length > 0
  if (form.audience === 'persons') return form.employeeIds.length > 0
  return true
}

/** Where a list's Excel file and printout are. */
export const staffListExcelUrl = (id: number): string => `/api/staff-lists/${id}/excel`
export const staffListPrintPath = (id: number): string => `/admin/print/staff-lists/${id}`
/** The printout goes landscape from this many columns on. */
export const LANDSCAPE_FROM_COLUMNS = 6
