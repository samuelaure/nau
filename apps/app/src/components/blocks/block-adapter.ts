import type { Granularity } from '@/actions/periods'
import type { BlockListItem } from './block-list-item'

/**
 * What `BlockListView`/`BlockPeriodStream`/`BlockRow` need from whichever
 * domain hydrates them — Actions (`actions.item`) or References
 * (`references.note`). Everything in this file is the extracted shape of
 * what `ActionsListView.tsx` used to call directly against its own hooks
 * (`useAgenda`, `useSetCompletion`, `useReorderAgenda`, `useUpsertPlanning`,
 * `useUpdateActionItem`, `useCreateActionItem`, `useDeleteActionItem`,
 * `useGetActionItems` — `git log`, `ActionsListView.tsx:6-16` before this
 * generalization) — named here so a second domain can supply its own
 * implementations without `BlockListView` importing a single Actions hook
 * by name.
 *
 * One `useBlockAdapter()`-shaped hook per domain
 * (`components/actions/use-actions-adapter.ts`,
 * `components/references/use-references-adapter.ts`) returns this shape;
 * `BlockListView` takes the RESULT as a prop, never the hook itself — same
 * reasoning `ActionsListView`'s own `reorderRef`/`updateActionItemRef`
 * comment already discovered the hard way (a React Query mutation's
 * returned object has no identity guarantee across renders — see that
 * comment for the "Maximum update depth exceeded" it caused when a
 * `useCallback` depended on the mutation object directly). The domain-level
 * hook is what's allowed to call `useSetCompletion()` etc.; this contract
 * only describes the STABLE surface `BlockListView` is allowed to hold onto.
 */
export interface BlockAdapter {
  /** One period's rows, loading/error state, and whether they're still resolving. Same query shape `useAgenda` already returns — the adapter owns which endpoint/hook actually backs it. */
  usePeriod(params: {
    date: string
    scale: Granularity
    workspaceId?: string
    includeSubPeriods?: boolean
  }): { items: BlockListItem[] | undefined; isLoading: boolean; isError: boolean }

  /** Ticks/unticks one occurrence — `useSetCompletion`'s own contract, domain-agnostic (`AgendaService.setCompletion` already is, see agenda.service.ts:601). */
  setCompletion(params: { blockId: string; occurrenceAt: string; done: boolean }): Promise<void>

  /** Rewrites sortOrder across a period's root order — `useReorderAgenda`'s own contract. */
  reorder(params: { blockIds: string[]; workspaceId?: string }): Promise<void>

  /** Sets/moves a block's Planning — `useUpsertPlanning`'s own contract, already domain-agnostic (any `blockId`). */
  upsertPlanning(params: {
    blockId: string
    scale: string
    anchor: string
    recurrence: string | null
  }): Promise<void>

  /**
   * Clears a block's Planning entirely — the "drag a planned row back to
   * the pendientes/bandeja section" gesture (Samuel, 2026-09-18: "la
   * bandeja es un target... lo devuelvo a la bandeja"), the inverse of
   * `upsertPlanning`. Optional — a domain without a "Bandeja de acciones"
   * equivalent (nothing meaningful to un-schedule back into, e.g. a future
   * read-only or system-generated adapter) simply omits both this and
   * `usePending` below; `PendingActionsSection` gates its own rendering on
   * `removePlanning` being present (`BlockPeriodStream`'s own render guard).
   */
  removePlanning?(blockId: string): Promise<void>

  /**
   * Every item THIS domain ordered but never gave a `Planning` — the
   * "Bandeja de acciones" section's own data source. Samuel, 2026-09-20:
   * "quiero la misma función de inbox en References. Esta función es ahora
   * parte del componente" — `PendingActionsSection` is domain-agnostic
   * already (same generalization `BlockListView`/`Planning` went through),
   * so the one piece that was still Actions-only was this query:
   * `useNextActions` (`GET /agenda/next`) returns EVERY schedulable kind
   * mixed together, not filtered per-domain server-side — each adapter
   * wraps it and filters client-side to its own kind, the exact same
   * pattern `usePeriod` already uses (References' own `usePeriod` filters
   * to `references.note`, Actions' to nothing since `/agenda` itself is
   * Actions' only caller there). Optional alongside `removePlanning` —
   * present together or absent together.
   */
  usePending?(params: { workspaceId?: string }): {
    items: BlockListItem[] | undefined
    isLoading: boolean
  }

  /** Edits whatever fields this domain's row exposes — title, estimate, parentId, status. An adapter only implements the ones its own domain supports; BlockRow never calls a field an adapter didn't declare in its own onXChange props (see BlockRow's own prop contract). */
  update(params: { id: string; body: Record<string, unknown> }): Promise<void>

  /** Creates a new item at the given period — returns the real blockId once it lands, for the optimistic-id swap `handleAddAction`'s own comment (ActionsListView.tsx) already documents. `undefined` (no create) is valid — a domain-e.g. References' aggregate/elevated rows-that never creates a NEW row through this list simply omits it, and BlockListView hides its own "+ Add" affordance when absent. */
  create?(params: { text: string; workspaceId?: string }): Promise<{ id: string }>

  /** Deletes a block outright. Same optional-when-absent reasoning as `create`. */
  delete?(id: string): Promise<void>

  /**
   * Every block this workspace's domain owns, keyed for `BlockEditor`'s own
   * need — `ActionsListView`'s own comment on why `useGetActionItems`
   * exists separately from agenda data: opening a row in `BlockEditor`
   * needs the real `Block.properties` (body text, everything else), which
   * `BlockListItem` deliberately does not carry (it is a row-render shape,
   * not the full block). Optional: a domain that never opens its rows in
   * `BlockEditor` (unlikely, but the contract shouldn't assume) can omit it.
   */
  useAllBlocks?(params: { workspaceId?: string }): {
    blocksById: Map<string, { id: string; type: string; properties: Record<string, unknown>; parentId: string | null; uuid: string; createdAt: string; updatedAt: string }>
  }

  /**
   * Copy this domain wants for the empty "+ Add" affordance — `null` hides
   * it (same as omitting `create` itself would, but a domain might
   * implement `create` while still wanting no manual add button, e.g. a
   * list that's entirely system-generated rows). `'Add action'`/`'Nueva
   * referencia'` are real examples, not placeholders to fill in later.
   */
  addLabel: string | null

  /**
   * Header text for the "Bandeja de..." section (`PendingActionsSection`) —
   * same per-domain-copy pattern `addLabel` already establishes. Samuel,
   * 2026-09-20, when asked whether this section's label should stay one
   * shared string or vary per domain: "per-domain label" — "Bandeja de
   * acciones" for Actions, "Bandeja de referencias" for References, etc.
   * Required (not optional like `addLabel`) precisely BECAUSE it's only
   * ever read when `usePending`/`removePlanning` are both present — an
   * adapter implementing the bandeja pair has no reason to also omit its
   * own label, so there's no valid "present the section but skip its own
   * name" state for this one to express via `undefined`.
   */
  pendingLabel: string
}
