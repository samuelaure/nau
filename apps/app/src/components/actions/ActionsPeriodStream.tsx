'use client'

import * as React from 'react'
import { ChevronsUp, ChevronsDown } from 'lucide-react'
import type { ScaleId } from '@nau/time'
import { anchorRun } from '@/core/periods/scroll-window'
import { PeriodBlock } from './PeriodBlock'

/**
 * The vertical stream of `PeriodBlock`s — today, a run of days around now,
 * each independently collapsible, "Cargar más" at either end rather than
 * auto-loading scroll.
 *
 * That button-not-scroll choice is not a stylistic default: the legacy
 * `Dashboard.tsx` this replaces documents that an automatic scroll-to-load
 * already took down the API's rate limiter once in production, measured,
 * not hypothetical. Kept here rather than re-litigated.
 *
 * `scale` is stream-wide state, not per-block — drilling down from a
 * `PeriodBlock` (its `onDrillDown`) switches every block in the stream to
 * the child scale, centred back on that block's own anchor, exactly like
 * the legacy component's drill-down did. This is the top-level container
 * `home/page.tsx`'s Acciones tab mounts; `ActionsListView` stays the leaf
 * — a single period's list — used both here (one per visible period) and
 * standalone wherever only "today's list" is needed.
 */
export function ActionsPeriodStream() {
  const [scale, setScale] = React.useState<ScaleId>('day')
  const [center, setCenter] = React.useState<Date>(new Date())
  const [past, setPast] = React.useState(3)
  const [future, setFuture] = React.useState(1)

  const anchors = React.useMemo(
    () => anchorRun(scale, past, future, center),
    [scale, past, future, center],
  )

  const handleDrillDown = (anchor: Date, childScale: ScaleId) => {
    setScale(childScale)
    setCenter(anchor)
    // Reset the window — a drill-down is a fresh view at the new scale, not
    // a continuation of however far the previous scale's stream had been
    // extended.
    setPast(3)
    setFuture(1)
  }

  return (
    <div className="mx-auto max-w-3xl space-y-3">
      <div className="flex justify-center">
        <button
          onClick={() => setFuture((f) => f + 3)}
          className="flex items-center gap-1 rounded-md px-3 py-1 text-xs text-gray-400 hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-800"
        >
          <ChevronsUp className="h-3.5 w-3.5" />
          Cargar más
        </button>
      </div>

      {anchors.map((anchor) => (
        <PeriodBlock key={`${scale}:${anchor.toISOString()}`} anchor={anchor} scale={scale} onDrillDown={handleDrillDown} />
      ))}

      <div className="flex justify-center">
        <button
          onClick={() => setPast((p) => p + 3)}
          className="flex items-center gap-1 rounded-md px-3 py-1 text-xs text-gray-400 hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-800"
        >
          <ChevronsDown className="h-3.5 w-3.5" />
          Cargar más
        </button>
      </div>
    </div>
  )
}
