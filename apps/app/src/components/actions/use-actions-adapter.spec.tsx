import { renderHook, waitFor } from '@testing-library/react'
import React from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useActionsAdapter } from './use-actions-adapter'
import { useActiveWorkspaceId } from '@/core/identity/workspace-store'
import { apiClient as libApiClient } from '@/lib/api-client'
import { apiClient as coreApiClient } from '@/core/http/client'

/**
 * `useActionsAdapter` hydrates `BlockAdapter` (`components/blocks/`) with
 * Actions' real hooks — `useAgenda`/`useSetCompletion`/etc.
 * (`use-agenda-api.ts`), `useUpsertPlanning` (`use-schedule-api.ts`), and
 * `useCreateActionItem`/`useUpdateActionItem`/`useDeleteActionItem`/
 * `useGetActionItems` (`use-action-items.ts`) — split across two `apiClient`
 * modules (`@/lib/api-client`, `@/core/http/client`), both mocked here.
 * `BlockListView`'s own consumption of a `BlockAdapter` is specced
 * separately, against a hand-built adapter (`BlockListView.spec.tsx`); this
 * file only verifies the hydration itself reaches the right endpoints.
 */
jest.mock('@/core/identity/workspace-store')
jest.mock('@/lib/api-client', () => ({
  apiClient: { get: jest.fn(), post: jest.fn(), patch: jest.fn(), delete: jest.fn() },
}))
jest.mock('@/core/http/client', () => ({
  apiClient: { get: jest.fn(), post: jest.fn(), patch: jest.fn(), delete: jest.fn() },
}))

const useActiveWorkspaceIdMock = useActiveWorkspaceId as jest.Mock
const libApiClientMock = libApiClient as jest.Mocked<typeof libApiClient>
const coreApiClientMock = coreApiClient as jest.Mocked<typeof coreApiClient>

const queryClient = new QueryClient()
const wrapper = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
)

