import {
  useActionsPeriodStore,
  resolvePendingSectionState,
  nextPendingSectionState,
  nextPendingSectionStateFromHeaderClick,
} from './actions-period-store'

/**
 * Only the two persisted toggles (showSubPeriods/showCompleted) and their
 * hydration — scale/center/past/future/navigate are exercised indirectly
 * but thoroughly via ActionsPeriodControls.spec.tsx and
 * ActionsPeriodStream.spec.tsx, which is where their real consumers live.
 * Same "one place, not duplicated" reasoning notes-view-store.spec.ts's own
 * pattern already establishes for this shape of store.
 */
describe('actions-period-store — showSubPeriods/showCompleted', () => {
  beforeEach(() => {
    localStorage.clear()
    useActionsPeriodStore.setState({ showSubPeriods: false, showCompleted: true })
  })

  it('showSubPeriods starts false (SSR-safe default, matches the server\'s own default)', () => {
    expect(useActionsPeriodStore.getState().showSubPeriods).toBe(false)
  })

  it('showCompleted starts true (today\'s implicit behaviour — nothing hides completed items)', () => {
    expect(useActionsPeriodStore.getState().showCompleted).toBe(true)
  })

  it('setShowSubPeriods persists the value', () => {
    useActionsPeriodStore.getState().setShowSubPeriods(true)
    expect(useActionsPeriodStore.getState().showSubPeriods).toBe(true)
    expect(localStorage.getItem('nau:actions-show-sub-periods')).toBe('true')
  })

  it('setShowCompleted persists the value', () => {
    useActionsPeriodStore.getState().setShowCompleted(false)
    expect(useActionsPeriodStore.getState().showCompleted).toBe(false)
    expect(localStorage.getItem('nau:actions-show-completed')).toBe('false')
  })

  describe('hydrateFromStorage', () => {
    it('picks up valid stored values for both toggles', () => {
      localStorage.setItem('nau:actions-show-sub-periods', 'true')
      localStorage.setItem('nau:actions-show-completed', 'false')
      useActionsPeriodStore.getState().hydrateFromStorage()
      expect(useActionsPeriodStore.getState().showSubPeriods).toBe(true)
      expect(useActionsPeriodStore.getState().showCompleted).toBe(false)
    })

    it('falls back to each default when nothing is stored', () => {
      useActionsPeriodStore.getState().hydrateFromStorage()
      expect(useActionsPeriodStore.getState().showSubPeriods).toBe(false)
      expect(useActionsPeriodStore.getState().showCompleted).toBe(true)
    })

    it('falls back to each default for a garbage stored value', () => {
      localStorage.setItem('nau:actions-show-sub-periods', 'garbage')
      localStorage.setItem('nau:actions-show-completed', 'garbage')
      useActionsPeriodStore.getState().hydrateFromStorage()
      expect(useActionsPeriodStore.getState().showSubPeriods).toBe(false)
      expect(useActionsPeriodStore.getState().showCompleted).toBe(true)
    })
  })
})

describe('resolvePendingSectionState — Samuel, 2026-09-19', () => {
  it('an explicit override always wins, regardless of item count', () => {
    expect(resolvePendingSectionState(true, 'hidden')).toBe('hidden')
    expect(resolvePendingSectionState(false, 'expanded')).toBe('expanded')
    expect(resolvePendingSectionState(true, 'collapsed')).toBe('collapsed')
  })

  it('with no override: "hay items -> expandida"', () => {
    expect(resolvePendingSectionState(true, null)).toBe('expanded')
  })

  it('with no override: "no hay items -> oculta"', () => {
    expect(resolvePendingSectionState(false, null)).toBe('hidden')
  })
})

