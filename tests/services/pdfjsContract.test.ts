import { readFileSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { EDITOR_MANAGER_METHODS, EDITOR_MOVE_METHODS, FOOTER_STORAGE_KEY } from '../../app/utils/pdfAnnotate'

/**
 * The parts of pdf.js the fill view (app/components/pdf/FillDialog.vue) relies on beyond pdf.js's typed API. pdfjs-dist
 * is pinned (package.json, renovate.json); after an update this test fails if one of them is gone or renamed, before
 * anyone finds out in the browser. (The fill view also checks them at run time and keeps the fields working without
 * the tools; see the report „Fix round 1“.)
 */
const require = createRequire(import.meta.url)
const root = dirname(require.resolve('pdfjs-dist/package.json'))
const source = (path: string) => readFileSync(join(root, path), 'utf8')

describe('pdf.js contract of the fill view', () => {
  it('exports the classes and methods the tools call', async () => {
    const lib = await import('pdfjs-dist/legacy/build/pdf.mjs')
    expect(typeof lib.TouchManager).toBe('function')
    for (const name of EDITOR_MANAGER_METHODS) expect(typeof lib.AnnotationEditorUIManager.prototype[name as keyof typeof lib.AnnotationEditorUIManager.prototype], name).toBe('function')
    expect(typeof (lib.AnnotationEditorUIManager.prototype as unknown as { unselectAll: unknown }).unselectAll).toBe('function')
    expect(typeof lib.AnnotationEditorLayer.prototype.createAndAddNewEditor).toBe('function')
    expect(Object.getOwnPropertyDescriptor(lib.AnnotationEditorLayer.prototype, 'pageDimensions')?.get).toBeTypeOf('function')
    expect(lib.AnnotationEditorType).toMatchObject({ NONE: 0, FREETEXT: expect.any(Number), STAMP: expect.any(Number), DISABLE: -1 })
    expect(lib.AnnotationEditorParamsType).toMatchObject({ FREETEXT_SIZE: expect.any(Number), FREETEXT_COLOR: expect.any(Number) })
  }, 30_000)

  it('has the viewer events, the mode setter and the options the fill view uses', () => {
    const viewer = source('legacy/web/pdf_viewer.mjs')
    for (const event of ['annotationeditoruimanager', 'annotationeditormodechanged', 'annotationlayerrendered', 'annotationeditorlayerrendered',
      'pagesinit', 'pagerendered', 'pagechanging', 'scalechanging']) {
      expect(viewer, event).toContain(`"${event}"`)
    }
    expect(viewer).toContain('set annotationEditorMode({')
    expect(viewer).toMatch(/abortSignal\b/)
    const lib = source('legacy/build/pdf.mjs')
    expect(lib).toContain('src.BinaryDataFactory')
    expect(lib).toContain('"switchannotationeditormode"')
    expect(lib).toContain('"annotationeditorparamschanged"')
    expect(lib.includes('"editingstateschanged"') || lib.includes('"annotationeditorstateschanged"')).toBe(true)
    // The footer line of a signed copy (Zu unterschreiben) is a value of its own in annotationStorage: pdf.js writes only
    // keys with its editor prefix, and the value is taken out again after saving.
    const prefix = /const AnnotationEditorPrefix = "([^"]+)"/.exec(source('legacy/build/pdf.worker.mjs'))?.[1]
    expect(prefix && FOOTER_STORAGE_KEY.startsWith(prefix)).toBe(true)
    expect(lib).toMatch(/class AnnotationStorage \{[\s\S]{0,3000}\n {2}remove\(key\) \{/)
    // „Unterschreiben“ counts the placed signatures still there by their editor id in annotationStorage: deleting or
    // undoing an editor takes its value out (removeEditor), and the editor's id is that key.
    expect(lib).toMatch(/\n {2}removeEditor\(editor\) \{[\s\S]{0,800}annotationStorage\?\.remove\(editor\.id\)/)
    expect(lib).toMatch(/\n {2}addToAnnotationStorage\(editor\) \{[\s\S]{0,200}annotationStorage\.setValue\(editor\.id, editor\)/)
    // The stamp editor keeps a width set before its picture is read (the size of tick, cross and signature).
    expect(lib).toMatch(/#createCanvas\(\) \{[\s\S]{0,300}if \(this\.width\)/)
  })

  it('has what the fill view uses to select, drag, nudge and resize what was added, and to write a text box', async () => {
    const lib = await import('pdfjs-dist/legacy/build/pdf.mjs')
    const manager = lib.AnnotationEditorUIManager.prototype as unknown as Record<string, unknown>
    for (const name of EDITOR_MOVE_METHODS) expect(typeof manager[name], name).toBe('function')
    expect(Object.getOwnPropertyDescriptor(lib.AnnotationEditorUIManager.prototype, 'firstSelectedEditor')?.get).toBeTypeOf('function')
    const code = source('legacy/build/pdf.mjs')
    // Every editor (AnnotationEditor): its kind, position and size as shares of the page, made visible again after a change.
    const editor = /\nclass AnnotationEditor \{[\s\S]*?\n\}\n/.exec(code)?.[0] ?? ''
    for (const member of ['get editorType() {', 'get propertiesToUpdate() {', 'screenToPageTranslation(x, y) {', 'get parentDimensions() {',
      'setDims(', 'fixAndSetPosition(', 'isInEditMode() {', 'isSelected = false;', 'get parentRotation() {']) {
      expect(editor, member).toContain(member)
    }
    // „Größer“/„Kleiner“ of a picture reopened from the file: pdf.js saves it again only when it was moved or resized after
    // noting where it was; a move by nothing (translateInPage(0, 0)) notes it, the size is compared with that.
    expect(editor).toMatch(/\n {2}translateInPage\(x, y\) \{\s*this\.#initialRect \|\|= \[this\.x, this\.y, this\.width, this\.height\];/)
    expect(editor).toMatch(/get _hasBeenResized\(\) \{\s*return !!this\.#initialRect && \(this\.#initialRect\[2\] !== this\.width/)
    const stamp = /\nclass StampEditor extends AnnotationEditor \{[\s\S]*?\n\}\n/.exec(code)?.[0] ?? ''
    expect(stamp).toMatch(/#hasElementChanged\(serialized\) \{[\s\S]{0,600}!this\._hasBeenResized/)
    // The text box (FreeTextEditor): its lines are elements of `editorDiv`; commit() reads them from there (with undo).
    const freeText = /\nclass FreeTextEditor extends AnnotationEditor \{[\s\S]*?\n\}\n/.exec(code)?.[0] ?? ''
    expect(freeText).toContain('this.editorDiv = document.createElement("div")')
    expect(freeText).toMatch(/\n {2}enableEditMode\(\) \{/)
    expect(freeText).toMatch(/\n {2}commit\(\) \{[\s\S]{0,300}#extractText\(\)/)
    expect(freeText).toMatch(/#extractText\(\) \{[\s\S]{0,200}this\.editorDiv\.childNodes/)
    expect(freeText).toContain('static _type = "freetext"')
    expect(/\nclass StampEditor extends AnnotationEditor \{[\s\S]{0,2000}static _type = "stamp"/.test(code)).toBe(true)
  }, 30_000)

  it('bundles the decoder and font files pdf.js asks for, and they exist in pdfjs-dist', () => {
    const files = readFileSync(join(import.meta.dirname, '../../app/utils/pdfjsFiles.ts'), 'utf8')
    const imports = [...files.matchAll(/from 'pdfjs-dist\/([^']+)\?url'/g)].map(match => match[1]!)
    expect(imports.length).toBeGreaterThanOrEqual(4)
    for (const path of imports) expect(existsSync(join(root, path)), path).toBe(true)
    const worker = source('legacy/build/pdf.worker.mjs')
    for (const name of ['jbig2.wasm', 'openjpeg.wasm', 'FoxitDingbats.pfb', 'FoxitSymbol.pfb']) {
      expect(worker, name).toContain(`"${name}"`)
      expect(files, name).toContain(`'${name}'`)
    }
  })
})
