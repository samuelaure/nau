import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiClient } from '@/lib/api-client'
import type { Granularity } from '@/actions/periods'

/**
 * The rhythm vocabulary (`daily`/`weekly`/`monthly`) and the scale vocabulary
 * (`day`/`week`/`month`) used to coexist on either side of the wire, translated
 * back and forth for no reason — `apps/api/src/agenda/agenda.controller.ts`'s
 * own comment on `SCALES` says so. The server now speaks scale only; this type
 * is `Granularity`, kept as its own name here because "the grain an agenda
 * view is drawn at" is what every caller in this file actually means, and
 * spelling out `Granularity` at each use site would say less, not more.
 */
export type AgendaPeriod = Granularity

export interface AgendaItem {
  blockId: string
  type: string
  title: string
  /** The instant the schedule predicted. Completion is recorded against this. */
  occurrenceAt: string
  effectiveAt: string
  moved: boolean
  /** Which period to draw the row under. Differs from effectiveAt only when carried. */
  shownAt: string
  /** The calendar day it belongs to, in the workspace's zone. Computed server-side. */
  day: string
  /** Due at some point inside the period rather than at a moment in it. */
  spansPeriod: boolean
  recurring: boolean
  /** Derived from having a recurrence. There is no stored habit type. */
  isHabit: boolean
  /** An estimate rather than a commitment. Only anchored schedules produce these. */
  projected: boolean
  done: boolean
  /** Real tick instant, or null if not done — see agenda.service.ts's own field comment. Actions' completed-items grouping default-sorts by this, most recent first. */
  completedAt: string | null
  sortOrder: number
  estimateMinutes: number | null
  priority: string | null
  /** Where it hangs in the tree. Null for a root item of its day. */
  parentId: string | null
  /** Set when shown outside the period it was planned for; carries the original date. */
  carriedFrom: string | null
  /** Periods elapsed since it was planned. Time passing, not a decision. */
  carriedPeriods: number
  /** Times it was moved by hand. A decision, counted separately. */
  rescheduledCount: number
  /** How far past due, as a multiple of the schedule's own interval. */
  overdue: number
  /**
   * The scale this block was actually planned at — `'day'` for a daily habit
   * or a one-off action, even inside a coarser view (a week, a month). A row
   * whose `ownScale` differs from the view's own scale is a rolled-up
   * sub-period item, only present at all when `includeSubPeriods` was passed
   * to `useAgenda`/`useAgendaRange` — see those hooks' own comments.
   */
  ownScale: AgendaPeriod
  /**
   * How many real occurrences this one row stands in for. Always 1 except a
   * recurring block (a habit) collapsed under `includeSubPeriods: false` at
   * a coarser scale than its own — Samuel, 2026-09-11: "prefiero... solo
   * mostrarlo una vez con un conteo de ocurrencias en ese periodo."
   */
  occurrenceCount: number
}

export interface Agenda {
  scale: AgendaPeriod
  label: string
  start: string
  end: string
  timezone: string
  items: AgendaItem[]
  /** Minutes still to do. Finished work does not make a day look busier. */
  plannedMinutes: number
  unestimatedCount: number
  carriedCount: number
}

export const useAgenda = (params: {
  date: string
  scale: AgendaPeriod
  workspaceId?: string
  /**
   * Omitted rather than defaulted to 'gregorian' here — the server already
   * defaults to the workspace's system when this is absent
   * (agenda.service.ts's `params.system ?? gregorian.id`), so hardcoding it
   * client-side would just be a second place that default could drift from
   * the first. Only worth passing once a view actually lets someone choose
   * a non-default system — nothing does yet, since Gregorian is the only
   * one implemented (tmp/blueprint-time.md §9-10).
   */
  system?: string
  /**
   * Whether a finer-grained planning (a day inside a week view, a daily
   * habit inside a month view) should be included at all — Samuel,
   * 2026-09-11: "eso no debería ser así, al menos no de forma
   * predeterminada." Omitted or `false` matches the server's own default
   * (`OccurrencesService.ViewQuery.includeSubPeriods`); only the literal
   * `true` opts in, driven by ActionsPeriodControls' own toggle.
   */
  includeSubPeriods?: boolean
}) =>
  useQuery<Agenda, Error>({
    queryKey: ['agenda', params],
    queryFn: () => {
      const search = new URLSearchParams({ date: params.date, scale: params.scale })
      if (params.workspaceId) search.append('workspaceId', params.workspaceId)
      if (params.system) search.append('system', params.system)
      if (params.includeSubPeriods) search.append('includeSubPeriods', 'true')
      return apiClient.get(`/agenda?${search.toString()}`)
    },
    // `workspaceId: undefined` is "All workspaces" — a real, valid selection
    // (see workspace-store.ts), not a not-yet-loaded value. Gating the query
    // on it being truthy meant the agenda silently never fetched at all
    // whenever no workspace had been explicitly picked, always rendering
    // "Nada planificado" regardless of what existed. `date`/`scale` are
    // always present, so there is nothing left to wait for.
  })

