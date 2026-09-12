import { rruleOf, modeOf, frequencyFromRule, FREQUENCY_LABELS, FREQUENCY_KINDS, type FrequencyValue } from './scheduling'

describe('rruleOf', () => {
  it('"none" produces no rule', () => {
    expect(rruleOf({ kind: 'none' })).toBeNull()
  })

  it('"daily" is FREQ=DAILY', () => {
    expect(rruleOf({ kind: 'daily' })).toBe('FREQ=DAILY')
  })

  it('"weekdays" is a weekly rule restricted to Mon-Fri', () => {
    expect(rruleOf({ kind: 'weekdays' })).toBe('FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR')
  })

  it('"weekly"/"monthly" map straight across', () => {
    expect(rruleOf({ kind: 'weekly' })).toBe('FREQ=WEEKLY')
    expect(rruleOf({ kind: 'monthly' })).toBe('FREQ=MONTHLY')
  })

  it('"everyNDays"/"afterNDays" both produce the SAME rrule — the real difference is recurrenceMode (modeOf below), not the rule itself', () => {
    expect(rruleOf({ kind: 'everyNDays', n: 3 })).toBe('FREQ=DAILY;INTERVAL=3')
    expect(rruleOf({ kind: 'afterNDays', n: 3 })).toBe('FREQ=DAILY;INTERVAL=3')
  })

  it('n defaults to 1 and is floored/clamped — never 0 or negative, never a fraction', () => {
    expect(rruleOf({ kind: 'everyNDays' })).toBe('FREQ=DAILY;INTERVAL=1')
    expect(rruleOf({ kind: 'everyNDays', n: 0 })).toBe('FREQ=DAILY;INTERVAL=1')
    expect(rruleOf({ kind: 'everyNDays', n: -5 })).toBe('FREQ=DAILY;INTERVAL=1')
    expect(rruleOf({ kind: 'everyNDays', n: 2.7 })).toBe('FREQ=DAILY;INTERVAL=3')
  })
})

describe('modeOf', () => {
  it('"afterNDays" is the only kind that means AFTER_COMPLETION', () => {
    expect(modeOf({ kind: 'afterNDays', n: 3 })).toBe('AFTER_COMPLETION')
  })

  it('every other kind, including everyNDays (same rrule as afterNDays), is FIXED', () => {
    for (const kind of ['none', 'daily', 'weekdays', 'weekly', 'monthly', 'everyNDays'] as const) {
      expect(modeOf({ kind })).toBe('FIXED')
    }
  })
})

describe('frequencyFromRule', () => {
  it('no rule (null/undefined) reads back as "none"', () => {
    expect(frequencyFromRule(null)).toEqual({ kind: 'none' })
    expect(frequencyFromRule(undefined)).toEqual({ kind: 'none' })
  })

  it('reads each plain kind back correctly', () => {
    expect(frequencyFromRule('FREQ=DAILY')).toEqual({ kind: 'daily' })
    expect(frequencyFromRule('FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR')).toEqual({ kind: 'weekdays' })
    expect(frequencyFromRule('FREQ=WEEKLY')).toEqual({ kind: 'weekly' })
    expect(frequencyFromRule('FREQ=MONTHLY')).toEqual({ kind: 'monthly' })
  })

  it('an INTERVAL rule reads back as everyNDays when mode is FIXED, afterNDays when AFTER_COMPLETION — the rrule alone is ambiguous, mode disambiguates', () => {
    expect(frequencyFromRule('FREQ=DAILY;INTERVAL=5', 'FIXED')).toEqual({ kind: 'everyNDays', n: 5 })
    expect(frequencyFromRule('FREQ=DAILY;INTERVAL=5', 'AFTER_COMPLETION')).toEqual({ kind: 'afterNDays', n: 5 })
  })

  it('mode defaults to FIXED when omitted', () => {
    expect(frequencyFromRule('FREQ=DAILY;INTERVAL=5')).toEqual({ kind: 'everyNDays', n: 5 })
  })

  it('tolerates a leading RRULE: prefix and lowercase, same as a real stored value might carry', () => {
    expect(frequencyFromRule('rrule:freq=daily')).toEqual({ kind: 'daily' })
  })

  it('an unrecognized rule falls back to "none" rather than throwing', () => {
    expect(frequencyFromRule('FREQ=YEARLY')).toEqual({ kind: 'none' })
  })

  it('round-trips every kind through rruleOf -> frequencyFromRule, modeOf included', () => {
    const cases: FrequencyValue[] = [
      { kind: 'daily' },
      { kind: 'weekdays' },
      { kind: 'weekly' },
      { kind: 'monthly' },
      { kind: 'everyNDays', n: 4 },
      { kind: 'afterNDays', n: 7 },
    ]
    for (const original of cases) {
      const rrule = rruleOf(original)
      const mode = modeOf(original)
      expect(frequencyFromRule(rrule, mode)).toEqual(original)
    }
  })

  it('"none" round-trips through null, not through rruleOf\'s own string output', () => {
    expect(frequencyFromRule(rruleOf({ kind: 'none' }))).toEqual({ kind: 'none' })
  })
})

describe('FREQUENCY_LABELS / FREQUENCY_KINDS', () => {
  it('every kind in FREQUENCY_KINDS has a label, and vice versa — the <select> in the modal iterates FREQUENCY_KINDS and reads FREQUENCY_LABELS, so a kind in one without the other would silently render blank or never appear', () => {
    const labelKeys = Object.keys(FREQUENCY_LABELS).sort()
    const kindsList = [...FREQUENCY_KINDS].sort()
    expect(labelKeys).toEqual(kindsList)
  })

  it('"none" is first — the harmless, no-recurrence default should be what a fresh <select> shows', () => {
    expect(FREQUENCY_KINDS[0]).toBe('none')
  })
})
