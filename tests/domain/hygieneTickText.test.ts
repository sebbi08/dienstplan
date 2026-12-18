import { describe, expect, it } from 'vitest'
import { hygieneTickText } from '../../app/utils/hygiene'

describe('hygieneTickText', () => {
  it('names who, when and the task; one entered in the office also who entered it and when', () => {
    const tick = { id: 1, short: 'AP', name: 'Anna Probe', doneAt: 580, taskText: 'Türgriffe desinfizieren', entered: null }
    expect(hygieneTickText(tick)).toBe('Anna Probe, 9:40 – Türgriffe desinfizieren')
    expect(hygieneTickText({ ...tick, doneAt: null, entered: { by: 'Lea Leitung', on: '2026-12-18' } }))
      .toBe('Anna Probe – Türgriffe desinfizieren – nachgetragen von Lea Leitung am 18.12.2026')
  })
})
