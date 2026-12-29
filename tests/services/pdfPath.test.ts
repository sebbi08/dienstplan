import { describe, expect, it } from 'vitest'
import { PDF_PATH } from '../../server/utils/pdf'
import { CARE_FEE_BATCH_MAX } from '../../shared/domain/careFeeBulk'

describe('PDF_PATH (print views that may be rendered as PDF)', () => {
  it.each([
    '/print/2026/10',
    '/print/2026/10?group=3',
    '/print/2026/10?group=123',
    '/admin/print/calendar/2026',
    '/admin/print/calendar/2026?group=4',
    '/admin/print/calendar/2026?group=none',
    // „Interne Termine mitdrucken“, alone or after the group.
    '/print/2026/10?internal=1',
    '/print/2026/10?group=3&internal=1',
    '/admin/print/calendar/2026?internal=1',
    '/admin/print/calendar/2026?group=none&internal=1',
    // „Stunden mitdrucken“ (only the plan): last, after the group and „internal“.
    '/print/2026/10?hours=1',
    '/print/2026/1?hours=1',
    '/print/2026/10?group=3&hours=1',
    '/print/2026/10?internal=1&hours=1',
    '/print/2026/10?group=3&internal=1&hours=1',
    // „Dienste als Kürzel“ (only the plan): last, after all the others.
    '/print/2026/10?short=1',
    '/print/2026/10?group=3&short=1',
    '/print/2026/10?internal=1&short=1',
    '/print/2026/10?hours=1&short=1',
    '/print/2026/10?group=3&internal=1&hours=1&short=1',
    '/admin/print/time/4/2026/10',
    '/admin/print/forms/12',
    '/print/my-forms/12',
    '/print/team-meetings/12',
    '/admin/print/accidents/2026?filter=child',
    '/admin/print/accidents/2026?filter=employee',
    '/print/accidents/12',
    '/print/children/ifsg/2026',
    '/print/children/ifsg/2026?filter=open',
    '/print/children/ifsg-notice/12',
    '/print/children/ifsg-declaration/12',
    // „Kontakte“ (all, one category, „Vom Träger“) and the school children by future school.
    '/print/contacts/all',
    '/print/contacts/12',
    '/print/contacts/provider',
    '/print/children/school-children',
    // The school children by school district.
    '/print/children/school-districts',
    // „Bezugserzieher“, all groups or the tab's group filter (no PDF_PATH change needed).
    '/print/children/key-educators',
    '/print/children/key-educators?group=3',
    // „Kinderakte drucken“: all sections, or the chosen ones.
    '/print/children/record/12',
    '/print/children/record/12?sections=master',
    '/print/children/record/12?sections=master,contacts,health,consents,notes,school',
    '/print/children/record/12?sections=contacts,school',
    // „Bescheinigungen drucken“: the letters by id, at most 300 (CARE_FEE_BATCH_MAX).
    '/print/children/care-fees/batch?ids=12',
    `/print/children/care-fees/batch?ids=${Array.from({ length: CARE_FEE_BATCH_MAX }, (_, index) => index + 1).join(',')}`,
  ])('accepts %s', (path) => {
    expect(PDF_PATH.test(path)).toBe(true)
  })

  it.each([
    '/print/children/care-fees/batch?ids=', '/print/children/care-fees/batch?ids=1,,2', '/print/children/care-fees/batch?ids=1&x=2', '/print/children/care-fees/12?ids=1',
    `/print/children/care-fees/batch?ids=${Array.from({ length: CARE_FEE_BATCH_MAX + 1 }, () => 1).join(',')}`,
    '/print/2026/10?group=3&x',
    '/print/2026/10?group=3&group=4',
    '/print/2026/10?group=',
    '/print/2026/10?group=a',
    '/admin/print/calendar/2026?group=nonex',
    '/admin/print/calendar/2026?group=none3',
    '/print/2026/10?x=1',
    '/print/2026/10?Group=3',
    '/admin/print/accidents/2026?filter=all',
    '/admin/print/accidents/2026?filter=child&group=3',
    '/print/2026/10?internal=0',
    '/print/2026/10?internal=1&group=3',
    '/print/2026/10?group=3&internal=1&x',
    '/admin/print/accidents/2026?filter=child&internal=1',
    // „Stunden mitdrucken“: only `hours=1`, only last, only on the plan.
    '/print/2026/10?hours=0',
    '/print/2026/10?hours=',
    '/print/2026/10?hours=1&group=3',
    '/print/2026/10?hours=1&internal=1',
    '/print/2026/10?hours=1&hours=1',
    '/print/2026/10?group=3&hours=1&internal=1',
    '/print/2026/10?group=none&hours=1',
    '/print/2026/10?hours=1&x',
    '/print/2026/10?hours=1\n',
    '/print/2026/10/x?hours=1',
    '/print/children/ifsg/2026?hours=1',
    '/admin/print/calendar/2026?hours=1',
    '/admin/print/calendar/2026?internal=1&hours=1',
    '/admin/print/accidents/2026?filter=child&hours=1',
    // „Dienste als Kürzel“: only `short=1`, only last, only on the plan.
    '/print/2026/10?short=0',
    '/print/2026/10?short=1&hours=1',
    '/print/2026/10?short=1&group=3',
    '/print/2026/10?short=1&short=1',
    '/print/2026/10?short=1&x',
    '/admin/print/calendar/2026?short=1',
    '/print/children/ifsg/2026?short=1',
    '/print/2026/10#a',
    '/print/2026/10\n',
    '/print/2026/10?group=3\n',
    '/print/2026/10%3Fgroup=3',
    '/print/../x',
    '/print/2026/10/../../admin',
    '/plan/2026/10',
    // „Kinderakte drucken“: only known section names, comma separated, nothing else and on no other page.
    '/print/children/record/12?sections=',
    '/print/children/record/12?sections=master,',
    '/print/children/record/12?sections=documents',
    '/print/children/record/12?sections=master;contacts',
    '/print/children/record/12?sections=master&group=3',
    '/print/children/record/12?sections=master,contacts,health,consents,notes,school,master',
    '/print/children/record/x?sections=master',
    '/print/children/forms/12?sections=master',
    '/print/children/record/12?sections=master\n',
    '/api/print/2026/10',
    'print/2026/10',
  ])('rejects %j', (path) => {
    expect(PDF_PATH.test(path)).toBe(false)
  })
})
