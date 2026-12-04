import { describe, expect, it } from 'vitest'
import { Editor, getSchema } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import type { Node as PmNode } from '@tiptap/pm/model'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import type { Transaction } from '@tiptap/pm/state'
import { liftListItem, sinkListItem, wrapInList } from '@tiptap/pm/schema-list'
import { richTextToPlain, sanitizeRichText } from '../../shared/domain/richText'
import { ContinueNumbering, continuedListStart, continueNumberingPlugin } from '../../app/utils/richTextLists'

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
  /** Every ordered list (nested ones too, in document order) as [start, item count]. */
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

  it('does not change changes marked as typed (input rule), set from outside, pasted or restored by undo', () => {
    // The real input rule, undo and setContent are run through TipTap below; paste and drop are tagged by ProseMirror's
    // view (no DOM here), so only the tag is tested.
    const state = at(stateOf(ol(1, 'a', 'b', 'c'), p(), p('x')), 'x')
    expect(lists(run(state, toggle, ['inputRule', true]))).toEqual([[1, 3], [1, 1]])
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

  it('does not count a task list („Abhakliste“, team meetings) as a numbered list', () => {
    const tasks = getSchema([StarterKit, TaskList, TaskItem.configure({ nested: false })])
    const taskList = { type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: true }, content: [p('t1')] }, { type: 'taskItem', content: [p('t2')] }] }
    let state = EditorState.create({
      schema: tasks, plugins: [continueNumberingPlugin()],
      doc: tasks.nodeFromJSON({ type: 'doc', content: [ol(1, 'a', 'b'), p(), taskList, p(), p('x')] }),
    })
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, state.doc.content.size - 2)))
    const next = run(state, wrapInList(tasks.nodes.orderedList!))
    expect(lists(next)).toEqual([[1, 2], [3, 1]])
    // Saved with its task list and shown again: 1, 2, the boxes, then 3.
    expect(richTextToPlain(sanitizeRichText(htmlOf(next.doc), { taskList: true })).split('\n').filter(line => !line.startsWith('☐') && !line.startsWith('☒') && line))
      .toEqual(['1. a', '2. b', '3. x'])
  })

  it('continues when a bullet list becomes a numbered one', () => {
    const state = stateOf(ol(1, 'a', 'b'), p(), ul('c', 'd'))
    const pos = state.doc.child(0).nodeSize + state.doc.child(1).nodeSize
    const next = state.apply(state.tr.setNodeMarkup(pos, schema.nodes.orderedList))
    expect(lists(next)).toEqual([[1, 2], [3, 2]])
  })
  const brOnly = li({ type: 'paragraph', content: [{ type: 'hardBreak' }] })
  /** The document as HTML the way the editor writes it (TipTap's getHTML needs a DOM). */
  const htmlOf = (node: PmNode): string => {
    if (node.isText) return node.text!.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    const inner: string[] = []
    node.forEach(child => inner.push(htmlOf(child)))
    const html = inner.join('')
    switch (node.type.name) {
      case 'paragraph': return `<p>${html}</p>`
      case 'hardBreak': return '<br>'
      case 'listItem': return `<li>${html}</li>`
      case 'bulletList': return `<ul>${html}</ul>`
      case 'taskList': return `<ul data-type="taskList">${html}</ul>`
      case 'taskItem': return `<li data-type="taskItem" data-checked="${node.attrs.checked}">${html}</li>`
      case 'orderedList': return node.attrs.start === 1 ? `<ol>${html}</ol>` : `<ol start="${node.attrs.start}">${html}</ol>`
      default: return html
    }
  }
  /** The numbered lines as saved and shown again (reload, views, print): [number, text]. */
  const savedNumbers = (state: EditorState) => richTextToPlain(sanitizeRichText(htmlOf(state.doc))).split('\n')
    .map(line => /^(\d+)\. (.*)$/.exec(line)).filter(match => match !== null).map(match => [Number(match[1]), match[2]])

  it('counts only the items saving keeps: an empty or blank item does not count, one of only a line break does', () => {
    const state = at(stateOf(ol(1, 'a', li(p()), li(p('   ')), brOnly, 'c'), p(), p('x')), 'x')
    const next = run(state, toggle)
    expect(lists(next)).toEqual([[1, 5], [4, 1]])
    // Saved, reloaded and printed, the numbers go on without a gap.
    expect(savedNumbers(next)).toEqual([[1, 'a'], [2, ''], [3, 'c'], [4, 'x']])
  })

  it('skips a numbered list that saving drops (only empty items)', () => {
    const state = at(stateOf(ol(1, 'a', 'b'), p(), ol(1, li(p())), p(), p('x')), 'x')
    const next = run(state, toggle)
    expect(lists(next)).toEqual([[1, 2], [1, 1], [3, 1]])
    expect(savedNumbers(next)).toEqual([[1, 'a'], [2, 'b'], [3, 'x']])
  })

  it('counts an item whose text is only in a nested list', () => {
    const state = at(stateOf(ol(1, 'a', li(p(), ol(1, 'n'))), p(), p('x')), 'x')
    const next = run(state, toggle)
    expect(lists(next)).toEqual([[1, 2], [1, 1], [3, 1]])
    expect(savedNumbers(next).at(-1)).toEqual([3, 'x'])
  })

  describe('in a TipTap editor (its real input rules, undo and setContent)', () => {
    /** A headless editor (no DOM); its plugins (input rules, history, ours) are attached as mounting would. */
    const editorWith = (...blocks: object[]) => {
      const editor = new Editor({ extensions: [StarterKit, ContinueNumbering], content: { type: 'doc', content: blocks } })
      editor.view.updateState(editor.state.reconfigure({ plugins: editor.extensionManager.plugins }))
      return editor
    }
    /** Waits for TipTap's simulated typing (input rules run in a timeout). */
    const tick = () => new Promise(resolve => setTimeout(resolve, 0))

    it('keeps a number typed at the start of a line („1. “ restarts, „4. “ is 4); the button continues', async () => {
      for (const [typed, expected] of [['1. ', [[1, 3], [1, 1]]], ['4. ', [[1, 3], [4, 1]]], ['2. ', [[1, 3], [2, 1]]]] as const) {
        const editor = editorWith(ol(1, 'a', 'b', 'c'), p(), p())
        editor.commands.setTextSelection(editor.state.doc.content.size - 1)
        // Typed text as TipTap simulates it (the same input-rule run as for keyboard input).
        editor.commands.insertContent({ type: 'text', text: typed }, { applyInputRules: true })
        await tick()
        expect(lists(editor.state)).toEqual(expected)
        editor.destroy()
      }
      const editor = editorWith(ol(1, 'a', 'b', 'c'), p(), p())
      editor.commands.setTextSelection(editor.state.doc.content.size - 1)
      editor.commands.toggleOrderedList()
      expect(lists(editor.state)).toEqual([[1, 3], [4, 1]])
      editor.destroy()
    })

    it('undoes the continued number with the list in one step and redoes both', () => {
      const editor = editorWith(ol(1, 'a', 'b', 'c'), p(), p('x'))
      editor.commands.setTextSelection(editor.state.doc.content.size - 1)
      editor.commands.toggleOrderedList()
      expect(lists(editor.state)).toEqual([[1, 3], [4, 1]])
      editor.commands.undo()
      expect(lists(editor.state)).toEqual([[1, 3]])
      editor.commands.redo()
      expect(lists(editor.state)).toEqual([[1, 3], [4, 1]])
      editor.destroy()
    })

    it('leaves content set from outside (loading an answer) as it is', () => {
      const editor = editorWith(p('leer'))
      editor.commands.setContent({ type: 'doc', content: [ol(1, 'a', 'b'), p(), ol(1, 'neu')] })
      expect(lists(editor.state)).toEqual([[1, 2], [1, 1]])
      editor.destroy()
    })
  })
})
