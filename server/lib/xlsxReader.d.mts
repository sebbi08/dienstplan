// Types of xlsxReader.mjs (plain JavaScript, run in the worker thread of server/lib/xlsxWorker.mjs).

export interface XlsxLimits {
  maxZipEntries: number
  /** Unpacked bytes of one part. */
  maxEntryBytes: number
  /** Unpacked bytes of all parts read. */
  maxUnpackedBytes: number
  /** Sheets listed in the workbook. */
  maxSheets: number
  /** Rows with a value of one sheet (the headings included). */
  maxRows: number
  maxColumns: number
  maxCellChars: number
  /** Characters of all cells of all sheets together. */
  maxTotalChars: number
  /** Rows with a value of all sheets together. */
  maxTotalRows: number
  /** Cells as stored (the empty ones left of a value too) of all sheets together. */
  maxTotalCells: number
}

/** A row of the sheet: its number in Excel and its cells by column (A = 0); only rows with a value. */
export interface XlsxRow {
  line: number
  cells: string[]
}

/** A worksheet: its name (unique), whether it is hidden, its rows; `problem` when a limit of one sheet left it without rows. */
export interface XlsxSheet {
  name: string
  hidden: boolean
  rows: XlsxRow[]
  problem: { code: string; details: Record<string, unknown> } | null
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
/** The archive's parts as text (null for one it does not hold), within the limits. */
export function openZip(data: Buffer, limits: XlsxLimits): { has(name: string): boolean; text(name: string): string | null }
/** The names of the archive's parts, from its directory alone; [] when it is no ZIP. */
export function zipEntryNames(data: Buffer, limits: XlsxLimits): string[]
export function readXlsxWorkbook(data: Buffer, limits: XlsxLimits): XlsxSheet[]
