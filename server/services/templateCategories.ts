import { and, asc, count, eq, inArray, isNotNull, isNull } from 'drizzle-orm'
import { inFacilityScope, reachesAudience } from '../../shared/domain/documentTargets'
import { can, type PermissionKey } from '../../shared/domain/permissions'
import {
  categoriesInTreeOrder, categoryNameList, categoryPlacer, foldCategoryName, seesAll, seesCategoryNode, spotAudiences, swappedSiblings,
} from '../../shared/domain/templateCategories'
import {
  canonicalAudience, intersectAudiences, losesAudience, mayChangeAudience, storedAudience, type AudienceKey, type AudienceSet,
} from '../../shared/domain/audience'
import type { CategoryNameDto, Role, SessionUser, TemplateCategoryDto, TemplateCategoryInput } from '../../shared/types/api'
import type { Db } from '../db/client'
import { formTemplates, printTemplates, templateCategories } from '../db/schema'
import { ServiceError } from '../lib/errors'
import { loadTargets } from './documentTargets'

/**
 * The categories of „Dokumente“ → „Vorlagen“, one list per facility (each facility orders, names and adds its own), with
 * one level of subcategories: a subcategory belongs to a category of the same facility, never to another subcategory.
 * They hold both kinds of entries – the PDF templates and, since 0133_one_template_library, the Bögen (form templates) –
 * and „Wer sieht sie?“ applies to both (server/services/formTemplateCategories.ts for the Bögen).
 * Whoever maintains either kind – printTemplates.edit (the PDF templates) or formTemplates.manage (the Bögen) – maintains
 * the categories of the facility they work in: create, rename, order and delete an empty one, each only those they see
 * (by role, „Wer sieht sie?“ of shared/domain/audience.ts; a subcategory only with its category): a category without
 * „Leitung“ is the Träger's to create, change and delete, a Leitung can neither see it (404) nor untick „Leitung“ (403);
 * anyone else (a Mitarbeiter with the right) only those ticked for them. Another facility's category is 404 as well.
 * Changing who sees a category, or moving it, while it (or a subcategory of it) holds entries of a kind the actor does
 * not maintain is refused (403 template_category_other_kind):
 * nobody gains control over entries they could not change before. Making Bögen invisible to some who fill them in needs
 * the editor's confirmation (409 template_category_hides_forms without `confirmHidingForms`).
 */
export type CategoryActor = Pick<SessionUser, 'role' | 'permissions'> & { facilityId: number }

/**
 * Who looks at a facility's categories: the role decides which they see, the home group which Träger templates count,
 * the permissions whether the Bögen are counted (whoever maintains the categories: printTemplates.edit or
 * formTemplates.manage).
 */
export type CategoryViewer = Pick<SessionUser, 'role'> & {
  facilityId: number; homeGroupId?: number | null; permissions?: ReadonlySet<PermissionKey>
}

type CategoryRow = typeof templateCategories.$inferSelect

/** The facility's categories, each category followed by its subcategories, in their order (ties by id). */
export const facilityCategories = (db: Db, facilityId: number): CategoryRow[] =>
  categoriesInTreeOrder(db.select().from(templateCategories).where(eq(templateCategories.facilityId, facilityId))
    .orderBy(asc(templateCategories.sortOrder), asc(templateCategories.id)).all())

/** Names that differ only in case (umlauts included) or in ß/ss count as the same; as in 0063_template_categories. */
export const comparableCategoryName = foldCategoryName

/**
 * The categories and subcategories of the viewer's facility they see (a subcategory only when they see its category
 * too), each category followed by its subcategories, with how many of the facility's own templates are filed directly
 * in each and how many of the Träger's templates for all facilities (that the viewer sees) show directly in each by
 * name. A name shared by twins from before the categories counts for the first of them, as the templates show there.
 * Whoever maintains the categories (printTemplates.edit or formTemplates.manage) also gets how many Bögen are filed
 * directly in each.
 */
