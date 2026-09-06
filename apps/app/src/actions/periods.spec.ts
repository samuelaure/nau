import { subGranularity } from './periods'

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
