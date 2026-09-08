'use client'

import * as React from 'react'
import { useDroppable } from '@dnd-kit/core'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { cn } from '@9nau/ui/lib/utils'
import { usePeriodAt, type ResolvedPeriod } from '@/core/periods/use-periods'
import { useActiveWorkspaceId } from '@/core/identity/workspace-store'
import { stepDate } from '@/core/periods/scroll-window'
import type { ScaleId } from '@nau/time'
import { subGranularity, toKey } from '@/actions/periods'
import { ActionsListView } from './ActionsListView'
import { periodRowId, useActionsDrag } from './actions-drag-context'

/**
 * One period, collapsible, holding whatever this period owns.
 *
 * Rebuilt from the legacy `dashboard/PeriodBlock.tsx` (quarantined, still
 * serving the old "ActionsSection" tab) — same interaction shape (open/
 * closed per block, one level of sub-periods in place, a separate
 * drill-down that switches the whole stream's scale instead of nesting
 * further), but scoped to Actions only. Samuel's direction (2026-09-06):
 * build each tab against its own item type first — Journal, References and
 * the combined "what is owed / what was lived / what was captured" view
 * from the legacy component are deferred until each of those has its own
 * finished list component to slot in here, the same way Actions' did.
 *
 * Not in `core/` yet, on purpose: `core/` never names a domain module
 * (boundaries.spec.ts), and this file names Actions' own `ActionsListView`
 * directly. Promoting it to a genuinely shared `core/period-view/` is
 * mechanical once Journal/References exist — swap the hardcoded child for
 * a `renderContent` slot — but doing that now, with only one real
 * consumer, would be designing an abstraction against a guess.
 */