export function listCategories(db: Db, viewer: CategoryViewer): TemplateCategoryDto[] {
  const all = facilityCategories(db, viewer.facilityId)
  const rows = all.filter(row => seesCategoryNode(viewer.role, row, all))
  const counts = new Map(rows.length === 0 ? [] : db.select({ id: printTemplates.categoryId, n: count() }).from(printTemplates)
    .where(inArray(printTemplates.categoryId, rows.map(row => row.id))).groupBy(printTemplates.categoryId).all()
    .map(row => [row.id, row.n]))
  const formCounts = new Map(rows.length === 0 || !viewer.permissions || !maintainsCategories(viewer.permissions)
    ? []
    : db.select({ id: formTemplates.categoryId, n: count() }).from(formTemplates)
        .where(inArray(formTemplates.categoryId, rows.map(row => row.id))).groupBy(formTemplates.categoryId).all()
        .map(row => [row.id, row.n]))
  const place = categoryPlacer(all)
  const globalCounts = new Map<number, number>()
  const globals = db.select({
    id: printTemplates.id, name: printTemplates.categoryName, subcategoryName: printTemplates.subcategoryName,
    audience: printTemplates.audience, allFacilities: printTemplates.allFacilities,
  }).from(printTemplates).where(isNull(printTemplates.facilityId)).all()
  // Only those for this facility („Gilt für“) whose groups allow the viewer.
  const targets = loadTargets(db, 'template', globals)
  const audience = { role: viewer.role, homeGroupId: viewer.homeGroupId ?? null }
  for (const global of globals) {
    const spot = place.byName(global.name, global.subcategoryName)
    const shownIn = spot.subcategory ?? spot.category
    const itemTargets = targets.get(global.id)
    if (!itemTargets || !reachesAudience(itemTargets, viewer.facilityId, audience)) continue
    if (shownIn && seesAll(viewer.role, [global.audience, ...spotAudiences(spot)])) {
      globalCounts.set(shownIn.id, (globalCounts.get(shownIn.id) ?? 0) + 1)
    }
  }
  return rows.map(row => ({
    id: row.id, parentId: row.parentId, name: row.name, audience: row.audience,
    templateCount: counts.get(row.id) ?? 0, formCount: formCounts.get(row.id) ?? 0, globalCount: globalCounts.get(row.id) ?? 0,
    hiddenSubcategories: all.filter(child => child.parentId === row.id && !seesCategoryNode(viewer.role, child, all)).length,
  }))
}

/**
 * The category or subcategory of a facility's template as the viewer chooses it: one of the facility they see (a
 * subcategory with its category), else 400 template_category_invalid.
 */
export function chosenCategory(db: Db, role: Role, facilityId: number, id: number | null | undefined): CategoryRow {
  const all = id == null ? [] : facilityCategories(db, facilityId)
  const row = all.find(category => category.id === id)
  if (!row || !seesCategoryNode(role, row, all)) throw new ServiceError(400, 'template_category_invalid')
  return row
}

/** Whether the account maintains the categories: with either kind's right. */
export const maintainsCategories = (permissions: ReadonlySet<PermissionKey>): boolean =>
  can(permissions, 'printTemplates.edit') || can(permissions, 'formTemplates.manage')

function assertEditor(actor: Pick<CategoryActor, 'permissions'>): void {
  if (!maintainsCategories(actor.permissions)) throw new ServiceError(403, 'forbidden')
}

/** The category and, for a category, its subcategories (what its „Wer sieht sie?“ and its place cover). */
const coveredBy = (row: CategoryRow, all: readonly CategoryRow[]) => [row, ...(row.parentId === null ? all.filter(child => child.parentId === row.id) : [])]

/**
 * Whether the category (with its subcategories) holds PDF templates – the facility's own, or the Träger's for this
 * facility shown in it by name – and how many Bögen (also stopped ones), with who sees each Bogen there.
 */
function entriesIn(db: Db, facilityId: number, row: CategoryRow, all: readonly CategoryRow[]) {
  const covered = coveredBy(row, all)
  const ids = covered.map(category => category.id)
  const own = db.select({ id: printTemplates.id }).from(printTemplates).where(inArray(printTemplates.categoryId, ids)).limit(1).get()
  const place = categoryPlacer(all)
  const globals = db.select({
    id: printTemplates.id, name: printTemplates.categoryName, subcategoryName: printTemplates.subcategoryName, allFacilities: printTemplates.allFacilities,
  }).from(printTemplates).where(isNull(printTemplates.facilityId)).all()
  const targets = loadTargets(db, 'template', globals)
  const global = globals.some((item) => {
    const spot = place.byName(item.name, item.subcategoryName)
    const shownIn = spot.subcategory ?? spot.category
    const itemTargets = targets.get(item.id)
    return !!shownIn && ids.includes(shownIn.id) && !!itemTargets && inFacilityScope(itemTargets, facilityId)
  })
  const forms = db.select({ id: formTemplates.id, categoryId: formTemplates.categoryId }).from(formTemplates)
    .where(inArray(formTemplates.categoryId, ids)).all()
  return { pdfs: !!own || global, forms }
}

