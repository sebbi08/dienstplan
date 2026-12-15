import { de } from '~/locales/de'

/**
 * Filling any PDF in the fill view (app/components/pdf/FillDialog.vue): the tools above the page and the helpers they
 * use. The fill view runs pdf.js's own viewer with its annotation editors; what is added (text boxes, tick, cross,
 * signature) becomes real PDF annotations when pdf.js saves the copy. Form fields are filled with the tool „Felder“.
 */

/** „Felder“ (form fields), „Auswählen“ (move, resize, delete what was added), text box, tick, cross, signature. */
export type AnnotateTool = 'fields' | 'select' | 'text' | 'check' | 'cross' | 'signature'
export type MarkKind = 'check' | 'cross'

/** The pdf.js editor modes the tools use (AnnotationEditorType of pdfjs-dist). */
export interface EditorModes { NONE: number; FREETEXT: number; STAMP: number }

/**
 * The pdf.js editor mode of a tool: the fields need the forms layer (no editor); a text box is pdf.js's FreeText editor;
 * tick, cross and signature are pictures (its stamp editor), and choosing what was added works in that mode too, where
 * a tap on the free page creates nothing.
 */
export function editorModeFor(tool: AnnotateTool, modes: EditorModes): number {
  if (tool === 'fields') return modes.NONE
  if (tool === 'text') return modes.FREETEXT
  return modes.STAMP
}

/** The tools in the order of the bar; „Felder“ only for a PDF with form fields. */
export function annotateTools(hasFields: boolean): AnnotateTool[] {
  const tools: AnnotateTool[] = ['select', 'text', 'check', 'cross', 'signature']
  return hasFields ? ['fields', ...tools] : tools
}

/**
 * The bar's tools: filling any PDF shows them all; the sign view („Zu unterschreiben“) has one big button
 * „Unterschreiben“ for the signature instead, keeps „Felder“ on the bar and puts the rest under „Mehr“.
 */
export function annotateToolGroups(hasFields: boolean, signing: boolean): { main: AnnotateTool[]; more: AnnotateTool[] } {
  if (!signing) return { main: annotateTools(hasFields), more: [] }
  return { main: hasFields ? ['fields'] : [], more: ['select', 'text', 'check', 'cross'] }
}

/** Font sizes of a text box in points. */
export const FONT_SIZES = { small: 8, normal: 11, large: 15 } as const
export type FontSizeName = keyof typeof FONT_SIZES

/** The named size nearest to a text box's size (a box from elsewhere can have any size). */
export function fontSizeName(size: number): FontSizeName {
  const names = Object.keys(FONT_SIZES) as FontSizeName[]
  return names.reduce((best, name) => (Math.abs(FONT_SIZES[name] - size) < Math.abs(FONT_SIZES[best] - size) ? name : best), 'normal')
}

/** Zoom steps; 1 = the page as wide as the view. */
export const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3] as const

/** The next zoom step up or down from any zoom (pinching leaves values between the steps). */
export function nextZoom(current: number, step: 1 | -1): number {
  const near = (value: number) => Math.abs(value - current) < 0.01
  if (step > 0) return ZOOMS.find(value => value > current && !near(value)) ?? ZOOMS[ZOOMS.length - 1]!
  return [...ZOOMS].reverse().find(value => value < current && !near(value)) ?? ZOOMS[0]
}

/** Size of a tick or cross on the page in points (about the size of a printed box). */
export const MARK_POINTS = 14
/** Largest size of a placed signature in points (about 6 × 2.1 cm); it can be resized afterwards. */
export const SIGNATURE_POINTS = { width: 170, height: 60 } as const

/** The smallest size of a signature placed into a signature field of the PDF (a tiny field would make it unreadable). */
const SIGNATURE_MIN_POINTS = { width: 60, height: 20 } as const
/** How far the signature placed without a field stays from the right edge and above the bottom of the page (points). */
const SIGNATURE_MARGIN = { right: 24, bottom: 32 } as const

/** The page (0-based) the signature goes on: the one of the PDF's own signature field, else the last page. */
export function signatureTargetPage(pageCount: number, field: { pageIndex: number } | null): number {
  const last = Math.max(0, pageCount - 1)
  return field && field.pageIndex >= 0 && field.pageIndex <= last ? field.pageIndex : last
}

