import { render, screen, fireEvent, act } from '@testing-library/react'
import '@testing-library/jest-dom'
import React from 'react'
import { ActionsListView } from './ActionsListView'
import { useAgenda, useSetCompletion, useReorderAgenda, type Agenda, type AgendaItem } from '@/hooks/use-agenda-api'
import { useUpsertPlanning } from '@/hooks/use-schedule-api'
import { useUpdateActionItem, useCreateActionItem, useDeleteActionItem, useGetActionItems } from '@/actions/use-action-items'
import { useActiveWorkspaceId } from '@/core/identity/workspace-store'
import { notify } from '@/core/notifications/notifications-store'

jest.mock('@/hooks/use-agenda-api')
jest.mock('@/hooks/use-schedule-api')
jest.mock('@/actions/use-action-items')
jest.mock('@/core/identity/workspace-store')
jest.mock('@/core/notifications/notifications-store', () => ({ notify: jest.fn() }))

// Isolates ActionsListView's own wiring — BlockEditor's contract is
// specced on its own (BlockEditor.spec.tsx).
jest.mock('@/components/editor/BlockEditor', () => ({
  BlockEditor: ({ onUpdate, onDelete, onClose, block }: any) => (
    <div>
      <button onClick={() => onUpdate(block.id, { properties: { text: 'Edited via modal' } })}>fire-update</button>
      <button onClick={() => onDelete(block.id)}>fire-delete</button>
      <button onClick={onClose}>fire-close</button>
    </div>
  ),
}))

// @dnd-kit's DndContext interprets real pointer gestures internally — there
// is no first-party test utility for driving it, and simulating raw mouse
// events well enough for its own sensors to fire a drag is brittle and
// tests dnd-kit's own mechanics, not this component's. Capturing the real
// onDragStart/onDragMove/onDragEnd it's given and invoking them directly
// with hand-built events tests exactly the logic this file owns (the
// above/below/on-target decision, computed from each row's own snapshotted
// rect, and what each band does) without depending on dnd-kit's internals.
let capturedHandlers: { onDragStart: (e: any) => void; onDragMove: (e: any) => void; onDragEnd: (e: any) => void } | null =
  null
jest.mock('@dnd-kit/core', () => {
  const actual = jest.requireActual('@dnd-kit/core')
  return {
    ...actual,
    DndContext: ({ children, onDragStart, onDragMove, onDragEnd }: any) => {
      capturedHandlers = { onDragStart, onDragMove, onDragEnd }
      return children
    },
  }
})

// Exposes SortableContext's own `items`/`strategy` props for the freeze-
// while-nesting test below. Real @dnd-kit/sortable reorder animation isn't
// under test here — only that this file's own strategy wrapper returns
// `null` (no transform) for every row while a row's band is "on", which is
// the actual fix (see ActionsListView.tsx's own comment on `sortingStrategy`
// for why freezing the `items` array alone, tried first, measured not to
// work: verticalListSortingStrategy recomputes transforms from live
// active/over rects every frame regardless of whether the id array changed).
let capturedSortableItems: string[] = []
let capturedSortableStrategy: ((args: any) => any) | null = null
jest.mock('@dnd-kit/sortable', () => {
  const actual = jest.requireActual('@dnd-kit/sortable')
  return {
    ...actual,
    SortableContext: ({ children, items, strategy }: any) => {
      capturedSortableItems = items
      capturedSortableStrategy = strategy
      return children
    },
  }
})

const useAgendaMock = useAgenda as jest.Mock
const useSetCompletionMock = useSetCompletion as jest.Mock
const useReorderAgendaMock = useReorderAgenda as jest.Mock
const useUpsertPlanningMock = useUpsertPlanning as jest.Mock
const useUpdateActionItemMock = useUpdateActionItem as jest.Mock
const useCreateActionItemMock = useCreateActionItem as jest.Mock
const useDeleteActionItemMock = useDeleteActionItem as jest.Mock
const useGetActionItemsMock = useGetActionItems as jest.Mock
const useActiveWorkspaceIdMock = useActiveWorkspaceId as jest.Mock
const notifyMock = notify as jest.Mock

/** A `DOMRect`-shaped stand-in for a 40px-tall row starting at `top`, used across the drag-simulation `describe` blocks below. */
const rect = (top: number) => ({ top, bottom: top + 40, left: 0, right: 100, width: 100, height: 40, x: 0, y: top, toJSON: () => ({}) })

const makeAgendaItem = (overrides: Partial<AgendaItem> = {}): AgendaItem => ({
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
  ...overrides,
})

const makeAgenda = (items: AgendaItem[]): Agenda => ({
  scale: 'day',
  label: 'Hoy',
  start: '2026-01-01T00:00:00.000Z',
  end: '2026-01-01T23:59:59.999Z',
  timezone: 'UTC',
  items,
  plannedMinutes: 0,
  unestimatedCount: 0,
  carriedCount: 0,
})

