/**
 * Traduce entre el vocabulario que una persona usa para describir cuándo
 * algo pasa ("cada 3 días") y el RRULE (RFC 5545) que `UpsertPlanningInput`
 * espera (`FREQ=DAILY;INTERVAL=3`).
 *
 * Reconstruido 2026-09-12 para el modal de Planning/Scheduling
 * (`tmp/flows/planning-scheduling-modal.md`) a partir del original en
 * `apps/app/src/components/agenda/scheduling.ts`, borrado en el commit
 * `3dff2661` (limpieza de `ActionsSection`/`AgendaView`/`HomeCapture`) junto
 * con su único consumidor de entonces (`ItemComposer.tsx`, dentro de
 * `AgendaView`) — el archivo en sí no tenía ningún problema, se fue como
 * efecto colateral del árbol que lo rodeaba, no por un bug. Recuperable
 * completo vía `git show 3dff2661^:apps/app/src/components/agenda/scheduling.ts`.
 *
 * Un cambio real respecto al original: `WhenKind`/`scaleOf` (el vocabulario
 * "hoy/esta semana/este mes/una fecha concreta" de `ItemComposer.tsx`) NO
 * se recupera — desde entonces `ActionsPeriodStream`/`BlockPeriodStream`
 * tienen su propio selector de escala real (`GRANULARITIES`,
 * `@/actions/periods`: día/semana/mes/trimestre/año), y el modal reutiliza
 * ESE selector en vez de reinventar un vocabulario paralelo que solo cubría
 * 4 de las 5 escalas reales y usaba nombres distintos para las mismas ideas
 * ("esta semana" vs. "semana"). La frecuencia, en cambio, sí es vocabulario
 * propio sin equivalente ya construido — se recupera tal cual.
 */

export type FrequencyKind = 'none' | 'daily' | 'weekdays' | 'weekly' | 'monthly' | 'everyNDays' | 'afterNDays'

export interface FrequencyValue {
  kind: FrequencyKind
  /** Solo relevante para 'everyNDays'/'afterNDays' — cuántos días. */
  n?: number
}

export function rruleOf(frequency: FrequencyValue): string | null {
  const n = Math.max(1, Math.round(frequency.n ?? 1))
  switch (frequency.kind) {
    case 'daily':
      return 'FREQ=DAILY'
    case 'weekdays':
      return 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR'
    case 'weekly':
      return 'FREQ=WEEKLY'
    case 'monthly':
      return 'FREQ=MONTHLY'
    case 'everyNDays':
    case 'afterNDays':
      return `FREQ=DAILY;INTERVAL=${n}`
    case 'none':
    default:
      return null
  }
}

export function modeOf(frequency: FrequencyValue): 'FIXED' | 'AFTER_COMPLETION' {
  return frequency.kind === 'afterNDays' ? 'AFTER_COMPLETION' : 'FIXED'
}

/**
 * Lee una regla guardada de vuelta al vocabulario de UI — necesario para
 * que el modal, al abrirse sobre un bloque ya planificado, muestre la
 * frecuencia correcta seleccionada, no "Sin frecuencia". `mode` decide
 * entre 'everyNDays'/'afterNDays' cuando la regla trae un INTERVAL — ambos
 * producen el mismo RRULE (`FREQ=DAILY;INTERVAL=N`), la única diferencia
 * real vive en `recurrenceMode` (`FIXED` vs `AFTER_COMPLETION`), no en el
 * RRULE en sí — por eso `mode` es un parámetro aparte, no algo que se
 * pueda derivar solo del string.
 */
export function frequencyFromRule(rrule: string | null | undefined, mode: 'FIXED' | 'AFTER_COMPLETION' = 'FIXED'): FrequencyValue {
  if (!rrule) return { kind: 'none' }
  const rule = rrule.replace(/^RRULE:/i, '').toUpperCase()
  const interval = /INTERVAL=(\d+)/.exec(rule)
  if (interval) {
    const n = Number(interval[1])
    return { kind: mode === 'AFTER_COMPLETION' ? 'afterNDays' : 'everyNDays', n }
  }
  if (rule.includes('BYDAY=MO,TU,WE,TH,FR')) return { kind: 'weekdays' }
  if (rule.includes('FREQ=WEEKLY')) return { kind: 'weekly' }
  if (rule.includes('FREQ=MONTHLY')) return { kind: 'monthly' }
  if (rule.includes('FREQ=DAILY')) return { kind: 'daily' }
  return { kind: 'none' }
}

export const FREQUENCY_LABELS: Record<FrequencyKind, string> = {
  none: 'Sin frecuencia',
  daily: 'Cada día',
  weekdays: 'De lunes a viernes',
  weekly: 'Cada semana',
  monthly: 'Cada mes',
  everyNDays: 'Cada N días',
  afterNDays: 'N días después de hacerlo',
}

/** Orden de presentación en el `<select>` del modal — `'none'` primero, el resto en el mismo orden que `ItemComposer.tsx` ya usaba. */
export const FREQUENCY_KINDS: FrequencyKind[] = [
  'none',
  'daily',
  'weekdays',
  'weekly',
  'monthly',
  'everyNDays',
  'afterNDays',
]
