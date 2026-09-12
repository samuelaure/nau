import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiClient } from '@/lib/api-client'
import type { ScaleId, SystemId } from '@nau/time'

export type RecurrenceMode = 'FIXED' | 'AFTER_COMPLETION'

export interface UpsertPlanningInput {
  blockId: string
  /** Defaults to the workspace's own system server-side when omitted. */
  system?: SystemId
  scale: ScaleId
  /** Canonical instant identifying the period — see `ResolvedPeriod.anchor`. */
  anchor: string
  /** RFC 5545 rule (Gregorian), or whatever the system's own dialect is. Null for a one-off. */
  recurrence?: string | null
  recurrenceTimezone?: string | null
  recurrenceMode?: RecurrenceMode
  recurrenceUntil?: string | null
}

/**
 * The `Planning` row itself, as Prisma stores it (`apps/api/prisma/schema.prisma`)
 * — the raw shape `GET /time/planning/:blockId` returns. Deliberately NOT
 * the same type as `UpsertPlanningInput`: this one carries `id`/`from`/`to`/
 * `createdAt`/`updatedAt` (server-derived, never sent back), and dates come
 * back as ISO strings over the wire, same as every other API response in
 * this app — `UpsertPlanningInput`'s `anchor` field is also already a
 * string for the same reason.
 */
export interface Planning {
  id: string
  blockId: string
  system: string
  scale: string
  anchor: string
  from: string
  to: string
  recurrence: string | null
  recurrenceTimezone: string | null
  recurrenceMode: RecurrenceMode
  recurrenceUntil: string | null
  createdAt: string
  updatedAt: string
}

/**
 * Places a block in a period, or moves it to another.
 *
 * `POST /schedule` — this hook's previous target — was confirmed dead in
 * production before this migration (measured: 404, independent of any
 * deploy; see nau#58, nau#93). This is not a rename of working code, it is
 * the fix: `POST /time/planning` is the real endpoint
 * (`apps/api/src/time/time.controller.ts`), against the `Planning` model that
 * replaced the pre-Time `Schedule`.
 *
 * This is the only thing that makes a block appear on the agenda. Before it,
 * an item exists but is due nowhere.
 */
export const useUpsertPlanning = () => {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: UpsertPlanningInput) => apiClient.post('/time/planning', input),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['agenda'] })
      queryClient.invalidateQueries({ queryKey: ['blocks'] })
      queryClient.invalidateQueries({ queryKey: ['time'] })
    },
  })
}

export const useRemovePlanning = () => {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (planningId: string) => apiClient.delete(`/time/planning/${planningId}`),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['agenda'] })
      queryClient.invalidateQueries({ queryKey: ['blocks'] })
      queryClient.invalidateQueries({ queryKey: ['time'] })
    },
  })
}

/**
 * Same delete, keyed by `blockId` — `DELETE /time/planning/by-block/:blockId`
 * (time.controller.ts's own comment on why this is a separate route, not
 * `planning/:id` reused). Built for the "drag a planned row back to the
 * pendientes/bandeja section" gesture (Samuel, 2026-09-18: "la bandeja es un
 * target... lo devuelvo a la bandeja") — `BlockListItem` never carries a
 * `Planning` row's own id, only `blockId`, so `useRemovePlanning` above
 * isn't reachable from that drop handler without an extra round trip this
 * hook exists to avoid.
 */
export const useRemovePlanningByBlockId = () => {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (blockId: string) => apiClient.delete(`/time/planning/by-block/${blockId}`),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['agenda'] })
      queryClient.invalidateQueries({ queryKey: ['blocks'] })
      queryClient.invalidateQueries({ queryKey: ['time'] })
    },
  })
}

/**
 * Reads a block's own `Planning`, if it has one — `GET /time/planning/:blockId`.
 * Built for the Planning/Scheduling modal (`tmp/flows/planning-scheduling-modal.md`):
 * opening the modal on an ALREADY-planned block needs to pre-fill the real
 * scale/anchor/recurrence it already has, not reset to blank defaults — a
 * modal that silently discarded an existing recurrence the moment it opened
 * would be a real data-loss bug, not a cosmetic one.
 *
 * `findOne` (`planning.service.ts`) returns `null`, never a 404, when the
 * block has no `Planning` yet — the common case for a fresh action/note
 * that's never been scheduled. `enabled` gates the query on `blockId` being
 * non-empty so the modal can call this hook unconditionally (rules of
 * hooks) even before it knows which block it's open for.
 */
export const useGetPlanning = (blockId: string | null) =>
  useQuery<Planning | null>({
    queryKey: ['time', 'planning', blockId],
    queryFn: () => apiClient.get(`/time/planning/${blockId}`),
    enabled: Boolean(blockId),
  })
