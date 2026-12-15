<script setup lang="ts">
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { EventBus, PDFLinkService, PDFViewer } from 'pdfjs-dist/legacy/web/pdf_viewer.mjs'
import { todayIso } from '#shared/domain/dates'
import type { EmployeeDocumentFolder } from '#shared/domain/personnel'
import type { DocumentTypeDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { MAX_DOCUMENT_BYTES } from '~/utils/children'
import { errorMessage } from '~/utils/errors'
import {
  annotateToolGroups, arrowDirection, clampMove, createPdfjsL10n, createTapTracker, DRAG_SLOP, edgeScroll, editorModeFor, FOOTER_STORAGE_KEY, footerAnnotation, GRIP_SIZE,
  gripSide, HOLD, holdStepPoints, isEditorLayer, isEditorManager, isMoveManager, isTypingTarget, FONT_SIZES, fillViewLayout, fontSizeName, MARK_LINES, MARK_POINTS,
  nextEditorState,
  nextTextSize, nextZoom, nudgeDelta, NUDGE_POINTS, PICTURE_STEP, revealScroll, scaledBox, selectionKind, shouldRefit, shownMoreTool, signatureFallbackPage, signatureFieldRect,
  signatureFields, signaturePlacement, signatureTargetPage, SIGNATURE_POINTS, stampSize, textBoxLines, textBoxText, textChanged, ZOOMS,
  type AnnotateTool, type Direction, type EditorState, type FontSizeName, type MarkKind, type PageBox, type SelectionKind,
} from '~/utils/pdfAnnotate'
import { pdfjsFileOptions } from '~/utils/pdfjsFiles'
import { defaultDocumentType, fillSaveRequest, fillTitle, usableFolders, type FillKind, type FillSave, type FillSource, type FillTarget } from '~/utils/pdfFill'

/**
 * The fill view for any PDF: pdf.js's own viewer (pages one below the other, page buttons, zoom buttons and pinching)
 * with its form layer for the fields („Felder“) and its annotation editors for what is added anywhere on a page: text
 * boxes („Text“: a tap opens a small dialog to write in, see showTextPanel), a tick or a cross (pictures placed with a
 * tap) and a signature (drawn in a pad, then placed). What was added is selected with a tap or a click, dragged with the
 * finger or the mouse, and moved, resized, changed or deleted with the bar under the pages (see pressAddition). Everything
 * lives only in the document's annotationStorage; „Speichern“ writes it into a copy
 * (saveDocument: the fields with their values, the additions as real PDF annotations) and sends it to the child's
 * record or the personnel file — as a new document (`target`: type or folder, title, date chosen in a small form) or in
 * place of the document it was opened from (`replace`, „Bearbeiten“), which then opens with its additions editable
 * again. „Drucken“ prints the pages with everything on them without saving. The template on the server never changes.
 * The sign view (`submit.needsSignature`, „Zu unterschreiben“, also at the tablet) signs in 2 steps: one big button
 * (`submit.startLabel`, „Unterschreiben“) opens the pad, and „Einfügen“ puts the signature into the PDF's own signature
 * field, else at the bottom right of the last page (signaturePlacement), shown there to be moved if need be; then the
 * submit button („Absenden“) sends. There the other tools sit under „Mehr“, the bar wraps instead of hiding a tool
 * off-screen, and „Drucken“ is not offered on a phone.
 * Closing (or leaving the page) with unsaved changes asks first. The file lives in memory only; pdf.js's scripting stays
 * off.
 */
const props = defineProps<{
  source: FillSource
  /** A new copy for this child or person. */
  target?: FillTarget
  /** The document the PDF was opened from („Bearbeiten“). */
  replace?: { kind: FillKind; documentId: number }
  /**
   * Instead of saving into a record: the PDF goes to `handler` (Zum Unterschreiben senden: the filled-in PDF to send;
   * Zu unterschreiben: the signed copy). `confirm` is asked first, `needsSignature` wants a placed signature, `footer`
   * is written at the bottom of the last page at that moment („Elektronisch unterschrieben von …“).
   */
  submit?: {
    label: string
    icon: string
    confirm?: string
    needsSignature?: boolean
    footer?: (at: Date) => string
    handler: (pdf: Blob) => Promise<void>
    /** The sign view: the big button that opens the pad („Unterschreiben“). */
    startLabel?: string
    /** The sign view: the note once a signature is placed (instead of `hint`). */
    placedHint?: string
  }
  /** One more action in the header (Zu unterschreiben: „Nicht unterschreiben“); the view closes for it. */
  secondary?: { label: string; icon: string; handler: () => void }
  /** The line under the title (else „für …“ or „Gespeichertes PDF bearbeiten“). */
  subtitle?: string
  /** A note above the page (e.g. how to sign). */
  hint?: string
  /** No „Drucken“ (the observations at the tablet: the tablet never prints child data). */
  noPrint?: boolean
}>()
const open = defineModel<boolean>('open', { default: false })
/** `loadFailed`: the PDF could not be loaded (the caller may react to the error, e.g. the tablet's sign unlock is over). */
// saved: the new document's id (null when replaced) and whether it was linked to target.requiredTypeId.
const emit = defineEmits<{ saved: [result: { id: number | null; linked: boolean }]; loadFailed: [error: unknown] }>()

const toast = useToast()
const confirm = useConfirm()
const { can } = useCan()
const t = de.pdfFill

type PdfJs = typeof import('pdfjs-dist/legacy/build/pdf.mjs')
type ViewerLib = typeof import('pdfjs-dist/legacy/web/pdf_viewer.mjs')
const status = ref<'loading' | 'ready' | 'failed'>('loading')
const hasFields = ref(false)
const pageNumber = ref(1)
const pageCount = ref(0)
/** 1 = the page as wide as the view (at most a comfortable size on a wide screen). */
const zoom = ref(1)
const touched = ref(false)
const busy = ref(false)

// ---- tools ---------------------------------------------------------------
const tool = ref<AnnotateTool>('fields')
/**
 * The editors of the signatures placed in this view (their pdf.js ids, for `submit.needsSignature`). Deleting or undoing
 * one takes it out of the annotationStorage (redo puts it back), so only those still there count.
 */
let signatureIds = new Set<string>()
/** pdf.js's editors are ready (they start once the first page is there). */
const editorsReady = ref(false)
/**
 * pdf.js's editors did not start or failed (e.g. a pdf.js version whose internals differ): the tools other than
 * „Felder“ stay off with a note; filling fields, printing and saving go on.
 */
const editorsUnavailable = ref(false)
const editorState = ref<EditorState>({ canUndo: false, hasSelection: false })
/**
 * pdf.js has what the fill view uses to select, drag and nudge what was added (isMoveManager); without it pdf.js's own
 * dragging stays and the bar under the pages is not offered.
 */
const canMove = ref(false)
/** What is selected on the page (the bar under the pages): its pdf.js id and whether it is a text or a picture. */
const selection = ref<{ id: string; kind: SelectionKind } | null>(null)
const fontSize = ref<FontSizeName>('normal')
const padOpen = ref(false)
/** The sign view: a placed signature is wanted, the tools are grouped (annotateToolGroups). */
const signing = computed(() => !!props.submit?.needsSignature)
const toolGroups = computed(() => annotateToolGroups(hasFields.value, signing.value))
/** The signatures placed here that are still on the page (signaturesOnPage, kept for the bar and the note). */
const signedCount = ref(0)
/** The PDF's own signature fields (in order): the first visible one is where the sign view puts the signature. */
let sigFields: { id: string; pageIndex: number }[] = []
/** The tool the person chose under „Mehr“ (only that one is named on its button, shownMoreTool). */
const moreChoice = ref<AnnotateTool | null>(null)
/** „Mehr“: the tools under it, as menu items. */
const moreItems = computed(() => toolGroups.value.more.map(entry => ({
  label: t.tool[entry], icon: TOOL_ICONS[entry], disabled: !editorsReady.value,
  onSelect: () => {
    moreChoice.value = entry
    void useTool(entry)
  },
})))
const moreChosen = computed(() => shownMoreTool(tool.value, moreChoice.value, toolGroups.value.more))
/** The header's classes (title readable on a phone, no „Drucken“ there while signing). */
const layout = computed(() => fillViewLayout(signing.value))
const TOOL_ICONS: Record<AnnotateTool, string> = {
  fields: 'i-lucide-text-cursor-input', select: 'i-lucide-mouse-pointer-2', text: 'i-lucide-type', check: 'i-lucide-check',
  cross: 'i-lucide-x', signature: 'i-lucide-signature',
}
const ARROW_ICONS: Record<Direction, string> = {
  left: 'i-lucide-arrow-left', right: 'i-lucide-arrow-right', up: 'i-lucide-arrow-up', down: 'i-lucide-arrow-down',
}

const containerEl = ref<HTMLDivElement | null>(null)
const viewerEl = ref<HTMLDivElement | null>(null)

/** What the fill view uses of pdf.js's editor manager and its per-page layers (not part of pdf.js's typed API). */
interface EditorLayer {
  div: HTMLDivElement
  pageDimensions: [number, number]
  viewport: { rotation: number }
  createAndAddNewEditor(point: { offsetX: number; offsetY: number }, isCentered: boolean, data?: Record<string, unknown>):
    { id: string; width: number | null; height: number | null } | null
}
/**
 * What the fill view uses of one addition (pdf.js's AnnotationEditor: a text box or a picture). Position and size are
 * shares of the page; the methods are checked before use (another pdf.js version may lack one).
 */
interface PdfEditor {
  id: string
  div: HTMLDivElement | null
  parent: { div: HTMLDivElement } | null
  /** „freetext“, „stamp“ … (selectionKind). */
  editorType?: string
  isSelected?: boolean
  x: number
  y: number
  width: number
  height: number
  rotation?: number
  /** How the page is turned on the screen (degrees). */
  readonly parentRotation?: number
  pageDimensions: [number, number]
  parentDimensions?: [number, number]
  /** A text box: the element with its lines (one element per line). */
  editorDiv?: HTMLDivElement
  propertiesToUpdate?: [number, unknown][]
  isInEditMode?(): boolean
  enableEditMode?(): boolean
  commit?(): void
  setDims?(width: number, height: number): void
  fixAndSetPosition?(): void
  /** Moves it by PDF points; the first move or resize also notes where it was (so a reopened addition is saved again). */
  translateInPage?(x: number, y: number): void
  screenToPageTranslation?(x: number, y: number): [number, number]
  _onResized?(): void
}
interface EditorManager {
  getLayer(pageIndex: number): EditorLayer | undefined
  undo(): void
  delete(): void
  commitOrRemove(): void
  updateParams(type: number, value: unknown): void
  // Selecting, dragging, nudging and resizing (isMoveManager checks them before canMove is set).
  readonly firstSelectedEditor?: PdfEditor
  setSelected?(editor: PdfEditor): void
  getEditor?(id: string): PdfEditor | undefined
  unselectAll?(): void
  setUpDragSession?(): void
  dragSelectedEditors?(x: number, y: number): void
  endDragSession?(): boolean
  translateSelectedEditors?(x: number, y: number): void
  addCommands?(command: { cmd: () => void; undo: () => void; mustExec: boolean }): void
}

let pdfjs: PdfJs | null = null
let loadingTask: PDFDocumentLoadingTask | null = null
let pdf: PDFDocumentProxy | null = null
let viewer: PDFViewer | null = null
let eventBus: EventBus | null = null
let linkService: PDFLinkService | null = null
let editors: EditorManager | null = null
let l10n: ReturnType<typeof createPdfjsL10n> | null = null
/** Ends the viewer's listeners (and the pinching) of the open document. */
let abort: AbortController | null = null
/** The scale of zoom 1. */
let baseScale = 1
/** The width of the view when the pages were last fitted to it (zoom 1), see onResize. */
let fittedWidth: number | null = null
/** The pictures of tick and cross (made once per opened document, shared by all marks: one image in the PDF). */
let marks = new Map<MarkKind, File>()
/** Counts loads; work that finds a newer number stops (closed or opened again). */
let generation = 0

/** At most this scale for zoom 1: a page on a wide screen stays readable instead of filling the whole width. */
const MAX_FIT_SCALE = 1.5
/** pdf.js's TextLayerMode.ENABLE: the text layer (pdf.js builds the structure tree with it, see start()). */
const TEXT_LAYER_ENABLE = 1
/** How long after the pages are there pdf.js's editors may take to start before the tools are given up. */
const EDITORS_WATCHDOG_MS = 8000
let editorsWatchdog: ReturnType<typeof setTimeout> | undefined
/** The tools were turned off only because the editors were slow to start (they may still come: see start()). */
let offBySlowStart = false

/** Turns the tools off (once) and says why in the console; the fields, printing and saving keep working. */
function disableEditors(reason: unknown, slowStart = false) {
  clearTimeout(editorsWatchdog)
  if (editorsUnavailable.value) {
    // A real failure after a slow start: no recovery any more.
    if (!slowStart) offBySlowStart = false
    return
  }
  offBySlowStart = slowStart
  console.warn('pdf.js editors not available:', reason)
  editorsUnavailable.value = true
  editorsReady.value = false
  editors = null
  tool.value = 'fields'
  try {
    if (viewer && pdfjs) viewer.annotationEditorMode = { mode: pdfjs.AnnotationEditorType.NONE }
  }
  catch {}
}

/** Runs a call into pdf.js's editors; if it throws, the tools are turned off instead of the view breaking. */
function safely<T>(action: () => T): T | undefined {
  try {
    return action()
  }
  catch (error) {
    disableEditors(error)
    return undefined
  }
}

function release() {
  generation++
  endPrint()
  // Dragging, holding an arrow button, the text dialog and the selection end with the document.
  drag?.abort.abort()
  if (drag) cancelAnimationFrame(drag.frame)
  drag = null
  pointersDown.clear()
  stopHold()
  forgetTextTap()
  clearTimeout(selectionTimer)
  watchSize(null)
  grip?.remove()
  grip = null
  selection.value = null
  canMove.value = false
  hideTextPanel()
  abort?.abort()
  abort = null
  editorsReady.value = false
  editorsUnavailable.value = false
  offBySlowStart = false
  clearTimeout(editorsWatchdog)
  editors = null
  try {
    // Ends the editors, the drawn pages and the form layers of the document.
    viewer?.setDocument(null as unknown as PDFDocumentProxy)
  }
  catch {}
  viewer = null
  linkService?.setDocument(null)
  linkService = null
  eventBus = null
  void l10n?.destroy()
  l10n = null
  viewerEl.value?.replaceChildren()
  // Destroying the loading task also destroys its document (and everything typed or added with it).
  void loadingTask?.destroy()
  loadingTask = null
  pdf = null
  marks = new Map()
  pageCount.value = 0
  fittedWidth = null
}

async function load() {
  release()
  const current = generation
  status.value = 'loading'
  touched.value = false
  signatureIds = new Set()
  signedCount.value = 0
  sigFields = []
  moreChoice.value = null
  pageNumber.value = 1
  zoom.value = 1
  editorState.value = { canUndo: false, hasSelection: false }
  try {
    const response = await $fetch.raw<ArrayBuffer>(props.source.url, { responseType: 'arrayBuffer' })
    if (current !== generation) return
    const data = response._data
    if (!data) throw new Error('empty')
    // The legacy build carries the polyfills older tablet browsers need (as the document viewer). pdf.js's viewer
    // module takes the library from globalThis; its styles must be there before the editors start (they read them).
    const lib = await import('pdfjs-dist/legacy/build/pdf.mjs')
    lib.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url).toString()
    ;(globalThis as { pdfjsLib?: unknown }).pdfjsLib = lib
    const [viewerLib] = await Promise.all([import('pdfjs-dist/legacy/web/pdf_viewer.mjs'), import('pdfjs-dist/web/pdf_viewer.css')])
    if (current !== generation) return
    pdfjs = lib
    const task = lib.getDocument({ data: new Uint8Array(data), enableXfa: false, ...pdfjsFileOptions })
    loadingTask = task
    const doc = await task.promise
    if (current !== generation) return
    pdf = doc
    const fields = await doc.getFieldObjects()
    if (current !== generation) return
    hasFields.value = !!fields && fields.size > 0
    sigFields = signatureFields(fields)
    // pdf.js's own mode without editors first (for a PDF without fields no tool is chosen yet): switching right while
    // the first pages are drawn and fitted would leave additions saved before in the file unusable.
    tool.value = 'fields'
    pageCount.value = doc.numPages
    status.value = 'ready'
    await nextTick()
    if (current !== generation) return
    start(lib, viewerLib, doc)
  }
  catch (error) {
    if (current === generation) {
      release()
      status.value = 'failed'
      emit('loadFailed', error)
    }
  }
}

