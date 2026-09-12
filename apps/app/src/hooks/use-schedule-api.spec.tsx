import { renderHook, waitFor } from '@testing-library/react'
import React from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useRemovePlanningByBlockId, useGetPlanning } from './use-schedule-api'
import { apiClient } from '@/lib/api-client'

/**
 * No spec file existed for `use-schedule-api.ts` before this — added
 * alongside `useRemovePlanningByBlockId` (2026-09-18, the new hook this
 * file actually covers) rather than backfilling every existing hook here,
 * out of scope for this change.
 */
jest.mock('@/lib/api-client', () => ({
  apiClient: { get: jest.fn(), post: jest.fn(), patch: jest.fn(), delete: jest.fn() },
}))

const apiClientMock = apiClient as jest.Mocked<typeof apiClient>

const queryClient = new QueryClient()
const wrapper = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
)

describe('useRemovePlanningByBlockId', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    queryClient.clear()
    apiClientMock.delete.mockResolvedValue({})
  })

  it('calls DELETE /time/planning/by-block/:blockId — not /time/planning/:id (that key is a Planning row\'s own id, this one is a blockId; reusing the same route would be ambiguous by URL alone)', async () => {
    const { result } = renderHook(() => useRemovePlanningByBlockId(), { wrapper })
    await result.current.mutateAsync('block-1')
    expect(apiClientMock.delete).toHaveBeenCalledWith('/time/planning/by-block/block-1')
  })

  it('invalidates the agenda cache on settle — so a row un-planned back to pendientes disappears from wherever it was and reappears in useNextActions', async () => {
    const spy = jest.spyOn(queryClient, 'invalidateQueries')
    const { result } = renderHook(() => useRemovePlanningByBlockId(), { wrapper })
    await result.current.mutateAsync('block-1')
    await waitFor(() => expect(spy).toHaveBeenCalledWith({ queryKey: ['agenda'] }))
  })
})

describe('useGetPlanning', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    queryClient.clear()
  })

  it('calls GET /time/planning/:blockId', async () => {
    apiClientMock.get.mockResolvedValue({
      id: 'p-1', blockId: 'block-1', system: 'gregorian', scale: 'day',
      anchor: '2026-01-01T00:00:00.000Z', from: '2026-01-01T00:00:00.000Z', to: '2026-01-02T00:00:00.000Z',
      recurrence: null, recurrenceTimezone: null, recurrenceMode: 'FIXED', recurrenceUntil: null,
      createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
    })
    const { result } = renderHook(() => useGetPlanning('block-1'), { wrapper })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(apiClientMock.get).toHaveBeenCalledWith('/time/planning/block-1')
    expect(result.current.data?.scale).toBe('day')
  })

  it('resolves null, not an error, for a block with no Planning yet — findOne\'s own contract, the common case for a fresh unplanned block', async () => {
    apiClientMock.get.mockResolvedValue(null)
    const { result } = renderHook(() => useGetPlanning('block-1'), { wrapper })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data).toBeNull()
  })

  it('does not fire the query at all when blockId is null — the modal can call this hook unconditionally before it knows which block it is open for', () => {
    renderHook(() => useGetPlanning(null), { wrapper })
    expect(apiClientMock.get).not.toHaveBeenCalled()
  })
})
