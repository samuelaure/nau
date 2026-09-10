'use client'

import * as React from 'react'
import { useAgenda, useSetCompletion, useReorderAgenda, useNextActions } from '@/hooks/use-agenda-api'
import { useUpsertPlanning, useRemovePlanningByBlockId } from '@/hooks/use-schedule-api'
import { useCreateNote, useUpdateNote, useDeleteNote, useGetNotes } from './use-notes'

/**
 * The kind id References owns (`@nau/references`' own `REFERENCES_NOTE_KIND`,
 * `packages/references/src/core/schemas.ts`) — re-declared here rather than
 * imported from the package: `use-notes.ts`'s own file header already
 * documents that this app's References hook layer deliberately consumes the
 * raw wire shape rather than depending on `@nau/references` itself (no
 * other file under `apps/app/src` imports that package — confirmed by
 * `grep`). One string, kept in sync by inspection rather than a second
 * cross-package dependency for a single constant.
 */
const REFERENCES_NOTE_KIND = 'references.note'
import { useActiveWorkspaceId } from '@/core/identity/workspace-store'
import type { BlockAdapter } from '@/components/blocks/block-adapter'
import type { BlockListItem } from '@/components/blocks/block-list-item'

/**
 * References' own `BlockAdapter` — hydrates `BlockListView`/
 * `BlockPeriodStream` for the References tab, per Samuel, 2026-09-16: "Me
 * gusta la idea de poder tener lo mismo que tengo hoy para Actions
 * (ActionsListView), pero para References." Built once `references.note`
 * gained `Planning` directly (`REFERENCES_NOTE_CAPABILITIES.schedulable:
 * true`, 2026-09-16 — see tmp/flows/planning-scheduling-modal.md) — a
 * simple active note now flows through the SAME `/agenda` endpoint Actions
 * already uses (`AgendaService.schedulableTypes()` is capability-driven,
 * not a hardcoded type list), so this adapter reuses `useAgenda` directly
 * rather than a References-specific agenda query that does not exist.
 *
 * The one real difference from `useActionsAdapter`: `/agenda` mixes EVERY
 * schedulable kind together (Actions' `actions.item` and References'
 * `references.note` alike — confirmed by reading `agenda.service.ts`'s own
 * `schedulableTypes()`, never filtered per-kind server-side). This adapter
 * filters `usePeriod`'s own result to `type === REFERENCES_NOTE_KIND`
 * client-side — the References tab must never show an Actions row just
 * because both share one endpoint. The aggregate "Revisar referencias" and
 * an ELEVATED note's own item are deliberately NOT filtered out here even
 * though their `type` is `actions.item` — see `addLabel`'s own comment
 * below for why that's a real gap, not an oversight, left for the next
 * session per Samuel's own instruction: "Igual quiero ver 'Revisar
 * references pendientes' y 'Revisar reference X' en Actions tab porque es
 * en esencia una acción" — this adapter is the References TAB's own view,
 * which is a separate question from what Actions' tab shows.
 *
 * `create`/`delete`/`update` map onto `useCreateNote`/`useDeleteNote`/
 * `useUpdateNote` (`references/use-notes.ts`) — note `update`'s body shape
 * differs from Actions' (`text`/`content`, not `status`/`priority`/
 * `deadline`); `BlockRow`'s own `onTitleChange`/`onEstimateChange` map to
 * whatever fields `BlockListView` sends through `adapter.update`'s `body`,
 * so only the fields a note actually has (`text` → `content`) need mapping
 * here, per field, rather than the whole shape.
 */
