import { describe, expect, it } from 'vitest'
import { getSchema } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import type { Node as PmNode } from '@tiptap/pm/model'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import type { Transaction } from '@tiptap/pm/state'
import { liftListItem, sinkListItem, wrapInList } from '@tiptap/pm/schema-list'
import { continuedListStart, continueNumberingPlugin } from '../../app/utils/richTextLists'

describe('continuedListStart', () => {
  const ol = (start: number, items: number) => ({ numbered: true, start, items })
  const other = { numbered: false, start: 1, items: 0 }

  it('continues the nearest numbered list above at the same level', () => {
    expect(continuedListStart([ol(1, 3), other, ol(1, 1)], 2)).toBe(4)
    expect(continuedListStart([ol(1, 3), other, other, other, ol(1, 1)], 4)).toBe(4)
    expect(continuedListStart([ol(5, 2), ol(1, 1)], 1)).toBe(7)
    // The nearest one counts, also with a bullet list (or anything else) in between.
    expect(continuedListStart([ol(1, 9), other, ol(1, 2), other, ol(1, 1)], 4)).toBe(3)
  })

  it('answers null without a numbered list above or beyond 999', () => {
    expect(continuedListStart([other, ol(1, 2)], 1)).toBeNull()
    expect(continuedListStart([ol(1, 2)], 0)).toBeNull()
    expect(continuedListStart([ol(998, 2), ol(1, 1)], 1)).toBeNull()
    expect(continuedListStart([ol(997, 2), ol(1, 1)], 1)).toBe(999)
  })
})

describe('continueNumberingPlugin', () => {
  const schema = getSchema([StarterKit])
  const text = (value: string) => (value ? [{ type: 'text', text: value }] : [])
  const p = (value = '') => ({ type: 'paragraph', content: text(value) })
  const li = (...blocks: object[]) => ({ type: 'listItem', content: blocks })
  const ol = (start: number, ...items: (string | object)[]) => ({
    type: 'orderedList', attrs: { start },
    content: items.map(item => (typeof item === 'string' ? li(p(item)) : item)),
  })
  const ul = (...items: string[]) => ({ type: 'bulletList', content: items.map(item => li(p(item))) })

  const stateOf = (...blocks: object[]) => EditorState.create({
    schema, doc: schema.nodeFromJSON({ type: 'doc', content: blocks }), plugins: [continueNumberingPlugin()],
  })
  /** The position inside the first text block holding `needle` (or the n-th empty one for ''). */
  const posOf = (doc: PmNode, needle: string, nth = 0): number => {
    let found = -1
    let seen = 0
    doc.descendants((node, pos) => {
      if (found >= 0 || !node.isTextblock) return found < 0
      if (needle ? node.textContent === needle : node.content.size === 0) {
        if (seen++ === nth) found = pos + 1
      }
      return false
    })
    if (found < 0) throw new Error(`no text block ${needle}`)
    return found
  }
  const at = (state: EditorState, needle: string, nth = 0) =>
    state.apply(state.tr.setSelection(TextSelection.create(state.doc, posOf(state.doc, needle, nth))))
  const run = (state: EditorState, command: (s: EditorState, d: (tr: Transaction) => void) => boolean, meta?: [string, unknown]) => {
    let next: EditorState | null = null
    const ok = command(state, (tr) => {
      if (meta) tr.setMeta(meta[0], meta[1])
      next = state.apply(tr)
    })
    expect(ok).toBe(true)
    return next! as EditorState
  }
  /** The ordered lists of the top level (or all, with `deep`) as [start, item count]. */
  const lists = (state: EditorState) => {
    const result: [number, number][] = []
    state.doc.descendants((node) => {
      if (node.type.name === 'orderedList') result.push([node.attrs.start, node.childCount])
      return true
    })
    return result
  }
  const toggle = wrapInList(schema.nodes.orderedList!)

  it('continues the numbering of a list started with the button after an empty line', () => {
    const state = at(stateOf(ol(1, 'a', 'b', 'c'), p(), p('x')), 'x')
    expect(lists(run(state, toggle))).toEqual([[1, 3], [4, 1]])
  })

  it('continues after text paragraphs and a bullet list, from the nearest numbered list', () => {
    const state = at(stateOf(ol(1, 'a'), p('Text'), ol(3, 'b', 'c'), p('mehr'), ul('d'), p('x')), 'x')
    expect(lists(run(state, toggle))).toEqual([[1, 1], [3, 2], [5, 1]])
  })

  it('leaves a first numbered list at 1', () => {
    const state = at(stateOf(p('Text'), ul('d'), p('x')), 'x')
    expect(lists(run(state, toggle))).toEqual([[1, 1]])
  })

  it('keeps an explicitly typed number („1. “ by the input rule)', () => {
    const state = at(stateOf(ol(1, 'a', 'b', 'c'), p(), p('x')), 'x')
    expect(lists(run(state, toggle, ['inputRule', true]))).toEqual([[1, 3], [1, 1]])
  })

  it('does not change content set from outside, pasted or restored by undo', () => {
    const state = at(stateOf(ol(1, 'a', 'b', 'c'), p(), p('x')), 'x')
    expect(lists(run(state, toggle, ['preventUpdate', false]))).toEqual([[1, 3], [1, 1]])
    expect(lists(run(state, toggle, ['uiEvent', 'paste']))).toEqual([[1, 3], [1, 1]])
    expect(lists(run(state, toggle, ['history$', { redo: false }]))).toEqual([[1, 3], [1, 1]])
  })

  it('continues the second part when an empty item splits a list', () => {
    const state = at(stateOf(ol(1, 'a', 'b', li(p()), 'd', 'e')), '')
    const next = run(state, liftListItem(schema.nodes.listItem!))
    expect(lists(next)).toEqual([[1, 2], [3, 2]])
    expect(next.doc.child(1).type.name).toBe('paragraph')
  })

  it('continues the second part of a list that started at another number', () => {
    const state = at(stateOf(ol(4, 'a', li(p()), 'c')), '')
    expect(lists(run(state, liftListItem(schema.nodes.listItem!)))).toEqual([[4, 1], [5, 1]])
  })

  it('leaves existing lists alone when something else changes', () => {
    const state = at(stateOf(ol(1, 'a'), p('x'), ol(1, 'b')), 'x')
    expect(lists(state.apply(state.tr.insertText('yz')))).toEqual([[1, 1], [1, 1]])
    // Lifting the first item out of a deliberately restarted list keeps the rest as it was.
    const restarted = at(stateOf(ol(1, 'a'), p('x'), ol(1, 'b', 'c')), 'b')
    expect(lists(run(restarted, liftListItem(schema.nodes.listItem!)))).toEqual([[1, 1], [1, 1]])
  })

  it('starts a nested list at 1 when its item holds no numbered list yet', () => {
    const state = at(stateOf(ol(1, 'a', 'b'), p(), ol(3, 'c', 'd')), 'd')
    expect(lists(run(state, sinkListItem(schema.nodes.listItem!)))).toEqual([[1, 2], [3, 1], [1, 1]])
  })

  it('continues when a bullet list becomes a numbered one', () => {
    const state = stateOf(ol(1, 'a', 'b'), p(), ul('c', 'd'))
    const pos = state.doc.child(0).nodeSize + state.doc.child(1).nodeSize
    const next = state.apply(state.tr.setNodeMarkup(pos, schema.nodes.orderedList))
    expect(lists(next)).toEqual([[1, 2], [3, 2]])
  })
})
