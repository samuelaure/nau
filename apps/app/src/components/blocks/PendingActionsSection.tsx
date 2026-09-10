'use client'

import * as React from 'react'
import { useDroppable } from '@dnd-kit/core'
import { ChevronDown, ChevronRight, Inbox } from 'lucide-react'
import { cn } from '@9nau/ui/lib/utils'
import { useNextActions } from '@/hooks/use-agenda-api'
import { useActiveWorkspaceId } from '@/core/identity/workspace-store'
import { useActionsPeriodStore } from '@/components/actions/actions-period-store'
import { BlockListView } from './BlockListView'
import { pendingRowId } from './block-drag-context'
import type { BlockAdapter } from './block-adapter'

/**
 * "Pendientes por procesar" — every item ordered into Actions (GTD) but
 * never yet given a `Planning`. Samuel, 2026-09-18: "las capturas que
 * muevo a un type específico deben ir a la bandeja de ese type, sin
 * embargo, no existe ningún lugar/vista para consultar esa bandeja" —
 * `AgendaService.nextActions` already existed server-side ("GTD's next
 * actions"), but confirmed by grep, nothing in `apps/app` ever called it,
 * so these items were genuinely invisible anywhere in the UI once ordered.
 *
 * Toggleable (persisted, `useActionsPeriodStore.pendingSectionOpen`), sits
 * above the period stream in `BlockPeriodStream` — a real drop target
 * (`pendingRowId()`) using the same `period:`/`group:`-style prefix
 * convention `isPlainDropTarget` already recognizes, so:
 *
 *   - Dragging a row FROM this section onto a real period plans it there
 *     (the existing `replanOne`/`upsertPlanning` path — no special case
 *     needed, this section registers as an ordinary `RegisteredPeriod`
 *     via `BlockListView`, just like any `PeriodBlock`).
 *   - Dragging a PLANNED row back onto this section's own header clears
 *     its Planning (`adapter.removePlanning`, BlockPeriodStream's own
 *     `onDragEnd` branch for the `pending:` prefix) — Samuel: "la bandeja
 *     es un target... lo devuelvo a la bandeja."
 *
 * Renders through `BlockListView` itself (`source` prop — see that file's
 * own comment on why: same row/drag/edit machinery every planned period
 * already uses, not a second bespoke list component), NOT
 * `adapter.usePeriod` — `useNextActions` is this section's own data
 * source, since these items have no `date`/`scale` to query by.
 *
 * `anchor` passed to `BlockListView` is a placeholder with no real
 * meaning here (there is no calendar period) — a MODULE-LEVEL constant
 * (`PLACEHOLDER_ANCHOR`, not `new Date(0)` inline), which matters for a
 * real reason, not just style: `BlockListView`'s own registration effect
 * depends on `anchor` by reference (`[periodKey, scale, anchor, ...]`), so
 * a fresh `Date` object built inline on every render of this component
 * would never stop changing identity — confirmed live: the first draft
 * did exactly this and produced "Maximum update depth exceeded" the
 * instant a test rendered `PendingActionsSection` (register → re-render →
 * new Date → re-register → re-render, forever). The epoch value itself
 * (`new Date(0)`) is arbitrary but was kept for being an obviously-fake
 * timestamp if it ever leaks into a log or a snapshot, not a
 * plausible-looking "now" that could be mistaken for a real one during
 * debugging.
 */
const PLACEHOLDER_ANCHOR = new Date(0)
export function PendingActionsSection({ adapter }: { adapter: BlockAdapter }) {
  const workspaceId = useActiveWorkspaceId()
  const isOpen = useActionsPeriodStore((s) => s.pendingSectionOpen)
  const setIsOpen = useActionsPeriodStore((s) => s.setPendingSectionOpen)

  const { data, isLoading } = useNextActions({ workspaceId: workspaceId ?? undefined })
  const count = data?.items.length ?? 0

  const { setNodeRef: setHeaderRef, isOver } = useDroppable({ id: pendingRowId() })

  // Nothing pending and not currently a drop target — the section still
  // renders (so a badge/toggle affordance stays discoverable even at
  // zero), but its own row list collapses to nothing worth opening. This
  // mirrors PeriodBlock's own "empty period reads as inactive" treatment
  // (Samuel, 2026-09-17) rather than hiding the section outright, which
  // would make the badge (home/page.tsx's own tab label) the ONLY
  // evidence this feature exists at all.
  const isEmpty = count === 0

  return (
    <div className="mb-3">
      <div
        ref={setHeaderRef}
        data-period-drop-id={pendingRowId()}
        className={cn(
          'flex w-full items-center gap-2 rounded-md border border-dashed transition-colors',
          'border-amber-300 bg-amber-50/60 dark:border-amber-700/60 dark:bg-amber-900/10',
          isOver && 'border-emerald-400 bg-emerald-50 ring-2 ring-emerald-400 dark:border-emerald-600 dark:bg-emerald-950/30',
          isEmpty && !isOver && 'opacity-60',
        )}
      >
        <button
          onClick={() => setIsOpen(!isOpen)}
          className="flex flex-1 items-center gap-2 p-2 text-left"
        >
          <ChevronDown
            className={cn('h-5 w-5 shrink-0 text-amber-600 transition-transform dark:text-amber-500', isOpen ? 'rotate-180' : '-rotate-90')}
          />
          <Inbox className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-500" />
          <span className="text-sm font-bold text-amber-800 dark:text-amber-300">
            Pendientes por procesar
          </span>
          {count > 0 && (
            <span className="rounded-full bg-amber-200 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-800/60 dark:text-amber-200">
              {count}
            </span>
          )}
        </button>
      </div>

      {isOpen && (
        <div className="ml-2 border-l-2 border-amber-200 pl-4 pt-4 dark:border-amber-800/60">
          {isLoading ? (
            <div className="text-sm text-gray-400 dark:text-gray-500">Cargando…</div>
          ) : (
            <BlockListView
              anchor={PLACEHOLDER_ANCHOR}
              adapter={adapter}
              source={{ items: data?.items, isLoading, isError: false }}
              periodKeyOverride="pending"
              hideAddButton
            />
          )}
        </div>
      )}
    </div>
  )
}
