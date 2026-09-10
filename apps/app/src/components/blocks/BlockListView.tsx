'use client'

import * as React from 'react'
import { Plus, GripVertical, Play, ChevronRight } from 'lucide-react'
import { useActiveWorkspaceId } from '@/core/identity/workspace-store'
import { notify } from '@/core/notifications/notifications-store'
import { toKey, type Granularity } from '@/actions/periods'
import { BlockRow } from './BlockRow'
import { BlockEditor } from '@/components/editor/BlockEditor'
import { useBlockDrag, type RegisteredPeriod } from './block-drag-context'
import { useActionsPeriodStore } from '@/components/actions/actions-period-store'
import type { BlockListItem } from './block-list-item'
import type { BlockAdapter } from './block-adapter'
import type { Block } from '@9nau/types'

/**
 * A child whose parent is not owed today (not in this period's own item
 * set) draws at root instead — same rule ActionsSection.tsx's `rows` memo
 * already established, so a block in a day it doesn't belong to never gets
 * pulled in as someone's orphaned child. `owed` is every blockId in the
 * current period (`order`, or a filtered view of it) — pass the same set
 * every caller in this file already has on hand rather than recomputing it.
 */
const isRootItem = (item: BlockListItem, owed: ReadonlySet<string>): boolean => !item.parentId || !owed.has(item.parentId)

/**
 * One period's list-by-block, generalized 2026-09-16 from Actions' own
 * `ActionsListView.tsx` (git history has the full pre-generalization file)
 * — same underlying mechanism (`adapter.usePeriod`, optimistic `order`,
 * `@dnd-kit/sortable` reorder), now hydrated by whichever `BlockAdapter` the
 * caller supplies instead of calling Actions' own hooks by name. Samuel,
 * 2026-09-16: "una abstracción completa para que sea exactamente lo mismo en
 * Actions y References, solo que hidratado con Actions o References
 * respectivamente." See `components/actions/ActionsListView.tsx` (the
 * post-generalization Actions wrapper) and
 * `components/references/ReferencesListView.tsx` for the two hydrations.
 *
 * `showSubPeriods`/`showCompleted` still read `useActionsPeriodStore`
 * directly (not passed through the adapter) — Samuel asked for these
 * controls stream-wide, in the topbar, applying to EVERY visible period
 * regardless of which domain hydrates it (2026-09-11). A future second
 * store per domain is a real possibility if References ever needs its own
 * independent toggle state, but nothing today asks for that — keeping one
 * shared store is the boring, correct default until a real need says
 * otherwise.
 *
 * Must be mounted inside a `BlockDragProvider` (`BlockPeriodStream`
 * provides one) — `useBlockDrag()` throws otherwise, deliberately.
 */