/** Shows the document in pdf.js's viewer, with its form layer and editors, and follows its events. */
function start(lib: PdfJs, viewerLib: ViewerLib, doc: PDFDocumentProxy) {
  const container = containerEl.value
  const viewerDiv = viewerEl.value
  if (!container || !viewerDiv) throw new Error('no view')
  const current = generation
  const bus = new viewerLib.EventBus()
  eventBus = bus
  abort = new AbortController()
  const links = new viewerLib.PDFLinkService({ eventBus: bus, externalLinkTarget: viewerLib.LinkTarget.BLANK, externalLinkRel: 'noopener noreferrer nofollow' })
  linkService = links
  l10n = createPdfjsL10n()
  // The text layer (pdf.js builds the structure tree with it, which its editors need to reopen pictures added before),
  // the forms layer for the fields, the editors on (`abortSignal` is missing in its types).
  const options = {
    container, viewer: viewerDiv, eventBus: bus, linkService: links, l10n: l10n as never,
    textLayerMode: TEXT_LAYER_ENABLE, annotationMode: lib.AnnotationMode.ENABLE_FORMS,
    annotationEditorMode: lib.AnnotationEditorType.NONE, enableAutoLinking: false, supportsPinchToZoom: true, abortSignal: abort.signal,
  }
  type ViewerOptions = ConstructorParameters<ViewerLib['PDFViewer']>[0]
  let view: PDFViewer
  try {
    view = new viewerLib.PDFViewer(options as ViewerOptions)
  }
  catch (error) {
    // Once more without the editors and with pdf.js's own translations: the fields still work.
    disableEditors(error)
    viewerDiv.replaceChildren()
    const { l10n: _ours, ...plain } = options
    view = new viewerLib.PDFViewer({ ...plain, annotationEditorMode: lib.AnnotationEditorType.DISABLE } as ViewerOptions)
  }
  viewer = view
  links.setViewer(view)

  // The tools work once pdf.js's editor manager is there and a page has its annotations drawn: switching modes earlier
  // would not know which annotations of the file (added before) to hand over to the editors.
  let manager: EditorManager | null = null
  let layerDrawn = false
  const ready = () => {
    if (current !== generation || !manager || !layerDrawn || editorsReady.value) return
    // Turned off for a real failure: stays off. Turned off only by the watchdog (a slow first page): back on now.
    if (editorsUnavailable.value && !offBySlowStart) return
    if (!isEditorManager(manager)) return disableEditors('the editor manager lacks a method the fill view uses')
    clearTimeout(editorsWatchdog)
    editorsUnavailable.value = false
    offBySlowStart = false
    editors = manager
    canMove.value = isMoveManager(manager)
    if (!canMove.value) console.warn('pdf.js editors: moving with the bar not available, pdf.js\'s own dragging stays')
    editorsReady.value = true
  }
  bus.on('annotationeditoruimanager', ({ uiManager }: { uiManager: EditorManager }) => {
    manager = uiManager
    ready()
  })
  bus.on('annotationlayerrendered', () => {
    layerDrawn = true
    ready()
  })
  bus.on('pagesinit', () => {
    if (current === generation) fitWidth()
  })
  // The watchdog counts from the first drawn page (a big scan on an old tablet can take long to draw; the editors
  // start only after it). If they come later anyway, ready() turns the tools back on.
  let watching = false
  bus.on('pagerendered', () => {
    if (current !== generation || watching) return
    watching = true
    clearTimeout(editorsWatchdog)
    editorsWatchdog = setTimeout(() => {
      if (current === generation && !editorsReady.value) disableEditors('the editors did not start in time', true)
    }, EDITORS_WATCHDOG_MS)
  })
  bus.on('pagechanging', ({ pageNumber: number }: { pageNumber: number }) => {
    pageNumber.value = number
  })
  bus.on('scalechanging', ({ scale }: { scale: number }) => {
    zoom.value = Math.round((scale / baseScale) * 100) / 100
    // The handle of a small selected addition depends on its size on the screen.
    scheduleSelectionRefresh()
  })
  // What can be undone or deleted (the event's name differs between pdf.js versions).
  const onStates = ({ details }: { details: { hasSomethingToUndo?: boolean; hasSelectedEditor?: boolean } }) => {
    editorState.value = nextEditorState(editorState.value, details)
    // Undoing or deleting a signature takes it off the page.
    signedCount.value = signaturesOnPage()
    scheduleSelectionRefresh()
  }
  bus.on('editingstateschanged', onStates)
  bus.on('annotationeditorstateschanged', onStates)
  bus.on('annotationeditorparamschanged', ({ details }: { details: [number, unknown][] }) => {
    for (const [type, value] of details) {
      if (type === lib.AnnotationEditorParamsType.FREETEXT_SIZE && typeof value === 'number') fontSize.value = fontSizeName(value)
    }
  })
  // pdf.js asks for another mode itself when something added is selected (and for a double click on a text box saved
  // before, while filling the fields).
  bus.on('switchannotationeditormode', ({ source: _source, ...request }: { source: unknown; mode: number; editId?: string | null }) => {
    if (!editors) return
    const { FREETEXT, STAMP } = lib.AnnotationEditorType
    if (canMove.value) {
      // Selecting keeps the tool: text and pictures are selected, moved and changed with every tool but „Felder“ (a text
      // with „Bearbeiten“ in its dialog, never typed in on the page).
      if ((request.mode !== FREETEXT && request.mode !== STAMP) || tool.value !== 'fields') return
      // From „Felder“: „Auswählen“, with it selected.
      tool.value = 'select'
      safely(() => {
        view.annotationEditorMode = { mode: STAMP, editId: request.editId ?? null } as typeof request
      })
      return
    }
    // Without the bar (an older pdf.js): the matching tool, and the request as it is (with the editor to select or edit,
    // which a bare mode switch would unselect).
    if (request.mode === lib.AnnotationEditorType.FREETEXT) tool.value = 'text'
    else if (request.mode === lib.AnnotationEditorType.STAMP) tool.value = 'select'
    else return
    safely(() => {
      // New text boxes get the chosen size and colour also when pdf.js chose the text tool: unselected first, so these
      // become the defaults; pdf.js selects the requested editor again after switching.
      if (request.mode === lib.AnnotationEditorType.FREETEXT) {
        ;(editors as { unselectAll?: () => void } | null)?.unselectAll?.()
        textDefaults(lib)
      }
      view.annotationEditorMode = request
    })
  })
  // Every typed value and every change of an addition counts as unsaved.
  ;(doc.annotationStorage as { onSetModified: (() => void) | null }).onSetModified = () => {
    if (current === generation) touched.value = true
  }

  // Pinching zooms the pages (pdf.js's touch handling of its own viewer app). Without it the zoom buttons remain.
  let pinchFactor = 1
  try {
    if (typeof lib.TouchManager !== 'function') throw new Error('TouchManager missing')
    new lib.TouchManager({
      container,
      signal: abort.signal,
      onPinching: (origin: [number, number], previous: number, distance: number) => {
        pinchFactor *= distance / previous
        const scale = view.currentScale
        const wanted = Math.min(baseScale * ZOOMS[ZOOMS.length - 1]!, Math.max(baseScale * ZOOMS[0], scale * pinchFactor))
        if (Math.abs(wanted - scale) < 0.01) return
        pinchFactor = 1
        view.updateScale({ scaleFactor: wanted / scale, origin, drawingDelay: 400 })
      },
      onPinchEnd: () => {
        pinchFactor = 1
      },
    })
  }
  catch (error) {
    console.warn('pdf.js pinch zoom not available:', error)
  }

  view.setDocument(doc)
  links.setDocument(doc, null)
}

