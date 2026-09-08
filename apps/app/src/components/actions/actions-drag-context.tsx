'use client'

import * as React from 'react'
import type { AgendaItem } from '@/hooks/use-agenda-api'
import type { Granularity } from '@/actions/periods'

/**
 * Cross-period drag-and-drop state, shared by every `ActionsListView` inside
 * one `ActionsPeriodStream`.
 *
 * Before this file, each `ActionsListView` owned its own `DndContext` —
 * correct for reordering within one period, but a `DndContext` cannot sense
 * a drag that started in a sibling one, so an action could never be dragged
 * from "hoy" onto "mañana". Samuel's request (2026-09-07): a pending or
 * completed action must be draggable onto any visible period's own header
 * (closed or open) and, when that period is open, directly among its rows.
 *
 * The fix is the standard one for cross-list dnd-kit: ONE `DndContext` (and
 * one `SortableContext`, over the union of every visible row id plus every
 * closed period's own header id) owned by `ActionsPeriodStream`, with each
 * `ActionsListView` registering its own period's rows here instead of
 * mounting a `DndContext` of its own. `ActionRow` itself needed no change —
 * its `useSortable({id})` already keys on `blockId@occurrenceAt`, unique
 * across the whole workspace, so nothing collides once several periods'
 * rows share one context.
 *
 * A period registers only while its `ActionsListView` is mounted — i.e.
 * only while its `PeriodBlock` is open. A closed block has no rows to
 * register; it still participates as a drop target, but as its own single
 * id (`periodRowId`, below), never through this registry.
 */

export interface RegisteredPeriod {
  readonly key: string
  readonly system: string
  readonly scale: Granularity
  readonly anchor: Date
  readonly items: readonly AgendaItem[]
  readonly setItems: (updater: (prev: AgendaItem[]) => AgendaItem[]) => void
  /** Every blockId nested under `blockId` in this period's own tree, at any depth — same cycle guard `ActionsListView` already computed locally, now needed centrally because a drag can now land on a row belonging to a DIFFERENT period, where the dragged item's own descendants (if any are visible there — they normally aren't, but a moved child could orphan into view) must still be refused. */
  readonly descendantsOf: (blockId: string) => ReadonlySet<string>
  /** Persists a same-period reorder — identical contract to the old local `reorder.mutate` call. */
  readonly reorderWithin: (blockIds: string[]) => void
  /** Persists a same-period nest (`parentId` change) — identical contract to the old local `updateActionItem.mutate` call. */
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

export interface ActionsDragApi {
  registerPeriod: (period: RegisteredPeriod) => void
  unregisterPeriod: (key: string) => void
  /** `null` outside any drag, or while hovering nothing draggable-onto. */
  dropTarget: { overId: string; band: 'above' | 'below' | 'on' } | null
  /** Every row id currently draggable-over, this row's own id among them — `ActionRow` reads this via `dropIndicator`, computed the same way it always was. */
  dropIndicatorFor: (rowId: string) => 'above' | 'below' | 'on' | null
}

const ActionsDragContext = React.createContext<ActionsDragApi | null>(null)

/**
 * `ActionsListView` reads this to register/unregister itself and to resolve
 * its own rows' `dropIndicator`. Throws outside a provider rather than
 * silently no-op'ing: a list with no drag context would render but never
 * participate in any drag, which is a much harder bug to notice than an
 * immediate error naming the missing provider.
 */
export function useActionsDrag(): ActionsDragApi {
  const ctx = React.useContext(ActionsDragContext)
  if (!ctx) throw new Error('useActionsDrag must be used within an ActionsDragProvider')
  return ctx
}

export const ActionsDragProvider = ActionsDragContext.Provider
