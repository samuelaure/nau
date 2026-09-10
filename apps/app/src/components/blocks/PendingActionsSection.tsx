'use client'

import * as React from 'react'
import { useDroppable } from '@dnd-kit/core'
import { ChevronDown, ChevronRight, Inbox } from 'lucide-react'
import { cn } from '@9nau/ui/lib/utils'
import { useActiveWorkspaceId } from '@/core/identity/workspace-store'
import { useActionsPeriodStore, resolvePendingSectionState, nextPendingSectionStateFromHeaderClick } from '@/components/actions/actions-period-store'
import { BlockListView } from './BlockListView'
import { pendingRowId } from './block-drag-context'
import type { BlockAdapter } from './block-adapter'

/**
 * "Bandeja de acciones" (renamed from "Pendientes por procesar", Samuel,
 * 2026-09-19) — every item ordered into Actions (GTD) but never yet given
 * a `Planning`. Samuel, 2026-09-18: "las capturas que muevo a un type
 * específico deben ir a la bandeja de ese type, sin embargo, no existe
 * ningún lugar/vista para consultar esa bandeja" — `AgendaService.nextActions`
 * already existed server-side ("GTD's next actions"), but confirmed by
 * grep, nothing in `apps/app` ever called it, so these items were
 * genuinely invisible anywhere in the UI once ordered.
 *
 * Three-way state (`resolvePendingSectionState`/`nextPendingSectionState`,
 * `actions-period-store.ts` — see those functions' own comments for the
 * full click-cycle spec): `'expanded'`/`'collapsed'`/`'hidden'`, resolved
 * from the store's own `pendingSectionOverride` (today's explicit choice,
 * if any) falling back to item-count ("hay items -> expandida, no hay ->
 * oculta"). The topbar's own inbox icon (`InboxToggle`,
 * `ActionsPeriodControls.tsx`) drives the SAME resolver against the SAME
 * store, so clicking either one moves the section through the identical
 * cycle — there is no second, independent toggle here now; this component
 * only READS the resolved state to decide what to render, it never
 * computes its own.
 *
 * Sits above the period stream in `BlockPeriodStream` — a real drop
 * target (`pendingRowId()`) using the same `period:`/`group:`-style
 * prefix convention `isPlainDropTarget` already recognizes, so:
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
  const override = useActionsPeriodStore((s) => s.pendingSectionOverride)
  const setOverride = useActionsPeriodStore((s) => s.setPendingSectionOverride)

  // Samuel, 2026-09-20: "no es Actions-only... Actions, References,
  // Journal y Finance lo usarán de la misma forma" — this used to call
  // `useNextActions` directly (Actions' own hook, unfiltered by kind),
  // which is exactly the piece that stayed hardcoded to Actions while
  // `BlockListView`/`Planning` already generalized around it. Each
  // adapter's own `usePending` wraps that same query and filters to its
  // own kind (`useActionsAdapter`/`useReferencesAdapter`'s own comments on
  // `usePending` have the full reasoning) — this component now only reads
  // whichever domain's adapter it was given, same as every other method here.
  const { items, isLoading } = adapter.usePending?.({ workspaceId: workspaceId ?? undefined }) ?? {
    items: undefined,
    isLoading: false,
  }
  const count = items?.length ?? 0
  const hasItems = count > 0

  const state = resolvePendingSectionState(hasItems, override)

  const { setNodeRef: setHeaderRef, isOver } = useDroppable({ id: pendingRowId() })

  // `'hidden'` renders nothing at all — not even the header — per Samuel's
  // own spec: "si no tiene items, está oculta por default," and the same
  // word ("oculta") for the explicit third click-cycle state when there
  // ARE items. This is the one real behavior change from the old
  // always-render-the-header design: the section can now fully disappear,
  // which is exactly why the topbar's own inbox icon (InboxToggle) exists
  // — once this is hidden, the header itself is no longer a discoverable
  // way back in.
  if (state === 'hidden') return null

  return (
    <div className="mb-3">
      <div
        ref={setHeaderRef}
        data-period-drop-id={pendingRowId()}
        className={cn(
          'flex w-full items-center gap-2 rounded-md border border-dashed transition-colors',
          'border-amber-300 bg-amber-50/60 dark:border-amber-700/60 dark:bg-amber-900/10',
          isOver && 'border-emerald-400 bg-emerald-50 ring-2 ring-emerald-400 dark:border-emerald-600 dark:bg-emerald-950/30',
          !hasItems && !isOver && 'opacity-60',
        )}
      >
        {/* Click cycles expanded<->collapsed only — never hides. Samuel,
            2026-09-19: "comportamiento normal esperado de una sección
            toggleable." Hiding is the topbar's own InboxToggle
            (ActionsPeriodControls.tsx) — the one control that reaches
            'hidden', since once hidden this header no longer renders at
            all to click on. */}
        <button
          onClick={() => setOverride(nextPendingSectionStateFromHeaderClick(state))}
          className="flex flex-1 items-center gap-2 p-2 text-left"
        >
          <ChevronDown
            className={cn('h-5 w-5 shrink-0 text-amber-600 transition-transform dark:text-amber-500', state === 'expanded' ? 'rotate-180' : '-rotate-90')}
          />
          <Inbox className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-500" />
          <span className="text-sm font-bold text-amber-800 dark:text-amber-300">
            {adapter.pendingLabel}
          </span>
          {count > 0 && (
            <span className="rounded-full bg-amber-200 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-800/60 dark:text-amber-200">
              {count}
            </span>
          )}
        </button>
      </div>

      {state === 'expanded' && (
        <div className="ml-2 border-l-2 border-amber-200 pl-4 pt-4 dark:border-amber-800/60">
          {isLoading ? (
            <div className="text-sm text-gray-400 dark:text-gray-500">Cargando…</div>
          ) : (
            <BlockListView
              anchor={PLACEHOLDER_ANCHOR}
              adapter={adapter}
              source={{ items, isLoading, isError: false }}
              periodKeyOverride="pending"
              hideAddButton
            />
          )}
        </div>
      )}
    </div>
  )
}
