import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import { accessLog } from '../../server/db/schema'
import { ServiceError } from '../../server/lib/errors'
import {
  accessActorOf, accessLogCsv, childSubject, employeeSubject, facilityName, listAccessLog, logAccess, logPinAttempt,
  monthsBefore, printAccessLog, purgeAccessLog, tabletPersonActor, userSubject,
} from '../../server/services/accessLog'
import { login, verifyOwnPassword } from '../../server/services/auth'
import { runDaily } from '../../server/services/dailyRun'
import { CATEGORY_LOG_LABELS } from '../../server/services/retentionOverview'
import { setPin, verifyEmployeePin } from '../../server/services/terminal'
import {
  ACCESS_ACTION_LABELS, ACCESS_LOG_PAGE_SIZE, ACCESS_LOG_PRINT_MAX, FOLDER_LOG_LABELS, UNKNOWN_USERNAME,
} from '../../shared/domain/accessLog'
import type { SessionUser } from '../../shared/types/api'
import { addChild, addEmployee, addFacility, addUser, asChildViewer, createTestDb, TEST_PASSWORD } from '../helpers/fixtures'

/**
 * The Zugriffsprotokoll (server/services/accessLog.ts): who did what with whose record, as whom (account, tablet person,
 * tablet), deduplicated within 10 minutes for opening and changing, deleted after 12 months by the daily run, read by
 * filter – and never a content.
 */
const NOW = new Date('2026-12-13T09:00:00.000Z')
const minutesLater = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000)
const rows = (db: Db) => db.select().from(accessLog).all()