/**
 * Where the sign view puts the drawn signature on its page (`view`: the page box [x0, y0, x1, y1] in PDF points): in the
 * middle of the PDF's own signature field (`fieldRect`, PDF points, corners in any order), sized to the field within
 * SIGNATURE_MIN_POINTS and SIGNATURE_POINTS; without one at the bottom right, its bottom above the line „Elektronisch
 * unterschrieben von …“ (12–24 pt, footerAnnotation). `x`/`y`: the middle as shares of the page's width and height
 * from its top left (as pdf.js's editor layer counts on an unturned page); `box`: the largest size in points.
 */
export function signaturePlacement(
  view: readonly number[], fieldRect: readonly number[] | null,
): { x: number; y: number; box: { width: number; height: number } } {
  const [x0 = 0, y0 = 0, x1 = 595, y1 = 842] = view
  const width = x1 - x0
  const height = y1 - y0
  const share = (pointX: number, pointY: number) => ({ x: (pointX - x0) / width, y: (y1 - pointY) / height })
  if (fieldRect && fieldRect.length === 4) {
    const [ax = 0, ay = 0, bx = 0, by = 0] = fieldRect
    const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
    const box = {
      width: clamp(Math.abs(bx - ax), SIGNATURE_MIN_POINTS.width, SIGNATURE_POINTS.width),
      height: clamp(Math.abs(by - ay), SIGNATURE_MIN_POINTS.height, SIGNATURE_POINTS.height),
    }
    return { ...share((ax + bx) / 2, (ay + by) / 2), box }
  }
  const middle = share(x1 - SIGNATURE_MARGIN.right - SIGNATURE_POINTS.width / 2, y0 + SIGNATURE_MARGIN.bottom + SIGNATURE_POINTS.height / 2)
  return { ...middle, box: { ...SIGNATURE_POINTS } }
}

/** The PDF's signature fields (id and page) from pdf.js's field objects (getFieldObjects: a Map by name), in order. */
export function signatureFields(fields: ReadonlyMap<string, readonly unknown[]> | null): { id: string; pageIndex: number }[] {
  const found: { id: string; pageIndex: number }[] = []
  for (const widgets of fields?.values() ?? []) {
    for (const widget of (Array.isArray(widgets) ? widgets : []) as (Record<string, unknown> | null)[]) {
      if (widget?.type === 'signature' && typeof widget.id === 'string' && typeof widget.page === 'number') {
        found.push({ id: widget.id, pageIndex: widget.page })
      }
    }
  }
  return found
}

/** Below this width or height (points) a signature field counts as invisible (a digital signature often has 0 × 0). */
const VISIBLE_FIELD_POINTS = 4

/**
 * The rectangle of the signature field `id` from pdf.js's annotations of its page (page.getAnnotations()), only when it
 * can be seen: not hidden and not (nearly) without size; null otherwise, then the next field or the last page is used.
 */
export function signatureFieldRect(annotations: readonly Record<string, unknown>[], id: string): number[] | null {
  const found = annotations.find(annotation => annotation.subtype === 'Widget' && annotation.fieldType === 'Sig' && annotation.id === id)
  const rect = found?.rect
  if (!found || found.hidden === true || !Array.isArray(rect) || rect.length !== 4 || !rect.every(value => typeof value === 'number')) return null
  const [ax, ay, bx, by] = rect as number[]
  return Math.abs(bx! - ax!) >= VISIBLE_FIELD_POINTS && Math.abs(by! - ay!) >= VISIBLE_FIELD_POINTS ? [...rect] as number[] : null
}

/**
 * The page (0-based) to try when the target page cannot take the signature (its layer did not come in time on a slow
 * phone): the page that was in view before jumping there, whose layer is drawn already; null when that was the target.
 */
export function signatureFallbackPage(target: number, inView: number): number | null {
  return inView >= 0 && inView !== target ? inView : null
}

/**
 * The tool „Mehr“ names on its button: the current one only when the person chose it there (`chosen`), not one the view
 * switched to by itself (the automatic „Auswählen“ after placing the signature, pdf.js's own switches).
 */
export function shownMoreTool(tool: AnnotateTool, chosen: AnnotateTool | null, more: readonly AnnotateTool[]): AnnotateTool | null {
  return chosen === tool && more.includes(tool) ? tool : null
}

