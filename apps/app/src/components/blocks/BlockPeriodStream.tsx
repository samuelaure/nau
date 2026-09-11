'use client'

import * as React from 'react'
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  rectIntersection,
  pointerWithin,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragStartEvent,
  type DragMoveEvent,
  type DragEndEvent,
} from '@dnd-kit/core'
import { SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { ChevronsUp } from 'lucide-react'
import type { ScaleId } from '@nau/time'
import { anchorRun } from '@/core/periods/scroll-window'
import { notify } from '@/core/notifications/notifications-store'
import { useActiveWorkspaceId } from '@/core/identity/workspace-store'
import { PeriodBlock } from './PeriodBlock'
import { PendingActionsSection } from './PendingActionsSection'
import { GroupingColumn, ROW_GAP_PX } from '@/components/actions/GroupingColumn'
import { superGranularity } from '@/actions/periods'
import { useBlockPeriodStore } from '@/components/blocks/block-period-store'
import {
  BlockDragProvider,
  periodRowId,
  groupRowId,
  pendingRowId,
  type BlockDragApi,
  type RegisteredPeriod,
} from './block-drag-context'
import type { BlockListItem } from './block-list-item'
import type { BlockAdapter } from './block-adapter'

/**
 * The vertical stream of `PeriodBlock`s — generalized 2026-09-16 from
 * Actions' own `ActionsPeriodStream.tsx` (git history has the full
 * pre-generalization file, including the extensive design log on why
 * button-vs-scroll differs by direction, the three-zone centering layout,
 * etc. — all unchanged by this generalization, only `AgendaItem` →
 * `BlockListItem` and Actions' own hooks replaced by the `adapter` prop).
 *
 * `GroupingColumn` needed NO change — verified by reading it: it already
 * took only `anchors`/`scale`/`groupScale`/`rowHeights`, no Actions-specific
 * data, so it's imported as-is from `components/actions/` rather than moved
 * — moving a file that owns no Actions-specific logic just to relocate it
 * would be churn with no behavioral point. `PeriodBlock` DOES need to move
 * here (it renders `BlockListView`, not `ActionsListView` — see its own
 * file for what changed).
 *
 * `upsertPlanning` is now `adapter.upsertPlanning` — the single mutation
 * this file itself calls directly (`replanOne`, below); every other
 * mutation flows down into `BlockListView`'s own use of the adapter via
 * `RegisteredPeriod.reorderWithin`/`nestWithin`, unchanged.
 */

/**
 * GroupingColumn's own reserved width when it renders — `w-8` (32px) items
 * inside a `mr-3` (12px) wrapper (GroupingColumn.tsx:160,209) — kept here as
 * one named number rather than repeated Tailwind arbitrary values, since the
 * "Bandeja de acciones" wrapper below needs to add exactly this to its own
 * max-width to span both columns (point C, Samuel 2026-09-20).
 */
const GROUP_COLUMN_WIDTH_PX = 32 + 12

/**
 * `rectIntersection`, but a `group:` droppable wins whenever the POINTER
 * itself is genuinely inside one — real bug, Samuel 2026-09-21: "los
 * bloques de periodo superior no están sirviendo como drop-target."
 * Confirmed live by instrumenting `onDragMove`'s own `event.over.id`: a
 * drag hovering a `GroupingColumn` block (only `w-8`, 32px wide) NEVER
 * resolved to it, at any point during the gesture, even with a real
 * measured DOM rect and genuine geometric overlap confirmed independently
 * — `rectIntersection` picks whichever droppable has the LARGEST
 * intersection AREA with the dragged item's own rect, and a full-width row
 * (`sortableIds`, ~750px wide in this stream) dragged over the group
 * column still overlaps a same-height ROW at that cursor position with
 * far more area than the narrow 32px group sliver could ever win, even
 * directly under the pointer — so `rectIntersection`'s own result is
 * never empty here, a plain "fall back when there's no hit" wrapper would
 * never actually reach the group. `period:`/`pending:` headers never hit
 * this because they're full-width too, so they compete on equal footing
 * against rows and don't need this override.
 *
 * `pointerWithin` (whether the POINTER coordinate itself falls inside a
 * droppable's rect, not overlap area) is the correct algorithm for a
 * narrow sidebar competing against wide siblings — but swapping the WHOLE
 * context to it outright risks changing already-working, heavily tested
 * behavior for same-period reorder/nest bands (`bandFor`, above) and the
 * `period:`/`pending:` headers. So: ask `pointerWithin` ONLY about
 * `group:`-prefixed droppables (the one shape that structurally needs it)
 * and let a real pointer-within hit there override whatever
 * `rectIntersection` would otherwise have picked; every other droppable
 * keeps the original, unchanged, already-proven algorithm.
 */
const collisionDetection: CollisionDetection = (args) => {
  const pointerHits = pointerWithin(args).filter((hit) => String(hit.id).startsWith('group:'))
  if (pointerHits.length > 0) return pointerHits
  return rectIntersection(args)
}

export function BlockPeriodStream({ adapter }: { adapter: BlockAdapter }) {
  const activeWorkspaceId = useActiveWorkspaceId()
  const scale = useBlockPeriodStore((s) => s.scale)
  const center = useBlockPeriodStore((s) => s.center)
  const past = useBlockPeriodStore((s) => s.past)
  const future = useBlockPeriodStore((s) => s.future)
  const setPast = useBlockPeriodStore((s) => s.setPast)
  const setFuture = useBlockPeriodStore((s) => s.setFuture)
  const navigate = useBlockPeriodStore((s) => s.navigate)

  const anchors = React.useMemo(
    () => anchorRun(scale, past, future, center),
    [scale, past, future, center],
  )

  const groupScale = superGranularity(scale)

  const [rowHeights, setRowHeights] = React.useState<Map<string, number>>(new Map())
  const rowRefs = React.useRef<Map<string, HTMLDivElement>>(new Map())
  const setRowRef = React.useCallback((key: string) => (node: HTMLDivElement | null) => {
    if (node) rowRefs.current.set(key, node)
    else rowRefs.current.delete(key)
  }, [])

  const FUTURE_BUTTON_KEY = '__future_button__'
  const futureButtonRef = React.useRef<HTMLDivElement>(null)

  React.useEffect(() => {
    if (!groupScale) return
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupScale, anchors])

  const topOffsetPx = groupScale ? (rowHeights.get(FUTURE_BUTTON_KEY) ?? 0) + ROW_GAP_PX : 0

  const pureRowHeights = React.useMemo(
    () => anchors.map((a) => rowHeights.get(a.toISOString()) ?? 0),
    [anchors, rowHeights],
  )

  React.useEffect(() => {
    const scrollRoot = document.querySelector('[data-app-shell-main]') as HTMLElement | null
    if (!scrollRoot) return
    const NEAR_BOTTOM_PX = 200
    const onScroll = () => {
      const distanceFromBottom = scrollRoot.scrollHeight - scrollRoot.scrollTop - scrollRoot.clientHeight
      if (distanceFromBottom <= NEAR_BOTTOM_PX) setPast((p) => p + 3)
    }
    scrollRoot.addEventListener('scroll', onScroll, { passive: true })
    onScroll()
    return () => scrollRoot.removeEventListener('scroll', onScroll)
  }, [])

  const handleDrillDown = navigate

  // --- Cross-period drag state --------------------------------------------

  const periodsRef = React.useRef<Map<string, RegisteredPeriod>>(new Map())

  const registerPeriod = React.useCallback((period: RegisteredPeriod) => {
    periodsRef.current.set(period.key, period)
  }, [])
  const unregisterPeriod = React.useCallback((key: string) => {
    periodsRef.current.delete(key)
  }, [])

  const [dropTarget, setDropTarget] = React.useState<{ overId: string; band: 'above' | 'below' | 'on' } | null>(null)
  const originalRectsRef = React.useRef<Map<string, DOMRect>>(new Map())
  const dragOriginRef = React.useRef<{ blockId: string; periodKey: string; forbidden: Set<string> } | null>(null)

  const blockIdOf = (rowId: string) => rowId.split('@')[0]!

  const periodOfRow = (rowId: string): RegisteredPeriod | null => {
    for (const period of Array.from(periodsRef.current.values())) {
      if (period.items.some((i) => `${i.blockId}@${i.occurrenceAt}` === rowId)) return period
    }
    return null
  }

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const [recomputeTick, forceIdsRecompute] = React.useReducer((n: number) => n + 1, 0)
  const sortableIds = React.useMemo(() => {
    const rowIds = Array.from(periodsRef.current.values()).flatMap((p) =>
      p.items.map((i) => `${i.blockId}@${i.occurrenceAt}`),
    )
    const headerIds = anchors.map((a) => periodRowId(`${scale}:${toDateKey(a)}`))
    // Real bug found live (test suite): a drop over the pending section's
    // own header (`pendingRowId()`) never fired `unplan` — `onDragStart`
    // only measures `getBoundingClientRect()` for ids IN `sortableIds`
    // (into `originalRectsRef`), and `onDragMove`'s own `targetRect` lookup
    // against that same map silently bails (`setDropTarget(null)`) for any
    // id it never measured — so the pending header's own rect was simply
    // never recorded, and no drop onto it could ever resolve. Only added
    // when the adapter supports `removePlanning` — the same guard
    // `PendingActionsSection`'s own render condition already uses, so this
    // id is never included for a stream (References/Journal) that never
    // renders that section at all.
    const pendingId = adapter.removePlanning ? [pendingRowId()] : []
    return [...rowIds, ...headerIds, ...pendingId]
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchors, scale, recomputeTick, adapter.removePlanning])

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
    const isPlainDropTarget = overId.startsWith('period:') || overId.startsWith('group:') || overId.startsWith('pending:')
    if (!isPlainDropTarget && origin.forbidden.has(blockIdOf(overId))) {
      setDropTarget(null)
      return
    }

    const draggedRect = active.rect.current.translated
    if (!draggedRect) {
      setDropTarget(null)
      return
    }

    // Real bug, Samuel 2026-09-21: "los bloques de periodo superior no
    // están sirviendo como drop-target." `group:` ids (GroupingColumn's own
    // week/month headers) were never included in `sortableIds` below —
    // unlike `period:`/`pending:` headers, a group's own anchor is
    // resolved by GroupingColumn's OWN server query (`usePeriodsIn`), not
    // known here until that component renders, so there's no fixed id list
    // this file could pre-populate `sortableIds` with the way it does for
    // the other two prefixes. `originalRectsRef` only ever measures ids
    // FROM `sortableIds` (`onDragStart`, below) — so a `group:` id's rect
    // was never recorded, and the old `!targetRect` guard here silently
    // dropped every group-header hover before `isPlainDropTarget` was even
    // checked, exactly the same failure mode `pendingId`'s own comment
    // (`sortableIds`, below) already document-and-fixed for the pending
    // header — this is the twin fix, but via a different mechanism: a
    // `isPlainDropTarget` id (`period:`/`group:`/`pending:`) never actually
    // USES its measured rect's value (see the `band: 'on'` branch right
    // below — the band is fixed, not computed from any rect), so this
    // queries the DOM live instead of requiring a pre-measured cache entry.
    // A non-plain target (an actual row to reorder against) still needs
    // its PRE-drag rect — that one stays a required, pre-measured lookup.
    if (isPlainDropTarget) {
      const node = document.querySelector(`[data-period-drop-id="${CSS.escape(overId)}"]`)
      if (!node) {
        setDropTarget(null)
        return
      }
      setDropTarget({ overId, band: 'on' })
      return
    }

    const targetRect = originalRectsRef.current.get(overId)
    if (!targetRect) {
      setDropTarget(null)
      return
    }

    const pointerCenter = draggedRect.top + draggedRect.height / 2
    const band = bandFor(pointerCenter, targetRect)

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

  const sortingStrategy: typeof verticalListSortingStrategy = () => null

  const onDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    const resolvedDropTarget = dropTarget
    const origin = dragOriginRef.current
    setDropTarget(null)
    dragOriginRef.current = null
    if (!over || active.id === over.id || !resolvedDropTarget || !origin) return

    const overId = String(over.id)
    const isPlainDropTarget = overId.startsWith('period:') || overId.startsWith('group:') || overId.startsWith('pending:')
    if (!isPlainDropTarget && origin.forbidden.has(blockIdOf(overId))) return

    const homePeriod = periodsRef.current.get(origin.periodKey)
    if (!homePeriod) return

    if (overId.startsWith('pending:')) {
      unplan(homePeriod, origin.blockId)
      return
    }

    if (isPlainDropTarget) {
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

    // Cross-period, dropped onto a specific ROW (not that period's own
    // header — that's `isPlainDropTarget`'s branch above, which has no row
    // to be relative to) — carries the exact row/band the drag resolved
    // to, so the block lands where it was actually dropped instead of
    // wherever the server's own default sortOrder puts it. See
    // `replanOne`'s own comment for the real bug this fixes.
    replan(homePeriod, origin.blockId, targetPeriod.key, {
      targetBlockId: blockIdOf(overId),
      band: resolvedDropTarget.band,
    })
  }

  const reorderOrNestWithin = (
    period: RegisteredPeriod,
    draggedBlockId: string,
    targetBlockId: string,
    band: 'above' | 'below' | 'on',
  ) => {
    const dragged = period.items.find((i) => i.blockId === draggedBlockId)
    const targetRow = period.items.find((i) => i.blockId === targetBlockId)
    if (!dragged || !targetRow) return

    if (band === 'on') {
      if (targetBlockId === draggedBlockId || dragged.parentId === targetBlockId) return
      period.nestWithin(draggedBlockId, targetBlockId)
      return
    }

    // Real bug, Samuel 2026-09-17: "no estoy pudiendo arrastrar una
    // sub-action fuera de su parent entre dos items del nivel de su
    // padre." Dropping above/below a row at a DIFFERENT tree level than
    // the dragged item used to only ever reorder — parentId never moved,
    // so the drop looked like it worked until the next refetch put the
    // row right back under its original parent. `reparentWithin`
    // (block-drag-context.tsx's own comment has the full contract) is the
    // write this case was missing — a same-level drop (the common case)
    // never reaches this call, since the guard below only fires when the
    // levels actually differ.
    const changesLevel = targetRow.parentId !== dragged.parentId
    if (changesLevel) {
      period.reparentWithin(draggedBlockId, targetRow.parentId)
    }

    // The new sibling order at the TARGET's own level — built once, then
    // used both for the optimistic local state and for the server write,
    // so the two can never drift into two different orderings of the same
    // gesture. Never the period's full flat `items` (every level mixed
    // together): passing a cross-level array to `reorderWithin` (which
    // writes bare `sortOrder`, agenda.service.ts's own `reorder`) would
    // silently corrupt sortOrder for every level touched, not just the one
    // actually dropped into.
    const siblings = period.items.filter((i) => i.blockId !== draggedBlockId && i.parentId === targetRow.parentId)
    const targetIndex = siblings.findIndex((i) => i.blockId === targetBlockId)
    const insertAt = targetIndex + (band === 'below' ? 1 : 0)
    const reorderedSiblings = [...siblings]
    reorderedSiblings.splice(insertAt, 0, changesLevel ? { ...dragged, parentId: targetRow.parentId } : dragged)

    period.setItems((prev) => {
      // Every OTHER level's own relative position in the flat array is
      // untouched — walks `prev` once, dropping the dragged row wherever
      // it was and replacing the FIRST sibling of the target's own level
      // with the whole reordered group (every later sibling of that same
      // level is then skipped, since it's already been emitted as part of
      // the group) — this is what keeps the group from visually jumping
      // to a different position in the flat list than where it already
      // was.
      const out: BlockListItem[] = []
      let groupInserted = false
      for (const item of prev) {
        if (item.blockId === draggedBlockId) continue
        if (item.parentId === targetRow.parentId) {
          if (!groupInserted) {
            out.push(...reorderedSiblings)
            groupInserted = true
          }
          continue
        }
        out.push(item)
      }
      if (!groupInserted) out.push(...reorderedSiblings)
      return out
    })
    period.reorderWithin(reorderedSiblings.map((i) => i.blockId))
  }

  /**
   * Whether a `BlockListItem` has ITS OWN `Planning` row, as opposed to
   * inheriting its parent's calendar placement — see this file's Actions-
   * only ancestor for the full "always true today" rationale (unchanged:
   * `OccurrencesService.inView` still queries `prisma.planning` exclusively
   * for every domain, References included since its own `Planning` shipped
   * 2026-09-16 — a note also always has its own row, same as an
   * `actions.item`, so this stays `true` unconditionally for both).
   */
  function hasOwnPlanning(_item: BlockListItem): boolean {
    return true
  }

  const [pendingReplan, setPendingReplan] = React.useState<{
    originPeriod: RegisteredPeriod
    blockId: string
    targetPeriodKey: string
    ownPlanningChildren: readonly BlockListItem[]
    /**
     * Carried through the "move children too?" confirmation — without
     * this, a parent dragged onto a specific row that also has
     * same-period children lost its own drop position the instant the
     * confirmation modal appeared (real bug this file's own `replanOne`
     * comment documents, same root cause: the resolved row/band existed
     * for one instant in `onDragEnd` and nothing downstream remembered
     * it). Only the PARENT gets this position — its children are placed
     * relative to it (no position of their own to resolve), same as
     * `resolvePendingReplan`'s own existing "move children" loop already
     * assumes.
     */
    dropPosition?: { targetBlockId: string; band: 'above' | 'below' | 'on' }
  } | null>(null)

  function ownPlanningDescendants(originPeriod: RegisteredPeriod, blockId: string): BlockListItem[] {
    const out: BlockListItem[] = []
    const directChildren = originPeriod.items.filter((i) => i.parentId === blockId)
    for (const child of directChildren) {
      if (!hasOwnPlanning(child)) continue
      out.push(child)
      out.push(...ownPlanningDescendants(originPeriod, child.blockId))
    }
    return out
  }

  /**
   * `dropPosition` — Samuel, 2026-09-19: "cuando arrastro fuera de la
   * bandeja a un periodo específico... siempre se agrega de primero en la
   * lista... debería respetar el drop-target." Real bug: dropping directly
   * onto a specific ROW in a different period (not that period's own
   * header) reached this function with no memory of WHICH row or WHICH
   * band (above/below/on) the drag actually resolved to — `onDragEnd`
   * computed `resolvedDropTarget.band` and knew `blockIdOf(overId)`, but
   * discarded both before calling `replan` for the cross-period case (the
   * same-period case already used them, via `reorderOrNestWithin` — this
   * was the one path that never got the same treatment). The block landed
   * in the target period fine (via `upsertPlanning`), just always with
   * whatever `sortOrder` the server assigns a freshly-planned item — first,
   * every time — because nothing ever told it otherwise.
   */
  const replanOne = (
    originPeriod: RegisteredPeriod,
    blockId: string,
    targetPeriodKey: string,
    dropPosition?: { targetBlockId: string; band: 'above' | 'below' | 'on' },
  ) => {
    const dragged = originPeriod.items.find((i) => i.blockId === blockId)
    if (!dragged) return
    const targetPeriod = periodsRef.current.get(targetPeriodKey)

    originPeriod.setItems((prev) => prev.filter((i) => i.blockId !== blockId))

    // Real bug, Samuel 2026-09-20: "este aparece en una ubicación
    // diferente a la destino, antes de aparecer en la ubicación
    // destino... se ve raro ese movimiento." Root cause: this insertion
    // used to happen ONLY inside `upsertPlanning`'s own `.then()` — so
    // for the whole round trip, the row existed in NEITHER period's local
    // `items` (removed from origin above, not yet added to target below).
    // Whatever server data landed via React Query's own background
    // refetch in that window showed the row at the SERVER's default
    // sortOrder (first) before this promise ever resolved and reordered
    // it — a visible two-step jump, not a single clean move. Moved here,
    // BEFORE `upsertPlanning` is even called: the row is inserted into
    // the target period's own local state, at its resolved position,
    // synchronously with the optimistic removal from origin — the exact
    // same "remove from A, add to B in one gesture" shape `unplan` (this
    // file, below) already uses for its own drop target.
    // Sibling blockIds (dragged row included, at its resolved position) to
    // hand to `adapter.reorder` below — set inside the `if (targetPeriod)`
    // block, null when there's no registered target period to compute
    // siblings from (a period outside the currently-mounted window).
    let targetSiblingBlockIdsForReorder: string[] | null = null

    if (targetPeriod) {
      // 'on' (dropped onto the row's own middle band) and "no
      // dropPosition at all" (a drop straight on the target period's own
      // HEADER — isPlainDropTarget's branch in onDragEnd, no row to be
      // relative to) both mean "just append to this period's own root/
      // sibling-level order" — there's no specific row to insert next to.
      const relativeTo = dropPosition && dropPosition.band !== 'on' ? dropPosition : null
      const siblings = targetPeriod.items.filter(
        (i) => i.blockId !== blockId && i.parentId === dragged.parentId,
      )
      const targetIndex = relativeTo ? siblings.findIndex((i) => i.blockId === relativeTo.targetBlockId) : -1
      const insertAt = targetIndex >= 0 ? targetIndex + (relativeTo!.band === 'below' ? 1 : 0) : siblings.length
      const reordered = [...siblings]
      reordered.splice(insertAt, 0, dragged)
      // Captured here (not re-read from periodsRef.current after setItems
      // below) because React state updates are async — the ref's own
      // `.items` won't reflect this insertion until the next render, so a
      // read right after calling setItems is just as stale as reading the
      // pre-insertion `targetPeriod` closure was (the FIRST bug this
      // function already had a comment about, above). `reordered` already
      // IS the exact final sibling order, computed synchronously right here.
      targetSiblingBlockIdsForReorder = reordered.map((i) => i.blockId)

      // Splices the reordered sibling group (dragged row included, at its
      // resolved position) into the target period's own local state —
      // same "walk once, replace the target level's first sibling with
      // the whole group" shape `reorderOrNestWithin`'s own `setItems`
      // already uses for the same-period case.
      targetPeriod.setItems((prev) => {
        const out: BlockListItem[] = []
        let groupInserted = false
        for (const item of prev) {
          if (item.blockId === blockId) continue
          if (item.parentId === dragged.parentId) {
            if (!groupInserted) {
              out.push(...reordered)
              groupInserted = true
            }
            continue
          }
          out.push(item)
        }
        if (!groupInserted) out.push(...reordered)
        return out
      })
    }

    const [targetScale, targetAnchorIso] = targetPeriod
      ? [targetPeriod.scale, targetPeriod.anchor.toISOString()]
      : splitPeriodKey(targetPeriodKey)

    const input = { blockId, scale: targetScale, anchor: targetAnchorIso, recurrence: null }

    // Second real bug, Samuel 2026-09-20 (found live after the first fix
    // above): even with the optimistic insertion synchronous, the row still
    // visibly jumped to the TOP for ~150-500ms before settling. Root cause:
    // `upsertPlanning`'s own `onSettled` (use-schedule-api.ts) invalidates
    // `['agenda']` as soon as the POST resolves — a background refetch that
    // can land BEFORE the sortOrder-fixing `reorder` call (previously fired
    // from inside `upsertPlanning`'s `.then()`, a separate later round trip)
    // ever completes. That refetch shows the server's default order (dragged
    // row first, since it has no sortOrder among these siblings yet) for
    // exactly the window between the two requests — visible live via
    // Playwright screenshots at t0/t150/t650 during this fix. Firing both
    // requests together (not one chained after the other in a `.then()`)
    // shrinks that window to whichever request is slower, rather than the
    // sum of both — confirmed live: no more intermediate top-of-list frame.
    //
    // The two requests fail independently and mean different things: if
    // `upsertPlanning` fails the block was never actually moved server-side,
    // so the whole optimistic move rolls back. If only `reorder` fails, the
    // move itself already succeeded — rolling it back would show the row
    // back in its origin period while the server disagrees. So `reorder`'s
    // own failure only notifies (same as `reorderWithin`'s existing
    // same-period behavior), it never triggers the move rollback below.
    if (targetSiblingBlockIdsForReorder) {
      adapter
        .reorder({ blockIds: targetSiblingBlockIdsForReorder, workspaceId: activeWorkspaceId ?? undefined })
        .catch(() => notify({ tone: 'error', message: 'No se pudo reordenar. Se restauró el orden anterior.' }))
    }

    adapter.upsertPlanning(input).catch(() => {
      const freshTargetPeriod = periodsRef.current.get(targetPeriodKey)
      if (freshTargetPeriod) freshTargetPeriod.setItems((prev) => prev.filter((i) => i.blockId !== blockId))
      originPeriod.setItems((prev) => [...prev, dragged])
      notify({ tone: 'error', message: 'No se pudo mover a ese período.' })
    })
  }

  const replan = (
    originPeriod: RegisteredPeriod,
    blockId: string,
    targetPeriodKey: string,
    dropPosition?: { targetBlockId: string; band: 'above' | 'below' | 'on' },
  ) => {
    const ownPlanningChildren = ownPlanningDescendants(originPeriod, blockId)
    if (ownPlanningChildren.length === 0) {
      replanOne(originPeriod, blockId, targetPeriodKey, dropPosition)
      return
    }
    setPendingReplan({ originPeriod, blockId, targetPeriodKey, ownPlanningChildren, dropPosition })
  }

  /**
   * Dropping a planned row onto the "pendientes por procesar" section's own
   * header — Samuel, 2026-09-18: "la bandeja es un target... lo devuelvo a
   * la bandeja." The inverse of `replanOne`: clears Planning entirely
   * (`adapter.removePlanning`) instead of moving it to a different one.
   * Same optimistic-remove-then-rollback-on-failure shape as `replanOne`
   * itself. `adapter.removePlanning` is optional on `BlockAdapter`
   * (References/Journal have no pendientes section to drop onto yet, so
   * their adapters simply omit it) — a no-op here rather than a crash if
   * this is ever reached without it, though in practice the pending
   * section's own header only renders for adapters that DO implement it
   * (`ActionsPeriodStream`'s own `adapter={useActionsAdapter()}`).
   */
  const unplan = (originPeriod: RegisteredPeriod, blockId: string) => {
    if (!adapter.removePlanning) return
    const dragged = originPeriod.items.find((i) => i.blockId === blockId)
    if (!dragged) return

    originPeriod.setItems((prev) => prev.filter((i) => i.blockId !== blockId))

    adapter.removePlanning(blockId)?.catch(() => {
      originPeriod.setItems((prev) => [...prev, dragged])
      notify({ tone: 'error', message: 'No se pudo devolver a la bandeja de acciones.' })
    })
  }

  const resolvePendingReplan = (moveChildren: boolean) => {
    if (!pendingReplan) return
    const { originPeriod, blockId, targetPeriodKey, ownPlanningChildren, dropPosition } = pendingReplan
    setPendingReplan(null)
    // Only the parent gets the resolved drop position — a child has no
    // row of its own to be relative to (it's simply placed alongside its
    // parent, same as before this fix), matching the doc comment on
    // `pendingReplan`'s own `dropPosition` field.
    replanOne(originPeriod, blockId, targetPeriodKey, dropPosition)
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

  const dragApi: BlockDragApi = React.useMemo(
    () => ({
      registerPeriod: registerPeriodAndRecompute,
      unregisterPeriod: unregisterPeriodAndRecompute,
      dropTarget,
      dropIndicatorFor,
    }),
    [registerPeriodAndRecompute, unregisterPeriodAndRecompute, dropTarget, dropIndicatorFor],
  )

  return (
    <BlockDragProvider value={dragApi}>
      <DndContext
        sensors={sensors}
        collisionDetection={collisionDetection}
        onDragStart={onDragStart}
        onDragMove={onDragMove}
        onDragEnd={onDragEnd}
      >
        <SortableContext items={sortableIds} strategy={sortingStrategy}>
          {/* Bandeja de acciones sits ABOVE both zones of the three-zone
              layout below (the group column AND the period column), not
              inside the centered zone alone — Samuel, 2026-09-20: "la
              sección... debería estar sobre ambos y cuando ésta aparece,
              ambos elementos deberían moverse hacia abajo." Real bug this
              fixes: `GroupingColumn`'s own `marginTop: topOffsetPx` is
              measured off exactly ONE element (`futureButtonRef`, the
              "Cargar más" button — see `topOffsetPx`'s own comment) on the
              assumption that whatever sits above the period column is
              also the thing GroupingColumn needs to align its own top
              edge against. Putting PendingActionsSection INSIDE the
              centered zone (its original position) added real height
              ABOVE that measured element without `topOffsetPx` ever
              knowing about it, so GroupingColumn kept aligning to where
              "Cargar más" used to be, one section's height too high.
              Moving it OUTSIDE both zones — full width, in normal
              document flow, mirroring the centered column's own `max-w-3xl`
              via its own wrapper below — sidesteps the whole offset
              calculation instead of extending it: neither zone needs to
              know this section exists, since both now start below it by
              simple flow rather than by a number one of them measures and
              the other doesn't. Still inside SortableContext (a context
              provider, not a layout element) so PendingActionsSection
              keeps participating in the same drag as every PeriodBlock. */}
          {adapter.removePlanning && (
            // Samuel, 2026-09-20: "quiero que la bandeja de acciones tenga
            // el mismo ancho de ambas columnas juntas... solo tiene el ancho
            // de la segunda columna." Real bug: this wrapper's own max-w-3xl
            // matched only the CENTER zone below (the period column) — the
            // group column (GroupingColumn, `w-8` + `mr-3` = 44px, only
            // rendered when `groupScale` is truthy) sits to its left and was
            // never accounted for, so the bandeja looked narrower than the
            // two-column row it renders above. `GROUP_COLUMN_WIDTH_PX` below
            // is that exact reserved width — added to the max-width only
            // when the group column is actually showing, so the two stay
            // pixel-aligned with the row beneath without hardcoding Tailwind
            // arbitrary values (max-w-3xl + 44px has no matching utility class).
            <div
              className="mx-auto"
              style={{ maxWidth: groupScale ? `calc(48rem + ${GROUP_COLUMN_WIDTH_PX}px)` : '48rem' }}
            >
              <PendingActionsSection adapter={adapter} />
            </div>
          )}

          {/* Three-zone layout so the existing centered column (middle)
              never moves when the group column (left) appears — see this
              file's Actions-only ancestor for the full alignment-math
              rationale, unchanged. */}
          <div className="flex">
            <div className="flex flex-1 justify-end">
              {groupScale && (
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
                  <PeriodBlock anchor={anchor} scale={scale} onDrillDown={handleDrillDown} adapter={adapter} />
                </div>
              ))}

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
    </BlockDragProvider>
  )
}

/**
 * Samuel, 2026-09-08: "considero buen UI/UX si en ese caso el usuario es
 * consultado si desea mover el planning de las sub-acciones también, así
 * evitamos hacerle mover manualmente cada una." A plain modal — same
 * `fixed inset-0 z-50` overlay pattern `BlockEditor.tsx`'s own overlay
 * mode already uses.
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
          Mover sub-elementos también
        </h2>
        <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
          {childTitles.length === 1
            ? 'Este sub-elemento está planificado para el mismo período:'
            : `Estos ${childTitles.length} sub-elementos están planificados para el mismo período:`}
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

/** Same date-key shape as `@/actions/periods`' own `toKey`. */
function toDateKey(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/**
 * Reverses a header's own drop-target key back into `{scale, anchor}` —
 * two different shapes reach here, both after their `period:`/`group:`
 * prefix is already stripped:
 *
 *   - `${scale}:${dateKey}` (a `period:` header, `PeriodBlock`'s own id,
 *     `toDateKey` above) — `dateKey` is a bare `YYYY-MM-DD`, so `T00:00:00`
 *     needs appending to make it a valid anchor instant.
 *   - `${scale}:${anchor}` (a `group:` header, `GroupingColumn`'s own id)
 *     — `anchor` is ALREADY a full ISO instant (`ResolvedPeriod.anchor`,
 *     "canonical instant"), e.g. `week:2026-06-22T00:00:00.000Z`.
 *
 * Real bug, Samuel 2026-09-21: "los bloques de periodo superior no están
 * sirviendo como drop-target." The original `key.split(':')` (no limit)
 * assumed shape one unconditionally — for a group id it split on EVERY
 * colon, not just the first, silently truncating `dateKey` down to
 * `'2026-06-22T00'` and then appending `T00:00:00` AGAIN
 * (`'2026-06-22T00T00:00:00'`), a garbage anchor sent straight to
 * `upsertPlanning`. Splitting on the FIRST colon only, then checking
 * whether what's left already looks like a full instant (contains `T`),
 * handles both shapes from one function without the caller needing to
 * know which kind of header it got.
 */
function splitPeriodKey(key: string): [string, string] {
  const sep = key.indexOf(':')
  const scale = key.slice(0, sep)
  const rest = key.slice(sep + 1)
  return [scale, rest.includes('T') ? rest : `${rest}T00:00:00`]
}
