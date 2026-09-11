import { create } from 'zustand'
import type { ScaleId } from '@nau/time'
import { readPersistedBoolean } from '@/lib/state/persisted-field'

/**
 * `BlockPeriodStream`'s own navigation state — scale, the anchor its
 * window is centred on, and how far past/future is currently loaded.
 *
 * Moved here from `components/actions/actions-period-store.ts` (git history
 * has the pre-move file) — Samuel, 2026-09-21: "it have 'Actions' on its
 * name" — a real naming gap, not cosmetic: by the time of the move this
 * store was already shared by BOTH the Acciones and References tabs
 * (`BlockPeriodStream`/`BlockListView`/`PendingActionsSection`/
 * `BlockPeriodControls` all read it, none of them Actions-specific), the
 * same generalization `BlockAdapter`/`Planning` already went through —
 * this store was the one piece still living under `components/actions/`
 * with an Actions-branded name and file path, unlike everything else in
 * `components/blocks/` it now sits alongside. `localStorage` keys keep
 * their OLD `nau:actions-*` prefix on purpose (unchanged below) — renaming
 * those would silently drop a returning user's `showSubPeriods`/
 * `showCompleted`/pending-section choices, a real behavior regression for
 * a file move that owes them nothing.
 *
 * Originally lifted out of `ActionsPeriodStream`'s local `useState`s into a
 * store, per Samuel's own request (2026-09-08: "no tengo forma de navegar
 * entre escalas — implementa una solución") and his direction on where the
 * scale-picker UI should live: `BandejaControls.tsx`'s existing pattern —
 * a tab's own controls read a store here, then render inside
 * `ContentTopBar`'s already-generic `tabControls` slot (`home/page.tsx`),
 * with no prop drilling between the topbar and the stream itself. Without
 * this store, a scale picker in the topbar would have no way to reach
 * `BlockPeriodStream`'s state short of lifting it all the way up through
 * `home/page.tsx` — this is the smaller, already-proven move.
 *
 * NOT persisted to `localStorage` — unlike `notes-view-store.ts`'s
 * `groupBy` (a genuine display preference worth remembering across
 * sessions), `scale`/`center` describe WHERE in time someone currently is,
 * which should default fresh (today, day scale) on a new session rather
 * than reopening wherever a past session happened to leave off.
 */

interface BlockPeriodState {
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
   * The "Bandeja de acciones" section's own explicit state — three-way,
   * not a plain boolean, per Samuel's own spec (2026-09-19):
   *
   *   - `'expanded'` — header + open row list.
   *   - `'collapsed'` — header only, row list closed (what the OLD
   *     `pendingSectionOpen: false` used to mean — kept as a distinct
   *     state here, not merged into `'hidden'`, because the inbox icon's
   *     own click cycle needs to tell the two apart).
   *   - `'hidden'` — nothing rendered at all, not even the header.
   *
   * `null` means "no explicit choice recorded yet for TODAY" — distinct
   * from any of the three real states, and what lets the DEFAULT (computed
   * from whether there are pending items at all, not stored here) take
   * over. Samuel, 2026-09-19, after being asked to reconcile "default
   * depends on item count" with "the choice should persist": "persistir la
   * elección del usuario, pero solo persistente por ese día. Que cada día
   * se defina como 'el valor inicial la primera que el usuario usa la app
   * ese día'." So this resets to `null` (letting the item-count default
   * decide again) once the stored value's own date stops being today —
   * `pendingSectionOverrideDate` is what makes that comparison possible;
   * see `hydrateFromStorage`'s own handling of it.
   */
  pendingSectionOverride: 'expanded' | 'collapsed' | 'hidden' | null
  /** The local calendar date (`YYYY-MM-DD`) `pendingSectionOverride` was last set on — compared against "today" on every hydrate to decide whether the override still applies. `null` alongside `pendingSectionOverride: null` (never set) — never independently null while the other isn't. */
  pendingSectionOverrideDate: string | null
  setPendingSectionOverride: (state: 'expanded' | 'collapsed' | 'hidden') => void
  /** Pulls in whatever was persisted, once mounted client-side — see `persisted-field.ts`'s own file comment for why this can't happen at store-creation time. */
  hydrateFromStorage: () => void
}

// Keys kept unchanged from the pre-move `actions-period-store.ts` — see
// this file's own header comment on why a returning user's storage
// shouldn't silently reset just because the store moved files.
const SHOW_SUB_PERIODS_KEY = 'nau:actions-show-sub-periods'
const SHOW_COMPLETED_KEY = 'nau:actions-show-completed'
const PENDING_SECTION_STATE_KEY = 'nau:actions-pending-section-state'
const PENDING_SECTION_DATE_KEY = 'nau:actions-pending-section-date'