export function useReferencesAdapter(): BlockAdapter {
  const activeWorkspaceId = useActiveWorkspaceId()
  const setCompletion = useSetCompletion()
  const reorder = useReorderAgenda()
  const upsertPlanning = useUpsertPlanning()
  const removePlanningByBlockId = useRemovePlanningByBlockId()
  const createNote = useCreateNote()
  const updateNote = useUpdateNote(activeWorkspaceId ?? null)
  const deleteNote = useDeleteNote(activeWorkspaceId ?? null)
  const { data: notes } = useGetNotes({ workspaceId: activeWorkspaceId ?? null })

  const blocksById = React.useMemo(() => {
    const map = new Map<string, { id: string; type: string; properties: Record<string, unknown>; parentId: string | null; uuid: string; createdAt: string; updatedAt: string }>()
    for (const note of notes ?? []) {
      map.set(note.id, {
        id: note.id,
        type: note.kind,
        properties: note.properties as unknown as Record<string, unknown>,
        parentId: note.parentId,
        uuid: note.uuid,
        createdAt: note.createdAt,
        updatedAt: note.updatedAt,
      })
    }
    return map
  }, [notes])

  return {
    usePeriod: (params) => {
      // eslint-disable-next-line react-hooks/rules-of-hooks
      const { data, isLoading, isError } = useAgenda(params)
      // Memoized on `data.items`' own identity, NOT recomputed on every
      // render — confirmed live (Playwright) as a real infinite-render bug
      // before this fix: `.filter()` builds a new array every call, and
      // BlockListView's own sync effect (`useEffect(() => setOrder(...),
      // [data])`, BlockListView.tsx) depends on THIS return value's
      // identity, not on `data` itself. A fresh array each render meant
      // that effect fired every render, forever — "Maximum update depth
      // exceeded" in the real browser console, not just a theoretical risk.
      // `useActionsAdapter`'s own `usePeriod` never hit this because it
      // returns `data?.items` untransformed, the same object React Query
      // itself already keeps stable across renders with no refetch.
      // eslint-disable-next-line react-hooks/rules-of-hooks
      const items = React.useMemo(
        () => (data?.items as BlockListItem[] | undefined)?.filter((i) => i.type === REFERENCES_NOTE_KIND),
        [data?.items],
      )
      return { items, isLoading, isError }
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
      // Same generalization as `usePeriod` above (filters `/agenda`'s own
      // mixed-kind response to `references.note` client-side) applied to
      // `/agenda/next` — Samuel, 2026-09-20: "quiero la misma función de
      // inbox en References. Esta función es ahora parte del componente."
      // See `useActionsAdapter`'s own `usePending` (use-actions-adapter.ts)
      // for the twin implementation and the shared root comment on why
      // this filtering is per-adapter, not per-domain-in-the-backend.
      // eslint-disable-next-line react-hooks/rules-of-hooks
      const { data, isLoading } = useNextActions(params)
      const items = React.useMemo(
        () => (data?.items as BlockListItem[] | undefined)?.filter((i) => i.type === REFERENCES_NOTE_KIND),
        [data?.items],
      )
      return { items, isLoading }
    },
    update: async ({ id, body }) => {
      // A note has no `text` field — `BlockRow`'s own `onTitleChange` sends
      // `{text}`, same key Actions' items use, so this maps it onto
      // `content` (what a note actually calls its own body) rather than
      // asking BlockRow to know two different field names for the same
      // concept. `estimateMinutes`/`status`/`priority` (Actions-only edits)
      // are silently accepted and ignored here — BlockRow never sends them
      // for a note-backed row in practice (the estimate badge/right-click
      // menu items that produce them are still rendered unconditionally
      // today; see this file's own header comment on what's left for a
      // future pass once BlockRow itself gains per-domain field visibility).
      const mapped: Record<string, unknown> = {}
      if ('text' in body) mapped.content = body.text
      if (Object.keys(mapped).length === 0) return
      await updateNote.mutateAsync({ id, body: mapped })
    },
    create: async (params) => {
      // A note needs content or an attachment to be valid (`buildNewNote`'s
      // own guard, packages/references/src/core/note.ts) — Actions' own
      // `text: ''` (what BlockListView's "+ Add" always sends, per its own
      // handleAdd) can't satisfy that directly. Rather than block the "+
      // Add note" affordance entirely (Samuel, 2026-09-17: the button
      // should exist), this mirrors the exact "Sin título" convention
      // ActionRow.tsx's own `isUntitled` check already treats as
      // empty/placeholder text for a title — `content: 'Sin título'` here
      // is that same placeholder, immediately replaceable via the row's own
      // in-place edit the instant it mounts focused (handleAdd's own
      // optimistic autoFocus), same "click to add, type immediately" flow
      // Actions already has. `update`'s own `text` → `content` mapping
      // (above) makes the very next keystroke's save overwrite this
      // placeholder, so it's never left standing unless the person adds the
      // row and clicks away without typing anything at all — no worse than
      // an Actions item left titled "Sin título" the same way.
      const content = params.text?.trim() || 'Sin título'
      const created = await createNote.mutateAsync({ content, workspaceId: params.workspaceId })
      return { id: created.id }
    },
    delete: async (id) => {
      await deleteNote.mutateAsync(id)
    },
    useAllBlocks: () => ({ blocksById }),
    // Samuel, 2026-09-17: "References tab no tiene botón + Add note en sus
    // listas de los periodos" — enabled once `create` (above) could satisfy
    // a note's own content guard with a placeholder, the same way Actions'
    // own empty `text: ''` needed no such placeholder.
    addLabel: 'Add note',
    pendingLabel: 'Bandeja de referencias',
  }
}
