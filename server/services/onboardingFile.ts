import { CHILD_IMPORT_LIMITS } from '../../shared/domain/childImport'
import { ONBOARDING_LIMITS, onboardingDocument, onboardingTableRows, type OnboardingRow, type OnboardingSheet } from '../../shared/domain/onboarding'
import type { OnboardingFileDto } from '../../shared/types/api'
import { ServiceError } from '../lib/errors'
import { readWordBlocks, zipEntryNames } from '../lib/xlsx'
import { readListFile, sheetProblemText } from './childImport'

/** The refusals of „Kinder übernehmen“, whose texts speak of Excel and of children. */
const OWN_CODES: Record<string, string> = {
  child_import_too_big: 'onboarding_file_too_big', child_import_file_type: 'onboarding_file_type', child_import_file_xls: 'onboarding_file_old',
  child_import_file_broken: 'onboarding_file_broken', child_import_file_slow: 'onboarding_file_slow',
}

/**
 * A Word file (.docx) is a ZIP archive with parts in word/, an Excel file one with xl/workbook.xml – told by the names in
 * the archive's directory (an Excel table inside a Word file is a part word/embeddings/…). A broken archive is left to the
 * Excel reader, which refuses it.
 */
function isWordFile(data: Buffer): boolean {
  try {
    const names = zipEntryNames(data, CHILD_IMPORT_LIMITS)
    return !names.includes('xl/workbook.xml') && names.some(name => name.startsWith('word/'))
  }
  catch {
    return false
  }
}

/** One sheet of the preview, or why it cannot be taken (too many steps). */
function sheetOf(name: string, rows: OnboardingRow[]): OnboardingSheet {
  const steps = rows.filter(row => row.kind === 'step').length
  return steps > ONBOARDING_LIMITS.steps
    ? { name, rows: [], unusable: `Zu viele Schritte (höchstens ${ONBOARDING_LIMITS.steps})` }
    : { name, rows, unusable: null }
}

async function readSheets(file: { data: Buffer; filename: string }): Promise<OnboardingFileDto> {
  const L = CHILD_IMPORT_LIMITS
  if (file.data.length <= L.maxFileBytes && isWordFile(file.data)) {
    const fileName = file.filename.replace(/^.*[\\/]/, '').slice(0, 200)
    const { rows, title, intro, confirmation } = onboardingDocument(await readWordBlocks(file.data, L))
    return { fileName, sheets: [sheetOf(fileName.replace(/\.[^.]*$/, ''), rows)], title, intro, confirmation }
  }
  const { raw, fileName } = await readListFile(file)
  const sheets = raw.map(sheet => (sheet.problem
    ? { name: sheet.name, rows: [], unusable: sheetProblemText(sheet.problem.code, sheet.problem.details) }
    : sheetOf(sheet.name, onboardingTableRows(sheet.rows.map(row => row.cells)))))
  return { fileName, sheets, title: '', intro: '', confirmation: '' }
}

/**
 * A Word (.docx), Excel (.xlsx) or CSV file read into rows for the preview, one entry per sheet that holds anything – read
 * like „Kinder übernehmen“ (readListFile: the same limits, one file at a time in a worker thread), nothing is stored. A
 * Word file is one entry and may bring a title, a „Hinweis zur Nutzung“ and the text of a „Bestätigung“
 * (onboardingDocument). A sheet over a limit is listed with the reason; 422 onboarding_file_no_steps when none has a step.
 */
export async function readOnboardingFile(file: { data: Buffer; filename: string }): Promise<OnboardingFileDto> {
  const read = await readSheets(file).catch((error: unknown) => {
    const code = error instanceof ServiceError ? OWN_CODES[error.code] : undefined
    if (error instanceof ServiceError && code) throw new ServiceError(error.statusCode, code)
    throw error
  })
  const sheets = read.sheets.filter(sheet => sheet.unusable !== null || sheet.rows.some(row => row.kind === 'step'))
  if (sheets.length === 0) throw new ServiceError(422, 'onboarding_file_no_steps')
  return { ...read, sheets }
}
