import { render, screen, fireEvent } from '@testing-library/react'
import '@testing-library/jest-dom'
import { PeriodBlock } from './PeriodBlock'
import { usePeriodAt } from '@/core/periods/use-periods'
import { useActiveWorkspaceId } from '@/core/identity/workspace-store'
import { BlockDragProvider, type BlockDragApi } from './block-drag-context'
import type { BlockAdapter } from './block-adapter'
import type { BlockListItem } from './block-list-item'

// BlockListView is mocked below, so it never actually calls the adapter
// itself — but PeriodBlock now does, directly (its own `isEmpty` check,
// 2026-09-17), so `usePeriod` here IS exercised and needs to be a real
// jest.fn() rather than a fixed stub, so individual tests can control what
// it returns.
const usePeriod = jest.fn(() => ({ items: [] as BlockListItem[], isLoading: false, isError: false }))
const dummyAdapter: BlockAdapter = {
  usePeriod,
  setCompletion: async () => {},
  reorder: async () => {},
  upsertPlanning: async () => {},
  update: async () => {},
  addLabel: null,
  pendingLabel: 'Bandeja de acciones',
}

jest.mock('@/core/periods/use-periods')
jest.mock('@/core/identity/workspace-store')

// ActionsListView is specced on its own (BlockListView.spec.tsx) — this
// isolates PeriodBlock's own logic (open/closed, drill-down, one level of
// sub-periods, header-as-drop-target) from the leaf list it mounts, same
// pattern BlockListView.spec.tsx uses for BlockEditor.
jest.mock('./BlockListView', () => ({
  BlockListView: ({ anchor, scale }: { anchor: Date; scale: string }) => (
    <div data-testid="block-list-view">{`${scale}:${anchor.toISOString()}`}</div>
  ),
}))

const usePeriodAtMock = usePeriodAt as jest.Mock
const useActiveWorkspaceIdMock = useActiveWorkspaceId as jest.Mock

const makePeriod = (overrides: Partial<{
  name: string
  title: string | null
  from: string
  to: string | null
}> = {}) => ({
  system: 'gregorian',
  scale: 'day',
  anchor: '2026-01-01T00:00:00.000Z',
  name: '1 de enero de 2026',
  from: '2026-01-01T00:00:00.000Z',
  to: '2026-01-01T23:59:59.999Z',
  title: null,
  ...overrides,
})

/**
 * PeriodBlock now calls `useActionsDrag()` (for its own header's
 * `useDroppable`), so every render needs a real provider — a plain no-op
 * stub is enough since none of this file's own tests exercise a live drag,
 * that's ActionsPeriodStream.spec.tsx's job (the header's own
 * useDroppable, being real dnd-kit, needs no DndContext ancestor to render
 * without throwing — confirmed empirically, dnd-kit's own context has
 * built-in defaults).
 */
const renderBlock = (ui: React.ReactElement) => {
  const api: BlockDragApi = {
    registerPeriod: jest.fn(),
    unregisterPeriod: jest.fn(),
    dropTarget: null,
    dropIndicatorFor: () => null,
  }
  return render(<BlockDragProvider value={api}>{ui}</BlockDragProvider>)
}