/** `YYYY-MM-DD` in LOCAL time — same discipline `todayLocalMidnight` below already applies to `center`, for the same reason: a calendar day is a local concept, and slicing a UTC ISO string would roll over at the wrong hour for any workspace not on UTC itself. */
function todayLocalDateKey(): string {
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/** Local midnight — see `BlockPeriodStream`'s own retired comment (now here) on why: `new Date()` evaluated once during SSR and again during client hydration lands milliseconds apart, and once `anchor.toISOString()` started reaching the DOM as a real attribute (`data-row-key`, for GroupingColumn's height measurement) that drift surfaced as a real hydration warning, confirmed live. Truncating to local Y/M/D fields removes the millisecond/second/minute/hour instability — "today" as a calendar date is stable within the same day regardless of the exact instant either render pass runs at. */
function todayLocalMidnight(): Date {
  const now = new Date()
  return new Date(now.getFullYear(), now.getMonth(), now.getDate())
}

export const useBlockPeriodStore = create<BlockPeriodState>((set) => ({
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
  pendingSectionOverride: null,
  pendingSectionOverrideDate: null,
  setPendingSectionOverride: (state) =>
    set(() => {
      const date = todayLocalDateKey()
      if (typeof window !== 'undefined') {
        localStorage.setItem(PENDING_SECTION_STATE_KEY, state)
        localStorage.setItem(PENDING_SECTION_DATE_KEY, date)
      }
      return { pendingSectionOverride: state, pendingSectionOverrideDate: date }
    }),
  hydrateFromStorage: () => {
    if (typeof window === 'undefined') return
    const storedDate = localStorage.getItem(PENDING_SECTION_DATE_KEY)
    const storedState = localStorage.getItem(PENDING_SECTION_STATE_KEY)
    // Only trusted when BOTH exist and the date is genuinely today — a
    // stale date (yesterday or older) means the override has expired per
    // Samuel's own spec ("persistente por ese día"), so this leaves
    // pendingSectionOverride at its already-null initial value rather than
    // reviving an old choice; PendingActionsSection's own item-count
    // default takes over from there, same as a first-ever visit.
    const isValidState = (v: string): v is 'expanded' | 'collapsed' | 'hidden' =>
      v === 'expanded' || v === 'collapsed' || v === 'hidden'
    const stillToday = storedDate === todayLocalDateKey()
    set({
      showSubPeriods: readPersistedBoolean(SHOW_SUB_PERIODS_KEY, false),
      showCompleted: readPersistedBoolean(SHOW_COMPLETED_KEY, true),
      pendingSectionOverride: stillToday && storedState && isValidState(storedState) ? storedState : null,
      pendingSectionOverrideDate: stillToday ? storedDate : null,
    })
  },
}))

/**
 * The section's real, displayed state — `override` if the user (today)
 * already made an explicit choice, otherwise the item-count default
 * Samuel's own spec gives: "Si el action-inbox tiene items, la sección se
 * muestra por default [expandida]. Si no tiene items, está oculta por
 * default." A pure function, not inlined into the component that reads
 * it, so `PendingActionsSection` (the section itself) and the topbar's
 * inbox icon (which needs to know the SAME state to decide its own
 * expand/collapse/hide click-cycle) can never compute two different
 * answers from the same inputs.
 */
export function resolvePendingSectionState(
  hasItems: boolean,
  override: 'expanded' | 'collapsed' | 'hidden' | null,
): 'expanded' | 'collapsed' | 'hidden' {
  return override ?? (hasItems ? 'expanded' : 'hidden')
}

/**
 * What clicking the inbox icon transitions TO, given the CURRENT resolved
 * state and whether there are items — Samuel, 2026-09-19's own spec,
 * exact wording: with items, "(1) Se retrae, (2) Se oculta, (3) Se
 * muestra expandido (estado inicial)" — a 3-cycle,
 * expanded → collapsed → hidden → expanded. Without items: "(1) Se
 * muestra, (2) Se oculta (estado inicial)" — a 2-cycle, hidden → expanded
 * → hidden (skipping 'collapsed' entirely — there is nothing to collapse
 * when the list is already empty, matching `PendingActionsSection`'s own
 * `isEmpty` dimming that already treats an empty section as inactive
 * rather than as a real list with a collapsible body). `hasItems`, not the
 * CURRENT state's own `override`-vs-default distinction, is what picks
 * the 2- vs 3-cycle — the cycle shape depends on today's item count, not
 * on how the section GOT to its current state.
 */
export function nextPendingSectionState(
  current: 'expanded' | 'collapsed' | 'hidden',
  hasItems: boolean,
): 'expanded' | 'collapsed' | 'hidden' {
  if (!hasItems) return current === 'hidden' ? 'expanded' : 'hidden'
  if (current === 'expanded') return 'collapsed'
  if (current === 'collapsed') return 'hidden'
  return 'expanded'
}

/**
 * What clicking the SECTION'S OWN header transitions to — Samuel,
 * 2026-09-19: "click en el header de la propia sección solo colapsa o la
 * expande, nunca la oculta... comportamiento normal esperado de una
 * sección toggleable." Distinct from `nextPendingSectionState` (the
 * topbar icon's own 3-way cycle) — this one never reaches `'hidden'`
 * regardless of `hasItems`, since the header itself isn't rendered at all
 * once the section IS hidden (`PendingActionsSection`'s own `if (state
 * === 'hidden') return null`), so there's no header left to click that
 * could even attempt that transition in practice; this function's own
 * `'hidden'` branch exists only so the type stays total (every input
 * state has a defined next state) rather than because it's reachable.
 */
export function nextPendingSectionStateFromHeaderClick(
  current: 'expanded' | 'collapsed' | 'hidden',
): 'expanded' | 'collapsed' {
  return current === 'expanded' ? 'collapsed' : 'expanded'
}
