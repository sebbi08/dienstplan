import { describe, expect, it } from 'vitest'
import {
  annotateTools, arrowDirection, clampMove, createPdfjsL10n, createTapTracker, EDGE_SCROLL, edgeScroll, editorModeFor, FONT_SIZES, gripSide, GRIP_SIZE, HOLD, holdStepPoints, isEditorLayer,
  isEditorManager, isMoveManager, isTypingTarget, tolerant, fontSizeName, MARK_LINES, nextEditorState, nextTextSize, nextZoom, nudgeDelta, pdfjsTexts,
  PICTURE_MIN_POINTS, revealScroll, scaledBox, selectionKind, shouldRefit, stampSize, strokeBounds, TAP_SLOP, TEXT_SIZES, textBoxLines, textBoxText, textChanged, ZOOMS,
} from '../../app/utils/pdfAnnotate'

const MODES = { NONE: 0, FREETEXT: 3, STAMP: 13 }

describe('filling any PDF: the tools of the fill view', () => {
  it('offers „Felder“ only for a PDF with form fields, the other tools always', () => {
    expect(annotateTools(true)).toEqual(['fields', 'select', 'text', 'check', 'cross', 'signature'])
    expect(annotateTools(false)).toEqual(['select', 'text', 'check', 'cross', 'signature'])
  })

  it('maps each tool to a pdf.js editor mode (fields: none; text: FreeText; pictures and choosing: stamp)', () => {
    expect(editorModeFor('fields', MODES)).toBe(0)
    expect(editorModeFor('text', MODES)).toBe(3)
    for (const tool of ['select', 'check', 'cross', 'signature'] as const) expect(editorModeFor(tool, MODES)).toBe(13)
  })

  it('names the nearest font size of a text box', () => {
    expect(fontSizeName(8)).toBe('small')
    expect(fontSizeName(10)).toBe('normal')
    expect(fontSizeName(11)).toBe('normal')
    expect(fontSizeName(14)).toBe('large')
    expect(fontSizeName(40)).toBe('large')
    expect(fontSizeName(2)).toBe('small')
  })

  it('steps the zoom from any value to the next step, and stops at the ends', () => {
    expect(nextZoom(1, 1)).toBe(1.25)
    expect(nextZoom(1, -1)).toBe(0.75)
    expect(nextZoom(1.1, 1)).toBe(1.25)
    expect(nextZoom(1.1, -1)).toBe(1)
    expect(nextZoom(1.249, 1)).toBe(1.5)
    expect(nextZoom(ZOOMS[ZOOMS.length - 1]!, 1)).toBe(3)
    expect(nextZoom(0.5, -1)).toBe(0.5)
    expect(nextZoom(0.2, 1)).toBe(0.5)
  })

  it('sizes a picture on the page within its box, keeping its proportions (shares of the page)', () => {
    const page = { width: 595, height: 842 }
    // A square tick of 96 px as 14 pt.
    expect(stampSize({ width: 96, height: 96 }, page, { width: 14, height: 14 })).toEqual({ width: 14 / 595, height: 14 / 842 })
    // A wide signature: limited by the width.
    const wide = stampSize({ width: 1000, height: 250 }, page, { width: 170, height: 60 })
    expect(wide.width * page.width).toBeCloseTo(170)
    expect(wide.height * page.height).toBeCloseTo(42.5)
    // A tall one: limited by the height.
    const tall = stampSize({ width: 300, height: 300 }, page, { width: 170, height: 60 })
    expect(tall.width * page.width).toBeCloseTo(60)
    expect(tall.height * page.height).toBeCloseTo(60)
  })

  it('finds the area of the drawn signature with a margin, inside the pad', () => {
    expect(strokeBounds([], 10, { width: 600, height: 200 })).toBeNull()
    expect(strokeBounds([[]], 10, { width: 600, height: 200 })).toBeNull()
    expect(strokeBounds([[{ x: 50, y: 40 }, { x: 120, y: 90 }], [{ x: 200, y: 60 }]], 10, { width: 600, height: 200 }))
      .toEqual({ x: 40, y: 30, width: 170, height: 70 })
    // At the edge: clamped to the pad.
    expect(strokeBounds([[{ x: 2, y: 195 }, { x: 598, y: 3 }]], 10, { width: 600, height: 200 }))
      .toEqual({ x: 0, y: 0, width: 600, height: 200 })
    // A single dot still has a size.
    expect(strokeBounds([[{ x: 0, y: 0 }]], 0, { width: 600, height: 200 })).toEqual({ x: 0, y: 0, width: 1, height: 1 })
  })

  it('draws the tick as one line and the cross as two, inside the square', () => {
    expect(MARK_LINES.check).toHaveLength(1)
    expect(MARK_LINES.cross).toHaveLength(2)
    for (const point of [...MARK_LINES.check.flat(), ...MARK_LINES.cross.flat()]) {
      expect(Math.min(...point)).toBeGreaterThanOrEqual(0)
      expect(Math.max(...point)).toBeLessThanOrEqual(1)
    }
  })

  it('places a mark only for a tap with one finger on the free page, not when pinching, dragging or scrolling', () => {
    const taps = createTapTracker()
    taps.press(1, { x: 100, y: 100 }, true)
    expect(taps.release(1, { x: 104, y: 103 })).toEqual({ x: 100, y: 100 })
    // Moved too far: a drag.
    taps.press(2, { x: 100, y: 100 }, true)
    expect(taps.release(2, { x: 100, y: 100 + TAP_SLOP + 1 })).toBeNull()
    // Pressed on something added (it gets selected instead).
    taps.press(3, { x: 100, y: 100 }, false)
    expect(taps.release(3, { x: 100, y: 100 })).toBeNull()
    // Pinching: two fingers; neither lifting places anything, and the next tap works again.
    taps.press(4, { x: 100, y: 100 }, true)
    taps.press(5, { x: 200, y: 100 }, true)
    expect(taps.release(5, { x: 220, y: 100 })).toBeNull()
    expect(taps.release(4, { x: 100, y: 100 })).toBeNull()
    taps.press(6, { x: 50, y: 50 }, true)
    expect(taps.release(6, { x: 50, y: 50 })).toEqual({ x: 50, y: 50 })
    // Scrolling: the browser cancels the pointer.
    taps.press(7, { x: 50, y: 50 }, true)
    taps.cancel(7)
    expect(taps.release(7, { x: 50, y: 50 })).toBeNull()
    // One finger of a pinch cancelled, the other lifted: no tap.
    taps.press(8, { x: 50, y: 50 }, true)
    taps.press(9, { x: 90, y: 50 }, true)
    taps.cancel(9)
    expect(taps.release(8, { x: 50, y: 50 })).toBeNull()
    taps.press(10, { x: 10, y: 10 }, true)
    expect(taps.release(10, { x: 10, y: 10 })).toEqual({ x: 10, y: 10 })
  })

  it('checks what pdf.js hands over before the tools use it (another pdf.js version may differ)', () => {
    const fn = () => {}
    expect(isEditorManager({ getLayer: fn, undo: fn, delete: fn, commitOrRemove: fn, updateParams: fn })).toBe(true)
    expect(isEditorManager({ getLayer: fn, undo: fn, delete: fn, commitOrRemove: fn })).toBe(false)
    expect(isEditorManager(null)).toBe(false)
    const layer = { createAndAddNewEditor: fn, pageDimensions: [595, 842], div: {}, viewport: { rotation: 0 } }
    expect(isEditorLayer(layer)).toBe(true)
    expect(isEditorLayer({ ...layer, pageDimensions: undefined })).toBe(false)
    expect(isEditorLayer({ ...layer, createAndAddNewEditor: undefined })).toBe(false)
    expect(isEditorLayer(undefined)).toBe(false)
  })

  it('answers unknown calls on the translations quietly, and is no promise', async () => {
    const l10n = tolerant({ getLanguage: () => 'de' }) as Record<string, unknown> & { getLanguage: () => string }
    expect(l10n.getLanguage()).toBe('de')
    await expect((l10n.somethingNew as () => Promise<unknown>)()).resolves.toBeUndefined()
    expect(l10n.then).toBeUndefined()
    expect(await Promise.resolve(l10n)).toBe(l10n)
    expect(typeof (createPdfjsL10n() as unknown as Record<string, unknown>).newerMethod).toBe('function')
  })

  it('keeps the bar state from the editor events (pdf.js sends only what changed)', () => {
    let state = { canUndo: false, hasSelection: false }
    state = nextEditorState(state, { hasSomethingToUndo: true })
    expect(state).toEqual({ canUndo: true, hasSelection: false })
    state = nextEditorState(state, { hasSelectedEditor: true })
    expect(state).toEqual({ canUndo: true, hasSelection: true })
    state = nextEditorState(state, {})
    expect(state).toEqual({ canUndo: true, hasSelection: true })
    state = nextEditorState(state, { hasSomethingToUndo: false, hasSelectedEditor: false })
    expect(state).toEqual({ canUndo: false, hasSelection: false })
  })

  it('fits the pages again only when the view got wider or narrower, never while typing (the keyboard stays open)', () => {
    // The on-screen keyboard (or a browser bar) changes only the height: no refit, which would end the text box.
    expect(shouldRefit({ width: 800, fittedWidth: 800, typing: false })).toBe(false)
    expect(shouldRefit({ width: 800.4, fittedWidth: 800, typing: false })).toBe(false)
    // A turned tablet, a resized window, a scroll bar that came or went: fitted again.
    expect(shouldRefit({ width: 1280, fittedWidth: 800, typing: false })).toBe(true)
    expect(shouldRefit({ width: 785, fittedWidth: 800, typing: false })).toBe(true)
    expect(shouldRefit({ width: 800, fittedWidth: null, typing: false })).toBe(true)
    // While a text box or a field is typed in nothing is refitted (fitted at the next resize after typing).
    expect(shouldRefit({ width: 1280, fittedWidth: 800, typing: true })).toBe(false)
    expect(shouldRefit({ width: 800, fittedWidth: null, typing: true })).toBe(false)
  })

  it('counts text boxes and form fields as typing, not the page or a picture', () => {
    expect(isTypingTarget({ isContentEditable: true, tagName: 'DIV' })).toBe(true)
    for (const tagName of ['INPUT', 'TEXTAREA', 'SELECT']) expect(isTypingTarget({ isContentEditable: false, tagName }), tagName).toBe(true)
    expect(isTypingTarget({ isContentEditable: false, tagName: 'DIV' })).toBe(false)
    expect(isTypingTarget(null)).toBe(false)
  })

  it('gives pdf.js German labels for what the fill view shows', async () => {
    expect(pdfjsTexts('pdfjs-editor-remove-stamp-button')).toEqual({ 'title': 'Löschen', 'aria-label': 'Löschen' })
    expect(pdfjsTexts('pdfjs-editor-remove-freetext-button')).toEqual({ 'title': 'Löschen', 'aria-label': 'Löschen' })
    expect(pdfjsTexts('pdfjs-editor-resizer-top-left')).toEqual({ 'aria-label': 'Größe ändern' })
    expect(pdfjsTexts('pdfjs-free-text2')).toEqual({ 'aria-label': 'Text', 'default-content': 'Text eingeben …' })
    expect(pdfjsTexts('pdfjs-page-landmark', { page: 3 })).toEqual({ 'aria-label': 'Seite 3' })
    expect(pdfjsTexts('pdfjs-editor-alt-text-button')).toBeNull()
    const l10n = createPdfjsL10n()
    expect(l10n.getLanguage()).toBe('de')
    expect(await l10n.get('pdfjs-editor-remove-ink-button')).toBe('Löschen')
    expect(await l10n.get('pdfjs-unknown', null, 'fallback')).toBe('fallback')
    expect(await l10n.get(['pdfjs-editor-resizer-top-left', 'pdfjs-unknown'])).toEqual(['Größe ändern', ''])
  })
})

