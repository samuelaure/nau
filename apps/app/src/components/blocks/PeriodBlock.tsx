'use client'

import * as React from 'react'
import { useDroppable } from '@dnd-kit/core'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { cn } from '@samuelaure/nau-ui/lib/utils'
import { usePeriodAt, type ResolvedPeriod } from '@/core/periods/use-periods'
import { useActiveWorkspaceId } from '@/core/identity/workspace-store'
import { stepDate } from '@/core/periods/scroll-window'
import type { ScaleId } from '@nau/time'
import { subGranularity, toKey } from '@/actions/periods'
import { BlockListView } from './BlockListView'
import { periodRowId, useBlockDrag } from './block-drag-context'
import { useBlockPeriodStore } from '@/components/blocks/block-period-store'
import type { BlockAdapter } from './block-adapter'

/**
 * One period, collapsible, holding whatever this period owns — generalized
 * 2026-09-16 from Actions' own `PeriodBlock.tsx` (git history has the full
 * pre-generalization file, including the "Not in core/ yet" rationale that
 * this move now resolves: the file's own comment said promoting it to a
 * shared `core/period-view/` would be mechanical "once Journal/References
 * exist" — References now does, via its own `BlockAdapter`, so this is that
 * promotion, not a new design). Only change from the original: renders
 * `BlockListView` (hydrated by whichever `adapter` the caller passed down
 * from `BlockPeriodStream`) instead of `ActionsListView` directly.
 */
export function PeriodBlock({
  anchor,
  scale,
  onDrillDown,
  adapter,
}: {
  anchor: Date
  scale: ScaleId
  /** Switches the whole stream to this period's own scale — the legacy
   * component's drill-down, not further in-place nesting. */
  onDrillDown?: (anchor: Date, scale: ScaleId) => void
  adapter: BlockAdapter
}) {
  const workspaceId = useActiveWorkspaceId()
  const { data } = usePeriodAt({
    scale,
    at: anchor.toISOString(),
    workspaceId: workspaceId ?? null,
  })
  const period = data?.period ?? null
  const current = period ? isWithin(period.from, period.to, new Date()) : false

  // Same query BlockListView itself issues once open (React Query
  // dedupes/caches by key, so this never doubles the request) — needed here
  // too so the CLOSED header can already read as empty before the person
  // opens it. Samuel, 2026-09-17: "los periodos que no tienen entradas...
  // deberían ser visualmente identificados como tal (más
  // opacidad/opaco)" — applies to both Actions and References equally,
  // which is exactly why this lives in the generic PeriodBlock rather than
  // being duplicated per domain.
  const streamShowsSubPeriods = useBlockPeriodStore((s) => s.showSubPeriods)
  const { items } = adapter.usePeriod({
    date: toKey(anchor),
    scale,
    workspaceId: workspaceId ?? undefined,
    includeSubPeriods: streamShowsSubPeriods,
  })
  const isEmpty = (items?.length ?? 0) === 0

  const periodKey = `${scale}:${toKey(anchor)}`
  const drag = useBlockDrag()
  const { setNodeRef: setHeaderRef, isOver } = useDroppable({ id: periodRowId(periodKey) })

  const [isOpen, setIsOpen] = React.useState(false)
  const [showSubPeriods, setShowSubPeriods] = React.useState(false)
  const openedForCurrent = React.useRef(false)
  React.useEffect(() => {
    if (current && !openedForCurrent.current) {
      openedForCurrent.current = true
      setIsOpen(true)
    }
  }, [current])

  if (!period) return null

  const sub = subGranularity(scale)

  return (
    <div>
      <div
        ref={setHeaderRef}
        data-period-drop-id={periodRowId(periodKey)}
        className={cn(
          'flex w-full items-center gap-2 rounded-md transition-colors',
          current
            ? 'bg-emerald-50 ring-1 ring-emerald-300 dark:bg-emerald-900/20 dark:ring-emerald-700'
            : 'bg-gray-100 dark:bg-gray-800',
          isOver && 'bg-emerald-50 ring-2 ring-emerald-400 dark:bg-emerald-950/30 dark:ring-emerald-600',
          // An empty period reads as inactive/disabled — Samuel,
          // 2026-09-17. Never dimmed while it's "today" (current) or being
          // dragged onto (isOver): both are real signals a person needs to
          // see clearly regardless of whether the period happens to be
          // empty right now — dimming would fight the very highlight
          // meant to draw the eye there.
          isEmpty && !current && !isOver && 'opacity-50',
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
          <BlockListView anchor={anchor} scale={scale} adapter={adapter} />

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
                  <SubPeriods parentFrom={period.from} parentTo={period.to} scale={sub} adapter={adapter} />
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
 * día de la semana en el nombre del periodo."
 */
function periodLabel(period: ResolvedPeriod, scale: ScaleId): string {
  const base = period.title ? `${period.name} · ${period.title}` : period.name
  if (scale !== 'day') return base
  const weekday = new Date(period.from).toLocaleDateString('es-ES', { weekday: 'long' })
  return `${weekday}, ${base}`
}

/** The one level of sub-periods a parent block can show in place. */
function SubPeriods({
  parentFrom,
  parentTo,
  scale,
  adapter,
}: {
  parentFrom: string
  parentTo: string | null
  scale: ScaleId
  adapter: BlockAdapter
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
        <PeriodBlock key={a.toISOString()} anchor={a} scale={scale} adapter={adapter} />
      ))}
    </>
  )
}
