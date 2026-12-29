import { testZip, type TestZipEntry } from './xlsx'

const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;')

/** A paragraph; `style` a style id of `docx`'s styles, `numbered` gives it a numbering of its own. */
export const wordP = (text: string, options: { style?: string; numbered?: boolean } = {}) =>
  `<w:p><w:pPr>${options.style ? `<w:pStyle w:val="${options.style}"/>` : ''}${options.numbered ? '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>' : ''}</w:pPr>`
  + `<w:r><w:t xml:space="preserve">${escape(text)}</w:t></w:r></w:p>`

/** A table of texts, each cell one paragraph. */
export const wordTable = (rows: string[][]) =>
  `<w:tbl><w:tblPr/>${rows.map(cells => `<w:tr>${cells.map(cell => `<w:tc><w:tcPr/>${wordP(cell)}</w:tc>`).join('')}</w:tr>`).join('')}</w:tbl>`

const STYLES = `<?xml version="1.0" encoding="UTF-8"?><w:styles xmlns:w="w">
<w:style w:type="paragraph" w:styleId="berschrift1"><w:name w:val="heading 1"/></w:style>
<w:style w:type="paragraph" w:styleId="Eigene"><w:name w:val="Eigene"/><w:basedOn w:val="berschrift1"/></w:style>
<w:style w:type="paragraph" w:styleId="Titel"><w:name w:val="Title"/></w:style>
<w:style w:type="paragraph" w:styleId="Verzeichnis1"><w:name w:val="toc 1"/></w:style>
<w:style w:type="paragraph" w:styleId="Aufzhlung"><w:name w:val="List Bullet"/><w:pPr><w:numPr><w:numId w:val="3"/></w:numPr></w:pPr></w:style>
</w:styles>`

/** A small Word file (.docx) with this body; `part` the path of the main document (Word Online: word/document2.xml). */
export function testDocx(body: string, options: { part?: string; extra?: TestZipEntry[]; document?: Partial<TestZipEntry> } = {}): Buffer {
  const part = options.part ?? 'word/document.xml'
  return testZip([
    { name: '[Content_Types].xml', data: '<Types/>' },
    { name: '_rels/.rels', data: `<Relationships><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="${part}"/></Relationships>` },
    { name: 'word/styles.xml', data: STYLES },
    { name: part, data: `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="w"><w:body>${body}</w:body></w:document>`, ...options.document },
    ...(options.extra ?? []),
  ])
}
