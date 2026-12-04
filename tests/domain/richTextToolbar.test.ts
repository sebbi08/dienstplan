import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { focusLeaves, RICH_TEXT_TOOLBAR_HIDE_MS, richTextToolbarClass } from '../../app/utils/richTextToolbar'

const field = readFileSync(join(process.cwd(), 'app', 'components', 'forms', 'RichTextInput.vue'), 'utf8')

describe('the formatting bar of a free text („Freitext-Formatierung“)', () => {
  it('shows on screens below 1024 px only at the field being typed in, under its text; from 1024 px always on top', () => {
    const idle = richTextToolbarClass(false)
    const typing = richTextToolbarClass(true)
    expect(idle.split(' ')).toContain('max-lg:hidden')
    expect(typing.split(' ')).not.toContain('max-lg:hidden')
    // Under the text while typing: the field and the caret never move when it appears, only what is below the field.
    expect(typing.split(' ')).toEqual(expect.arrayContaining(['max-lg:order-last', 'max-lg:border-t', 'max-lg:border-b-0']))
    // Nothing of this from 1024 px on: there the bar stays as it was (every class is limited to max-lg).
    for (const name of [...idle.split(' '), ...typing.split(' ')].filter(Boolean)) expect(name.startsWith('max-lg:')).toBe(true)
  })

  it('stays while the focus moves within the field (to a button of the bar), goes when it leaves', () => {
    const inside = { id: 'button' }
    const root = { contains: (node: unknown) => node === inside }
    expect(focusLeaves(root, inside)).toBe(false)
    expect(focusLeaves(root, { id: 'other field' })).toBe(true)
    // A tap on nothing focusable: the focus goes nowhere.
    expect(focusLeaves(root, null)).toBe(true)
    expect(focusLeaves(null, inside)).toBe(true)
    // Hidden a moment later, so a tap that moved the focus lands before the page below shifts up.
    expect(RICH_TEXT_TOOLBAR_HIDE_MS).toBeGreaterThanOrEqual(150)
  })

  it('is wired into the editor: tracks the focus, keeps it on a tap on the bar, the Abhakliste button stays', () => {
    expect(field).toContain('@focusin="onFocusIn"')
    expect(field).toContain('@focusout="onFocusOut"')
    expect(field).toContain('richTextToolbarClass(focused)')
    expect(field).toContain('@mousedown.prevent')
    expect(field).toContain("kind: 'taskList'")
  })
})