/** Zoom 1: the page as wide as the view, at most MAX_FIT_SCALE. */
function fitWidth() {
  const view = viewer
  if (!view?.pagesCount) return
  view.currentScaleValue = 'page-width'
  baseScale = Math.min(view.currentScale, MAX_FIT_SCALE)
  if (view.currentScale !== baseScale) view.currentScale = baseScale
  zoom.value = 1
  fittedWidth = containerEl.value?.clientWidth ?? null
}

function goTo(number: number) {
  if (!viewer || number < 1 || number > pageCount.value) return
  viewer.currentPageNumber = number
}
function zoomBy(step: 1 | -1) {
  if (!viewer) return
  const next = nextZoom(zoom.value, step)
  if (next === zoom.value) return
  viewer.currentScale = baseScale * next
}
function zoomFit() {
  fitWidth()
}

// A turned phone or a resized window: zoom 1 fits the new width again, another zoom stays relative to it. Not when only
// the height changed (the on-screen keyboard opened) nor while typing: the scale change would end the text box being
// typed in and close the keyboard (shouldRefit).
let resizeTimer: ReturnType<typeof setTimeout> | undefined
/** A text box or a form field of the pages is being typed in. */
function typingInView(): boolean {
  const active = document.activeElement as HTMLElement | null
  return !!active && !!containerEl.value?.contains(active) && isTypingTarget(active)
}
function onResize() {
  clearTimeout(resizeTimer)
  resizeTimer = setTimeout(() => {
    const view = viewer
    if (!view?.pagesCount) return
    if (!shouldRefit({ width: containerEl.value?.clientWidth ?? 0, fittedWidth, typing: typingInView() })) return
    const wanted = zoom.value
    fitWidth()
    if (wanted !== 1) view.currentScale = baseScale * wanted
  }, 200)
}
onMounted(() => {
  window.addEventListener('resize', onResize)
  // A finger or the mouse let go outside the pages no longer counts (pointersDown).
  window.addEventListener('pointerup', forgetPointer, true)
  window.addEventListener('pointercancel', forgetPointer, true)
})

