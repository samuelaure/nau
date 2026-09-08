import { useActionsPeriodStore } from './actions-period-store'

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