describe('the access log', () => {
  let db: Db
  let provider: SessionUser
  let leitung: SessionUser
  let anna: number
  let child: number

  beforeEach(() => {
    db = createTestDb()
    provider = addUser(db, 'traeger', 'provider')
    anna = addEmployee(db, 'Anna Schmidt')
    leitung = addUser(db, 'leitung', 'admin', anna)
    child = addChild(db, 1, { firstName: 'Mia', lastName: 'Müller' })
  })

  describe('who is written as the actor', () => {
    it('names an office account by its linked employee, else by its user name, and the device „eigener Zugang“', () => {
      expect(accessActorOf(db, leitung)).toEqual({ userId: leitung.id, name: 'Anna Schmidt', device: 'office', facilityId: 1 })
      expect(accessActorOf(db, provider)).toMatchObject({ userId: provider.id, name: 'traeger', device: 'office' })
    })

    it('names the tablet without a PIN „Tablet ‹Einrichtung›“, and the person who unlocked it with their PIN', () => {
      const tablet = addUser(db, 'tablet', 'terminal', null, 1)
      expect(accessActorOf(db, tablet)).toEqual({ userId: tablet.id, name: `Tablet ${facilityName(db, 1)}`, device: 'tablet', facilityId: 1 })
      // A child viewer at the tablet carries the unlocking person.
      const atTablet = { ...asChildViewer(leitung), name: 'Anna Schmidt', onTablet: true }
      expect(accessActorOf(db, atTablet)).toEqual({ userId: leitung.id, name: 'Anna Schmidt', device: 'tablet', facilityId: 1 })
      // A person without an account: their name, no account.
      const helper = addEmployee(db, 'Hilfe Ohnekonto')
      expect(tabletPersonActor(db, 1, helper)).toEqual({ userId: null, name: 'Hilfe Ohnekonto', device: 'tablet', facilityId: 1 })
      expect(tabletPersonActor(db, 1, anna)).toEqual({ userId: leitung.id, name: 'Anna Schmidt', device: 'tablet', facilityId: 1 })
    })

    it('writes the try that locks a PIN once, whatever the PIN was for, and an unlock try on a locked PIN once a minute', () => {
      setPin(db, 1, anna, '482915')
      const tablet = addUser(db, 'tablet', 'terminal', null, 1) as SessionUser & { facilityId: number }
      const unlock = (at: Date) => logPinAttempt(db, tablet, anna, 'Kinder', () => verifyEmployeePin(db, anna, '000000', at), at)
      for (let index = 0; index < 4; index++) expect(() => unlock(minutesLater(index / 10))).toThrow('pin_invalid')
      // The fifth wrong PIN locks it: written by the PIN check, not a second time by the unlock.
      expect(() => unlock(minutesLater(0.5))).toThrow()
      // Trying again while locked: at most once a minute.
      for (const at of [0.6, 0.7, 0.8, 1.7]) expect(() => unlock(minutesLater(at))).toThrow()
      expect(rows(db).map(row => row.detail)).toEqual([
        'Kinder, falsche PIN', 'Kinder, falsche PIN', 'Kinder, falsche PIN', 'Kinder, falsche PIN',
        'falsche PIN, jetzt gesperrt', 'Kinder, PIN gesperrt', 'Kinder, PIN gesperrt',
      ])
      // Stamping locks a PIN too: the lock is written all the same.
      const ben = addEmployee(db, 'Ben Stempel')
      setPin(db, 1, ben, '482915')
      for (let index = 0; index < 5; index++) expect(() => verifyEmployeePin(db, ben, '000000', NOW)).toThrow()
      expect(rows(db).filter(row => row.subjectLabel === 'Ben Stempel').map(row => [row.actorName, row.detail]))
        .toEqual([['Tablet', 'falsche PIN, jetzt gesperrt']])
    })

    it('writes a tablet unlock as the person, a wrong PIN as the tablet on the person whose PIN was tried', () => {
      const tablet = addUser(db, 'tablet', 'terminal', null, 1) as SessionUser & { facilityId: number }
      expect(logPinAttempt(db, tablet, anna, 'Kinder', () => 'ok', NOW)).toBe('ok')
      expect(() => logPinAttempt(db, tablet, anna, 'Kinder', () => {
        throw new ServiceError(401, 'pin_invalid')
      }, minutesLater(1))).toThrow('pin_invalid')
      // Not on the list of the tablet: no attempt with a PIN, nothing written.
      expect(() => logPinAttempt(db, tablet, anna, 'Kinder', () => {
        throw new ServiceError(403, 'forbidden')
      }, minutesLater(2))).toThrow('forbidden')
      expect(rows(db).map(row => [row.action, row.actorName, row.device, row.subjectLabel, row.detail])).toEqual([
        ['access.tabletUnlock', 'Anna Schmidt', 'tablet', 'Anna Schmidt', 'Kinder'],
        ['access.tabletUnlockFailed', `Tablet ${facilityName(db, 1)}`, 'tablet', 'Anna Schmidt', 'Kinder, falsche PIN'],
      ])
    })
  })

  describe('writing', () => {
    it('writes who, when, device, action and whose record, in the facility of the record', () => {
      const other = addFacility(db, 'Kita Zwei')
      const otherChild = addChild(db, other, { firstName: 'Ben', lastName: 'Berg' })
      expect(logAccess(db, provider, { action: 'child.open', subject: childSubject(db, otherChild) }, NOW)).toBe(true)
      expect(rows(db)).toEqual([expect.objectContaining({
        at: NOW.toISOString(), actorUserId: provider.id, actorName: 'traeger', device: 'office', facilityId: other,
        action: 'child.open', subjectKind: 'child', subjectId: otherChild, subjectLabel: 'Ben Berg', objectId: null, detail: '',
      })])
    })

    it('writes nothing when the record was not found (the request fails anyway)', () => {
      expect(logAccess(db, provider, { action: 'child.open', subject: childSubject(db, 9999) }, NOW)).toBe(false)
      expect(rows(db)).toEqual([])
    })

    it('never merges deletions or different objects: two documents deleted, an edit then a deletion are two entries each', () => {
      const change = (objectId: number, detail: string, always = false) =>
        logAccess(db, leitung, { action: 'employee.change', subject: employeeSubject(db, anna), objectId, detail, always }, NOW)
      expect([change(1, 'Dokument gelöscht', true), change(2, 'Dokument gelöscht', true)]).toEqual([true, true])
      expect([change(3, 'Dokument geändert'), change(3, 'Dokument gelöscht', true)]).toEqual([true, true])
      // The same deletion twice (a second click) is written twice as well.
      expect(change(3, 'Dokument gelöscht', true)).toBe(true)
      // Repeated saving of the same object is one entry.
      expect([change(4, 'Dokument geändert'), change(4, 'Dokument geändert')]).toEqual([true, false])
    })

    it('writes opening and changing the same record once within 10 minutes, every print and deletion each time', () => {
      const open = (at: Date, detail = '') => logAccess(db, leitung, { action: 'child.open', subject: childSubject(db, child), detail }, at)
      expect(open(NOW)).toBe(true)
      expect(open(minutesLater(5))).toBe(false)
      expect(open(minutesLater(9))).toBe(false)
      // Another kind of access, another person or another record is a new entry.
      expect(open(minutesLater(9), 'anderes')).toBe(true)
      expect(logAccess(db, provider, { action: 'child.open', subject: childSubject(db, child) }, minutesLater(9))).toBe(true)
      const second = addChild(db, 1, { firstName: 'Lea', lastName: 'Lang' })
      expect(logAccess(db, leitung, { action: 'child.open', subject: childSubject(db, second) }, minutesLater(9))).toBe(true)
      // After 10 minutes it counts again.
      expect(open(minutesLater(11))).toBe(true)
      // The same document twice is one entry, another document another.
      const doc = (objectId: number) => logAccess(db, leitung, { action: 'child.document', subject: childSubject(db, child), objectId }, NOW)
      expect([doc(1), doc(1), doc(2)]).toEqual([true, false, true])
      // Printing, exporting and deleting are written every time.
      const print = () => logAccess(db, leitung, { action: 'child.print', subject: childSubject(db, child) }, NOW)
      expect([print(), print()]).toEqual([true, true])
      const backup = () => logAccess(db, provider, { action: 'list.backup' }, NOW)
      expect([backup(), backup()]).toEqual([true, true])
    })
  })

  describe('signing in', () => {
    it('writes a failed sign-in with an unknown user name without the name typed', () => {
      expect(login(db, 'Geheimer.Name', 'whatever', NOW).ok).toBe(false)
      const [entry] = rows(db)
      expect(entry).toMatchObject({
        action: 'access.loginFailed', actorUserId: null, subjectKind: 'user', subjectId: null, subjectLabel: UNKNOWN_USERNAME,
        detail: '',
      })
      expect(JSON.stringify(rows(db)).toLowerCase()).not.toContain('geheimer')
      expect(JSON.stringify(rows(db))).not.toContain('whatever')
    })

    it('writes failed sign-ins with unknown names at most once a minute (no flooding)', () => {
      for (let index = 0; index < 100; index++) login(db, `name${index}`, 'x', new Date(NOW.getTime() + index * 500))
      expect(rows(db)).toHaveLength(1)
      login(db, 'noch-einer', 'x', new Date(NOW.getTime() + 61_000))
      expect(rows(db)).toHaveLength(2)
    })

    it('writes every wrong password and the try that locks, then a locked account at most once a minute', () => {
      for (let index = 0; index < 5; index++) login(db, 'leitung', 'falsch-falsch', new Date(NOW.getTime() + index * 1000))
      for (let index = 0; index < 20; index++) login(db, 'leitung', TEST_PASSWORD, new Date(NOW.getTime() + 10_000 + index * 1000))
      expect(rows(db).map(row => row.detail)).toEqual([
        'falsches Passwort', 'falsches Passwort', 'falsches Passwort', 'falsches Passwort', 'falsches Passwort, jetzt gesperrt',
        'gesperrt nach zu vielen Fehlversuchen',
      ])
    })

    it('writes the lock caused by the password check of „Meine Tablet-PIN“ on the own account', () => {
      for (let index = 0; index < 5; index++) expect(() => verifyOwnPassword(db, leitung.id, 'falsch-falsch', NOW)).toThrow()
      expect(rows(db).map(row => [row.action, row.actorName, row.subjectLabel, row.detail])).toEqual([
        ['access.loginFailed', 'Anna Schmidt', 'Anna Schmidt (leitung)', 'Passwortabfrage: falsches Passwort, jetzt gesperrt'],
      ])
    })

    it('writes a wrong password on the account, and a sign-in as the account', () => {
      expect(login(db, 'leitung', 'falsch-falsch', NOW).ok).toBe(false)
      expect(login(db, 'leitung', TEST_PASSWORD, minutesLater(1)).ok).toBe(true)
      expect(rows(db).map(row => [row.action, row.actorName, row.subjectLabel, row.detail])).toEqual([
        ['access.loginFailed', 'Anmeldeversuch', 'Anna Schmidt (leitung)', 'falsches Passwort'],
        ['access.login', 'Anna Schmidt', 'Anna Schmidt (leitung)', ''],
      ])
      expect(JSON.stringify(rows(db))).not.toContain(TEST_PASSWORD)
      expect(JSON.stringify(rows(db))).not.toContain('falsch-falsch')
    })
  })

  describe('deleting after 12 months', () => {
    it('keeps from the same day a year before, 29 February from 28 February', () => {
      expect(monthsBefore(new Date('2028-02-29T10:00:00.000Z'), 12)).toBe('2027-02-28T10:00:00.000Z')
      expect(monthsBefore(new Date('2026-03-31T00:30:00.000Z'), 1)).toBe('2026-02-28T00:30:00.000Z')
      expect(monthsBefore(NOW, 12)).toBe('2025-12-13T09:00:00.000Z')
    })

    it('deletes entries older than 12 months and keeps the younger ones (the daily run, too)', () => {
      const at = (iso: string) => logAccess(db, provider, { action: 'list.backup' }, new Date(iso))
      at('2025-12-12T08:59:00.000Z')
      at('2025-12-13T09:01:00.000Z')
      at('2026-06-01T10:00:00.000Z')
      expect(purgeAccessLog(db, NOW)).toBe(1)
      expect(rows(db).map(row => row.at)).toEqual(['2025-12-13T09:01:00.000Z', '2026-06-01T10:00:00.000Z'])
      // The daily run does it: a year later both are gone.
      const quiet = { info: () => {}, error: () => {} }
      const result = runDaily(db, '2027-06-02', quiet, new Date('2027-06-02T03:00:00.000Z'))
      expect(result.accessLogDeleted).toBe(2)
      expect(rows(db)).toEqual([])
    })
  })

  describe('reading', () => {
    beforeEach(() => {
      const ben = addEmployee(db, 'Ben Bäcker')
      logAccess(db, leitung, { action: 'child.open', subject: childSubject(db, child) }, new Date('2026-12-10T08:00:00.000Z'))
      logAccess(db, provider, { action: 'employee.open', subject: employeeSubject(db, ben) }, new Date('2026-12-11T08:00:00.000Z'))
      logAccess(db, provider, { action: 'access.passwordReset', subject: userSubject(db, leitung.id) }, new Date('2026-12-12T08:00:00.000Z'))
      // Older than 30 days: outside the default period.
      logAccess(db, leitung, { action: 'child.open', subject: childSubject(db, child) }, new Date('2026-11-01T08:00:00.000Z'))
    })
    const labels = (view: { entries: { subjectLabel: string }[] }) => view.entries.map(entry => entry.subjectLabel)

    it('shows the last 30 days by default, newest first', () => {
      const view = listAccessLog(db, {}, 1, NOW)
      expect(view).toMatchObject({ from: '2026-11-14', to: '2026-12-13', total: 3, page: 1, pageSize: ACCESS_LOG_PAGE_SIZE })
      expect(labels(view)).toEqual(['Anna Schmidt (leitung)', 'Ben Bäcker', 'Mia Müller'])
      expect(labels(listAccessLog(db, { from: '2026-10-01', to: '2026-11-30' }, 1, NOW))).toEqual(['Mia Müller'])
    })

    it('filters by the person, the person concerned (case and umlauts as typed), the kind and the facility', () => {
      expect(labels(listAccessLog(db, { actor: 'anna' }, 1, NOW))).toEqual(['Mia Müller'])
      expect(labels(listAccessLog(db, { subject: 'MÜLL' }, 1, NOW))).toEqual(['Mia Müller'])
      // Umlauts as their plain letter, on both sides.
      expect(labels(listAccessLog(db, { subject: 'Muller' }, 1, NOW))).toEqual(['Mia Müller'])
      expect(labels(listAccessLog(db, { subject: 'backer' }, 1, NOW))).toEqual(['Ben Bäcker'])
      expect(labels(listAccessLog(db, { subject: 'bäck' }, 1, NOW))).toEqual(['Ben Bäcker'])
      expect(labels(listAccessLog(db, { subject: '%' }, 1, NOW))).toEqual([])
      expect(labels(listAccessLog(db, { group: 'employees' }, 1, NOW))).toEqual(['Ben Bäcker'])
      expect(labels(listAccessLog(db, { group: 'access' }, 1, NOW))).toEqual(['Anna Schmidt (leitung)'])
      expect(listAccessLog(db, { facilityId: addFacility(db, 'Leer') }, 1, NOW).total).toBe(0)
    })

    it('pages by 50', () => {
      for (let index = 0; index < 60; index++) logAccess(db, provider, { action: 'list.backup' }, new Date(Date.UTC(2026, 11, 13, 8, 0, index)))
      const second = listAccessLog(db, { group: 'lists' }, 2, NOW)
      expect(second.total).toBe(60)
      expect(second.entries).toHaveLength(10)
    })

    it('exports every entry of the filtered view into the Excel file, the printout at most 5000', () => {
      for (let index = 0; index < ACCESS_LOG_PRINT_MAX + 1; index++) logAccess(db, provider, { action: 'list.backup' }, new Date(NOW.getTime() - index * 1000))
      const file = accessLogCsv(db, { group: 'lists' }, NOW)
      expect(file.total).toBe(ACCESS_LOG_PRINT_MAX + 1)
      expect(file.body.trimEnd().split('\r\n')).toHaveLength(ACCESS_LOG_PRINT_MAX + 2)
      const printed = printAccessLog(db, { group: 'lists' }, NOW)
      expect([printed.entries.length, printed.total]).toEqual([ACCESS_LOG_PRINT_MAX, ACCESS_LOG_PRINT_MAX + 1])
    })

    it('exports the filtered view as an Excel file (semicolons, BOM)', () => {
      const file = accessLogCsv(db, { group: 'children' }, NOW)
      expect(file.filename).toBe('Zugriffsprotokoll-2026-11-14-bis-2026-12-13.csv')
      const lines = file.body.replace(/^\uFEFF/, '').trimEnd().split('\r\n')
      expect(file.body.startsWith('\uFEFF')).toBe(true)
      expect(lines[0]).toBe('Zeitpunkt;Wer;Gerät;Einrichtung;Was;Wessen Daten;Detail')
      expect(lines.slice(1)).toEqual([`10.12.2026, 09:00:00;Anna Schmidt;eigener Zugang;${facilityName(db, 1)};Kinderakte geöffnet;Kind: Mia Müller;`])
    })
  })

  describe('the hooked routes', () => {
    const sources = (folder: string) => {
      const dir = join(process.cwd(), 'server', folder)
      return (readdirSync(dir, { recursive: true }) as string[]).filter(file => file.endsWith('.ts'))
        .map(file => ({ file: `${folder}/${file.split('\\').join('/')}`, code: readFileSync(join(dir, file), 'utf8') }))
    }
    const routes = sources('api')
    // Every place that writes an entry: the routes and the services (sign-in, PIN, deletions after the retention period).
    const writers = [...routes, ...sources('services')]
    /** The text of every logAccess call of a route (up to its closing `})`). */
    const calls = (code: string) => code.split('logAccess(').slice(1).map(part => part.slice(0, part.indexOf('})') + 2))

    it('write every deletion every time (never merged with an earlier entry)', () => {
      const deletions = routes.filter(route => route.file.endsWith('.delete.ts') && route.code.includes('logAccess('))
      expect(deletions.length).toBeGreaterThan(25)
      for (const route of deletions) {
        for (const call of calls(route.code)) {
          const ownAction = /'(child|employee|applicant)\.delete'|'access\./.test(call)
          expect(ownAction || call.includes('always: true'), `${route.file}: ${call}`).toBe(true)
        }
      }
    })

    it('name health-related parts neutrally (no § 34 IfSG, BEM, Mutterschutz, Elternzeit in an entry)', () => {
      const words = /§ ?34|IfSG|BEM|Mutterschutz|Elternzeit|Wiederzulassung|Längere Abwesenheit|Erklärung|Meldung/
      for (const source of writers) {
        for (const call of calls(source.code)) expect(call, source.file).not.toMatch(words)
      }
      // The label maps the details and actions are built from.
      for (const label of [...Object.values(ACCESS_ACTION_LABELS), ...Object.values(FOLDER_LOG_LABELS), ...Object.values(CATEGORY_LOG_LABELS)]) {
        expect(label).not.toMatch(words)
      }
    })
  })

  describe('append-only', () => {
    it('has no route that changes or deletes an entry: the routes of the log only read', () => {
      const dir = join(process.cwd(), 'server', 'api', 'access-log')
      expect(readdirSync(dir).sort()).toEqual(['csv.get.ts', 'index.get.ts'])
    })

    it('is changed nowhere on the server but by the purge', () => {
      const server = join(process.cwd(), 'server')
      const files = (readdirSync(server, { recursive: true }) as string[]).filter(file => file.endsWith('.ts'))
      const writers = files.filter((file) => {
        const code = readFileSync(join(server, file), 'utf8')
        return /\b(update|delete)\(accessLog\)/.test(code) || /(UPDATE|DELETE\s+FROM|INSERT\s+OR\s+REPLACE\s+INTO)\s+["`[]?access_log/i.test(code)
      })
      expect(writers.map(file => file.split('\\').join('/'))).toEqual(['services/accessLog.ts'])
      const service = readFileSync(join(server, 'services', 'accessLog.ts'), 'utf8')
      expect(service.match(/\b(update|delete)\(accessLog\)/g)).toEqual(['delete(accessLog)'])
    })
  })
})