/**
 * Classes of the fill view's header: the title block takes its own row on a phone (the buttons wrap below it), the
 * title up to two lines there, so the document and the person stay readable; the sign view offers no „Drucken“ on a
 * phone.
 */
export function fillViewLayout(signing: boolean): { titleBlock: string; title: string; print: string } {
  return {
    titleBlock: 'min-w-0 flex-1 basis-full sm:basis-0',
    title: 'line-clamp-2 break-words font-semibold sm:truncate',
    print: signing ? 'max-sm:hidden' : '',
  }
}

/**
 * The size of a picture on the page, as pdf.js's stamp editor keeps it (shares of the page width and height): as large
 * as `box` allows, keeping the picture's proportions.
 */
export function stampSize(
  picture: { width: number; height: number }, page: { width: number; height: number }, box: { width: number; height: number },
): { width: number; height: number } {
  const factor = Math.min(box.width / picture.width, box.height / picture.height)
  return { width: (picture.width * factor) / page.width, height: (picture.height * factor) / page.height }
}

export interface Point { x: number; y: number }

/** The area the strokes cover plus `margin`, inside the pad; null for an empty pad. */
export function strokeBounds(
  strokes: readonly (readonly Point[])[], margin: number, pad: { width: number; height: number },
): { x: number; y: number; width: number; height: number } | null {
  const points = strokes.flat()
  if (!points.length) return null
  const xs = points.map(point => point.x)
  const ys = points.map(point => point.y)
  const x = Math.max(0, Math.floor(Math.min(...xs) - margin))
  const y = Math.max(0, Math.floor(Math.min(...ys) - margin))
  const right = Math.min(pad.width, Math.ceil(Math.max(...xs) + margin))
  const bottom = Math.min(pad.height, Math.ceil(Math.max(...ys) + margin))
  return { x, y, width: Math.max(1, right - x), height: Math.max(1, bottom - y) }
}

/** The lines of a tick and of a cross in a square of side 1 (drawn into the picture that is placed). */
export const MARK_LINES: Record<MarkKind, [number, number][][]> = {
  check: [[[0.12, 0.55], [0.4, 0.82], [0.88, 0.18]]],
  cross: [[[0.16, 0.16], [0.84, 0.84]], [[0.84, 0.16], [0.16, 0.84]]],
}

/**
 * The methods of pdf.js's editor manager (AnnotationEditorUIManager) the fill view calls. They are not part of pdf.js's
 * typed API, so the fill view checks them before it offers the tools (tests/services/pdfjsContract.test.ts checks
 * them on the installed pdfjs-dist).
 */
export const EDITOR_MANAGER_METHODS = ['getLayer', 'undo', 'delete', 'commitOrRemove', 'updateParams'] as const

/** Whether an object from pdf.js has all the editor manager methods the fill view needs. */
export function isEditorManager(value: unknown): boolean {
  return typeof value === 'object' && value !== null
    && EDITOR_MANAGER_METHODS.every(name => typeof (value as Record<string, unknown>)[name] === 'function')
}

/** Whether a page's editor layer from pdf.js can take a new picture (AnnotationEditorLayer.createAndAddNewEditor). */
export function isEditorLayer(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false
  const layer = value as Record<string, unknown>
  const dimensions = layer.pageDimensions
  return typeof layer.createAndAddNewEditor === 'function' && Array.isArray(dimensions) && dimensions.length === 2
    && layer.div instanceof Object && typeof layer.viewport === 'object' && layer.viewport !== null
}

/**
 * Lets an object answer calls of methods it does not have (a newer pdf.js asking its translations for something new):
 * they do nothing and resolve to undefined instead of throwing. `then` stays undefined, so the object is no promise.
 */
export function tolerant<T extends object>(target: T): T {
  return new Proxy(target, {
    get(object, name, receiver) {
      if (name in object) return Reflect.get(object, name, receiver)
      if (typeof name === 'symbol' || name === 'then') return undefined
      return async () => undefined
    },
  })
}

/**
 * The key of the footer line in pdf.js's annotationStorage: pdf.js writes only values whose key has its editor prefix
 * („pdfjs_internal_editor_“); the editors themselves number theirs, so a name cannot collide.
 */
