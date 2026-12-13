import { readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { todayIso } from '../../shared/domain/dates'
import { createBackup } from '../services/backup'
import { logAccess } from '../services/accessLog'

export default defineServiceHandler(async (event) => {
  // The file holds everything, including contract data and password hashes: Träger only.
  const user = await requirePermission(event, 'backup.download', { facility: 'none' })
  const file = join(tmpdir(), `dienstplan-${Date.now()}.db`)
  await createBackup(useSqlite(), file)
  const data = await readFile(file)
  await rm(file)
  // Written after the copy was taken: the backup holds the log up to this download, not its own line.
  logAccess(useDb(), user, { action: 'list.backup' })
  setResponseHeaders(event, {
    'Content-Type': 'application/vnd.sqlite3',
    'Content-Disposition': `attachment; filename="dienstplan-${todayIso()}.db"`,
  })
  return data
})
