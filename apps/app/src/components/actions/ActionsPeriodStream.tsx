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
import { ChevronsUp, ChevronsDown } from 'lucide-react'
import type { ScaleId } from '@nau/time'
import { anchorRun } from '@/core/periods/scroll-window'
import { useUpsertPlanning } from '@/hooks/use-schedule-api'
import { notify } from '@/core/notifications/notifications-store'
import { PeriodBlock } from './PeriodBlock'
import {
  ActionsDragProvider,
  periodRowId,
  type ActionsDragApi,
  type RegisteredPeriod,
} from './actions-drag-context'

/**
 * The vertical stream of `PeriodBlock`s — today, a run of days around now,
 * each independently collapsible, "Cargar más" at either end rather than
 * auto-loading scroll.
 *
 * That button-not-scroll choice is not a stylistic default: the legacy
 * `Dashboard.tsx` this replaces documents that an automatic scroll-to-load
 * already took down the API's rate limiter once in production, measured,
 * not hypothetical. Kept here rather than re-litigated.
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
  const [scale, setScale] = React.useState<ScaleId>('day')
  const [center, setCenter] = React.useState<Date>(new Date())
  const [past, setPast] = React.useState(3)
  const [future, setFuture] = React.useState(1)

  const anchors = React.useMemo(
    () => anchorRun(scale, past, future, center),
    [scale, past, future, center],
  )

  const handleDrillDown = (anchor: Date, childScale: ScaleId) => {
    setScale(childScale)
    setCenter(anchor)
    // Reset the window — a drill-down is a fresh view at the new scale, not
    // a continuation of however far the previous scale's stream had been
    // extended.
    setPast(3)
    setFuture(1)
  }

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
    const isHeader = overId.startsWith('period:')
    if (!isHeader && origin.forbidden.has(blockIdOf(overId))) {
      setDropTarget(null)
      return
    }

    const draggedRect = active.rect.current.translated
    const targetRect = originalRectsRef.current.get(overId)
    if (!draggedRect || !targetRect) {
      setDropTarget(null)
      return
    }

    // A header has no above/below — there is nothing to reorder relative
    // to, only "place it in this period". Always reads as 'on', matching
    // the same highlight ActionRow already uses for "this becomes its new
    // home"/parent.
    if (isHeader) {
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
    // Defense in depth, not the primary guard — onDragMove already
    // withholds `dropTarget` for a forbidden row. Kept anyway: a rule
    // serious enough to make "a whole group disappeared" (the real
    // incident this class of guard exists for, ActionsListView's own
    // history) must not depend solely on intermediate frame state.
    if (!overId.startsWith('period:') && origin.forbidden.has(blockIdOf(overId))) return

    const homePeriod = periodsRef.current.get(origin.periodKey)
    if (!homePeriod) return

    if (overId.startsWith('period:')) {
      replan(homePeriod, origin.blockId, overId.slice('period:'.length))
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
  const replan = (originPeriod: RegisteredPeriod, blockId: string, targetPeriodKey: string) => {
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
          <div className="mx-auto max-w-3xl space-y-3">
            <div className="flex justify-center">
              <button
                onClick={() => setFuture((f) => f + 3)}
                className="flex items-center gap-1 rounded-md px-3 py-1 text-xs text-gray-400 hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-800"
              >
                <ChevronsUp className="h-3.5 w-3.5" />
                Cargar más
              </button>
            </div>

            {anchors.map((anchor) => (
              <PeriodBlock key={`${scale}:${anchor.toISOString()}`} anchor={anchor} scale={scale} onDrillDown={handleDrillDown} />
            ))}

            <div className="flex justify-center">
              <button
                onClick={() => setPast((p) => p + 3)}
                className="flex items-center gap-1 rounded-md px-3 py-1 text-xs text-gray-400 hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-800"
              >
                <ChevronsDown className="h-3.5 w-3.5" />
                Cargar más
              </button>
            </div>
          </div>
        </SortableContext>
      </DndContext>
    </ActionsDragProvider>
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