// ---- adding text, marks and the signature --------------------------------
/** Switches pdf.js's editor mode and waits until it is there (switching from the fields redraws the pages first). */
function editorMode(mode: number): Promise<void> {
  const view = viewer
  const bus = eventBus
  if (!view || !bus || !editors) return Promise.resolve()
  // The getter gives the mode itself (its types say otherwise).
  if (safely(() => (view.annotationEditorMode as unknown as number) === mode) !== false) return Promise.resolve()
  return new Promise((resolve) => {
    const done = ({ mode: reached }: { mode: number }) => {
      if (reached !== mode) return
      bus.off('annotationeditormodechanged', done)
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(() => {
      bus.off('annotationeditormodechanged', done)
      resolve()
    }, 3000)
    bus.on('annotationeditormodechanged', done)
    safely(() => {
      view.annotationEditorMode = { mode }
    })
  })
}

/** New text boxes: the chosen size, in black (applies to the selected text box instead when one is selected). */
function textDefaults(lib: PdfJs) {
  editors?.updateParams(lib.AnnotationEditorParamsType.FREETEXT_SIZE, FONT_SIZES[fontSize.value])
  editors?.updateParams(lib.AnnotationEditorParamsType.FREETEXT_COLOR, '#000000')
}

/** pdf.js marks additions it only reopened from the file as changed: `touched` stays only for real changes. */
function recheckTouched() {
  if (touched.value && !hasChanges()) touched.value = false
}

async function useTool(next: AnnotateTool) {
  const lib = pdfjs
  if (!lib || !editors) return
  if (next === 'signature') {
    padOpen.value = true
    return
  }
  tool.value = next
  await editorMode(editorModeFor(next, lib.AnnotationEditorType))
  // Nothing is selected right after switching, so these are the defaults for new text boxes.
  if (next === 'text') safely(() => textDefaults(lib))
  recheckTouched()
}

/** The size of new text boxes, and of the selected one. */
function chooseFontSize(name: FontSizeName) {
  fontSize.value = name
  const lib = pdfjs
  if (lib) safely(() => editors?.updateParams(lib.AnnotationEditorParamsType.FREETEXT_SIZE, FONT_SIZES[name]))
}

/** The picture of a tick or a cross: black lines on a transparent square, sharp enough for print. */
async function markPicture(kind: MarkKind): Promise<File | null> {
  const known = marks.get(kind)
  if (known) return known
  const size = 96
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const context = canvas.getContext('2d')
  if (!context) return null
  context.strokeStyle = '#000000'
  context.lineWidth = size * 0.11
  context.lineCap = 'round'
  context.lineJoin = 'round'
  for (const line of MARK_LINES[kind]) {
    context.beginPath()
    line.forEach(([x, y], index) => (index === 0 ? context.moveTo(x * size, y * size) : context.lineTo(x * size, y * size)))
    context.stroke()
  }
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
  if (!blob) return null
  const file = new File([blob], kind === 'check' ? 'Haekchen.png' : 'Kreuz.png', { type: 'image/png' })
  marks.set(kind, file)
  return file
}

/**
 * Puts a picture centred on a point of a page, at most `box` points large (it can be moved and resized afterwards).
 * Answers the editor's pdf.js id, or null when nothing was placed.
 */
function placePicture(
  layer: EditorLayer, point: { offsetX: number; offsetY: number }, picture: { file: File; width: number; height: number },
  box: { width: number; height: number },
): string | null {
  if (!isEditorLayer(layer)) {
    disableEditors('the page layer cannot take pictures')
    return null
  }
  const editor = safely(() => layer.createAndAddNewEditor(point, true, { bitmapFile: picture.file }))
  if (!editor) return null
  const [width, height] = layer.pageDimensions
  // pdf.js would show the picture as large as its pixels; the size it should have, before the picture is read.
  Object.assign(editor, stampSize(picture, { width, height }, box))
  return typeof editor.id === 'string' ? editor.id : null
}

// ---- tapping, dragging and the keyboard on the pages ---------------------
/**
 * The pages' pointer events are taken in the capture phase (before pdf.js's own handlers on the pages): a tap on the free
 * page with „Häkchen“ or „Kreuz“ places the mark there, with „Text“ it opens the text dialog (instead of pdf.js's text
 * box); pressing on something added selects and drags it (pressAddition). Pinching, scrolling and dragging place
 * nothing.
 */
const taps = createTapTracker()
/** The pointers (fingers, mouse, pen) down on the pages: dragging is for one only (two fingers pinch). */
const pointersDown = new Set<number>()
const onFreePage = (event: Event) => (event.target as HTMLElement | null)?.classList?.contains('annotationEditorLayer') ?? false
function onPagePointerDown(event: PointerEvent) {
  pointersDown.add(event.pointerId)
  const free = onFreePage(event)
  taps.press(event.pointerId, { x: event.clientX, y: event.clientY }, free && !(event.pointerType === 'mouse' && event.button !== 0))
  forgetTextTap()
  if (pointersDown.size > 1) return endDrag()
  if (pressAddition(event)) return
  // „Text“: the tap opens the dialog (onPageClick); pdf.js would make a text box to type in on the page.
  if (free && tool.value === 'text' && editors) event.stopPropagation()
}
/** A pointer that ended anywhere (also outside the pages) no longer counts. */
function forgetPointer(event: PointerEvent) {
  pointersDown.delete(event.pointerId)
}
function onPagePointerCancel(event: PointerEvent) {
  forgetPointer(event)
  taps.cancel(event.pointerId)
}
async function onPagePointerUp(event: PointerEvent) {
  forgetPointer(event)
  const tapped = taps.release(event.pointerId, { x: event.clientX, y: event.clientY })
  const target = event.target as HTMLElement | null
  const kind = tool.value
  if (kind === 'text' && editors && target && onFreePage(event)) {
    event.stopPropagation()
    if (tapped) noteTextTap(target, event)
    return
  }
  if (!tapped || !editors || (kind !== 'check' && kind !== 'cross') || !target || !onFreePage(event)) return
  const number = Number(target.closest('.page')?.getAttribute('data-page-number'))
  const layer = safely(() => editors?.getLayer(number - 1))
  const point = { offsetX: event.offsetX, offsetY: event.offsetY }
  const file = await markPicture(kind)
  if (!layer || !file) return
  placePicture(layer, point, { file, width: 96, height: 96 }, { width: MARK_POINTS, height: MARK_POINTS })
}

/**
 * „Text“: a tap on the free page waits for its `click`, and the dialog opens there. Opened at the end of the touch
 * already, the phone's mouse events that follow the tap (Android sends them after it) would land on the dialog: they
 * took the focus from the field again (keyboard closed) or hit „Abbrechen“. The click comes last and counts as the
 * person's own action, so the field may take the focus and the keyboard opens.
 */
let textTap: { pageIndex: number; point: { offsetX: number; offsetY: number }; scale: number } | null = null
let textTapTimer: ReturnType<typeof setTimeout> | undefined
/** If a browser sends no click after the tap, the dialog opens anyway (the field then needs a tap for the keyboard). */
const TEXT_TAP_WAIT_MS = 700
function noteTextTap(target: HTMLElement, event: PointerEvent) {
  forgetTextTap()
  const number = Number(target.closest('.page')?.getAttribute('data-page-number'))
  if (!number) return
  textTap = { pageIndex: number - 1, point: { offsetX: event.offsetX, offsetY: event.offsetY }, scale: viewer?.currentScale ?? 1 }
  textTapTimer = setTimeout(openTextTap, TEXT_TAP_WAIT_MS)
}
function forgetTextTap() {
  clearTimeout(textTapTimer)
  textTap = null
}
function onPageClick(event: MouseEvent) {
  if (!textTap) return
  if (tool.value !== 'text' || !onFreePage(event)) return forgetTextTap()
  event.stopPropagation()
  openTextTap()
}
/** The dialog for a new text at the tapped spot. */
function openTextTap() {
  const tap = textTap
  forgetTextTap()
  if (!tap || tool.value !== 'text' || !editors || textPanel.open) return
  safely(() => editors?.unselectAll?.())
  showTextPanel({ mode: 'new', value: '', ...tap, editorId: '' })
}

/** The addition (text box or picture) an event happened on; not pdf.js's resize handles and delete button on it. */
function editorAt(target: EventTarget | null): PdfEditor | null {
  if (!canMove.value || !editors || tool.value === 'fields' || !(target instanceof Element)) return null
  if (target.closest('.resizers, .editToolbar')) return null
  const div = target.closest('.annotationEditorLayer > [id]')
  if (!div || !containerEl.value?.contains(div)) return null
  const editor = safely(() => editors?.getEditor?.(div.id))
  return editor && selectionKind(editor.editorType) ? editor : null
}

/**
 * Pressing on something added: it is selected (frame, bar under the pages) and follows the mouse or the pen at once. A
 * finger drags only what is selected already – so one finger on the page still scrolls; the first tap selects (the
 * selected addition takes the finger: touch-action none, see the styles). pdf.js's own selecting and dragging do not run
 * (they would drag only after a second press, and the page would scroll along).
 */
function pressAddition(event: PointerEvent): boolean {
  const editor = editorAt(event.target)
  if (!editor || (event.pointerType === 'mouse' && event.button !== 0) || editor.isInEditMode?.()) return false
  event.stopPropagation()
  const wasSelected = !!editor.isSelected
  if (!wasSelected) safely(() => editors?.setSelected?.(editor))
  scheduleSelectionRefresh()
  if (event.pointerType !== 'touch' || wasSelected) startDrag(event, editor)
  return true
}

interface Drag {
  pointerId: number
  editor: PdfEditor
  start: { x: number; y: number }
  /** Where the pointer is now (on the screen). */
  point: { x: number; y: number }
  /** Where the addition was grabbed: from its top left corner (CSS pixels); it stays there under the pointer. */
  grab: { x: number; y: number }
  moving: boolean
  /** The next step of scrolling at the edge of the view (requestAnimationFrame), 0 when none. */
  frame: number
  abort: AbortController
}
/** The addition being dragged (window listeners, so the pointer may leave it). */
let drag: Drag | null = null

function startDrag(event: PointerEvent, editor: PdfEditor) {
  endDrag()
  const abort = new AbortController()
  const point = { x: event.clientX, y: event.clientY }
  const box = editor.div?.getBoundingClientRect()
  const grab = box ? { x: point.x - box.left, y: point.y - box.top } : { x: 0, y: 0 }
  drag = { pointerId: event.pointerId, editor, start: point, point, grab, moving: false, frame: 0, abort }
  const options = { capture: true, signal: abort.signal }
  window.addEventListener('pointermove', onDragMove, options)
  window.addEventListener('pointerup', onDragEnd, options)
  window.addEventListener('pointercancel', onDragEnd, options)
  window.addEventListener('blur', () => endDrag(), options)
  // Nothing else moves while a finger drags (also where the browser ignores touch-action).
  if (event.pointerType === 'touch') window.addEventListener('touchmove', onDragTouchMove, { ...options, passive: false })
}
function onDragTouchMove(event: TouchEvent) {
  if (event.touches.length === 1 && event.cancelable) event.preventDefault()
}
/** Moves what is selected with the pointer; near the edge of the view, the view scrolls on (scrollAtEdge). */
function onDragMove(event: PointerEvent) {
  const current = drag
  if (!current || event.pointerId !== current.pointerId) return
  current.point = { x: event.clientX, y: event.clientY }
  if (!current.moving) {
    if (Math.hypot(current.point.x - current.start.x, current.point.y - current.start.y) < DRAG_SLOP) return
    current.moving = true
    safely(() => editors?.setUpDragSession?.())
  }
  followPointer(current)
  scrollAtEdge(current)
}
/**
 * Puts the dragged addition where the pointer wants it (the grabbed spot under the pointer), as far as its page allows
 * (clampMove): stopped at an edge, it follows again as soon as the pointer is back, and after scrolling it is under the
 * pointer again.
 */
function followPointer(current: Drag) {
  const div = current.editor.div
  const page = current.editor.parent?.div
  if (!div || !page) return
  const box = div.getBoundingClientRect()
  const wanted = { x: current.point.x - current.grab.x - box.left, y: current.point.y - current.grab.y - box.top }
  const { dx, dy } = clampMove(box, page.getBoundingClientRect(), wanted.x, wanted.y)
  // Less than half a pixel: nothing to see (pdf.js rounds the position anyway).
  if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return
  // pdf.js moves by page pixels (a turned page has other axes than the screen).
  const [tx, ty] = current.editor.screenToPageTranslation?.(dx, dy) ?? [dx, dy]
  safely(() => editors?.dragSelectedEditors?.(tx, ty))
}
/** While the pointer is near the edge of the view (edgeScroll), the view scrolls on and the addition comes along. */
function scrollAtEdge(current: Drag) {
  if (current.frame) return
  const step = () => {
    current.frame = 0
    const view = containerEl.value
    const div = current.editor.div
    const page = current.editor.parent?.div
    if (drag !== current || !view || !div || !page) return
    const edge = edgeScroll(current.point, view.getBoundingClientRect())
    // Only as far as the addition can still go on its page (it stays there, the view would scroll away from it).
    const { dx, dy } = clampMove(div.getBoundingClientRect(), page.getBoundingClientRect(), edge.dx, edge.dy)
    if (!dx && !dy) return
    const { scrollLeft, scrollTop } = view
    view.scrollLeft += dx
    view.scrollTop += dy
    // At the end of the pages: no further.
    if (view.scrollLeft === scrollLeft && view.scrollTop === scrollTop) return
    followPointer(current)
    current.frame = requestAnimationFrame(step)
  }
  current.frame = requestAnimationFrame(step)
}
function onDragEnd(event: PointerEvent) {
  if (drag && event.pointerId === drag.pointerId) endDrag()
}
/** Ends a drag; a real move becomes one step to undo (pdf.js's endDragSession) and counts as unsaved. */
function endDrag() {
  const current = drag
  if (!current) return
  drag = null
  current.abort.abort()
  cancelAnimationFrame(current.frame)
  if (current.moving && safely(() => editors?.endDragSession?.())) touched.value = true
  scheduleSelectionRefresh()
}

/** A double click (or a double tap) on a text box opens the text dialog; pdf.js would let it be typed in on the page. */
function onPageDblclick(event: MouseEvent) {
  const editor = editorAt(event.target)
  if (!editor) return
  event.preventDefault()
  event.stopPropagation()
  if (selectionKind(editor.editorType) !== 'text') return
  if (!editor.isSelected) safely(() => editors?.setSelected?.(editor))
  openEditText(editor)
}

/**
 * Keys on the pages while something is selected: the arrows move it (Shift: in large steps), Enter on a text box opens
 * the text dialog. pdf.js's own arrow keys (it listens on the window) do not run as well.
 */
function onPageKeydown(event: KeyboardEvent) {
  if (!selection.value || event.altKey || event.ctrlKey || event.metaKey) return
  const target = event.target as HTMLElement | null
  if (!target || isTypingTarget(target) || target.closest('.resizers, .editToolbar')) return
  const direction = arrowDirection(event.key)
  if (direction) {
    event.preventDefault()
    event.stopPropagation()
    nudge(direction, event.shiftKey ? NUDGE_POINTS.big : NUDGE_POINTS.small)
  }
  else if (event.key === 'Enter' && selection.value.kind === 'text' && !event.shiftKey) {
    event.preventDefault()
    event.stopPropagation()
    openEditText()
  }
}

// ---- the selected addition and the bar under the pages ---------------------
function selectedEditor(): PdfEditor | null {
  return (canMove.value ? safely(() => editors?.firstSelectedEditor) : null) ?? null
}

let selectionTimer: ReturnType<typeof setTimeout> | undefined
/** pdf.js says only when the selection starts or ends (not when it moves to another addition): looked up after each step. */
function scheduleSelectionRefresh() {
  clearTimeout(selectionTimer)
  selectionTimer = setTimeout(refreshSelection, 0)
}
function refreshSelection() {
  const editor = selectedEditor()
  const kind = editor ? selectionKind(editor.editorType) : null
  const before = selection.value?.id
  selection.value = editor && kind && editor.div ? { id: editor.id, kind } : null
  const shown = selection.value ? editor : null
  placeGrip(shown)
  watchSize(shown)
  // Newly selected: the bar under the pages takes room from the view, the addition must stay in sight.
  if (shown && shown.id !== before) void nextTick(() => revealSelected(shown))
}

/**
 * Scrolls the view so the selected addition (with its handle) is in sight again after the bar appeared under the
 * pages (revealScroll); not while it is dragged (the view scrolls along there).
 */
function revealSelected(editor: PdfEditor) {
  const view = containerEl.value
  const div = editor.div
  if (!view || !div || drag?.moving || !editor.isSelected) return
  const box = div.getBoundingClientRect()
  const port = view.getBoundingClientRect()
  const side = grip?.parentElement === div ? grip.dataset.side : undefined
  const room = GRIP_SIZE + 8
  const top = box.top - (side === 'above' ? room : 0) - 8
  const bottom = box.bottom + (side === 'below' ? room : 0) + 8
  view.scrollTop += revealScroll(top, bottom, port.top, port.bottom)
}

/**
 * The selected addition changes its size on the screen (a signature or a tick once its picture is read, zooming): the
 * handle is placed again (it may no longer be needed, or be needed now).
 */
let sizeWatch: ResizeObserver | null = null
let watchedDiv: HTMLElement | null = null
function watchSize(editor: PdfEditor | null) {
  const div = editor?.div ?? null
  if (div === watchedDiv) return
  sizeWatch?.disconnect()
  watchedDiv = div
  if (!div || typeof ResizeObserver === 'undefined') return
  sizeWatch ??= new ResizeObserver(() => scheduleSelectionRefresh())
  sizeWatch.observe(div)
}

/** A long press on what is selected would open the phone's menu (and end the drag). */
function onPageContextmenu(event: MouseEvent) {
  if (drag || editorAt(event.target)?.isSelected) event.preventDefault()
}

/** The handle to drag a small selected addition with a finger (inside pdf.js's element of it, so it moves along). */
let grip: HTMLElement | null = null
/** Lucide's „move“ icon. */
const GRIP_ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" '
  + 'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2v20"/><path d="m15 19-3 3-3-3"/>'
  + '<path d="m19 9 3 3-3 3"/><path d="M2 12h20"/><path d="m5 9-3 3 3 3"/><path d="m9 5 3-3 3 3"/></svg>'
function placeGrip(editor: PdfEditor | null) {
  const div = editor?.div
  const page = editor?.parent?.div
  // A turned page or addition gets none (gripSide).
  const rotation = (editor?.rotation ?? 0) % 360 || (editor?.parentRotation ?? 0)
  const side = div && page ? gripSide(div.getBoundingClientRect(), page.getBoundingClientRect(), rotation) : null
  if (!div || !side) return void grip?.remove()
  if (!grip) {
    grip = document.createElement('div')
    grip.className = 'pdf-fill-grip'
    grip.title = t.selection.grip
    grip.setAttribute('aria-hidden', 'true')
    grip.innerHTML = GRIP_ICON
  }
  grip.dataset.side = side
  if (grip.parentElement !== div) div.append(grip)
}

/** Moves what is selected by `points` (pdf.js keeps it inside its page; a series of steps is one step to undo). */
function nudge(direction: Direction, points: number) {
  const editor = selectedEditor()
  if (!editor) return
  const before = [editor.x, editor.y]
  const [dx, dy] = nudgeDelta(direction, points)
  safely(() => editors?.translateSelectedEditors?.(dx, dy))
  if (editor.x !== before[0] || editor.y !== before[1]) touched.value = true
}

/** Holding an arrow button: a step at once, then more while held (HOLD, holdStepPoints). */
let holdTimer: ReturnType<typeof setTimeout> | undefined
function startHold(direction: Direction, event: PointerEvent) {
  if (event.pointerType === 'mouse' && event.button !== 0) return
  stopHold()
  let repeat = 0
  nudge(direction, holdStepPoints(repeat))
  const next = () => {
    repeat++
    nudge(direction, holdStepPoints(repeat))
    holdTimer = setTimeout(next, HOLD.interval)
  }
  holdTimer = setTimeout(next, HOLD.delay)
}
function stopHold() {
  clearTimeout(holdTimer)
  holdTimer = undefined
}
/** The pointer moved already (startHold); a click from the keyboard (Enter, Space) moves one step. */
function arrowClick(direction: Direction, event: MouseEvent) {
  if (event.detail === 0) nudge(direction, NUDGE_POINTS.small)
}
watch(selection, (now) => {
  if (!now) stopHold()
})

/** „Größer“/„Kleiner“: a text one font size up or down (nextTextSize), a picture by PICTURE_STEP around its middle. */
function resizeSelected(step: 1 | -1) {
  const lib = pdfjs
  const editor = selectedEditor()
  const kind = editor ? selectionKind(editor.editorType) : null
  if (!lib || !editor || !kind) return
  if (kind === 'text') {
    const { FREETEXT_SIZE } = lib.AnnotationEditorParamsType
    const current = editor.propertiesToUpdate?.find(([type]) => type === FREETEXT_SIZE)?.[1]
    const size = typeof current === 'number' ? current : FONT_SIZES[fontSize.value]
    const next = nextTextSize(size, step)
    if (next === size) return
    // Applies to the selected text box only (pdf.js), with undo.
    safely(() => editors?.updateParams(FREETEXT_SIZE, next))
    touched.value = true
  }
  else {
    safely(() => scalePicture(editor, step > 0 ? PICTURE_STEP : 1 / PICTURE_STEP))
  }
  scheduleSelectionRefresh()
}
function scalePicture(editor: PdfEditor, factor: number) {
  // pdf.js saves an addition reopened from the file only once it was moved or resized after it noted where it was (its
  // own moving does that); a move by nothing notes it, so the new size is saved too.
  editor.translateInPage?.(0, 0)
  const before: PageBox = { x: editor.x, y: editor.y, width: editor.width, height: editor.height }
  const after = scaledBox(before, factor, editor.rotation ?? 0, editor.pageDimensions)
  if (after.width === before.width && after.height === before.height) return
  const apply = (box: PageBox) => {
    if (!editor.parent || !editor.div) return
    Object.assign(editor, box)
    const [width = 0, height = 0] = editor.parentDimensions ?? []
    // The size in pixels for pdf.js versions that take it; the current one reads it from the editor.
    editor.setDims?.(box.width * width, box.height * height)
    editor.fixAndSetPosition?.()
    editor._onResized?.()
  }
  editors?.addCommands?.({ cmd: () => apply(after), undo: () => apply(before), mustExec: true })
  touched.value = true
}

function unselect() {
  safely(() => editors?.unselectAll?.())
  scheduleSelectionRefresh()
}

// ---- the text dialog -----------------------------------------------------
/**
 * Writing a text: a tap on the page with „Text“ (or „Bearbeiten“ for a selected text box) opens a small dialog with a
 * large field. It is shown and focused right inside the tap's click (showTextPanel, onPageClick) – only then does a
 * phone open its keyboard reliably, which pdf.js's text box on the page (focused a moment later) did not. „Einfügen“
 * puts the text as a pdf.js text box at the tapped spot (with the chosen size, in black, lines kept); „Übernehmen“
 * changes the text box. Typing on the page itself is not offered (a double click opens the dialog too), so it works the
 * same on every device.
 */
const textPanel = reactive({
  open: false, mode: 'new' as 'new' | 'edit', value: '',
  /** New text: the page and the tapped spot (in the page's pixels at `scale`). */
  pageIndex: 0, point: { offsetX: 0, offsetY: 0 }, scale: 1,
  /** Changing a text: its text box. */
  editorId: '',
})
// Unsaved input keeps the page (useUnsavedGuard of the page) from being left without asking; so does a text being
// written in the dialog.
useDirty(() => touched.value || (textPanel.open && !!textPanel.value.trim()))
const textPanelEl = ref<HTMLDivElement | null>(null)
const textAreaEl = ref<HTMLTextAreaElement | null>(null)

function showTextPanel(state: Omit<typeof textPanel, 'open'>) {
  Object.assign(textPanel, state, { open: true })
  const panel = textPanelEl.value
  const area = textAreaEl.value
  if (!panel || !area) return
  // Shown and focused right away, still inside the tap or click (Vue would show the panel only a moment later).
  panel.style.display = ''
  area.value = state.value
  area.focus({ preventScroll: true })
  area.setSelectionRange(area.value.length, area.value.length)
}
function hideTextPanel() {
  textPanel.open = false
}

/** Enter on the page with „Text“ (keyboard): the dialog for a new text in the middle of the page in view. */
function openNewTextInView() {
  const index = pageNumber.value - 1
  const layer = safely(() => editors?.getLayer(index))
  if (!layer) return
  showTextPanel({ mode: 'new', value: '', pageIndex: index, point: visibleMiddle(layer), scale: viewer?.currentScale ?? 1, editorId: '' })
}
/** „Bearbeiten“: the dialog with the text of the selected text box. */
function openEditText(editor = selectedEditor()) {
  if (!editor || selectionKind(editor.editorType) !== 'text') return
  showTextPanel({ mode: 'edit', value: readText(editor), editorId: editor.id, pageIndex: 0, point: { offsetX: 0, offsetY: 0 }, scale: 1 })
}

async function confirmText() {
  const { mode, value, pageIndex, point, scale, editorId } = textPanel
  hideTextPanel()
  if (mode === 'edit') changeText(editorId, value)
  else await insertText(pageIndex, point, scale, value)
  focusPage(mode === 'new' ? pageIndex : null)
}
function cancelText() {
  const { mode, pageIndex } = textPanel
  hideTextPanel()
  focusPage(mode === 'new' ? pageIndex : null)
}
/**
 * After the dialog the focus goes back to the page (else it would be nowhere): to what is selected, else to the page
 * the text was for. The arrow keys and Enter work there again (onPageKeydown).
 */
function focusPage(pageIndex: number | null) {
  const target = selectedEditor()?.div ?? (pageIndex === null ? null : safely(() => editors?.getLayer(pageIndex))?.div)
  if (target?.isConnected) target.focus({ preventScroll: true })
}
/** Keys in the dialog stay there (pdf.js listens on the window: Backspace would delete what is selected on the page). */
function onTextKeydown(event: KeyboardEvent) {
  if (event.key === 'Tab') return
  event.stopPropagation()
  if (event.key === 'Escape') {
    event.preventDefault()
    cancelText()
  }
  else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault()
    void confirmText()
  }
}

