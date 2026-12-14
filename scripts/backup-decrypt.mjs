// Entschlüsselt eine Sicherung (`*.sicherung`) zu einer normalen Datenbank-Datei – für das Wiederherstellen
// (docs/BETRIEB.md § 6). Ohne Abhängigkeiten, läuft mit `node` allein, auch im Container:
//
//   docker compose run --rm --entrypoint node dienstplan scripts/backup-decrypt.mjs /data/backups/app-2026-10-05.sicherung /data/restore.db
//
// Das Sicherungs-Passwort wird im Terminal abgefragt (ohne Anzeige) oder aus der Umgebungsvariable BACKUP_PASSWORD
// gelesen. Die Zieldatei entsteht erst, wenn die ganze Sicherung geprüft ist (eine beschädigte oder unvollständige Datei
// hinterlässt nichts); eine vorhandene Zieldatei wird nicht überschrieben. Das Dateiformat steht in
// server/lib/backupCrypto.mjs, das auch der Server benutzt.
import { existsSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { BackupCryptoError, decryptFile, keysForFile } from '../server/lib/backupCrypto.mjs'

export const MESSAGES = {
  wrong_password: 'Das Passwort ist falsch. Bitte noch einmal versuchen (Groß- und Kleinschreibung beachten).',
  damaged: 'Die Datei ist beschädigt oder unvollständig. Nimm eine andere Sicherung (z. B. die vom Vortag).',
  not_a_backup: 'Das ist keine verschlüsselte Sicherung. Eine Datei mit der Endung .db ist nicht verschlüsselt und braucht diesen Schritt nicht.',
  unsupported_version: 'Diese Sicherung stammt aus einer neueren Version des Dienstplans. Bitte erst den Dienstplan aktualisieren.',
}

/**
 * What the keys typed so far make of the password (the terminal prompt without echo): Enter or Strg+D ends it, Strg+C
 * aborts, Backspace removes the last character, escape sequences (arrow keys, Pos1, Entf) and other control characters
 * are ignored. Returns { typed, done, abort }.
 */
export function typeKeys(typed, chunk) {
  let text = typed
  const keys = chunk.replace(/\u001b(\[[0-9;?]*[ -/]*[@-~]|O.|.)?/g, '')
  for (const char of keys) {
    if (char === '\r' || char === '\n' || char === '\u0004') return { typed: text, done: true, abort: false }
    if (char === '\u0003') return { typed: '', done: true, abort: true }
    if (char === '\u007f' || char === '\b') text = [...text].slice(0, -1).join('')
    else if (char >= ' ') text += char
  }
  return { typed: text, done: false, abort: false }
}

/** Reads the password in the terminal without showing it; from stdin as one line when no terminal is attached. */
function askPassword(prompt) {
  const input = process.stdin
  if (!input.isTTY) {
    return new Promise((resolve, reject) => {
      let data = ''
      input.setEncoding('utf8')
      input.on('data', (chunk) => { data += chunk })
      input.on('end', () => resolve(data.replace(/\r?\n$/, '')))
      input.on('error', reject)
    })
  }
  return new Promise((resolve) => {
    process.stderr.write(prompt)
    let typed = ''
    input.setRawMode(true)
    input.setEncoding('utf8')
    input.resume()
    const onData = (chunk) => {
      const state = typeKeys(typed, chunk)
      typed = state.typed
      if (!state.done) return
      input.setRawMode(false)
      input.pause()
      input.off('data', onData)
      process.stderr.write('\n')
      if (state.abort) process.exit(130)
      resolve(typed)
    }
    input.on('data', onData)
  })
}

export async function main(args = process.argv.slice(2), env = process.env) {
  const [input, output] = args
  if (!input || !output) {
    console.error('Aufruf: node scripts/backup-decrypt.mjs <sicherung.sicherung> <ziel.db>')
    return 2
  }
  if (!existsSync(input)) {
    console.error(`Die Datei ${input} gibt es nicht.`)
    return 2
  }
  if (existsSync(output)) {
    console.error(`Die Zieldatei ${output} gibt es schon. Bitte einen anderen Namen wählen oder die Datei erst löschen.`)
    return 2
  }
  const password = env.BACKUP_PASSWORD ?? await askPassword('Sicherungs-Passwort: ')
  try {
    console.error('Prüfe das Passwort …')
    const keys = await keysForFile(input, password)
    console.error('Entschlüssele die Sicherung …')
    await decryptFile(input, output, keys)
  }
  catch (error) {
    if (error instanceof BackupCryptoError) {
      console.error(MESSAGES[error.code] ?? error.message)
      return 1
    }
    // Ordinary file errors (no such folder, no permission, disk full): a plain message instead of a stack trace.
    if (error?.code && error?.syscall) {
      console.error(`Konnte nicht schreiben: ${error.path ?? output} (${error.code}). Gibt es den Ordner, darf das Programm dort schreiben, und ist genug Platz frei?`)
      return 1
    }
    throw error
  }
  console.error(`Fertig: ${output}`)
  return 0
}

// Run only when started as a script (the tests import main).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main()
}
