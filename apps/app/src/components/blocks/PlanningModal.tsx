'use client'

import * as React from 'react'
import { createPortal } from 'react-dom'
import { X, Loader2 } from 'lucide-react'
import { cn } from '@samuelaure/nau-ui/lib/utils'
import { GRANULARITIES, toKey, type Granularity } from '@/actions/periods'
import { useGetPlanning, useUpsertPlanning, useRemovePlanningByBlockId } from '@/hooks/use-schedule-api'
import { notify } from '@/core/notifications/notifications-store'
import {
  rruleOf,
  modeOf,
  frequencyFromRule,
  FREQUENCY_LABELS,
  FREQUENCY_KINDS,
  type FrequencyValue,
} from './scheduling'

/**
 * El modal global de Planning/Scheduling — `tmp/flows/planning-scheduling-modal.md`,
 * pedido original de Samuel (2026-09-15): "El planning/scheduling modal, que
 * va a ir en el toolbar y va a ofrecer el UI al usuario para configurar el
 * planning de ese bloque... Un mismo modal para definir fecha específica/
 * inicio, recurrencia o no, y esta data junto con el tipo de bloque, define
 * su naturaleza." Y, tras resolver la ambigüedad de cuál ícono de calendario
 * lo abre: "Ambos íconos de calendario deben abrir el mismo modal. Este es
 * un componente 'global' de los elementos programables. No es solo 'Mover
 * a...' sino el modal de configuración completa del planning del bloque."
 *
 * Reemplaza tres de los cuatro botones deshabilitados en `BlockToolbar.tsx`
 * (Recordatorio, Frecuencia, Mover a…) — los tres son facetas de lo mismo
 * (`Planning`: cuándo + si se repite), no tres características separadas.
 * `Etiquetas` queda fuera, es otro dominio. También es lo que abre el
 * `CalendarClock` del cluster derecho de `BlockRow` — ese botón nunca tuvo
 * un proveedor real para su antiguo `onMoveTo?: () => void` (todo caller
 * lo dejaba `undefined`, permanentemente deshabilitado); ahora abre este
 * modal directamente con `item.blockId`, sin necesitar que
 * `BlockListView` enhebre ningún callback. `nau#149` (el navegador
 * jerárquico) sigue siendo una pieza aparte que NO absorbe este modal,
 * decisión ya tomada en la sesión anterior. El `CalendarClock` de la fila
 * del right-click menu (`onMoveToTomorrow`/`onMoveToThisWeek`) es un atajo
 * rápido distinto, no este modal — ambos coexisten sin colisión.
 *
 * Campos: escala (reutiliza `GRANULARITIES`, el mismo selector que
 * `BlockPeriodControls` ya usa para navegar el stream — no se inventa un
 * vocabulario paralelo tipo "hoy/esta semana/este mes" como el
 * `WhenKind` original de `ItemComposer.tsx`, ver `scheduling.ts`'s propio
 * comentario) + una fecha concreta dentro de esa escala + frecuencia
 * (`scheduling.ts`). La estimación de minutos NO vive aquí — ya tiene su
 * propia UI (`EstimateBadge`), duplicarla sería construir un segundo
 * camino para lo mismo.
 *
 * `createPortal` a `document.body` — mismo patrón que el menú de
 * click-derecho de `BlockRow.tsx` (commit `c33616c4`) ya estableció: este
 * modal se abre desde dentro de una fila con `transform` (dnd-kit's
 * `useSortable`), y cualquier `transform` != `none` en un ancestro
 * convierte ese ancestro en containing block de sus descendientes `fixed`
 * — sin portal, el modal quedaría atrapado dentro del stacking context de
 * esa fila en vez de cubrir el viewport completo.
 */
