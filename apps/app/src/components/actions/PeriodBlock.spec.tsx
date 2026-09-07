import { render, screen, fireEvent } from '@testing-library/react'
import '@testing-library/jest-dom'
import { PeriodBlock } from './PeriodBlock'
import { usePeriodAt } from '@/core/periods/use-periods'
import { useActiveWorkspaceId } from '@/core/identity/workspace-store'
import { ActionsDragProvider, type ActionsDragApi } from './actions-drag-context'

jest.mock('@/core/periods/use-periods')
jest.mock('@/core/identity/workspace-store')

// ActionsListView is specced on its own (ActionsListView.spec.tsx) — this
// isolates PeriodBlock's own logic (open/closed, drill-down, one level of
// sub-periods, header-as-drop-target) from the leaf list it mounts, same
// pattern ActionsListView.spec.tsx uses for BlockEditor.
jest.mock('./ActionsListView', () => ({
  ActionsListView: ({ anchor, scale }: { anchor: Date; scale: string }) => (
    <div data-testid="actions-list-view">{`${scale}:${anchor.toISOString()}`}</div>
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
  const api: ActionsDragApi = {
    registerPeriod: jest.fn(),
    unregisterPeriod: jest.fn(),
    dropTarget: null,
    dropIndicatorFor: () => null,
  }
  return render(<ActionsDragProvider value={api}>{ui}</ActionsDragProvider>)
}

describe('PeriodBlock', () => {
  beforeEach(() => {
    useActiveWorkspaceIdMock.mockReturnValue('ws-1')
    usePeriodAtMock.mockReturnValue({ data: { period: makePeriod(), timezone: 'UTC' } })
  })

  afterEach(() => jest.clearAllMocks())

  it('renders nothing while the period has not resolved yet', () => {
    usePeriodAtMock.mockReturnValue({ data: undefined })
    const { container } = renderBlock(<PeriodBlock anchor={new Date('2026-01-01')} scale="day" />)
    expect(container).toBeEmptyDOMElement()
  })

  it('renders nothing when Time genuinely has no period at this anchor/scale', () => {
    usePeriodAtMock.mockReturnValue({ data: { period: null, timezone: 'UTC' } })
    const { container } = renderBlock(<PeriodBlock anchor={new Date('2026-01-01')} scale="day" />)
    expect(container).toBeEmptyDOMElement()
  })

  it('shows the period label, appending a custom title when set', () => {
    usePeriodAtMock.mockReturnValue({
      data: { period: makePeriod({ title: 'El encuentro' }), timezone: 'UTC' },
    })
    renderBlock(<PeriodBlock anchor={new Date('2026-01-01')} scale="day" />)
    expect(screen.getByText('jueves, 1 de enero de 2026 · El encuentro')).toBeInTheDocument()
  })

  it('prefixes the weekday name onto the label at day scale — Samuel, 2026-09-08', () => {
    // "2026-01-01" is a Thursday ("jueves").
    renderBlock(<PeriodBlock anchor={new Date('2026-01-01')} scale="day" />)
    expect(screen.getByText('jueves, 1 de enero de 2026')).toBeInTheDocument()
  })

  it('does NOT prefix a weekday at any scale coarser than day — a week/month has no single weekday to name', () => {
    usePeriodAtMock.mockReturnValue({
      data: { period: makePeriod({ scale: 'week', name: 'semana del 29 de dic al 4 de ene' } as never), timezone: 'UTC' },
    })
    renderBlock(<PeriodBlock anchor={new Date('2026-01-01')} scale="week" />)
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
    renderBlock(<PeriodBlock anchor={new Date('2026-01-01')} scale="day" />)
    expect(screen.getByText(/^viernes,/)).toBeInTheDocument()
  })

  it('opens by default when the period is the one being lived now', () => {
    const now = new Date('2026-01-01T12:00:00.000Z')
    jest.useFakeTimers().setSystemTime(now)
    renderBlock(<PeriodBlock anchor={new Date('2026-01-01')} scale="day" />)
    expect(screen.getByTestId('actions-list-view')).toBeInTheDocument()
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
      <ActionsDragProvider value={{ registerPeriod: jest.fn(), unregisterPeriod: jest.fn(), dropTarget: null, dropIndicatorFor: () => null }}>
        <PeriodBlock anchor={new Date('2026-01-01')} scale="day" />
      </ActionsDragProvider>,
    )
    expect(screen.queryByTestId('actions-list-view')).not.toBeInTheDocument()

    usePeriodAtMock.mockReturnValue({ data: { period: makePeriod(), timezone: 'UTC' } })
    rerender(
      <ActionsDragProvider value={{ registerPeriod: jest.fn(), unregisterPeriod: jest.fn(), dropTarget: null, dropIndicatorFor: () => null }}>
        <PeriodBlock anchor={new Date('2026-01-01')} scale="day" />
      </ActionsDragProvider>,
    )
    expect(screen.getByTestId('actions-list-view')).toBeInTheDocument()
    jest.useRealTimers()
  })

  it('stays closed by default for a period not being lived now', () => {
    const now = new Date('2026-03-01T12:00:00.000Z')
    jest.useFakeTimers().setSystemTime(now)
    renderBlock(<PeriodBlock anchor={new Date('2026-01-01')} scale="day" />)
    expect(screen.queryByTestId('actions-list-view')).not.toBeInTheDocument()
    jest.useRealTimers()
  })

  it('an open-ended period (to: null) is current from its start onward', () => {
    const now = new Date('2099-01-01T00:00:00.000Z')
    jest.useFakeTimers().setSystemTime(now)
    usePeriodAtMock.mockReturnValue({ data: { period: makePeriod({ to: null }), timezone: 'UTC' } })
    renderBlock(<PeriodBlock anchor={new Date('2026-01-01')} scale="day" />)
    expect(screen.getByTestId('actions-list-view')).toBeInTheDocument()
    jest.useRealTimers()
  })

  it('toggles open/closed on header click', () => {
    const now = new Date('2026-03-01T12:00:00.000Z')
    jest.useFakeTimers().setSystemTime(now)
    renderBlock(<PeriodBlock anchor={new Date('2026-01-01')} scale="day" />)
    expect(screen.queryByTestId('actions-list-view')).not.toBeInTheDocument()

    fireEvent.click(screen.getByText('jueves, 1 de enero de 2026'))
    expect(screen.getByTestId('actions-list-view')).toBeInTheDocument()

    fireEvent.click(screen.getByText('jueves, 1 de enero de 2026'))
    expect(screen.queryByTestId('actions-list-view')).not.toBeInTheDocument()
    jest.useRealTimers()
  })

  it('passes its own anchor/scale through to the ActionsListView it mounts', () => {
    usePeriodAtMock.mockReturnValue({
      data: { period: makePeriod({ scale: 'week' } as never), timezone: 'UTC' },
    })
    const anchor = new Date('2026-02-02T00:00:00.000Z')
    renderBlock(<PeriodBlock anchor={anchor} scale="week" onDrillDown={jest.fn()} />)
    // No weekday prefix — this block's own scale is 'week', not 'day'.
    fireEvent.click(screen.getByText('1 de enero de 2026'))
    expect(screen.getByTestId('actions-list-view')).toHaveTextContent(`week:${anchor.toISOString()}`)
  })

  it('shows a drill-down button only when a child scale and a handler both exist', () => {
    const { rerender } = renderBlock(<PeriodBlock anchor={new Date('2026-01-01')} scale="day" onDrillDown={jest.fn()} />)
    // 'day' has no declared child scale in Gregorian — no drill-down button.
    expect(screen.queryByTitle(/Ver por/)).not.toBeInTheDocument()

    const api: ActionsDragApi = { registerPeriod: jest.fn(), unregisterPeriod: jest.fn(), dropTarget: null, dropIndicatorFor: () => null }
    rerender(
      <ActionsDragProvider value={api}>
        <PeriodBlock anchor={new Date('2026-01-01')} scale="month" onDrillDown={jest.fn()} />
      </ActionsDragProvider>,
    )
    expect(screen.getByTitle('Ver por días')).toBeInTheDocument()

    rerender(
      <ActionsDragProvider value={api}>
        <PeriodBlock anchor={new Date('2026-01-01')} scale="month" />
      </ActionsDragProvider>,
    )
    expect(screen.queryByTitle(/Ver por/)).not.toBeInTheDocument()
  })

  it('drilling down calls onDrillDown with this block\'s own anchor and its child scale', () => {
    const onDrillDown = jest.fn()
    const anchor = new Date('2026-05-01T00:00:00.000Z')
    renderBlock(<PeriodBlock anchor={anchor} scale="month" onDrillDown={onDrillDown} />)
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
    renderBlock(<PeriodBlock anchor={new Date('2026-01-01')} scale="month" />)

    expect(screen.queryAllByTestId('actions-list-view')).toHaveLength(1) // just this block's own list
    fireEvent.click(screen.getByText('Días'))
    // Expanding reveals sub-PeriodBlocks, each mounting its own ActionsListView.
    expect(screen.queryAllByTestId('actions-list-view').length).toBeGreaterThan(1)
    jest.useRealTimers()
  })

  it('the header carries a stable data-period-drop-id, matching the same key ActionsListView registers under', () => {
    // ActionsPeriodStream's onDragStart snapshots this via
    // document.querySelector('[data-period-drop-id="..."]') — the header's
    // own equivalent of ActionRow's data-action-row-id.
    renderBlock(<PeriodBlock anchor={new Date('2026-01-01')} scale="day" />)
    expect(document.querySelector('[data-period-drop-id="period:day:2026-01-01"]')).toBeInTheDocument()
  })
})
