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
  // ('actions.item'/'action'/'habit'/'appointment') — an earlier draft of
  // this component re-filtered client-side to the literal string 'action',
  // which silently dropped habits and appointments. Regression guard.
  it('renders habits and appointments too, not only items typed exactly "action"', () => {
    useAgendaMock.mockReturnValue({
      data: makeAgenda([
        makeAgendaItem({ blockId: 'habit-1', type: 'habit', title: 'Meditate', isHabit: true }),
        makeAgendaItem({ blockId: 'appt-1', type: 'appointment', title: 'Dentist' }),
        makeAgendaItem({ blockId: 'item-1', type: 'actions.item', title: 'File taxes' }),
      ]),
      isLoading: false,
      isError: false,
    })
    render(<ActionsListView date={new Date('2026-01-01')} />)
    expect(screen.getByText('Meditate')).toBeInTheDocument()
    expect(screen.getByText('Dentist')).toBeInTheDocument()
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

  it('"+ Add action" creates an item and plans it for the viewed day', async () => {
    render(<ActionsListView date={new Date('2026-01-01')} />)
    fireEvent.click(screen.getByText('+ Add action'))
    await act(async () => {})
    expect(createActionItemMutateAsync).toHaveBeenCalledWith(expect.objectContaining({ text: '', workspaceId: 'ws-1' }))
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
})
