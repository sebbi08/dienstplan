import { knowledgeMatches } from '#shared/domain/knowledge'
import { categoryPath } from '#shared/domain/templateCategories'
import type { KnowledgeCategoryDto, KnowledgeConfirmationRowDto, KnowledgeEntryDto } from '#shared/types/api'
import { subcategoriesOf, topCategories } from './subcategories'

/** The key of the sub-tab „Vom Träger“: entries for all facilities without a category of their name in the facility. */
export const KNOWLEDGE_PROVIDER_TAB = 'provider'

/**
 * A sub-tab of „Dokumente“ → „Wissen“: a category of the facility (with its subcategories), or „Vom Träger“ (`category`
 * null).
 */
export interface KnowledgeTab {
  key: string
  category: KnowledgeCategoryDto | null
  subcategories: KnowledgeCategoryDto[]
  /** All entries of the category, its subcategories' as well. */
  entries: KnowledgeEntryDto[]
}

/**
 * The sub-tabs: every category the viewer sees (the server lists only those; subcategories go with their category), in
 * the facility's order – an empty one only for an editor (`hideEmpty` off), a reader sees only categories with
 * entries; then „Vom Träger“ when entries for all facilities fit no category of the facility. The entries in the
 * server's order (by subcategory, the facility's own by ▲/▼, then the Träger's by title).
 */
export function knowledgeTabs(
  categories: readonly KnowledgeCategoryDto[], entries: readonly KnowledgeEntryDto[], options: { hideEmpty?: boolean } = {},
): KnowledgeTab[] {
  const all: KnowledgeTab[] = topCategories(categories).map(category => ({
    key: `category-${category.id}`,
    category,
    subcategories: subcategoriesOf(categories, category.id),
    entries: entries.filter(entry => entry.categoryId === category.id),
  }))
  const tabs = options.hideEmpty ? all.filter(tab => tab.entries.length > 0) : all
  const fromProvider = entries.filter(entry => entry.categoryId === null)
  if (fromProvider.length > 0) tabs.push({ key: KNOWLEDGE_PROVIDER_TAB, category: null, subcategories: [], entries: fromProvider })
  return tabs
}

/**
 * Where an entry shows, to name it in the search results: „Kategorie › Unterkategorie“, „Vom Träger“ for an entry
 * without a category of its name here (`fromProvider`).
 */
export function knowledgePlace(categories: readonly KnowledgeCategoryDto[], entry: Pick<KnowledgeEntryDto, 'categoryId' | 'subcategoryId'>, fromProvider: string): string {
  if (entry.categoryId === null) return fromProvider
  const name = (id: number | null) => categories.find(category => category.id === id)?.name
  return categoryPath(name(entry.categoryId) ?? '', name(entry.subcategoryId))
}

/** The sub-tab to open: the one asked for (or remembered) when it is there, else the first. */
export function chosenKnowledgeTab(tabs: readonly KnowledgeTab[], wanted: string | null): string | null {
  return tabs.find(tab => tab.key === wanted)?.key ?? tabs[0]?.key ?? null
}

/** The entries matching the search (title, description, text) in every category, in the server's order. */
export function searchKnowledge(entries: readonly KnowledgeEntryDto[], query: string): KnowledgeEntryDto[] {
  return entries.filter(entry => knowledgeMatches(entry, query))
}

/** Where the PDF of a file entry is served (shown in the browser). */
export const knowledgeFileUrl = (id: number): string => `/api/knowledge/${id}/file`

/** The printed proof of who confirmed an entry. */
export const knowledgePrintPath = (id: number): string => `/print/knowledge/${id}`

/** The host of a link for showing („gesetze-im-internet.de“), without „www.“; the link itself when it is no URL. */
export function linkHost(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./i, '')
  }
  catch {
    return url
  }
}

/** Whether the person still has to confirm the entry (never, or only an earlier version). */
export const needsMyConfirmation = (entry: Pick<KnowledgeEntryDto, 'myConfirmation'>): boolean =>
  entry.myConfirmation?.state === 'open' || entry.myConfirmation?.state === 'outdated'

/**
 * The id of the list at the top of „Wissen“ with the entries the person still has to confirm; the start page's
 * „Offen für dich“ links to it (/documents?tab=knowledge#knowledge-open), the hint above it jumps there.
 */
export const KNOWLEDGE_OPEN_ANCHOR = 'knowledge-open'

/** The entries the person still has to confirm, from every category, in the server's order (the list at the top). */
export function openKnowledgeEntries(entries: readonly KnowledgeEntryDto[]): KnowledgeEntryDto[] {
  return entries.filter(entry => entry.needsConfirmation && needsMyConfirmation(entry))
}

/** The people of the overview by state: not yet, only an earlier version, confirmed. */
export function peopleByState(people: readonly KnowledgeConfirmationRowDto[]) {
  return {
    open: people.filter(person => person.state === 'open'),
    outdated: people.filter(person => person.state === 'outdated'),
    confirmed: people.filter(person => person.state === 'confirmed'),
  }
}

const TAB_MEMORY_KEY = 'dienstplan.knowledgeTab'

/** The sub-tab this device opened last; null when storage is unavailable. */
export function readKnowledgeTabMemory(): string | null {
  try {
    return localStorage.getItem(TAB_MEMORY_KEY)
  }
  catch {
    return null
  }
}

export function writeKnowledgeTabMemory(key: string): void {
  try {
    localStorage.setItem(TAB_MEMORY_KEY, key)
  }
  catch {
    // Not remembered; switching still works on this page.
  }
}