describe('PeriodBlock', () => {
  beforeEach(() => {
    useActiveWorkspaceIdMock.mockReturnValue('ws-1')
    usePeriodAtMock.mockReturnValue({ data: { period: makePeriod(), timezone: 'UTC' } })
    // `clearAllMocks` below wipes `usePeriod`'s own default implementation
    // too (not just its call history) — re-armed every test so a test that
    // doesn't care about `isEmpty` still gets the same "empty" default the
    // rest of this file already assumed before `usePeriod` was exercised
    // directly.
    usePeriod.mockImplementation(() => ({ items: [], isLoading: false, isError: false }))
  })

  afterEach(() => jest.clearAllMocks())

  it('renders nothing while the period has not resolved yet', () => {
    usePeriodAtMock.mockReturnValue({ data: undefined })
    const { container } = renderBlock(<PeriodBlock anchor={new Date('2026-01-01')} scale="day" adapter={dummyAdapter} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('renders nothing when Time genuinely has no period at this anchor/scale', () => {
    usePeriodAtMock.mockReturnValue({ data: { period: null, timezone: 'UTC' } })
    const { container } = renderBlock(<PeriodBlock anchor={new Date('2026-01-01')} scale="day" adapter={dummyAdapter} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('shows the period label, appending a custom title when set', () => {
    usePeriodAtMock.mockReturnValue({
      data: { period: makePeriod({ title: 'El encuentro' }), timezone: 'UTC' },
    })
    renderBlock(<PeriodBlock anchor={new Date('2026-01-01')} scale="day" adapter={dummyAdapter} />)
    expect(screen.getByText('jueves, 1 de enero de 2026 · El encuentro')).toBeInTheDocument()
  })

  it('prefixes the weekday name onto the label at day scale — Samuel, 2026-09-08', () => {
    // "2026-01-01" is a Thursday ("jueves").
    renderBlock(<PeriodBlock anchor={new Date('2026-01-01')} scale="day" adapter={dummyAdapter} />)
    expect(screen.getByText('jueves, 1 de enero de 2026')).toBeInTheDocument()
  })

  it('does NOT prefix a weekday at any scale coarser than day — a week/month has no single weekday to name', () => {
    usePeriodAtMock.mockReturnValue({
      data: { period: makePeriod({ scale: 'week', name: 'semana del 29 de dic al 4 de ene' } as never), timezone: 'UTC' },
    })
    renderBlock(<PeriodBlock anchor={new Date('2026-01-01')} scale="week" adapter={dummyAdapter} />)
    expect(screen.getByText('semana del 29 de dic al 4 de ene')).toBeInTheDocument()
    expect(screen.queryByText(/jueves/)).not.toBeInTheDocument()
  })

  it('derives the weekday from the RESOLVED period\'s own `from`, not the `anchor` prop the component received', () => {
    // The anchor asked for is a Thursday (2026-01-01), but the period Time
    // actually resolved starts a day later (2026-01-02, a Friday) — an
    // edge case, but the label must reflect what was actually resolved,
    // not what was asked for.
    usePeriodAtMock.mockReturnValue({
      data: { period: makePeriod({ from: '2026-01-02T00:00:00.000Z' }), timezone: 'UTC' },
    })
    renderBlock(<PeriodBlock anchor={new Date('2026-01-01')} scale="day" adapter={dummyAdapter} />)
    expect(screen.getByText(/^viernes,/)).toBeInTheDocument()
  })

  it('opens by default when the period is the one being lived now', () => {
    const now = new Date('2026-01-01T12:00:00.000Z')
    jest.useFakeTimers().setSystemTime(now)
    renderBlock(<PeriodBlock anchor={new Date('2026-01-01')} scale="day" adapter={dummyAdapter} />)
    expect(screen.getByTestId('block-list-view')).toBeInTheDocument()
    jest.useRealTimers()
  })

  it('opens once the period arrives, even though the first render sees no data at all', () => {
    // Regression: usePeriodAt resolves asynchronously, so a naive
    // `useState(current)` initializer always sees `period === null` (hence
    // `current === false`) on the real first render, and latches closed
    // forever — confirmed live in the browser (Playwright): today's block
    // rendered collapsed on first paint. This is the async sequence real
    // usage actually goes through: no data, then the period arrives one
    // React state update later.
    const now = new Date('2026-01-01T12:00:00.000Z')
    jest.useFakeTimers().setSystemTime(now)
    usePeriodAtMock.mockReturnValue({ data: undefined })
    const { rerender } = render(
      <BlockDragProvider value={{ registerPeriod: jest.fn(), unregisterPeriod: jest.fn(), dropTarget: null, dropIndicatorFor: () => null }}>
        <PeriodBlock anchor={new Date('2026-01-01')} scale="day" adapter={dummyAdapter} />
      </BlockDragProvider>,
    )
    expect(screen.queryByTestId('block-list-view')).not.toBeInTheDocument()

    usePeriodAtMock.mockReturnValue({ data: { period: makePeriod(), timezone: 'UTC' } })
    rerender(
      <BlockDragProvider value={{ registerPeriod: jest.fn(), unregisterPeriod: jest.fn(), dropTarget: null, dropIndicatorFor: () => null }}>
        <PeriodBlock anchor={new Date('2026-01-01')} scale="day" adapter={dummyAdapter} />
      </BlockDragProvider>,
    )
    expect(screen.getByTestId('block-list-view')).toBeInTheDocument()
    jest.useRealTimers()
  })

  it('stays closed by default for a period not being lived now', () => {
    const now = new Date('2026-03-01T12:00:00.000Z')
    jest.useFakeTimers().setSystemTime(now)
    renderBlock(<PeriodBlock anchor={new Date('2026-01-01')} scale="day" adapter={dummyAdapter} />)
    expect(screen.queryByTestId('block-list-view')).not.toBeInTheDocument()
    jest.useRealTimers()
  })

  it('an open-ended period (to: null) is current from its start onward', () => {
    const now = new Date('2099-01-01T00:00:00.000Z')
    jest.useFakeTimers().setSystemTime(now)
    usePeriodAtMock.mockReturnValue({ data: { period: makePeriod({ to: null }), timezone: 'UTC' } })
    renderBlock(<PeriodBlock anchor={new Date('2026-01-01')} scale="day" adapter={dummyAdapter} />)
    expect(screen.getByTestId('block-list-view')).toBeInTheDocument()
    jest.useRealTimers()
  })

  it('toggles open/closed on header click', () => {
    const now = new Date('2026-03-01T12:00:00.000Z')
    jest.useFakeTimers().setSystemTime(now)
    renderBlock(<PeriodBlock anchor={new Date('2026-01-01')} scale="day" adapter={dummyAdapter} />)
    expect(screen.queryByTestId('block-list-view')).not.toBeInTheDocument()

    fireEvent.click(screen.getByText('jueves, 1 de enero de 2026'))
    expect(screen.getByTestId('block-list-view')).toBeInTheDocument()

    fireEvent.click(screen.getByText('jueves, 1 de enero de 2026'))
    expect(screen.queryByTestId('block-list-view')).not.toBeInTheDocument()
    jest.useRealTimers()
  })

  it('passes its own anchor/scale through to the BlockListView it mounts', () => {
    usePeriodAtMock.mockReturnValue({
      data: { period: makePeriod({ scale: 'week' } as never), timezone: 'UTC' },
    })
    const anchor = new Date('2026-02-02T00:00:00.000Z')
    renderBlock(<PeriodBlock anchor={anchor} scale="week" onDrillDown={jest.fn()} adapter={dummyAdapter} />)
    // No weekday prefix — this block's own scale is 'week', not 'day'.
    fireEvent.click(screen.getByText('1 de enero de 2026'))
    expect(screen.getByTestId('block-list-view')).toHaveTextContent(`week:${anchor.toISOString()}`)
  })

  it('shows a drill-down button only when a child scale and a handler both exist', () => {
    const { rerender } = renderBlock(<PeriodBlock anchor={new Date('2026-01-01')} scale="day" onDrillDown={jest.fn()} adapter={dummyAdapter} />)
    // 'day' has no declared child scale in Gregorian — no drill-down button.
    expect(screen.queryByTitle(/Ver por/)).not.toBeInTheDocument()

    const api: BlockDragApi = { registerPeriod: jest.fn(), unregisterPeriod: jest.fn(), dropTarget: null, dropIndicatorFor: () => null }
    rerender(
      <BlockDragProvider value={api}>
        <PeriodBlock anchor={new Date('2026-01-01')} scale="month" onDrillDown={jest.fn()} adapter={dummyAdapter} />
      </BlockDragProvider>,
    )
    expect(screen.getByTitle('Ver por días')).toBeInTheDocument()

    rerender(
      <BlockDragProvider value={api}>
        <PeriodBlock anchor={new Date('2026-01-01')} scale="month" adapter={dummyAdapter} />
      </BlockDragProvider>,
    )
    expect(screen.queryByTitle(/Ver por/)).not.toBeInTheDocument()
  })

  it('drilling down calls onDrillDown with this block\'s own anchor and its child scale', () => {
    const onDrillDown = jest.fn()
    const anchor = new Date('2026-05-01T00:00:00.000Z')
    renderBlock(<PeriodBlock anchor={anchor} scale="month" onDrillDown={onDrillDown} adapter={dummyAdapter} />)
    fireEvent.click(screen.getByTitle('Ver por días'))
    expect(onDrillDown).toHaveBeenCalledWith(anchor, 'day')
  })

  it('shows a sub-periods toggle for a scale with a child, hidden until clicked', () => {
    const now = new Date('2026-01-01T12:00:00.000Z')
    jest.useFakeTimers().setSystemTime(now)
    usePeriodAtMock.mockReturnValue({
      data: {
        period: makePeriod({ scale: 'month', from: '2026-01-01T00:00:00.000Z', to: '2026-01-31T23:59:59.999Z' } as never),
        timezone: 'UTC',
      },
    })
    renderBlock(<PeriodBlock anchor={new Date('2026-01-01')} scale="month" adapter={dummyAdapter} />)

    expect(screen.queryAllByTestId('block-list-view')).toHaveLength(1) // just this block's own list
    fireEvent.click(screen.getByText('Días'))
    // Expanding reveals sub-PeriodBlocks, each mounting its own BlockListView.
    expect(screen.queryAllByTestId('block-list-view').length).toBeGreaterThan(1)
    jest.useRealTimers()
  })

  it('the header carries a stable data-period-drop-id, matching the same key BlockListView registers under', () => {
    // ActionsPeriodStream's onDragStart snapshots this via
    // document.querySelector('[data-period-drop-id="..."]') — the header's
    // own equivalent of BlockRow's data-action-row-id.
    renderBlock(<PeriodBlock anchor={new Date('2026-01-01')} scale="day" adapter={dummyAdapter} />)
    expect(document.querySelector('[data-period-drop-id="period:day:2026-01-01"]')).toBeInTheDocument()
  })

  describe('empty-period dimming — Samuel, 2026-09-17', () => {
    const header = () => document.querySelector('[data-period-drop-id]') as HTMLElement

    it('dims the header when the period has no items', () => {
      usePeriod.mockReturnValue({ items: [], isLoading: false, isError: false })
      renderBlock(<PeriodBlock anchor={new Date('2026-01-05')} scale="day" adapter={dummyAdapter} />)
      expect(header()).toHaveClass('opacity-50')
    })

    it('does not dim a period with at least one item', () => {
      usePeriod.mockReturnValue({
        items: [{ blockId: 'a-1' } as never],
        isLoading: false,
        isError: false,
      })
      renderBlock(<PeriodBlock anchor={new Date('2026-01-05')} scale="day" adapter={dummyAdapter} />)
      expect(header()).not.toHaveClass('opacity-50')
    })

    it('never dims "today" even when it has no items yet — the current-day highlight must stay legible', () => {
      // `now` has to fall inside `makePeriod()`'s own default span
      // (2026-01-01T00:00–23:59:59.999, matching `isWithin`'s own
      // comparison) for `current` to actually become true — this is the one
      // test in the file where the anchor and the faked clock both matter,
      // unlike the rest of this describe block's 01-05 anchor.
      jest.useFakeTimers().setSystemTime(new Date('2026-01-01T12:00:00.000Z'))
      usePeriodAtMock.mockReturnValue({ data: { period: makePeriod(), timezone: 'UTC' } })
      usePeriod.mockReturnValue({ items: [], isLoading: false, isError: false })
      renderBlock(<PeriodBlock anchor={new Date('2026-01-01T12:00:00.000Z')} scale="day" adapter={dummyAdapter} />)
      expect(header()).not.toHaveClass('opacity-50')
      jest.useRealTimers()
    })

    it('passes usePeriod the same includeSubPeriods the stream-wide toggle controls, so the empty check matches what BlockListView itself would show once opened', () => {
      renderBlock(<PeriodBlock anchor={new Date('2026-01-05')} scale="day" adapter={dummyAdapter} />)
      expect(usePeriod).toHaveBeenCalledWith(
        expect.objectContaining({ date: '2026-01-05', scale: 'day', includeSubPeriods: false }),
      )
    })
  })
})
