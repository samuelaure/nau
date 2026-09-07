import { create } from 'zustand'
import type { ScaleId } from '@nau/time'

/**
 * `ActionsPeriodStream`'s own navigation state — scale, the anchor its
 * window is centred on, and how far past/future is currently loaded.
 *
 * Lifted out of `ActionsPeriodStream`'s local `useState`s into a store, per
 * Samuel's own request (2026-09-08: "no tengo forma de navegar entre
 * escalas — implementa una solución") and his direction on where the
 * scale-picker UI should live: `BandejaControls.tsx`'s existing pattern —
 * a tab's own controls read a store here, then render inside
 * `ContentTopBar`'s already-generic `tabControls` slot (`home/page.tsx`),
 * with no prop drilling between the topbar and the stream itself. Without
 * this store, a scale picker in the topbar would have no way to reach
 * `ActionsPeriodStream`'s state short of lifting it all the way up through
 * `home/page.tsx` — this is the smaller, already-proven move.
 *
 * NOT persisted to `localStorage` — unlike `notes-view-store.ts`'s
 * `groupBy` (a genuine display preference worth remembering across
 * sessions), `scale`/`center` describe WHERE in time someone currently is,
 * which should default fresh (today, day scale) on a new session rather
 * than reopening wherever a past session happened to leave off.
 */

interface ActionsPeriodState {
  scale: ScaleId
  /** The instant the visible window is centred on — local midnight of "today" by default; see `navigate`'s own comment for why callers should go through it rather than setting this directly. */
  center: Date
  /** How many periods back (older) are currently loaded, beyond `center`. */
  past: number
  /** How many periods ahead (newer) are currently loaded, beyond `center`. */
  future: number
  setPast: (updater: (prev: number) => number) => void
  setFuture: (updater: (prev: number) => number) => void
  /**
   * Switches to a new scale, centred on a given anchor, resetting the
   * loaded window back to its default span — the one operation both
   * `PeriodBlock`'s drill-down (going finer) and `GroupingColumn`'s
   * click-to-navigate (going coarser) already performed locally as
   * `handleDrillDown`, now also what a topbar scale picker calls directly
   * with `center` (today) as its own anchor rather than a specific
   * block's.
   */
  navigate: (anchor: Date, scale: ScaleId) => void
}

/** Local midnight — see `ActionsPeriodStream`'s own retired comment (now here) on why: `new Date()` evaluated once during SSR and again during client hydration lands milliseconds apart, and once `anchor.toISOString()` started reaching the DOM as a real attribute (`data-row-key`, for GroupingColumn's height measurement) that drift surfaced as a real hydration warning, confirmed live. Truncating to local Y/M/D fields removes the millisecond/second/minute/hour instability — "today" as a calendar date is stable within the same day regardless of the exact instant either render pass runs at. */
function todayLocalMidnight(): Date {
  const now = new Date()
  return new Date(now.getFullYear(), now.getMonth(), now.getDate())
}

export const useActionsPeriodStore = create<ActionsPeriodState>((set) => ({
  scale: 'day',
  center: todayLocalMidnight(),
  past: 3,
  future: 1,
  setPast: (updater) => set((s) => ({ past: updater(s.past) })),
  setFuture: (updater) => set((s) => ({ future: updater(s.future) })),
  navigate: (anchor, scale) => set({ scale, center: anchor, past: 3, future: 1 }),
}))
