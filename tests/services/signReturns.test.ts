import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { beforeEach, describe, expect, it } from 'vitest'
import { createDb, migrateDb } from '../../server/db/client'
import type { Db } from '../../server/db/client'
import { signRequestRecipients, templateCategories, users } from '../../server/db/schema'
import { myOpenItems } from '../../server/services/openItems'
import { uploadTemplate } from '../../server/services/printTemplates'
import {
  createSignRequest, declineMyRequest, listSignRequests, markSignReturnsSeen, signMyRequest, signRequestCounts,
  type SignRequestInput, type SignSender,
} from '../../server/services/signRequests'
import { createCategory } from '../../server/services/templateCategories'
import { SIGN_RETURN_DAYS } from '../../shared/domain/signRequests'
import type { SessionUser } from '../../shared/types/api'
import { fillablePdf } from '../helpers/fillablePdf'
import { addEmployee, addFacility, addUser, createTestDb, errorCode } from '../helpers/fixtures'

/**
 * „Zurückgekommen“ for the senders (signRequests.manage): the recipients who signed or declined since the account last
 * opened Mitarbeitende → Unterschriften (users.sign_returns_seen_at), counted at „Mitarbeitende“, in its tab and in
 * „Offen für dich“, marked „neu“ in the list; opening the tab marks them seen for the own account only. Only the requests
 * the account sees in the list count.
 */

const TODAY = '2026-11-24'
const SEEN = '2026-11-24T08:00:00.000Z'
const EARLY = new Date('2026-11-24T06:00:00.000Z')
const BEFORE_SEEN = new Date('2026-11-24T07:00:00.000Z')
const NOW = new Date('2026-11-24T09:00:00.000Z')
const LATER = new Date('2026-11-24T10:15:00.000Z')
const MARK = new Date('2026-11-24T11:00:00.000Z')
const AFTER_MARK = new Date('2026-11-24T12:00:00.000Z')
const sender = (user: SessionUser): SignSender => ({ id: user.id, role: user.role, permissions: user.permissions, facilityId: user.facilityId! })
const signedCopy = () => Buffer.concat([fillablePdf(), Buffer.from('% signed\n')])

