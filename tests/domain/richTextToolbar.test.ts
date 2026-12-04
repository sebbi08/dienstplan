import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  focusLeaves, RICH_TEXT_TOOLBAR_HIDE_MS, RICH_TEXT_TOOLBAR_PHONE_CLASS, RICH_TEXT_TOOLBAR_TOP_CLASS, richTextScrollBottom, showsPhoneToolbar,
} from '../../app/utils/richTextToolbar'

const field = readFileSync(join(process.cwd(), 'app', 'components', 'forms', 'RichTextInput.vue'), 'utf8')
const classes = (value: string) => value.split(/\s+/).filter(Boolean)

describe('the formatting bar of a free text („Freitext-Formatierung“)', () => {
  it('stays on top of every field from 1024 px; below it a bar shows only at the field being typed in', () => {
    expect(classes(RICH_TEXT_TOOLBAR_TOP_CLASS)).toEqual(['max-lg:hidden'])
    expect(classes(RICH_TEXT_TOOLBAR_PHONE_CLASS)).toContain('lg:hidden')
    expect(showsPhoneToolbar(false)).toBe(false)
    expect(showsPhoneToolbar(true)).toBe(true)
  })

  it('keeps the phone\'s bar in reach in a long text: sticky at the bottom of the screen, above the form\'s „Speichern“ bar', () => {
    expect(classes(RICH_TEXT_TOOLBAR_PHONE_CLASS)).toEqual(expect.arrayContaining(['sticky', 'bottom-[var(--form-actions-height,0px)]', 'z-10']))
    // FormPanel tells the height of its sticky bar.
    const panel = readFileSync(join(process.cwd(), 'app', 'components', 'forms', 'FormPanel.vue'), 'utf8')
    expect(panel).toContain('--form-actions-height')
  })

  it('scrolls the line being typed above the sticky bar and the „Speichern“ bar, never behind them', () => {
    // Below 1024 px: the phone bar (about 48 px) plus the form's bar plus a little air.
    expect(richTextScrollBottom(390, 57)).toBe(57 + 48 + 16)
    expect(richTextScrollBottom(1023, 0)).toBe(48 + 16)
    // From 1024 px the bar is on top: ProseMirror's own small margin.
    expect(richTextScrollBottom(1024, 57)).toBe(5)
    expect(richTextScrollBottom(390, Number.NaN)).toBe(48 + 16)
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

  it('puts the phone\'s bar after the text in the page order; a tap on a bar keeps the focus; the Abhakliste stays (smoke checks)', () => {
    const editorEnd = field.indexOf('</UEditor>')
    const phoneBar = field.indexOf('RICH_TEXT_TOOLBAR_PHONE_CLASS] }')
    expect(editorEnd).toBeGreaterThan(0)
    expect(phoneBar).toBeGreaterThan(editorEnd)
    expect(field.match(/@mousedown\.prevent/g)).toHaveLength(2)
    expect(field).toContain("kind: 'taskList'")
  })
})
