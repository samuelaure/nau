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
import { toKey } from '@/actions/periods'
import { ActionRow } from './ActionRow'
import { BlockEditor } from '@/components/editor/BlockEditor'
import type { Block } from '@9nau/types'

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
 */
export function ActionsListView({ date }: { date: Date }) {
  const activeWorkspaceId = useActiveWorkspaceId()
  const dateKey = toKey(date)

  const { data, isLoading, isError } = useAgenda({ date: dateKey, scale: 'day', workspaceId: activeWorkspaceId ?? undefined })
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

  const onDragStart = (event: DragStartEvent) => {
    const rects = new Map<string, DOMRect>()
    for (const id of ids) {
      const node = document.querySelector(`[data-action-row-id="${CSS.escape(id)}"]`)
      if (node) rects.set(id, node.getBoundingClientRect())
    }
    originalRectsRef.current = rects
  }

  const bandFor = (pointerCenter: number, rect: DOMRect): 'above' | 'below' | 'on' => {
    const band = rect.height * 0.25
    if (pointerCenter < rect.top + band) return 'above'
    if (pointerCenter > rect.bottom - band) return 'below'
    return 'on'
  }

  const onDragMove = (event: DragMoveEvent) => {
    const { active, over } = event
    if (!over || active.id === over.id) {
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
    setDropTarget({ overId: String(over.id), band: bandFor(pointerCenter, targetRect) })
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

  // Rows to draw as a tree: a child whose parent is not owed today draws at
  // root — same rule ActionsSection.tsx's `rows` memo already established,
  // so a block in a day it doesn't belong to never gets pulled in.
  const { roots, childrenOf } = React.useMemo(() => {
    const owed = new Set(order.map((o) => o.blockId))
    const rootItems = order.filter((o) => !o.parentId || !owed.has(o.parentId))
    const byParent = new Map<string, AgendaItem[]>()
    for (const item of order) {
      if (!item.parentId) continue
      const siblings = byParent.get(item.parentId) ?? []
      siblings.push(item)
      byParent.set(item.parentId, siblings)
    }
    return { roots: rootItems, childrenOf: (blockId: string) => byParent.get(blockId) ?? [] }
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

  const renderRow = (item: AgendaItem, level: number): React.ReactNode => {
    const children = childrenOf(item.blockId)
    const isExpanded = expandedIds.has(item.blockId)
    const rowId = `${item.blockId}@${item.occurrenceAt}`
    return (
      <React.Fragment key={rowId}>
        <ActionRow
          item={item}
          level={level}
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
              { onError: () => notify({ tone: 'error', message: 'No se pudo actualizar.' }) },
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
    try {
      const created = await createActionItem.mutateAsync({ text: '', workspaceId: activeWorkspaceId ?? undefined })
      await upsertPlanning.mutateAsync({ blockId: created.id, scale: 'day', anchor: `${dateKey}T00:00:00`, recurrence: null })
    } catch {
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
