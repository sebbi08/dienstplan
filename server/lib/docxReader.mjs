// „Einarbeitungs-Checklisten“: a small, defensive reader for the paragraphs and tables of a Word file (.docx, Office Open
// XML), without a library. Built on the ZIP reader and the forward XML scanner of xlsxReader.mjs (the same limits, no DTD,
// no entities of the file's own); runs in the same worker thread (server/lib/xlsxWorker.mjs), so the Dockerfile copies
// this file too.
//
// Only what a list needs is read: the text of each paragraph and whether it is a heading, a title or a list entry (by its
// own numbering or by its style), and the rows of each table with the text of their cells. Left out: deleted text of
// tracked changes, text boxes, fields, notes, headers and footers, pictures, tables of contents.

import { CLOSE, OPEN, TEXT, XlsxError, XmlScanner, openZip } from './xlsxReader.mjs'

const tooBig = () => new XlsxError(413, 'child_import_too_big')

/** Left out with everything inside. */
const SKIPPED = new Set(['del', 'moveFrom', 'txbxContent', 'Fallback', 'pPrChange', 'rPrChange', 'tblPrChange', 'trPrChange', 'tcPrChange', 'sectPr'])

/** Whether a switch like <w:tblHeader/> is on („w:val“ missing, 1, true, on). */
const isOn = value => value === undefined || !['0', 'false', 'off'].includes(value)

/** Outline levels 0–8 are headings, 9 is body text. */
const isOutline = value => value !== undefined && /^[0-8]$/.test(value)

/**
 * What a paragraph style says, by id: a heading (outline level, or named „heading 1“ / „Überschrift 1“), a title, a table
 * of contents, a list – its own or that of the style it is based on.
 */
function paragraphStyles(xml) {
  const styles = new Map()
  if (xml === null) return () => 'plain'
  const scanner = new XmlScanner(xml)
  let style = null
  for (let token = scanner.next(); token; token = scanner.next()) {
    if (token.kind !== OPEN) continue
    if (token.name === 'style') {
      const id = scanner.attributes(token).get('styleId')
      style = { kind: null, basedOn: null }
      if (id !== undefined && !styles.has(id)) styles.set(id, style)
    }
    else if (style) {
      const value = () => scanner.attributes(token).get('val')
      if (token.name === 'name') {
        const name = (value() ?? '').toLowerCase()
        if (/^(?:heading|überschrift) ?\d/.test(name)) style.kind = 'heading'
        else if (/^(?:title|subtitle|titel|untertitel)$/.test(name)) style.kind = 'title'
        else if (/^(?:toc|verzeichnis|inhaltsverzeichnis)\b/.test(name)) style.kind = 'toc'
      }
      else if (token.name === 'basedOn') style.basedOn = value() ?? null
      else if (token.name === 'outlineLvl' && style.kind === null && isOutline(value())) style.kind = 'heading'
      else if (token.name === 'numId' && style.kind === null && value() !== '0') style.kind = 'list'
    }
  }
  return (id) => {
    // A chain of styles is short; a loop made on purpose ends here.
    for (let step = 0, at = id; step < 20 && at; step++) {
      const found = styles.get(at)
      if (!found) break
      if (found.kind) return found.kind
      at = found.basedOn
    }
    return 'plain'
  }
}

