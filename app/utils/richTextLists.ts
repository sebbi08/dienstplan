import { Extension } from '@tiptap/core'
import type { Node as PmNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import type { Transaction } from '@tiptap/pm/state'
import { Mapping } from '@tiptap/pm/transform'
import { sanitizeRichText } from '#shared/domain/richText'

/**
 * Numbered lists in the free-text editor (app/components/forms/RichTextInput.vue) continue their numbering: a numbered
 * list started with the button (or Strg+Umschalt+7, or made from a bullet list, or the second part of a list split by
 * an empty item) gets as first number the next number after the nearest numbered list above it at the same level —
 * also across empty lines, text or bullet lists in between. Only the items saving keeps count (empty ones are dropped
 * on saving, see keptItemCount). Its `start` is stored with the HTML (shared/domain/richText.ts keeps 1–999), so the
 * field after reloading, views, prints and PDFs show the same numbers. A number typed at the start of a line
 * („1. “, „4. “, the editor's input rule) is kept as typed: „1. “ restarts at 1 on purpose. Content set from outside
 * (loading an answer), pasted, dropped or restored by Rückgängig/Wiederholen is left as it is.
 */

/** A block beside a new numbered list: whether it is a numbered list, its first number and its item count. */
export interface ListSibling { numbered: boolean; start: number; items: number }

/** The highest first number the stored HTML keeps (shared/domain/richText.ts). */
const MAX_START = 999

/**
 * The first number for the numbered list at `index` among its siblings: the one after the last item of the nearest
 * numbered list before it; null without one (or beyond 999 — the list then keeps its number).
 */
export function continuedListStart(siblings: readonly ListSibling[], index: number): number | null {
  for (let i = index - 1; i >= 0; i--) {
    const sibling = siblings[i]!
    if (!sibling.numbered) continue
    const start = sibling.start + sibling.items
    return start <= MAX_START ? start : null
  }
  return null
}

const ORDERED_LIST = 'orderedList'

const TAGS: Record<string, string> = { paragraph: 'p', listItem: 'li', bulletList: 'ul', orderedList: 'ol' }

/** A node as the editor's HTML (only what decides whether saving keeps it: text, breaks, paragraphs, lists). */
function htmlOf(node: PmNode): string {
  if (node.isText) return node.text!.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  if (node.type.name === 'hardBreak') return '<br>'
  let inner = ''
  node.forEach((child) => {
    inner += htmlOf(child)
  })
  const tag = TAGS[node.type.name]
  return tag ? `<${tag}>${inner}</${tag}>` : inner
}

/**
 * The items of a list that saving keeps — by the sanitizer itself (shared/domain/richText.ts drops empty items:
 * nothing but spaces, empty paragraphs or empty lists; an item of only a line break stays), so the next list continues
 * with the number that the field after reloading, the views and the prints show.
 */
export function keptItemCount(list: PmNode): number {
  let count = 0
  list.forEach((item) => {
    if (sanitizeRichText(`<ul>${htmlOf(item)}</ul>`) !== '') count++
  })
  return count
}

/** Whether a change is one whose lists stay exactly as they come (see above). */
const keepsNumbers = (tr: Transaction) =>
  tr.getMeta('inputRule') !== undefined || tr.getMeta('preventUpdate') !== undefined || tr.getMeta('history$') !== undefined
  || tr.getMeta('uiEvent') === 'paste' || tr.getMeta('uiEvent') === 'drop'

/**
 * The positions (in the new document) of the numbered lists that were there before the change: each old list's start
 * mapped through the change, and — when nothing numbered stands at that start any more (its first item was lifted out)
 * — the list ending where it ended. The second part of a split list ends where the whole list ended but its first part
 * holds the start, so it counts as new.
 */
function previousLists(oldDoc: PmNode, newDoc: PmNode, mapping: Mapping): Set<number> {
  const starts = new Set<number>()
  const ends = new Map<number, number>()
  oldDoc.descendants((node, pos) => {
    if (node.type.name !== ORDERED_LIST) return true
    const start = mapping.map(pos, 1)
    starts.add(start)
    ends.set(mapping.map(pos + node.nodeSize, -1), start)
    return true
  })
  const isList = (pos: number) => pos >= 0 && pos < newDoc.content.size && newDoc.nodeAt(pos)?.type.name === ORDERED_LIST
  const result = new Set<number>()
  newDoc.descendants((node, pos) => {
    if (node.type.name !== ORDERED_LIST) return true
    const endOf = ends.get(pos + node.nodeSize)
    if (starts.has(pos) || (endOf !== undefined && !isList(endOf))) result.add(pos)
    return true
  })
  return result
}

/** The ProseMirror plugin behind ContinueNumbering (on its own for the tests). */
export function continueNumberingPlugin(): Plugin {
  return new Plugin({
    key: new PluginKey('continueNumbering'),
    appendTransaction(transactions, oldState, newState) {
      if (!transactions.some(tr => tr.docChanged) || transactions.some(keepsNumbers)) return null
      const mapping = new Mapping()
      for (const tr of transactions) mapping.appendMapping(tr.mapping)
      const kept = previousLists(oldState.doc, newState.doc, mapping)
      const tr = newState.tr
      /** First numbers set here (they count for a new list further down). */
      const changed = new Map<number, number>()
      newState.doc.descendants((node, pos) => {
        if (node.type.name !== ORDERED_LIST || kept.has(pos)) return true
        const $pos = newState.doc.resolve(pos)
        const parent = $pos.parent
        const offset = $pos.start()
        const siblings: ListSibling[] = []
        parent.forEach((child, childOffset) => {
          // Only the lists before it count (and only what saving keeps of them; a list saving drops is none).
          if (childOffset >= $pos.parentOffset || child.type.name !== ORDERED_LIST) {
            siblings.push({ numbered: false, start: 1, items: 0 })
            return
          }
          const items = keptItemCount(child)
          siblings.push({
            numbered: items > 0,
            start: changed.get(offset + childOffset) ?? (child.attrs.start as number | undefined) ?? 1,
            items,
          })
        })
        const start = continuedListStart(siblings, $pos.index())
        if (start !== null && start !== node.attrs.start) {
          tr.setNodeMarkup(pos, undefined, { ...node.attrs, start })
          changed.set(pos, start)
        }
        return true
      })
      return tr.docChanged ? tr : null
    },
  })
}

/** The TipTap extension for the editor (UEditor's `extensions`). */
export const ContinueNumbering = Extension.create({
  name: 'continueNumbering',
  addProseMirrorPlugins: () => [continueNumberingPlugin()],
})