export function PeriodBlock({
  anchor,
  scale,
  onDrillDown,
}: {
  anchor: Date
  scale: ScaleId
  /** Switches the whole stream to this period's own scale — the legacy
   * component's drill-down, not further in-place nesting. See its own
   * comment on why: "toggles inside toggles inside a scroll stop being
   * readable at about the third." */
  onDrillDown?: (anchor: Date, scale: ScaleId) => void
}) {
  const workspaceId = useActiveWorkspaceId()
  const { data } = usePeriodAt({
    scale,
    at: anchor.toISOString(),
    workspaceId: workspaceId ?? null,
  })
  const period = data?.period ?? null
  const current = period ? isWithin(period.from, period.to, new Date()) : false

  // Same key shape ActionsListView derives internally (`${scale}:${dateKey}`)
  // — must match exactly, since this is how a dropped-onto header and the
  // ActionsDragContext-registered list underneath it (when open) are
  // recognized as the same period rather than two different ones.
  const periodKey = `${scale}:${toKey(anchor)}`
  const drag = useActionsDrag()
  // The header itself is always a drop target — Samuel, 2026-09-07: "los
  // bloques toggle de otros periodos deben ser drag-into targets también"
  // — regardless of whether this block happens to be open. `useDroppable`,
  // not `useSortable`: a header is never itself draggable, only a place to
  // drop onto, so there is no `id` collision risk with any row even though
  // both live in the same DndContext (`periodRowId` prefixes with
  // `period:`, which no `blockId@occurrenceAt` row id can ever equal).
  const { setNodeRef: setHeaderRef, isOver } = useDroppable({ id: periodRowId(periodKey) })

  // NOT `useState(current)` — tried first, and wrong. `usePeriodAt` resolves
  // asynchronously, so the very first render (before any network response)
  // always has `period === null` and therefore `current === false`;
  // `useState`'s initializer only ever runs once, on that first render, so
  // "today"'s block latched permanently closed the moment the real period
  // arrived a tick later and `current` flipped to `true` — confirmed live
  // (Playwright): today's block rendered collapsed on first paint, same as
  // every other day, with no visual distinction beyond its own highlight
  // ring. This effect corrects `isOpen` once, the first time `current`
  // actually becomes known-true, and never fights a later manual toggle:
  // it only fires again if `current` itself changes value (a day rolling
  // over at midnight while the block stays mounted, say), not on every
  // render.
  const [isOpen, setIsOpen] = React.useState(false)
  const [showSubPeriods, setShowSubPeriods] = React.useState(false)
  const openedForCurrent = React.useRef(false)
  React.useEffect(() => {
    if (current && !openedForCurrent.current) {
      openedForCurrent.current = true
      setIsOpen(true)
    }
  }, [current])

  // A period not yet resolved (still loading, or Time genuinely has none —
  // e.g. an anchor with no period at this scale/system) renders nothing
  // rather than a skeleton for a block whose header we can't label yet.
  // `usePeriodAt`'s own query key already scopes the loading state per
  // anchor, so this only ever blanks the one block still resolving.
  if (!period) return null

  const sub = subGranularity(scale)

  return (
    <div>
      <div
        ref={setHeaderRef}
        // Read by ActionsPeriodStream's onDragStart to snapshot this
        // header's own original rect — same purpose as ActionRow's
        // `data-action-row-id`, and prefixed with `period:` for the same
        // reason `periodRowId` exists: this id space can never collide
        // with a row's `blockId@occurrenceAt`.
        data-period-drop-id={periodRowId(periodKey)}
        className={cn(
          'flex w-full items-center gap-2 rounded-md transition-colors',
          current
            ? 'bg-emerald-50 ring-1 ring-emerald-300 dark:bg-emerald-900/20 dark:ring-emerald-700'
            : 'bg-gray-100 dark:bg-gray-800',
          // Same visual language as ActionRow's own 'on' band (the row
          // being dragged into) — a header being hovered during a drag
          // reads exactly like a row does, so the two states of "drop
          // here to place this in this period" look consistent whether the
          // block happens to be open or closed.
          isOver && 'bg-emerald-50 ring-2 ring-emerald-400 dark:bg-emerald-950/30 dark:ring-emerald-600',
        )}
      >
        <button onClick={() => setIsOpen((v) => !v)} className="flex flex-1 items-center gap-2 p-2 text-left">
          <ChevronDown
            className={cn('h-5 w-5 shrink-0 text-gray-500 transition-transform', isOpen ? 'rotate-180' : '-rotate-90')}
          />
          <span
            className={cn(
              'text-sm font-bold capitalize',
              current ? 'text-emerald-800 dark:text-emerald-200' : 'text-gray-600 dark:text-gray-300',
            )}
          >
            {periodLabel(period, scale)}
          </span>
        </button>

        {onDrillDown && sub && (
          <button
            onClick={() => onDrillDown(anchor, sub)}
            title={`Ver por ${sub === 'day' ? 'días' : sub}`}
            className="mr-2 rounded-md p-1 text-gray-400 transition-colors hover:bg-white/60 hover:text-gray-700 dark:hover:bg-gray-700"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        )}
      </div>

      {isOpen && (
        <div className="ml-2 border-l-2 pl-4 pt-4">
          <ActionsListView anchor={anchor} scale={scale} />

          {/* One level in place — see the file comment for why going
              deeper switches the stream's scale (onDrillDown) instead of
              nesting further sub-period toggles here. */}
          {sub && (
            <div className="mt-4">
              <button
                onClick={() => setShowSubPeriods((v) => !v)}
                className="flex items-center gap-1 rounded-md px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-gray-400 hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-800"
              >
                {showSubPeriods ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                {sub === 'day' ? 'Días' : sub === 'month' ? 'Meses' : sub}
              </button>
              {showSubPeriods && (
                <div className="mt-2 space-y-3 pl-2">
                  <SubPeriods parentFrom={period.from} parentTo={period.to} scale={sub} />
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/** Whether `now` falls inside a period's own resolved span. `to: null` (an open-ended period) is always current from its `from` onward. */
function isWithin(from: string, to: string | null, now: Date): boolean {
  const start = new Date(from)
  if (now < start) return false
  return to === null || now <= new Date(to)
}

/**
 * The header's own visible label — Samuel, 2026-09-08: "Quiero agregar el
 * día de la semana en el nombre del periodo." Prefixed onto `period.name`
 * rather than replacing it, and only at `scale === 'day'` — a week or
 * month block has no single weekday to name (`period.name` there already
 * reads "semana del..."/"septiembre de...", and prepending a weekday to
 * either would be a false claim). Derived from `period.from` — the
 * server's own RESOLVED span, not the `anchor` prop this component
 * received — because `from` is the actual verified instant the period
 * occupies; `anchor` is only the instant used to ASK for it, and for an
 * open-ended or edge-case period the two need not coincide.
 *
 * `es-ES`, matching every other weekday/date label already in this
 * codebase (JournalView.tsx's own `toLocaleDateString('es-ES', {weekday:
 * 'long', ...})` is the precedent) rather than inventing a new locale
 * convention here.
 */
function periodLabel(period: ResolvedPeriod, scale: ScaleId): string {
  const base = period.title ? `${period.name} · ${period.title}` : period.name
  if (scale !== 'day') return base
  const weekday = new Date(period.from).toLocaleDateString('es-ES', { weekday: 'long' })
  return `${weekday}, ${base}`
}

/**
 * The one level of sub-periods a parent block can show in place.
 *
 * Walks the parent's own resolved span at the child scale, using the same
 * client-side stepping `scroll-window.ts` already provides — no separate
 * "list periods in a range" request; each `PeriodBlock` below still
 * resolves its own period from the server (`usePeriodAt`), same as any
 * other block in the stream. Kept intentionally dumb about how many
 * sub-periods that produces: a Gregorian week inside a month is at most 5,
 * a day inside a month at most 31 — both cheap to resolve individually at
 * today's scale, revisit if a future scale makes that untrue.
 */
function SubPeriods({
  parentFrom,
  parentTo,
  scale,
}: {
  parentFrom: string
  parentTo: string | null
  scale: ScaleId
}) {
  const anchors = React.useMemo(() => {
    if (!parentTo) return [new Date(parentFrom)]
    const out: Date[] = []
    let cursor = new Date(parentFrom)
    const end = new Date(parentTo)
    let guard = 0
    while (cursor < end && guard < 64) {
      out.push(new Date(cursor))
      cursor = stepDate(cursor, scale, 1)
      guard += 1
    }
    return out
  }, [parentFrom, parentTo, scale])

  return (
    <>
      {anchors.map((a) => (
        <PeriodBlock key={a.toISOString()} anchor={a} scale={scale} />
      ))}
    </>
  )
}