export const FOOTER_STORAGE_KEY = 'pdfjs_internal_editor_signature_footer'

/**
 * The line „Elektronisch unterschrieben von … am …“ at the bottom of a page, as pdf.js's FreeText editor would hand it to
 * saveDocument (a real FreeText annotation in the saved PDF): 8 pt, black, 24 pt from the left and right edges and 12 pt
 * above the bottom of the page box `view` ([x0, y0, x1, y1] in PDF points).
 */
export function footerAnnotation(freeTextType: number, pageIndex: number, view: readonly number[], text: string) {
  const [x0 = 0, y0 = 0, x1 = 595] = view
  return {
    annotationType: freeTextType, pageIndex, rect: [x0 + 24, y0 + 12, x1 - 24, y0 + 24], rotation: 0,
    structTreeParentId: null, popupRef: '', color: [0, 0, 0], fontSize: 8, value: text, id: null,
  }
}

/** How far a finger may move during a tap that places a mark (CSS pixels). */
export const TAP_SLOP = 10

/**
 * Tells a tap on the free page (which places a tick or a cross) from pinching, scrolling or dragging: one finger (or
 * the mouse) only, pressed on the free page, lifted near where it was pressed.
 */
export function createTapTracker() {
  const down = new Map<number, Point>()
  let start: Point | null = null
  let spoiled = false
  return {
    /** A pointer goes down; `onPage`: on the free page (not on something added). */
    press(id: number, point: Point, onPage: boolean) {
      down.set(id, point)
      if (down.size === 1) {
        start = onPage ? point : null
        spoiled = !onPage
      }
      else {
        spoiled = true
      }
    },
    /** A pointer goes up: whether that was a tap on the free page (and where it began). */
    release(id: number, point: Point): Point | null {
      if (!down.delete(id)) return null
      const tap = !spoiled && down.size === 0 && start !== null
        && Math.hypot(point.x - start.x, point.y - start.y) <= TAP_SLOP
      const result = tap ? start : null
      if (down.size === 0) {
        start = null
        spoiled = false
      }
      return result
    },
    /** The browser took the pointer over (scrolling) or it left: no tap. */
    cancel(id: number) {
      down.delete(id)
      start = null
      spoiled = down.size > 0
    },
  }
}

/** Whether the element takes typing: a text box (pdf.js's editable div) or a form field. */
export function isTypingTarget(element: { isContentEditable: boolean; tagName: string } | null): boolean {
  return !!element && (element.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(element.tagName))
}

/**
 * Whether a resized window fits the pages to the view's width again (zoom 1): only when the view got wider or narrower
 * (a turned tablet, a resized window, a scroll bar), not when only its height changed (the on-screen keyboard opening).
 * Never while a text box or a field is typed in: every scale change makes pdf.js finish the text box being typed in (an
 * empty one is removed), which takes the focus and closes the keyboard. Fitted at the next resize after typing.
 */
export function shouldRefit({ width, fittedWidth, typing }: { width: number; fittedWidth: number | null; typing: boolean }): boolean {
  if (typing) return false
  return fittedWidth === null || Math.abs(width - fittedWidth) >= 1
}

/** What the editors' state event of pdf.js („editingstateschanged“) says, as far as the bar needs it. */
export interface EditorState { canUndo: boolean; hasSelection: boolean }

/** The bar's state after a state event: pdf.js sends only what changed. */
export function nextEditorState(state: EditorState, details: { hasSomethingToUndo?: boolean; hasSelectedEditor?: boolean }): EditorState {
  return {
    canUndo: details.hasSomethingToUndo ?? state.canUndo,
    hasSelection: details.hasSelectedEditor ?? state.hasSelection,
  }
}

// ---- moving, resizing and changing what was added ---------------------------

/**
 * The methods of pdf.js's editor manager the fill view uses to select, drag, nudge and resize what was added (not part of
 * pdf.js's typed API either; tests/services/pdfjsContract.test.ts checks them). Without them pdf.js's own dragging stays
 * and the bar under the pages is not offered.
 */
export const EDITOR_MOVE_METHODS = [
  'setSelected', 'getEditor', 'unselectAll', 'setUpDragSession', 'dragSelectedEditors', 'endDragSession', 'translateSelectedEditors',
  'addCommands',
] as const

