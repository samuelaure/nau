'use client'

import * as React from 'react'
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  rectIntersection,
  useSensor,
  useSensors,
  type DragStartEvent,
  type DragMoveEvent,
  type DragEndEvent,
} from '@dnd-kit/core'
import { SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { ChevronsUp } from 'lucide-react'
import type { ScaleId } from '@nau/time'
import { anchorRun } from '@/core/periods/scroll-window'
import { useUpsertPlanning } from '@/hooks/use-schedule-api'
import type { AgendaItem } from '@/hooks/use-agenda-api'
import { notify } from '@/core/notifications/notifications-store'
import { PeriodBlock } from './PeriodBlock'
import { GroupingColumn, ROW_GAP_PX } from './GroupingColumn'
import { superGranularity } from '@/actions/periods'
import { useActionsPeriodStore } from './actions-period-store'
import {
  ActionsDragProvider,
  periodRowId,
  groupRowId,
  type ActionsDragApi,
  type RegisteredPeriod,
} from './actions-drag-context'

/**
 * The vertical stream of `PeriodBlock`s — today, a run of days around now,
 * each independently collapsible, "Cargar más" at either end rather than
 * auto-loading scroll.
 *
 * The button-not-scroll choice for the FUTURE direction (loading further
 * ahead) is not a stylistic default: the legacy `Dashboard.tsx` this
 * replaces documents that an automatic scroll-to-load already took down
 * the API's rate limiter once in production, measured, not hypothetical.
 * Kept here rather than re-litigated.
 *
 * The PAST direction (scrolling down toward older periods) is deliberately
 * different — Samuel, 2026-09-07: "el revelar hacia arriba (periodos
 * futuros) debe permanecer como está actualmente [con el botón]" but
 * scrolling down should auto-load. This is a real asymmetry, not an
 * oversight: scrolling down is the natural, high-frequency gesture reading
 * a list top-to-bottom already uses — the browser default `wheel`/`touch`
 * direction needs no extra intent from the person, whereas scrolling UP
 * past the top to reach the future is not something scrolling naturally
 * does at all (there's nothing above the fold to scroll into), so a
 * click stays the deliberate, explicit trigger for that direction. An
 * `IntersectionObserver` on a sentinel just above the past-side button
 * drives the auto-load; the rate-limiter incident that ruled out
 * auto-scroll for the legacy component was about *both* directions
 * loading automatically without any user intent gating them at all — a
 * single direction, gated by genuinely scrolling near the end, is a
 * different risk profile, and per-load-still batches of 3 periods, same
 * as the button always did.
 *
 * `scale` is stream-wide state, not per-block — drilling down from a
 * `PeriodBlock` (its `onDrillDown`) switches every block in the stream to
 * the child scale, centred back on that block's own anchor, exactly like
 * the legacy component's drill-down did. This is the top-level container
 * `home/page.tsx`'s Acciones tab mounts; `ActionsListView` stays the leaf
 * — a single period's list — used both here (one per visible period) and
 * standalone wherever only "today's list" is needed.
 *
 * Owns the ONE `DndContext`/`SortableContext` every visible period's rows
 * (and every period's own header, open or closed) share — see
 * `actions-drag-context.tsx`'s file comment for why this had to move up
 * from `ActionsListView`: a `DndContext` cannot sense a drag that started
 * in a sibling one, and Samuel asked (2026-09-07) for an action to be
 * draggable onto any visible period, not just reorderable within its own.
 */
export function ActionsPeriodStream() {
  // Lifted to a store (actions-period-store.ts) so a scale picker in the
  // topbar (ActionsPeriodControls.tsx, rendered via ContentTopBar's own
  // `tabControls` slot — the same pattern BandejaControls.tsx already
  // established) can navigate this stream with no prop drilling through
  // home/page.tsx. See the store's own file comment for why `center`
  // truncates to local midnight (a real hydration bug this component's
  // `data-row-key` attribute, below, made visible) and why none of this
  // persists to localStorage.
  const scale = useActionsPeriodStore((s) => s.scale)
  const center = useActionsPeriodStore((s) => s.center)
  const past = useActionsPeriodStore((s) => s.past)
  const future = useActionsPeriodStore((s) => s.future)
  const setPast = useActionsPeriodStore((s) => s.setPast)
  const setFuture = useActionsPeriodStore((s) => s.setFuture)
  const navigate = useActionsPeriodStore((s) => s.navigate)

  const anchors = React.useMemo(
    () => anchorRun(scale, past, future, center),
    [scale, past, future, center],
  )

  // The coarser scale that visually groups the current one (day→week
  // today) — `null` for a scale with no such grouping declared
  // (`superGranularity`'s own table, Gregorian-only and explicit, per its
  // file comment). `GroupingColumn` only ever mounts when this is
  // non-null, so drilling down/up through scales with no grouping
  // (month, quarter, …) simply shows no column rather than an empty one.
  const groupScale = superGranularity(scale)

  // Each visible PeriodBlock's own rendered height (including the gap
  // below it), keyed by its anchor's ISO string — measured live via
  // ResizeObserver rather than assumed uniform, since an open block with
  // many actions is taller than a closed one or an empty day.
  // GroupingColumn sums these per group so its own bracket lines up with
  // the real DOM, not a guessed row height.
  const [rowHeights, setRowHeights] = React.useState<Map<string, number>>(new Map())
  const rowRefs = React.useRef<Map<string, HTMLDivElement>>(new Map())
  const setRowRef = React.useCallback((key: string) => (node: HTMLDivElement | null) => {
    if (node) rowRefs.current.set(key, node)
    else rowRefs.current.delete(key)
  }, [])

  // The future-direction "Cargar más" button sits ABOVE the first
  // PeriodBlock, inside the same `space-y-3` column GroupingColumn is
  // meant to bracket — but GroupingColumn itself starts flush with its
  // first GroupBlock, with nothing occupying that same vertical space on
  // its own side. Measured live (Playwright): a real, constant 36px
  // offset (24px button + 12px space-y-3 gap) between the first group
  // block's own top and the first PeriodBlock's own top — confirmed as
  // exactly Samuel's alignment requirement being violated (2026-09-07:
  // "el top... alineados con el top... del primer... sub-periodo"). This
  // key ('__future_button__') rides the SAME ResizeObserver as every row
  // below, rather than a second one, so it and every row height come from
  // one consistent measurement pass.
  const FUTURE_BUTTON_KEY = '__future_button__'
  const futureButtonRef = React.useRef<HTMLDivElement>(null)

  React.useEffect(() => {
    if (!groupScale) return // nothing to measure for — no column will render
    const observer = new ResizeObserver((entries) => {
      setRowHeights((prev) => {
        const next = new Map(prev)
        for (const entry of entries) {
          const key = (entry.target as HTMLElement).dataset.rowKey
          if (key) next.set(key, entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height)
        }
        return next
      })
    })
    for (const node of Array.from(rowRefs.current.values())) observer.observe(node)
    if (futureButtonRef.current) observer.observe(futureButtonRef.current)
    return () => observer.disconnect()
    // Re-observes whenever the set of visible anchors changes (new nodes
    // mounted by "Cargar más"/scroll) — `anchors` itself, not `rowRefs`
    // (a ref, doesn't trigger this effect on its own), is the right
    // dependency for "the visible set changed".
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupScale, anchors])

  // The gap between the button and the first PeriodBlock is real
  // vertical space too (same space-y-3 rhythm as every other gap in this
  // column), so it's added once here, same as `(count - 1) * ROW_GAP_PX`
  // is added between rows within one group in GroupingColumn itself.
  const topOffsetPx = groupScale ? (rowHeights.get(FUTURE_BUTTON_KEY) ?? 0) + ROW_GAP_PX : 0

  // Each anchor's own PURE measured height — the `space-y-3` gap between
  // rows is handled separately by GroupingColumn itself (below), which
  // knows which anchors share a group and which don't. A first cut added
  // the gap here uniformly (once per anchor except the stream's very
  // last), and it broke exactly the alignment Samuel asked for
  // (2026-09-07: "el top y el bottom de este elemento vertical [deben
  // estar] alineados con el top y el bottom del primer y último
  // sub-periodo") — a group's own bottom edge included the gap toward
  // the FOLLOWING group's first day, extending it 12px past where its
  // own last day actually ends, confirmed live (Playwright) as a small,
  // cumulative vertical drift that grew with each group. The gap
  // genuinely belongs between rows within one group (there IS a real
  // 12px of empty space there to bracket) but never at a group's own
  // trailing edge, which is GroupingColumn's call to make since only it
  // knows where one group ends and the next begins — this array stays
  // gap-free and lets it add exactly `(count - 1) * ROW_GAP_PX` per
  // group instead.
  const pureRowHeights = React.useMemo(
    () => anchors.map((a) => rowHeights.get(a.toISOString()) ?? 0),
    [anchors, rowHeights],
  )

  // A `scroll` listener on the real scroll container, not
  // IntersectionObserver — tried first (with a sentinel + `root:
  // data-app-shell-main`), and it never fired a second time no matter how
  // far the real content grew or how much was scrolled, confirmed by
  // instrumenting the browser's own IntersectionObserver constructor and
  // callback directly. The callback fired exactly once, at mount, and the
  // `rootBounds` it reported (`top: -36`) suggested the intersection root
  // actually being used didn't cleanly correspond to `<main>`'s own
  // scrolling client rect the way a nested `overflow-hidden` ancestor
  // (AppShell's `<div className="flex flex-1 overflow-hidden pt-16">`,
  // the immediate parent of `<main>`) would predict — several rootMargin
  // values and both StrictMode settings were tried and none produced a
  // second callback. Rather than keep chasing IntersectionObserver's
  // specific interaction with that nested layout, a plain scroll listener
  // measuring `scrollTop + clientHeight` against `scrollHeight` is the
  // same "near the end" condition with no observer-root ambiguity at all
  // — it reads the one DOM node's own scroll state directly.
  React.useEffect(() => {
    const scrollRoot = document.querySelector('[data-app-shell-main]') as HTMLElement | null
    if (!scrollRoot) return
    // 200px before the literal bottom — the same "pre-trigger a little
    // early" intent the sentinel + rootMargin approach had, just measured
    // directly instead of through an intersection calculation.
    const NEAR_BOTTOM_PX = 200
    const onScroll = () => {
      const distanceFromBottom = scrollRoot.scrollHeight - scrollRoot.scrollTop - scrollRoot.clientHeight
      if (distanceFromBottom <= NEAR_BOTTOM_PX) setPast((p) => p + 3)
    }
    scrollRoot.addEventListener('scroll', onScroll, { passive: true })
    // Also check once at mount — a short initial list can already be
    // "near the bottom" (there's nothing to scroll yet), matching the
    // sentinel approach's own mount-time trigger for that case.
    onScroll()
    return () => scrollRoot.removeEventListener('scroll', onScroll)
  }, [])

  // `navigate` itself resets the window (`past`/`future` back to their
  // defaults) — a drill-down (or a topbar scale-picker jump) is a fresh
  // view at the new scale, not a continuation of however far the
  // previous scale's stream had been extended. Kept as a local alias so
  // every call site in this file (PeriodBlock's onDrillDown,
  // GroupingColumn's onNavigate) reads the same, familiar name.
  const handleDrillDown = navigate

  // --- Cross-period drag state --------------------------------------------

  const upsertPlanning = useUpsertPlanning()

  // Every currently-registered period, by key — populated by each mounted
  // ActionsListView's own registration effect. A ref, not state: written on
  // every keystroke-speed registration effect from potentially several
  // periods, and nothing here needs a re-render when it changes — only the
  // drag handlers below ever read it, always at gesture time.
  const periodsRef = React.useRef<Map<string, RegisteredPeriod>>(new Map())

  const registerPeriod = React.useCallback((period: RegisteredPeriod) => {
    periodsRef.current.set(period.key, period)
  }, [])
  const unregisterPeriod = React.useCallback((key: string) => {
    periodsRef.current.delete(key)
  }, [])

  const [dropTarget, setDropTarget] = React.useState<{ overId: string; band: 'above' | 'below' | 'on' } | null>(null)
  const originalRectsRef = React.useRef<Map<string, DOMRect>>(new Map())
  // The dragged row's own blockId, its home period's key, and every one of
  // its own descendants (within its home period — a child never has rows
  // registered under a DIFFERENT period, since a child with no plan of its
  // own draws inside its parent's period, never its own) — the cross-period
  // cycle guard, same rule ActionsListView enforced locally before, now
  // computed once at drag start against whichever period the drag began in.
  const dragOriginRef = React.useRef<{ blockId: string; periodKey: string; forbidden: Set<string> } | null>(null)

  /** `"blockId@occurrenceAt"` → `blockId` — every row id's shape, unchanged from before. */
  const blockIdOf = (rowId: string) => rowId.split('@')[0]!

  /** The period currently holding a given row id, or null for a header id (`periodRowId`) or an id belonging to no registered (open) period. */
  const periodOfRow = (rowId: string): RegisteredPeriod | null => {
    for (const period of Array.from(periodsRef.current.values())) {
      if (period.items.some((i) => `${i.blockId}@${i.occurrenceAt}` === rowId)) return period
    }
    return null
  }

  const sensors = useSensors(
    // Same threshold ActionsListView used locally before — small enough a
    // real drag still feels immediate, large enough a tap on the checkbox
    // is never read as one.
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  // Every row id across every open period, plus every visible period's own
  // header id (open or closed) — the union `SortableContext` needs so a
  // drag started in any one of them can be sensed as `over` any other.
  // Header ids come from `anchors` directly (every block in the current
  // stream window renders a header, per PeriodBlock's own file), not from
  // `periodsRef` — closed periods never register (they mount no
  // ActionsListView), so reading their id only from the registry would
  // silently drop every closed header from the sortable set and make it
  // undetectable as a drop target, defeating the whole feature.
  // The reducer's own VALUE, not its dispatch function, has to be a memo
  // dependency — a first cut put `forceIdsRecompute` (the dispatch) in the
  // deps array instead, which is a mistake: React guarantees dispatch's
  // identity never changes between renders, so that memo silently never
  // recomputed after the very first render, no matter how many times
  // dispatch was actually called. Confirmed live: every registered
  // period's OWN rows never made it into `sortableIds`, because
  // `periodsRef` (a ref, populated only after ActionsListView's own mount
  // effects run — always after this component's first render) was still
  // empty the one time this memo ever ran. The bug was invisible in
  // rendering (nothing crashed) but broke every cross-period drag target
  // resolution silently — onDragStart's own `originalRectsRef` never
  // found a row's real rect, since `sortableIds` (this memo's only
  // consumer for iteration) never listed any row id at all.
  const [recomputeTick, forceIdsRecompute] = React.useReducer((n: number) => n + 1, 0)
  const sortableIds = React.useMemo(() => {
    const rowIds = Array.from(periodsRef.current.values()).flatMap((p) =>
      p.items.map((i) => `${i.blockId}@${i.occurrenceAt}`),
    )
    const headerIds = anchors.map((a) => periodRowId(`${scale}:${toDateKey(a)}`))
    return [...rowIds, ...headerIds]
    // periodsRef itself is a ref (never triggers a re-render on write), so
    // this memo is deliberately re-run whenever `recomputeTick` bumps —
    // `forceIdsRecompute` below is what causes that, called from every
    // period's own register/unregister.
  }, [anchors, scale, recomputeTick])

  const registerPeriodAndRecompute = React.useCallback(
    (period: RegisteredPeriod) => {
      registerPeriod(period)
      forceIdsRecompute()
    },
    [registerPeriod],
  )
  const unregisterPeriodAndRecompute = React.useCallback(
    (key: string) => {
      unregisterPeriod(key)
      forceIdsRecompute()
    },
    [unregisterPeriod],
  )

  const bandFor = (pointerCenter: number, rect: DOMRect): 'above' | 'below' | 'on' => {
    const band = rect.height * 0.25
    if (pointerCenter < rect.top + band) return 'above'
    if (pointerCenter > rect.bottom - band) return 'below'
    return 'on'
  }

  const onDragStart = (event: DragStartEvent) => {
    const rects = new Map<string, DOMRect>()
    for (const id of sortableIds) {
      const node = document.querySelector(`[data-action-row-id="${CSS.escape(id)}"], [data-period-drop-id="${CSS.escape(id)}"]`)
      if (node) rects.set(id, node.getBoundingClientRect())
    }
    originalRectsRef.current = rects

    const activeId = String(event.active.id)
    const draggedBlockId = blockIdOf(activeId)
    const home = periodOfRow(activeId)
    const forbidden = new Set([draggedBlockId])
    if (home) for (const d of Array.from(home.descendantsOf(draggedBlockId))) forbidden.add(d)
    dragOriginRef.current = { blockId: draggedBlockId, periodKey: home?.key ?? '', forbidden }
  }

  const onDragMove = (event: DragMoveEvent) => {
    const { active, over } = event
    const origin = dragOriginRef.current
    if (!over || active.id === over.id || !origin) {
      setDropTarget(null)
      return
    }
    const overId = String(over.id)
    // Neither a period's own header nor a coarser-scale group block
    // (GroupingColumn's own week-block, say) has an above/below — both
    // are "plan it here", never "reorder relative to this row".
    const isPlainDropTarget = overId.startsWith('period:') || overId.startsWith('group:')
    if (!isPlainDropTarget && origin.forbidden.has(blockIdOf(overId))) {
      setDropTarget(null)
      return
    }

    const draggedRect = active.rect.current.translated
    const targetRect = originalRectsRef.current.get(overId)
    if (!draggedRect || !targetRect) {
      setDropTarget(null)
      return
    }

    // No above/below for either kind — there is nothing to reorder
    // relative to, only "place it here". Always reads as 'on', matching
    // the same highlight ActionRow already uses for "this becomes its new
    // home"/parent.
    if (isPlainDropTarget) {
      setDropTarget({ overId, band: 'on' })
      return
    }

    const pointerCenter = draggedRect.top + draggedRect.height / 2
    const band = bandFor(pointerCenter, targetRect)

    // Reordering (above/below) never crosses the completed/pending line —
    // Samuel: "la función y el indicador visual de sorting... entre grupos
    // no debería existir." Nesting ("on") is unaffected: a pending action
    // can be dragged into a completed one and vice versa freely. This only
    // applies WITHIN one period — dragging into a different period's row
    // is a re-plan, not a reorder, so completion state on either side is
    // irrelevant to whether the drop is offered.
    const targetPeriod = periodOfRow(overId)
    const samePeriod = targetPeriod && targetPeriod.key === origin.periodKey
    if (band !== 'on' && samePeriod) {
      const draggedItem = targetPeriod.items.find((i) => i.blockId === origin.blockId)
      const targetItem = targetPeriod.items.find((i) => i.blockId === blockIdOf(overId))
      if (draggedItem && targetItem && draggedItem.done !== targetItem.done) {
        setDropTarget(null)
        return
      }
    }

    setDropTarget({ overId, band })
  }

  // No live-reorder animation, ever — see ActionsListView's own retired
  // comment on this (moved here verbatim in spirit): `verticalListSortingStrategy`
  // and "drop onto a row to nest it" fight over the same gesture, and the
  // fix every mainstream tree/list (Notion, Linear, VSCode's explorer)
  // converges on is to never animate rows sliding apart during a drag at
  // all — the drop zone communicates entirely through `dropIndicator`.
  const sortingStrategy: typeof verticalListSortingStrategy = () => null

  const onDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    const resolvedDropTarget = dropTarget
    const origin = dragOriginRef.current
    setDropTarget(null)
    dragOriginRef.current = null
    if (!over || active.id === over.id || !resolvedDropTarget || !origin) return

    const overId = String(over.id)
    const isPlainDropTarget = overId.startsWith('period:') || overId.startsWith('group:')
    // Defense in depth, not the primary guard — onDragMove already
    // withholds `dropTarget` for a forbidden row. Kept anyway: a rule
    // serious enough to make "a whole group disappeared" (the real
    // incident this class of guard exists for, ActionsListView's own
    // history) must not depend solely on intermediate frame state.
    if (!isPlainDropTarget && origin.forbidden.has(blockIdOf(overId))) return

    const homePeriod = periodsRef.current.get(origin.periodKey)
    if (!homePeriod) return

    if (isPlainDropTarget) {
      // Both prefixes carry the exact same `${scale}:${dateKey}` shape
      // after stripping — a group block's own id (`groupRowId`) and a
      // period header's (`periodRowId`) differ only in prefix, not
      // structure, precisely so `replan` (which only ever parses that
      // shape) needs no branch between them. Neither a group nor a closed
      // header is ever a `RegisteredPeriod` (groups never register at
      // all; only an OPEN ActionsListView does), so `replan`'s own
      // `periodsRef.current.get(...)` miss and fall through to
      // `splitPeriodKey` is the expected, correct path for both.
      const targetKey = overId.startsWith('group:') ? overId.slice('group:'.length) : overId.slice('period:'.length)
      replan(homePeriod, origin.blockId, targetKey)
      return
    }

    const targetPeriod = periodOfRow(overId)
    if (!targetPeriod) return

    if (targetPeriod.key === origin.periodKey) {
      reorderOrNestWithin(homePeriod, origin.blockId, blockIdOf(overId), resolvedDropTarget.band)
      return
    }

    // Cross-period, dropped onto a specific row rather than the header —
    // same outcome as dropping on that period's header (re-plan there),
    // since "above/below a specific row in a period I'm not part of yet"
    // has no more meaningful a position than "in this period" at all until
    // the block actually belongs there. `resolvedDropTarget.band` is
    // ignored here on purpose for that reason — 'on' as much as
    // above/below all mean the same thing once the period itself differs.
    replan(homePeriod, origin.blockId, targetPeriod.key)
  }

  /** Same-period reorder (above/below) or nest (on) — unchanged logic from ActionsListView's own former onDragEnd. */
  const reorderOrNestWithin = (
    period: RegisteredPeriod,
    draggedBlockId: string,
    targetBlockId: string,
    band: 'above' | 'below' | 'on',
  ) => {
    if (band === 'on') {
      const dragged = period.items.find((i) => i.blockId === draggedBlockId)
      // Dropping onto itself, or onto its own current parent (already
      // nested exactly there), is a no-op.
      if (targetBlockId === draggedBlockId || dragged?.parentId === targetBlockId) return
      period.nestWithin(draggedBlockId, targetBlockId)
      return
    }

    const ids = period.items.map((i) => `${i.blockId}@${i.occurrenceAt}`)
    const rowId = period.items.find((i) => i.blockId === draggedBlockId)
    const targetRowId = period.items.find((i) => i.blockId === targetBlockId)
    if (!rowId || !targetRowId) return
    const from = ids.indexOf(`${rowId.blockId}@${rowId.occurrenceAt}`)
    const to = ids.indexOf(`${targetRowId.blockId}@${targetRowId.occurrenceAt}`)
    if (from < 0 || to < 0) return

    const next = [...period.items]
    const [moved] = next.splice(from, 1)
    next.splice(to, 0, moved!)
    period.setItems(() => next)
    period.reorderWithin(Array.from(new Set(next.map((i) => i.blockId))))
  }

  /**
   * Whether an `AgendaItem` has ITS OWN `Planning` row, as opposed to
   * inheriting its parent's calendar placement — Samuel, 2026-09-08:
   * "Para las sub-acciones que no tienen planning propio... éstas deben
   * moverse con el padre sin necesidad de consultar nada al usuario."
   *
   * Always `true` today, DELIBERATELY — verified against real local data
   * (not assumed): `OccurrencesService.inView`
   * (apps/api/src/time/occurrences.service.ts) queries `prisma.planning`
   * exclusively, so a block with no `Planning` of its own can never
   * appear in any agenda response at all yet. The "child inherits its
   * parent's calendar, no Planning of its own" case
   * (tmp/blueprint-actions.md §2.4: "el hijo hereda calendario, no
   * estado") is designed but not yet implemented anywhere in the running
   * system — confirmed via `SELECT ... FROM "Block" LEFT JOIN "Planning"`
   * against the local dev database: every child block that exists today
   * has a real `Planning` row.
   *
   * This function is the ONE place that fact is encoded, specifically so
   * that when a future backend change starts sending such children (which
   * will need a new field on `AgendaItem` to say so — there is no way to
   * express "no Planning" in the contract today), fixing this function is
   * the entire change needed here. Every caller below already treats "no
   * own planning" as "move automatically, never ask" and "has own
   * planning, same period as parent" as "ask" — the decision boundary,
   * not the mechanics, is what a real `hasOwnPlanning: boolean` field
   * would flip.
   */
  function hasOwnPlanning(_item: AgendaItem): boolean {
    return true
  }

  // The confirmation this file's own onDragEnd defers to before actually
  // calling `replan` on a parent that has at least one same-period child
  // WITH its own planning — Samuel: "esa consulta/confirmación es solo
  // para las sub-actions con planning propio y... cuyo planning propio es
  // el mismo que tiene el padre en ese momento." `null` outside any
  // pending confirmation.
  const [pendingReplan, setPendingReplan] = React.useState<{
    originPeriod: RegisteredPeriod
    blockId: string
    targetPeriodKey: string
    /** Direct+deeper descendants that share the parent's CURRENT period and have their own planning — exactly the set the modal lists and the ones a "mover también" answer moves alongside the parent. Stops descending past any node that does NOT have its own planning or isn't in this same period — per Samuel: "Si eligió no mover, se mueve padre, pero hijo queda donde está, igual el nieto." */
    ownPlanningChildren: readonly AgendaItem[]
  } | null>(null)

  /**
   * Every descendant of `blockId`, within `originPeriod` (i.e. sharing its
   * CURRENT period — the only way a block can appear in `originPeriod.items`
   * at all), that has its own `Planning`. Walks depth-first and does NOT
   * descend past a node without its own planning: a future
   * planning-inherited child would still move automatically alongside its
   * parent (mechanically, `replan`'s own optimistic removal already takes
   * the whole origin period minus the moved id, so an inherited child just
   * stops being "under" the parent visually once the parent's own
   * occurrence moves — nothing to ask about, and nothing this list needs
   * to name), and whatever's under IT is irrelevant to this parent's own
   * move — Samuel's own rule reads the same way once you swap "asked" for
   * "has its own planning": the recursion only continues through nodes
   * that would themselves need asking about.
   */
  function ownPlanningDescendants(originPeriod: RegisteredPeriod, blockId: string): AgendaItem[] {
    const out: AgendaItem[] = []
    const directChildren = originPeriod.items.filter((i) => i.parentId === blockId)
    for (const child of directChildren) {
      if (!hasOwnPlanning(child)) continue
      out.push(child)
      out.push(...ownPlanningDescendants(originPeriod, child.blockId))
    }
    return out
  }

  /**
   * Cross-period move: re-plans the block at the target period's own
   * `{scale, anchor}`, then appends it to that period's own root order —
   * same "always lands at the end, never at index 0" fix `ActionsListView`'s
   * own "+ Add action" already applies, for the same reason (a freshly
   * (re)planned item has no `sortOrder` of its own at the target scale, and
   * the server defaults a missing one to 0).
   *
   * Optimistic on the ORIGIN side only: removing the row from view
   * immediately is what makes the drag read as having worked, and
   * `useUpsertPlanning`'s own `onSettled` invalidates `['agenda']`
   * wholesale, which refetches both the origin and the destination period
   * and reconciles whatever this optimistic guess got wrong.
   */
  const replanOne = (originPeriod: RegisteredPeriod, blockId: string, targetPeriodKey: string) => {
    const dragged = originPeriod.items.find((i) => i.blockId === blockId)
    if (!dragged) return
    const targetPeriod = periodsRef.current.get(targetPeriodKey)

    originPeriod.setItems((prev) => prev.filter((i) => i.blockId !== blockId))

    // Parse "scale:YYYY-MM-DD" back into what upsertPlanning needs. Reading
    // it off the still-mounted `targetPeriod` registration when the target
    // is open (its own `scale`/`anchor` are already the right shape,
    // avoiding a second parse) — falling back to parsing `targetPeriodKey`
    // itself when the target is a closed header, which never registered.
    const [targetScale, targetAnchorIso] = targetPeriod
      ? [targetPeriod.scale, targetPeriod.anchor.toISOString()]
      : splitPeriodKey(targetPeriodKey)

    const input = { blockId, scale: targetScale, anchor: targetAnchorIso, recurrence: null }
    upsertPlanning.mutate(input, {
      onError: () => {
        // Put it back where it was — the same rollback shape
        // ActionsListView's own reorder error handler already used.
        originPeriod.setItems((prev) => [...prev, dragged])
        notify({ tone: 'error', message: 'No se pudo mover a ese período.' })
      },
    })
  }

  /**
   * Entry point every `onDragEnd` branch below now calls instead of
   * `replanOne` directly — decides whether there is anything to ask about
   * first. With no same-period, own-planning children, this is
   * `replanOne` and nothing else; the modal genuinely never mounts for
   * the common case (a leaf action, or a parent whose children are all in
   * a different period already).
   */
  const replan = (originPeriod: RegisteredPeriod, blockId: string, targetPeriodKey: string) => {
    const ownPlanningChildren = ownPlanningDescendants(originPeriod, blockId)
    if (ownPlanningChildren.length === 0) {
      replanOne(originPeriod, blockId, targetPeriodKey)
      return
    }
    setPendingReplan({ originPeriod, blockId, targetPeriodKey, ownPlanningChildren })
  }

  /**
   * Resolves a pending confirmation — `moveChildren: true` replans the
   * parent AND every same-period, own-planning descendant found earlier
   * (`ownPlanningChildren`, already the full qualifying subtree, not just
   * direct children — see `ownPlanningDescendants`'s own comment on why
   * one answer applies recursively). `false` moves only the parent,
   * leaving every one of those descendants exactly where they are —
   * Samuel: "si eligió no mover, se mueve padre, pero hijo queda donde
   * está, igual el nieto."
   */
  const resolvePendingReplan = (moveChildren: boolean) => {
    if (!pendingReplan) return
    const { originPeriod, blockId, targetPeriodKey, ownPlanningChildren } = pendingReplan
    setPendingReplan(null)
    replanOne(originPeriod, blockId, targetPeriodKey)
    if (moveChildren) {
      for (const child of ownPlanningChildren) {
        replanOne(originPeriod, child.blockId, targetPeriodKey)
      }
    }
  }

  const dropIndicatorFor = React.useCallback(
    (rowId: string): 'above' | 'below' | 'on' | null => (dropTarget?.overId === rowId ? dropTarget.band : null),
    [dropTarget],
  )

  const dragApi: ActionsDragApi = React.useMemo(
    () => ({
      registerPeriod: registerPeriodAndRecompute,
      unregisterPeriod: unregisterPeriodAndRecompute,
      dropTarget,
      dropIndicatorFor,
    }),
    [registerPeriodAndRecompute, unregisterPeriodAndRecompute, dropTarget, dropIndicatorFor],
  )

  return (
    <ActionsDragProvider value={dragApi}>
      <DndContext
        sensors={sensors}
        // rectIntersection, not closestCenter: this only needs to know
        // which row's (or header's) box the dragged item overlaps — the
        // actual above/below/on decision is bandFor's job.
        collisionDetection={rectIntersection}
        onDragStart={onDragStart}
        onDragMove={onDragMove}
        onDragEnd={onDragEnd}
      >
        <SortableContext items={sortableIds} strategy={sortingStrategy}>
          {/*
            Three-zone layout so the existing centered column (middle)
            never moves when the group column (left) appears — Samuel was
            explicit about this:
              ------{______}------          before
              ----||-{______}------          after (wanted)
              ------||-{______}------        after (NOT wanted — shifts the centered block)
            `flex-1` on both the left wrapper and the right spacer keeps
            them equal width, so the middle column's own `max-w-3xl` stays
            centered on the viewport exactly as it was — the left wrapper
            just gives GroupingColumn a right-aligned place to sit inside
            what used to be empty margin, and the matching spacer on the
            right is what keeps the arithmetic symmetric. When there's no
            groupScale for the current scale, the left wrapper renders
            empty and the layout is pixel-identical to before this change.
          */}
          <div className="flex">
            {/* justify-end with no padding of its own — a first cut used
                `pr-3` here, and it broke the very centering this layout
                exists to preserve: confirmed live (Playwright, real
                bounding rects) that padding INSIDE a `flex-1` widens that
                item's own min-content floor once its child has non-zero
                intrinsic width (GroupingColumn's `w-8` blocks), so the
                left zone measured 198px against the right spacer's
                186px — a 12px drift, exactly the padding. The gap instead
                lives on GroupingColumn's own right edge (`mr-3`, below),
                which affects only where its content sits inside this
                zone, never this zone's own flex-basis math. */}
            <div className="flex flex-1 justify-end">
              {groupScale && (
                // marginTop pushes the whole column down past the
                // "Cargar más" button's own real height + gap — see this
                // file's own comment on `topOffsetPx` for why that space
                // exists on the centered column's side but had nothing
                // equivalent here before this fix, confirmed live
                // (Playwright) as a constant 36px misalignment between a
                // group block's own top and its first day's actual top.
                <div style={{ marginTop: `${topOffsetPx}px` }}>
                  <GroupingColumn
                    anchors={anchors}
                    scale={scale}
                    groupScale={groupScale}
                    rowHeights={pureRowHeights}
                    onNavigate={handleDrillDown}
                  />
                </div>
              )}
            </div>

            <div className="w-full max-w-3xl shrink-0 space-y-3">
              <div ref={futureButtonRef} className="flex justify-center" data-row-key={FUTURE_BUTTON_KEY}>
                <button
                  onClick={() => setFuture((f) => f + 3)}
                  className="flex items-center gap-1 rounded-md px-3 py-1 text-xs text-gray-400 hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-800"
                >
                  <ChevronsUp className="h-3.5 w-3.5" />
                  Cargar más
                </button>
              </div>

              {anchors.map((anchor) => (
                <div key={`${scale}:${anchor.toISOString()}`} ref={setRowRef(anchor.toISOString())} data-row-key={anchor.toISOString()}>
                  <PeriodBlock anchor={anchor} scale={scale} onDrillDown={handleDrillDown} />
                </div>
              ))}

              {/* No button here — the past direction auto-loads on scroll
                  (this file's own comment above the scroll listener
                  explains the asymmetry with the future direction's
                  button). This is now a plain loading hint, not a
                  measured sentinel — the scroll listener reads
                  `<main>`'s own scrollTop/scrollHeight directly, so it
                  needs no DOM node of its own to observe. */}
              <div className="flex justify-center py-2 text-xs text-gray-400">
                Cargando más…
              </div>
            </div>

            <div className="flex-1" aria-hidden />
          </div>
        </SortableContext>
      </DndContext>

      {pendingReplan && (
        <MoveChildrenConfirm
          childTitles={pendingReplan.ownPlanningChildren.map((c) => c.title)}
          onMoveChildren={() => resolvePendingReplan(true)}
          onMoveOnlyParent={() => resolvePendingReplan(false)}
          onCancel={() => setPendingReplan(null)}
        />
      )}
    </ActionsDragProvider>
  )
}

/**
 * Samuel, 2026-09-08: "considero buen UI/UX si en ese caso el usuario es
 * consultado si desea mover el planning de las sub-acciones también, así
 * evitamos hacerle mover manualmente cada una." A plain modal — same
 * `fixed inset-0 z-50` overlay pattern `BlockEditor.tsx`'s own overlay
 * mode already uses — naming exactly which sub-actions are affected
 * (Samuel's own explicit ask: "Modal simple con lista de los hijos
 * afectados"), not a toast, because the decision genuinely branches the
 * outcome (three real states: move everything, move only the parent, or
 * abandon the whole move) rather than being a dismissible aside.
 */
function MoveChildrenConfirm({
  childTitles,
  onMoveChildren,
  onMoveOnlyParent,
  onCancel,
}: {
  childTitles: readonly string[]
  onMoveChildren: () => void
  onMoveOnlyParent: () => void
  onCancel: () => void
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 p-4 pt-[10vh]" onClick={onCancel}>
      <div
        className="w-full max-w-sm rounded-lg bg-white p-4 shadow-xl dark:bg-gray-900"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="text-sm font-semibold text-gray-900 dark:text-gray-100">
          Mover sub-acciones también
        </h2>
        <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
          {childTitles.length === 1
            ? 'Esta sub-acción está planificada para el mismo período:'
            : `Estas ${childTitles.length} sub-acciones están planificadas para el mismo período:`}
        </p>
        <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto rounded-md border border-gray-100 p-2 text-sm text-gray-700 dark:border-gray-800 dark:text-gray-300">
          {childTitles.map((title, i) => (
            <li key={i} className="truncate">
              {title || 'Sin título'}
            </li>
          ))}
        </ul>
        <div className="mt-4 flex justify-end gap-2">
          <button
            onClick={onMoveOnlyParent}
            className="rounded-md px-3 py-1.5 text-sm font-medium text-gray-600 transition-colors hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800"
          >
            Solo este
          </button>
          <button
            onClick={onMoveChildren}
            className="rounded-md bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white transition-colors hover:bg-emerald-700"
          >
            Mover también
          </button>
        </div>
      </div>
    </div>
  )
}

/** Same date-key shape as `@/actions/periods`' own `toKey` — duplicated in one line here rather than imported, because importing it would pull `@/actions/periods` in only for this, and the format (YYYY-MM-DD, local calendar fields) is stable enough that a second copy is not a real duplication risk. */
function toDateKey(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** Reverses `${scale}:${dateKey}` back into `{scale, anchor}` for a closed header's period key — the header itself never registers (PeriodBlock.spec.tsx: only an open block mounts ActionsListView), so its scale/anchor has to come from its own id rather than a lookup. */
function splitPeriodKey(key: string): [string, string] {
  const [scale, dateKey] = key.split(':')
  return [scale!, `${dateKey}T00:00:00`]
}
