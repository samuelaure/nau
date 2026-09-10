import { create } from 'zustand'
import type { ScaleId } from '@nau/time'
import { readPersistedBoolean } from '@/lib/state/persisted-field'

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
  /**
   * Whether a period block also shows items rolled up from a finer scale
   * inside it (a day's action inside a week, a daily habit inside a month)
   * — Samuel, 2026-09-11: "eso no debería ser así, al menos no de forma
   * predeterminada." Defaults to `false`, matching the server's own default
   * (`useAgenda`'s `includeSubPeriods`) so a fresh session and an explicit
   * "off" agree without either one having to know the other's default.
   * Persisted — unlike `scale`/`center` (which describe WHERE in time
   * someone is, and should reset fresh each session), this is a genuine
   * display preference, the same category `notes-view-store.ts`'s
   * `groupBy` already persists.
   */
  showSubPeriods: boolean
  setShowSubPeriods: (showSubPeriods: boolean) => void
  /**
   * Whether completed items stay visible — Samuel, 2026-09-11: "sería
   * genial otro toggle para mostrar o no las tareas completadas." Defaults
   * to `true` (today's implicit behaviour: nothing hides them), so turning
   * this off is an opt-in narrowing, not a silent behaviour change for
   * anyone who never touches the control.
   */
  showCompleted: boolean
  setShowCompleted: (showCompleted: boolean) => void
  /**
   * Whether the "pendientes por procesar" section (items ordered into
   * Actions but never planned — `useNextActions`) is expanded — Samuel,
   * 2026-09-18: persisted like `showSubPeriods`/`showCompleted` above, same
   * reasoning (a real display preference, not a "where in time am I"
   * navigation fact). Defaults to `true` — Samuel's own framing was that
   * these items are currently invisible ANYWHERE in the UI, so the fix
   * should surface them by default rather than ship the fix already
   * collapsed, which would just be a different way of staying hidden.
   */
  pendingSectionOpen: boolean
  setPendingSectionOpen: (open: boolean) => void
  /** Pulls in whatever was persisted, once mounted client-side — see `persisted-field.ts`'s own file comment for why this can't happen at store-creation time. */
  hydrateFromStorage: () => void
}

const SHOW_SUB_PERIODS_KEY = 'nau:actions-show-sub-periods'
const SHOW_COMPLETED_KEY = 'nau:actions-show-completed'
const PENDING_SECTION_OPEN_KEY = 'nau:actions-pending-section-open'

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
  // Both start at their SSR-safe default (false/true) — same two-step dance
  // `persisted-field.ts` documents: reading localStorage inside `create()`'s
  // initializer would run before hydration reconciles, and a returning
  // visitor with `showSubPeriods: true` stored would then mismatch the
  // server's always-false markup. `hydrateFromStorage` (called from
  // AppShell, below) corrects it once, after first paint.
  showSubPeriods: false,
  setShowSubPeriods: (showSubPeriods) =>
    set(() => {
      if (typeof window !== 'undefined') localStorage.setItem(SHOW_SUB_PERIODS_KEY, String(showSubPeriods))
      return { showSubPeriods }
    }),
  showCompleted: true,
  setShowCompleted: (showCompleted) =>
    set(() => {
      if (typeof window !== 'undefined') localStorage.setItem(SHOW_COMPLETED_KEY, String(showCompleted))
      return { showCompleted }
    }),
  pendingSectionOpen: true,
  setPendingSectionOpen: (open) =>
    set(() => {
      if (typeof window !== 'undefined') localStorage.setItem(PENDING_SECTION_OPEN_KEY, String(open))
      return { pendingSectionOpen: open }
    }),
  hydrateFromStorage: () => {
    if (typeof window === 'undefined') return
    set({
      showSubPeriods: readPersistedBoolean(SHOW_SUB_PERIODS_KEY, false),
      showCompleted: readPersistedBoolean(SHOW_COMPLETED_KEY, true),
      pendingSectionOpen: readPersistedBoolean(PENDING_SECTION_OPEN_KEY, true),
    })
  },
}))