describe('filling any PDF: moving, resizing and changing what was added', () => {
  const page = { left: 0, top: 0, right: 600, bottom: 800 }

  it('offers its own dragging and the bar only when pdf.js has what they use', () => {
    const fn = () => {}
    const manager = {
      getLayer: fn, undo: fn, delete: fn, commitOrRemove: fn, updateParams: fn, setSelected: fn, getEditor: fn, unselectAll: fn,
      setUpDragSession: fn, dragSelectedEditors: fn, endDragSession: fn, translateSelectedEditors: fn, addCommands: fn, firstSelectedEditor: undefined,
    }
    expect(isMoveManager(manager)).toBe(true)
    const { firstSelectedEditor: _gone, ...noGetter } = manager
    expect(isMoveManager(noGetter)).toBe(false)
    expect(isMoveManager({ ...manager, dragSelectedEditors: undefined })).toBe(false)
    expect(isMoveManager({ ...manager, undo: undefined })).toBe(false)
    expect(isMoveManager(null)).toBe(false)
  })

  it('tells a text box from a picture (tick, cross, signature)', () => {
    expect(selectionKind('freetext')).toBe('text')
    expect(selectionKind('stamp')).toBe('picture')
    expect(selectionKind('signature')).toBe('picture')
    expect(selectionKind('ink')).toBeNull()
    expect(selectionKind(undefined)).toBeNull()
  })

  it('keeps a dragged addition inside its page: it stops at the edge', () => {
    const item = { left: 100, top: 100, right: 150, bottom: 120 }
    expect(clampMove(item, page, 20, -30)).toEqual({ dx: 20, dy: -30 })
    expect(clampMove(item, page, -500, -500)).toEqual({ dx: -100, dy: -100 })
    expect(clampMove(item, page, 1000, 1000)).toEqual({ dx: 450, dy: 680 })
    // At the edge already: no further, back is fine.
    const atEdge = { left: 0, top: 0, right: 50, bottom: 20 }
    expect(clampMove(atEdge, page, -5, -5)).toEqual({ dx: 0, dy: 0 })
    expect(clampMove(atEdge, page, 5, 5)).toEqual({ dx: 5, dy: 5 })
    // Partly outside: brought back inside; larger than the page: does not move on that axis.
    expect(clampMove({ left: -10, top: 0, right: 40, bottom: 20 }, page, 0, 0)).toEqual({ dx: 10, dy: 0 })
    expect(clampMove({ left: -10, top: 0, right: 700, bottom: 20 }, page, 30, 0)).toEqual({ dx: 0, dy: 0 })
  })

  it('follows the pointer again at once after the edge: the target position is clamped, not the step', () => {
    // The drag asks for where the addition should be (pointer minus where it was grabbed) and moves the clamped rest.
    const item = { left: 0, top: 100, right: 50, bottom: 120 }
    const grab = { x: 10, y: 5 }
    const toward = (pointer: { x: number; y: number }) => clampMove(item, page, pointer.x - grab.x - item.left, pointer.y - grab.y - item.top)
    // The pointer went 30 px past the left edge: the addition stays at the edge …
    expect(toward({ x: -20, y: 105 })).toEqual({ dx: 0, dy: 0 })
    // … and is under the pointer again as soon as it is back.
    expect(toward({ x: 25, y: 105 })).toEqual({ dx: 15, dy: 0 })
  })

  it('scrolls the view while dragging near its edge: faster closer to it, not in the middle', () => {
    const view = { left: 0, top: 100, right: 375, bottom: 700 }
    expect(edgeScroll({ x: 200, y: 400 }, view)).toEqual({ dx: 0, dy: 0 })
    expect(edgeScroll({ x: 200, y: 700 - EDGE_SCROLL.zone + 1 }, view).dy).toBeGreaterThan(0)
    expect(edgeScroll({ x: 200, y: 698 }, view).dy).toBeGreaterThan(edgeScroll({ x: 200, y: 670 }, view).dy)
    expect(edgeScroll({ x: 200, y: 800 }, view)).toEqual({ dx: 0, dy: EDGE_SCROLL.max })
    expect(edgeScroll({ x: 2, y: 105 }, view).dx).toBeLessThan(0)
    expect(edgeScroll({ x: -50, y: 50 }, view)).toEqual({ dx: -EDGE_SCROLL.max, dy: -EDGE_SCROLL.max })
    // A view too small for two edge zones does not scroll by itself.
    expect(edgeScroll({ x: 5, y: 105 }, { left: 0, top: 100, right: 60, bottom: 160 })).toEqual({ dx: 0, dy: 0 })
  })

  it('nudges by small steps with the arrows (Shift: larger), the buttons faster while held', () => {
    expect(nudgeDelta('left', 1)).toEqual([-1, 0])
    expect(nudgeDelta('right', 10)).toEqual([10, 0])
    expect(nudgeDelta('up', 1)).toEqual([0, -1])
    expect(nudgeDelta('down', 4)).toEqual([0, 4])
    expect(arrowDirection('ArrowLeft')).toBe('left')
    expect(arrowDirection('ArrowDown')).toBe('down')
    expect(arrowDirection('Enter')).toBeNull()
    expect(holdStepPoints(0)).toBe(1)
    expect(holdStepPoints(HOLD.fasterAfter - 1)).toBe(1)
    expect(holdStepPoints(HOLD.fasterAfter)).toBeGreaterThan(1)
    expect(HOLD.delay).toBeGreaterThan(HOLD.interval)
  })

  it('makes a text larger or smaller step by step from any size, and stops at the ends', () => {
    for (const size of Object.values(FONT_SIZES)) expect(TEXT_SIZES).toContain(size)
    expect(nextTextSize(11, 1)).toBe(12)
    expect(nextTextSize(11, -1)).toBe(10)
    expect(nextTextSize(14, 1)).toBe(15)
    expect(nextTextSize(14, -1)).toBe(13)
    expect(nextTextSize(40, 1)).toBe(40)
    expect(nextTextSize(6, -1)).toBe(6)
    expect(nextTextSize(100, -1)).toBe(40)
  })

  it('makes a picture larger or smaller around its middle, within the page and not too small', () => {
    const a4: [number, number] = [595, 842]
    const box = { x: 0.4, y: 0.5, width: 0.1, height: 0.05 }
    const larger = scaledBox(box, 1.2, 0, a4)
    expect(larger.width).toBeCloseTo(0.12)
    expect(larger.height).toBeCloseTo(0.06)
    expect(larger.x + larger.width / 2).toBeCloseTo(box.x + box.width / 2)
    expect(larger.y + larger.height / 2).toBeCloseTo(box.y + box.height / 2)
    const smaller = scaledBox(box, 1 / 1.2, 0, a4)
    expect(smaller.width / smaller.height).toBeCloseTo(2)
    // Never wider than the page.
    expect(scaledBox({ x: 0, y: 0, width: 0.9, height: 0.1 }, 1.2, 0, a4).width).toBeCloseTo(1)
    // Never smaller than PICTURE_MIN_POINTS on a side; one that small already stays as it is.
    const tiny = { x: 0.5, y: 0.5, width: 10 / 595, height: 10 / 842 }
    const min = scaledBox(tiny, 0.5, 0, a4)
    expect(min.width * 595).toBeCloseTo(PICTURE_MIN_POINTS, 1)
    expect(min.height * 842).toBeCloseTo(PICTURE_MIN_POINTS, 1)
    const smallest = { x: 0.5, y: 0.5, width: 0.01, height: 0.005 }
    expect(scaledBox(smallest, 0.5, 0, a4)).toEqual(smallest)
    // Just at the smallest size (rounded): stays, no step that changes nothing visible.
    expect(scaledBox(min, 1 / 1.2, 0, a4)).toEqual(min)
    // As wide as the page: larger stays as it is.
    const full = { x: 0, y: 0.2, width: 1, height: 0.1 }
    expect(scaledBox(full, 1.2, 0, a4)).toEqual(full)
    // A turned page: the middle stays (pdf.js counts the position from another corner there).
    const turned = scaledBox(box, 1.2, 180, a4)
    expect(turned.x - turned.width / 2).toBeCloseTo(box.x - box.width / 2)
    expect(turned.y - turned.height / 2).toBeCloseTo(box.y - box.height / 2)
  })

  it('scrolls a selected addition into sight when the bar under the pages takes room from it', () => {
    // In sight: nothing.
    expect(revealScroll(200, 260, 100, 600)).toBe(0)
    // Below the (now smaller) view: up by what is missing …
    expect(revealScroll(560, 640, 100, 600)).toBe(40)
    // … above it: down.
    expect(revealScroll(60, 120, 100, 600)).toBe(-40)
    // Taller than the view: its top stays in sight.
    expect(revealScroll(150, 900, 100, 600)).toBe(50)
  })

  it('adds a handle for the finger only to a small addition, below it or above when there is no room', () => {
    expect(gripSide({ left: 10, top: 10, right: 10 + GRIP_SIZE, bottom: 10 + GRIP_SIZE }, page)).toBeNull()
    expect(gripSide({ left: 10, top: 10, right: 200, bottom: 26 }, page)).toBe('below')
    expect(gripSide({ left: 10, top: 10, right: 24, bottom: 24 }, page)).toBe('below')
    expect(gripSide({ left: 10, top: 770, right: 24, bottom: 784 }, page)).toBe('above')
    // Turned (page or addition): no handle, below would not be below on the screen.
    expect(gripSide({ left: 10, top: 10, right: 24, bottom: 24 }, page, 90)).toBeNull()
    expect(gripSide({ left: 10, top: 10, right: 24, bottom: 24 }, page, 360)).toBe('below')
  })

  it('hands a typed text to the text box line by line, spaces kept, and reads it back', () => {
    expect(textBoxLines('Musterstadt, 15.12.2026')).toEqual(['Musterstadt, 15.12.2026'])
    expect(textBoxLines('Zeile 1\r\nZeile 2\n\nZeile 4\n\n')).toEqual(['Zeile 1', 'Zeile 2', '', 'Zeile 4'])
    expect(textBoxLines('   \n ')).toEqual([])
    expect(textBoxText(['Zeile 1', '', 'zwei  Leer'])).toBe('Zeile 1\n\nzwei  Leer')
    expect(textBoxText(textBoxLines('a  b\nc'))).toBe('a  b\nc')
    expect(textChanged('Ort, Datum', 'Ort, Datum\n')).toBe(false)
    expect(textChanged('Ort, Datum', 'Ort, Datum')).toBe(false)
    expect(textChanged('Ort, Datum', 'Ort,  Datum')).toBe(true)
  })
})