describe('returned requests to sign („unterschrieben zurück“, „abgelehnt“)', () => {
  let db: Db
  let leitungUser: SessionUser
  let traegerUser: SessionUser
  let leitung: SignSender
  let traeger: SignSender
  let anna: number
  let ben: number
  let cora: number
  let templateId: number

  const setSeen = (userId: number, value: string | null) => db.update(users).set({ signReturnsSeenAt: value }).where(eq(users.id, userId)).run()
  const seenOf = (userId: number) => db.select({ v: users.signReturnsSeenAt }).from(users).where(eq(users.id, userId)).get()!.v
  const recipientOf = (requestId: number, employeeId: number) => db.select().from(signRequestRecipients).all()
    .find(row => row.requestId === requestId && row.employeeId === employeeId)!.id
  const input = (overrides: Partial<SignRequestInput> = {}): SignRequestInput => ({
    title: 'Belehrung', sourceKind: 'template', sourceId: templateId, recipientIds: [anna, ben, cora], folder: 'qualifications',
    dueDate: '2026-11-30', note: '', ...overrides,
  })
  const sign = (requestId: number, employeeId: number, at: Date) =>
    signMyRequest(db, { employeeId, userId: null }, recipientOf(requestId, employeeId), signedCopy(), at)

  beforeEach(() => {
    db = createTestDb()
    leitungUser = addUser(db, 'leitung', 'admin')
    traegerUser = addUser(db, 'traeger', 'provider')
    leitung = sender(leitungUser)
    traeger = sender(traegerUser)
    anna = addEmployee(db, 'Anna Probe')
    ben = addEmployee(db, 'Ben Beispiel')
    cora = addEmployee(db, 'Cora Clever')
    db.delete(templateCategories).run()
    const categoryId = createCategory(db, { ...leitung }, { name: 'Personal', audience: ['admin', 'group_lead', 'staff', 'tablet'] })
    templateId = uploadTemplate(db, { ...leitung }, { title: 'Belehrung', categoryId, scope: 'facility' }, { data: fillablePdf(), filename: 'b.pdf' }, NOW)
    setSeen(leitungUser.id, SEEN)
    setSeen(traegerUser.id, SEEN)
  })

  it('counts who signed and who declined since the account last opened the tab, marks them „neu“ in the list', () => {
    // Came back before the account last looked: not new.
    const old = createSignRequest(db, leitung, input({ title: 'Alt', recipientIds: [anna] }), null, EARLY)
    sign(old, anna, BEFORE_SEEN)
    const request = createSignRequest(db, leitung, input(), null, NOW)
    expect(signRequestCounts(db, leitung, TODAY)).toEqual({ overdue: 0, signReturned: 0, signDeclined: 0 })
    sign(request, anna, LATER)
    declineMyRequest(db, { employeeId: ben, userId: null }, recipientOf(request, ben), 'Bitte erst besprechen', LATER)
    // Cora is still open: overdue only after the due date, never „zurück“.
    expect(signRequestCounts(db, leitung, TODAY)).toEqual({ overdue: 0, signReturned: 1, signDeclined: 1 })
    expect(signRequestCounts(db, leitung, '2026-12-01')).toEqual({ overdue: 1, signReturned: 1, signDeclined: 1 })
    const list = listSignRequests(db, leitung, TODAY)
    const marks = list.flatMap(row => row.recipients.map(recipient => [row.title, recipient.name, recipient.newReturn ?? false]))
    expect(marks).toEqual([
      ['Belehrung', 'Anna Probe', true], ['Belehrung', 'Ben Beispiel', true], ['Belehrung', 'Cora Clever', false],
      ['Alt', 'Anna Probe', false],
    ])
  })

  it('marks them seen for the own account only (the Leitung looking does not clear it for the Träger)', () => {
    const request = createSignRequest(db, leitung, input(), null, NOW)
    sign(request, anna, LATER)
    markSignReturnsSeen(db, leitung, MARK)
    expect(seenOf(leitungUser.id)).toBe(MARK.toISOString())
    expect(seenOf(traegerUser.id)).toBe(SEEN)
    expect(signRequestCounts(db, leitung, TODAY)).toMatchObject({ signReturned: 0, signDeclined: 0 })
    expect(listSignRequests(db, leitung, TODAY)[0]!.recipients.some(recipient => recipient.newReturn)).toBe(false)
    expect(signRequestCounts(db, traeger, TODAY)).toMatchObject({ signReturned: 1, signDeclined: 0 })
    // What comes back afterwards is new again.
    sign(request, ben, AFTER_MARK)
    expect(signRequestCounts(db, leitung, TODAY)).toMatchObject({ signReturned: 1 })
    expect(signRequestCounts(db, traeger, TODAY)).toMatchObject({ signReturned: 2 })
    // Only senders mark (the route needs signRequests.manage as well).
    const mitarbeiter = addUser(db, 'anna', 'observer', anna)
    expect(errorCode(() => markSignReturnsSeen(db, sender({ ...mitarbeiter, facilityId: 1 }), MARK))).toBe('forbidden')
    expect(errorCode(() => signRequestCounts(db, sender({ ...mitarbeiter, facilityId: 1 }), TODAY))).toBe('forbidden')
  })

  it('marks seen up to the moment the list was read: a return after it stays new; never later than now, never backwards', () => {
    const LISTED = new Date('2026-11-24T10:30:00.000Z')
    const request = createSignRequest(db, leitung, input(), null, NOW)
    sign(request, anna, LATER)
    // The list is read (listedAt), then Ben signs, then the tab's POST arrives with the list's time.
    sign(request, ben, new Date('2026-11-24T10:45:00.000Z'))
    markSignReturnsSeen(db, leitung, LISTED, MARK)
    expect(seenOf(leitungUser.id)).toBe(LISTED.toISOString())
    expect(signRequestCounts(db, leitung, TODAY)).toMatchObject({ signReturned: 1, signDeclined: 0 })
    expect(listSignRequests(db, leitung, TODAY)[0]!.recipients.map(recipient => [recipient.name, recipient.newReturn ?? false]))
      .toEqual([['Anna Probe', false], ['Ben Beispiel', true], ['Cora Clever', false]])
    // A time in the future counts as now …
    markSignReturnsSeen(db, leitung, new Date('2027-01-01T00:00:00.000Z'), MARK)
    expect(seenOf(leitungUser.id)).toBe(MARK.toISOString())
    // … and an older list (another tab) never moves it back.
    markSignReturnsSeen(db, leitung, LISTED, AFTER_MARK)
    expect(seenOf(leitungUser.id)).toBe(MARK.toISOString())
    expect(signRequestCounts(db, leitung, TODAY)).toMatchObject({ signReturned: 0 })
  })

  it('counts only the returns of the last 14 days – an account that gets the right later is not flooded', () => {
    // Seen long ago (e.g. a Mitarbeiter account made Leitung only now).
    setSeen(leitungUser.id, '2026-01-01T00:00:00.000Z')
    const request = createSignRequest(db, leitung, input(), null, new Date('2026-11-01T08:00:00.000Z'))
    sign(request, anna, new Date('2026-11-09T22:00:00.000Z'))
    declineMyRequest(db, { employeeId: ben, userId: null }, recipientOf(request, ben), 'Nein', new Date('2026-11-10T06:00:00.000Z'))
    sign(request, cora, LATER)
    // 14 days before 24 November: from 10 November on.
    expect(SIGN_RETURN_DAYS).toBe(14)
    expect(signRequestCounts(db, leitung, TODAY)).toMatchObject({ signReturned: 1, signDeclined: 1 })
    expect(listSignRequests(db, leitung, TODAY)[0]!.recipients.map(recipient => [recipient.name, recipient.newReturn ?? false]))
      .toEqual([['Anna Probe', false], ['Ben Beispiel', true], ['Cora Clever', true]])
    // A day later Ben's refusal is older than 14 days as well.
    expect(signRequestCounts(db, leitung, '2026-11-25')).toMatchObject({ signReturned: 1, signDeclined: 0 })
  })

  it('counts only what the account sees in the list: its facility, its folders', () => {
    // Into „Vertrag“: the Leitung does not see it (nor its return), the Träger does.
    const contract = createSignRequest(db, traeger, input({ recipientIds: [anna], folder: 'contract' }), null, NOW)
    sign(contract, anna, LATER)
    expect(signRequestCounts(db, leitung, TODAY)).toMatchObject({ signReturned: 0 })
    expect(signRequestCounts(db, traeger, TODAY)).toMatchObject({ signReturned: 1 })
    // Another facility's Leitung sees nothing of facility 1.
    const krippe = addFacility(db, 'Krippe')
    const otherUser = addUser(db, 'leitung-krippe', 'admin', null, krippe)
    setSeen(otherUser.id, SEEN)
    const request = createSignRequest(db, leitung, input(), null, NOW)
    sign(request, ben, LATER)
    expect(signRequestCounts(db, sender(otherUser), TODAY)).toEqual({ overdue: 0, signReturned: 0, signDeclined: 0 })
    expect(signRequestCounts(db, leitung, TODAY)).toMatchObject({ signReturned: 1 })
  })

  it('starts a new account at its creation; without a value nothing is new until the tab is opened', () => {
    const fresh = addUser(db, 'leitung2', 'admin')
    expect(seenOf(fresh.id)).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
    const request = createSignRequest(db, leitung, input(), null, NOW)
    sign(request, anna, LATER)
    setSeen(leitungUser.id, null)
    expect(signRequestCounts(db, leitung, TODAY)).toMatchObject({ signReturned: 0, signDeclined: 0 })
    markSignReturnsSeen(db, leitung, MARK)
    sign(request, ben, AFTER_MARK)
    expect(signRequestCounts(db, leitung, TODAY)).toMatchObject({ signReturned: 1 })
  })

  it('shows them in „Offen für dich“ for the senders only', () => {
    const tina = addUser(db, 'tina', 'observer', addEmployee(db, 'Tina Test'))
    setSeen(tina.id, SEEN)
    const request = createSignRequest(db, leitung, input(), null, NOW)
    sign(request, anna, LATER)
    declineMyRequest(db, { employeeId: ben, userId: null }, recipientOf(request, ben), 'Nein', LATER)
    expect(myOpenItems(db, leitungUser, TODAY)).toMatchObject({ signOverdueAll: 0, signReturned: 1, signDeclined: 1 })
    expect(myOpenItems(db, leitungUser, '2026-12-01')).toMatchObject({ signOverdueAll: 1, signReturned: 1, signDeclined: 1 })
    expect(myOpenItems(db, tina, TODAY)).toMatchObject({ signOverdueAll: 0, signReturned: 0, signDeclined: 0 })
    markSignReturnsSeen(db, leitung, MARK)
    expect(myOpenItems(db, leitungUser, TODAY)).toMatchObject({ signReturned: 0, signDeclined: 0 })
    expect(myOpenItems(db, traegerUser, TODAY)).toMatchObject({ signReturned: 1, signDeclined: 1 })
  })
})

