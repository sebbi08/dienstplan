// Types of xlsxReader.mjs (plain JavaScript, run in the worker thread of server/lib/xlsxWorker.mjs).

export interface XlsxLimits {
  maxZipEntries: number
  /** Unpacked bytes of one part. */
  maxEntryBytes: number
  /** Unpacked bytes of all parts read. */
  maxUnpackedBytes: number
  /** Rows with a value (the headings included). */
  maxRows: number
  maxColumns: number
  maxCellChars: number
  /** Characters of all cells together. */
  maxTotalChars: number
}

/** A row of the sheet: its number in Excel and its cells by column (A = 0); only rows with a value. */
export interface XlsxRow {
  line: number
  cells: string[]
}

export class XlsxError extends Error {
  constructor(status: number, code: string, details?: Record<string, unknown>)
  status: number
  code: string
  details?: Record<string, unknown>
}

export interface XmlToken {
  kind: 1 | 2 | 3
  name?: string
  selfClosing?: boolean
  start?: number
  end?: number
  cdata?: boolean
  attrStart?: number
  attrEnd?: number
}

export const OPEN: 1
export const CLOSE: 2
export const TEXT: 3

export class XmlScanner {
  constructor(xml: string)
  next(): XmlToken | null
  text(token: XmlToken): string
  attributes(token: XmlToken): Map<string, string>
}

export function decodeXml(text: string): string
export function isDateFormatCode(code: string): boolean
export function serialToIso(serial: number, date1904: boolean): string | null
export function isZip(data: Buffer): boolean
export function readXlsxSheet(data: Buffer, limits: XlsxLimits): XlsxRow[]
