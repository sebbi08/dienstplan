import { mergeAttributes, Node, wrappingInputRule } from '@tiptap/core'
import type { Node as PmNode } from '@tiptap/pm/model'

/**
 * The „Abhakliste“ of the free-text editor (team meetings only, app/components/forms/RichTextInput.vue): a task list
 * and its items as TipTap nodes — our own, the same HTML and behaviour as TipTap's TaskList / TaskItem (flat, i.e.
 * `nested: false`), because that package is not a direct dependency of the app (only nested under the starter kit in
 * the lock file, so it may be missing at the top level).
 *
 * HTML: `<ul data-type="taskList"><li data-checked="true|false" data-type="taskItem"><label><input type="checkbox">
 * <span></span></label><div><p>…</p></div></li></ul>`; parsed back from `ul[data-type="taskList"]` and
 * `li[data-type="taskItem"]` (`data-checked` "" or "true" ticks it). An item holds paragraphs only. „[ ] “ / „[x] “ at
 * the start of a line makes an open / ticked item; Enter splits the item (in an empty one it ends the list),
 * Umschalt+Tab lifts it, Backspace/Delete come with the starter kit's list keymap (it knows taskItem/taskList).
 * Clicking the box toggles `checked` with a transaction (with undo); a read-only editor keeps the box as it is.
 */

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    taskList: {
      /** Turns the selected lines into a task list or back. */
      toggleTaskList: () => ReturnType
    }
  }
}

/** „[ ] “, „[x] “ (or „[] “) at the start of a line. */
export const TASK_ITEM_INPUT = /^\s*(\[([( |x])?\])\s$/

const VISUALLY_HIDDEN = 'position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0'

export const TaskList = Node.create({
  name: 'taskList',
  group: 'block list',
  content: 'taskItem+',
  parseHTML: () => [{ tag: 'ul[data-type="taskList"]', priority: 51 }],
  renderHTML: ({ HTMLAttributes }) => ['ul', mergeAttributes(HTMLAttributes, { 'data-type': 'taskList' }), 0],
  addCommands() {
    return { toggleTaskList: () => ({ commands }) => commands.toggleList(this.name, 'taskItem') }
  },
  addKeyboardShortcuts() {
    return { 'Mod-Shift-9': () => this.editor.commands.toggleTaskList() }
  },
})

export interface TaskItemOptions {
  /** The box's name for screen readers. */
  checkboxLabel: (node: PmNode, checked: boolean) => string
}

export const TaskItem = Node.create<TaskItemOptions>({
  name: 'taskItem',
  content: 'paragraph+',
  defining: true,
  addOptions: () => ({ checkboxLabel: (node, checked) => `${checked ? '☒' : '☐'} ${node.textContent}` }),
  addAttributes: () => ({
    checked: {
      default: false,
      keepOnSplit: false,
      parseHTML: (element: HTMLElement) => {
        const value = element.getAttribute('data-checked')
        return value === '' || value === 'true'
      },
      renderHTML: (attributes: { checked?: boolean }) => ({ 'data-checked': attributes.checked }),
    },
  }),
  parseHTML: () => [{
    tag: 'li[data-type="taskItem"]',
    priority: 51,
    contentElement: (element: HTMLElement) => element.querySelector('div') ?? element,
  }],
  renderHTML: ({ node, HTMLAttributes }) => [
    'li', mergeAttributes(HTMLAttributes, { 'data-type': 'taskItem' }),
    ['label', ['input', { type: 'checkbox', checked: node.attrs.checked ? 'checked' : null }], ['span']],
    ['div', 0],
  ],
  addKeyboardShortcuts() {
    return {
      'Enter': () => this.editor.commands.splitListItem(this.name),
      'Shift-Tab': () => this.editor.commands.liftListItem(this.name),
    }
  },
  addInputRules() {
    return [wrappingInputRule({
      find: TASK_ITEM_INPUT,
      type: this.type,
      getAttributes: match => ({ checked: match[match.length - 1] === 'x' }),
    })]
  },
  addNodeView() {
    return ({ node, HTMLAttributes, getPos, editor }) => {
      const item = document.createElement('li')
      const wrapper = document.createElement('label')
      const checkbox = document.createElement('input')
      const label = document.createElement('span')
      const content = document.createElement('div')
      label.style.cssText = VISUALLY_HIDDEN
      wrapper.contentEditable = 'false'
      checkbox.type = 'checkbox'
      const show = (current: PmNode) => {
        const checked = current.attrs.checked === true
        item.dataset.checked = String(checked)
        checkbox.checked = checked
        const name = this.options.checkboxLabel(current, checked)
        checkbox.setAttribute('aria-label', name)
        label.textContent = name
      }
      // Clicking the box must not move the text cursor there.
      checkbox.addEventListener('mousedown', event => event.preventDefault())
      checkbox.addEventListener('change', () => {
        const checked = checkbox.checked
        if (!editor.isEditable || typeof getPos !== 'function') {
          checkbox.checked = !checked
          return
        }
        editor.chain().focus(undefined, { scrollIntoView: false }).command(({ tr }) => {
          const position = getPos()
          if (typeof position !== 'number') return false
          const current = tr.doc.nodeAt(position)
          tr.setNodeMarkup(position, undefined, { ...current?.attrs, checked })
          return true
        }).run()
      })
      for (const [key, value] of Object.entries(HTMLAttributes)) {
        if (key !== 'data-checked' && value !== null && value !== undefined) item.setAttribute(key, String(value))
      }
      wrapper.append(checkbox, label)
      item.append(wrapper, content)
      show(node)
      return {
        dom: item,
        contentDOM: content,
        update: (updated: PmNode) => {
          if (updated.type !== this.type) return false
          show(updated)
          return true
        },
      }
    }
  },
})
