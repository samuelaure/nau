'use client'

import * as React from 'react'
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
import { useActionsDrag, type RegisteredPeriod } from './actions-drag-context'
import { useActionsPeriodStore } from './actions-period-store'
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
 * `Dashboard.tsx`/`ActionsSection.tsx`/`EditableItem.tsx` and their own
 * "ActionsSection"/"AgendaView"/"HomeCapture" tabs — the parallel
 * "actions" implementation this component's own arrival was meant to
 * replace — were deleted outright 2026-09-15, once this component's
 * function fully covered what they did (Samuel: "los revisé y sus
 * funciones ya fueron absorbidas en su totalidad").
 *

 * `scale`/`anchor`, not a fixed `date: Date` — generalized so a period-view
 * container (the jerárquico-expandible pattern PeriodBlock.tsx's legacy
 * already proved, one instance per visible period — day, week, whichever)
 * can mount one of these per period it shows, each fully autonomous in its
 * own data (its own `useAgenda`, its own optimistic `order`), but sharing
 * ONE drag-and-drop context with every other visible period —
 * `actions-drag-context.tsx`'s own comment explains why: a `DndContext`
 * cannot sense a drag that started in a sibling one, so cross-period
 * dragging (Samuel, 2026-09-07: "quiero poder mover una acción entre
 * días") needs exactly one `DndContext`, owned by `ActionsPeriodStream`,
 * with every period's rows registered into it. `scale: 'day'` was the
 * only value ever passed before scale/anchor existed — the default keeps
 * every existing call site correct with no edit.
 *
 * Must be mounted inside an `ActionsDragProvider` (`ActionsPeriodStream`
 * provides one) — `useActionsDrag()` throws otherwise, deliberately: a
 * list silently rendering with no drag participation at all is a much
 * harder bug to notice than an immediate, named error.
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
  const periodKey = `${scale}:${dateKey}`

  // Both toggles live in the stream-wide store (ActionsPeriodControls, in
  // the topbar) — Samuel, 2026-09-11, explicitly asked for them there
  // rather than per-block, matching how `scale`/`center` already apply to
  // every visible period at once.
  const showSubPeriods = useActionsPeriodStore((s) => s.showSubPeriods)
  const showCompleted = useActionsPeriodStore((s) => s.showCompleted)

  const { data, isLoading, isError } = useAgenda({
    date: dateKey,
    scale,
    workspaceId: activeWorkspaceId ?? undefined,
    includeSubPeriods: showSubPeriods,
  })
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
  // blockIds of rows this view created itself and hasn't finished
  // reconciling yet — see `pendingLocalRef`'s own comment just below for
  // why the sync effect needs this at all, not just `handleAddAction`'s
  // own optimistic `setOrder`.
  const pendingLocalRef = React.useRef<Set<string>>(new Set())
  // useAgenda already scopes to Actions' own block types server-side
  // (AGENDA_TYPES: 'actions.item'/'action'/'habit' —
  // apps/api/src/agenda/agenda.service.ts; 'appointment' retired per
  // nau#139, now actions.item with properties.isFixed) — no client-side
  // filter needed, and filtering to the literal string 'action' here would
  // have silently dropped habits, which this list should show too.
  //
  // NOT a bare `setOrder(data?.items ?? [])` — that was a real bug, Samuel
  // 2026-09-14: "+ Add action" mounted the new row focused and editable,
  // then it visibly lost focus and reverted to "Sin título" a few hundred
  // ms later, before the user had typed more than a couple characters.
  // Root cause, confirmed live (Playwright, instrumented mount/unmount
  // logging): `useCreateActionItem`'s own `onSuccess` invalidates
  // `['agenda']` immediately once the block exists — which is BEFORE
  // `handleAddAction`'s own `upsertPlanning`/`reorder` calls finish, since
  // those haven't even started yet at that point. The resulting background
  // refetch's `data.items` lands with no schedule for the brand new block
  // yet (it hasn't been planned), so a plain "replace order with whatever
  // the server just said" wiped the still-local, still-being-typed-into
  // optimistic row out from under the still-mounted, still-focused
  // textarea — a real unmount, not just a value change, confirmed via a
  // mount-only-once effect logging in ActionRow. React never blurs a
  // still-mounted element for its own reasons; the row disappearing out
  // from under the DOM node was what did it.
  //
  // The fix: MERGE incoming server data with whatever's still pending
  // locally, rather than replacing wholesale. A pending row is kept
  // exactly as it locally stands (never overwritten by a same-id server
  // row either — the local optimistic copy is more current for anything
  // still being typed) until `handleAddAction`'s own reconciliation
  // clears it from `pendingLocalRef` once the create+plan+reorder chain
  // actually finishes — at which point the NEXT sync naturally adopts the
  // server's own copy, same as before this fix for every row that was
  // never pending in the first place.
  React.useEffect(() => {
    const incoming = data?.items ?? []
    if (pendingLocalRef.current.size === 0) {
      setOrder(incoming)
      return
    }
    const incomingIds = new Set(incoming.map((i) => i.blockId))
    setOrder((prev) => {
      const stillPendingLocalRows = prev.filter(
        (i) => pendingLocalRef.current.has(i.blockId) && !incomingIds.has(i.blockId),
      )
      return [...incoming, ...stillPendingLocalRows]
    })
  }, [data?.items])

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
   * the shared drag context computes `from`/`to` against — those keep
   * reading the flat, ungrouped `order` array exactly as before, so the
   * reorder mutation (which rewrites every block's sortOrder from that
   * flat array) stays correct regardless of how a group is drawn.
   *
   * `showCompleted: false` drops the completed group entirely, right here
   * — same presentation-only guarantee: `order`/`descendantsOf`/the drag
   * context's own registered `items` are untouched, so a completed item
   * hidden by this toggle can still be dragged onto (it's just not drawn),
   * and re-enabling the toggle shows it again with no data round-trip.
   */
  const groupByCompletion = (items: AgendaItem[]): AgendaItem[] => {
    const completed = items.filter((i) => i.done)
    const pending = items.filter((i) => !i.done)
    return showCompleted ? [...completed, ...pending] : pending
  }

  // Rows to draw as a tree — see isRootItem's own comment for the root rule.
  const { roots, childrenOf, descendantsOf } = React.useMemo(() => {
    // `owed` is the set of blockIds a child can actually be nested under —
    // narrowed to VISIBLE ones (respecting `showCompleted`) rather than
    // every blockId in `order`, so a pending child of a completed (now
    // hidden) parent draws at root instead of disappearing along with it.
    // Without this, turning the "completadas" toggle off would silently
    // hide not just completed rows but every pending descendant of one —
    // the same orphaning isRootItem's own comment already describes for a
    // parent outside the period, just triggered by a different filter.
    const owed = new Set(order.filter((o) => showCompleted || !o.done).map((o) => o.blockId))
    const rootItems = order.filter((o) => isRootItem(o, owed) && (showCompleted || !o.done))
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order, showCompleted])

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

  // --- Shared cross-period drag registration -----------------------------
  //
  // Registers this period's own rows into the ActionsPeriodStream-owned
  // drag context, in place of what used to be a local DndContext. Reads
  // `dropIndicatorFor` back from the same context — the row-level visual
  // contract (`ActionRow`'s `dropIndicator` prop) is unchanged; only who
  // computes it moved up a level. See actions-drag-context.tsx for why.
  const drag = useActionsDrag()

  const setOrderUpdater = React.useCallback((updater: (prev: AgendaItem[]) => AgendaItem[]) => {
    setOrder(updater)
  }, [])

  // NOT `useCallback([reorder, activeWorkspaceId])`/`[updateActionItem]` —
  // tried first, and the actual cause of a real infinite render loop,
  // confirmed live (Playwright, dev-login bypass): "Maximum update depth
  // exceeded" inside ActionsListView. React Query's mutation hooks
  // (`useReorderAgenda`, `useUpdateActionItem`, …) do not guarantee their
  // returned object keeps the same identity across renders — confirmed by
  // this exact symptom appearing only against the real hooks, never
  // against this file's own test mocks (which always return one fixed
  // object). A `useCallback` depending on `reorder`/`updateActionItem`
  // therefore got a new identity on every render, which re-ran the
  // registration effect below (they're in ITS deps too), which called
  // `drag.registerPeriod` → `forceIdsRecompute()` → forced another render
  // of this whole subtree → a new `reorder` identity again → forever.
  //
  // The fix: read the current mutation hooks through refs, updated every
  // render but never themselves triggering one, so `reorderWithin`/
  // `nestWithin` are stable function identities for the effect below to
  // depend on, while still always calling whichever mutation is actually
  // current.
  const reorderRef = React.useRef(reorder)
  reorderRef.current = reorder
  const updateActionItemRef = React.useRef(updateActionItem)
  updateActionItemRef.current = updateActionItem
  const activeWorkspaceIdRef = React.useRef(activeWorkspaceId)
  activeWorkspaceIdRef.current = activeWorkspaceId

  const reorderWithin = React.useCallback((blockIds: string[]) => {
    reorderRef.current.mutate(
      { blockIds, workspaceId: activeWorkspaceIdRef.current ?? undefined },
      {
        onError: () => notify({ tone: 'error', message: 'No se pudo reordenar. Se restauró el orden anterior.' }),
      },
    )
  }, [])

  const nestWithin = React.useCallback((draggedBlockId: string, targetBlockId: string) => {
    updateActionItemRef.current.mutate(
      { id: draggedBlockId, body: { parentId: targetBlockId } },
      {
        onError: () =>
          notify({
            tone: 'error',
            message: 'No se pudo convertir en sub-acción.',
            action: {
              label: 'Reintentar',
              onClick: () => updateActionItemRef.current.mutate({ id: draggedBlockId, body: { parentId: targetBlockId } }),
            },
          }),
      },
    )
    setExpandedIds((prev) => new Set(prev).add(targetBlockId))
  }, [])

  const expand = React.useCallback((blockId: string) => {
    setExpandedIds((prev) => new Set(prev).add(blockId))
  }, [])

  // Re-registers on every relevant change — cheap (a Map.set), and the
  // alternative (registering once and mutating fields in place) would let
  // ActionsPeriodStream read a stale `items`/`order` closure mid-drag,
  // exactly the kind of bug this whole redesign exists to eliminate.
  // `reorderWithin`/`nestWithin`/`expand` are now stable across renders
  // (see their own comment above) so this only actually re-registers when
  // `order` (or the period's own identity/descendantsOf) genuinely changes
  // — not on every render.
  React.useEffect(() => {
    const registered: RegisteredPeriod = {
      key: periodKey,
      system: 'gregorian',
      scale,
      anchor,
      items: order,
      setItems: setOrderUpdater,
      descendantsOf,
      reorderWithin,
      nestWithin,
      expand,
    }
    drag.registerPeriod(registered)
    return () => drag.unregisterPeriod(periodKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [periodKey, scale, anchor, order, descendantsOf, reorderWithin, nestWithin, expand])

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
          viewScale={scale}
          level={level}
          autoFocusTitle={item.blockId === autoFocusBlockId}
          onAutoFocusConsumed={() => setAutoFocusBlockId(null)}
          hasChildren={children.length > 0}
          childCount={children.length}
          childrenExpanded={isExpanded}
          dropIndicator={drag.dropIndicatorFor(rowId)}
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
          onDelete={() =>
            deleteActionItem.mutate(item.blockId, {
              onError: () =>
                notify({
                  tone: 'error',
                  message: 'No se pudo eliminar.',
                  action: { label: 'Reintentar', onClick: () => deleteActionItem.mutate(item.blockId) },
                }),
            })
          }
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
          onEstimateChange={(nextMinutes) =>
            updateActionItem.mutate(
              { id: item.blockId, body: { estimateMinutes: nextMinutes } },
              {
                onError: () =>
                  notify({
                    tone: 'error',
                    message: 'No se pudo guardar la estimación.',
                    action: {
                      label: 'Reintentar',
                      onClick: () =>
                        updateActionItem.mutate({ id: item.blockId, body: { estimateMinutes: nextMinutes } }),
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
    // Marks this row as "don't let a server refetch wipe it out" until the
    // create+plan+reorder chain below actually finishes — see the sync
    // effect's own comment (above `order`'s declaration) for the bug this
    // exists to fix.
    pendingLocalRef.current.add(tempId)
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
      // Planned at this view's own scale (see the upsertPlanning call
      // below, same reasoning) — never a rolled-up sub-period item, so
      // ownScale always equals the view's own scale for a just-created row.
      ownScale: scale,
      occurrenceCount: 1,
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
      // The id being tracked as "pending" moves with the swap below — the
      // row is still not fully reconciled (the server's own agenda hasn't
      // been refetched with this exact planning yet), just under its real
      // id now instead of the temp one.
      pendingLocalRef.current.delete(tempId)
      pendingLocalRef.current.add(created.id)
      // Real race, confirmed live (Playwright, duplicate-key warning + a
      // duplicated row in the DOM): the background refetch this same
      // mutation's own `onSuccess` triggers (useCreateActionItem
      // invalidates `['agenda']` the moment the block exists, well before
      // `upsertPlanning`/`reorder` below have even started) can land
      // BETWEEN that invalidation and this swap — the sync effect above
      // already adds `created.id` to `order` from the server's own
      // (title-less, unplanned-yet) copy while this optimistic row is
      // still sitting under `tempId`. The plain `.map()` this line used to
      // be then turned the temp row into a SECOND `created.id` row instead
      // of replacing the first, since nothing here checked whether one
      // already existed — this keeps the OPTIMISTIC copy's position (the
      // one carrying whatever the user already typed) and drops any
      // server-refetched duplicate that raced ahead of it.
      setOrder((prev) => {
        const converted = prev.map((i) => (i.blockId === tempId ? { ...i, blockId: created.id } : i))
        const seen = new Set<string>()
        return converted.filter((i) => {
          if (seen.has(i.blockId)) return false
          seen.add(i.blockId)
          return true
        })
      })
      setAutoFocusBlockId((current) => (current === tempId ? created.id : current))
      // Safe to let a server refetch adopt this row now — create, plan,
      // and reorder have all actually landed (each `await` above only
      // resolves once its own mutation, including its `onSettled`, has
      // finished), so the very next `['agenda']` refetch's `data.items`
      // will include this row, fully formed, not a half-created one.
      pendingLocalRef.current.delete(created.id)
    } catch {
      clientRowIdsRef.current.delete(tempId)
      pendingLocalRef.current.delete(tempId)
      setOrder(previousOrder)
      setAutoFocusBlockId((current) => (current === tempId ? null : current))
      notify({ tone: 'error', message: 'No se pudo crear la acción.' })
    }
  }

  if (isLoading) return <div className="mt-10 text-center text-sm text-gray-500 dark:text-gray-400">Cargando…</div>
  if (isError) return <div className="mt-10 text-center text-sm text-red-500">No se pudo cargar. Intenta de nuevo.</div>

  return (
    <div className="mx-auto max-w-3xl">
      <div className="space-y-0.5">{roots.map((item) => renderRow(item, 0))}</div>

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
