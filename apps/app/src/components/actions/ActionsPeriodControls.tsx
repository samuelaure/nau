'use client'

import { cn } from '@9nau/ui/lib/utils'
import { GRANULARITIES } from '@/actions/periods'
import { useActionsPeriodStore } from './actions-period-store'

/**
 * Acciones' own topbar controls — a scale picker (día/semana/mes/
 * trimestre/año). Samuel, 2026-09-08: "no tengo forma de navegar entre
 * escalas. Implementa una solución." — before this, the only way to
 * change `ActionsPeriodStream`'s scale was drilling down from a
 * `PeriodBlock` (finer) or clicking a `GroupingColumn` block (coarser);
 * there was no direct way to jump to an arbitrary scale.
 *
 * Same pattern `BandejaControls.tsx` already established: a tab's own
 * controls read a small store (`actions-period-store.ts`) and render
 * inside `ContentTopBar`'s already-generic `tabControls` slot
 * (`home/page.tsx`), rather than the stream needing to expose its state
 * as props threaded through the page. `navigate` re-centres on the
 * store's CURRENT `center` — wherever the person had already scrolled/
 * navigated to — not always "today": switching scale mid-browse should
 * keep looking at the same point in time at the new grain, the same way
 * `PeriodBlock`'s own drill-down centres on the specific block clicked
 * rather than resetting to now.
 */
export function ActionsPeriodControls() {
  const scale = useActionsPeriodStore((s) => s.scale)
  const navigate = useActionsPeriodStore((s) => s.navigate)
  const center = useActionsPeriodStore((s) => s.center)

  return (
    <div className="flex items-center gap-0.5 rounded-md border border-gray-200 p-0.5 dark:border-gray-700">
      {GRANULARITIES.map((g) => (
        <button
          key={g.value}
          onClick={() => navigate(center, g.value)}
          aria-pressed={scale === g.value}
          className={cn(
            'rounded px-2 py-1 text-xs font-medium transition-colors',
            scale === g.value
              ? 'bg-gray-900 text-white dark:bg-gray-100 dark:text-gray-900'
              : 'text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-800',
          )}
        >
          {g.label}
        </button>
      ))}
    </div>
  )
}