export function BlockListView({
  anchor,
  scale = 'day',
  adapter,
  source,
  periodKeyOverride,
  hideAddButton,
}: {
  anchor: Date
  scale?: Granularity
  adapter: BlockAdapter
  /**
   * Overrides `adapter.usePeriod` as the row source — Samuel, 2026-09-18:
   * the "pendientes por procesar" section (`PendingActionsSection`) needs
   * this exact rendering/drag machinery (checkbox, right-click menu,
   * inline edit, drag-OUT into a real period) for a list that isn't a
   * calendar period at all (`useNextActions`, items with no Planning), so
   * it has no `date`/`scale` `adapter.usePeriod` could even be called
   * with. Rather than duplicate BlockListView's own ~450 lines for one
   * different data source, this lets a caller supply the ALREADY-hydrated
   * `{items, isLoading, isError}` a domain-specific hook produced, and
   * skip calling `adapter.usePeriod` at all. `undefined` (the default)
   * preserves the original behavior exactly.
   */
  source?: { items: BlockListItem[] | undefined; isLoading: boolean; isError: boolean }
  /**
   * Overrides the key this view registers itself under in the shared drag
   * context (`RegisteredPeriod.key`) — normally derived from
   * `scale:dateKey`, which only means something for an actual calendar
   * period. `PendingActionsSection` passes a fixed key (`'pending'`) since
   * `anchor` itself is a meaningless placeholder when `source` is set (see
   * that component's own comment).
   */
  periodKeyOverride?: string
  /**
   * Suppresses the "+ Add" affordance regardless of what `adapter.addLabel`
   * says — `PendingActionsSection` uses this: "add a new pendiente item
   * directly here" has no product meaning (a pendiente is something that
   * ALREADY exists, ordered but not yet planned; there's nothing to create
   * into this specific view), but `adapter` is the same Actions adapter the
   * rest of the stream uses, so its own `addLabel` can't be conditioned per
   * caller without this override.
   */
  hideAddButton?: boolean
}) {
  const activeWorkspaceId = useActiveWorkspaceId()
  const dateKey = toKey(anchor)
  const periodKey = periodKeyOverride ?? `${scale}:${dateKey}`

  const showSubPeriods = useActionsPeriodStore((s) => s.showSubPeriods)
  const showCompleted = useActionsPeriodStore((s) => s.showCompleted)

  // Called UNCONDITIONALLY, even when `source` is set — a ternary that
  // skipped this call for some renders would violate the actual rules of
  // hooks (adapter.usePeriod is itself a hook), not just trip up the
  // linter. When `source` is present its result is simply discarded below
  // in favor of `source` — React Query caches by `queryKey`
  // (`['agenda', {date, scale, ...}]`, useAgenda's own key), so calling
  // this with the same `dateKey`/`scale` every render (which it already is
  // — `anchor` is a fixed placeholder in that caller, see
  // PendingActionsSection's own comment) costs one real fetch total, not
  // one per render, and the fetched-but-unused agenda page is small.
  const fromAdapter = adapter.usePeriod({
    date: dateKey,
    scale,
    workspaceId: activeWorkspaceId ?? undefined,
    includeSubPeriods: showSubPeriods,
  })
  const { items: data, isLoading, isError } = source ?? fromAdapter

  // BlockEditor needs the real Block.properties (body text, everything else
  // the item carries), which BlockListItem deliberately does not carry —
  // same reasoning ActionsListView.tsx originally built its own
  // blocksById map from useGetActionItems rather than agenda data. Optional
  // on the adapter — see block-adapter.ts's own comment on `useAllBlocks`.
  const { blocksById } = adapter.useAllBlocks?.({ workspaceId: activeWorkspaceId ?? undefined }) ?? {
    blocksById: new Map(),
  }

  // Held locally so a drag lands instantly; the next fetch replaces it with
  // the server's own order — same pattern this file's Actions-only
  // ancestor already used.
  const [order, setOrder] = React.useState<BlockListItem[]>([])
  // blockIds of rows this view created itself and hasn't finished
  // reconciling yet — see `pendingLocalRef`'s own comment just below for
  // why the sync effect needs this at all, not just `handleAdd`'s own
  // optimistic `setOrder`.
  const pendingLocalRef = React.useRef<Set<string>>(new Set())
  // NOT a bare `setOrder(data ?? [])` — that was a real bug, Samuel
  // 2026-09-14 (against the pre-generalization Actions-only version): "+
  // Add action" mounted the new row focused and editable, then it visibly
  // lost focus and reverted to "Sin título" a few hundred ms later, before
  // the user had typed more than a couple characters. Root cause, confirmed
  // live (Playwright, instrumented mount/unmount logging): the create
  // mutation's own `onSuccess` invalidates the period query immediately
  // once the block exists — which is BEFORE `handleAdd`'s own
  // `upsertPlanning`/`reorder` calls finish, since those haven't even
  // started yet at that point. The resulting background refetch's data
  // lands with no schedule for the brand new block yet (it hasn't been
  // planned), so a plain "replace order with whatever the server just
  // said" wiped the still-local, still-being-typed-into optimistic row out
  // from under the still-mounted, still-focused textarea.
  //
  // The fix: MERGE incoming server data with whatever's still pending
  // locally, rather than replacing wholesale.
  React.useEffect(() => {
    const incoming = data ?? []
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
  }, [data])

  const [expandedIds, setExpandedIds] = React.useState<Set<string>>(new Set())
  const [openBlockId, setOpenBlockId] = React.useState<string | null>(null)
  // The blockId "+ Add" just created, so its row can mount already in edit
  // mode — see BlockRow's `autoFocusTitle` for why EditableText only reads
  // this at mount, not on every render. Cleared by that same row's own
  // mount effect calling `onAutoFocusConsumed` back up (below), not a
  // timer — the row it's meant for only shows up once the create+plan+
  // reorder chain resolves and the resulting refetch lands.
  const [autoFocusBlockId, setAutoFocusBlockId] = React.useState<string | null>(null)
  // blockId → stable React key, populated only for a row that ever had a
  // temp id (handleAdd's optimistic create) — see renderRow's own comment
  // on `reactKey` for why real, server-assigned blockIds never need an
  // entry here at all. A ref, not state: writing it must never itself
  // trigger a render, only the `setOrder` calls around it do.
  const clientRowIdsRef = React.useRef<Map<string, string>>(new Map())

  /**
   * Completed siblings first, then pending ones — repeated at every level
   * (root and every sub-list), each group scoped to its own siblings so a
   * completed grandchild never bubbles up past its own parent's pending
   * items. Presentation-only — never touches `order`/`sortOrder` or the ids
   * the shared drag context computes `from`/`to` against.
   */
  const groupByCompletion = (items: BlockListItem[]): BlockListItem[] => {
    const completed = items.filter((i) => i.done)
    const pending = items.filter((i) => !i.done)
    return showCompleted ? [...completed, ...pending] : pending
  }

  // Rows to draw as a tree — see isRootItem's own comment for the root rule.
  const { roots, childrenOf, descendantsOf } = React.useMemo(() => {
    const owed = new Set(order.filter((o) => showCompleted || !o.done).map((o) => o.blockId))
    const rootItems = order.filter((o) => isRootItem(o, owed) && (showCompleted || !o.done))
    const byParent = new Map<string, BlockListItem[]>()
    for (const item of order) {
      if (!item.parentId) continue
      const siblings = byParent.get(item.parentId) ?? []
      siblings.push(item)
      byParent.set(item.parentId, siblings)
    }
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
    adapter.upsertPlanning(input).catch(() =>
      notify({
        tone: 'error',
        message: 'No se pudo mover.',
        action: { label: 'Reintentar', onClick: () => void adapter.upsertPlanning(input) },
      }),
    )
  }

  const openBlock: Block | null = React.useMemo(() => {
    if (!openBlockId) return null
    const block = blocksById.get(openBlockId)
    if (!block) return null
    return {
      id: block.id,
      type: block.type,
      properties: { ...block.properties },
      parentId: block.parentId,
      uuid: block.uuid,
      source: null,
      sourceRef: null,
      createdAt: block.createdAt,
      updatedAt: block.updatedAt,
      deletedAt: null,
    }
  }, [openBlockId, blocksById])

  /**
   * Where a just-completed item's sortOrder goes by default: last among its
   * own siblings' completed items, immediately before the first pending
   * one — "en el punto medio... sobre las acciones aún no completadas."
   * Only fires on the pending→done transition; un-completing an item is
   * left alone.
   */
  const moveToEndOfCompletedGroup = (justCompletedBlockId: string, parentId: string | null) => {
    const owed = new Set(order.map((o) => o.blockId))
    const siblings =
      parentId && owed.has(parentId) ? order.filter((o) => o.parentId === parentId) : order.filter((o) => isRootItem(o, owed))
    const completed = siblings.filter((s) => s.blockId !== justCompletedBlockId && s.done)
    const pending = siblings.filter((s) => s.blockId !== justCompletedBlockId && !s.done)
    const blockIds = [...completed.map((s) => s.blockId), justCompletedBlockId, ...pending.map((s) => s.blockId)]
    adapter
      .reorder({ blockIds, workspaceId: activeWorkspaceId ?? undefined })
      .catch(() => notify({ tone: 'error', message: 'No se pudo reordenar entre completadas.' }))
  }

  // --- Shared cross-period drag registration -----------------------------
  const drag = useBlockDrag()

  const setOrderUpdater = React.useCallback((updater: (prev: BlockListItem[]) => BlockListItem[]) => {
    setOrder(updater)
  }, [])

  // NOT a useCallback depending on `adapter` directly — same "Maximum
  // update depth exceeded" trap ActionsListView.tsx's own history already
  // hit against React Query's mutation hooks having no identity guarantee
  // across renders (see that file's own comment on `reorderRef`). An
  // adapter is a plain object a domain-level hook returns fresh each
  // render (it wraps those same mutation hooks), so the same risk applies
  // here — read it through a ref, updated every render but never itself
  // triggering one.
  const adapterRef = React.useRef(adapter)
  adapterRef.current = adapter
  const activeWorkspaceIdRef = React.useRef(activeWorkspaceId)
  activeWorkspaceIdRef.current = activeWorkspaceId

  const reorderWithin = React.useCallback((blockIds: string[]) => {
    adapterRef.current
      .reorder({ blockIds, workspaceId: activeWorkspaceIdRef.current ?? undefined })
      .catch(() => notify({ tone: 'error', message: 'No se pudo reordenar. Se restauró el orden anterior.' }))
  }, [])

  const nestWithin = React.useCallback((draggedBlockId: string, targetBlockId: string) => {
    adapterRef.current
      .update({ id: draggedBlockId, body: { parentId: targetBlockId } })
      .catch(() =>
        notify({
          tone: 'error',
          message: 'No se pudo convertir en sub-elemento.',
          action: {
            label: 'Reintentar',
            onClick: () => void adapterRef.current.update({ id: draggedBlockId, body: { parentId: targetBlockId } }),
          },
        }),
      )
    setExpandedIds((prev) => new Set(prev).add(targetBlockId))
  }, [])

  // Same write as nestWithin (`update({parentId})`), different meaning:
  // this moves the dragged item to the SAME level as some other item
  // (`newParentId` is that item's own parent, `null` for root), not into
  // that item. See block-drag-context.tsx's own comment on
  // `reparentWithin` for the bug this exists to fix — dropping above/below
  // a row at a different tree level used to silently only reorder,
  // leaving `parentId` untouched.
  const reparentWithin = React.useCallback((draggedBlockId: string, newParentId: string | null) => {
    adapterRef.current
      .update({ id: draggedBlockId, body: { parentId: newParentId } })
      .catch(() =>
        notify({
          tone: 'error',
          message: 'No se pudo mover al otro nivel.',
          action: {
            label: 'Reintentar',
            onClick: () => void adapterRef.current.update({ id: draggedBlockId, body: { parentId: newParentId } }),
          },
        }),
      )
  }, [])

  const expand = React.useCallback((blockId: string) => {
    setExpandedIds((prev) => new Set(prev).add(blockId))
  }, [])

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
      reparentWithin,
      expand,
    }
    drag.registerPeriod(registered)
    return () => drag.unregisterPeriod(periodKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [periodKey, scale, anchor, order, descendantsOf, reorderWithin, nestWithin, reparentWithin, expand])

  const renderRow = (item: BlockListItem, level: number): React.ReactNode => {
    const children = childrenOf(item.blockId)
    const isExpanded = expandedIds.has(item.blockId)
    const rowId = `${item.blockId}@${item.occurrenceAt}`
    // React's own identity for this element deliberately does not always
    // equal `rowId` — see clientRowIdsRef's own comment above for why.
    const reactKey = clientRowIdsRef.current.get(item.blockId) ?? rowId
    return (
      <React.Fragment key={reactKey}>
        <BlockRow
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
            adapter
              .setCompletion({ blockId: item.blockId, occurrenceAt: item.occurrenceAt, done })
              .then(() => {
                // Only on the pending→done transition — see
                // moveToEndOfCompletedGroup's own comment for why
                // un-completing needs no equivalent move.
                if (done) moveToEndOfCompletedGroup(item.blockId, item.parentId)
              })
              .catch(() => notify({ tone: 'error', message: 'No se pudo actualizar.' }))
          }
          onCancel={() =>
            adapter.update({ id: item.blockId, body: { status: 'cancelled' } }).catch(() =>
              notify({
                tone: 'error',
                message: 'No se pudo cancelar.',
                action: {
                  label: 'Reintentar',
                  onClick: () => void adapter.update({ id: item.blockId, body: { status: 'cancelled' } }),
                },
              }),
            )
          }
          onMoveToTomorrow={() => moveToScale(item.blockId, 'day', 1)}
          onMoveToThisWeek={() => moveToScale(item.blockId, 'week', 0)}
          onDelete={() =>
            adapter.delete?.(item.blockId).catch(() =>
              notify({
                tone: 'error',
                message: 'No se pudo eliminar.',
                action: { label: 'Reintentar', onClick: () => void adapter.delete?.(item.blockId) },
              }),
            )
          }
          onTitleChange={(nextTitle) =>
            adapter.update({ id: item.blockId, body: { text: nextTitle } }).catch(() =>
              notify({
                tone: 'error',
                message: 'No se pudo guardar el título.',
                action: {
                  label: 'Reintentar',
                  onClick: () => void adapter.update({ id: item.blockId, body: { text: nextTitle } }),
                },
              }),
            )
          }
          onEstimateChange={(nextMinutes) =>
            adapter.update({ id: item.blockId, body: { estimateMinutes: nextMinutes } }).catch(() =>
              notify({
                tone: 'error',
                message: 'No se pudo guardar la estimación.',
                action: {
                  label: 'Reintentar',
                  onClick: () => void adapter.update({ id: item.blockId, body: { estimateMinutes: nextMinutes } }),
                },
              }),
            )
          }
          onOpenInBlockEditor={() => setOpenBlockId(item.blockId)}
        />
        {children.length > 0 && isExpanded && children.map((child) => renderRow(child, level + 1))}
      </React.Fragment>
    )
  }

  const handleAdd = async () => {
    if (!adapter.create) return
    // Optimistic: the row appears — focused, editable — the instant this
    // fires, not once create+plan+reorder round-trip the network. A temp id
    // (never sent anywhere) stands in until the real one comes back.
    const tempId = `temp-${Math.random().toString(36).slice(2)}`
    clientRowIdsRef.current.set(tempId, tempId)
    pendingLocalRef.current.add(tempId)
    const now = new Date().toISOString()
    const optimisticItem: BlockListItem = {
      blockId: tempId,
      type: '',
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
      ownScale: scale,
      occurrenceCount: 1,
    }
    const previousOrder = order
    setOrder((prev) => [...prev, optimisticItem])
    setAutoFocusBlockId(tempId)

    // Set once `created.id` is known — lets the catch block below tell
    // apart "the create call itself never landed" (tempId is still all
    // that ever existed, previousOrder is the correct full rollback) from
    // "it landed, but planning/reordering it failed afterward" (the block
    // is real; rolling all the way back to previousOrder would silently
    // drop a row that genuinely exists server-side, and telling the person
    // "no se pudo crear" would be a straight lie about what happened).
    let createdId: string | null = null

    try {
      const created = await adapter.create({ text: '', workspaceId: activeWorkspaceId ?? undefined })
      createdId = created.id

      // Real bug, Samuel 2026-09-17: "se crea un BlockRow... luego se crea
      // un segundo, luego se fusionan en uno." Root cause, confirmed live:
      // `adapter.create`'s own success invalidates the period query the
      // instant the block exists (its own onSuccess, before this function
      // ever reaches the reconciliation that used to happen only after
      // upsertPlanning+reorder ALSO resolved). A refetch landing in that
      // window carries `created.id` with no plan yet (sortOrder defaults
      // to 0, so it sorts FIRST) — but `pendingLocalRef`/`clientRowIdsRef`
      // still only knew about `tempId` at that point, so the sync effect's
      // own "still pending, don't replace" guard never covered the row
      // under its REAL id, and both the fresh unplanned copy (first) and
      // the still-optimistic one (last, under tempId) rendered as two
      // separate rows until the reorder below finally resolved and
      // reconciled them. Registering `created.id` as pending — and
      // swapping the optimistic row onto it — THE MOMENT it's known (here,
      // before the two awaits below that used to gate this) closes that
      // window: the sync effect's existing guard now actually applies to
      // the id a same-instant refetch could bring back.
      clientRowIdsRef.current.set(created.id, clientRowIdsRef.current.get(tempId)!)
      clientRowIdsRef.current.delete(tempId)
      pendingLocalRef.current.delete(tempId)
      pendingLocalRef.current.add(created.id)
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

      await adapter.upsertPlanning({ blockId: created.id, scale, anchor: `${dateKey}T00:00:00`, recurrence: null })
      await adapter.reorder({
        blockIds: [...roots.map((r) => r.blockId), created.id],
        workspaceId: activeWorkspaceId ?? undefined,
      })
      // Safe to let a server refetch adopt this row now — create, plan,
      // and reorder have all actually landed (each `await` above only
      // resolves once its own mutation, including its `onSettled`, has
      // finished), so the very next refetch's data will include this row,
      // fully formed, not a half-created one. The tempId → created.id swap
      // and re-focus already happened above, the instant `created.id` was
      // known — nothing left to reconcile here but clearing the pending
      // flag itself.
      pendingLocalRef.current.delete(created.id)
    } catch {
      if (createdId) {
        // The block itself was created — only planning/reordering it
        // failed. Rolling back to `previousOrder` here would silently drop
        // a row that genuinely exists server-side; leaving it in `order`
        // (already reconciled onto `createdId`, unplanned) and letting the
        // next real refetch pick it up is the honest outcome — the person
        // still sees their new row, un-scheduled, rather than being told
        // it never happened when it did.
        pendingLocalRef.current.delete(createdId)
        notify({
          tone: 'error',
          message: 'Se creó, pero no se pudo planificar en este período.',
        })
      } else {
        clientRowIdsRef.current.delete(tempId)
        pendingLocalRef.current.delete(tempId)
        setOrder(previousOrder)
        setAutoFocusBlockId((current) => (current === tempId ? null : current))
        notify({ tone: 'error', message: 'No se pudo crear.' })
      }
    }
  }

  if (isLoading) return <div className="mt-10 text-center text-sm text-gray-500 dark:text-gray-400">Cargando…</div>
  if (isError) return <div className="mt-10 text-center text-sm text-red-500">No se pudo cargar. Intenta de nuevo.</div>

  return (
    <div className="mx-auto max-w-3xl">
      <div className="space-y-0.5">{roots.map((item) => renderRow(item, 0))}</div>

      {/* The whole "+ Add" (icon and text together) must start exactly
          where a row's own title starts — mirrors BlockRow's full left
          cluster (drag handle + play + sub-item toggle + checkmark, same
          wrapper element and gap-1) as one invisible block *before* the
          Plus icon. Kept in sync with BlockRow's own left cluster by hand —
          Samuel, 2026-09-17, flagged this drifting out of sync once before
          (the Play icon's own placeholder was missing here after it was
          added to BlockRow) — if that cluster's own icons or gap change
          again, this placeholder needs the same edit. Hidden entirely when
          the adapter declares no `addLabel` (e.g. a list that's entirely
          system-generated rows) — see block-adapter.ts's own comment on
          `addLabel`/`create`. */}
      {adapter.addLabel && !hideAddButton && (
        <button
          onClick={() => void handleAdd()}
          className="group mt-2 flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm text-gray-400 transition-colors hover:bg-gray-50 hover:text-gray-600 dark:hover:bg-gray-800/60 dark:hover:text-gray-300"
        >
          <span className="invisible flex shrink-0 items-center gap-1" aria-hidden>
            <GripVertical className="h-4 w-4" />
            <Play className="h-4 w-4" />
            <span className="rounded p-0.5">
              <ChevronRight className="h-3.5 w-3.5" />
            </span>
            <span className="flex h-4 w-4 items-center justify-center" />
          </span>
          <span className="flex items-center gap-2">
            <Plus className="h-4 w-4 shrink-0" />
            {adapter.addLabel}
          </span>
        </button>
      )}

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
            adapter.update({ id, body: { text } }).catch(() =>
              notify({
                tone: 'error',
                message: 'No se pudo guardar la edición.',
                action: { label: 'Reintentar', onClick: () => void adapter.update({ id, body: { text } }) },
              }),
            )
          }}
          onDelete={(id) => {
            setOpenBlockId(null)
            adapter.delete?.(id).catch(() =>
              notify({
                tone: 'error',
                message: 'No se pudo eliminar.',
                action: { label: 'Reintentar', onClick: () => void adapter.delete?.(id) },
              }),
            )
          }}
        />
      )}
    </div>
  )
}
