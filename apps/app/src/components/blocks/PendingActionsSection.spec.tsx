import { render, screen, fireEvent } from '@testing-library/react'
import '@testing-library/jest-dom'
import { PendingActionsSection } from './PendingActionsSection'
import { useActiveWorkspaceId } from '@/core/identity/workspace-store'
import { useActionsPeriodStore } from '@/components/actions/actions-period-store'
import { BlockDragProvider, type BlockDragApi } from './block-drag-context'
import type { BlockAdapter } from './block-adapter'
import type { BlockListItem } from './block-list-item'

jest.mock('@/core/identity/workspace-store')

// BlockListView is specced on its own — this isolates PendingActionsSection's
// own logic (toggle open/closed, badge count, empty-state dimming, the
// header's own drop target) from the row list it mounts, same pattern
// PeriodBlock.spec.tsx already established for the same reason.
jest.mock('./BlockListView', () => ({
  BlockListView: ({ source }: { source?: { items?: unknown[] } }) => (
    <div data-testid="block-list-view">{source?.items?.length ?? 0} items</div>
  ),
}))

const useActiveWorkspaceIdMock = useActiveWorkspaceId as jest.Mock

// `usePending` is a per-adapter mock now (2026-09-20's own generalization —
// PendingActionsSection used to call `useNextActions` directly, hardcoded to
// Actions; every domain now supplies its own `usePending`, the same way
// References' own `usePeriod` already filters `/agenda` to `references.note`
// client-side). `usePendingMock` here plays the role the old module-level
// `useNextActionsMock` did, just reached through the adapter instead.
const usePendingMock = jest.fn((_params?: { workspaceId?: string }) => ({ items: [] as BlockListItem[], isLoading: false }))

const dummyAdapter: BlockAdapter = {
  usePeriod: () => ({ items: [], isLoading: false, isError: false }),
  usePending: (params) => usePendingMock(params),
  setCompletion: async () => {},
  reorder: async () => {},
  upsertPlanning: async () => {},
  update: async () => {},
  addLabel: null,
  pendingLabel: 'Bandeja de acciones',
}

const makeItem = (over: Partial<BlockListItem> = {}): BlockListItem => ({
  blockId: 'a-1',
  type: 'actions.item',
  title: 'Llamar al fontanero',
  occurrenceAt: '2026-08-10T10:00:00.000Z',
  effectiveAt: '2026-08-10T10:00:00.000Z',
  moved: false,
  shownAt: '2026-08-10T10:00:00.000Z',
  day: '2026-08-10',
  spansPeriod: false,
  recurring: false,
  isHabit: false,
  projected: false,
  done: false,
  completedAt: null,
  sortOrder: 0,
  estimateMinutes: null,
  priority: null,
  parentId: null,
  carriedFrom: null,
  carriedPeriods: 0,
  rescheduledCount: 0,
  overdue: 0,
  ownScale: 'day',
  occurrenceCount: 1,
  ...over,
})

const renderSection = (ui: React.ReactElement) => {
  const api: BlockDragApi = {
    registerPeriod: jest.fn(),
    unregisterPeriod: jest.fn(),
    dropTarget: null,
    dropIndicatorFor: () => null,
  }
  return render(<BlockDragProvider value={api}>{ui}</BlockDragProvider>)
}