describe('nextPendingSectionState — the inbox icon\'s own click cycle, Samuel, 2026-09-19', () => {
  // Exact wording: "Cuando hay items, el estado default es shown-expanded.
  // Si el usuario le da clic al inbox-icon, sucede esto con cada clic: (1)
  // Se retrae, (2) Se oculta, (3) Se muestra expandido (estado inicial)."
  it('with items: expanded -> collapsed -> hidden -> expanded (3-cycle)', () => {
    expect(nextPendingSectionState('expanded', true)).toBe('collapsed')
    expect(nextPendingSectionState('collapsed', true)).toBe('hidden')
    expect(nextPendingSectionState('hidden', true)).toBe('expanded')
  })

  // "Cuando no hay items, el estado default es oculto. Si el usuario le da
  // clic al inbox-icon, sucede esto con cada clic: (1) Se muestra, (2) Se
  // oculta (estado inicial)." — a 2-cycle, 'collapsed' never appears.
  it('without items: hidden -> expanded -> hidden (2-cycle, skips collapsed)', () => {
    expect(nextPendingSectionState('hidden', false)).toBe('expanded')
    expect(nextPendingSectionState('expanded', false)).toBe('hidden')
  })

  it('without items, a "collapsed" current state (a stale override from a day WITH items) also just hides — there\'s nothing to collapse into when empty', () => {
    expect(nextPendingSectionState('collapsed', false)).toBe('hidden')
  })
})

describe('nextPendingSectionStateFromHeaderClick — the section\'s own header, Samuel, 2026-09-19', () => {
  it('never reaches "hidden", regardless of current state — "solo colapsa o la expande, nunca la oculta"', () => {
    expect(nextPendingSectionStateFromHeaderClick('expanded')).toBe('collapsed')
    expect(nextPendingSectionStateFromHeaderClick('collapsed')).toBe('expanded')
  })
})

describe('actions-period-store — pendingSectionOverride, persisted per-day', () => {
  const STATE_KEY = 'nau:actions-pending-section-state'
  const DATE_KEY = 'nau:actions-pending-section-date'

  beforeEach(() => {
    localStorage.clear()
    useActionsPeriodStore.setState({ pendingSectionOverride: null, pendingSectionOverrideDate: null })
    jest.useFakeTimers().setSystemTime(new Date(2026, 0, 15, 10, 0, 0)) // local Jan 15, 2026, 10:00
  })

  afterEach(() => jest.useRealTimers())

  it('setPendingSectionOverride stores the state AND today\'s local date', () => {
    useActionsPeriodStore.getState().setPendingSectionOverride('collapsed')
    expect(useActionsPeriodStore.getState().pendingSectionOverride).toBe('collapsed')
    expect(localStorage.getItem(STATE_KEY)).toBe('collapsed')
    expect(localStorage.getItem(DATE_KEY)).toBe('2026-01-15')
  })

  it('hydrateFromStorage restores the override when its stored date IS today', () => {
    localStorage.setItem(STATE_KEY, 'hidden')
    localStorage.setItem(DATE_KEY, '2026-01-15')
    useActionsPeriodStore.getState().hydrateFromStorage()
    expect(useActionsPeriodStore.getState().pendingSectionOverride).toBe('hidden')
  })

  it('hydrateFromStorage DISCARDS the override when its stored date is NOT today — Samuel, 2026-09-19: "persistente por ese día... cada día se define... el valor inicial"', () => {
    localStorage.setItem(STATE_KEY, 'hidden')
    localStorage.setItem(DATE_KEY, '2026-01-14') // yesterday
    useActionsPeriodStore.getState().hydrateFromStorage()
    expect(useActionsPeriodStore.getState().pendingSectionOverride).toBeNull()
  })

  it('hydrateFromStorage discards a garbage stored state even when the date is today', () => {
    localStorage.setItem(STATE_KEY, 'garbage')
    localStorage.setItem(DATE_KEY, '2026-01-15')
    useActionsPeriodStore.getState().hydrateFromStorage()
    expect(useActionsPeriodStore.getState().pendingSectionOverride).toBeNull()
  })

  it('hydrateFromStorage leaves both null when nothing was ever stored', () => {
    useActionsPeriodStore.getState().hydrateFromStorage()
    expect(useActionsPeriodStore.getState().pendingSectionOverride).toBeNull()
    expect(useActionsPeriodStore.getState().pendingSectionOverrideDate).toBeNull()
  })
})