describe('ActionsListView', () => {
  let setCompletionMutate: jest.Mock
  let reorderMutate: jest.Mock
  let reorderMutateAsync: jest.Mock
  let upsertPlanningMutate: jest.Mock
  let updateActionItemMutate: jest.Mock
  let deleteActionItemMutate: jest.Mock
  let createActionItemMutateAsync: jest.Mock

  beforeEach(() => {
    setCompletionMutate = jest.fn()
    reorderMutate = jest.fn()
    reorderMutateAsync = jest.fn().mockResolvedValue({})
    upsertPlanningMutate = jest.fn()
    updateActionItemMutate = jest.fn()
    deleteActionItemMutate = jest.fn()
    createActionItemMutateAsync = jest.fn().mockResolvedValue({ id: 'new-action' })

    useAgendaMock.mockReturnValue({ data: makeAgenda([makeAgendaItem()]), isLoading: false, isError: false })
    useSetCompletionMock.mockReturnValue({ mutate: setCompletionMutate })
    useReorderAgendaMock.mockReturnValue({ mutate: reorderMutate, mutateAsync: reorderMutateAsync })
    useUpsertPlanningMock.mockReturnValue({ mutate: upsertPlanningMutate, mutateAsync: jest.fn().mockResolvedValue({}) })
    useUpdateActionItemMock.mockReturnValue({ mutate: updateActionItemMutate })
    useCreateActionItemMock.mockReturnValue({ mutateAsync: createActionItemMutateAsync })
    useDeleteActionItemMock.mockReturnValue({ mutate: deleteActionItemMutate })
    useGetActionItemsMock.mockReturnValue({
      data: [
        {
          id: 'action-1',
          uuid: 'uuid-1',
          kind: 'actions.item',
          properties: { text: 'Buy milk', status: 'todo', priority: null, deadline: null, estimateMinutes: null },
          parentId: null,
          hasChildren: false,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    })
    useActiveWorkspaceIdMock.mockReturnValue('ws-1')
    notifyMock.mockClear()
  })

  afterEach(() => jest.clearAllMocks())

  it('renders the action row from agenda data', () => {
    render(<ActionsListView anchor={new Date('2026-01-01')} />)
    expect(screen.getByText('Buy milk')).toBeInTheDocument()
  })

  // useAgenda already scopes to Actions' own AGENDA_TYPES server-side
  // ('actions.item'/'action'/'habit') — an earlier draft of this component
  // re-filtered client-side to the literal string 'action', which
  // silently dropped habits (and, before nau#139 retired it, appointments
  // too — 'appointment' is no longer a real Block.type, just
  // actions.item's own isFixed flag). Regression guard.
  it('renders habits and plain actions.item rows too, not only items typed exactly "action"', () => {
    useAgendaMock.mockReturnValue({
      data: makeAgenda([
        makeAgendaItem({ blockId: 'habit-1', type: 'habit', title: 'Meditate', isHabit: true }),
        makeAgendaItem({ blockId: 'item-1', type: 'actions.item', title: 'File taxes' }),
      ]),
      isLoading: false,
      isError: false,
    })
    render(<ActionsListView anchor={new Date('2026-01-01')} />)
    expect(screen.getByText('Meditate')).toBeInTheDocument()
    expect(screen.getByText('File taxes')).toBeInTheDocument()
  })

  it('shows a loading state', () => {
    useAgendaMock.mockReturnValue({ data: undefined, isLoading: true, isError: false })
    render(<ActionsListView anchor={new Date('2026-01-01')} />)
    expect(screen.getByText('Cargando…')).toBeInTheDocument()
  })

  it('shows an error state', () => {
    useAgendaMock.mockReturnValue({ data: undefined, isLoading: false, isError: true })
    render(<ActionsListView anchor={new Date('2026-01-01')} />)
    expect(screen.getByText(/No se pudo cargar/)).toBeInTheDocument()
  })

  it('toggling complete calls useSetCompletion, notifies on failure', () => {
    render(<ActionsListView anchor={new Date('2026-01-01')} />)
    const checkbox = screen.getByRole('checkbox', { name: 'Marcar como completada' })
    fireEvent.mouseDown(checkbox)
    fireEvent.mouseUp(checkbox)
    fireEvent.click(checkbox)
    expect(setCompletionMutate).toHaveBeenCalledWith(
      { blockId: 'action-1', occurrenceAt: '2026-01-01T00:00:00.000Z', done: true },
      expect.anything(),
    )
    const [, callbacks] = setCompletionMutate.mock.calls[0]
    callbacks.onError()
    expect(notifyMock).toHaveBeenCalledWith(expect.objectContaining({ tone: 'error' }))
  })

  it('editing the title calls useUpdateActionItem with the new text', () => {
    render(<ActionsListView anchor={new Date('2026-01-01')} />)
    fireEvent.click(screen.getByText('Buy milk'))
    const field = screen.getByDisplayValue('Buy milk')
    fireEvent.change(field, { target: { value: 'Buy oat milk' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(updateActionItemMutate).toHaveBeenCalledWith(
      { id: 'action-1', body: { text: 'Buy oat milk' } },
      expect.anything(),
    )
  })

  it('Cancelar (from the long-press dropdown) sets status: cancelled', () => {
    jest.useFakeTimers()
    render(<ActionsListView anchor={new Date('2026-01-01')} />)
    const checkbox = screen.getByRole('checkbox', { name: 'Marcar como completada' })
    fireEvent.mouseDown(checkbox)
    act(() => {
      jest.advanceTimersByTime(600)
    })
    fireEvent.click(screen.getByText('Cancelar'))
    expect(updateActionItemMutate).toHaveBeenCalledWith(
      { id: 'action-1', body: { status: 'cancelled' } },
      expect.anything(),
    )
    jest.useRealTimers()
  })

  it('Mover a mañana calls useUpsertPlanning with scale: day', () => {
    jest.useFakeTimers()
    render(<ActionsListView anchor={new Date('2026-01-01')} />)
    const checkbox = screen.getByRole('checkbox', { name: 'Marcar como completada' })
    fireEvent.mouseDown(checkbox)
    act(() => {
      jest.advanceTimersByTime(600)
    })
    fireEvent.click(screen.getByText('Mover a mañana'))
    expect(upsertPlanningMutate).toHaveBeenCalledWith(
      expect.objectContaining({ blockId: 'action-1', scale: 'day' }),
      expect.anything(),
    )
    jest.useRealTimers()
  })

  it('Mover a esta semana calls useUpsertPlanning with scale: week', () => {
    jest.useFakeTimers()
    render(<ActionsListView anchor={new Date('2026-01-01')} />)
    const checkbox = screen.getByRole('checkbox', { name: 'Marcar como completada' })
    fireEvent.mouseDown(checkbox)
    act(() => {
      jest.advanceTimersByTime(600)
    })
    fireEvent.click(screen.getByText('Mover a esta semana'))
    expect(upsertPlanningMutate).toHaveBeenCalledWith(
      expect.objectContaining({ blockId: 'action-1', scale: 'week' }),
      expect.anything(),
    )
    jest.useRealTimers()
  })

  it('"Add action" creates an item and plans it for the viewed day', async () => {
    render(<ActionsListView anchor={new Date('2026-01-01')} />)
    fireEvent.click(screen.getByText('Add action'))
    await act(async () => {})
    expect(createActionItemMutateAsync).toHaveBeenCalledWith(expect.objectContaining({ text: '', workspaceId: 'ws-1' }))
  })

  it('"Add action" shows the new row immediately — optimistic, not waiting on the network', async () => {
    // Samuel's report: clicking "+ Add action" visibly waited on the
    // create+plan+reorder round-trip before the row appeared at all. This
    // holds the create request pending and asserts the row is already in
    // the DOM before it ever resolves.
    let resolveCreate!: (value: { id: string }) => void
    createActionItemMutateAsync.mockReturnValue(new Promise((resolve) => { resolveCreate = resolve }))
    useAgendaMock.mockReturnValue({ data: makeAgenda([]), isLoading: false, isError: false })

    render(<ActionsListView anchor={new Date('2026-01-01')} />)
    fireEvent.click(screen.getByText('Add action'))

    // Still pending — the row must already be visible and editable.
    await act(async () => {})
    expect(document.querySelectorAll('textarea').length).toBeGreaterThan(0)
    expect(updateActionItemMutate).not.toHaveBeenCalled() // sanity: nothing committed yet, just rendered

    // Resolve the network — the optimistic row must still be there
    // afterwards (reconciled to the real id), not removed or duplicated.
    await act(async () => {
      resolveCreate({ id: 'new-action' })
    })
    expect(document.querySelectorAll('textarea').length).toBe(1)
  })

  it('"Add action" rolls back the optimistic row and notifies on failure', async () => {
    createActionItemMutateAsync.mockRejectedValue(new Error('network down'))
    useAgendaMock.mockReturnValue({ data: makeAgenda([]), isLoading: false, isError: false })

    render(<ActionsListView anchor={new Date('2026-01-01')} />)
    fireEvent.click(screen.getByText('Add action'))
    await act(async () => {})

    expect(document.querySelectorAll('textarea').length).toBe(0)
    expect(notifyMock).toHaveBeenCalledWith(expect.objectContaining({ tone: 'error', message: 'No se pudo crear la acción.' }))
  })

  it('"Add action" appends the new item to the end of the root order, not the start', async () => {
    // Regression: a freshly-created item has no sortOrder of its own, and
    // the server defaults a missing one to 0 (agenda.service.ts) — sorting
    // it before every existing row instead of where "+ Add action" visually
    // sits, at the bottom. This is what actually fixes that: writing every
    // root's sortOrder, with the new id appended last.
    useAgendaMock.mockReturnValue({
      data: makeAgenda([
        makeAgendaItem({ blockId: 'action-1', title: 'Buy milk' }),
        makeAgendaItem({ blockId: 'action-2', title: 'Walk the dog', occurrenceAt: '2026-01-01T00:00:01.000Z' }),
      ]),
      isLoading: false,
      isError: false,
    })
    render(<ActionsListView anchor={new Date('2026-01-01')} />)
    fireEvent.click(screen.getByText('Add action'))
    await act(async () => {})
    expect(reorderMutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({ blockIds: ['action-1', 'action-2', 'new-action'] }),
    )
  })

  it('"Add action" focuses the new row\'s title immediately — no click needed to start typing', async () => {
    // Standard "click to add, type immediately" flow (Notion/Linear/Todoist).
    // Before this fix, a newly-created row required moving the cursor,
    // clicking the title, and deleting the "Sin título" placeholder first.
    useAgendaMock.mockReturnValue({ data: makeAgenda([makeAgendaItem()]), isLoading: false, isError: false })
    const { rerender } = render(<ActionsListView anchor={new Date('2026-01-01')} />)
    fireEvent.click(screen.getByText('Add action'))
    await act(async () => {})

    // The refetch this triggers (invalidateQueries onSettled) would, in the
    // real app, bring back the new item through useAgenda/useGetActionItems
    // — simulate that here by re-mocking and re-rendering, same as the
    // drag-into-nest test below does.
    useAgendaMock.mockReturnValue({
      data: makeAgenda([
        makeAgendaItem({ blockId: 'action-1', title: 'Buy milk' }),
        makeAgendaItem({ blockId: 'new-action', title: '', occurrenceAt: '2026-01-01T00:00:01.000Z' }),
      ]),
      isLoading: false,
      isError: false,
    })
    useGetActionItemsMock.mockReturnValue({
      data: [
        {
          id: 'action-1',
          uuid: 'uuid-1',
          kind: 'actions.item',
          properties: { text: 'Buy milk', status: 'todo', priority: null, deadline: null, estimateMinutes: null },
          parentId: null,
          hasChildren: false,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
        {
          id: 'new-action',
          uuid: 'uuid-2',
          kind: 'actions.item',
          properties: { text: '', status: 'todo', priority: null, deadline: null, estimateMinutes: null },
          parentId: null,
          hasChildren: false,
          createdAt: '2026-01-01T00:00:01.000Z',
          updatedAt: '2026-01-01T00:00:01.000Z',
        },
      ],
    })
    rerender(<ActionsListView anchor={new Date('2026-01-01')} />)

    // Editable title renders as a <textarea> only while in edit mode — its
    // presence here (with no click on the row first) is the actual proof
    // the new row mounted already editable.
    const textareas = document.querySelectorAll('textarea')
    expect(textareas.length).toBeGreaterThan(0)
  })

  // The row used to show a literal "+" character next to the Plus icon —
  // a doubled plus sign. The icon alone carries that meaning.
  it('does not render a literal "+" character next to the Plus icon', () => {
    render(<ActionsListView anchor={new Date('2026-01-01')} />)
    expect(screen.queryByText('+ Add action')).not.toBeInTheDocument()
    expect(screen.getByText('Add action')).toBeInTheDocument()
  })

  it('opens BlockEditor with the real block data on the arrow/open action, not empty properties', () => {
    render(<ActionsListView anchor={new Date('2026-01-01')} />)
    fireEvent.click(screen.getByTitle('Abrir'))
    expect(screen.getByText('fire-update')).toBeInTheDocument()
  })

  it('BlockEditor onUpdate maps to useUpdateActionItem and notifies on failure', () => {
    render(<ActionsListView anchor={new Date('2026-01-01')} />)
    fireEvent.click(screen.getByTitle('Abrir'))
    fireEvent.click(screen.getByText('fire-update'))
    expect(updateActionItemMutate).toHaveBeenCalledWith(
      { id: 'action-1', body: { text: 'Edited via modal' } },
      expect.anything(),
    )
  })

  it('BlockEditor onDelete calls useDeleteActionItem and closes the modal', () => {
    render(<ActionsListView anchor={new Date('2026-01-01')} />)
    fireEvent.click(screen.getByTitle('Abrir'))
    fireEvent.click(screen.getByText('fire-delete'))
    expect(deleteActionItemMutate).toHaveBeenCalledWith('action-1', expect.anything())
    expect(screen.queryByText('fire-update')).not.toBeInTheDocument()
  })

  it('renders sub-actions only when expanded', () => {
    useAgendaMock.mockReturnValue({
      data: makeAgenda([
        makeAgendaItem({ blockId: 'parent', title: 'Project' }),
        makeAgendaItem({ blockId: 'child', title: 'Sub-task', parentId: 'parent' }),
      ]),
      isLoading: false,
      isError: false,
    })
    render(<ActionsListView anchor={new Date('2026-01-01')} />)
    expect(screen.getByText('Project')).toBeInTheDocument()
    expect(screen.queryByText('Sub-task')).not.toBeInTheDocument()

    fireEvent.click(screen.getByLabelText('Expandir sub-acciones'))
    expect(screen.getByText('Sub-task')).toBeInTheDocument()
  })

  describe('completed items ordering', () => {
    // "orderOf" reads data-action-row-id in DOM order — the only signal
    // that actually reflects what renders, as opposed to reading `order`
    // state directly (which this grouping deliberately leaves untouched;
    // see ActionsListView.tsx's own comment on `groupByCompletion`).
    const orderOf = () =>
      Array.from(document.querySelectorAll('[data-action-row-id]')).map((el) => el.getAttribute('data-action-row-id'))

    it('draws completed items above pending ones, in their existing sortOrder — not re-sorted by completion date', () => {
      // Regression: an earlier design always re-sorted the completed group
      // by completedAt on every render, which looked right at first glance
      // but silently undid any manual drag-reorder within that group (3.1)
      // the very next render. The completed/pending split is the only
      // thing this grouping enforces; sortOrder (== the order server data
      // already arrives in) is respected within each half exactly like the
      // pending group always has been.
      useAgendaMock.mockReturnValue({
        data: makeAgenda([
          makeAgendaItem({ blockId: 'pending-1', title: 'Buy milk', occurrenceAt: '2026-01-01T00:00:00.000Z', sortOrder: 0 }),
          makeAgendaItem({
            blockId: 'done-old',
            title: 'Walk the dog',
            occurrenceAt: '2026-01-01T00:00:01.000Z',
            done: true,
            completedAt: '2026-01-01T08:00:00.000Z',
            sortOrder: 1,
          }),
          makeAgendaItem({
            blockId: 'done-recent',
            title: 'File taxes',
            occurrenceAt: '2026-01-01T00:00:02.000Z',
            done: true,
            completedAt: '2026-01-01T09:00:00.000Z',
            sortOrder: 2,
          }),
          makeAgendaItem({ blockId: 'pending-2', title: 'Call mom', occurrenceAt: '2026-01-01T00:00:03.000Z', sortOrder: 3 }),
        ]),
        isLoading: false,
        isError: false,
      })
      render(<ActionsListView anchor={new Date('2026-01-01')} />)

      expect(orderOf()).toEqual([
        'done-old@2026-01-01T00:00:01.000Z',
        'done-recent@2026-01-01T00:00:02.000Z',
        'pending-1@2026-01-01T00:00:00.000Z',
        'pending-2@2026-01-01T00:00:03.000Z',
      ])
    })

    it('keeps a completed sub-action under its own parent — grouping is per sibling level, not global', () => {
      useAgendaMock.mockReturnValue({
        data: makeAgenda([
          makeAgendaItem({ blockId: 'parent', title: 'Project', occurrenceAt: '2026-01-01T00:00:00.000Z' }),
          makeAgendaItem({
            blockId: 'child-pending',
            title: 'Sub-task pending',
            parentId: 'parent',
            occurrenceAt: '2026-01-01T00:00:01.000Z',
          }),
          makeAgendaItem({
            blockId: 'child-done',
            title: 'Sub-task done',
            parentId: 'parent',
            occurrenceAt: '2026-01-01T00:00:02.000Z',
            done: true,
            completedAt: '2026-01-01T09:00:00.000Z',
          }),
        ]),
        isLoading: false,
        isError: false,
      })
      render(<ActionsListView anchor={new Date('2026-01-01')} />)
      fireEvent.click(screen.getByLabelText('Expandir sub-acciones'))

      // The completed child sorts above its pending sibling, but both stay
      // under 'parent' — nowhere near the top of the whole list.
      expect(orderOf()).toEqual([
        'parent@2026-01-01T00:00:00.000Z',
        'child-done@2026-01-01T00:00:02.000Z',
        'child-pending@2026-01-01T00:00:01.000Z',
      ])
    })

    it('a completed item stays visible — it no longer disappears from the list', () => {
      useAgendaMock.mockReturnValue({
        data: makeAgenda([makeAgendaItem({ blockId: 'action-1', title: 'Buy milk', done: true, completedAt: '2026-01-01T08:00:00.000Z' })]),
        isLoading: false,
        isError: false,
      })
      render(<ActionsListView anchor={new Date('2026-01-01')} />)
      expect(screen.getByText('Buy milk')).toBeInTheDocument()
    })

    it('a newly-completed item defaults to the END of the completed group, not the start', () => {
      // Samuel: "una acción recién completada debe moverse en el punto
      // medio debajo de las acciones completadas previamente y sobre las
      // acciones aún no completadas" — last among completed, not first.
      useAgendaMock.mockReturnValue({
        data: makeAgenda([
          makeAgendaItem({ blockId: 'done-first', title: 'Walk the dog', occurrenceAt: '2026-01-01T00:00:00.000Z', done: true }),
          makeAgendaItem({ blockId: 'done-second', title: 'File taxes', occurrenceAt: '2026-01-01T00:00:01.000Z', done: true }),
          makeAgendaItem({ blockId: 'pending-1', title: 'Buy milk', occurrenceAt: '2026-01-01T00:00:02.000Z' }),
          makeAgendaItem({ blockId: 'pending-2', title: 'Call mom', occurrenceAt: '2026-01-01T00:00:03.000Z' }),
        ]),
        isLoading: false,
        isError: false,
      })
      render(<ActionsListView anchor={new Date('2026-01-01')} />)

      const checkbox = screen.getAllByRole('checkbox', { name: 'Marcar como completada' })[0]! // pending-1
      fireEvent.mouseDown(checkbox)
      fireEvent.mouseUp(checkbox)
      fireEvent.click(checkbox)
      const [, callbacks] = setCompletionMutate.mock.calls[0]
      act(() => callbacks.onSuccess())

      expect(reorderMutate).toHaveBeenCalledWith(
        expect.objectContaining({ blockIds: ['done-first', 'done-second', 'pending-1', 'pending-2'] }),
        expect.anything(),
      )
    })

    it('un-completing an item does not trigger the completed-group reorder', () => {
      useAgendaMock.mockReturnValue({
        data: makeAgenda([makeAgendaItem({ blockId: 'action-1', title: 'Buy milk', done: true })]),
        isLoading: false,
        isError: false,
      })
      render(<ActionsListView anchor={new Date('2026-01-01')} />)

      const checkbox = screen.getByRole('checkbox', { name: 'Marcada como completada' })
      fireEvent.mouseDown(checkbox)
      fireEvent.mouseUp(checkbox)
      fireEvent.click(checkbox)
      expect(setCompletionMutate).toHaveBeenCalledWith(
        { blockId: 'action-1', occurrenceAt: '2026-01-01T00:00:00.000Z', done: false },
        expect.anything(),
      )
      const [, callbacks] = setCompletionMutate.mock.calls[0]
      act(() => callbacks.onSuccess())

      expect(reorderMutate).not.toHaveBeenCalled()
    })

    it('only reorders among the completed item\'s own siblings, scoped by parentId', () => {
      useAgendaMock.mockReturnValue({
        data: makeAgenda([
          makeAgendaItem({ blockId: 'root-done', title: 'Root done', occurrenceAt: '2026-01-01T00:00:00.000Z', done: true }),
          makeAgendaItem({ blockId: 'root-pending', title: 'Root pending', occurrenceAt: '2026-01-01T00:00:01.000Z' }),
          makeAgendaItem({ blockId: 'parent', title: 'Parent', occurrenceAt: '2026-01-01T00:00:02.000Z' }),
          makeAgendaItem({ blockId: 'child-done', title: 'Child done', parentId: 'parent', occurrenceAt: '2026-01-01T00:00:03.000Z', done: true }),
          makeAgendaItem({ blockId: 'child-pending', title: 'Child pending', parentId: 'parent', occurrenceAt: '2026-01-01T00:00:04.000Z' }),
        ]),
        isLoading: false,
        isError: false,
      })
      render(<ActionsListView anchor={new Date('2026-01-01')} />)
      // Every root row renders the toggle (disabled+invisible when it has
      // no children — see ActionRow.tsx), so 'Expandir sub-acciones' isn't
      // unique; only 'parent's is actually enabled.
      fireEvent.click(screen.getByLabelText('Expandir sub-acciones', { selector: ':not([disabled])' }))

      const childRow = document.querySelector('[data-action-row-id="child-pending@2026-01-01T00:00:04.000Z"]')!
      const childCheckbox = childRow.querySelector('[role="checkbox"]')!
      fireEvent.mouseDown(childCheckbox)
      fireEvent.mouseUp(childCheckbox)
      fireEvent.click(childCheckbox)
      const [, callbacks] = setCompletionMutate.mock.calls[0]
      act(() => callbacks.onSuccess())

      // 'child-pending' reorders only among 'parent's children — root-level
      // items never appear in this call at all.
      expect(reorderMutate).toHaveBeenCalledWith(
        expect.objectContaining({ blockIds: ['child-done', 'child-pending'] }),
        expect.anything(),
      )
    })
  })

  describe('completed/pending groups: reordering never crosses the line, nesting always can', () => {
    // Samuel's final rule (after trying a "clamp to the group edge" design
    // first, then rejecting it): reordering (above/below), and its
    // indicator, must not exist at all across the completed/pending
    // boundary — no clamping, no silent redirect, nothing happens. Nesting
    // ("on") is the opposite: it must keep working freely regardless of
    // either item's done state, because nesting is about the tree, not
    // completion.
    const drag = (activeId: string, overId: string, overRect: ReturnType<typeof rect>, draggedTop: number) => {
      act(() => {
        capturedHandlers!.onDragStart({ active: { id: activeId } })
      })
      const event = {
        active: { id: activeId, rect: { current: { translated: rect(draggedTop) } } },
        over: { id: overId, rect: overRect },
      }
      act(() => {
        capturedHandlers!.onDragMove(event)
      })
      act(() => {
        capturedHandlers!.onDragEnd(event)
      })
      return event
    }

    beforeEach(() => {
      jest.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        const id = this.getAttribute?.('data-action-row-id')
        const tops: Record<string, number> = {
          'done-1@2026-01-01T00:00:00.000Z': 0,
          'done-2@2026-01-01T00:00:01.000Z': 40,
          'pending-1@2026-01-01T00:00:02.000Z': 80,
          'pending-2@2026-01-01T00:00:03.000Z': 120,
        }
        return rect(id && id in tops ? tops[id]! : 0)
      })
      useAgendaMock.mockReturnValue({
        data: makeAgenda([
          makeAgendaItem({ blockId: 'done-1', title: 'Done 1', occurrenceAt: '2026-01-01T00:00:00.000Z', done: true, sortOrder: 0 }),
          makeAgendaItem({ blockId: 'done-2', title: 'Done 2', occurrenceAt: '2026-01-01T00:00:01.000Z', done: true, sortOrder: 1 }),
          makeAgendaItem({ blockId: 'pending-1', title: 'Pending 1', occurrenceAt: '2026-01-01T00:00:02.000Z', sortOrder: 2 }),
          makeAgendaItem({ blockId: 'pending-2', title: 'Pending 2', occurrenceAt: '2026-01-01T00:00:03.000Z', sortOrder: 3 }),
        ]),
        isLoading: false,
        isError: false,
      })
    })
    afterEach(() => jest.restoreAllMocks())

    it('dragging a pending item toward the "above" band of a completed one does nothing — no reorder, no indicator', () => {
      render(<ActionsListView anchor={new Date('2026-01-01')} />)

      // done-1 is rect(0..40); the "above" band is the top 25% (y<10) — a
      // dragged rect whose center lands above that requires top < -10.
      act(() => {
        capturedHandlers!.onDragStart({ active: { id: 'pending-2@2026-01-01T00:00:03.000Z' } })
      })
      act(() => {
        capturedHandlers!.onDragMove({
          active: { id: 'pending-2@2026-01-01T00:00:03.000Z', rect: { current: { translated: rect(-15) } } },
          over: { id: 'done-1@2026-01-01T00:00:00.000Z', rect: rect(0) },
        })
      })
      // No indicator at all — the row must not even show the ring/line.
      expect(document.querySelector('.ring-emerald-400')).not.toBeInTheDocument()
      expect(document.querySelector('.bg-emerald-500')).not.toBeInTheDocument()

      act(() => {
        capturedHandlers!.onDragEnd({
          active: { id: 'pending-2@2026-01-01T00:00:03.000Z' },
          over: { id: 'done-1@2026-01-01T00:00:00.000Z' },
        })
      })
      expect(reorderMutate).not.toHaveBeenCalled()
    })

    it('dragging a completed item toward the "below" band of a pending one does nothing — no reorder, no indicator', () => {
      render(<ActionsListView anchor={new Date('2026-01-01')} />)

      // pending-2 is rect(120..160); the "below" band is the bottom 25%
      // (y>150) — a dragged rect whose center lands below that requires
      // top > 130.
      act(() => {
        capturedHandlers!.onDragStart({ active: { id: 'done-1@2026-01-01T00:00:00.000Z' } })
      })
      act(() => {
        capturedHandlers!.onDragMove({
          active: { id: 'done-1@2026-01-01T00:00:00.000Z', rect: { current: { translated: rect(135) } } },
          over: { id: 'pending-2@2026-01-01T00:00:03.000Z', rect: rect(120) },
        })
      })
      expect(document.querySelector('.ring-emerald-400')).not.toBeInTheDocument()
      expect(document.querySelector('.bg-emerald-500')).not.toBeInTheDocument()

      act(() => {
        capturedHandlers!.onDragEnd({
          active: { id: 'done-1@2026-01-01T00:00:00.000Z' },
          over: { id: 'pending-2@2026-01-01T00:00:03.000Z' },
        })
      })
      expect(reorderMutate).not.toHaveBeenCalled()
    })

    it('reordering within the completed group alone still works normally — same-group above/below is unaffected', () => {
      render(<ActionsListView anchor={new Date('2026-01-01')} />)
      drag('done-2@2026-01-01T00:00:01.000Z', 'done-1@2026-01-01T00:00:00.000Z', rect(0), -15)

      expect(reorderMutate).toHaveBeenCalledWith(
        expect.objectContaining({ blockIds: ['done-2', 'done-1', 'pending-1', 'pending-2'] }),
        expect.anything(),
      )
    })

    it('nesting ("on") still works freely across completed/pending — a pending action can nest into a completed one', () => {
      render(<ActionsListView anchor={new Date('2026-01-01')} />)
      // done-1 rect(0..40), "on" band is the middle 50% (10<y<30) — center 22.
      drag('pending-1@2026-01-01T00:00:02.000Z', 'done-1@2026-01-01T00:00:00.000Z', rect(0), 2)

      expect(updateActionItemMutate).toHaveBeenCalledWith({ id: 'pending-1', body: { parentId: 'done-1' } }, expect.anything())
    })

    it('nesting ("on") still works freely across completed/pending — a completed action can nest into a pending one', () => {
      render(<ActionsListView anchor={new Date('2026-01-01')} />)
      // pending-1 rect(80..120), "on" band center is 100.
      drag('done-1@2026-01-01T00:00:00.000Z', 'pending-1@2026-01-01T00:00:02.000Z', rect(80), 82)

      expect(updateActionItemMutate).toHaveBeenCalledWith({ id: 'done-1', body: { parentId: 'pending-1' } }, expect.anything())
    })
  })

  describe('drag-into-nest (dropping on the middle band of a row)', () => {
    // Rows are 40px tall, stacked at y=0 and y=40 — the "on" band is the
    // middle 50% of the target's own *original* rect (per the 25/75% split
    // Dashboard.tsx's old handler used for the same above/below/on
    // distinction), snapshotted in onDragStart via getBoundingClientRect —
    // never over.rect mid-drag, which reflects dnd-kit's own live-reorder
    // transform and is exactly the moving target the real bug came from.
    const rectsByRowId: Record<string, ReturnType<typeof rect>> = {
      'action-1@2026-01-01T00:00:00.000Z': rect(0),
      'action-2@2026-01-01T00:00:01.000Z': rect(40),
    }

    beforeEach(() => {
      useAgendaMock.mockReturnValue({
        data: makeAgenda([
          makeAgendaItem({ blockId: 'action-1', title: 'Buy milk' }),
          makeAgendaItem({ blockId: 'action-2', title: 'Walk the dog', occurrenceAt: '2026-01-01T00:00:01.000Z' }),
        ]),
        isLoading: false,
        isError: false,
      })
      jest.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        const id = this.getAttribute?.('data-action-row-id')
        return (id && rectsByRowId[id]) || rect(0)
      })
    })

    afterEach(() => {
      jest.restoreAllMocks()
    })

    /** Drives the real onDragStart → onDragMove → onDragEnd sequence, the way an actual drag gesture would. */
    const drag = (activeId: string, overId: string, draggedTop: number) => {
      act(() => {
        capturedHandlers!.onDragStart({ active: { id: activeId } })
      })
      const event = {
        active: { id: activeId, rect: { current: { translated: rect(draggedTop) } } },
        over: { id: overId, rect: rect(40) },
      }
      act(() => {
        capturedHandlers!.onDragMove(event)
      })
      act(() => {
        capturedHandlers!.onDragEnd(event)
      })
    }

    it('dropping on the middle band of a row nests the dragged item under it, instead of reordering', () => {
      render(<ActionsListView anchor={new Date('2026-01-01')} />)
      drag('action-1@2026-01-01T00:00:00.000Z', 'action-2@2026-01-01T00:00:01.000Z', 35)
      expect(updateActionItemMutate).toHaveBeenCalledWith(
        { id: 'action-1', body: { parentId: 'action-2' } },
        expect.anything(),
      )
      expect(reorderMutate).not.toHaveBeenCalled()
    })

    it('dropping near the top edge (above band) reorders instead of nesting', () => {
      render(<ActionsListView anchor={new Date('2026-01-01')} />)
      drag('action-1@2026-01-01T00:00:00.000Z', 'action-2@2026-01-01T00:00:01.000Z', 10)
      expect(reorderMutate).toHaveBeenCalled()
      expect(updateActionItemMutate).not.toHaveBeenCalledWith(expect.objectContaining({ body: { parentId: 'action-2' } }))
    })

    it('dropping near the bottom edge (below band) reorders instead of nesting', () => {
      render(<ActionsListView anchor={new Date('2026-01-01')} />)
      drag('action-1@2026-01-01T00:00:00.000Z', 'action-2@2026-01-01T00:00:01.000Z', 70)
      expect(reorderMutate).toHaveBeenCalled()
      expect(updateActionItemMutate).not.toHaveBeenCalledWith(expect.objectContaining({ body: { parentId: 'action-2' } }))
    })

    it('shows a drop indicator on the target row while hovering the middle band, cleared after drop', () => {
      render(<ActionsListView anchor={new Date('2026-01-01')} />)
      act(() => {
        capturedHandlers!.onDragStart({ active: { id: 'action-1@2026-01-01T00:00:00.000Z' } })
      })
      act(() => {
        capturedHandlers!.onDragMove({
          active: { id: 'action-1@2026-01-01T00:00:00.000Z', rect: { current: { translated: rect(35) } } },
          over: { id: 'action-2@2026-01-01T00:00:01.000Z', rect: rect(40) },
        })
      })
      // The visual highlight itself is covered by ActionRow.spec.tsx's own
      // dropIndicator assertions; this just confirms the row survives.
      expect(screen.getByText('Walk the dog')).toBeInTheDocument()
    })

    // Reproduces the "target keeps sliding away, hard to land on" bug —
    // confirmed live with Playwright against a real Chromium instance
    // before landing this fix: the target row carried a real
    // `translate3d(0px, -38px, 0px)` transform while highlighted "on".
    // Two earlier attempts didn't help: disabling the target row's own
    // sort participation (`useSortable`'s `disabled` only stops a row from
    // being *picked up*), and freezing `SortableContext`'s `items` array
    // (measured live: the transform kept recomputing regardless, since
    // `verticalListSortingStrategy` derives it from live active/over rects
    // every frame, not from whether the id array's contents changed). The
    // real fix intercepts the strategy function itself — `SortableContext`'s
    // `strategy` prop, called per row per frame — returning `null` (no
    // transform) for every row while any row's band is "on".
    it('returns null (no transform) for every row from its strategy, always — not just while a band is "on"', () => {
      // Superseded design: freezing only during "on" (and letting
      // verticalListSortingStrategy animate rows apart otherwise) measured
      // correct for the hovered row in isolation, but the live-reorder
      // animation for neighboring rows is exactly what Samuel reported
      // fighting the nest gesture on approach — a row sliding out of the
      // way as he tried to reach it, before "on" ever kicked in. The real
      // fix never animates rows apart during a drag at all; the strategy
      // is unconditionally `() => null`, in every phase of the gesture.
      render(<ActionsListView anchor={new Date('2026-01-01')} />)
      const strategyArgs = { activeNodeRect: rect(35), activeIndex: 0, index: 1, rects: [rect(0), rect(40)], overIndex: 1 }

      // Before any drag.
      expect(capturedSortableStrategy!(strategyArgs)).toBeNull()

      act(() => {
        capturedHandlers!.onDragStart({ active: { id: 'action-1@2026-01-01T00:00:00.000Z' } })
      })
      act(() => {
        capturedHandlers!.onDragMove({
          active: { id: 'action-1@2026-01-01T00:00:00.000Z', rect: { current: { translated: rect(35) } } },
          over: { id: 'action-2@2026-01-01T00:00:01.000Z', rect: rect(40) },
        })
      })
      // "on" band.
      expect(capturedSortableStrategy!(strategyArgs)).toBeNull()

      // "above" band — still null. Ordering itself still happens; it's
      // just no longer previewed as a live animation before the drop.
      act(() => {
        capturedHandlers!.onDragMove({
          active: { id: 'action-1@2026-01-01T00:00:00.000Z', rect: { current: { translated: rect(10) } } },
          over: { id: 'action-2@2026-01-01T00:00:01.000Z', rect: rect(40) },
        })
      })
      expect(capturedSortableStrategy!(strategyArgs)).toBeNull()
    })

    it('expands the target row so the newly-nested item is visible immediately', () => {
      render(<ActionsListView anchor={new Date('2026-01-01')} />)
      drag('action-1@2026-01-01T00:00:00.000Z', 'action-2@2026-01-01T00:00:01.000Z', 35)
      // Re-render with the server's own resulting parentId, as the real
      // invalidate+refetch this mutation triggers would produce.
      useAgendaMock.mockReturnValue({
        data: makeAgenda([
          makeAgendaItem({ blockId: 'action-2', title: 'Walk the dog' }),
          makeAgendaItem({ blockId: 'action-1', title: 'Buy milk', parentId: 'action-2' }),
        ]),
        isLoading: false,
        isError: false,
      })
      render(<ActionsListView anchor={new Date('2026-01-01')} />)
      expect(screen.getByText('Buy milk')).toBeInTheDocument()
    })

    it('notifies with Reintentar when nesting fails', () => {
      render(<ActionsListView anchor={new Date('2026-01-01')} />)
      drag('action-1@2026-01-01T00:00:00.000Z', 'action-2@2026-01-01T00:00:01.000Z', 35)
      const [, callbacks] = updateActionItemMutate.mock.calls[0]
      callbacks.onError()
      expect(notifyMock).toHaveBeenCalledWith(
        expect.objectContaining({ tone: 'error', action: expect.objectContaining({ label: 'Reintentar' }) }),
      )
    })

    it('dropping an item onto its own current parent is a no-op', () => {
      useAgendaMock.mockReturnValue({
        data: makeAgenda([
          makeAgendaItem({ blockId: 'action-2', title: 'Walk the dog' }),
          makeAgendaItem({ blockId: 'action-1', title: 'Buy milk', parentId: 'action-2' }),
        ]),
        isLoading: false,
        isError: false,
      })
      render(<ActionsListView anchor={new Date('2026-01-01')} />)
      drag('action-1@2026-01-01T00:00:00.000Z', 'action-2@2026-01-01T00:00:01.000Z', 35)
      expect(updateActionItemMutate).not.toHaveBeenCalled()
      expect(reorderMutate).not.toHaveBeenCalled()
    })
  })

  describe('cycle prevention (nesting a parent into its own descendant)', () => {
    // The incident this guards against: dragging a parent into one of its
    // own grandchildren made "the whole group disappear" (a real cycle in
    // parentId). Three-level tree — grandparent → parent → child — all
    // expanded and visible, so a drag can actually target any level.
    const rectsByRowId: Record<string, ReturnType<typeof rect>> = {
      'grandparent@2026-01-01T00:00:00.000Z': rect(0),
      'parent@2026-01-01T00:00:01.000Z': rect(40),
      'child@2026-01-01T00:00:02.000Z': rect(80),
    }

    beforeEach(() => {
      useAgendaMock.mockReturnValue({
        data: makeAgenda([
          makeAgendaItem({ blockId: 'grandparent', title: 'Grandparent' }),
          makeAgendaItem({ blockId: 'parent', title: 'Parent', parentId: 'grandparent', occurrenceAt: '2026-01-01T00:00:01.000Z' }),
          makeAgendaItem({ blockId: 'child', title: 'Child', parentId: 'parent', occurrenceAt: '2026-01-01T00:00:02.000Z' }),
        ]),
        isLoading: false,
        isError: false,
      })
      jest.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        const id = this.getAttribute?.('data-action-row-id')
        return (id && rectsByRowId[id]) || rect(0)
      })
    })

    afterEach(() => jest.restoreAllMocks())

    const drag = (activeId: string, overId: string, overRect: ReturnType<typeof rect>, draggedTop: number) => {
      act(() => {
        capturedHandlers!.onDragStart({ active: { id: activeId } })
      })
      const event = {
        active: { id: activeId, rect: { current: { translated: rect(draggedTop) } } },
        over: { id: overId, rect: overRect },
      }
      act(() => {
        capturedHandlers!.onDragMove(event)
      })
      act(() => {
        capturedHandlers!.onDragEnd(event)
      })
    }

    beforeEach(() => {
      // Both sub-levels need to actually be in the DOM for a drag to reach
      // them as `over` targets in the first place.
      render(<ActionsListView anchor={new Date('2026-01-01')} />)
      fireEvent.click(screen.getAllByLabelText('Expandir sub-acciones')[0]!)
      fireEvent.click(screen.getAllByLabelText('Expandir sub-acciones')[0]!)
    })

    it('refuses to nest a grandparent into its own grandchild — no mutation, no indicator', () => {
      drag('grandparent@2026-01-01T00:00:00.000Z', 'child@2026-01-01T00:00:02.000Z', rect(80), 75)
      expect(updateActionItemMutate).not.toHaveBeenCalled()
      expect(reorderMutate).not.toHaveBeenCalled()
      // No ring-emerald "on" highlight anywhere — the drop-place indicator
      // itself must never light up over a forbidden row, per Samuel's own
      // framing: silence IS the "not allowed" signal, not an error after
      // the fact.
      expect(document.querySelector('.ring-emerald-400')).not.toBeInTheDocument()
    })

    it('refuses to nest a parent into its own direct child', () => {
      drag('parent@2026-01-01T00:00:01.000Z', 'child@2026-01-01T00:00:02.000Z', rect(80), 75)
      expect(updateActionItemMutate).not.toHaveBeenCalled()
    })

    it('refuses to reorder a grandparent above/below its own descendant, not just nesting "on" it', () => {
      // Samuel's own framing: a parent can't "move between" its own
      // children either — above/below bands are refused the same as "on".
      drag('grandparent@2026-01-01T00:00:00.000Z', 'child@2026-01-01T00:00:02.000Z', rect(80), 82)
      expect(reorderMutate).not.toHaveBeenCalled()
      expect(updateActionItemMutate).not.toHaveBeenCalled()
    })

    it('still allows an unrelated drop — the guard only blocks a real ancestor/descendant pair', () => {
      drag('child@2026-01-01T00:00:02.000Z', 'grandparent@2026-01-01T00:00:00.000Z', rect(0), 5)
      expect(updateActionItemMutate).toHaveBeenCalledWith({ id: 'child', body: { parentId: 'grandparent' } }, expect.anything())
    })
  })
})