/** The text of a text box (one element per line, see textBoxLines). */
function readText(editor: PdfEditor): string {
  return textBoxText([...(editor.editorDiv?.childNodes ?? [])].map(node => node.textContent))
}
/** Puts the text into a text box as pdf.js shows typed lines, and lets pdf.js take it over (commit: size, undo). */
function writeText(editor: PdfEditor, text: string) {
  const box = editor.editorDiv
  if (!(box instanceof HTMLElement) || typeof editor.enableEditMode !== 'function' || typeof editor.commit !== 'function') {
    throw new Error('the text box lacks what the text dialog uses')
  }
  editor.enableEditMode()
  box.replaceChildren(...textBoxLines(text).map((line) => {
    const row = document.createElement('div')
    row.append(line ? document.createTextNode(line) : document.createElement('br'))
    return row
  }))
  editor.commit()
  touched.value = true
  // Selected afterwards, so it can be moved at once (pdf.js does not select it by itself).
  editors?.setSelected?.(editor)
}

/** „Einfügen“: a new text box at the tapped spot, with the chosen size, in black; it is selected afterwards (pdf.js). */
async function insertText(pageIndex: number, point: { offsetX: number; offsetY: number }, scale: number, text: string) {
  const lib = pdfjs
  if (!lib || !editors || !textBoxLines(text).length) return
  // A text box is made in pdf.js's text mode (the tool „Text“ has it; a quick tap may come before the switch is done).
  await editorMode(lib.AnnotationEditorType.FREETEXT)
  const layer = await pageLayer(pageIndex)
  if (!layer || !editors) return
  if (!isEditorLayer(layer)) return disableEditors('the page layer cannot take a text box')
  // The tapped spot at the current zoom.
  const factor = (viewer?.currentScale ?? scale) / scale
  safely(() => {
    editors?.unselectAll?.()
    textDefaults(lib)
    const editor = layer.createAndAddNewEditor({ offsetX: point.offsetX * factor, offsetY: point.offsetY * factor }, false) as PdfEditor | null
    if (editor) writeText(editor, text)
  })
  scheduleSelectionRefresh()
}
/** „Übernehmen“: the changed text into its box; an emptied one is deleted (both undoable). */
function changeText(editorId: string, text: string) {
  const editor = safely(() => editors?.getEditor?.(editorId))
  if (!editor?.parent || !textChanged(readText(editor), text)) return
  if (!textBoxLines(text).length) {
    safely(() => {
      editors?.setSelected?.(editor)
      editors?.delete()
    })
  }
  else {
    safely(() => writeText(editor, text))
  }
  scheduleSelectionRefresh()
}

/** The middle of the visible part of a page's layer, in the layer's own coordinates (as pdf.js places a new picture). */
function visibleMiddle(layer: EditorLayer): { offsetX: number; offsetY: number } {
  const box = layer.div.getBoundingClientRect()
  const view = containerEl.value?.getBoundingClientRect() ?? box
  const left = Math.max(box.left, view.left)
  const right = Math.min(box.right, view.right)
  const top = Math.max(box.top, view.top)
  const bottom = Math.min(box.bottom, view.bottom)
  const x = (left + right) / 2 - box.left
  const y = (top + bottom) / 2 - box.top
  return layer.viewport.rotation % 180 === 0 ? { offsetX: x, offsetY: y } : { offsetX: y, offsetY: x }
}