/** 403 template_category_other_kind when the category holds entries of a kind the actor does not maintain. */
function assertMaintainsEntries(db: Db, actor: CategoryActor, row: CategoryRow, all: readonly CategoryRow[]) {
  const entries = entriesIn(db, actor.facilityId, row, all)
  if ((entries.pdfs && !can(actor.permissions, 'printTemplates.edit')) || (entries.forms.length > 0 && !can(actor.permissions, 'formTemplates.manage'))) {
    throw new ServiceError(403, 'template_category_other_kind')
  }
  return entries
}

/** The audience that applies to an entry filed in the category row (with its category's for a subcategory). */
function effectiveAudience(row: CategoryRow, all: readonly CategoryRow[], own: AudienceSet = row.audience, parentOverride?: AudienceSet): AudienceKey[] {
  const parent = row.parentId === null ? undefined : all.find(other => other.id === row.parentId)
  return parent ? intersectAudiences(own, parentOverride ?? parent.audience) : intersectAudiences(own)
}

/** A category the actor maintains: one of their facility they see (else 404 template_category_not_found). */
function loadEditable(db: Db, actor: CategoryActor, id: number): { row: CategoryRow; all: CategoryRow[] } {
  assertEditor(actor)
  const all = facilityCategories(db, actor.facilityId)
  const row = all.find(category => category.id === id)
  if (!row || !seesCategoryNode(actor.role, row, all)) throw new ServiceError(404, 'template_category_not_found')
  return { row, all }
}

/** The trimmed category name (at most 60 characters); an empty one is 400 template_category_name_required. */
export function checkedCategoryName(name: string): string {
  const trimmed = name.trim()
  if (trimmed === '') throw new ServiceError(400, 'template_category_name_required')
  return trimmed.slice(0, 60)
}

/**
 * The trimmed name, unique regardless of case among its siblings (the facility's categories, or the subcategories of
 * the same category; also those the actor does not see). A category keeping its own name is never a clash, even beside
 * a twin from before the categories.
 */
function checkedInput(
  actor: CategoryActor, all: readonly CategoryRow[], input: TemplateCategoryInput, parentId: number | null, current: CategoryRow | null,
): { name: string; audience: AudienceKey[] } {
  const name = checkedCategoryName(input.name)
  // Only the Träger leaves out „Leitung“ (and nobody gives what they would no longer see themselves); an unchanged
  // audience is kept as it is.
  const audience = canonicalAudience(input.audience)
  if (!mayChangeAudience(actor.role, current?.audience ?? null, audience)) throw new ServiceError(403, 'forbidden')
  if (name !== current?.name) {
    const clash = all.some(row => row.id !== current?.id && row.parentId === parentId && comparableCategoryName(row.name) === comparableCategoryName(name))
    if (clash) throw new ServiceError(409, 'template_category_name_taken')
  }
  return { name, audience }
}

/**
 * A new category at the end of the facility's list, or with `parentId` a new subcategory at the end of that category's
 * (a category of the facility the actor sees, not itself a subcategory: else 400 template_category_parent_invalid);
 * returns its id.
 */
export function createCategory(db: Db, actor: CategoryActor, input: TemplateCategoryInput): number {
  assertEditor(actor)
  const all = facilityCategories(db, actor.facilityId)
  const parentId = input.parentId ?? null
  if (parentId !== null) {
    const parent = all.find(row => row.id === parentId)
    if (!parent || parent.parentId !== null || !seesCategoryNode(actor.role, parent, all)) {
      throw new ServiceError(400, 'template_category_parent_invalid')
    }
  }
  const values = checkedInput(actor, all, input, parentId, null)
  const last = all.filter(row => row.parentId === parentId).at(-1)
  return db.insert(templateCategories).values({ ...values, facilityId: actor.facilityId, parentId, sortOrder: last ? last.sortOrder + 1 : 0 })
    .returning({ id: templateCategories.id }).get().id
}

