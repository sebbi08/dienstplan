import { describe, expect, it } from 'vitest'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import type { JSONContent } from '@tiptap/core'
import { TaskItem, TaskList } from '../../app/utils/richTextTaskList'

/** A headless editor (no DOM) with the „Abhakliste“; its plugins are attached as mounting would. */
function editorWith(...content: JSONContent[]) {
  const editor = new Editor({ extensions: [StarterKit, TaskList, TaskItem], content: { type: 'doc', content } })
  editor.view.updateState(editor.state.reconfigure({ plugins: editor.extensionManager.plugins }))
  return editor
}
const p = (text = ''): JSONContent => ({ type: 'paragraph', content: text ? [{ type: 'text', text }] : [] })
/** The task items of the document as [checked, text]. */
const items = (editor: Editor) => {
  const result: [boolean, string][] = []
  editor.state.doc.descendants((node) => {
    if (node.type.name === 'taskItem') result.push([node.attrs.checked, node.textContent])
    return true
  })
  return result
}
/** Waits for TipTap's simulated typing (input rules run in a timeout). */
const tick = () => new Promise(resolve => setTimeout(resolve, 0))

describe('TaskList / TaskItem (our own „Abhakliste“ nodes)', () => {
  it('„[ ] “ and „[x] “ at the start of a line make an open and a ticked item', async () => {
    for (const [typed, checked] of [['[ ] ', false], ['[x] ', true], ['[] ', false]] as const) {
      const editor = editorWith(p())
      editor.commands.setTextSelection(1)
      editor.commands.insertContent({ type: 'text', text: typed }, { applyInputRules: true })
      await tick()
      editor.commands.insertContent({ type: 'text', text: 'Fenster' })
      expect(editor.state.doc.child(0).type.name).toBe('taskList')
      expect(items(editor)).toEqual([[checked, 'Fenster']])
      editor.destroy()
    }
  })

  it('the button (toggleTaskList) turns lines into a task list and back; Enter makes a new open item', () => {
    const editor = editorWith(p('eins'))
    editor.commands.setTextSelection(4)
    expect(editor.commands.toggleTaskList()).toBe(true)
    expect(items(editor)).toEqual([[false, 'eins']])
    editor.commands.command(({ tr }) => {
      tr.setNodeMarkup(1, undefined, { checked: true })
      return true
    })
    editor.commands.setTextSelection(editor.state.doc.child(0).nodeSize - 3)
    expect(editor.commands.splitListItem('taskItem')).toBe(true)
    editor.commands.insertContent({ type: 'text', text: 'zwei' })
    // The new item does not take over the tick (keepOnSplit: false).
    expect(items(editor)).toEqual([[true, 'eins'], [false, 'zwei']])
    editor.commands.toggleTaskList()
    expect(items(editor)).toEqual([[true, 'eins']])
    editor.destroy()
  })

  it('an item holds paragraphs only (flat) and ticks are undone with Rückgängig', () => {
    const editor = editorWith({ type: 'taskList', content: [{ type: 'taskItem', content: [p('a'), p('b')] }] })
    expect(editor.schema.nodes.taskItem!.spec.content).toBe('paragraph+')
    expect(editor.schema.nodes.taskList!.spec.group).toBe('block list')
    editor.commands.command(({ tr }) => {
      tr.setNodeMarkup(1, undefined, { checked: true })
      return true
    })
    expect(items(editor)).toEqual([[true, 'ab']])
    editor.commands.undo()
    expect(items(editor)).toEqual([[false, 'ab']])
    editor.destroy()
  })

  it('writes and reads the same HTML as the TipTap task list (what the sanitizer keeps)', () => {
    const editor = editorWith(p())
    const item = editor.schema.nodes.taskItem!.create({ checked: true }, editor.schema.nodes.paragraph!.create())
    const spec = editor.schema.nodes.taskItem!.spec.toDOM!(item) as unknown[]
    expect(spec[0]).toBe('li')
    expect(spec[1]).toEqual({ 'data-checked': true, 'data-type': 'taskItem' })
    expect(spec.slice(2)).toEqual([['label', ['input', { type: 'checkbox', checked: 'checked' }], ['span']], ['div', 0]])
    const list = editor.schema.nodes.taskList!.spec.toDOM!(editor.schema.nodes.taskList!.create(null, item)) as unknown[]
    expect(list).toEqual(['ul', { 'data-type': 'taskList' }, 0])
    const rules = editor.schema.nodes.taskItem!.spec.parseDOM!
    expect(rules[0]!.tag).toBe('li[data-type="taskItem"]')
    expect(editor.schema.nodes.taskList!.spec.parseDOM![0]!.tag).toBe('ul[data-type="taskList"]')
    editor.destroy()
  })
})