/** The page's editor layer; a page drawn only just now gets its layer a moment later (waits for it once). */
async function pageLayer(index: number): Promise<EditorLayer | undefined> {
  const found = safely(() => editors?.getLayer(index))
  if (found || !eventBus) return found
  const bus = eventBus
  await new Promise<void>((resolve) => {
    const done = () => {
      bus.off('annotationeditorlayerrendered', done)
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(done, 2000)
    bus.on('annotationeditorlayerrendered', done)
  })
  return safely(() => editors?.getLayer(index))
}

/** The first signature field of the PDF that can be seen (signatureFieldRect), with its page and rectangle; null without. */
async function visibleSignatureField(doc: PDFDocumentProxy): Promise<{ pageIndex: number; rect: number[] } | null> {
  const annotationsOf = new Map<number, Record<string, unknown>[]>()
  for (const field of sigFields) {
    if (field.pageIndex < 0 || field.pageIndex >= doc.numPages) continue
    try {
      if (!annotationsOf.has(field.pageIndex)) {
        annotationsOf.set(field.pageIndex, await (await doc.getPage(field.pageIndex + 1)).getAnnotations() as Record<string, unknown>[])
      }
      const rect = signatureFieldRect(annotationsOf.get(field.pageIndex)!, field.id)
      if (rect) return { pageIndex: field.pageIndex, rect }
    }
    catch {}
  }
  return null
}

/** Filling any PDF: the signature on the page in view, in its middle, to be moved to its place. */
async function placeInView(picture: { file: File; width: number; height: number }, index = pageNumber.value - 1): Promise<string | null> {
  const layer = editors ? await pageLayer(index) : undefined
  return layer ? placePicture(layer, visibleMiddle(layer), picture, SIGNATURE_POINTS) : null
}

/**
 * The sign view: the signature where it belongs (signaturePlacement) – in the PDF's first visible signature field, else
 * at the bottom right of the last page; that page is shown first (its layer exists only once drawn) and the signature
 * scrolled into view. A turned page gets it in the middle of what is visible of it. When that page's layer does not come
 * in time (a long PDF on a slow phone) or placing fails, the signature goes onto the page that was in view before
 * (signatureFallbackPage: its layer is drawn already). If even that fails, placeSignature keeps the drawing and offers
 * „Erneut einfügen“.
 */
async function placeIntended(picture: { file: File; width: number; height: number }): Promise<string | null> {
  const doc = pdf
  if (!doc) return null
  const field = await visibleSignatureField(doc)
  const index = signatureTargetPage(doc.numPages, field)
  const inView = pageNumber.value - 1
  let id: string | null = null
  try {
    const page = await doc.getPage(index + 1)
    const spot = signaturePlacement(page.view, field?.rect ?? null)
    goTo(index + 1)
    const layer = editors ? await pageLayer(index) : undefined
    if (layer) {
      const box = layer.div.getBoundingClientRect()
      const point = layer.viewport.rotation % 360 === 0 ? { offsetX: spot.x * box.width, offsetY: spot.y * box.height } : visibleMiddle(layer)
      id = placePicture(layer, point, picture, spot.box)
    }
  }
  catch {}
  if (!id) {
    const fallback = signatureFallbackPage(index, inView)
    if (fallback === null) return null
    goTo(fallback + 1)
    return placeInView(picture, fallback)
  }
  const placed = id
  nextTick(() => document.getElementById(placed)?.scrollIntoView({ block: 'center', inline: 'nearest' }))
  return id
}

/**
 * The signature from the pad: placed (see placeInView and placeIntended), to be moved if need be. When it cannot be
 * placed, the drawing stays in memory and the message offers „Erneut einfügen“ (no drawing again).
 */
async function placeSignature(picture: { file: File; width: number; height: number }) {
  const lib = pdfjs
  let placed: string | null = null
  if (lib && editors) {
    tool.value = 'select'
    moreChoice.value = null
    await editorMode(lib.AnnotationEditorType.STAMP)
    placed = signing.value ? await placeIntended(picture) : await placeInView(picture)
  }
  if (placed) signatureIds.add(placed)
  else {
    toast.add({
      title: t.signatureFailed, color: 'error',
      actions: [{ label: t.signatureRetry, icon: 'i-lucide-rotate-ccw', color: 'neutral', variant: 'outline', onClick: () => void placeSignature(picture) }],
    })
  }
  signedCount.value = signaturesOnPage()
}

/** The signatures placed here that are still on the page (deleted or undone ones are gone from the annotationStorage). */
function signaturesOnPage(): number {
  const storage = pdf?.annotationStorage
  if (!storage) return 0
  return [...signatureIds].filter(id => storage.getRawValue(id) !== undefined).length
}

function deleteSelected() {
  safely(() => editors?.delete())
}
function undo() {
  safely(() => editors?.undo())
}

/**
 * Enter or Space in the pages (the free page, a selected tick or signature, the scroll box) would make pdf.js's picture
 * editor ask for any image file, and with „Text“ make a text box to type in on the page; the fill view only places its
 * own tick, cross and signature, and texts come from the text dialog: Enter with „Text“ opens it (nothing selected).
 * Typing in a field is left alone; an editor's own Enter handling runs on the editor before this.
 */
function onViewKeydown(event: KeyboardEvent) {
  if ((event.key !== 'Enter' && event.key !== ' ') || !['select', 'text', 'check', 'cross'].includes(tool.value)) return
  const target = event.target as HTMLElement | null
  if (!target || !containerEl.value?.contains(target)) return
  if (isTypingTarget(target)) return
  event.preventDefault()
  event.stopPropagation()
  if (tool.value === 'text' && event.key === 'Enter' && !editorState.value.hasSelection) openNewTextInView()
}

/** A text box being typed in is finished first, so saving and printing take what is on screen. */
function finishEditing() {
  try {
    editors?.commitOrRemove()
  }
  catch {}
}

/** Whether anything was typed or changed (pdf.js also marks additions it only reopened from the file). */
function hasChanges(): boolean {
  const storage = pdf?.annotationStorage
  if (!storage) return false
  try {
    finishEditing()
    const { map, transfer } = storage.serializable as { map: Map<string, unknown> | null; transfer?: { close?: () => void }[] }
    for (const bitmap of transfer ?? []) bitmap.close?.()
    return (map?.size ?? 0) > 0
  }
  catch {
    return true
  }
}

/**
 * A question of the app (ConfirmDialog, outside this modal) is open: moving the focus there makes the modal ask to close
 * (close:prevent), which must not answer it or ask again.
 */
let asking = false
async function ask(message: string, confirmLabel: string, danger: boolean): Promise<boolean> {
  asking = true
  try {
    return await confirm(message, { confirmLabel, danger })
  }
  finally {
    asking = false
  }
}

async function requestClose() {
  if (busy.value || asking) return
  // Esc (or the modal's own closing) while the text dialog is open closes only the text dialog.
  if (textPanel.open) return cancelText()
  recheckTouched()
  if (touched.value && !(await ask(t.unsavedConfirm, t.unsavedLeave, true))) return
  touched.value = false
  open.value = false
}

// ---- printing ------------------------------------------------------------
/** The rendered pages while the browser prints them (removed after printing). */
let printBox: HTMLElement | null = null
/** No page margins of the browser while printing the form (the PDF has its own); only then, not for other prints. */
let printStyle: HTMLStyleElement | null = null
let printUrls: string[] = []
let printMedia: MediaQueryList | null = null
let printTimer: ReturnType<typeof setTimeout> | undefined
/** Some mobile browsers never send „afterprint“: the print view ending or, at the latest, this long ends it too. */
const PRINT_FALLBACK_MS = 10 * 60 * 1000

function onPrintMedia(event: MediaQueryListEvent) {
  if (!event.matches) endPrint()
}

/** Removes the page images (and their memory) and the print-only state; also when the fill view closes. */
function endPrint() {
  document.documentElement.classList.remove('pdf-fill-printing')
  window.removeEventListener('afterprint', endPrint)
  printMedia?.removeEventListener('change', onPrintMedia)
  printMedia = null
  clearTimeout(printTimer)
  for (const image of printBox?.querySelectorAll('img') ?? []) image.removeAttribute('src')
  printBox?.remove()
  printBox = null
  printStyle?.remove()
  printStyle = null
  for (const url of printUrls) URL.revokeObjectURL(url)
  printUrls = []
}

/** Print resolution: sharp for short forms, less memory for long documents (tablets). */
const printDpi = (pages: number) => (pages <= 10 ? 150 : pages <= 30 ? 110 : 80)

/**
 * Prints the pages with the typed values and the additions (drawn as pdf.js prints them), without saving anything. One
 * page at a time is drawn on a canvas, which is emptied right after it became a compressed image; the browser decodes
 * the images only to print them.
 */
async function print() {
  const lib = pdfjs
  const doc = pdf
  if (!lib || !doc || busy.value) return
  busy.value = true
  endPrint()
  finishEditing()
  // Closed (or reopened) meanwhile: the document is gone; stop quietly and drop what was drawn.
  const current = generation
  const stale = () => current !== generation
  try {
    const storage = doc.annotationStorage.print
    const box = document.createElement('div')
    box.className = 'pdf-fill-print'
    const scale = printDpi(doc.numPages) / 72
    for (let number = 1; number <= doc.numPages; number++) {
      const page = await doc.getPage(number)
      const viewport = page.getViewport({ scale })
      const canvas = document.createElement('canvas')
      canvas.width = Math.floor(viewport.width)
      canvas.height = Math.floor(viewport.height)
      await page.render({
        canvas, viewport, intent: 'print', annotationMode: lib.AnnotationMode.ENABLE_STORAGE, printAnnotationStorage: storage,
      }).promise
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
      canvas.width = 0
      canvas.height = 0
      if (!blob) throw new Error('no image')
      const url = URL.createObjectURL(blob)
      printUrls.push(url)
      const image = document.createElement('img')
      image.alt = ''
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve()
        image.onerror = () => reject(new Error('image'))
        image.src = url
      })
      box.append(image)
      if (stale()) return void endPrint()
    }
    if (stale()) return void endPrint()
    printBox = box
    printStyle = document.createElement('style')
    printStyle.textContent = '@page { margin: 0; }'
    document.head.append(printStyle)
    document.body.append(box)
    document.documentElement.classList.add('pdf-fill-printing')
    window.addEventListener('afterprint', endPrint, { once: true })
    printMedia = window.matchMedia('print')
    printMedia.addEventListener('change', onPrintMedia)
    printTimer = setTimeout(endPrint, PRINT_FALLBACK_MS)
    window.print()
  }
  catch {
    endPrint()
    if (!stale()) toast.add({ title: t.printFailed, color: 'error' })
  }
  finally {
    busy.value = false
  }
}

// ---- saving --------------------------------------------------------------
const sheetOpen = ref(false)
const typeList = ref<DocumentTypeDto[]>([])
const typeItems = computed(() => typeList.value.map(type => ({ label: type.name, value: type.id })))
const folders = computed(() => usableFolders(can))
const folderItems = computed(() => folders.value.map(folder => ({ label: de.personnel.folders[folder], value: folder })))
const sheet = reactive({ typeId: 0, folder: 'correspondence' as EmployeeDocumentFolder, title: '', documentDate: todayIso(), confidential: false })
/** A new copy for an info visit or an applicant: only its title is asked. */
const visitTarget = computed(() => props.target?.kind === 'infoVisit' || props.target?.kind === 'applicant')

async function startSave() {
  if (busy.value || !pdf) return
  finishEditing()
  if (props.submit) return void startSubmit(props.submit)
  if (props.replace) return void persist({ mode: 'replace', ...props.replace })
  const target = props.target
  if (!target) return
  Object.assign(sheet, { title: fillTitle(props.source.title, todayIso()), documentDate: todayIso() })
  if (target.kind === 'child') {
    try {
      typeList.value = await $fetch<DocumentTypeDto[]>('/api/document-types')
    }
    catch (error) {
      return void toast.add({ title: errorMessage(error), color: 'error' })
    }
    const type = defaultDocumentType(typeList.value, props.source.title)
    Object.assign(sheet, { typeId: type?.id ?? 0, confidential: type?.confidentialDefault ?? false })
  }
  else if (target.folder && folders.value.includes(target.folder)) {
    sheet.folder = target.folder
  }
  else {
    if (!folders.value.includes(sheet.folder)) sheet.folder = folders.value[0] ?? 'correspondence'
  }
  sheetOpen.value = true
}

/** A new copy starts out with the confidentiality of its type. */
function onType(typeId: number) {
  sheet.typeId = typeId
  sheet.confidential = typeList.value.find(type => type.id === typeId)?.confidentialDefault ?? false
}

function saveFromSheet() {
  const target = props.target
  if (!target) return
  const title = sheet.title.trim()
  if (target.kind === 'child') {
    void persist({ mode: 'new-child', childId: target.id, meta: { typeId: sheet.typeId, title, documentDate: sheet.documentDate, confidential: sheet.confidential } })
  }
  else if (target.kind === 'infoVisit' || target.kind === 'applicant') {
    void persist({ mode: 'new-visit', kind: target.kind, visitId: target.id, title })
  }
  else {
    // A Pflichtdokument is linked only while its copy goes into the type's folder.
    const requiredTypeId = target.requiredTypeId !== undefined && sheet.folder === target.folder ? target.requiredTypeId : undefined
    void persist({ mode: 'new-employee', employeeId: target.id, meta: { folder: sheet.folder, title, documentDate: sheet.documentDate, note: '' }, requiredTypeId })
  }
}