describe('PendingActionsSection', () => {
  beforeEach(() => {
    useActiveWorkspaceIdMock.mockReturnValue('ws-1')
    usePendingMock.mockReset()
    usePendingMock.mockReturnValue({ items: [], isLoading: false })
    // The toggle store persists across tests (module-level zustand state) —
    // same explicit reset actions-period-store.spec.ts already applies for
    // the same reason.
    useActionsPeriodStore.setState({ pendingSectionOverride: null, pendingSectionOverrideDate: null })
  })

  it('shows the "Bandeja de acciones" header when there are items (default: expanded)', () => {
    usePendingMock.mockReturnValue({ items: [makeItem()], isLoading: false })
    renderSection(<PendingActionsSection adapter={dummyAdapter} />)
    expect(screen.getByText('Bandeja de acciones')).toBeInTheDocument()
  })

  it('shows a count badge when there are pending items', () => {
    usePendingMock.mockReturnValue({ items: [makeItem(), makeItem({ blockId: 'a-2' })], isLoading: false })
    renderSection(<PendingActionsSection adapter={dummyAdapter} />)
    expect(screen.getByText('2')).toBeInTheDocument()
  })

  it('renders nothing at all when there is nothing pending — Samuel, 2026-09-19: "si no tiene items, está oculta por default"', () => {
    usePendingMock.mockReturnValue({ items: [], isLoading: false })
    renderSection(<PendingActionsSection adapter={dummyAdapter} />)
    expect(screen.queryByText('Bandeja de acciones')).not.toBeInTheDocument()
    expect(document.querySelector('[data-period-drop-id="pending:all"]')).not.toBeInTheDocument()
  })

  it('is expanded by default when there are items — Samuel, 2026-09-18: items were invisible before this, so the fix should surface them, not ship already collapsed', () => {
    usePendingMock.mockReturnValue({ items: [makeItem()], isLoading: false })
    renderSection(<PendingActionsSection adapter={dummyAdapter} />)
    expect(screen.getByTestId('block-list-view')).toBeInTheDocument()
  })

  it('the header click cycles expanded -> collapsed, never to hidden — Samuel, 2026-09-19: "click en el header de la propia sección solo colapsa o la expande, nunca la oculta"', () => {
    usePendingMock.mockReturnValue({ items: [makeItem()], isLoading: false })
    renderSection(<PendingActionsSection adapter={dummyAdapter} />)
    fireEvent.click(screen.getByText('Bandeja de acciones'))
    expect(useActionsPeriodStore.getState().pendingSectionOverride).toBe('collapsed')
    // Collapsed: header (with its badge) still renders, but the row list doesn't.
    expect(screen.getByText('Bandeja de acciones')).toBeInTheDocument()
    expect(screen.queryByTestId('block-list-view')).not.toBeInTheDocument()
  })

  it('a second header click cycles collapsed -> expanded, not to hidden', () => {
    usePendingMock.mockReturnValue({ items: [makeItem()], isLoading: false })
    useActionsPeriodStore.setState({ pendingSectionOverride: 'collapsed', pendingSectionOverrideDate: '2026-01-01' })
    renderSection(<PendingActionsSection adapter={dummyAdapter} />)
    fireEvent.click(screen.getByText('Bandeja de acciones'))
    expect(useActionsPeriodStore.getState().pendingSectionOverride).toBe('expanded')
    expect(screen.getByTestId('block-list-view')).toBeInTheDocument()
  })

  it('stays collapsed (header only) when pendingSectionOverride is "collapsed" from the store', () => {
    usePendingMock.mockReturnValue({ items: [makeItem()], isLoading: false })
    useActionsPeriodStore.setState({ pendingSectionOverride: 'collapsed', pendingSectionOverrideDate: '2026-01-01' })
    renderSection(<PendingActionsSection adapter={dummyAdapter} />)
    expect(screen.getByText('Bandeja de acciones')).toBeInTheDocument()
    expect(screen.queryByTestId('block-list-view')).not.toBeInTheDocument()
  })

  it('renders nothing when pendingSectionOverride is "hidden", even with items present', () => {
    usePendingMock.mockReturnValue({ items: [makeItem()], isLoading: false })
    useActionsPeriodStore.setState({ pendingSectionOverride: 'hidden', pendingSectionOverrideDate: '2026-01-01' })
    renderSection(<PendingActionsSection adapter={dummyAdapter} />)
    expect(screen.queryByText('Bandeja de acciones')).not.toBeInTheDocument()
  })

  it('passes adapter.usePending\'s own items through to BlockListView as `source`, never calling adapter.usePeriod for this list', () => {
    const usePeriodSpy = jest.fn(() => ({ items: [], isLoading: false, isError: false }))
    usePendingMock.mockReturnValue({ items: [makeItem()], isLoading: false })
    renderSection(<PendingActionsSection adapter={{ ...dummyAdapter, usePeriod: usePeriodSpy }} />)
    expect(screen.getByText('1 items')).toBeInTheDocument()
    expect(usePeriodSpy).not.toHaveBeenCalled()
  })

  it('renders nothing when the adapter has no usePending at all — a domain without a bandeja equivalent simply omits it, same as removePlanning', () => {
    const { usePending: _omitted, ...adapterWithoutPending } = dummyAdapter
    renderSection(<PendingActionsSection adapter={adapterWithoutPending as BlockAdapter} />)
    expect(screen.queryByText('Bandeja de acciones')).not.toBeInTheDocument()
    expect(usePendingMock).not.toHaveBeenCalled()
  })

  it('the header carries the pending drop target id — pendingRowId(), the same prefix BlockPeriodStream\'s own isPlainDropTarget recognizes', () => {
    usePendingMock.mockReturnValue({ items: [makeItem()], isLoading: false })
    renderSection(<PendingActionsSection adapter={dummyAdapter} />)
    expect(document.querySelector('[data-period-drop-id="pending:all"]')).toBeInTheDocument()
  })
})