export function PlanningModal({
  blockId,
  onClose,
}: {
  blockId: string
  onClose: () => void
}) {
  const { data: existing, isLoading: isLoadingExisting } = useGetPlanning(blockId)
  const upsertPlanning = useUpsertPlanning()
  const removePlanning = useRemovePlanningByBlockId()

  const [scale, setScale] = React.useState<Granularity>('day')
  const [date, setDate] = React.useState<string>(toKey(new Date()))
  const [frequency, setFrequency] = React.useState<FrequencyValue>({ kind: 'none', n: 3 })
  // Distingue "todavía no llegó la respuesta de useGetPlanning" (no tocar
  // los campos, evita pisar lo que el usuario ya haya empezado a escribir
  // mientras carga) de "ya llegó, prellenar una sola vez" — sin este flag,
  // cada refetch de React Query (ej. tras guardar) volvería a pisar
  // cualquier edición en curso con el valor ya guardado.
  const hasHydratedRef = React.useRef(false)

  React.useEffect(() => {
    if (hasHydratedRef.current) return
    if (isLoadingExisting) return
    hasHydratedRef.current = true
    if (!existing) return
    setScale((existing.scale as Granularity) ?? 'day')
    setDate(toKey(new Date(existing.anchor)))
    setFrequency(frequencyFromRule(existing.recurrence, existing.recurrenceMode))
  }, [existing, isLoadingExisting])

  const busy = upsertPlanning.isPending || removePlanning.isPending

  const save = async () => {
    try {
      const anchor = new Date(`${date}T00:00:00`)
      await upsertPlanning.mutateAsync({
        blockId,
        scale,
        anchor: anchor.toISOString(),
        recurrence: rruleOf(frequency),
        recurrenceMode: modeOf(frequency),
      })
      onClose()
    } catch {
      notify({ tone: 'error', message: 'No se pudo guardar la planificación.' })
    }
  }

  // "Quitar planificación" — el inverso de guardar, para un bloque que YA
  // tiene Planning y se quiere dejar sin programar (vuelve a la bandeja de
  // acciones/referencias correspondiente). Solo tiene sentido ofrecerlo
  // cuando `existing` es real — un bloque sin Planning no tiene nada que
  // quitar.
  const clear = async () => {
    try {
      await removePlanning.mutateAsync(blockId)
      onClose()
    } catch {
      notify({ tone: 'error', message: 'No se pudo quitar la planificación.' })
    }
  }

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 p-4 pt-[10vh]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Planificación"
    >
      <div
        className="w-full max-w-sm rounded-lg bg-white p-4 shadow-xl dark:bg-gray-900"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-gray-900 dark:text-gray-100">Planificación</h2>
          <button
            onClick={onClose}
            aria-label="Cerrar"
            className="rounded-full p-1 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-gray-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {isLoadingExisting ? (
          <div className="flex items-center justify-center py-8 text-gray-400">
            <Loader2 className="h-5 w-5 animate-spin" />
          </div>
        ) : (
          <div className="mt-3 space-y-3">
            <div>
              <div className="mb-1 text-[10px] font-medium uppercase tracking-wide text-gray-400">Escala</div>
              <div className="flex flex-wrap items-center gap-0.5 rounded-md border border-gray-200 p-0.5 dark:border-gray-700">
                {GRANULARITIES.map((g) => (
                  <button
                    key={g.value}
                    onClick={() => setScale(g.value)}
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
            </div>

            <label className="block">
              <div className="mb-1 text-[10px] font-medium uppercase tracking-wide text-gray-400">Fecha</div>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full rounded-md border border-gray-300 bg-transparent px-2 py-1.5 text-sm text-gray-900 dark:border-gray-600 dark:text-gray-100"
              />
            </label>

            <label className="block">
              <div className="mb-1 text-[10px] font-medium uppercase tracking-wide text-gray-400">Frecuencia</div>
              <select
                value={frequency.kind}
                onChange={(e) => setFrequency({ ...frequency, kind: e.target.value as FrequencyValue['kind'] })}
                className="w-full rounded-md border border-gray-300 bg-transparent px-2 py-1.5 text-sm text-gray-900 dark:border-gray-600 dark:text-gray-100"
              >
                {FREQUENCY_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {FREQUENCY_LABELS[k]}
                  </option>
                ))}
              </select>
            </label>

            {(frequency.kind === 'everyNDays' || frequency.kind === 'afterNDays') && (
              <label className="block">
                <div className="mb-1 text-[10px] font-medium uppercase tracking-wide text-gray-400">Días</div>
                <input
                  type="number"
                  min={1}
                  value={frequency.n ?? 3}
                  onChange={(e) => setFrequency({ ...frequency, n: Number(e.target.value) })}
                  className="w-20 rounded-md border border-gray-300 bg-transparent px-2 py-1.5 text-sm text-gray-900 dark:border-gray-600 dark:text-gray-100"
                />
              </label>
            )}

            {frequency.kind === 'afterNDays' && (
              <p className="text-[11px] text-gray-400 dark:text-gray-500">
                Cuenta desde la última vez que lo hiciste. Si lo haces tarde, el siguiente se retrasa con él.
              </p>
            )}

            <div className="mt-4 flex items-center justify-between gap-2">
              {existing ? (
                <button
                  onClick={() => void clear()}
                  disabled={busy}
                  className="rounded-md px-3 py-1.5 text-sm font-medium text-red-600 transition-colors hover:bg-red-50 disabled:opacity-40 dark:text-red-400 dark:hover:bg-red-950/30"
                >
                  Quitar planificación
                </button>
              ) : (
                <span />
              )}
              <div className="flex gap-2">
                <button
                  onClick={onClose}
                  className="rounded-md px-3 py-1.5 text-sm font-medium text-gray-600 transition-colors hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800"
                >
                  Cancelar
                </button>
                <button
                  onClick={() => void save()}
                  disabled={busy}
                  className="flex items-center gap-2 rounded-md bg-gray-900 px-3 py-1.5 text-sm font-medium text-white transition-colors hover:bg-gray-800 disabled:opacity-40 dark:bg-white dark:text-gray-900 dark:hover:bg-gray-100"
                >
                  {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Guardar
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body,
  )
}
