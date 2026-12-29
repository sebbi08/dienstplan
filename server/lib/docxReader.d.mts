// Types of docxReader.mjs (plain JavaScript, run in the worker thread of server/lib/xlsxWorker.mjs).
import type { WordBlock } from '../../shared/domain/onboarding'
import type { XlsxLimits } from './xlsxReader.mjs'

export function readDocxBlocks(data: Buffer, limits: XlsxLimits): WordBlock[]