/**
 * Renames the category and changes who sees it (and its entries); where it sits (category or subcategory) stays. A new
 * „Wer sieht sie?“ needs the right for every kind of entry in it (403 template_category_other_kind); when it hides Bögen from
 * some who saw them – also those of its subcategories – the editor confirms it (`confirmHidingForms`, else 409
 * template_category_hides_forms).
 */
export function updateCategory(db: Db, actor: CategoryActor, id: number, input: TemplateCategoryInput): void {
  const { row, all } = loadEditable(db, actor, id)
  const values = checkedInput(actor, all, input, row.parentId, row)
  if (storedAudience(values.audience) !== storedAudience(row.audience)) {
    const { forms } = assertMaintainsEntries(db, actor, row, all)
    const hides = forms.some((form) => {
      const filed = all.find(category => category.id === form.categoryId)!
      const before = effectiveAudience(filed, all)
      const after = filed.id === row.id ? effectiveAudience(filed, all, values.audience) : effectiveAudience(filed, all, filed.audience, values.audience)
      return losesAudience(before, after).length > 0
    })
    if (hides && !input.confirmHidingForms) throw new ServiceError(409, 'template_category_hides_forms')
  }
  db.update(templateCategories).set(values).where(eq(templateCategories.id, id)).run()
}

/**
 * Swaps the category with its neighbour among its siblings the actor sees (the facility's categories, or the
 * subcategories of the same category; the Leitung's list skips the Träger's hidden ones); at an end nothing changes.
 * The siblings are numbered afresh. Only with the right for every kind of entry in it (403 template_category_other_kind).
 */
export function moveCategory(db: Db, actor: CategoryActor, id: number, direction: 'up' | 'down'): void {
  const { row, all } = loadEditable(db, actor, id)
  assertMaintainsEntries(db, actor, row, all)
  const siblings = all.filter(other => other.parentId === row.parentId)
  const swapped = swappedSiblings(siblings, siblings.filter(other => seesCategoryNode(actor.role, other, all)), id, direction)
  if (!swapped) return
  db.transaction((tx) => {
    swapped.forEach((sibling, index) => {
      if (sibling.sortOrder !== index) tx.update(templateCategories).set({ sortOrder: index }).where(eq(templateCategories.id, sibling.id)).run()
    })
  })
}

/**
 * Deletes an empty category: one with subcategories is 409 template_category_has_subcategories, one holding PDF templates
 * of the facility or Bögen (also stopped ones) 409 template_category_not_empty. Templates for all facilities filed under
 * its name do not count: they move to „Vom Träger“ (from a subcategory: directly into its category).
 */
export function deleteCategory(db: Db, actor: CategoryActor, id: number): void {
  const { all } = loadEditable(db, actor, id)
  if (all.some(row => row.parentId === id)) throw new ServiceError(409, 'template_category_has_subcategories')
  const used = db.select({ id: printTemplates.id }).from(printTemplates).where(eq(printTemplates.categoryId, id)).limit(1).get()
    ?? db.select({ id: formTemplates.id }).from(formTemplates).where(eq(formTemplates.categoryId, id)).limit(1).get()
  if (used) throw new ServiceError(409, 'template_category_not_empty')
  db.delete(templateCategories).where(eq(templateCategories.id, id)).run()
}

/**
 * The category names to offer the Träger for a template for all facilities (printTemplates.global, else 403): every
 * name a facility uses or a template for all facilities carries, once regardless of case, alphabetical, each with the
 * subcategory names under it.
 */
export function globalCategoryNames(db: Db, actor: Pick<SessionUser, 'permissions'>): CategoryNameDto[] {
  if (!can(actor.permissions, 'printTemplates.global')) throw new ServiceError(403, 'forbidden')
  const rows = db.select({ id: templateCategories.id, parentId: templateCategories.parentId, name: templateCategories.name })
    .from(templateCategories)
    .orderBy(asc(templateCategories.facilityId), asc(templateCategories.sortOrder), asc(templateCategories.id)).all()
  const names = new Map(rows.map(row => [row.id, row.name]))
  const filed = db.select({ name: printTemplates.categoryName, subcategoryName: printTemplates.subcategoryName }).from(printTemplates)
    .where(and(isNull(printTemplates.facilityId), isNotNull(printTemplates.categoryName))).all()
  return categoryNameList(rows.map(row => ({ name: row.name, parentName: row.parentId === null ? null : names.get(row.parentId) ?? null })), filed)
}