/** `submit`: the checks and the question first, then the PDF (with the footer, if any) to the handler. */
async function startSubmit(submit: NonNullable<typeof props.submit>) {
  if (submit.needsSignature && signaturesOnPage() === 0) return void toast.add({ title: de.signRequests.signatureMissing, color: 'warning' })
  if (submit.confirm && !(await ask(submit.confirm, submit.label, false))) return
  const lib = pdfjs
  const doc = pdf
  if (!lib || !doc || busy.value) return
  busy.value = true
  const storage = doc.annotationStorage
  try {
    finishEditing()
    if (submit.footer) {
      const page = await doc.getPage(doc.numPages)
      storage.setValue(FOOTER_STORAGE_KEY, footerAnnotation(lib.AnnotationEditorType.FREETEXT, doc.numPages - 1, page.view, submit.footer(new Date())))
    }
    const bytes = await doc.saveDocument()
    if (bytes.length > MAX_DOCUMENT_BYTES) return void toast.add({ title: t.tooLarge, color: 'error' })
    await submit.handler(new Blob([bytes], { type: 'application/pdf' }))
    touched.value = false
    open.value = false
  }
  catch (error) {
    toast.add({ title: errorMessage(error), color: 'error' })
  }
  finally {
    // The footer is written only into the copy that was handed over.
    if (submit.footer) storage.remove(FOOTER_STORAGE_KEY)
    busy.value = false
  }
}

/** The second action: the view closes without saving (nothing of it is kept). */
function runSecondary() {
  const action = props.secondary
  if (!action || busy.value) return
  touched.value = false
  open.value = false
  action.handler()
}

async function persist(save: FillSave) {
  const doc = pdf
  if (!doc || busy.value) return
  busy.value = true
  try {
    finishEditing()
    const bytes = await doc.saveDocument()
    // The server checks the size and the file again.
    if (bytes.length > MAX_DOCUMENT_BYTES) return void toast.add({ title: t.tooLarge, color: 'error' })
    const request = fillSaveRequest(save, new Blob([bytes], { type: 'application/pdf' }))
    const result = await $fetch<{ id?: number } | null>(request.url, { method: request.method, body: request.body })
    touched.value = false
    sheetOpen.value = false
    toast.add({ title: de.common.saved, color: 'success' })
    open.value = false
    emit('saved', { id: result?.id ?? null, linked: save.mode === 'new-employee' && save.requiredTypeId !== undefined })
  }
  catch (error) {
    toast.add({ title: errorMessage(error), color: 'error' })
  }
  finally {
    busy.value = false
  }
}

watch(open, (isOpen) => {
  if (isOpen) void load()
  else release()
}, { immediate: true })
onBeforeUnmount(() => {
  window.removeEventListener('resize', onResize)
  window.removeEventListener('pointerup', forgetPointer, true)
  window.removeEventListener('pointercancel', forgetPointer, true)
  clearTimeout(resizeTimer)
  endPrint()
  release()
})

const subtitle = computed(() => props.subtitle ?? (props.target ? t.forTarget(props.target.name) : props.replace ? t.editing : ''))
const toolHint = computed(() => {
  // The sign view says what to do in its note (also while moving the signature); text, tick and cross from „Mehr“ still
  // explain themselves.
  if (signing.value && !['text', 'check', 'cross'].includes(tool.value)) return ''
  return tool.value === 'fields' && !hasFields.value ? '' : t.toolHint[tool.value]
})
/** The note above the page: in the sign view after placing the signature the next step („Absenden“). */
const hintShown = computed(() => (signing.value && signedCount.value > 0 && props.submit?.placedHint ? props.submit.placedHint : props.hint))
</script>

