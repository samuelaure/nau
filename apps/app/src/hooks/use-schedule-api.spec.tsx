import { renderHook, waitFor } from '@testing-library/react'
import React from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useRemovePlanningByBlockId } from './use-schedule-api'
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
