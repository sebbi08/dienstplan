import { describe, expect, it } from 'vitest'
import { de } from '../../app/locales/de'
import { closureRequirementForm, closureRequirementInput } from '../../app/utils/closureRequirement'

const filled = () => ({
  ...closureRequirementForm(null, 'Teamtag'), on: true, requirementTypeId: 4, start: '9:00', end: '16:00', visibility: 'all' as const,
})

describe('„Ist ein Pflichttermin“ in the closure form', () => {
  it('starts with the closure\'s name as title and „Ganze Dauer“ ticked; an existing Termin fills it', () => {
    expect(closureRequirementForm(null, 'Teamtag')).toMatchObject({ on: false, title: 'Teamtag', trainingFullCredit: true, visibility: null })
    expect(closureRequirementForm({
      eventId: 1, typeName: 'Erste Hilfe', confirmedAt: null, title: 'Kurs', requirementTypeId: 4, start: 540, end: 960, breakStart: 720,
      breakEnd: 750, visibility: 'groups', groupIds: [2], employeeIds: [], trainingFullCredit: false, removed: [],
    }, 'Teamtag')).toMatchObject({ on: true, title: 'Kurs', start: '9:00', end: '16:00', breakStart: '12:00', breakEnd: '12:30', groupIds: [2] })
  })
  it('gives the input to send', () => {
    expect(closureRequirementInput(filled())).toEqual({
      input: {
        title: 'Teamtag', requirementTypeId: 4, start: 540, end: 960, breakStart: null, breakEnd: null, visibility: 'all',
        groupIds: [], employeeIds: [], trainingFullCredit: true,
      },
    })
    // „wieder eintragen“ ticked for a day removed by hand.
    expect(closureRequirementInput({ ...filled(), restore: ['3|2026-12-07'] })).toMatchObject({
      input: { restoreTraining: [{ employeeId: 3, date: '2026-12-07' }] },
    })
  })
  it('says what is missing, in the Termin dialog\'s words', () => {
    expect(closureRequirementInput({ ...filled(), requirementTypeId: null })).toEqual({ error: de.eventRequirements.typeRequired })
    expect(closureRequirementInput({ ...filled(), end: '' })).toEqual({ error: de.eventTraining.timesRequired })
    expect(closureRequirementInput({ ...filled(), end: '8:00' })).toEqual({ error: de.eventTraining.timesRequired })
    expect(closureRequirementInput({ ...filled(), breakStart: '12:00' })).toEqual({ error: de.eventTraining.breakIncomplete })
    expect(closureRequirementInput({ ...filled(), breakStart: '12:00', breakEnd: '12:10' })).toEqual({ error: de.errors.event_training_break_short })
    expect(closureRequirementInput({ ...filled(), visibility: null })).toEqual({ error: de.eventRequirements.participantsRequired })
    expect(closureRequirementInput({ ...filled(), visibility: 'groups' })).toEqual({ error: de.calendar.pickGroups })
    expect(closureRequirementInput({ ...filled(), title: ' ' })).toEqual({ error: de.closures.requirementTitleRequired })
  })
})