/** Whether pdf.js's editor manager can select, drag and nudge what was added for the fill view. */
export function isMoveManager(value: unknown): boolean {
  return isEditorManager(value) && 'firstSelectedEditor' in (value as object)
    && EDITOR_MOVE_METHODS.every(name => typeof (value as Record<string, unknown>)[name] === 'function')
}

/** What is selected on the page: a text box or a picture (tick, cross, signature); null for anything else. */
export type SelectionKind = 'text' | 'picture'
export function selectionKind(editorType: unknown): SelectionKind | null {
  if (editorType === 'freetext') return 'text'
  if (editorType === 'stamp' || editorType === 'signature') return 'picture'
  return null
}

/** A rectangle on the screen (CSS pixels, as getBoundingClientRect gives it). */
export interface ScreenBox { left: number; top: number; right: number; bottom: number }

/**
 * The part of a move (`dx`, `dy` in CSS pixels) that keeps the addition (`item`) inside its page (`page`): it stops at
 * the edge. An addition partly outside is brought back inside; one larger than the page does not move on that axis.
 */
export function clampMove(item: ScreenBox, page: ScreenBox, dx: number, dy: number): { dx: number; dy: number } {
  const axis = (delta: number, low: number, high: number) => (low > high ? 0 : Math.min(high, Math.max(low, delta)) + 0)
  return { dx: axis(dx, page.left - item.left, page.right - item.right), dy: axis(dy, page.top - item.top, page.bottom - item.bottom) }
}

/** How far the finger or the mouse moves before pressing on an addition becomes dragging it (CSS pixels). */
export const DRAG_SLOP = 4

/**
 * Dragging near the edge of the visible part of the pages scrolls on: within `zone` CSS pixels of an edge, by up to
 * `max` pixels per frame (faster the closer to the edge, the most when past it).
 */
export const EDGE_SCROLL = { zone: 40, max: 14 } as const

/** How far to scroll the view (`view`, on the screen) in one frame while dragging at `point`: 0 away from its edges. */
export function edgeScroll(point: { x: number; y: number }, view: ScreenBox): { dx: number; dy: number } {
  const axis = (at: number, low: number, high: number) => {
    // A view too small for two zones: no scrolling (it would never stop).
    if (high - low <= 2 * EDGE_SCROLL.zone) return 0
    const speed = (distance: number) => Math.ceil(EDGE_SCROLL.max * Math.min(1, (EDGE_SCROLL.zone - distance) / EDGE_SCROLL.zone))
    if (at < low + EDGE_SCROLL.zone) return -speed(at - low) + 0
    if (at > high - EDGE_SCROLL.zone) return speed(high - at) + 0
    return 0
  }
  return { dx: axis(point.x, view.left, view.right), dy: axis(point.y, view.top, view.bottom) }
}

/**
 * How far to scroll the view down (negative: up) so the part from `top` to `bottom` (on the screen) is in sight between
 * `viewTop` and `viewBottom`: 0 when it is; when it is taller than the view, its top stays in sight.
 */
export function revealScroll(top: number, bottom: number, viewTop: number, viewBottom: number): number {
  if (bottom > viewBottom) return Math.max(0, Math.min(bottom - viewBottom, top - viewTop))
  if (top < viewTop) return top - viewTop
  return 0
}

export type Direction = 'left' | 'right' | 'up' | 'down'
/** One step of the arrow keys in PDF points (about 0.35 mm); with Shift ten. */
export const NUDGE_POINTS = { small: 1, big: 10 } as const

/** A move by `points` in a direction, on the screen (x to the right, y downwards). */
export function nudgeDelta(direction: Direction, points: number): [number, number] {
  switch (direction) {
    case 'left': return [-points, 0]
    case 'right': return [points, 0]
    case 'up': return [0, -points]
    default: return [0, points]
  }
}