<template>
  <UModal
    v-model:open="open" fullscreen :dismissible="false" :title="source.title" :description="subtitle || source.title"
    @close:prevent="requestClose"
  >
    <template #content>
      <!--
        pdf.js listens on the whole document while an editing tool is on: copy/cut/paste and dropped files would become
        pictures on the page and block copying in the inputs. Stopped here (the browser's own copy and paste stay).
      -->
      <div
        class="relative flex h-full min-h-0 flex-col bg-gray-100" @copy.stop @cut.stop @paste.stop @dragover.prevent.stop @drop.prevent.stop
        @keydown="onViewKeydown"
      >
        <header class="flex flex-wrap items-center gap-2 border-b border-gray-200 bg-white px-3 py-2">
          <div :class="layout.titleBlock">
            <h2 :class="layout.title">{{ source.title }}</h2>
            <p v-if="subtitle" class="truncate text-sm text-gray-600">{{ subtitle }}</p>
          </div>
          <div class="flex flex-wrap items-center gap-1.5">
            <UButton
              v-if="!noPrint" color="neutral" variant="outline" icon="i-lucide-printer" :label="t.print" :disabled="busy || status !== 'ready'"
              :class="layout.print" @click="print"
            />
            <UButton
              v-if="secondary" color="neutral" variant="outline" :icon="secondary.icon" :label="secondary.label" :disabled="busy"
              @click="runSecondary"
            />
            <!-- In the sign view the second step: outlined until a signature is placed. -->
            <UButton
              :icon="submit?.icon ?? 'i-lucide-save'" :label="submit?.label ?? t.save" :loading="busy && !sheetOpen" :disabled="busy || status !== 'ready'"
              :variant="signing && !signedCount ? 'outline' : 'solid'" @click="startSave"
            />
            <UButton color="neutral" variant="ghost" icon="i-lucide-x" :aria-label="t.close" :title="t.close" :disabled="busy" @click="requestClose" />
          </div>
        </header>

        <div v-if="status === 'ready'" class="border-b border-gray-200 bg-white px-2 py-1.5">
          <!--
            The tools: they wrap onto a second row rather than hide off-screen. The sign view starts with the big
            „Unterschreiben“ (opens the pad) and has the rest under „Mehr“; on a phone „Löschen“ and „Rückgängig“ are
            icons there (named for screen readers and as tooltip).
          -->
          <div role="toolbar" :aria-label="t.tools" class="flex flex-wrap items-center gap-1">
            <UButton
              v-if="signing && submit?.startLabel" size="lg" icon="i-lucide-signature" :label="submit.startLabel" class="shrink-0"
              :variant="signedCount ? 'outline' : 'solid'" :disabled="!editorsReady" @click="useTool('signature')"
            />
            <UButton
              v-for="entry in toolGroups.main" :key="entry" size="sm" :icon="TOOL_ICONS[entry]" :label="t.tool[entry]"
              :color="tool === entry ? 'primary' : 'neutral'" :variant="tool === entry ? 'soft' : 'ghost'" class="shrink-0"
              :aria-pressed="entry === 'signature' ? undefined : tool === entry" :disabled="!editorsReady && entry !== 'fields'"
              @click="useTool(entry)"
            />
            <UDropdownMenu v-if="moreItems.length" :items="moreItems" :content="{ align: 'start' }">
              <UButton
                size="sm" :icon="moreChosen ? TOOL_ICONS[moreChosen] : 'i-lucide-ellipsis'" :label="moreChosen ? t.tool[moreChosen] : t.more"
                trailing-icon="i-lucide-chevron-down" :color="moreChosen ? 'primary' : 'neutral'" :variant="moreChosen ? 'soft' : 'ghost'"
                class="shrink-0" :title="t.moreTools" :aria-label="moreChosen ? `${t.more}: ${t.tool[moreChosen]}` : t.moreTools" :disabled="!editorsReady"
              />
            </UDropdownMenu>
            <span class="mx-1 h-6 w-px shrink-0 bg-gray-200" aria-hidden="true" />
            <UButton
              size="sm" color="neutral" variant="ghost" icon="i-lucide-trash-2" :label="t.deleteItem" :title="t.deleteItemHint" class="shrink-0"
              :aria-label="t.deleteItem" :ui="signing ? { label: 'max-sm:sr-only' } : undefined" :disabled="!editorState.hasSelection" @click="deleteSelected"
            />
            <UButton
              size="sm" color="neutral" variant="ghost" icon="i-lucide-undo-2" :label="t.undo" :title="t.undo" :aria-label="t.undo" class="shrink-0"
              :ui="signing ? { label: 'max-sm:sr-only' } : undefined" :disabled="!editorState.canUndo" @click="undo"
            />
          </div>
          <div v-if="tool === 'text'" role="group" :aria-label="t.fontSize" class="mt-1 flex items-center gap-1 text-sm">
            <span class="px-1 text-gray-600">{{ t.fontSize }}:</span>
            <UButton
              v-for="name in (['small', 'normal', 'large'] as const)" :key="name" size="xs" :label="t.fontSizes[name]"
              :color="fontSize === name ? 'primary' : 'neutral'" :variant="fontSize === name ? 'soft' : 'ghost'" :aria-pressed="fontSize === name"
              @click="chooseFontSize(name)"
            />
          </div>
          <p v-if="toolHint" class="mt-1 px-1 text-xs text-gray-600" aria-live="polite">{{ toolHint }}</p>
        </div>

        <div v-if="pageCount" class="flex flex-wrap items-center justify-center gap-1.5 border-b border-gray-200 bg-white px-3 py-1 text-sm">
          <UButton color="neutral" variant="ghost" icon="i-lucide-chevron-left" :aria-label="t.previousPage" :disabled="pageNumber <= 1" @click="goTo(pageNumber - 1)" />
          <span class="min-w-28 text-center tabular-nums" aria-live="polite">{{ t.page(pageNumber, pageCount) }}</span>
          <UButton color="neutral" variant="ghost" icon="i-lucide-chevron-right" :aria-label="t.nextPage" :disabled="pageNumber >= pageCount" @click="goTo(pageNumber + 1)" />
          <span class="mx-2 h-5 w-px bg-gray-200" aria-hidden="true" />
          <UButton color="neutral" variant="ghost" icon="i-lucide-zoom-out" :aria-label="t.zoomOut" :title="t.zoomOut" :disabled="zoom <= ZOOMS[0] + 0.001" @click="zoomBy(-1)" />
          <UButton color="neutral" variant="ghost" :label="`${Math.round(zoom * 100)} %`" :aria-label="t.zoomFit" :title="t.zoomFit" @click="zoomFit" />
          <UButton color="neutral" variant="ghost" icon="i-lucide-zoom-in" :aria-label="t.zoomIn" :title="t.zoomIn" :disabled="zoom >= ZOOMS[ZOOMS.length - 1]! - 0.001" @click="zoomBy(1)" />
        </div>

        <UAlert v-if="replace && status === 'ready'" class="rounded-none" color="info" variant="soft" :title="replace.kind === 'child' || replace.kind === 'employee' ? t.replaceHint[replace.kind] : t.replaceHint.visit" />
        <UAlert v-if="hintShown && status === 'ready'" class="rounded-none" color="info" variant="soft" :title="hintShown" />
        <UAlert v-if="status === 'ready' && editorsUnavailable" class="rounded-none" color="warning" variant="soft" :title="t.toolsUnavailable" />
        <UAlert v-else-if="status === 'ready' && !hasFields && !hintShown" class="rounded-none" color="info" variant="soft" :title="t.noFields" />

        <div class="relative min-h-0 flex-1">
          <p v-if="status === 'loading'" class="p-4 text-sm text-gray-600">{{ t.opening }}</p>
          <p v-else-if="status === 'failed'" class="p-4 text-sm text-red-700" role="alert">{{ t.failed }}</p>
          <!-- pdf.js's viewer needs an absolutely placed scroll box with the pages' box as its first child. -->
          <div
            v-show="status === 'ready'" ref="containerEl" class="pdf-fill-view absolute inset-0 overflow-auto" :class="{ 'pdf-fill-movable': canMove }"
            @pointerdown.capture="onPagePointerDown" @pointerup.capture="onPagePointerUp" @pointercancel.capture="onPagePointerCancel"
            @click.capture="onPageClick" @dblclick.capture="onPageDblclick" @contextmenu.capture="onPageContextmenu"
            @keydown.capture="onPageKeydown" @focusin="scheduleSelectionRefresh"
          >
            <div ref="viewerEl" class="pdfViewer" />
          </div>
        </div>

        <!--
          What is selected on the page: move it with the arrows (held: further), make it larger or smaller, change a text,
          delete it. The buttons are large enough for a finger; pressing them does not take the focus from the page (the
          arrow keys keep working there).
        -->
        <div
          v-if="status === 'ready' && selection" role="toolbar" :aria-label="t.selection.label"
          class="flex flex-wrap items-center justify-center gap-1 border-t border-gray-200 bg-white px-2 py-1.5"
        >
          <div class="flex items-center gap-1">
            <UButton
              v-for="direction in (['left', 'up', 'down', 'right'] as const)" :key="direction" size="lg" color="neutral" variant="outline"
              :icon="ARROW_ICONS[direction]" :aria-label="t.selection.move[direction]" :title="t.selection.move[direction]" class="pdf-fill-hold"
              @pointerdown="startHold(direction, $event)" @mousedown.prevent @pointerup="stopHold" @pointerleave="stopHold" @pointercancel="stopHold"
              @contextmenu.prevent @click="arrowClick(direction, $event)"
            />
          </div>
          <span class="mx-1 h-6 w-px shrink-0 bg-gray-200" aria-hidden="true" />
          <UButton
            size="lg" color="neutral" variant="ghost" icon="i-lucide-minus" :label="t.selection.smaller" :aria-label="t.selection.smallerLabel"
            :title="t.selection.smallerLabel" :ui="{ label: 'max-sm:sr-only' }" @mousedown.prevent @click="resizeSelected(-1)"
          />
          <UButton
            size="lg" color="neutral" variant="ghost" icon="i-lucide-plus" :label="t.selection.larger" :aria-label="t.selection.largerLabel"
            :title="t.selection.largerLabel" :ui="{ label: 'max-sm:sr-only' }" @mousedown.prevent @click="resizeSelected(1)"
          />
          <UButton
            v-if="selection.kind === 'text'" size="lg" color="neutral" variant="ghost" icon="i-lucide-pencil" :label="t.selection.edit"
            :aria-label="t.selection.editLabel" :title="t.selection.editLabel" @click="openEditText()"
          />
          <UButton
            size="lg" color="neutral" variant="ghost" icon="i-lucide-trash-2" :label="t.deleteItem" :title="t.deleteItemHint"
            :ui="{ label: 'max-sm:sr-only' }" @mousedown.prevent @click="deleteSelected"
          />
          <UButton size="lg" color="neutral" variant="ghost" icon="i-lucide-x" :aria-label="t.selection.done" :title="t.selection.done" @click="unselect" />
          <p class="w-full text-center text-xs text-gray-600 max-sm:hidden">{{ t.selection.moveHint }}</p>
        </div>

        <!--
          The text dialog (showTextPanel): part of the page, not a separate modal, so it can be shown and focused within
          the tap itself (the phone's keyboard opens). Above everything of the fill view; at the top, clear of the keyboard.
        -->
        <div
          v-show="textPanel.open" ref="textPanelEl" class="absolute inset-0 z-50 flex items-start justify-center bg-black/40 p-3 sm:items-center"
          @pointerdown.self.prevent @keydown="onTextKeydown"
        >
          <form
            role="dialog" aria-modal="true" aria-labelledby="pdf-fill-text-title" class="w-full max-w-lg rounded-lg bg-white p-4 shadow-xl"
            @submit.prevent="confirmText"
          >
            <h3 id="pdf-fill-text-title" class="mb-2 font-semibold">{{ textPanel.mode === 'edit' ? t.textDialog.editTitle : t.textDialog.newTitle }}</h3>
            <label for="pdf-fill-text-input" class="sr-only">{{ t.textDialog.label }}</label>
            <!-- At least 16 px: a phone would zoom in on a smaller text field. -->
            <textarea
              id="pdf-fill-text-input" ref="textAreaEl" v-model="textPanel.value" rows="4" maxlength="2000" autocomplete="off"
              autocapitalize="sentences" class="block w-full resize-y rounded-md border border-gray-300 p-2 text-base focus:border-primary focus:outline-2 focus:outline-primary"
            />
            <p class="mt-1 text-xs text-gray-600">{{ textPanel.mode === 'edit' ? t.textDialog.editHint : t.textDialog.hint }}</p>
            <div class="mt-3 flex flex-wrap justify-end gap-2">
              <UButton type="button" color="neutral" variant="ghost" :label="de.common.cancel" @click="cancelText" />
              <UButton
                type="submit" :icon="textPanel.mode === 'edit' ? 'i-lucide-check' : 'i-lucide-type'"
                :label="textPanel.mode === 'edit' ? t.textDialog.apply : t.textDialog.insert"
                :disabled="textPanel.mode === 'new' && !textPanel.value.trim()"
              />
            </div>
          </form>
        </div>
      </div>

      <PdfSignaturePad v-model:open="padOpen" @done="placeSignature" />

      <UModal v-model:open="sheetOpen" :title="t.saveTitle" :dismissible="!busy">
        <template #body>
          <form
            class="grid gap-3 sm:grid-cols-2" @submit.prevent="saveFromSheet" @copy.stop @cut.stop @paste.stop
            @dragover.prevent.stop @drop.prevent.stop
          >
            <p class="text-sm text-gray-600 sm:col-span-2">
              {{ target?.kind === 'child' ? t.saveToChild(target.name) : visitTarget ? t.saveToVisit(target?.name ?? '') : t.saveToEmployee(target?.name ?? '') }}
            </p>
            <template v-if="target?.kind === 'child'">
              <p v-if="!typeList.length" class="text-sm text-gray-600 sm:col-span-2">{{ de.childDocuments.noTypes }}</p>
              <UFormField v-else :label="de.childDocuments.type" required>
                <USelect :model-value="sheet.typeId" :items="typeItems" class="w-full" @update:model-value="onType(Number($event))" />
              </UFormField>
            </template>
            <UFormField v-else-if="!visitTarget" :label="t.folder" required>
              <USelect v-model="sheet.folder" :items="folderItems" class="w-full" />
            </UFormField>
            <UFormField v-if="!visitTarget" :label="de.childDocuments.date" required>
              <DateTextInput v-model="sheet.documentDate" :label="de.childDocuments.date" class="w-full" required />
            </UFormField>
            <UFormField :label="de.childDocuments.title" class="sm:col-span-2" required>
              <UInput v-model="sheet.title" maxlength="200" class="w-full" required />
            </UFormField>
            <UFormField v-if="target?.kind === 'child'" :label="de.childDocuments.visibility" class="sm:col-span-2">
              <USelect
                :model-value="sheet.confidential ? 'confidential' : 'all'"
                :items="[{ label: de.childDocuments.all, value: 'all' }, { label: de.childDocuments.confidential, value: 'confidential' }]"
                class="w-full" @update:model-value="sheet.confidential = $event === 'confidential'"
              />
            </UFormField>
            <div class="flex gap-2 sm:col-span-2">
              <UButton type="submit" :label="t.save" :loading="busy" :disabled="busy || (target?.kind === 'child' && !typeList.length)" />
              <UButton type="button" color="neutral" variant="ghost" :label="de.common.cancel" :disabled="busy" @click="sheetOpen = false" />
            </div>
          </form>
        </template>
      </UModal>
    </template>
  </UModal>
</template>

<style>
/*
 * pdf.js's viewer styles (pdfjs-dist/web/pdf_viewer.css) come with the fill view; here only what differs: light colours
 * always, pinching handled by the viewer (not the browser), and of the editors' small toolbar only the delete button
 * (no colours, alt text or comments).
 */
/* pdf.js's styles set `:root { color-scheme: light dark }`; the app stays light (doubled for precedence). */
:root:root {
  color-scheme: light;
}
.pdf-fill-view {
  color-scheme: only light;
  touch-action: pan-x pan-y;
}
.pdf-fill-view .editToolbar :is(.colorPicker, .basicColorPicker, .altText, .comment, .divider) {
  display: none !important;
}
/* The editor layer's large font size (pdf.js scales text boxes with it) would push the delete icon off its button. */
.pdf-fill-view .editToolbar {
  font-size: 12px;
  line-height: 1;
}
.pdf-fill-view .editToolbar .basic::before {
  vertical-align: top;
}
.pdf-fill-view .annotationLayer :is(.popupAnnotation, .popup) {
  display: none;
}
/*
 * What is selected: a clear frame (outline and shadow do not change its size, which pdf.js measures), and it takes the
 * finger (no scrolling or zooming while dragging it). Not selected, a text box lets one finger scroll the page like
 * everything else (pdf.js would take the finger there too).
 */
.pdf-fill-view .annotationEditorLayer .selectedEditor {
  outline: 2px solid var(--ui-primary) !important;
  outline-offset: 2px;
  box-shadow: 0 0 0 6px color-mix(in srgb, var(--ui-primary) 20%, transparent);
  touch-action: none;
  /* A long press while dragging: no menu of the phone (see onPageContextmenu). */
  -webkit-touch-callout: none;
}
.pdf-fill-view .annotationEditorLayer .freeTextEditor:not(.selectedEditor) {
  touch-action: pan-x pan-y;
}
/* With the bar under the pages (canMove) pdf.js's small delete button at the addition is not needed (and the handle
   would cover it). */
.pdf-fill-view.pdf-fill-movable .editToolbar {
  display: none !important;
}
/* The handle to drag a small selected addition with a finger (placeGrip): at least 44 × 44 px, below or above it. */
.pdf-fill-view .pdf-fill-grip {
  position: absolute;
  left: 50%;
  width: 44px;
  height: 44px;
  margin-left: -22px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 9999px;
  background: var(--ui-primary);
  color: #fff;
  box-shadow: 0 1px 4px rgb(0 0 0 / 0.3);
  cursor: move;
  touch-action: none;
  pointer-events: auto;
  user-select: none;
}
.pdf-fill-view .pdf-fill-grip[data-side='below'] {
  top: calc(100% + 8px);
}
.pdf-fill-view .pdf-fill-grip[data-side='above'] {
  bottom: calc(100% + 8px);
}
/* The arrow buttons are held down: no scrolling, text selection or long-press menu on them. */
.pdf-fill-hold {
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
}

/* Printing the filled form: only the rendered pages, one per sheet. */
.pdf-fill-print {
  display: none;
}
@media print {
  html.pdf-fill-printing body > *:not(.pdf-fill-print) {
    display: none !important;
  }
  html.pdf-fill-printing .pdf-fill-print {
    display: block;
  }
  html.pdf-fill-printing .pdf-fill-print img {
    display: block;
    width: 100%;
    height: auto;
    break-after: page;
  }
  html.pdf-fill-printing .pdf-fill-print img:last-child {
    break-after: auto;
  }
}
</style>