describe('0160_sign_returns_seen', () => {
  it('starts every existing account at the time of the migration (ISO, as toISOString)', () => {
    const MIGRATIONS = 'server/db/migrations'
    const folder = mkdtempSync(join(tmpdir(), 'dienstplan-migrations-'))
    mkdirSync(join(folder, 'meta'))
    const journal = JSON.parse(readFileSync(join(MIGRATIONS, 'meta', '_journal.json'), 'utf8')) as { entries: { tag: string }[] }
    journal.entries = journal.entries.filter(entry => entry.tag.slice(0, 4) <= '0159')
    writeFileSync(join(folder, 'meta', '_journal.json'), JSON.stringify(journal))
    for (const entry of journal.entries) copyFileSync(join(MIGRATIONS, `${entry.tag}.sql`), join(folder, `${entry.tag}.sql`))
    const { db, sqlite } = createDb(':memory:')
    migrate(db as Parameters<typeof migrate>[0], { migrationsFolder: folder })
    rmSync(folder, { recursive: true, force: true })
    sqlite.prepare(`insert into users (username, password_hash, role) values ('alt', 'x', 'admin')`).run()
    const before = new Date().toISOString()
    migrateDb(db, MIGRATIONS)
    const after = new Date().toISOString()
    const { value } = sqlite.prepare(`select sign_returns_seen_at as value from users where username = 'alt'`).get() as { value: string }
    expect(value).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
    // SQLite's clock may round a millisecond differently.
    expect(Math.abs(Date.parse(value) - Date.parse(before)) < 5000 && Date.parse(value) <= Date.parse(after) + 1000).toBe(true)
  })
})
