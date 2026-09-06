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
import { SortableContext, arrayMove, sortableKeyboardCoordinates, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { Plus, GripVertical, ChevronRight } from 'lucide-react'
import {
  useAgenda,
  useSetCompletion,
  useReorderAgenda,
  type AgendaItem,
} from '@/hooks/use-agenda-api'
import { useUpsertPlanning } from '@/hooks/use-schedule-api'
import {
  useUpdateActionItem,
  useCreateActionItem,
  useDeleteActionItem,
  useGetActionItems,
  type ActionItem,
} from '@/actions/use-action-items'
import { useActiveWorkspaceId } from '@/core/identity/workspace-store'
import { notify } from '@/core/notifications/notifications-store'
import { toKey, type Granularity } from '@/actions/periods'
import { ActionRow } from './ActionRow'
import { BlockEditor } from '@/components/editor/BlockEditor'
import type { Block } from '@9nau/types'

/**
 * A child whose parent is not owed today (not in this period's own item
 * set) draws at root instead — same rule ActionsSection.tsx's `rows` memo
 * already established, so a block in a day it doesn't belong to never gets
 * pulled in as someone's orphaned child. `owed` is every blockId in the
 * current period (`order`, or a filtered view of it) — pass the same set
 * every caller in this file already has on hand rather than recomputing it.
 */
const isRootItem = (item: AgendaItem, owed: ReadonlySet<string>): boolean => !item.parentId || !owed.has(item.parentId)

/**
 * Actions' own list-by-period, built on `ActionRow` — the same underlying
 * data (`useAgenda`) and reorder mechanism (`@dnd-kit/sortable` +
 * `useReorderAgenda`) `AgendaView.tsx` already proved in production, but a
 * different row: sub-action tree, in-place title edit, the long-press
 * checkmark dropdown, and the exact layout Samuel specified 2026-09-04 —
 * none of which `AgendaRow` renders. See
 * tmp/flows/IMPLEMENTATION-PLAN.md §4 for the full design log and the
 * decisions this component embodies.
 *
 * Deliberately does not touch `Dashboard.tsx`/`ActionsSection.tsx`/
 * `EditableItem.tsx` — those still serve the quarantined "ActionsSection"
 * tab (content-topbar.tsx) until nau#146 consolidates them.
 *
 * `scale`/`anchor`, not a fixed `date: Date` — generalized so a period-view
 * container (the jerárquico-expandible pattern PeriodBlock.tsx's legacy
 * already proved, one instance per visible period — day, week, whichever)
 * can mount one of these per period it shows, each fully autonomous with
 * its own drag-and-drop and optimistic state, rather than trying to share
 * one instance's state across periods. `scale: 'day'` was the only value
 * ever passed before this change — the default keeps every existing call
 * site correct with no edit.
 */
export function ActionsListView({
  anchor,
  scale = 'day',
}: {
  anchor: Date
  scale?: Granularity
}) {
  const activeWorkspaceId = useActiveWorkspaceId()
  const dateKey = toKey(anchor)

  const { data, isLoading, isError } = useAgenda({ date: dateKey, scale, workspaceId: activeWorkspaceId ?? undefined })
  // useAgenda's AgendaItem carries only what a row needs to render+order —
  // title, estimateMinutes, priority. Opening one in BlockEditor needs the
  // real Block.properties (body text, everything else the item carries),
  // which only the domain list has — same reason ActionsSection.tsx builds
  // its own blocksById map from useGetActionItems rather than agenda data.
  const { data: actionItems } = useGetActionItems({ workspaceId: activeWorkspaceId })
  const actionItemsById = React.useMemo(() => {
    const map = new Map<string, ActionItem>()
    for (const item of actionItems ?? []) map.set(item.id, item)
    return map
  }, [actionItems])

  const setCompletion = useSetCompletion()
  const reorder = useReorderAgenda()
  const upsertPlanning = useUpsertPlanning()
  const updateActionItem = useUpdateActionItem()
  const deleteActionItem = useDeleteActionItem()
  const createActionItem = useCreateActionItem()

  // Held locally so a drag lands instantly; the next fetch replaces it with
  // the server's own order — same pattern AgendaView.tsx already uses.
  const [order, setOrder] = React.useState<AgendaItem[]>([])
  // useAgenda already scopes to Actions' own block types server-side
  // (AGENDA_TYPES: 'actions.item'/'action'/'habit' —
  // apps/api/src/agenda/agenda.service.ts; 'appointment' retired per
  // nau#139, now actions.item with properties.isFixed) — no client-side
  // filter needed, and filtering to the literal string 'action' here would
  // have silently dropped habits, which this list should show too.
  React.useEffect(() => setOrder(data?.items ?? []), [data?.items])

  const [expandedIds, setExpandedIds] = React.useState<Set<string>>(new Set())
  const [openBlockId, setOpenBlockId] = React.useState<string | null>(null)
  // The blockId "+ Add action" just created, so its row can mount already
  // in edit mode — see ActionRow's `autoFocusTitle` for why EditableText
  // only reads this at mount, not on every render. Cleared by that same
  // row's own mount effect calling `onAutoFocusConsumed` back up (below),
  // not a timer: a timer fires on the wall clock regardless of whether the
  // target row has actually appeared yet, and the row it's meant for only
  // shows up once the create+plan+reorder chain resolves and the resulting
  // refetch lands — a `setTimeout(…, 0)` tried first cleared this before
  // that round-trip finished in exactly this scenario. Left uncleared
  // altogether would re-trigger the same auto-focus if that row's key ever
  // remounts later (collapsing/expanding an ancestor, for instance),
  // stealing focus from whatever the user is doing by then — so it still
  // has to clear, just gated on the real event instead of assumed timing.
  const [autoFocusBlockId, setAutoFocusBlockId] = React.useState<string | null>(null)
  // blockId → stable React key, populated only for a row that ever had a
  // temp id (handleAddAction's optimistic create) — see renderRow's own
  // comment on `reactKey` for why real, server-assigned blockIds never
  // need an entry here at all. A ref, not state: writing it must never
  // itself trigger a render, only the `setOrder` calls around it do, and
  // both temp and real blockId point at the same key for the row's whole
  // lifetime, so nothing here goes stale as `order` changes shape later.
  const clientRowIdsRef = React.useRef<Map<string, string>>(new Map())

  const sensors = useSensors(
    // Same threshold AgendaRow uses — small enough a real drag still feels
    // immediate, large enough a tap on the checkbox is never read as one.
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const ids = React.useMemo(() => order.map((i) => `${i.blockId}@${i.occurrenceAt}`), [order])

  /**
   * Which drop zone the pointer is over right now: `{ overId, band }`, or
   * `null` when nothing is being dragged or the pointer isn't over any row.
   * Computed live in `onDragMove` from each row's *original* (pre-drag,
   * unshifted) rect — captured once in `onDragStart` — never from `over.rect`
   * mid-drag. `over.rect` reflects whatever `verticalListSortingStrategy`'s
   * live-reorder transform has already done to the row, which is exactly
   * the moving target that made "on" undetectable before this rewrite: as
   * neighboring rows shift to make way, the row currently nearest the
   * cursor keeps sliding out from under it, so its *center* — what the old
   * closestCenter-based calculation compared against — never holds still
   * long enough to land in the middle band. Rows' original positions don't
   * move (only their visual transform does), so comparing against those
   * gives a stable answer throughout the whole gesture.
   */
  const [dropTarget, setDropTarget] = React.useState<{ overId: string; band: 'above' | 'below' | 'on' } | null>(null)
  const originalRectsRef = React.useRef<Map<string, DOMRect>>(new Map())
  // Every blockId a drag currently in progress must refuse as a target —
  // the dragged item itself, plus every one of its own descendants at any
  // depth (see `forbiddenTargets`'s own comment on why nesting/reordering
  // into either is refused, not just the direct nest). Snapshotted once in
  // onDragStart (descendantsOf reads live `order`, correct as of drag
  // start; the tree can't restructure mid-drag anyway) and read by both
  // onDragMove (to withhold any indicator over a forbidden row) and
  // onDragEnd (never trust the UI alone for a rule this consequential —
  // see its own comment there).
  const forbiddenTargetsRef = React.useRef<Set<string>>(new Set())

  /** `"blockId@occurrenceAt"` → `blockId` — the id `useSortable`'s active/over carry vs. the plain id `descendantsOf`/`order` key on. */
  const blockIdOf = (rowId: string) => rowId.split('@')[0]!

  const onDragStart = (event: DragStartEvent) => {
    const rects = new Map<string, DOMRect>()
    for (const id of ids) {
      const node = document.querySelector(`[data-action-row-id="${CSS.escape(id)}"]`)
      if (node) rects.set(id, node.getBoundingClientRect())
    }
    originalRectsRef.current = rects

    const draggedBlockId = blockIdOf(String(event.active.id))
    // A parent can't become a child of its own child at any depth, and — by
    // the same logic — can't be reordered "into" that subtree either: an
    // ancestor moving among its own descendants is not a meaningful
    // position, it's the same cycle wearing "sibling" instead of "child".
    // Cycle prevention lives here, not just in onDragEnd, precisely so the
    // indicator itself never lights up over a forbidden row — Samuel's own
    // framing: refusing silently, with no drop-place indicator at all, IS
    // the signal that the move isn't allowed, not an error toast after the
    // fact once the group has already vanished behind a real cycle.
    forbiddenTargetsRef.current = new Set([draggedBlockId, ...Array.from(descendantsOf(draggedBlockId))])
  }

  const bandFor = (pointerCenter: number, rect: DOMRect): 'above' | 'below' | 'on' => {
    const band = rect.height * 0.25
    if (pointerCenter < rect.top + band) return 'above'
    if (pointerCenter > rect.bottom - band) return 'below'
    return 'on'
  }

  const onDragMove = (event: DragMoveEvent) => {
    const { active, over } = event
    if (!over || active.id === over.id || forbiddenTargetsRef.current.has(blockIdOf(String(over.id)))) {
      setDropTarget(null)
      return
    }
    const draggedRect = active.rect.current.translated
    const targetRect = originalRectsRef.current.get(String(over.id))
    if (!draggedRect || !targetRect) {
      setDropTarget(null)
      return
    }
    const pointerCenter = draggedRect.top + draggedRect.height / 2
    const band = bandFor(pointerCenter, targetRect)
    // Reordering (above/below) never crosses the completed/pending line —
    // Samuel: "la función y el indicador visual de sorting... entre grupos
    // no debería existir." Nesting ("on") is unaffected: a pending action
    // can be dragged into a completed one and vice versa freely, since
    // nesting is about the tree, not about either item's completion state.
    // Same shape as the cycle guard above (withhold the indicator itself,
    // not just refuse on drop) — silence is what tells the user the move
    // isn't offered, rather than a drop that visibly clamps somewhere else.
    if (band !== 'on') {
      const draggedItem = order.find((o) => o.blockId === blockIdOf(String(active.id)))
      const targetItem = order.find((o) => o.blockId === blockIdOf(String(over.id)))
      if (draggedItem && targetItem && draggedItem.done !== targetItem.done) {
        setDropTarget(null)
        return
      }
    }
    setDropTarget({ overId: String(over.id), band })
  }

  // No live-reorder animation, ever — `sortingStrategy` always returns
  // `null`. This is a real, known dnd-kit incompatibility, not a bug in the
  // band math: `verticalListSortingStrategy` and "drop onto a row to nest
  // it" are two features that want the same gesture to mean different
  // things. The strategy computes every row's transform every frame from
  // the live active/over rects so that OTHER rows visibly slide out of the
  // way — which is exactly right for pure reordering, and exactly wrong
  // here, because the row a user is trying to nest *into* is one of the
  // rows sliding away from the cursor, fighting the "acercar el item
  // arrastrado a otra acción" gesture the whole feature exists for. Three
  // things were tried and measured (Playwright, a real Chromium instance)
  // before landing here:
  //   1. `useSortable`'s own `disabled` on the target row alone — only
  //      stops a row from being *picked up*, not from having its position
  //      recalculated as a neighbor makes way for the drag.
  //   2. Freezing `SortableContext`'s `items` array — measured live: the
  //      target row still carried a real `translate3d(0px, -38px, 0px)`
  //      transform with the array frozen. The strategy doesn't only react
  //      to the `items` array changing; it recomputes from live rects
  //      regardless of the array's contents.
  //   3. Returning `null` only while the pointer's own band is "on" —
  //      measured correct for the one row being hovered in isolation
  //      (Playwright), but the *transition* into and out of that state is
  //      where the real problem was: right up to the moment "on" kicks in,
  //      neighbors are still actively sliding to make room, so the target
  //      keeps moving out from under the cursor on approach — which is
  //      exactly Samuel's report ("los demás items se mueven en vivo... es
  //      difícil el drag-into"). Isolating the already-"on" row and
  //      measuring it static proved nothing about the approach, the same
  //      gap that made bug #2 look fixed in isolation while the real
  //      layout still moved.
  // The actual fix Notion/Linear/VSCode's explorer all converge on for
  // this exact conflict: never animate rows sliding apart during the drag
  // at all. Every row stays exactly where it started, full stop; the drop
  // zone communicates entirely through `dropIndicator` (the line above/
  // below, or the "on" highlight) already rendered by ActionRow. The
  // reorder itself still happens — just once, on drop (`onDragEnd`
  // below), not as a live preview.
  const sortingStrategy: typeof verticalListSortingStrategy = () => null

  const onDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    const resolvedDropTarget = dropTarget
    setDropTarget(null)
    if (!over || active.id === over.id || !resolvedDropTarget) return
    // Defense in depth, not the primary guard — onDragMove already
    // withholds `dropTarget` for a forbidden row, so this should be
    // unreachable in the normal gesture. Kept anyway: a rule serious
    // enough to make "a whole group disappeared" (the real incident this
    // exists for) must not depend solely on `dropTarget` state having been
    // computed correctly on every intermediate frame.
    if (forbiddenTargetsRef.current.has(blockIdOf(String(over.id)))) return
    const from = ids.indexOf(String(active.id))
    const to = ids.indexOf(String(over.id))
    if (from < 0 || to < 0) return

    if (resolvedDropTarget.band === 'on') {
      const targetBlockId = order[to].blockId
      const draggedBlockId = order[from].blockId
      // Dropping an item onto itself, or onto its own current parent
      // (already nested exactly there), is a no-op — not an error, just
      // nothing to do.
      if (targetBlockId === draggedBlockId || order[from].parentId === targetBlockId) return
      updateActionItem.mutate(
        { id: draggedBlockId, body: { parentId: targetBlockId } },
        {
          onError: () =>
            notify({
              tone: 'error',
              message: 'No se pudo convertir en sub-acción.',
              action: {
                label: 'Reintentar',
                onClick: () => updateActionItem.mutate({ id: draggedBlockId, body: { parentId: targetBlockId } }),
              },
            }),
        },
      )
      // Expand the new parent so the just-nested item is visible immediately
      // — nesting something and hiding it in the same gesture would read as
      // the drop having failed.
      setExpandedIds((prev) => new Set(prev).add(targetBlockId))
      return
    }

    // Reordering (above/below) never crosses the completed/pending line —
    // onDragMove already withholds `dropTarget` for exactly that case (see
    // its own comment), so by the time a band other than "on" reaches here,
    // `order[from].done === order[to].done` always holds. Nesting ("on",
    // handled above) is the one gesture allowed to freely cross that line —
    // a pending action can be dragged into a completed one and vice versa,
    // since nesting is about the tree, not either item's completion state.
    const previousOrder = order
    const next = arrayMove(order, from, to)
    setOrder(next)
    const blockIds = Array.from(new Set(next.map((i) => i.blockId)))
    reorder.mutate(
      { blockIds, workspaceId: activeWorkspaceId ?? undefined },
      {
        onError: () => {
          setOrder(previousOrder)
          notify({ tone: 'error', message: 'No se pudo reordenar. Se restauró el orden anterior.' })
        },
      },
    )
  }

  /**
   * Completed siblings first, then pending ones — repeated at every level
   * (root and every sub-list), each group scoped to its own siblings so a
   * completed grandchild never bubbles up past its own parent's pending
   * items. `items` is already `sortOrder`-ordered (it's a filter of `order`,
   * which the server returns sorted); this only ever partitions that order
   * into two groups, it never re-sorts within either — that's what makes
   * 3.1 possible (manual drag-reordering *within* the completed group,
   * exactly like within pending) instead of the group snapping back to a
   * fixed order (by completion date, say) on every render, undoing
   * whatever a drag just did.
   *
   * `completedAt` is deliberately NOT the sort key here — see
   * `moveToEndOfCompletedGroup` above for where it actually gets used
   * (once, at the moment an item transitions to done, to compute where in
   * the completed group's sortOrder range it lands by default).
   *
   * Presentation-only: this never touches `order`/`sortOrder` or the ids
   * `onDragEnd` computes `from`/`to` against — those keep reading the flat,
   * ungrouped `order` array exactly as before, so the reorder mutation
   * (which rewrites every block's sortOrder from that flat array — see
   * onDragEnd below) stays correct regardless of how a group is drawn.
   */
  const groupByCompletion = (items: AgendaItem[]): AgendaItem[] => {
    const completed = items.filter((i) => i.done)
    const pending = items.filter((i) => !i.done)
    return [...completed, ...pending]
  }

  // Rows to draw as a tree — see isRootItem's own comment for the root rule.
  const { roots, childrenOf, descendantsOf } = React.useMemo(() => {
    const owed = new Set(order.map((o) => o.blockId))
    const rootItems = order.filter((o) => isRootItem(o, owed))
    const byParent = new Map<string, AgendaItem[]>()
    for (const item of order) {
      if (!item.parentId) continue
      const siblings = byParent.get(item.parentId) ?? []
      siblings.push(item)
      byParent.set(item.parentId, siblings)
    }
    // Every blockId nested under `blockId`, at any depth — the set a drop
    // onto (or a reorder past) must reject to keep nesting a DAG. Walks
    // `byParent` (the flat, ungrouped map — completion grouping is
    // presentation-only and irrelevant to what's structurally a descendant)
    // rather than recursing through `childrenOf` below, which would
    // needlessly re-sort every level just to collect ids.
    const descendantsOf = (blockId: string): Set<string> => {
      const result = new Set<string>()
      const stack = [...(byParent.get(blockId) ?? [])]
      while (stack.length > 0) {
        const next = stack.pop()!
        if (result.has(next.blockId)) continue // guards against a pre-existing cycle in stored data
        result.add(next.blockId)
        stack.push(...(byParent.get(next.blockId) ?? []))
      }
      return result
    }
    return {
      roots: groupByCompletion(rootItems),
      childrenOf: (blockId: string) => groupByCompletion(byParent.get(blockId) ?? []),
      descendantsOf,
    }
  }, [order])

  const moveToScale = (blockId: string, scale: 'day' | 'week', daysAhead: number) => {
    const anchor = new Date()
    anchor.setDate(anchor.getDate() + daysAhead)
    const input = { blockId, scale, anchor: anchor.toISOString(), recurrence: null }
    upsertPlanning.mutate(input, {
      onError: () =>
        notify({
          tone: 'error',
          message: 'No se pudo mover.',
          action: { label: 'Reintentar', onClick: () => upsertPlanning.mutate(input) },
        }),
    })
  }

  const openBlock: Block | null = React.useMemo(() => {
    if (!openBlockId) return null
    const actionItem = actionItemsById.get(openBlockId)
    if (!actionItem) return null
    return {
      id: actionItem.id,
      type: 'action',
      properties: { ...actionItem.properties },
      parentId: actionItem.parentId,
      uuid: actionItem.uuid,
      source: null,
      sourceRef: null,
      createdAt: actionItem.createdAt,
      updatedAt: actionItem.updatedAt,
      deletedAt: null,
    }
  }, [openBlockId, actionItemsById])

  /**
   * Where a just-completed item's sortOrder goes by default: last among its
   * own siblings' completed items, immediately before the first pending
   * one — "en el punto medio... sobre las acciones aún no completadas."
   * Only fires on the pending→done transition (see onToggleComplete below);
   * un-completing an item is left alone, since falling back into the
   * pending group at whatever position its sortOrder already holds is
   * exactly where it should land — there's no "last pending" rule to
   * enforce the way there is for completing.
   *
   * Siblings, not the whole flat `order`: sortOrder is a single global
   * space across the period (agenda.service.ts sorts by it before
   * anything else), but each parent's children are filtered out of that
   * space independently of what a sibling *elsewhere* in the list is doing
   * — moving this item's sortOrder to sit among only ITS OWN siblings'
   * range is what keeps the completed/pending split correct without
   * touching any other subtree's order.
   */
  const moveToEndOfCompletedGroup = (justCompletedBlockId: string, parentId: string | null) => {
    const owed = new Set(order.map((o) => o.blockId))
    const siblings =
      parentId && owed.has(parentId) ? order.filter((o) => o.parentId === parentId) : order.filter((o) => isRootItem(o, owed))
    const completed = siblings.filter((s) => s.blockId !== justCompletedBlockId && s.done)
    const pending = siblings.filter((s) => s.blockId !== justCompletedBlockId && !s.done)
    const blockIds = [...completed.map((s) => s.blockId), justCompletedBlockId, ...pending.map((s) => s.blockId)]
    reorder.mutate(
      { blockIds, workspaceId: activeWorkspaceId ?? undefined },
      { onError: () => notify({ tone: 'error', message: 'No se pudo reordenar entre completadas.' }) },
    )
  }

  const renderRow = (item: AgendaItem, level: number): React.ReactNode => {
    const children = childrenOf(item.blockId)
    const isExpanded = expandedIds.has(item.blockId)
    const rowId = `${item.blockId}@${item.occurrenceAt}`
    // React's own identity for this element deliberately does not always
    // equal `rowId` (below, still used for useSortable/dnd-kit and
    // dropTarget — nothing there needs to survive a blockId swap). Optimistic
    // creation (handleAddAction) briefly has a row whose `blockId` changes
    // once, from a client-generated temp id to the real one the server
    // returns. `occurrenceAt` alone can't stand in for identity either —
    // several real actions can share one anchor exactly (all-day items
    // planned at the same `T00:00:00`, "+ Add action" itself among them —
    // see handleAddAction), so it collides across *different* rows, not
    // just within the one being reconciled. `clientRowIdsRef` (below) maps
    // each row a temp id ever existed under to one fixed key that
    // `handleAddAction` keeps using across the swap; every other row (the
    // overwhelming majority, never touched by this map) falls back to its
    // own stable `rowId` — real blockIds never change, so there is nothing
    // to preserve identity across for them. This is the standard shape for
    // optimistic-id reconciliation (React Query, Relay, etc.): the identity
    // a UI framework tracks a component by must be a stable client-side
    // value, never the server id being reconciled underneath it.
    const reactKey = clientRowIdsRef.current.get(item.blockId) ?? rowId
    return (
      <React.Fragment key={reactKey}>
        <ActionRow
          item={item}
          level={level}
          autoFocusTitle={item.blockId === autoFocusBlockId}
          onAutoFocusConsumed={() => setAutoFocusBlockId(null)}
          hasChildren={children.length > 0}
          childCount={children.length}
          childrenExpanded={isExpanded}
          dropIndicator={dropTarget?.overId === rowId ? dropTarget.band : null}
          onToggleChildrenExpanded={() =>
            setExpandedIds((prev) => {
              const next = new Set(prev)
              if (next.has(item.blockId)) next.delete(item.blockId)
              else next.add(item.blockId)
              return next
            })
          }
          onToggleComplete={(done) =>
            setCompletion.mutate(
              { blockId: item.blockId, occurrenceAt: item.occurrenceAt, done },
              {
                onError: () => notify({ tone: 'error', message: 'No se pudo actualizar.' }),
                // Only on the pending→done transition — see
                // moveToEndOfCompletedGroup's own comment for why
                // un-completing needs no equivalent move.
                onSuccess: () => {
                  if (done) moveToEndOfCompletedGroup(item.blockId, item.parentId)
                },
              },
            )
          }
          onCancel={() =>
            updateActionItem.mutate(
              { id: item.blockId, body: { status: 'cancelled' } },
              {
                onError: () =>
                  notify({
                    tone: 'error',
                    message: 'No se pudo cancelar.',
                    action: {
                      label: 'Reintentar',
                      onClick: () => updateActionItem.mutate({ id: item.blockId, body: { status: 'cancelled' } }),
                    },
                  }),
              },
            )
          }
          onMoveToTomorrow={() => moveToScale(item.blockId, 'day', 1)}
          onMoveToThisWeek={() => moveToScale(item.blockId, 'week', 0)}
          onTitleChange={(nextTitle) =>
            updateActionItem.mutate(
              { id: item.blockId, body: { text: nextTitle } },
              {
                onError: () =>
                  notify({
                    tone: 'error',
                    message: 'No se pudo guardar el título.',
                    action: {
                      label: 'Reintentar',
                      onClick: () => updateActionItem.mutate({ id: item.blockId, body: { text: nextTitle } }),
                    },
                  }),
              },
            )
          }
          onOpenInBlockEditor={() => setOpenBlockId(item.blockId)}
        />
        {children.length > 0 && isExpanded && children.map((child) => renderRow(child, level + 1))}
      </React.Fragment>
    )
  }

  const handleAddAction = async () => {
    // Optimistic: the row appears — focused, editable — the instant this
    // fires, not once create+plan+reorder round-trip the network. Samuel's
    // report: without this, clicking "+ Add action" visibly waited on the
    // server before the new row showed up at all. A temp id (never sent
    // anywhere) stands in until the real one comes back; `order` already
    // supports optimistic local edits — the drag handler does the same
    // thing (`setOrder` immediately, roll back `previousOrder` on error).
    const tempId = `temp-${Math.random().toString(36).slice(2)}`
    // The stable React key this row keeps for its whole life, through the
    // temp-id → real-id swap below — see renderRow's own comment on
    // `reactKey` for why neither blockId (changes once) nor occurrenceAt
    // (can collide with an unrelated row planned at the same anchor) can
    // serve this purpose alone.
    clientRowIdsRef.current.set(tempId, tempId)
    const now = new Date().toISOString()
    const optimisticItem: AgendaItem = {
      blockId: tempId,
      type: 'actions.item',
      title: '',
      occurrenceAt: now,
      effectiveAt: now,
      moved: false,
      shownAt: now,
      day: dateKey,
      spansPeriod: false,
      recurring: false,
      isHabit: false,
      projected: false,
      done: false,
      completedAt: null,
      sortOrder: Math.max(0, ...order.map((i) => i.sortOrder)) + 1,
      estimateMinutes: null,
      priority: null,
      parentId: null,
      carriedFrom: null,
      carriedPeriods: 0,
      rescheduledCount: 0,
      overdue: 0,
    }
    const previousOrder = order
    setOrder((prev) => [...prev, optimisticItem])
    // Mounts the new row already in edit mode, focused — the standard
    // "click to add, type immediately" flow (Notion/Linear/Todoist).
    setAutoFocusBlockId(tempId)

    try {
      const created = await createActionItem.mutateAsync({ text: '', workspaceId: activeWorkspaceId ?? undefined })
      // Planned at this view's own scale, not a fixed 'day' — a "+ Add
      // action" inside a week-scale instance must land the new item in that
      // week, not silently re-anchor it to a single day nobody asked for.
      await upsertPlanning.mutateAsync({ blockId: created.id, scale, anchor: `${dateKey}T00:00:00`, recurrence: null })
      // A freshly-created item has no `sortOrder` of its own, and the
      // server defaults a missing one to 0 (agenda.service.ts) — sorting
      // it before every existing row, at the top of the list, instead of
      // where "+ Add action" actually sits: the bottom. Same
      // reorder-by-writing-every-sortOrder mechanism the drag handler
      // already uses, just appending the new id to the current root order
      // instead of moving an existing one.
      await reorder.mutateAsync({
        blockIds: [...roots.map((r) => r.blockId), created.id],
        workspaceId: activeWorkspaceId ?? undefined,
      })
      // Swap the temp id for the real one in place, rather than waiting on
      // the invalidate-triggered refetch — that keeps the row (and its
      // still-focused, mid-edit textarea, if the user already started
      // typing before the network resolved) from unmounting and
      // remounting the moment the real data lands. The stable key set
      // above now resolves under the real blockId too, so renderRow's
      // React identity for this row doesn't move even though `blockId`
      // just did.
      clientRowIdsRef.current.set(created.id, clientRowIdsRef.current.get(tempId)!)
      clientRowIdsRef.current.delete(tempId)
      setOrder((prev) => prev.map((i) => (i.blockId === tempId ? { ...i, blockId: created.id } : i)))
      setAutoFocusBlockId((current) => (current === tempId ? created.id : current))
    } catch {
      clientRowIdsRef.current.delete(tempId)
      setOrder(previousOrder)
      setAutoFocusBlockId((current) => (current === tempId ? null : current))
      notify({ tone: 'error', message: 'No se pudo crear la acción.' })
    }
  }

  if (isLoading) return <div className="mt-10 text-center text-sm text-gray-500 dark:text-gray-400">Cargando…</div>
  if (isError) return <div className="mt-10 text-center text-sm text-red-500">No se pudo cargar. Intenta de nuevo.</div>

  return (
    <div className="mx-auto max-w-3xl">
      <DndContext
        sensors={sensors}
        // rectIntersection, not closestCenter: this only needs to know
        // which row's box the dragged item overlaps, not which center is
        // nearest — the actual above/below/on decision is bandFor's job,
        // computed against each row's original rect in onDragMove/onDragEnd.
        collisionDetection={rectIntersection}
        onDragStart={onDragStart}
        onDragMove={onDragMove}
        onDragEnd={onDragEnd}
      >
        <SortableContext items={ids} strategy={sortingStrategy}>
          <div className="space-y-0.5">{roots.map((item) => renderRow(item, 0))}</div>
        </SortableContext>
      </DndContext>

      {/* The whole "+ Add action" (icon and text together) must start
          exactly where a row's own title starts — not just the text, with
          the + sitting where the checkmark does. Mirrors ActionRow's full
          left cluster (drag handle + sub-action toggle + checkmark, same
          wrapper elements — not just the icons alone, since the toggle's
          own p-0.5 alone adds 4px an icon-only placeholder doesn't
          reproduce) as one invisible block *before* the Plus icon, rather
          than interleaving Plus among the placeholders — that was the
          earlier mistake: it put + where the checkmark sits instead of
          where the title starts, after all three. Same gap-2/px-2/py-1.5
          as ActionRow's root, for the same reason. */}
      <button
        onClick={() => void handleAddAction()}
        className="group mt-2 flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm text-gray-400 transition-colors hover:bg-gray-50 hover:text-gray-600 dark:hover:bg-gray-800/60 dark:hover:text-gray-300"
      >
        <span className="invisible flex shrink-0 items-center gap-2" aria-hidden>
          <GripVertical className="h-4 w-4" />
          <span className="rounded p-0.5">
            <ChevronRight className="h-3.5 w-3.5" />
          </span>
          <span className="flex h-4 w-4 items-center justify-center" />
        </span>
        <span className="flex items-center gap-2">
          <Plus className="h-4 w-4 shrink-0" />
          Add action
        </span>
      </button>

      {openBlock && (
        <BlockEditor
          mode="overlay"
          block={openBlock}
          onClose={() => setOpenBlockId(null)}
          onUpdate={(id, dto) => {
            const text = (dto.properties as Record<string, unknown> | undefined)?.text as string | undefined
            if (text === undefined) return
            // BlockEditor already closed by the time this fires (nau#153) —
            // a failure here can only be reported after the fact.
            updateActionItem.mutate(
              { id, body: { text } },
              {
                onError: () =>
                  notify({
                    tone: 'error',
                    message: 'No se pudo guardar la edición.',
                    action: { label: 'Reintentar', onClick: () => updateActionItem.mutate({ id, body: { text } }) },
                  }),
              },
            )
          }}
          onDelete={(id) => {
            setOpenBlockId(null)
            deleteActionItem.mutate(id, {
              onError: () =>
                notify({
                  tone: 'error',
                  message: 'No se pudo eliminar.',
                  action: { label: 'Reintentar', onClick: () => deleteActionItem.mutate(id) },
                }),
            })
          }}
        />
      )}
    </div>
  )
}