describe('useActionsAdapter', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    queryClient.clear()
    useActiveWorkspaceIdMock.mockReturnValue('ws-1')
    libApiClientMock.get.mockResolvedValue({ scale: 'day', items: [] })
    coreApiClientMock.get.mockResolvedValue([])
  })

  it('addLabel is "Add action" — Actions\' own copy for the "+ Add" affordance', () => {
    const { result } = renderHook(() => useActionsAdapter(), { wrapper })
    expect(result.current.addLabel).toBe('Add action')
  })

  it('usePeriod calls GET /agenda with the given params', async () => {
    const { result } = renderHook(() => useActionsAdapter(), { wrapper })
    renderHook(() => result.current.usePeriod({ date: '2026-01-01', scale: 'day' }), { wrapper })
    await waitFor(() => expect(libApiClientMock.get).toHaveBeenCalled())
    expect(libApiClientMock.get).toHaveBeenCalledWith(expect.stringContaining('/agenda?'))
  })

  it('setCompletion posts to /agenda/complete', async () => {
    libApiClientMock.post.mockResolvedValue({})
    const { result } = renderHook(() => useActionsAdapter(), { wrapper })
    await result.current.setCompletion({ blockId: 'a-1', occurrenceAt: '2026-01-01T00:00:00.000Z', done: true })
    expect(libApiClientMock.post).toHaveBeenCalledWith('/agenda/complete', {
      blockId: 'a-1',
      occurrenceAt: '2026-01-01T00:00:00.000Z',
      done: true,
    })
  })

  it('reorder posts to /agenda/reorder', async () => {
    libApiClientMock.post.mockResolvedValue({})
    const { result } = renderHook(() => useActionsAdapter(), { wrapper })
    await result.current.reorder({ blockIds: ['a-1', 'a-2'] })
    expect(libApiClientMock.post).toHaveBeenCalledWith('/agenda/reorder', { blockIds: ['a-1', 'a-2'] })
  })

  it('upsertPlanning posts to /time/planning', async () => {
    libApiClientMock.post.mockResolvedValue({})
    const { result } = renderHook(() => useActionsAdapter(), { wrapper })
    await result.current.upsertPlanning({ blockId: 'a-1', scale: 'day', anchor: '2026-01-01T00:00:00.000Z', recurrence: null })
    expect(libApiClientMock.post).toHaveBeenCalledWith('/time/planning', {
      blockId: 'a-1',
      scale: 'day',
      anchor: '2026-01-01T00:00:00.000Z',
      recurrence: null,
    })
  })

  it('removePlanning deletes /time/planning/by-block/:blockId — Samuel, 2026-09-18: the "drag back to pendientes" gesture', async () => {
    libApiClientMock.delete.mockResolvedValue({})
    const { result } = renderHook(() => useActionsAdapter(), { wrapper })
    expect(result.current.removePlanning).toBeDefined()
    await result.current.removePlanning!('a-1')
    expect(libApiClientMock.delete).toHaveBeenCalledWith('/time/planning/by-block/a-1')
  })

  it('usePending filters /agenda/next\'s own mixed-kind items down to actions.item — Samuel, 2026-09-20: "no es Actions-only" — the same client-side filter References\' own usePending applies for references.note, mirrored here', async () => {
    libApiClientMock.get.mockResolvedValue({
      items: [
        { blockId: 'a-1', type: 'actions.item', title: 'An action' },
        { blockId: 'note-1', type: 'references.note', title: 'A note' },
      ],
    })
    const { result } = renderHook(() => useActionsAdapter(), { wrapper })
    expect(result.current.usePending).toBeDefined()
    const { result: pendingResult } = renderHook(
      () => result.current.usePending!({ workspaceId: 'ws-1' }),
      { wrapper },
    )
    await waitFor(() => {
      expect(pendingResult.current.items).toEqual([
        expect.objectContaining({ blockId: 'a-1', type: 'actions.item' }),
      ])
    })
  })

  it('update patches /actions/items/:id', async () => {
    coreApiClientMock.patch.mockResolvedValue({ id: 'a-1' })
    const { result } = renderHook(() => useActionsAdapter(), { wrapper })
    await result.current.update({ id: 'a-1', body: { text: 'new text' } })
    expect(coreApiClientMock.patch).toHaveBeenCalledWith('/actions/items/a-1', { text: 'new text' })
  })

  it('create posts to /actions/items and returns the new id', async () => {
    coreApiClientMock.post.mockResolvedValue({ id: 'a-2' })
    const { result } = renderHook(() => useActionsAdapter(), { wrapper })
    const created = await result.current.create!({ text: '', workspaceId: 'ws-1' })
    expect(coreApiClientMock.post).toHaveBeenCalledWith('/actions/items', { text: '', workspaceId: 'ws-1' })
    expect(created).toEqual({ id: 'a-2' })
  })

  it('delete calls DELETE /actions/items/:id', async () => {
    coreApiClientMock.delete.mockResolvedValue(undefined)
    const { result } = renderHook(() => useActionsAdapter(), { wrapper })
    await result.current.delete!('a-1')
    expect(coreApiClientMock.delete).toHaveBeenCalledWith('/actions/items/a-1')
  })

  it('useAllBlocks builds a blocksById map from useGetActionItems, keyed by id, type mapped from kind', async () => {
    coreApiClientMock.get.mockResolvedValue([
      {
        id: 'a-1',
        uuid: 'uuid-1',
        kind: 'actions.item',
        properties: { text: 'Buy milk' },
        parentId: null,
        hasChildren: false,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ])
    // `useAllBlocks` is a method that itself calls a hook (useGetActionItems,
    // via the adapter's own closure) — calling it from WITHIN the same
    // renderHook that mounted useActionsAdapter is what actually exercises
    // that hook, same as BlockListView itself does at the call site. A
    // second, separate renderHook would mount an unrelated component with
    // no access to the first one's already-resolved query data.
    const { result } = renderHook(
      () => {
        const adapter = useActionsAdapter()
        return adapter.useAllBlocks!({ workspaceId: 'ws-1' })
      },
      { wrapper },
    )
    await waitFor(() => expect(result.current.blocksById.size).toBe(1))
    const block = result.current.blocksById.get('a-1')!
    expect(block.type).toBe('actions.item')
    expect(block.properties).toEqual({ text: 'Buy milk' })
  })
})
