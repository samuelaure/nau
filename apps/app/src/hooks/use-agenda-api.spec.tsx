import { renderHook, waitFor } from '@testing-library/react'
import React from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useNextActions } from './use-agenda-api'
import { apiClient } from '@/lib/api-client'

/**
 * No spec file existed for `use-agenda-api.ts` before this — added
 * alongside `useNextActions` (2026-09-18, the new hook this file actually
 * covers) rather than backfilling every existing hook here, out of scope
 * for this change.
 */
jest.mock('@/lib/api-client', () => ({
  apiClient: { get: jest.fn(), post: jest.fn(), patch: jest.fn(), delete: jest.fn() },
}))

const apiClientMock = apiClient as jest.Mocked<typeof apiClient>

const queryClient = new QueryClient()
const wrapper = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
)

describe('useNextActions', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    queryClient.clear()
    apiClientMock.get.mockResolvedValue({ items: [] })
  })

  it('calls GET /agenda/next with workspaceId as a query param', async () => {
    renderHook(() => useNextActions({ workspaceId: 'ws-1' }), { wrapper })
    await waitFor(() => expect(apiClientMock.get).toHaveBeenCalled())
    expect(apiClientMock.get).toHaveBeenCalledWith('/agenda/next?workspaceId=ws-1')
  })

  it('omits the query string entirely when workspaceId is absent — not the literal string "undefined"', async () => {
    renderHook(() => useNextActions({}), { wrapper })
    await waitFor(() => expect(apiClientMock.get).toHaveBeenCalled())
    expect(apiClientMock.get).toHaveBeenCalledWith('/agenda/next')
  })

  it('returns the fetched items', async () => {
    apiClientMock.get.mockResolvedValue({
      items: [{ blockId: 'a-1', type: 'actions.item', title: 'Llamar al fontanero' }],
    })
    const { result } = renderHook(() => useNextActions({ workspaceId: 'ws-1' }), { wrapper })
    await waitFor(() => expect(result.current.data).toBeDefined())
    expect(result.current.data?.items).toHaveLength(1)
  })

  it('uses a queryKey prefixed with "agenda" — so useUpsertPlanning/useRemovePlanningByBlockId\'s own broad invalidation (queryKey: [\'agenda\']) refetches this list too, without either needing to know this hook exists', async () => {
    renderHook(() => useNextActions({ workspaceId: 'ws-1' }), { wrapper })
    await waitFor(() => expect(apiClientMock.get).toHaveBeenCalled())
    // A prefix-matching invalidateQueries({queryKey: ['agenda']}) — the
    // exact call both planning mutations make — only ever matches a query
    // whose own key STARTS WITH that array; findAll with the same partial
    // key is how react-query itself resolves that match, so this pins the
    // real contract rather than re-deriving it from the hook's own source.
    const queries = queryClient.getQueryCache().findAll({ queryKey: ['agenda'] })
    expect(queries.length).toBeGreaterThan(0)
  })
})
