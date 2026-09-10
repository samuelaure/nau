'use client'

import * as React from 'react'
import {
  useAgenda,
  useSetCompletion,
  useReorderAgenda,
  useNextActions,
} from '@/hooks/use-agenda-api'
import { useUpsertPlanning, useRemovePlanningByBlockId } from '@/hooks/use-schedule-api'
import {
  useUpdateActionItem,
  useCreateActionItem,
  useDeleteActionItem,
  useGetActionItems,
} from '@/actions/use-action-items'
import { useActiveWorkspaceId } from '@/core/identity/workspace-store'
import type { BlockAdapter } from '@/components/blocks/block-adapter'
import type { BlockListItem } from '@/components/blocks/block-list-item'

/**
 * Actions' own `BlockAdapter` — hydrates `BlockListView`/`BlockPeriodStream`
 * with Actions' real hooks (`useAgenda`, `useSetCompletion`, etc.), the same
 * hooks `ActionsListView.tsx` called directly before the 2026-09-16
 * generalization (see `tmp/flows/planning-scheduling-modal.md`'s
 * "BlockListView" section). `ActionsListView.tsx` is now a thin wrapper:
 * this hook + `<BlockListView adapter={useActionsAdapter()} .../>`.
 *
 * Returns a fresh object every render (each `use*` mutation hook has no
 * identity guarantee across renders — confirmed the hard way,
 * `ActionsListView.tsx`'s own git history, "Maximum update depth
 * exceeded") — `BlockListView`/`BlockPeriodStream` both read it through a
 * ref for exactly this reason, never as a `useCallback`/`useMemo`
 * dependency directly. Nothing to stabilize here; the instability is
 * expected and handled by the consumer.
 */
export function useActionsAdapter(): BlockAdapter {
  const activeWorkspaceId = useActiveWorkspaceId()
  const setCompletion = useSetCompletion()
  const reorder = useReorderAgenda()
  const upsertPlanning = useUpsertPlanning()
  const removePlanningByBlockId = useRemovePlanningByBlockId()
  const updateActionItem = useUpdateActionItem()
  const deleteActionItem = useDeleteActionItem()
  const createActionItem = useCreateActionItem()
  const { data: actionItems } = useGetActionItems({ workspaceId: activeWorkspaceId })

  const blocksById = React.useMemo(() => {
    const map = new Map<string, { id: string; type: string; properties: Record<string, unknown>; parentId: string | null; uuid: string; createdAt: string; updatedAt: string }>()
    for (const item of actionItems ?? []) {
      map.set(item.id, {
        id: item.id,
        type: item.kind,
        properties: item.properties as unknown as Record<string, unknown>,
        parentId: item.parentId,
        uuid: item.uuid,
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
      })
    }
    return map
  }, [actionItems])

  return {
    usePeriod: (params) => {
      // Hooks called unconditionally at the top of the returned closure
      // would violate the rules of hooks (this function is called from
      // BlockListView's own render, not itself a component) — but
      // `useAgenda` IS a hook, so `usePeriod` itself must be a hook.
      // `BlockAdapter`'s own contract requires this shape (a hook exposed
      // as a plain method) precisely so a domain can wrap whichever real
      // hook it needs; the eslint rule for this file is satisfied because
      // `usePeriod` always calls exactly one hook, unconditionally, same
      // as any other component-shaped function.
      // eslint-disable-next-line react-hooks/rules-of-hooks
      const { data, isLoading, isError } = useAgenda(params)
      return { items: data?.items as BlockListItem[] | undefined, isLoading, isError }
    },
    setCompletion: async (params) => {
      await setCompletion.mutateAsync(params)
    },
    reorder: async (params) => {
      await reorder.mutateAsync(params)
    },
    upsertPlanning: async (params) => {
      await upsertPlanning.mutateAsync(params)
    },
    removePlanning: async (blockId) => {
      await removePlanningByBlockId.mutateAsync(blockId)
    },
    usePending: (params) => {
      // `GET /agenda/next` mixes every schedulable kind together (same as
      // `/agenda` itself — agenda.service.ts's own `schedulableTypes()` is
      // capability-driven, never per-domain), so this filters to Actions'
      // own kind client-side — the identical pattern References' own
      // `usePeriod` already uses for `references.note` (use-references-
      // adapter.ts). Samuel, 2026-09-20: "no es Actions-only... Actions,
      // References, Journal y Finance lo usarán de la misma forma."
      // eslint-disable-next-line react-hooks/rules-of-hooks
      const { data, isLoading } = useNextActions(params)
      const items = React.useMemo(
        () => (data?.items as BlockListItem[] | undefined)?.filter((i) => i.type === 'actions.item'),
        [data?.items],
      )
      return { items, isLoading }
    },
    update: async ({ id, body }) => {
      await updateActionItem.mutateAsync({ id, body })
    },
    create: async (params) => {
      const created = await createActionItem.mutateAsync(params)
      return { id: created.id }
    },
    delete: async (id) => {
      await deleteActionItem.mutateAsync(id)
    },
    useAllBlocks: () => ({ blocksById }),
    addLabel: 'Add action',
    pendingLabel: 'Bandeja de acciones',
  }
}
