import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PRIVACY_TEMPLATE_HINT, PRIVACY_TEMPLATE_KINDS } from '../../shared/domain/privacyTemplates'
import { pagePermission } from '../../app/utils/routeAccess'
import { privacyPrintPath } from '../../app/utils/privacyPrint'

const source = (file: string) => readFileSync(join(process.cwd(), file), 'utf8').replace(/\r\n/g, '\n')

/**
 * „Datenschutzhinweise“ (Art. 12–14 DSGVO): where the link to the Träger's privacy notice shows, and that it opens in a
 * new tab without passing on where it came from; the print templates are the Träger's.
 */
describe('the link to the privacy notice in the app', () => {
  it('opens the Träger\'s page in a new tab with rel="noopener noreferrer", only once an address is set', () => {
    const link = source('app/components/PrivacyNoticeLink.vue')
    expect(link).toContain('v-if="notice" :href="notice.url" target="_blank" rel="noopener noreferrer"')
    // Loaded in the browser only (no answer in the tablet's offline copy), from the public route.
    const composable = source('app/composables/usePrivacyNotice.ts')
    expect(composable).toContain("'/api/privacy-notice'")
    expect(composable).toContain('server: false')
  })

  it('shows on the login page, on the tablet\'s start page and in the menu', () => {
    expect(source('app/pages/login.vue')).toContain('<PrivacyNoticeLink />')
    const terminal = source('app/pages/terminal.vue')
    // On the start page: in the part shown in mode „start“, before the other modes.
    expect(terminal.indexOf('<PrivacyNoticeLink />')).toBeGreaterThan(terminal.indexOf("<template v-if=\"mode === 'start'\">"))
    expect(terminal.indexOf('<PrivacyNoticeLink />')).toBeLessThan(terminal.indexOf('<template v-else>'))
    const layout = source('app/layouts/default.vue')
    expect(layout).toContain("target: '_blank', rel: 'noopener noreferrer', external: true")
    expect(layout).toContain('...privacyItems.value,')
    expect(layout).toMatch(/v-if="privacyNotice"[^>]*target="_blank"\s+rel="noopener noreferrer" external/)
  })
})

describe('the print templates', () => {
  it('are the Träger\'s pages (settings.retention), one per kind', () => {
    for (const kind of PRIVACY_TEMPLATE_KINDS) expect(pagePermission(privacyPrintPath(kind)), kind).toBe('settings.retention')
  })

  it('print the hint on top of every template', () => {
    const page = source('app/pages/admin/print/privacy/[kind].vue')
    expect(page).toContain('{{ PRIVACY_TEMPLATE_HINT }}')
    expect(page).not.toMatch(/print:hidden[^>]*data-testid="privacy-template-hint"/)
    expect(PRIVACY_TEMPLATE_HINT).toContain('Keine Rechtsberatung.')
  })
})

describe('the VVT draft', () => {
  it('is a Träger\'s print view linked from the notices tab, with the same hint', () => {
    expect(pagePermission(privacyPrintPath('records'))).toBe('settings.retention')
    expect(source('app/components/settings/PrivacyNoticeSection.vue')).toContain('privacyPrintPath(\'records\')')
    const page = source('app/pages/admin/print/privacy/[kind].vue')
    expect(page).toContain('isPrivacyPrintKind(route.params.kind)')
    expect(page).toContain('privacyDocument(kind.value, facts.value)')
  })
})

describe('the move to another facility', () => {
  it('starts with nothing optional ticked (Art. 25 DSGVO)', () => {
    const dialog = source('app/components/children/ChildMoveDialog.vue')
    const load = dialog.slice(dialog.indexOf('async function loadPreview'), dialog.indexOf('watch(targetId, loadPreview)'))
    expect(load).toContain('tickAll(false)')
    expect(load).not.toContain('tickAll(true)')
  })
})

describe('the Sperrvermerk banner', () => {
  it('shows on the child record and the personnel file', () => {
    expect(source('app/pages/children/[id].vue')).toContain('<RestrictionBanner :restriction="child.restriction"')
    expect(source('app/pages/admin/employees/[id].vue')).toContain('<RestrictionBanner :restriction="employee.restriction"')
  })
})
