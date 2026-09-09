'use client'

import * as React from 'react'
import type { BlockListItem } from './block-list-item'
import type { Granularity } from '@/actions/periods'

/**
 * Cross-period drag-and-drop state, shared by every `BlockListView` inside
 * one `BlockPeriodStream`.
 *
 * Generalized 2026-09-16 from Actions' own `actions-drag-context.tsx` (git
 * history has the full pre-generalization file) — the mechanism was already
 * domain-agnostic (it never named `actions.item` anywhere), the only change
 * here is `AgendaItem` → `BlockListItem`. See that file's own history for
 * the full design rationale (why one shared `DndContext`, why a period only
 * registers while open, etc.) — unchanged by this generalization.
 */

export interface RegisteredPeriod {
  readonly key: string
  readonly system: string
  readonly scale: Granularity
  readonly anchor: Date
  readonly items: readonly BlockListItem[]
  readonly setItems: (updater: (prev: BlockListItem[]) => BlockListItem[]) => void
  /** Every blockId nested under `blockId` in this period's own tree, at any depth — the cycle guard a drag onto a DIFFERENT period must still respect. */
  readonly descendantsOf: (blockId: string) => ReadonlySet<string>
  /** Persists a same-period reorder. */
  readonly reorderWithin: (blockIds: string[]) => void
  /** Persists a same-period nest (`parentId` change). */
  readonly nestWithin: (draggedBlockId: string, targetBlockId: string) => void
  /** Expands this period's own tree node so a freshly-nested child is visible. */
  readonly expand: (blockId: string) => void
}

/**
 * The stable id a period's own header uses as a drop target — distinct from
 * any row id (`blockId@occurrenceAt`), which always contains an `@`
 * (blockIds never do, per @nau/types' cuid format) so the two id spaces
 * can never collide without a lookup table.
 */
export function periodRowId(key: string): string {
  return `period:${key}`
}

/**
 * The stable id a coarser-scale GROUPING block (the vertical week-column
 * next to a run of day blocks, `GroupingColumn.tsx`) uses as a drop
 * target — a distinct prefix from `periodRowId` so both spaces can be
 * distinguished by a plain string check (`startsWith`) without a lookup,
 * same reasoning as `period:` vs. a bare `blockId@occurrenceAt`.
 */
export function groupRowId(key: string): string {
  return `group:${key}`
}

export interface BlockDragApi {
  registerPeriod: (period: RegisteredPeriod) => void
  unregisterPeriod: (key: string) => void
  /** `null` outside any drag, or while hovering nothing draggable-onto. */
  dropTarget: { overId: string; band: 'above' | 'below' | 'on' } | null
  /** Every row id currently draggable-over, this row's own id among them — `BlockRow` reads this via `dropIndicator`, computed the same way it always was. */
  dropIndicatorFor: (rowId: string) => 'above' | 'below' | 'on' | null
}

const BlockDragContext = React.createContext<BlockDragApi | null>(null)

/**
 * `BlockListView` reads this to register/unregister itself and to resolve
 * its own rows' `dropIndicator`. Throws outside a provider rather than
 * silently no-op'ing: a list with no drag context would render but never
 * participate in any drag, which is a much harder bug to notice than an
 * immediate, named error.
 */
export function useBlockDrag(): BlockDragApi {
  const ctx = React.useContext(BlockDragContext)
  if (!ctx) throw new Error('useBlockDrag must be used within a BlockDragProvider')
  return ctx
}

export const BlockDragProvider = BlockDragContext.Provider
