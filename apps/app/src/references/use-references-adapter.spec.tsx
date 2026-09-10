import { renderHook, waitFor } from '@testing-library/react'
import React from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useReferencesAdapter } from './use-references-adapter'
import { useActiveWorkspaceId } from '@/core/identity/workspace-store'
import { apiClient as libApiClient } from '@/lib/api-client'
import { apiClient as coreApiClient } from '@/core/http/client'

/**
 * `useReferencesAdapter` hydrates `BlockAdapter` (`components/blocks/`) for
 * the References tab — reuses Actions' own `/agenda`/`/time/planning`
 * endpoints (`use-agenda-api.ts`, `use-schedule-api.ts`, both under
 * `@/lib/api-client`) plus References' own note CRUD (`use-notes.ts`, under
 * `@/core/http/client`). Both modules mocked here, same split
 * `use-actions-adapter.spec.tsx` already established.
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

describe('useReferencesAdapter', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    queryClient.clear()
    useActiveWorkspaceIdMock.mockReturnValue('ws-1')
    coreApiClientMock.get.mockResolvedValue([])
  })

  it('addLabel is "Add note" — Samuel, 2026-09-17: the References tab needs the same "+ Add" affordance as Acciones', () => {
    const { result } = renderHook(() => useReferencesAdapter(), { wrapper })
    expect(result.current.addLabel).toBe('Add note')
  })

  it('removePlanning IS implemented — Samuel, 2026-09-20: "quiero la misma función de inbox en References. Esta función es ahora parte del componente" — reverses the earlier deferral (this exact test used to assert the opposite): Planning is domain-agnostic (any blockId), so DELETE /time/planning/by-block/:blockId works for a references.note exactly as it does for an actions.item, no domain-specific logic needed', async () => {
    libApiClientMock.delete.mockResolvedValue({ success: true })
    const { result } = renderHook(() => useReferencesAdapter(), { wrapper })
    expect(result.current.removePlanning).toBeDefined()
    await result.current.removePlanning!('note-1')
    expect(libApiClientMock.delete).toHaveBeenCalledWith('/time/planning/by-block/note-1')
  })

  it('usePending filters /agenda/next\'s own mixed-kind items down to references.note — the same client-side filter usePeriod already applies, not a References-specific endpoint', () => {
    libApiClientMock.get.mockResolvedValue({
      items: [
        { blockId: 'note-1', type: 'references.note', title: 'A note' },
        { blockId: 'action-1', type: 'actions.item', title: 'An action' },
      ],
    })
    const { result } = renderHook(() => useReferencesAdapter(), { wrapper })
    const { result: pendingResult } = renderHook(
      () => result.current.usePending!({ workspaceId: 'ws-1' }),
      { wrapper },
    )
    return waitFor(() => {
      expect(pendingResult.current.items).toEqual([
        expect.objectContaining({ blockId: 'note-1', type: 'references.note' }),
      ])
    })
  })

  it('usePeriod\'s filtered `items` array keeps a stable identity across re-renders with the same data — real bug, not theoretical', () => {
    // Confirmed live (Playwright, References tab): a first cut filtered
    // inline (`data?.items?.filter(...)`, a fresh array every call) and hit
    // "Maximum update depth exceeded" in the real browser — BlockListView's
    // own sync effect depends on THIS return value's identity
    // (BlockListView.tsx's `useEffect(() => setOrder(...), [data])`), not
    // on the underlying query data, so a new array every render re-fired
    // that effect forever. `useMemo` on `data?.items` is what actually
    // fixes it; this test would have caught the regression before it ever
    // reached a browser.
    libApiClientMock.get.mockResolvedValue({ scale: 'day', items: [{ blockId: 'n-1', type: 'references.note' }] })
    const { result, rerender } = renderHook(
      () => {
        const adapter = useReferencesAdapter()
        return adapter.usePeriod({ date: '2026-01-01', scale: 'day' })
      },
      { wrapper },
    )
    const first = result.current.items
    rerender()
    expect(result.current.items).toBe(first) // same reference, not just equal content
  })

  it('usePeriod filters the shared /agenda response down to references.note rows only', async () => {
    libApiClientMock.get.mockResolvedValue({
      scale: 'day',
      items: [
        { blockId: 'a-1', type: 'actions.item', title: 'An action' },
        { blockId: 'n-1', type: 'references.note', title: 'A note' },
      ],
    })
    const { result } = renderHook(
      () => {
        const adapter = useReferencesAdapter()
        return adapter.usePeriod({ date: '2026-01-01', scale: 'day' })
      },
      { wrapper },
    )
    await waitFor(() => expect(result.current.items).toBeDefined())
    expect(result.current.items).toEqual([{ blockId: 'n-1', type: 'references.note', title: 'A note' }])
  })

  it('update maps {text} onto {content} — a note has no text field of its own', async () => {
    coreApiClientMock.patch.mockResolvedValue({})
    const { result } = renderHook(() => useReferencesAdapter(), { wrapper })
    await result.current.update({ id: 'n-1', body: { text: 'nuevo contenido' } })
    expect(coreApiClientMock.patch).toHaveBeenCalledWith('/references/notes/n-1?workspaceId=ws-1', { content: 'nuevo contenido' })
  })

  it('update is a no-op when the body carries no mappable field', async () => {
    const { result } = renderHook(() => useReferencesAdapter(), { wrapper })
    await result.current.update({ id: 'n-1', body: { estimateMinutes: 30 } })
    expect(coreApiClientMock.patch).not.toHaveBeenCalled()
  })

  it('delete calls DELETE /references/notes/:id', async () => {
    coreApiClientMock.delete.mockResolvedValue({ success: true })
    const { result } = renderHook(() => useReferencesAdapter(), { wrapper })
    await result.current.delete!('n-1')
    expect(coreApiClientMock.delete).toHaveBeenCalledWith('/references/notes/n-1?workspaceId=ws-1')
  })

  it('create posts a note with a "Sin título" placeholder when handleAdd\'s own empty text: \'\' can\'t satisfy the note content guard directly', async () => {
    coreApiClientMock.post.mockResolvedValue({ id: 'n-2' })
    const { result } = renderHook(() => useReferencesAdapter(), { wrapper })
    const created = await result.current.create!({ text: '', workspaceId: 'ws-1' })
    expect(coreApiClientMock.post).toHaveBeenCalledWith('/references/notes', { content: 'Sin título', workspaceId: 'ws-1' })
    expect(created).toEqual({ id: 'n-2' })
  })

  it('create uses real, non-empty text as the note\'s own content when supplied, trimmed', async () => {
    coreApiClientMock.post.mockResolvedValue({ id: 'n-3' })
    const { result } = renderHook(() => useReferencesAdapter(), { wrapper })
    await result.current.create!({ text: '  algo real  ', workspaceId: 'ws-1' })
    expect(coreApiClientMock.post).toHaveBeenCalledWith('/references/notes', { content: 'algo real', workspaceId: 'ws-1' })
  })

  it('useAllBlocks builds a blocksById map from useGetNotes, keyed by id, type mapped from kind', async () => {
    coreApiClientMock.get.mockResolvedValue([
      {
        id: 'n-1',
        uuid: 'uuid-1',
        kind: 'references.note',
        properties: { title: null, content: 'Algo interesante', attachments: [] },
        parentId: null,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ])
    const { result } = renderHook(
      () => {
        const adapter = useReferencesAdapter()
        return adapter.useAllBlocks!({ workspaceId: 'ws-1' })
      },
      { wrapper },
    )
    await waitFor(() => expect(result.current.blocksById.size).toBe(1))
    const block = result.current.blocksById.get('n-1')!
    expect(block.type).toBe('references.note')
    expect(block.properties).toEqual({ title: null, content: 'Algo interesante', attachments: [] })
  })
})
