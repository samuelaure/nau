import { subGranularity, superGranularity } from './periods'

describe('subGranularity', () => {
  it('drills a year down into quarter', () => {
    expect(subGranularity('year')).toBe('quarter')
  })

  it('drills a quarter down into month', () => {
    expect(subGranularity('quarter')).toBe('month')
  })

  it('drills a month down into day', () => {
    // Regression: this used to delegate to childScale(gregorian.scales, ...),
    // which reads Scale.parent — a field that only points *upward*
    // (month.parent === 'quarter') in @nau/time's real contract. Nothing
    // declares day's parent as month, so that call silently returned null
    // here, and the legacy PeriodBlock.tsx's "Días" toggle for a month block
    // never appeared. See this file's own comment on GREGORIAN_DRILL_DOWN.
    expect(subGranularity('month')).toBe('day')
  })

  it('a week has no declared sub-period — it crosses month boundaries and nests in nothing', () => {
    expect(subGranularity('week')).toBeNull()
  })

  it('a day is already the finest scale shown — nothing to drill into', () => {
    expect(subGranularity('day')).toBeNull()
  })
})

describe('superGranularity', () => {
  it('groups days under week', () => {
    // The one gap Scale.parent itself doesn't cover — week has no
    // declared parent in @nau/time's real contract (crosses month
    // boundaries), so this is the one real table entry needed today. See
    // this file's own comment on GREGORIAN_GROUPING for why the table is
    // deliberately this small: extending it (week -> month, say) is one
    // more entry, not a redesign.
    expect(superGranularity('day')).toBe('week')
  })

  it('has no grouping declared yet for week, month, quarter, or year', () => {
    // Not a claim that these CAN'T be grouped (month under quarter is
    // even already expressible via Scale.parent, which this function
    // deliberately does not read — see its own comment on why the
    // direction differs from subGranularity) — just that nothing has
    // asked for it yet, per Samuel's own MVP scoping (day->week first).
    expect(superGranularity('week')).toBeNull()
    expect(superGranularity('month')).toBeNull()
    expect(superGranularity('quarter')).toBeNull()
    expect(superGranularity('year')).toBeNull()
  })
})
