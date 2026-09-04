'use client'

import * as React from 'react'
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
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

  const onDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    if (!over || active.id === over.id) return
    const from = ids.indexOf(String(active.id))
    const to = ids.indexOf(String(over.id))
    if (from < 0 || to < 0) return

    // Dropping "on" the middle third of a row nests the dragged item under
    // it, instead of reordering past it — same 25/75% band Dashboard.tsx's
    // old HTML5 drop handler used (position: 'above'/'below'/'on'), applied
    // to @dnd-kit's own rects instead of native drag events. `over.rect` is
    // the target's own box; `active.rect.current.translated` is where the
    // dragged element actually ended up, which is what the cursor's own
    // position determined.
    const draggedRect = active.rect.current.translated
    const isOnTarget = (() => {
      if (!draggedRect) return false
      const draggedCenter = draggedRect.top + draggedRect.height / 2
      const band = over.rect.height * 0.25
      return draggedCenter > over.rect.top + band && draggedCenter < over.rect.top + over.rect.height - band
    })()

    if (isOnTarget) {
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
    return (
      <React.Fragment key={`${item.blockId}@${item.occurrenceAt}`}>
        <ActionRow
          item={item}
          level={level}
          hasChildren={children.length > 0}
          childCount={children.length}
          childrenExpanded={isExpanded}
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
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={ids} strategy={verticalListSortingStrategy}>
          <div className="space-y-0.5">{roots.map((item) => renderRow(item, 0))}</div>
        </SortableContext>
      </DndContext>

      {/* Mirrors ActionRow's own left cluster widths (drag handle, sub-
          action toggle, checkmark — invisible placeholders here, not
          rendered controls) so "+ Add action"'s text lands at the exact
          same x-position as every row's own title, rather than flush
          against the container's edge. Same gap-2/px-2/py-1.5 as
          ActionRow's root, for the same reason. */}
      <button
        onClick={() => void handleAddAction()}
        className="mt-2 flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm text-gray-400 transition-colors hover:bg-gray-50 hover:text-gray-600 dark:hover:bg-gray-800/60 dark:hover:text-gray-300"
      >
        <GripVertical className="h-4 w-4 invisible" />
        <ChevronRight className="h-3.5 w-3.5 invisible" />
        <Plus className="h-4 w-4 shrink-0" />
        Add action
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
