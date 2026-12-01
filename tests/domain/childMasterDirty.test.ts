import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { masterFieldsJson, masterFormDirty } from '../../app/utils/children'

const source = (path: string) => readFileSync(new URL(`../../app/${path}`, import.meta.url), 'utf8')
const filled = { lastName: 'Eins', firstName: 'Testkind', address: '', schoolStartDate: '' }

describe('unsaved edits in the child\'s master data („Stammdaten“)', () => {
  it('counts a changed field of the open form, not a closed form or the same values', () => {
    const saved = masterFieldsJson(filled, '')
    expect(masterFormDirty(true, masterFieldsJson({ ...filled, address: 'Teststraße 1' }, ''), saved)).toBe(true)
    expect(masterFormDirty(false, masterFieldsJson({ ...filled, address: 'Teststraße 1' }, ''), saved)).toBe(false)
    expect(masterFormDirty(true, masterFieldsJson({ ...filled }, ''), saved)).toBe(false)
  })

  it('takes an untouched prefill of „Ändern“ as still automatic, a date chosen by hand as an edit', () => {
    const saved = masterFieldsJson(filled, '')
    expect(masterFormDirty(true, masterFieldsJson({ ...filled, schoolStartDate: '2028-08-01' }, '2028-08-01'), saved)).toBe(false)
    expect(masterFormDirty(true, masterFieldsJson({ ...filled, schoolStartDate: '2029-08-01' }, '2028-08-01'), saved)).toBe(true)
  })

  it('asks on the record and on „Kind anlegen“ (the page guard sees the form through useDirty)', () => {
    expect(source('components/children/ChildMasterForm.vue')).toContain('useDirty(() => masterFormDirty(editing.value, fieldsJson(), filledJson.value))')
    expect(source('pages/children/[id].vue')).toContain('useUnsavedGuard()')
    expect(source('pages/children/new.vue')).toContain('useUnsavedGuard()')
  })
})