/** The arrow keys that move the selected addition. */
export function arrowDirection(key: string): Direction | null {
  return ({ ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' } as Record<string, Direction>)[key] ?? null
}

/**
 * Holding an arrow button down: one step at once, after `delay` ms the next and then one every `interval` ms; after
 * `fasterAfter` repeats the steps get larger, so a long way does not take long.
 */
export const HOLD = { delay: 400, interval: 70, fasterAfter: 10 } as const
/** The step (PDF points) of the arrow buttons: the first press and repeat `repeat` (0 = the press itself). */
export function holdStepPoints(repeat: number): number {
  return repeat >= HOLD.fasterAfter ? 4 : NUDGE_POINTS.small
}

/** Sizes a text box can have with „Größer“ and „Kleiner“ (points); FONT_SIZES are among them. */
export const TEXT_SIZES = [6, 7, 8, 9, 10, 11, 12, 13, 15, 18, 21, 24, 28, 32, 40] as const

/** The next text size up or down from any size (a text box from elsewhere can have any size); stops at the ends. */
export function nextTextSize(current: number, step: 1 | -1): number {
  const near = (value: number) => Math.abs(value - current) < 0.01
  if (step > 0) return TEXT_SIZES.find(value => value > current && !near(value)) ?? TEXT_SIZES[TEXT_SIZES.length - 1]!
  return [...TEXT_SIZES].reverse().find(value => value < current && !near(value)) ?? TEXT_SIZES[0]
}

/** „Größer“ and „Kleiner“ of a picture: by this factor per press. */
export const PICTURE_STEP = 1.2
/** The smallest side of a picture made smaller (PDF points). */
export const PICTURE_MIN_POINTS = 8

/** Position and size of an addition as pdf.js keeps them: shares of the page's width and height. */
export interface PageBox { x: number; y: number; width: number; height: number }

/** pdf.js's rotation matrix of an addition (AnnotationEditor.#getRotationMatrix): from its own axes to the page's. */
function rotationMatrix(rotation: number, [pageWidth, pageHeight]: readonly [number, number]): [number, number, number, number] {
  switch (rotation) {
    case 90: return [0, -pageWidth / pageHeight, pageHeight / pageWidth, 0]
    case 180: return [-1, 0, 0, -1]
    case 270: return [0, pageWidth / pageHeight, -pageHeight / pageWidth, 0]
    default: return [1, 0, 0, 1]
  }
}

/**
 * A picture made larger or smaller by `factor` around its middle (as pdf.js resizes it with two fingers): never wider or
 * taller than the page, never smaller than PICTURE_MIN_POINTS on either side, proportions kept. `page`: the page's size
 * in points. pdf.js puts it back inside the page afterwards (fixAndSetPosition).
 */
export function scaledBox(box: PageBox, factor: number, rotation: number, page: readonly [number, number]): PageBox {
  const round = (value: number) => Math.round(value * 10000) / 10000
  const [pageWidth, pageHeight] = page
  const lowest = Math.max(PICTURE_MIN_POINTS / pageWidth / box.width, PICTURE_MIN_POINTS / pageHeight / box.height)
  const allowed = Math.max(Math.min(factor, 1 / box.width, 1 / box.height), Math.min(lowest, 1))
  // At a limit already: no change (not a step to undo that does nothing to see).
  if (Math.abs(allowed - 1) < 0.01) return { ...box }
  const width = round(box.width * allowed)
  const height = round(box.height * allowed)
  const [a, b, c, d] = rotationMatrix(rotation, page)
  const turn = (x: number, y: number): [number, number] => [a * x + c * y, b * x + d * y]
  const [halfX, halfY] = turn(box.width / 2, box.height / 2)
  const [newHalfX, newHalfY] = turn(width / 2, height / 2)
  return { x: round(box.x + halfX - newHalfX), y: round(box.y + halfY - newHalfY), width, height }
}

/** How large the area to grab an addition with a finger is at least (CSS pixels, the usual minimum of a touch target). */
export const GRIP_SIZE = 44

/**
 * Where the extra handle for dragging goes: none when the selected addition itself is large enough to hold with a finger;
 * else below it, or above it when there is no room below on the page. None on a turned page or for a turned addition
 * (`rotation`, degrees): the handle sits in the addition's own turned box, so below would not be below on the screen.
 */
export function gripSide(item: ScreenBox, page: ScreenBox, rotation = 0): 'below' | 'above' | null {
  if (rotation % 360 !== 0) return null
  if (item.right - item.left >= GRIP_SIZE && item.bottom - item.top >= GRIP_SIZE) return null
  return item.bottom + GRIP_SIZE + 8 <= page.bottom ? 'below' : 'above'
}

/**
 * The lines of a text for pdf.js's text box (one element per line, as its FreeTextEditor shows them): line breaks of
 * any system, spaces kept as typed (pdf.js keeps them as no-break spaces and writes normal ones into the PDF), nothing
 * after the last line.
 */
export function textBoxLines(text: string): string[] {
  const clean = text.replace(/\r\n?/g, '\n').trimEnd()
  return clean ? clean.split('\n').map(line => line.replaceAll(' ', ' ')) : []
}

/** The text of a text box as the dialog shows it (from its lines, see textBoxLines). */
export function textBoxText(lines: readonly (string | null)[]): string {
  return lines.map(line => (line ?? '').replaceAll(' ', ' ')).join('\n').trimEnd()
}

/** Whether the dialog's text differs from what the text box shows (line breaks and trailing space do not count). */
export function textChanged(before: string, after: string): boolean {
  return textBoxText(textBoxLines(before)) !== textBoxText(textBoxLines(after))
}

/**
 * German texts for the labels pdf.js puts on what was added (its `data-l10n-id`s: delete button, resize handles, the
 * text box with its placeholder, pictures, pages): the attributes to set, or null for one the fill view does not show.
 */
export function pdfjsTexts(id: string, args: Record<string, unknown> | null = null): Record<string, string> | null {
  const t = de.pdfFill.pdfjs
  if (id.startsWith('pdfjs-editor-remove-')) return { 'title': t.remove, 'aria-label': t.remove }
  if (id.startsWith('pdfjs-editor-resizer-')) return { 'aria-label': t.resize }
  if (id === 'pdfjs-free-text2') return { 'aria-label': t.textBox, 'default-content': t.textPlaceholder }
  if (id === 'pdfjs-editor-stamp-editor') return { 'aria-label': t.mark }
  if (id === 'pdfjs-page-landmark') return { 'aria-label': t.page(Number(args?.page) || 1) }
  return null
}

/** Sets the German texts on an element pdf.js labelled and on all such elements inside it. */
function translateTree(root: Element) {
  const elements = root.matches('[data-l10n-id]') ? [root, ...root.querySelectorAll('[data-l10n-id]')] : [...root.querySelectorAll('[data-l10n-id]')]
  for (const element of elements) {
    let args: Record<string, unknown> | null = null
    try {
      args = JSON.parse(element.getAttribute('data-l10n-args') ?? 'null') as Record<string, unknown> | null
    }
    catch {}
    const texts = pdfjsTexts(element.getAttribute('data-l10n-id') ?? '', args)
    for (const [name, value] of Object.entries(texts ?? {})) {
      if (element.getAttribute(name) !== value) element.setAttribute(name, value)
    }
  }
}

/**
 * What pdf.js's viewer asks of its translations (its L10n class, which would load Fluent files): German texts from
 * de.ts for what the fill view shows, kept up to date while pdf.js adds elements.
 */
export function createPdfjsL10n() {
  const observers: MutationObserver[] = []
  const text = (id: string, args: Record<string, unknown> | null) => {
    const texts = pdfjsTexts(id, args)
    return texts?.['aria-label'] ?? texts?.title
  }
  // Tolerant: a method a newer pdf.js may call on its translations does nothing instead of breaking the view.
  return tolerant({
    getLanguage: () => 'de',
    getDirection: () => 'ltr',
    async get(ids: string | string[], args: Record<string, unknown> | null = null, fallback?: string) {
      if (Array.isArray(ids)) return ids.map(id => text(id, null) ?? '')
      return text(ids, args) ?? fallback
    },
    async translate(element: HTMLElement) {
      translateTree(element)
      const observer = new MutationObserver((records) => {
        for (const record of records) {
          if (record.type === 'attributes' && record.target instanceof Element) translateTree(record.target)
          for (const node of record.addedNodes) {
            if (node instanceof Element) translateTree(node)
          }
        }
      })
      observer.observe(element, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-l10n-id', 'data-l10n-args'] })
      observers.push(observer)
    },
    async translateOnce(element: HTMLElement) {
      translateTree(element)
    },
    pause() {},
    resume() {},
    async destroy() {
      for (const observer of observers.splice(0)) observer.disconnect()
    },
  })
}
