import { ONBOARDING_LIMITS, onboardingTableRows } from '../../shared/domain/onboarding'
import type { OnboardingFileDto } from '../../shared/types/api'
import { ServiceError } from '../lib/errors'
import { readListFile, sheetProblemText } from './childImport'

/**
 * An Excel (.xlsx) or CSV file read into rows for the preview, one entry per sheet that holds anything – read like „Kinder
 * übernehmen“ (readListFile: the same limits and errors), nothing is stored. A sheet over a limit is listed with the
 * reason; 422 onboarding_file_no_steps when no sheet has a step.
 */
export async function readOnboardingFile(file: { data: Buffer; filename: string }): Promise<OnboardingFileDto> {
  const { raw, fileName } = await readListFile(file).catch((error: unknown) => {
    // The text of this limit speaks of the list of children.
    if (error instanceof ServiceError && error.code === 'child_import_too_big') throw new ServiceError(413, 'onboarding_file_too_big')
    throw error
  })
  const sheets = raw.map((sheet) => {
    if (sheet.problem) return { name: sheet.name, rows: [], unusable: sheetProblemText(sheet.problem.code, sheet.problem.details) }
    const rows = onboardingTableRows(sheet.rows.map(row => row.cells))
    const steps = rows.filter(row => row.kind === 'step').length
    if (steps > ONBOARDING_LIMITS.steps) return { name: sheet.name, rows: [], unusable: `Zu viele Schritte (höchstens ${ONBOARDING_LIMITS.steps})` }
    return { name: sheet.name, rows, unusable: null }
  }).filter(sheet => sheet.unusable !== null || sheet.rows.some(row => row.kind === 'step'))
  if (sheets.length === 0) throw new ServiceError(422, 'onboarding_file_no_steps')
  return { fileName, sheets }
}
