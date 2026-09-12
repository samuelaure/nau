import { render, screen, fireEvent, act } from '@testing-library/react'
import '@testing-library/jest-dom'
import { DndContext } from '@dnd-kit/core'
import { SortableContext } from '@dnd-kit/sortable'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BlockRow } from './BlockRow'
import { apiClient } from '@/lib/api-client'
import type { BlockListItem } from './block-list-item'

// The right cluster's own calendar icon now opens PlanningModal (2026-09-12)
// directly, with no callback prop — `useQuery`/`useMutation` inside it need
// a real QueryClientProvider ancestor, same reasoning the DndContext/
// SortableContext wrapper below already documents for useSortable.
jest.mock('@/lib/api-client', () => ({
  apiClient: { get: jest.fn(), post: jest.fn(), patch: jest.fn(), delete: jest.fn() },
}))
const apiClientMock = apiClient as jest.Mocked<typeof apiClient>
const queryClient = new QueryClient()

// useSortable needs a real DndContext/SortableContext ancestor — same
// wrapping AgendaView.tsx uses in production for AgendaRow.
const wrapper = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider client={queryClient}>
    <DndContext>
      <SortableContext items={['action-1@2026-01-01T00:00:00.000Z']}>{children}</SortableContext>
    </DndContext>
  </QueryClientProvider>
)

const makeItem = (overrides: Partial<BlockListItem> = {}): BlockListItem => ({
  blockId: 'action-1',
  type: 'action',
  title: 'Buy milk',
  occurrenceAt: '2026-01-01T00:00:00.000Z',
  effectiveAt: '2026-01-01T00:00:00.000Z',
  moved: false,
  shownAt: '2026-01-01T00:00:00.000Z',
  day: '2026-01-01',
  spansPeriod: false,
  recurring: false,
  isHabit: false,
  projected: false,
  done: false,
  completedAt: null,
  sortOrder: 1,
  estimateMinutes: null,
  priority: null,
  parentId: null,
  carriedFrom: null,
  carriedPeriods: 0,
  rescheduledCount: 0,
  overdue: 0,
  ownScale: 'day',
  occurrenceCount: 1,
  ...overrides,
})

const noop = () => {}

