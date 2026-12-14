import { describe, expect, it } from 'vitest'
import { dayTemplateResultToast } from '../../app/utils/dayTemplates'

describe('the result of „Tagesvorlage einsetzen“', () => {
  it('says how many were filled and names whom it skipped and why', () => {
    expect(dayTemplateResultToast({
      filled: 3, unchanged: 0, infosKept: false,
      skipped: [{ employeeId: 1, name: 'Anna', reason: 'absent' }, { employeeId: 2, name: 'Ben', reason: 'day_off' }],
    })).toEqual({ title: '3 Personen eingetragen', description: 'Übersprungen: Anna (abwesend), Ben (kein Arbeitstag)', color: 'success' })
  })

  it('warns when nobody was filled, and adds the kept Info', () => {
    expect(dayTemplateResultToast({ filled: 0, unchanged: 0, infosKept: true, skipped: [{ employeeId: 1, name: 'Anna', reason: 'conflict' }] })).toEqual({
      title: '0 Personen eingetragen',
      description: 'Übersprungen: Anna (überschneidet sich mit einem anderen Dienst)\nInfo nicht übernommen (schon etwas eingetragen).',
      color: 'warning',
    })
    expect(dayTemplateResultToast({ filled: 1, unchanged: 0, infosKept: false, skipped: [] })).toEqual({ title: '1 Person eingetragen', color: 'success' })
  })
})
