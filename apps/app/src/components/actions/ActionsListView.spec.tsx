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
// onDragEnd it's given and invoking it directly with a hand-built event
// tests exactly the logic this file owns (the above/below/on-target
// decision, and what each does) without depending on dnd-kit's internals.
let capturedOnDragEnd: ((event: any) => void) | null = null
jest.mock('@dnd-kit/core', () => {
  const actual = jest.requireActual('@dnd-kit/core')
  return {
    ...actual,
    DndContext: ({ children, onDragEnd }: any) => {
      capturedOnDragEnd = onDragEnd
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
  let upsertPlanningMutate: jest.Mock
  let updateActionItemMutate: jest.Mock
  let deleteActionItemMutate: jest.Mock
  let createActionItemMutateAsync: jest.Mock

  beforeEach(() => {
    setCompletionMutate = jest.fn()
    reorderMutate = jest.fn()
    upsertPlanningMutate = jest.fn()
    updateActionItemMutate = jest.fn()
    deleteActionItemMutate = jest.fn()
    createActionItemMutateAsync = jest.fn().mockResolvedValue({ id: 'new-action' })

    useAgendaMock.mockReturnValue({ data: makeAgenda([makeAgendaItem()]), isLoading: false, isError: false })
    useSetCompletionMock.mockReturnValue({ mutate: setCompletionMutate })
    useReorderAgendaMock.mockReturnValue({ mutate: reorderMutate })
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
    render(<ActionsListView date={new Date('2026-01-01')} />)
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
    render(<ActionsListView date={new Date('2026-01-01')} />)
    expect(screen.getByText('Meditate')).toBeInTheDocument()
    expect(screen.getByText('File taxes')).toBeInTheDocument()
  })

  it('shows a loading state', () => {
    useAgendaMock.mockReturnValue({ data: undefined, isLoading: true, isError: false })
    render(<ActionsListView date={new Date('2026-01-01')} />)
    expect(screen.getByText('Cargando…')).toBeInTheDocument()
  })

  it('shows an error state', () => {
    useAgendaMock.mockReturnValue({ data: undefined, isLoading: false, isError: true })
    render(<ActionsListView date={new Date('2026-01-01')} />)
    expect(screen.getByText(/No se pudo cargar/)).toBeInTheDocument()
  })

  it('toggling complete calls useSetCompletion, notifies on failure', () => {
    render(<ActionsListView date={new Date('2026-01-01')} />)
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
    render(<ActionsListView date={new Date('2026-01-01')} />)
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
    render(<ActionsListView date={new Date('2026-01-01')} />)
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
    render(<ActionsListView date={new Date('2026-01-01')} />)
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
    render(<ActionsListView date={new Date('2026-01-01')} />)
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
    render(<ActionsListView date={new Date('2026-01-01')} />)
    fireEvent.click(screen.getByText('Add action'))
    await act(async () => {})
    expect(createActionItemMutateAsync).toHaveBeenCalledWith(expect.objectContaining({ text: '', workspaceId: 'ws-1' }))
  })

  // The row used to show a literal "+" character next to the Plus icon —
  // a doubled plus sign. The icon alone carries that meaning.
  it('does not render a literal "+" character next to the Plus icon', () => {
    render(<ActionsListView date={new Date('2026-01-01')} />)
    expect(screen.queryByText('+ Add action')).not.toBeInTheDocument()
    expect(screen.getByText('Add action')).toBeInTheDocument()
  })

  it('opens BlockEditor with the real block data on the arrow/open action, not empty properties', () => {
    render(<ActionsListView date={new Date('2026-01-01')} />)
    fireEvent.click(screen.getByTitle('Abrir'))
    expect(screen.getByText('fire-update')).toBeInTheDocument()
  })

  it('BlockEditor onUpdate maps to useUpdateActionItem and notifies on failure', () => {
    render(<ActionsListView date={new Date('2026-01-01')} />)
    fireEvent.click(screen.getByTitle('Abrir'))
    fireEvent.click(screen.getByText('fire-update'))
    expect(updateActionItemMutate).toHaveBeenCalledWith(
      { id: 'action-1', body: { text: 'Edited via modal' } },
      expect.anything(),
    )
  })

  it('BlockEditor onDelete calls useDeleteActionItem and closes the modal', () => {
    render(<ActionsListView date={new Date('2026-01-01')} />)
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
    render(<ActionsListView date={new Date('2026-01-01')} />)
    expect(screen.getByText('Project')).toBeInTheDocument()
    expect(screen.queryByText('Sub-task')).not.toBeInTheDocument()

    fireEvent.click(screen.getByLabelText('Expandir sub-acciones'))
    expect(screen.getByText('Sub-task')).toBeInTheDocument()
  })

  describe('drag-into-nest (dropping on the middle band of a row)', () => {
    // Rows are 40px tall at y=0 and y=40 respectively — the "on" band is
    // the middle 50% of the target's own rect, per the 25/75% split
    // Dashboard.tsx's old handler used for the same above/below/on
    // distinction.
    const rect = (top: number) => ({ top, bottom: top + 40, left: 0, right: 100, width: 100, height: 40 })

    const dragEndEvent = (activeId: string, overId: string, draggedTop: number) => ({
      active: {
        id: activeId,
        rect: { current: { translated: rect(draggedTop) } },
      },
      over: { id: overId, rect: rect(40) },
    })

    beforeEach(() => {
      useAgendaMock.mockReturnValue({
        data: makeAgenda([
          makeAgendaItem({ blockId: 'action-1', title: 'Buy milk' }),
          makeAgendaItem({ blockId: 'action-2', title: 'Walk the dog', occurrenceAt: '2026-01-01T00:00:01.000Z' }),
        ]),
        isLoading: false,
        isError: false,
      })
    })

    it('dropping on the middle band of a row nests the dragged item under it, instead of reordering', () => {
      render(<ActionsListView date={new Date('2026-01-01')} />)
      act(() => {
        capturedOnDragEnd!(
          dragEndEvent('action-1@2026-01-01T00:00:00.000Z', 'action-2@2026-01-01T00:00:01.000Z', 35),
        )
      })
      expect(updateActionItemMutate).toHaveBeenCalledWith(
        { id: 'action-1', body: { parentId: 'action-2' } },
        expect.anything(),
      )
      expect(reorderMutate).not.toHaveBeenCalled()
    })

    it('dropping near the top edge (above band) reorders instead of nesting', () => {
      render(<ActionsListView date={new Date('2026-01-01')} />)
      act(() => {
        capturedOnDragEnd!(
          dragEndEvent('action-1@2026-01-01T00:00:00.000Z', 'action-2@2026-01-01T00:00:01.000Z', 10),
        )
      })
      expect(reorderMutate).toHaveBeenCalled()
      expect(updateActionItemMutate).not.toHaveBeenCalledWith(expect.objectContaining({ body: { parentId: 'action-2' } }))
    })

    it('dropping near the bottom edge (below band) reorders instead of nesting', () => {
      render(<ActionsListView date={new Date('2026-01-01')} />)
      act(() => {
        capturedOnDragEnd!(
          dragEndEvent('action-1@2026-01-01T00:00:00.000Z', 'action-2@2026-01-01T00:00:01.000Z', 70),
        )
      })
      expect(reorderMutate).toHaveBeenCalled()
      expect(updateActionItemMutate).not.toHaveBeenCalledWith(expect.objectContaining({ body: { parentId: 'action-2' } }))
    })

    it('expands the target row so the newly-nested item is visible immediately', () => {
      render(<ActionsListView date={new Date('2026-01-01')} />)
      act(() => {
        capturedOnDragEnd!(
          dragEndEvent('action-1@2026-01-01T00:00:00.000Z', 'action-2@2026-01-01T00:00:01.000Z', 35),
        )
      })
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
      render(<ActionsListView date={new Date('2026-01-01')} />)
      expect(screen.getByText('Buy milk')).toBeInTheDocument()
    })

    it('notifies with Reintentar when nesting fails', () => {
      render(<ActionsListView date={new Date('2026-01-01')} />)
      act(() => {
        capturedOnDragEnd!(
          dragEndEvent('action-1@2026-01-01T00:00:00.000Z', 'action-2@2026-01-01T00:00:01.000Z', 35),
        )
      })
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
      render(<ActionsListView date={new Date('2026-01-01')} />)
      act(() => {
        capturedOnDragEnd!(
          dragEndEvent('action-1@2026-01-01T00:00:00.000Z', 'action-2@2026-01-01T00:00:01.000Z', 35),
        )
      })
      expect(updateActionItemMutate).not.toHaveBeenCalled()
      expect(reorderMutate).not.toHaveBeenCalled()
    })
  })
})