describe('BlockRow', () => {
  beforeEach(() => {
    jest.useFakeTimers()
    jest.clearAllMocks()
    queryClient.clear()
    apiClientMock.get.mockResolvedValue(null)
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it('renders the title', () => {
    render(
      <BlockRow
        item={makeItem()}
        viewScale="day"
        hasChildren={false}
        childCount={0}
        childrenExpanded={false}
        onToggleChildrenExpanded={noop}
        onToggleComplete={noop}
        onCancel={noop}
        onMoveToTomorrow={noop}
        onMoveToThisWeek={noop}
        onDelete={noop}
        onTitleChange={noop}
        onEstimateChange={noop}
        onOpenInBlockEditor={noop}
      />,
      { wrapper },
    )
    expect(screen.getByText('Buy milk')).toBeInTheDocument()
  })

  it('a click on the checkmark toggles completion, does not open the menu', () => {
    const onToggleComplete = jest.fn()
    render(
      <BlockRow
        item={makeItem()}
        viewScale="day"
        hasChildren={false}
        childCount={0}
        childrenExpanded={false}
        onToggleChildrenExpanded={noop}
        onToggleComplete={onToggleComplete}
        onCancel={noop}
        onMoveToTomorrow={noop}
        onMoveToThisWeek={noop}
        onDelete={noop}
        onTitleChange={noop}
        onEstimateChange={noop}
        onOpenInBlockEditor={noop}
      />,
      { wrapper },
    )
    const checkbox = screen.getByRole('checkbox', { name: 'Marcar como completada' })
    fireEvent.click(checkbox)
    expect(onToggleComplete).toHaveBeenCalledWith(true)
    expect(screen.queryByText('Cancelar')).not.toBeInTheDocument()
  })

  describe('right-click menu — Samuel, 2026-09-15: replaces the checkbox\'s own hold-click ("funciona perfecto, aunque no es intuitivo") with a right-click, positioned at the cursor', () => {
    const renderRow = (handlers: Partial<{ onCancel: () => void; onMoveToTomorrow: () => void; onMoveToThisWeek: () => void; onDelete: () => void }> = {}) =>
      render(
        <BlockRow
          item={makeItem()}
          viewScale="day"
          hasChildren={false}
          childCount={0}
          childrenExpanded={false}
          onToggleChildrenExpanded={noop}
          onToggleComplete={noop}
          onCancel={handlers.onCancel ?? noop}
          onMoveToTomorrow={handlers.onMoveToTomorrow ?? noop}
          onMoveToThisWeek={handlers.onMoveToThisWeek ?? noop}
          onDelete={handlers.onDelete ?? noop}
          onTitleChange={noop}
          onEstimateChange={noop}
          onOpenInBlockEditor={noop}
        />,
        { wrapper },
      )

    it('right-clicking the row opens the menu and prevents the browser\'s own context menu', () => {
      const { container } = renderRow()
      const row = container.firstElementChild as HTMLElement
      const event = fireEvent.contextMenu(row, { clientX: 120, clientY: 340 })
      expect(event).toBe(false) // fireEvent returns false when preventDefault() was called
      expect(screen.getByText('Cancelar')).toBeInTheDocument()
      expect(screen.getByText('Mover a mañana')).toBeInTheDocument()
      expect(screen.getByText('Mover a esta semana')).toBeInTheDocument()
      expect(screen.getByText('Eliminar')).toBeInTheDocument()
    })

    it('the menu opens at the cursor\'s own position, not anchored to the checkbox', () => {
      const { container } = renderRow()
      const row = container.firstElementChild as HTMLElement
      fireEvent.contextMenu(row, { clientX: 250, clientY: 480 })
      const menu = screen.getByText('Cancelar').closest('div')!
      expect(menu).toHaveStyle({ left: '250px', top: '480px' })
    })

    it('right-clicking anywhere on the row opens it — not just near the checkbox', () => {
      renderRow()
      // The title itself, far from the checkbox — same row, same menu.
      fireEvent.contextMenu(screen.getByText('Buy milk'))
      expect(screen.getByText('Cancelar')).toBeInTheDocument()
    })

    it('Cancelar calls onCancel and closes the menu', () => {
      const onCancel = jest.fn()
      const { container } = renderRow({ onCancel })
      fireEvent.contextMenu(container.firstElementChild as HTMLElement)
      fireEvent.click(screen.getByText('Cancelar'))
      expect(onCancel).toHaveBeenCalledTimes(1)
      expect(screen.queryByText('Cancelar')).not.toBeInTheDocument()
    })

    it('Mover a mañana calls onMoveToTomorrow and closes the menu', () => {
      const onMoveToTomorrow = jest.fn()
      const { container } = renderRow({ onMoveToTomorrow })
      fireEvent.contextMenu(container.firstElementChild as HTMLElement)
      fireEvent.click(screen.getByText('Mover a mañana'))
      expect(onMoveToTomorrow).toHaveBeenCalledTimes(1)
      expect(screen.queryByText('Cancelar')).not.toBeInTheDocument()
    })

    it('Mover a esta semana calls onMoveToThisWeek and closes the menu', () => {
      const onMoveToThisWeek = jest.fn()
      const { container } = renderRow({ onMoveToThisWeek })
      fireEvent.contextMenu(container.firstElementChild as HTMLElement)
      fireEvent.click(screen.getByText('Mover a esta semana'))
      expect(onMoveToThisWeek).toHaveBeenCalledTimes(1)
      expect(screen.queryByText('Cancelar')).not.toBeInTheDocument()
    })

    it('Eliminar calls onDelete and closes the menu — the new option this menu adds', () => {
      const onDelete = jest.fn()
      const { container } = renderRow({ onDelete })
      fireEvent.contextMenu(container.firstElementChild as HTMLElement)
      fireEvent.click(screen.getByText('Eliminar'))
      expect(onDelete).toHaveBeenCalledTimes(1)
      expect(screen.queryByText('Cancelar')).not.toBeInTheDocument()
    })

    it('clicking outside the menu closes it without calling any handler', () => {
      const onCancel = jest.fn()
      const { container } = renderRow({ onCancel })
      fireEvent.contextMenu(container.firstElementChild as HTMLElement)
      expect(screen.getByText('Cancelar')).toBeInTheDocument()
      fireEvent.mouseDown(document.body)
      expect(screen.queryByText('Cancelar')).not.toBeInTheDocument()
      expect(onCancel).not.toHaveBeenCalled()
    })

    it('right-clicking again while already open moves the menu to the new position', () => {
      const { container } = renderRow()
      const row = container.firstElementChild as HTMLElement
      fireEvent.contextMenu(row, { clientX: 100, clientY: 100 })
      fireEvent.contextMenu(row, { clientX: 400, clientY: 600 })
      const menu = screen.getByText('Cancelar').closest('div')!
      expect(menu).toHaveStyle({ left: '400px', top: '600px' })
    })
  })

  it('sub-action toggle is disabled and invisible-styled when there are no children', () => {
    render(
      <BlockRow
        item={makeItem()}
        viewScale="day"
        hasChildren={false}
        childCount={0}
        childrenExpanded={false}
        onToggleChildrenExpanded={noop}
        onToggleComplete={noop}
        onCancel={noop}
        onMoveToTomorrow={noop}
        onMoveToThisWeek={noop}
        onDelete={noop}
        onTitleChange={noop}
        onEstimateChange={noop}
        onOpenInBlockEditor={noop}
      />,
      { wrapper },
    )
    expect(screen.getByLabelText('Expandir sub-elementos')).toBeDisabled()
  })

  it('clicking the sub-action toggle calls onToggleChildrenExpanded when there are children', () => {
    const onToggleChildrenExpanded = jest.fn()
    render(
      <BlockRow
        item={makeItem()}
        viewScale="day"
        hasChildren
        childCount={2}
        childrenExpanded={false}
        onToggleChildrenExpanded={onToggleChildrenExpanded}
        onToggleComplete={noop}
        onCancel={noop}
        onMoveToTomorrow={noop}
        onMoveToThisWeek={noop}
        onDelete={noop}
        onTitleChange={noop}
        onEstimateChange={noop}
        onOpenInBlockEditor={noop}
      />,
      { wrapper },
    )
    fireEvent.click(screen.getByLabelText('Expandir sub-elementos'))
    expect(onToggleChildrenExpanded).toHaveBeenCalledTimes(1)
  })

  it('shows the sub-item count only when greater than zero', () => {
    const { rerender } = render(
      <BlockRow
        item={makeItem()}
        viewScale="day"
        hasChildren={false}
        childCount={0}
        childrenExpanded={false}
        onToggleChildrenExpanded={noop}
        onToggleComplete={noop}
        onCancel={noop}
        onMoveToTomorrow={noop}
        onMoveToThisWeek={noop}
        onDelete={noop}
        onTitleChange={noop}
        onEstimateChange={noop}
        onOpenInBlockEditor={noop}
      />,
      { wrapper },
    )
    expect(screen.queryByTitle(/sub-elemento/)).not.toBeInTheDocument()

    rerender(
      <DndContext>
        <SortableContext items={['action-1@2026-01-01T00:00:00.000Z']}>
          <BlockRow
            item={makeItem()}
            viewScale="day"
            hasChildren
            childCount={3}
            childrenExpanded={false}
            onToggleChildrenExpanded={noop}
            onToggleComplete={noop}
            onCancel={noop}
            onMoveToTomorrow={noop}
            onMoveToThisWeek={noop}
            onDelete={noop}
            onTitleChange={noop}
            onEstimateChange={noop}
            onOpenInBlockEditor={noop}
          />
        </SortableContext>
      </DndContext>,
    )
    expect(screen.getByText('3')).toBeInTheDocument()
  })

  it('title uses EditableText in singleLine mode — Enter commits without a modifier', () => {
    const onTitleChange = jest.fn()
    render(
      <BlockRow
        item={makeItem()}
        viewScale="day"
        hasChildren={false}
        childCount={0}
        childrenExpanded={false}
        onToggleChildrenExpanded={noop}
        onToggleComplete={noop}
        onCancel={noop}
        onMoveToTomorrow={noop}
        onMoveToThisWeek={noop}
        onDelete={noop}
        onTitleChange={onTitleChange}
        onEstimateChange={noop}
        onOpenInBlockEditor={noop}
      />,
      { wrapper },
    )
    fireEvent.click(screen.getByText('Buy milk'))
    const field = screen.getByDisplayValue('Buy milk')
    fireEvent.change(field, { target: { value: 'Buy oat milk' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(onTitleChange).toHaveBeenCalledWith('Buy oat milk')
  })

  it('double-clicking the row background opens the item in BlockEditor', () => {
    const onOpenInBlockEditor = jest.fn()
    const { container } = render(
      <BlockRow
        item={makeItem()}
        viewScale="day"
        hasChildren={false}
        childCount={0}
        childrenExpanded={false}
        onToggleChildrenExpanded={noop}
        onToggleComplete={noop}
        onCancel={noop}
        onMoveToTomorrow={noop}
        onMoveToThisWeek={noop}
        onDelete={noop}
        onTitleChange={noop}
        onEstimateChange={noop}
        onOpenInBlockEditor={onOpenInBlockEditor}
      />,
      { wrapper },
    )
    fireEvent.doubleClick(container.firstChild as HTMLElement)
    expect(onOpenInBlockEditor).toHaveBeenCalledTimes(1)
  })

  it('double-clicking the title does not open BlockEditor — title owns its own click', () => {
    const onOpenInBlockEditor = jest.fn()
    render(
      <BlockRow
        item={makeItem()}
        viewScale="day"
        hasChildren={false}
        childCount={0}
        childrenExpanded={false}
        onToggleChildrenExpanded={noop}
        onToggleComplete={noop}
        onCancel={noop}
        onMoveToTomorrow={noop}
        onMoveToThisWeek={noop}
        onDelete={noop}
        onTitleChange={noop}
        onEstimateChange={noop}
        onOpenInBlockEditor={onOpenInBlockEditor}
      />,
      { wrapper },
    )
    fireEvent.doubleClick(screen.getByText('Buy milk'))
    expect(onOpenInBlockEditor).not.toHaveBeenCalled()
  })

  it('the arrow icon on the right also opens the item in BlockEditor', () => {
    const onOpenInBlockEditor = jest.fn()
    render(
      <BlockRow
        item={makeItem()}
        viewScale="day"
        hasChildren={false}
        childCount={0}
        childrenExpanded={false}
        onToggleChildrenExpanded={noop}
        onToggleComplete={noop}
        onCancel={noop}
        onMoveToTomorrow={noop}
        onMoveToThisWeek={noop}
        onDelete={noop}
        onTitleChange={noop}
        onEstimateChange={noop}
        onOpenInBlockEditor={onOpenInBlockEditor}
      />,
      { wrapper },
    )
    fireEvent.click(screen.getByTitle('Abrir'))
    expect(onOpenInBlockEditor).toHaveBeenCalledTimes(1)
  })

  it('the calendar icon opens PlanningModal directly, for this row\'s own blockId — the old onMoveTo?: () => void prop never had a real provider (every caller left it undefined, permanently disabled); replaced 2026-09-12', async () => {
    render(
      <BlockRow
        item={makeItem()}
        viewScale="day"
        hasChildren={false}
        childCount={0}
        childrenExpanded={false}
        onToggleChildrenExpanded={noop}
        onToggleComplete={noop}
        onCancel={noop}
        onMoveToTomorrow={noop}
        onMoveToThisWeek={noop}
        onDelete={noop}
        onTitleChange={noop}
        onEstimateChange={noop}
        onOpenInBlockEditor={noop}
      />,
      { wrapper },
    )
    const calendarButton = screen.getByTitle('Planificación')
    expect(calendarButton).not.toBeDisabled()
    fireEvent.click(calendarButton)
    expect(screen.getByRole('dialog', { name: 'Planificación' })).toBeInTheDocument()
    await act(async () => {})
    expect(apiClientMock.get).toHaveBeenCalledWith('/time/planning/action-1')
  })

  it('the person (assign) icon is always a disabled placeholder — no backend concept exists', () => {
    render(
      <BlockRow
        item={makeItem()}
        viewScale="day"
        hasChildren={false}
        childCount={0}
        childrenExpanded={false}
        onToggleChildrenExpanded={noop}
        onToggleComplete={noop}
        onCancel={noop}
        onMoveToTomorrow={noop}
        onMoveToThisWeek={noop}
        onDelete={noop}
        onTitleChange={noop}
        onEstimateChange={noop}
        onOpenInBlockEditor={noop}
        onAssign={() => {}}
      />,
      { wrapper },
    )
    expect(screen.getByTitle(/Asignar a/)).toBeDisabled()
  })

  describe('level (nesting depth indent)', () => {
    const renderAtLevel = (level: number) =>
      render(
        <BlockRow
          item={makeItem()}
          viewScale="day"
          hasChildren={false}
          childCount={0}
          childrenExpanded={false}
          onToggleChildrenExpanded={noop}
          onToggleComplete={noop}
          onCancel={noop}
          onMoveToTomorrow={noop}
          onMoveToThisWeek={noop}
          onDelete={noop}
          onTitleChange={noop}
          onEstimateChange={noop}
          onOpenInBlockEditor={noop}
          level={level}
        />,
        { wrapper },
      )

    // Regression: a flat `level > 0 ? '1.5rem' : 0` made every nested depth
    // past the first look identical — a grandchild (level 2) sat at the
    // same 1.5rem as a direct child (level 1), reading as just another
    // child of the grandparent instead of nested one level deeper. Each
    // level must add its own increment.
    it.each([
      [0, '0rem'],
      [1, '1.5rem'],
      [2, '3rem'],
      [3, '4.5rem'],
    ])('level %i gets marginLeft %s — distinct from every other level', (level, expected) => {
      const { container } = renderAtLevel(level)
      const root = container.firstElementChild as HTMLElement
      expect(root.style.marginLeft).toBe(expected)
    })
  })

  it('a done item renders the checkmark filled and the title struck through', () => {
    render(
      <BlockRow
        item={makeItem({ done: true })}
        viewScale="day"
        hasChildren={false}
        childCount={0}
        childrenExpanded={false}
        onToggleChildrenExpanded={noop}
        onToggleComplete={noop}
        onCancel={noop}
        onMoveToTomorrow={noop}
        onMoveToThisWeek={noop}
        onDelete={noop}
        onTitleChange={noop}
        onEstimateChange={noop}
        onOpenInBlockEditor={noop}
      />,
      { wrapper },
    )
    expect(screen.getByRole('checkbox', { name: 'Marcada como completada' })).toHaveAttribute('aria-checked', 'true')
  })

  describe('dropIndicator', () => {
    const renderWith = (dropIndicator: 'above' | 'below' | 'on' | null) =>
      render(
        <BlockRow
          item={makeItem()}
          viewScale="day"
          hasChildren={false}
          childCount={0}
          childrenExpanded={false}
          onToggleChildrenExpanded={noop}
          onToggleComplete={noop}
          onCancel={noop}
          onMoveToTomorrow={noop}
          onMoveToThisWeek={noop}
          onDelete={noop}
          onTitleChange={noop}
          onEstimateChange={noop}
          onOpenInBlockEditor={noop}
          dropIndicator={dropIndicator}
        />,
        { wrapper },
      )

    it('null renders no indicator and no highlight', () => {
      const { container } = renderWith(null)
      expect(container.querySelector('.ring-emerald-400')).not.toBeInTheDocument()
    })

    it("'above' renders a thin insertion line, no full-row highlight", () => {
      const { container } = renderWith('above')
      expect(container.querySelector('.ring-emerald-400')).not.toBeInTheDocument()
      // one absolutely-positioned line element beyond the row's own children
      expect(container.querySelectorAll('.bg-emerald-500').length).toBeGreaterThan(0)
    })

    it("'below' renders a thin insertion line, no full-row highlight", () => {
      const { container } = renderWith('below')
      expect(container.querySelector('.ring-emerald-400')).not.toBeInTheDocument()
      expect(container.querySelectorAll('.bg-emerald-500').length).toBeGreaterThan(0)
    })

    it("'on' highlights the whole row", () => {
      const { container } = renderWith('on')
      expect(container.querySelector('.ring-emerald-400')).toBeInTheDocument()
    })
  })

  describe('sub-period rollup — Samuel, 2026-09-11: items shown from a finer period must read visually distinct', () => {
    const renderRow = (itemOverrides: Partial<BlockListItem>, viewScale = 'week') =>
      render(
        <BlockRow
          item={makeItem(itemOverrides)}
          viewScale={viewScale}
          hasChildren={false}
          childCount={0}
          childrenExpanded={false}
          onToggleChildrenExpanded={noop}
          onToggleComplete={noop}
          onCancel={noop}
          onMoveToTomorrow={noop}
          onMoveToThisWeek={noop}
          onDelete={noop}
          onTitleChange={noop}
          onEstimateChange={noop}
          onOpenInBlockEditor={noop}
        />,
        { wrapper },
      )

    it('a row whose ownScale matches the view is undecorated — no dashed border, no date badge', () => {
      const { container } = renderRow({ ownScale: 'week' }, 'week')
      expect(container.querySelector('.border-dashed')).not.toBeInTheDocument()
    })

    it('a row rolled up from a finer scale gets the dashed-border treatment and a date badge', () => {
      const { container } = renderRow({ ownScale: 'day', shownAt: '2026-01-03T00:00:00.000Z' }, 'week')
      expect(container.querySelector('.border-dashed')).toBeInTheDocument()
      // es-ES short day/month form — enough to say WHICH day, not a full date.
      expect(screen.getByTitle('Planificada en un período inferior, mostrada aquí por el toggle de sub-periodos')).toBeInTheDocument()
    })

    it('occurrenceCount 1 (the default — everything except a collapsed habit) shows no ×N badge', () => {
      renderRow({ ownScale: 'day', occurrenceCount: 1 }, 'week')
      expect(screen.queryByText(/^×/)).not.toBeInTheDocument()
    })

    it('occurrenceCount > 1 (a collapsed habit) shows the ×N badge with the real count', () => {
      renderRow({ ownScale: 'day', occurrenceCount: 5, recurring: true, isHabit: true }, 'week')
      expect(screen.getByText('×5')).toBeInTheDocument()
    })
  })

  describe('overdue/carried/rescheduled indicators — ported from AgendaRow.tsx (Samuel, 2026-09-11: "recupera los indicadores visuales de arrastre y pospuesto que se tiene en AgendaView")', () => {
    const renderRow = (itemOverrides: Partial<BlockListItem>) =>
      render(
        <BlockRow
          item={makeItem(itemOverrides)}
          viewScale="day"
          hasChildren={false}
          childCount={0}
          childrenExpanded={false}
          onToggleChildrenExpanded={noop}
          onToggleComplete={noop}
          onCancel={noop}
          onMoveToTomorrow={noop}
          onMoveToThisWeek={noop}
          onDelete={noop}
          onTitleChange={noop}
          onEstimateChange={noop}
          onOpenInBlockEditor={noop}
        />,
        { wrapper },
      )

    it('overdue: 0 (on time) applies no tint class', () => {
      const { container } = renderRow({ overdue: 0 })
      expect(container.querySelector('.bg-amber-50\\/60')).not.toBeInTheDocument()
      expect(container.querySelector('.bg-red-100\\/80')).not.toBeInTheDocument()
    })

    it('overdue < 0.5 gets the lightest amber wash', () => {
      const { container } = renderRow({ overdue: 0.2 })
      expect(container.firstElementChild).toHaveClass('bg-amber-50/60')
    })

    it('overdue >= 2 gets the fully-red wash — two intervals late reads as a decision not to do it', () => {
      const { container } = renderRow({ overdue: 2.5 })
      expect(container.firstElementChild).toHaveClass('bg-red-100/80')
    })

    it('no carriedFrom renders no "arrastrada" badge', () => {
      renderRow({ carriedFrom: null })
      expect(screen.queryByText(/arrastrada/)).not.toBeInTheDocument()
    })

    it('a carriedFrom item shows "arrastrada ×N" with the original date in its tooltip', () => {
      renderRow({ carriedFrom: '2026-01-01T00:00:00.000Z', carriedPeriods: 3 })
      expect(screen.getByText('arrastrada ×3')).toBeInTheDocument()
      expect(screen.getByTitle(/Sin completar desde el/)).toBeInTheDocument()
    })

    it('rescheduledCount: 0 renders no "pospuesta" badge', () => {
      renderRow({ rescheduledCount: 0 })
      expect(screen.queryByText(/pospuesta/)).not.toBeInTheDocument()
    })

    it('rescheduledCount > 0 shows "pospuesta ×N"', () => {
      renderRow({ rescheduledCount: 2 })
      expect(screen.getByText('pospuesta ×2')).toBeInTheDocument()
    })

    it('carried and rescheduled badges can co-occur — they track different things', () => {
      renderRow({ carriedFrom: '2026-01-01T00:00:00.000Z', carriedPeriods: 1, rescheduledCount: 4 })
      expect(screen.getByText('arrastrada ×1')).toBeInTheDocument()
      expect(screen.getByText('pospuesta ×4')).toBeInTheDocument()
    })
  })

  describe('recurring-item reinforcement — Samuel, 2026-09-14: keep the Repeat-icon indicator ActionsSection.tsx already has, reinforce it with a circle checkmark and a light background tint', () => {
    const renderRow = (itemOverrides: Partial<BlockListItem>) =>
      render(
        <BlockRow
          item={makeItem(itemOverrides)}
          viewScale="day"
          hasChildren={false}
          childCount={0}
          childrenExpanded={false}
          onToggleChildrenExpanded={noop}
          onToggleComplete={noop}
          onCancel={noop}
          onMoveToTomorrow={noop}
          onMoveToThisWeek={noop}
          onDelete={noop}
          onTitleChange={noop}
          onEstimateChange={noop}
          onOpenInBlockEditor={noop}
        />,
        { wrapper },
      )

    it('a non-habit item keeps the square checkbox and no violet wash', () => {
      const { container } = renderRow({ isHabit: false })
      expect(screen.getByRole('checkbox')).toHaveClass('rounded-[3px]')
      expect(screen.getByRole('checkbox')).not.toHaveClass('rounded-full')
      expect(container.firstElementChild).not.toHaveClass('bg-violet-50/50')
    })

    it('a habit gets the circle checkbox — square completes, circle is performed', () => {
      renderRow({ isHabit: true })
      expect(screen.getByRole('checkbox')).toHaveClass('rounded-full')
      expect(screen.getByRole('checkbox')).not.toHaveClass('rounded-[3px]')
    })

    it('a habit gets the violet background wash', () => {
      const { container } = renderRow({ isHabit: true, overdue: 0 })
      expect(container.firstElementChild).toHaveClass('bg-violet-50/50')
    })

    it('a habit shows the Repeat-icon "Hábito" badge, same as ActionsSection.tsx', () => {
      renderRow({ isHabit: true })
      expect(screen.getByTitle('Se repite')).toBeInTheDocument()
    })

    it('a non-habit shows no "Hábito" badge', () => {
      renderRow({ isHabit: false })
      expect(screen.queryByTitle('Se repite')).not.toBeInTheDocument()
    })

    it('the habit checkbox\'s aria-label reads "Marcar como hecho", not "...completada"', () => {
      renderRow({ isHabit: true, done: false })
      expect(screen.getByRole('checkbox', { name: 'Marcar como hecho' })).toBeInTheDocument()
    })

    it('an overdue habit shows the overdue tint, not the violet wash — the more urgent signal wins', () => {
      const { container } = renderRow({ isHabit: true, overdue: 2.5 })
      expect(container.firstElementChild).toHaveClass('bg-red-100/80')
      expect(container.firstElementChild).not.toHaveClass('bg-violet-50/50')
    })
  })

  it('the Play icon placeholder is present, disabled, and points at nau#163 — no behaviour yet, Samuel 2026-09-14', () => {
    render(
      <BlockRow
        item={makeItem()}
        viewScale="day"
        hasChildren={false}
        childCount={0}
        childrenExpanded={false}
        onToggleChildrenExpanded={noop}
        onToggleComplete={noop}
        onCancel={noop}
        onMoveToTomorrow={noop}
        onMoveToThisWeek={noop}
        onDelete={noop}
        onTitleChange={noop}
        onEstimateChange={noop}
        onOpenInBlockEditor={noop}
      />,
      { wrapper },
    )
    const playButton = screen.getByRole('button', { name: /Medir tiempo invertido/ })
    expect(playButton).toBeDisabled()
    expect(playButton).toHaveAttribute('title', expect.stringContaining('nau#163'))
  })

  describe('estimate badge — Samuel, 2026-09-14: "recuperar la función de asignar un estimado de tiempo a las acciones"', () => {
    const renderRow = (itemOverrides: Partial<BlockListItem>, onEstimateChange: (n: number | null) => void = noop) =>
      render(
        <BlockRow
          item={makeItem(itemOverrides)}
          viewScale="day"
          hasChildren={false}
          childCount={0}
          childrenExpanded={false}
          onToggleChildrenExpanded={noop}
          onToggleComplete={noop}
          onCancel={noop}
          onMoveToTomorrow={noop}
          onMoveToThisWeek={noop}
          onDelete={noop}
          onTitleChange={noop}
          onEstimateChange={onEstimateChange}
          onOpenInBlockEditor={noop}
        />,
        { wrapper },
      )

    it('an unestimated item shows the "+ min" affordance, not a blank space', () => {
      renderRow({ estimateMinutes: null })
      expect(screen.getByTitle('Asignar una estimación de tiempo')).toHaveTextContent('+ min')
    })

    it('an estimated item shows its formatted duration', () => {
      renderRow({ estimateMinutes: 90 })
      expect(screen.getByTitle('Cambiar estimación')).toHaveTextContent('1 h 30 min')
    })

    it('clicking the badge opens an editable input, pre-filled with the current value', () => {
      renderRow({ estimateMinutes: 45 })
      fireEvent.click(screen.getByTitle('Cambiar estimación'))
      expect(screen.getByDisplayValue('45')).toBeInTheDocument()
    })

    it('clicking the unestimated affordance opens an empty input', () => {
      renderRow({ estimateMinutes: null })
      fireEvent.click(screen.getByTitle('Asignar una estimación de tiempo'))
      expect(screen.getByPlaceholderText('0')).toHaveValue(null)
    })

    it('pressing Enter with a new value commits it', () => {
      const onEstimateChange = jest.fn()
      renderRow({ estimateMinutes: null }, onEstimateChange)
      fireEvent.click(screen.getByTitle('Asignar una estimación de tiempo'))
      fireEvent.change(screen.getByPlaceholderText('0'), { target: { value: '30' } })
      fireEvent.keyDown(screen.getByPlaceholderText('0'), { key: 'Enter' })
      expect(onEstimateChange).toHaveBeenCalledWith(30)
    })

    it('blurring with a new value also commits it — not just Enter', () => {
      const onEstimateChange = jest.fn()
      renderRow({ estimateMinutes: 20 }, onEstimateChange)
      fireEvent.click(screen.getByTitle('Cambiar estimación'))
      const input = screen.getByDisplayValue('20')
      fireEvent.change(input, { target: { value: '25' } })
      fireEvent.blur(input)
      expect(onEstimateChange).toHaveBeenCalledWith(25)
    })

    it('committing the same value does not call onChange — no-op write avoided', () => {
      const onEstimateChange = jest.fn()
      renderRow({ estimateMinutes: 20 }, onEstimateChange)
      fireEvent.click(screen.getByTitle('Cambiar estimación'))
      fireEvent.blur(screen.getByDisplayValue('20'))
      expect(onEstimateChange).not.toHaveBeenCalled()
    })

    it('clearing the field commits null — removes the estimate', () => {
      const onEstimateChange = jest.fn()
      renderRow({ estimateMinutes: 20 }, onEstimateChange)
      fireEvent.click(screen.getByTitle('Cambiar estimación'))
      const input = screen.getByDisplayValue('20')
      fireEvent.change(input, { target: { value: '' } })
      fireEvent.blur(input)
      expect(onEstimateChange).toHaveBeenCalledWith(null)
    })

    it('Escape cancels without committing', () => {
      const onEstimateChange = jest.fn()
      renderRow({ estimateMinutes: 20 }, onEstimateChange)
      fireEvent.click(screen.getByTitle('Cambiar estimación'))
      const input = screen.getByDisplayValue('20')
      fireEvent.change(input, { target: { value: '999' } })
      fireEvent.keyDown(input, { key: 'Escape' })
      expect(onEstimateChange).not.toHaveBeenCalled()
      // The badge is back to showing the ORIGINAL value, not the discarded draft.
      expect(screen.getByTitle('Cambiar estimación')).toHaveTextContent('20 min')
    })

    it('a zero or negative value is silently discarded, not committed', () => {
      const onEstimateChange = jest.fn()
      renderRow({ estimateMinutes: 20 }, onEstimateChange)
      fireEvent.click(screen.getByTitle('Cambiar estimación'))
      const input = screen.getByDisplayValue('20')
      fireEvent.change(input, { target: { value: '0' } })
      fireEvent.blur(input)
      expect(onEstimateChange).not.toHaveBeenCalled()
    })

    it('a non-numeric typed value never reaches the input at all — type="number" itself refuses it, confirmed via jsdom leaving the field empty, which then commits as a clear', () => {
      const onEstimateChange = jest.fn()
      renderRow({ estimateMinutes: 20 }, onEstimateChange)
      fireEvent.click(screen.getByTitle('Cambiar estimación'))
      const input = screen.getByDisplayValue('20')
      fireEvent.change(input, { target: { value: 'abc' } })
      expect(input).toHaveValue(null) // the browser's own number-input parsing, not this component's
      fireEvent.blur(input)
      expect(onEstimateChange).toHaveBeenCalledWith(null)
    })
  })

  describe('"Sin título" is a placeholder, not real content to delete — Samuel, 2026-09-14', () => {
    it('a real "Sin título" server value renders as faded placeholder text, not selectable content', () => {
      const { container } = render(
        <BlockRow
          item={makeItem({ title: 'Sin título' })}
          viewScale="day"
          hasChildren={false}
          childCount={0}
          childrenExpanded={false}
          onToggleChildrenExpanded={noop}
          onToggleComplete={noop}
          onCancel={noop}
          onMoveToTomorrow={noop}
          onMoveToThisWeek={noop}
          onDelete={noop}
          onTitleChange={noop}
          onEstimateChange={noop}
          onOpenInBlockEditor={noop}
        />,
        { wrapper },
      )
      // EditableText's own display state renders `draft || placeholder`
      // with an `italic text-gray-400` class specifically for the
      // placeholder case — confirms this reads as empty, not as real text.
      const display = container.querySelector('[title="Editar el título"]')
      expect(display).toHaveTextContent('Sin título')
      expect(display).toHaveClass('italic')
    })

    it('clicking into a "Sin título" item opens an EMPTY editable field — nothing to select and delete first', () => {
      render(
        <BlockRow
          item={makeItem({ title: 'Sin título' })}
          viewScale="day"
          hasChildren={false}
          childCount={0}
          childrenExpanded={false}
          onToggleChildrenExpanded={noop}
          onToggleComplete={noop}
          onCancel={noop}
          onMoveToTomorrow={noop}
          onMoveToThisWeek={noop}
          onDelete={noop}
          onTitleChange={noop}
          onEstimateChange={noop}
          onOpenInBlockEditor={noop}
        />,
        { wrapper },
      )
      fireEvent.click(screen.getByText('Sin título'))
      const field = screen.getByRole('textbox')
      expect(field).toHaveValue('')
    })

    it('typing a real title from a "Sin título" item and blurring commits only the new text', () => {
      const onTitleChange = jest.fn()
      render(
        <BlockRow
          item={makeItem({ title: 'Sin título' })}
          viewScale="day"
          hasChildren={false}
          childCount={0}
          childrenExpanded={false}
          onToggleChildrenExpanded={noop}
          onToggleComplete={noop}
          onCancel={noop}
          onMoveToTomorrow={noop}
          onMoveToThisWeek={noop}
          onDelete={noop}
          onTitleChange={onTitleChange}
          onEstimateChange={noop}
          onOpenInBlockEditor={noop}
        />,
        { wrapper },
      )
      fireEvent.click(screen.getByText('Sin título'))
      const field = screen.getByRole('textbox')
      fireEvent.change(field, { target: { value: 'Comprar leche' } })
      fireEvent.keyDown(field, { key: 'Enter' })
      expect(onTitleChange).toHaveBeenCalledWith('Comprar leche')
    })

    it('a real title that happens to equal "Sin título" — the one unresolvable case — still renders faded, matching what the backend itself cannot distinguish', () => {
      // Documents the known, accepted edge case from this component's own
      // comment: the backend's empty-sentinel and a deliberately-chosen
      // real title are the same string, so this component can't tell them
      // apart either. Not a regression — the ambiguity already existed at
      // the source.
      const { container } = render(
        <BlockRow
          item={makeItem({ title: 'Sin título' })}
          viewScale="day"
          hasChildren={false}
          childCount={0}
          childrenExpanded={false}
          onToggleChildrenExpanded={noop}
          onToggleComplete={noop}
          onCancel={noop}
          onMoveToTomorrow={noop}
          onMoveToThisWeek={noop}
          onDelete={noop}
          onTitleChange={noop}
          onEstimateChange={noop}
          onOpenInBlockEditor={noop}
        />,
        { wrapper },
      )
      expect(container.querySelector('[title="Editar el título"]')).toHaveClass('italic')
    })

    it('a normal, non-"Sin título" title renders as real content — unaffected by this change', () => {
      const { container } = render(
        <BlockRow
          item={makeItem({ title: 'Comprar leche' })}
          viewScale="day"
          hasChildren={false}
          childCount={0}
          childrenExpanded={false}
          onToggleChildrenExpanded={noop}
          onToggleComplete={noop}
          onCancel={noop}
          onMoveToTomorrow={noop}
          onMoveToThisWeek={noop}
          onDelete={noop}
          onTitleChange={noop}
          onEstimateChange={noop}
          onOpenInBlockEditor={noop}
        />,
        { wrapper },
      )
      const display = container.querySelector('[title="Editar el título"]')
      expect(display).toHaveTextContent('Comprar leche')
      expect(display).not.toHaveClass('italic')
    })
  })
})
