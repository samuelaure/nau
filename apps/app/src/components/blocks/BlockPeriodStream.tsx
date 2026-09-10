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
import { notify } from '@/core/notifications/notifications-store'
import { PeriodBlock } from './PeriodBlock'
import { PendingActionsSection } from './PendingActionsSection'
import { GroupingColumn, ROW_GAP_PX } from '@/components/actions/GroupingColumn'
import { superGranularity } from '@/actions/periods'
import { useActionsPeriodStore } from '@/components/actions/actions-period-store'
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
export function BlockPeriodStream({ adapter }: { adapter: BlockAdapter }) {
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
    const targetRect = originalRectsRef.current.get(overId)
    if (!draggedRect || !targetRect) {
      setDropTarget(null)
      return
    }

    if (isPlainDropTarget) {
      setDropTarget({ overId, band: 'on' })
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

    const [targetScale, targetAnchorIso] = targetPeriod
      ? [targetPeriod.scale, targetPeriod.anchor.toISOString()]
      : splitPeriodKey(targetPeriodKey)

    const input = { blockId, scale: targetScale, anchor: targetAnchorIso, recurrence: null }
    adapter.upsertPlanning(input)
      .then(() => {
        // Only meaningful once the target period is a REGISTERED period
        // this stream already knows about (it's open, same reasoning
        // `periodOfRow` only ever finds a row inside an open period) — a
        // drop straight onto a CLOSED period's own header has no row to
        // be relative to in the first place (isPlainDropTarget's own
        // branch, `onDragEnd`), so `dropPosition` is never passed for
        // that case at all; this guard is for the case where it WAS
        // passed but the target period happened to close/unregister
        // between the drag ending and this promise resolving.
        if (!dropPosition || !targetPeriod) return
        // 'on' (dropped onto the row's own middle band) has no ordering
        // meaning outside the SAME period (nestWithin's own job there) —
        // cross-period, "on" a row simply means "into this period", same
        // as dropping on its header; band-based ordering only applies to
        // above/below.
        if (dropPosition.band === 'on') return

        const siblings = targetPeriod.items.filter(
          (i) => i.blockId !== blockId && i.parentId === dragged.parentId,
        )
        const targetIndex = siblings.findIndex((i) => i.blockId === dropPosition.targetBlockId)
        if (targetIndex < 0) return // the target row isn't a sibling at dragged's own level — nothing to insert relative to
        const insertAt = targetIndex + (dropPosition.band === 'below' ? 1 : 0)
        const reordered = [...siblings]
        reordered.splice(insertAt, 0, dragged)

        // Splices the reordered sibling group (dragged row included, at
        // its resolved position) into the target period's own local
        // state — same "walk once, replace the target level's first
        // sibling with the whole group" shape reorderOrNestWithin's own
        // setItems already uses for the same-period case, so the next
        // real refetch isn't the only thing that shows the drop landing
        // where it was actually dropped.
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
        targetPeriod.reorderWithin(reordered.map((i) => i.blockId))
      })
      .catch(() => {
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
      notify({ tone: 'error', message: 'No se pudo devolver a pendientes.' })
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
        collisionDetection={rectIntersection}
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
            <div className="mx-auto max-w-3xl">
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

/** Reverses `${scale}:${dateKey}` back into `{scale, anchor}` for a closed header's period key. */
function splitPeriodKey(key: string): [string, string] {
  const [scale, dateKey] = key.split(':')
  return [scale!, `${dateKey}T00:00:00`]
}