/** The main document's part: named by the package's relations (Word Online: word/document2.xml), else word/document.xml. */
function documentPart(reader) {
  const rels = reader.text('_rels/.rels')
  if (rels !== null) {
    const scanner = new XmlScanner(rels)
    for (let token = scanner.next(); token; token = scanner.next()) {
      if (token.kind !== OPEN || token.name !== 'Relationship') continue
      const attrs = scanner.attributes(token)
      const target = (attrs.get('Target') ?? '').replace(/^\//, '')
      if ((attrs.get('Type') ?? '').endsWith('/officeDocument') && reader.has(target)) return target
    }
  }
  return 'word/document.xml'
}

/**
 * The paragraphs with text and the tables of a Word file in their order (a table inside a cell counts as that cell's
 * text). A paragraph longer than `maxCellChars`, or such a cell, is cut there; line breaks stay as „\n“. 413
 * child_import_too_big over `maxTotalRows` paragraphs and rows, `maxColumns` cells of a row, `maxTotalCells` cells or
 * `maxTotalChars` characters; 400 child_import_file_broken for a file without a document part.
 */
export function readDocxBlocks(data, limits) {
  const reader = openZip(data, limits)
  const part = documentPart(reader)
  const xml = reader.text(part)
  if (xml === null) throw new XlsxError(400, 'child_import_file_broken')
  const styleKind = paragraphStyles(reader.text(`${part.slice(0, part.lastIndexOf('/') + 1)}styles.xml`))

  const blocks = []
  let count = 0
  let cells = 0
  let chars = 0
  const counted = (text) => {
    chars += text.length
    if (chars > limits.maxTotalChars) throw tooBig()
    return text
  }
  const countOne = () => {
    if (++count > limits.maxTotalRows) throw tooBig()
  }

  let tables = 0
  let table = null
  let row = null
  let cell = null
  let paragraph = null
  let inRun = 0
  let inText = false
  let skipping = null
  const append = (text) => {
    if (paragraph && paragraph.text.length < limits.maxCellChars) paragraph.text += text.slice(0, limits.maxCellChars - paragraph.text.length)
  }
  const finishParagraph = () => {
    if (!paragraph) return
    const { text, style, numbered, outline } = paragraph
    paragraph = null
    if (text.trim() === '') return
    if (tables > 0) {
      if (cell !== null && cell.length < limits.maxCellChars) cell = `${cell}${cell === '' ? '' : '\n'}${text}`.slice(0, limits.maxCellChars)
      return
    }
    const kind = styleKind(style)
    if (kind === 'toc') return
    countOne()
    blocks.push({
      kind: 'text', text: counted(text),
      style: kind === 'title' ? 'title' : kind === 'heading' || outline ? 'heading' : (numbered ?? kind === 'list') ? 'list' : 'plain',
    })
  }
  const finishCell = () => {
    if (cell === null || !row) return
    if (row.cells.length >= limits.maxColumns || ++cells > limits.maxTotalCells) throw tooBig()
    row.cells.push(counted(cell))
    cell = null
  }
  const finishRow = () => {
    finishCell()
    if (row && table && row.cells.length > 0) {
      countOne()
      table.rows.push(row)
    }
    row = null
  }
  const finishTable = () => {
    finishRow()
    if (table && table.rows.length > 0) blocks.push(table)
    table = null
  }

  const scanner = new XmlScanner(xml)
  for (let token = scanner.next(); token; token = scanner.next()) {
    if (skipping) {
      if (token.name !== skipping.name) continue
      if (token.kind === OPEN && !token.selfClosing) skipping.depth++
      else if (token.kind === CLOSE && --skipping.depth === 0) skipping = null
      continue
    }
    if (token.kind === TEXT) {
      if (inText) append(scanner.text(token))
      continue
    }
    const { name } = token
    if (token.kind === CLOSE) {
      if (name === 't') inText = false
      else if (name === 'r') inRun = Math.max(0, inRun - 1)
      else if (name === 'p') finishParagraph()
      else if (name === 'tbl' && tables > 0) {
        tables--
        if (tables === 0) finishTable()
      }
      else if (tables === 1 && name === 'tc') finishCell()
      else if (tables === 1 && name === 'tr') finishRow()
      continue
    }
    if (token.selfClosing) {
      if (paragraph && inRun > 0) {
        if (name === 'br' || name === 'cr') append('\n')
        else if (name === 'tab') append(' ')
        else if (name === 'noBreakHyphen') append('-')
        // A sign of a symbol font, in lists nearly always a tick box.
        else if (name === 'sym') append('☐')
        continue
      }
      if (paragraph && !paragraph.text) {
        if (name === 'pStyle') paragraph.style = scanner.attributes(token).get('val') ?? null
        else if (name === 'numId') paragraph.numbered = scanner.attributes(token).get('val') !== '0'
        else if (name === 'outlineLvl') paragraph.outline = isOutline(scanner.attributes(token).get('val'))
      }
      else if (row && tables === 1 && name === 'tblHeader') row.header = isOn(scanner.attributes(token).get('val'))
      continue
    }
    if (SKIPPED.has(name)) skipping = { name, depth: 1 }
    else if (name === 't') inText = inRun > 0
    else if (name === 'r') inRun++
    else if (name === 'p') {
      finishParagraph()
      paragraph = { text: '', style: null, numbered: null, outline: false }
      inRun = 0
      inText = false
    }
    else if (name === 'tbl') {
      finishParagraph()
      if (tables++ === 0) table = { kind: 'table', rows: [] }
    }
    else if (tables === 1 && name === 'tr') {
      finishRow()
      row = { header: false, cells: [] }
    }
    else if (tables === 1 && name === 'tc') {
      finishCell()
      cell = ''
    }
  }
  finishParagraph()
  if (tables > 0) finishTable()
  return blocks
}