/**
 * Everything ordered into Actions but never yet planned — `GET /agenda/next`,
 * `AgendaService.nextActions`'s own doc comment for why this is a real,
 * intentional list, not a defect. Built 2026-09-18 as the frontend half of a
 * gap Samuel found: the endpoint already existed, but confirmed by grep,
 * nothing in `apps/app` ever called it, so an ordered-but-unplanned item was
 * genuinely invisible anywhere in the UI.
 *
 * Returns the exact `AgendaItem[]` shape `useAgenda` does (the backend
 * widened `nextActions`'s own response for this reason) — these rows render
 * through the SAME `BlockRow`/drag machinery every planned row already
 * uses, via the References/Actions adapters, rather than a second bespoke
 * list.
 *
 * `queryKey: ['agenda', 'next', ...]` — shares the `'agenda'` prefix with
 * `useAgenda`'s own key on purpose: `useUpsertPlanning`/
 * `useRemovePlanningByBlockId` both invalidate `queryKey: ['agenda']`
 * (prefix match), so planning or un-planning an item here refetches this
 * list too, without a second invalidation call anywhere needing to know
 * this hook exists.
 */
export const useNextActions = (params: { workspaceId?: string }) =>
  useQuery<{ items: AgendaItem[] }, Error>({
    queryKey: ['agenda', 'next', params.workspaceId],
    queryFn: () => {
      const search = new URLSearchParams()
      if (params.workspaceId) search.append('workspaceId', params.workspaceId)
      const qs = search.toString()
      return apiClient.get(`/agenda/next${qs ? `?${qs}` : ''}`)
    },
  })

/**
 * Ticks one occurrence.
 *
 * Optimistic, because a checklist that waits for a round trip before the tick
 * appears feels broken — and the write is small enough that a rollback is cheap.
 */
export const useSetCompletion = () => {
  const queryClient = useQueryClient()
  return useMutation<
    unknown,
    Error,
    { blockId: string; occurrenceAt: string; done: boolean },
    { previous: Array<[readonly unknown[], Agenda | undefined]> }
  >({
    mutationFn: (input) => apiClient.post('/agenda/complete', input),
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: ['agenda'] })
      const previous = queryClient.getQueriesData<Agenda>({ queryKey: ['agenda'] })

      queryClient.setQueriesData<Agenda>({ queryKey: ['agenda'] }, (old) => {
        if (!old) return old
        return {
          ...old,
          items: old.items.map((i) =>
            i.blockId === input.blockId && i.occurrenceAt === input.occurrenceAt
              ? { ...i, done: input.done }
              : i,
          ),
        }
      })

      return { previous }
    },
    onError: (_err, _input, context) => {
      context?.previous.forEach(([key, data]) => queryClient.setQueryData(key, data))
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['agenda'] })
      // Completion writes an event, which is what the journal reads to narrate
      // the day.
      queryClient.invalidateQueries({ queryKey: ['blocks'] })
    },
  })
}

export const useReorderAgenda = () => {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { blockIds: string[]; workspaceId?: string }) =>
      apiClient.post('/agenda/reorder', input),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['agenda'] }),
  })
}

/**
 * Occurrences across a span of periods, for a view that shows many at once.
 *
 * Home lists a run of days, so asking one period at a time would be a request
 * per day on screen. Every row carries `shownAt`, so grouping them back into
 * days is arithmetic here rather than a second expansion of the same rules.
 */
export const useAgendaRange = (params: {
  from: string
  to: string
  period: AgendaPeriod
  workspaceId?: string
}) =>
  useQuery<Agenda, Error>({
    queryKey: ['agenda', 'range', params],
    queryFn: () => {
      const search = new URLSearchParams({
        from: params.from,
        to: params.to,
        scale: params.period,
      })
      if (params.workspaceId) search.append('workspaceId', params.workspaceId)
      return apiClient.get(`/agenda?${search.toString()}`)
    },
    // Same reasoning as `useAgenda` above — `workspaceId` unset is "All
    // workspaces", a valid selection, not a loading gate.
  })
