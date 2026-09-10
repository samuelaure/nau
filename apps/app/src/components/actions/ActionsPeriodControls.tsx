'use client'

import { Layers, CheckSquare, Inbox } from 'lucide-react'
import { cn } from '@9nau/ui/lib/utils'
import { GRANULARITIES } from '@/actions/periods'
import { useActiveWorkspaceId } from '@/core/identity/workspace-store'
import { useNextActions } from '@/hooks/use-agenda-api'
import {
  useActionsPeriodStore,
  resolvePendingSectionState,
  nextPendingSectionState,
} from './actions-period-store'

/**
 * Acciones' own topbar controls — a scale picker (día/semana/mes/
 * trimestre/año) plus two display toggles. Samuel, 2026-09-08: "no tengo
 * forma de navegar entre escalas. Implementa una solución." — before this,
 * the only way to change `ActionsPeriodStream`'s scale was drilling down
 * from a `PeriodBlock` (finer) or clicking a `GroupingColumn` block
 * (coarser); there was no direct way to jump to an arbitrary scale.
 *
 * The two toggles are Samuel's own follow-up, 2026-09-11: "debería haber
 * un toggle show/no-show" for sub-period rollup (a day's action inside a
 * week view, a habit's every occurrence inside a month) — off by default,
 * matching `actions-period-store.ts`'s own `showSubPeriods` default — and
 * "otro toggle para mostrar o no las tareas completadas", on by default
 * (today's implicit behaviour). Both render as icon-only pressed buttons,
 * same visual language `BandejaControls.tsx`'s own grid/list toggle
 * already established for this topbar slot, rather than the scale
 * picker's own labeled-button style — a labeled toggle here would compete
 * for width with five scale buttons already sharing the same bar.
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
  const showSubPeriods = useActionsPeriodStore((s) => s.showSubPeriods)
  const setShowSubPeriods = useActionsPeriodStore((s) => s.setShowSubPeriods)
  const showCompleted = useActionsPeriodStore((s) => s.showCompleted)
  const setShowCompleted = useActionsPeriodStore((s) => s.setShowCompleted)

  return (
    <div className="flex items-center gap-1.5">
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

      <button
        onClick={() => setShowSubPeriods(!showSubPeriods)}
        aria-pressed={showSubPeriods}
        title={showSubPeriods ? 'Ocultar acciones de periodos inferiores' : 'Mostrar acciones de periodos inferiores'}
        className={cn(
          'rounded-md p-1.5 transition-colors',
          showSubPeriods
            ? 'bg-gray-900 text-white dark:bg-gray-100 dark:text-gray-900'
            : 'text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-800',
        )}
      >
        <Layers className="h-4 w-4" />
      </button>

      <button
        onClick={() => setShowCompleted(!showCompleted)}
        aria-pressed={showCompleted}
        title={showCompleted ? 'Ocultar completadas' : 'Mostrar completadas'}
        className={cn(
          'rounded-md p-1.5 transition-colors',
          showCompleted
            ? 'bg-gray-900 text-white dark:bg-gray-100 dark:text-gray-900'
            : 'text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-800',
        )}
      >
        <CheckSquare className="h-4 w-4" />
      </button>

      <InboxToggle />
    </div>
  )
}

/**
 * The topbar's own inbox icon — Samuel, 2026-09-19: "en las opciones de
 * controles del content container topbar agrega un ícono de bandeja con
 * badge counter... cuando el usuario está en otra tab, el tab... muestra
 * su badge counter junto a su nombre de tab como está ahora 'Acciones
 * (3)', pero al abrirla, el badge se quita de allí para mostrarse en el
 * inbox icon." The badge's move OFF the tab label happens in
 * `home/page.tsx` (its own `homeTabs` memo only sets `badgeCount` on
 * 'acciones' while a DIFFERENT tab is active) — this component only
 * renders the icon's own half of that handoff, since it's only ever
 * mounted at all while the Acciones tab IS active (`tabControls`'s own
 * per-tab render in `home/page.tsx`).
 *
 * Drives the exact same `pendingSectionOverride` store field
 * `PendingActionsSection` itself resolves against — `resolvePendingSectionState`/
 * `nextPendingSectionState` (`actions-period-store.ts`, full click-cycle
 * spec in their own comments) are the one shared source of truth for what
 * "next state" means, so this icon and the section's own header (which
 * has its OWN, narrower click behavior — see
 * `nextPendingSectionStateFromHeaderClick`'s own comment for why the two
 * are deliberately different cycles) can never compute two different
 * answers from the same click.
 */
function InboxToggle() {
  const workspaceId = useActiveWorkspaceId()
  const override = useActionsPeriodStore((s) => s.pendingSectionOverride)
  const setOverride = useActionsPeriodStore((s) => s.setPendingSectionOverride)

  const { data } = useNextActions({ workspaceId: workspaceId ?? undefined })
  const count = data?.items.length ?? 0
  const hasItems = count > 0

  const state = resolvePendingSectionState(hasItems, override)

  return (
    <button
      onClick={() => setOverride(nextPendingSectionState(state, hasItems))}
      aria-pressed={state !== 'hidden'}
      // Without items the cycle skips 'collapsed' entirely (nextPendingSectionState's
      // own 2-cycle) — an 'expanded' title of "Retraer" would promise a
      // collapse that never happens next; "Ocultar" (what the click
      // actually does, per the 2-cycle) is the honest label for that case.
      title={
        !hasItems
          ? (state === 'hidden' ? 'Mostrar bandeja de acciones' : 'Ocultar bandeja de acciones')
          : state === 'expanded'
            ? 'Retraer bandeja de acciones'
            : state === 'collapsed'
              ? 'Ocultar bandeja de acciones'
              : 'Mostrar bandeja de acciones'
      }
      className={cn(
        'relative rounded-md p-1.5 transition-colors',
        state !== 'hidden'
          ? 'bg-gray-900 text-white dark:bg-gray-100 dark:text-gray-900'
          : 'text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-800',
      )}
    >
      <Inbox className="h-4 w-4" />
      {count > 0 && (
        <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-semibold text-white">
          {count}
        </span>
      )}
    </button>
  )
}
