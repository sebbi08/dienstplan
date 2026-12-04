import { describe, expect, it } from 'vitest'
import {
  isRichText, richTextFromAnswer, richTextHtml, richTextInlineHtml, richTextLength, richTextToPlain, sameTextAnswer,
  sanitizeRichText, textAnswerLength,
} from '../../shared/domain/richText'
import { answerDiff } from '../../shared/domain/formHistory'

/** „Abhakliste“ (team meetings only): the canonical stored form. */
const TASKS = '<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>Fenster <strong>putzen</strong></p></li><li data-type="taskItem" data-checked="false"><p>Elternbrief</p></li></ul>'
/** What the editor (TipTap TaskList/TaskItem) writes. */
const EDITOR = '<ul data-type="taskList"><li data-checked="true" data-type="taskItem"><label><input type="checkbox" checked="checked"><span></span></label><div><p>Fenster <strong>putzen</strong></p></div></li><li data-checked="false" data-type="taskItem"><label><input type="checkbox"><span></span></label><div><p>Elternbrief</p></div></li></ul>'

describe('task lists in the sanitizer', () => {
  it('keeps them canonically with the option (team meeting answers)', () => {
    expect(sanitizeRichText(EDITOR, { taskList: true })).toBe(TASKS)
    expect(sanitizeRichText(TASKS, { taskList: true })).toBe(TASKS)
    expect(isRichText(TASKS)).toBe(true)
    // data-checked="" counts as ticked (as in TipTap), anything else as open.
    expect(sanitizeRichText('<ul data-type="taskList"><li data-checked><p>a</p></li><li data-checked="ja"><p>b</p></li><li><p>c</p></li></ul>', { taskList: true }))
      .toBe('<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>a</p></li><li data-type="taskItem" data-checked="false"><p>b</p></li><li data-type="taskItem" data-checked="false"><p>c</p></li></ul>')
  })

  it('turns them into a bullet list without the option (every other field): text stays, boxes go', () => {
    expect(sanitizeRichText(EDITOR)).toBe('<ul><li><p>Fenster <strong>putzen</strong></p></li><li><p>Elternbrief</p></li></ul>')
    expect(sanitizeRichText(TASKS, { taskList: false })).toBe('<ul><li><p>Fenster <strong>putzen</strong></p></li><li><p>Elternbrief</p></li></ul>')
  })

  it('keeps only data-type and data-checked with fixed values, drops everything else', () => {
    const evil = '<ul data-type="taskList" onclick="x()" class="a" data-x="1"><li data-type="taskItem" data-checked="true" onmouseover="alert(1)" style="x"><p title="t">a</p></li></ul>'
    expect(sanitizeRichText(evil, { taskList: true })).toBe('<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>a</p></li></ul>')
    // Other data-type values are plain lists; data-checked outside a task list goes.
    expect(sanitizeRichText('<ul data-type="tasklist"><li data-checked="true">a</li></ul>', { taskList: true })).toBe('<ul><li><p>a</p></li></ul>')
    expect(sanitizeRichText('<ol data-type="taskList"><li data-checked="true">a</li></ol>', { taskList: true })).toBe('<ol><li><p>a</p></li></ol>')
    expect(sanitizeRichText('<ul data-type="taskList"><li data-checked="true"><p>a</p><script>alert(1)</script></li></ul>', { taskList: true }))
      .toBe('<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>a</p></li></ul>')
  })

  it('keeps a task list under a bullet item (the editor can make one), not inside a task item; empty items go', () => {
    // „[ ] “ in the second paragraph of a bullet item: what the editor shows is what is stored, ticks included.
    const nested = '<ul><li><p>a</p><ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>b</p></li></ul></li></ul>'
    expect(sanitizeRichText(nested, { taskList: true })).toBe(nested)
    expect(sanitizeRichText(nested)).toBe('<ul><li><p>a</p><ul><li><p>b</p></li></ul></li></ul>')
    expect(richTextToPlain(nested)).toBe('• a\n  ☒ b')
    // A task item holds only paragraphs (as in the editor): a task list in it is a bullet list.
    expect(sanitizeRichText('<ul data-type="taskList"><li data-checked="true"><p>a</p><ul data-type="taskList"><li data-checked="true"><p>b</p></li></ul></li></ul>', { taskList: true }))
      .toBe('<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>a</p><ul><li><p>b</p></li></ul></li></ul>')
    // Several paragraphs in one task item stay together (shown stacked next to the box).
    const twoBlocks = '<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>Punkt eins</p><p>zwei</p></li></ul>'
    expect(sanitizeRichText(twoBlocks, { taskList: true })).toBe(twoBlocks)
    expect(richTextToPlain(twoBlocks)).toBe('☐ Punkt eins\n  zwei')
    expect(sanitizeRichText('<ul data-type="taskList"><li data-checked="true"><p></p></li><li data-checked="false"><p>b</p></li></ul>', { taskList: true }))
      .toBe('<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>b</p></li></ul>')
    expect(sanitizeRichText('<ul data-type="taskList">lose<li data-checked="true">x</li></ul>', { taskList: true }))
      .toBe('<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>lose</p></li><li data-type="taskItem" data-checked="true"><p>x</p></li></ul>')
  })

  it('is idempotent', () => {
    for (const input of [EDITOR, TASKS, '<ul data-type="taskList"><li data-checked="true">a<ul data-type="taskList"><li>b</li></ul></li></ul>']) {
      const once = sanitizeRichText(input, { taskList: true })
      expect(sanitizeRichText(once, { taskList: true })).toBe(once)
      const plain = sanitizeRichText(input)
      expect(sanitizeRichText(plain)).toBe(plain)
    }
  })
})

describe('task lists when shown, counted and compared', () => {
  it('shows a stored task list as it is (views, print) and as ☐ / ☒ in plain text and fixed boxes', () => {
    expect(richTextHtml(TASKS)).toBe(TASKS)
    expect(richTextFromAnswer(TASKS)).toBe(TASKS)
    expect(richTextToPlain(TASKS)).toBe('☒ Fenster putzen\n☐ Elternbrief')
    expect(richTextInlineHtml(TASKS)).toBe('☒ Fenster <strong>putzen</strong><br>☐ Elternbrief')
  })

  it('counts like a bullet list (the boxes are no characters)', () => {
    expect(richTextLength(TASKS)).toBe('Fenster putzen\nElternbrief'.length)
    expect(textAnswerLength(TASKS)).toBe(richTextLength(sanitizeRichText(TASKS)))
  })

  it('sees a changed tick as a change, also in Verlauf / Vergleichen', () => {
    const ticked = TASKS.replace('data-checked="false"', 'data-checked="true"')
    expect(sameTextAnswer(TASKS, ticked)).toBe(false)
    expect(sameTextAnswer(EDITOR, TASKS)).toBe(true)
    const item = { kind: 'text', id: 't', question: 'Aufgaben' } as const
    const diff = answerDiff(item as never, TASKS, ticked)
    expect(diff.status).toBe('changed')
    const segments = diff.status === 'same' || diff.detail.kind !== 'text' ? [] : diff.detail.segments
    expect(segments.filter(segment => segment.op === 'del').map(segment => segment.text).join('')).toContain('☐')
    expect(segments.filter(segment => segment.op === 'add').map(segment => segment.text).join('')).toContain('☒')
  })
})
