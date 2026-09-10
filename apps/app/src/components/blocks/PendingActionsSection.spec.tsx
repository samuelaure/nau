import { render, screen, fireEvent } from '@testing-library/react'
import '@testing-library/jest-dom'
import { PendingActionsSection } from './PendingActionsSection'
import { useNextActions } from '@/hooks/use-agenda-api'
import { useActiveWorkspaceId } from '@/core/identity/workspace-store'
import { useActionsPeriodStore } from '@/components/actions/actions-period-store'
import { BlockDragProvider, type BlockDragApi } from './block-drag-context'
import type { BlockAdapter } from './block-adapter'
import type { BlockListItem } from './block-list-item'

jest.mock('@/hooks/use-agenda-api')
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

const useNextActionsMock = useNextActions as jest.Mock
const useActiveWorkspaceIdMock = useActiveWorkspaceId as jest.Mock

const dummyAdapter: BlockAdapter = {
  usePeriod: () => ({ items: [], isLoading: false, isError: false }),
  setCompletion: async () => {},
  reorder: async () => {},
  upsertPlanning: async () => {},
  update: async () => {},
  addLabel: null,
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
    useNextActionsMock.mockReturnValue({ data: { items: [] }, isLoading: false })
    // The toggle store persists across tests (module-level zustand state) —
    // same explicit reset actions-period-store.spec.ts already applies for
    // the same reason.
    useActionsPeriodStore.setState({ pendingSectionOpen: true })
  })

  it('shows the "Pendientes por procesar" header', () => {
    renderSection(<PendingActionsSection adapter={dummyAdapter} />)
    expect(screen.getByText('Pendientes por procesar')).toBeInTheDocument()
  })

  it('shows a count badge when there are pending items', () => {
    useNextActionsMock.mockReturnValue({ data: { items: [makeItem(), makeItem({ blockId: 'a-2' })] }, isLoading: false })
    renderSection(<PendingActionsSection adapter={dummyAdapter} />)
    expect(screen.getByText('2')).toBeInTheDocument()
  })

  it('shows no badge at all when there is nothing pending — silence means nothing to say, same rule Badges elsewhere in this codebase already follows', () => {
    useNextActionsMock.mockReturnValue({ data: { items: [] }, isLoading: false })
    renderSection(<PendingActionsSection adapter={dummyAdapter} />)
    expect(screen.queryByText('0')).not.toBeInTheDocument()
  })

  it('is open by default (pendingSectionOpen: true) — Samuel, 2026-09-18: items were invisible before this, so the fix should surface them, not ship already collapsed', () => {
    renderSection(<PendingActionsSection adapter={dummyAdapter} />)
    expect(screen.getByTestId('block-list-view')).toBeInTheDocument()
  })

  it('toggles closed on header click, and persists the choice via the store', () => {
    renderSection(<PendingActionsSection adapter={dummyAdapter} />)
    fireEvent.click(screen.getByText('Pendientes por procesar'))
    expect(useActionsPeriodStore.getState().pendingSectionOpen).toBe(false)
    expect(screen.queryByTestId('block-list-view')).not.toBeInTheDocument()
  })

  it('stays closed when pendingSectionOpen is false from the store', () => {
    useActionsPeriodStore.setState({ pendingSectionOpen: false })
    renderSection(<PendingActionsSection adapter={dummyAdapter} />)
    expect(screen.queryByTestId('block-list-view')).not.toBeInTheDocument()
  })

  it('passes useNextActions\' own items through to BlockListView as `source`, never calling adapter.usePeriod for this list', () => {
    const usePeriodSpy = jest.fn(() => ({ items: [], isLoading: false, isError: false }))
    useNextActionsMock.mockReturnValue({ data: { items: [makeItem()] }, isLoading: false })
    renderSection(<PendingActionsSection adapter={{ ...dummyAdapter, usePeriod: usePeriodSpy }} />)
    expect(screen.getByText('1 items')).toBeInTheDocument()
    expect(usePeriodSpy).not.toHaveBeenCalled()
  })

  it('the header carries the pending drop target id — pendingRowId(), the same prefix BlockPeriodStream\'s own isPlainDropTarget recognizes', () => {
    renderSection(<PendingActionsSection adapter={dummyAdapter} />)
    expect(document.querySelector('[data-period-drop-id="pending:all"]')).toBeInTheDocument()
  })
})
