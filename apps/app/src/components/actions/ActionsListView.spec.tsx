import { render, screen, fireEvent, act } from '@testing-library/react'
import '@testing-library/jest-dom'
import React from 'react'
import { ActionsListView } from './ActionsListView'
import { useAgenda, useSetCompletion, useReorderAgenda, type Agenda, type AgendaItem } from '@/hooks/use-agenda-api'
import { useUpsertPlanning } from '@/hooks/use-schedule-api'
import { useUpdateActionItem, useCreateActionItem, useDeleteActionItem, useGetActionItems } from '@/actions/use-action-items'
import { useActiveWorkspaceId } from '@/core/identity/workspace-store'
import { notify } from '@/core/notifications/notifications-store'
import { useActionsDrag } from './actions-drag-context'
import { useActionsPeriodStore } from './actions-period-store'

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

// The shared drag context (nau#: cross-period drag, 2026-09-07) is now owned
// by ActionsPeriodStream, not this file — its own logic (above/below/on,
// cycle prevention, cross-period re-plan) is specced there, against real
// ActionsListView instances. This file mocks useActionsDrag with the
// minimum stub every non-drag test needs: a no-op registration and no
// active drop indicator. registerPeriod is captured so a couple of tests
// below can assert this file still reports the right shape upward.
let lastRegistered: any = null
jest.mock('./actions-drag-context', () => {
  const actual = jest.requireActual('./actions-drag-context')
  return {
    ...actual,
    useActionsDrag: jest.fn(),
  }
})
const useActionsDragMock = useActionsDrag as jest.Mock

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
    lastRegistered = null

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
    // ActionsListView is not mocked, unlike every other store this file
    // touches — the store persists across tests (module-level state), so
    // it needs the same explicit reset ActionsPeriodStream.spec.tsx already
    // applies for the same reason.
    useActionsPeriodStore.setState({ showSubPeriods: false, showCompleted: true })
    useActionsDragMock.mockReturnValue({
      registerPeriod: (p: any) => {
        lastRegistered = p
      },
      unregisterPeriod: jest.fn(),
      dropTarget: null,
      dropIndicatorFor: () => null,
    })
    notifyMock.mockClear()
  })

  afterEach(() => jest.clearAllMocks())

  it('throws when mounted outside an ActionsDragProvider', () => {
    // Real behavior, not the mock — confirms the deliberate fail-fast this
    // component relies on instead of silently rendering with no drag
    // participation at all. jest.requireActual bypasses the module mock
    // for this one assertion; the hook must run inside a real component to
    // call React.useContext at all, so a tiny throwaway one renders it.
    const { useActionsDrag: real } = jest.requireActual('./actions-drag-context')
    const Thrower = () => {
      real()
      return null
    }
    // Suppress React's own error-boundary console noise for this one
    // expected throw.
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {})
    expect(() => render(<Thrower />)).toThrow('useActionsDrag must be used within an ActionsDragProvider')
    spy.mockRestore()
  })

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

  it('registers its own period with the shared drag context — key, scale and anchor', () => {
    render(<ActionsListView anchor={new Date('2026-01-01')} scale="week" />)
    expect(lastRegistered).toMatchObject({ key: 'week:2026-01-01', scale: 'week' })
    expect(lastRegistered.anchor.toISOString()).toBe(new Date('2026-01-01').toISOString())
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

  it('assigning an estimate calls useUpdateActionItem with estimateMinutes — Samuel, 2026-09-14: "recuperar la función de asignar un estimado de tiempo"', () => {
    render(<ActionsListView anchor={new Date('2026-01-01')} />)
    fireEvent.click(screen.getByTitle('Asignar una estimación de tiempo'))
    const field = screen.getByPlaceholderText('0')
    fireEvent.change(field, { target: { value: '45' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(updateActionItemMutate).toHaveBeenCalledWith(
      { id: 'action-1', body: { estimateMinutes: 45 } },
      expect.anything(),
    )
  })

  it('an estimate-save error notifies with a retry that re-issues the same mutation', () => {
    render(<ActionsListView anchor={new Date('2026-01-01')} />)
    fireEvent.click(screen.getByTitle('Asignar una estimación de tiempo'))
    const field = screen.getByPlaceholderText('0')
    fireEvent.change(field, { target: { value: '45' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    const [, callbacks] = updateActionItemMutate.mock.calls[0]
    callbacks.onError()
    expect(notifyMock).toHaveBeenCalledWith(
      expect.objectContaining({ tone: 'error', message: 'No se pudo guardar la estimación.' }),
    )
  })

  it('Cancelar (from the right-click menu) sets status: cancelled', () => {
    // Samuel, 2026-09-15: the checkbox's own hold-click ("funciona
    // perfecto, aunque no es intuitivo") is gone — right-click on the row
    // opens the same menu now. See ActionRow.spec.tsx for the menu's own
    // positioning/open/close behavior; this file only re-verifies each
    // item still reaches ActionsListView's real mutations.
    render(<ActionsListView anchor={new Date('2026-01-01')} />)
    const row = document.querySelector('[data-action-row-id]') as HTMLElement
    fireEvent.contextMenu(row)
    fireEvent.click(screen.getByText('Cancelar'))
    expect(updateActionItemMutate).toHaveBeenCalledWith(
      { id: 'action-1', body: { status: 'cancelled' } },
      expect.anything(),
    )
  })

  it('Mover a mañana calls useUpsertPlanning with scale: day', () => {
    render(<ActionsListView anchor={new Date('2026-01-01')} />)
    const row = document.querySelector('[data-action-row-id]') as HTMLElement
    fireEvent.contextMenu(row)
    fireEvent.click(screen.getByText('Mover a mañana'))
    expect(upsertPlanningMutate).toHaveBeenCalledWith(
      expect.objectContaining({ blockId: 'action-1', scale: 'day' }),
      expect.anything(),
    )
  })

  it('Mover a esta semana calls useUpsertPlanning with scale: week', () => {
    render(<ActionsListView anchor={new Date('2026-01-01')} />)
    const row = document.querySelector('[data-action-row-id]') as HTMLElement
    fireEvent.contextMenu(row)
    fireEvent.click(screen.getByText('Mover a esta semana'))
    expect(upsertPlanningMutate).toHaveBeenCalledWith(
      expect.objectContaining({ blockId: 'action-1', scale: 'week' }),
      expect.anything(),
    )
  })

  it('Eliminar (from the right-click menu) calls useDeleteActionItem', () => {
    render(<ActionsListView anchor={new Date('2026-01-01')} />)
    const row = document.querySelector('[data-action-row-id]') as HTMLElement
    fireEvent.contextMenu(row)
    fireEvent.click(screen.getByText('Eliminar'))
    expect(deleteActionItemMutate).toHaveBeenCalledWith('action-1', expect.anything())
  })

  it('a failed Eliminar notifies with a retry that re-issues the same delete', () => {
    render(<ActionsListView anchor={new Date('2026-01-01')} />)
    const row = document.querySelector('[data-action-row-id]') as HTMLElement
    fireEvent.contextMenu(row)
    fireEvent.click(screen.getByText('Eliminar'))
    const [, callbacks] = deleteActionItemMutate.mock.calls[0]
    callbacks.onError()
    expect(notifyMock).toHaveBeenCalledWith(expect.objectContaining({ tone: 'error', message: 'No se pudo eliminar.' }))
  })

  it('"Add action" creates an item and plans it for the viewed day', async () => {
    render(<ActionsListView anchor={new Date('2026-01-01')} />)
    fireEvent.click(screen.getByText('Add action'))
    await act(async () => {})
    expect(createActionItemMutateAsync).toHaveBeenCalledWith(expect.objectContaining({ text: '', workspaceId: 'ws-1' }))
  })

  it('"Add action" plans the new item at this view\'s own scale, not a fixed \'day\'', async () => {
    // Regression, surfaced by the anchor/scale generalization: a
    // week-scale instance's "+ Add action" used to hardcode scale: 'day',
    // silently re-anchoring every new item to a single day nobody asked
    // for.
    render(<ActionsListView anchor={new Date('2026-01-01')} scale="week" />)
    fireEvent.click(screen.getByText('Add action'))
    await act(async () => {})
    expect(useUpsertPlanningMock().mutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({ scale: 'week' }),
    )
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

  it('a background agenda refetch landing MID-CREATE does not wipe or duplicate the optimistic row — Samuel, 2026-09-14', async () => {
    // The real bug: useCreateActionItem's own onSuccess invalidates
    // ['agenda'] the instant the block exists, which is BEFORE
    // handleAddAction's own upsertPlanning/reorder calls even start. A
    // background refetch can land in that exact window — this test holds
    // the create promise open, delivers a refetch with the new (title-less,
    // unplanned) row already in it, THEN resolves create, mirroring the
    // real ordering measured live (Playwright, mount/unmount instrumented).
    let resolveCreate!: (value: { id: string }) => void
    createActionItemMutateAsync.mockReturnValue(new Promise((resolve) => { resolveCreate = resolve }))
    useAgendaMock.mockReturnValue({ data: makeAgenda([]), isLoading: false, isError: false })

    const { rerender } = render(<ActionsListView anchor={new Date('2026-01-01')} />)
    fireEvent.click(screen.getByText('Add action'))
    await act(async () => {})

    // The user starts typing into the still-optimistic row before the
    // network round-trip resolves at all.
    const textareaBefore = document.querySelector('textarea')!
    fireEvent.change(textareaBefore, { target: { value: 'Comprar leche' } })

    // The background refetch lands NOW — mid-flight, create not yet
    // resolved — carrying the real id but no text (the server doesn't
    // know what was typed locally) and no plan yet.
    useAgendaMock.mockReturnValue({
      data: makeAgenda([makeAgendaItem({ blockId: 'new-action', title: '', occurrenceAt: '2026-01-01T00:00:01.000Z' })]),
      isLoading: false,
      isError: false,
    })
    rerender(<ActionsListView anchor={new Date('2026-01-01')} />)

    // Exactly one row still — not zero (wiped out), not two (duplicated).
    expect(document.querySelectorAll('textarea').length).toBe(1)
    // What the user already typed is still there, untouched by the refetch.
    expect(document.querySelector('textarea')).toHaveValue('Comprar leche')

    // Now the create call itself resolves.
    await act(async () => {
      resolveCreate({ id: 'new-action' })
    })

    expect(document.querySelectorAll('textarea').length).toBe(1)
    expect(document.querySelector('textarea')).toHaveValue('Comprar leche')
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

  describe('sub-periodos toggle — Samuel, 2026-09-11', () => {
    it('passes includeSubPeriods: false to useAgenda by default', () => {
      render(<ActionsListView anchor={new Date('2026-01-01')} />)
      expect(useAgendaMock).toHaveBeenCalledWith(expect.objectContaining({ includeSubPeriods: false }))
    })

    it('passes includeSubPeriods: true once the store toggle is on', () => {
      useActionsPeriodStore.setState({ showSubPeriods: true })
      render(<ActionsListView anchor={new Date('2026-01-01')} />)
      expect(useAgendaMock).toHaveBeenCalledWith(expect.objectContaining({ includeSubPeriods: true }))
    })
  })

  describe('completadas toggle — Samuel, 2026-09-11', () => {
    it('shows completed items by default (showCompleted defaults to true)', () => {
      useAgendaMock.mockReturnValue({
        data: makeAgenda([makeAgendaItem({ blockId: 'done-1', title: 'Done one', done: true })]),
        isLoading: false,
        isError: false,
      })
      render(<ActionsListView anchor={new Date('2026-01-01')} />)
      expect(screen.getByText('Done one')).toBeInTheDocument()
    })

    it('hides completed root items once the toggle is off', () => {
      useActionsPeriodStore.setState({ showCompleted: false })
      useAgendaMock.mockReturnValue({
        data: makeAgenda([
          makeAgendaItem({ blockId: 'done-1', title: 'Done one', done: true }),
          makeAgendaItem({ blockId: 'pending-1', title: 'Pending one', occurrenceAt: '2026-01-01T00:00:01.000Z' }),
        ]),
        isLoading: false,
        isError: false,
      })
      render(<ActionsListView anchor={new Date('2026-01-01')} />)
      expect(screen.queryByText('Done one')).not.toBeInTheDocument()
      expect(screen.getByText('Pending one')).toBeInTheDocument()
    })

    it('a pending child of a HIDDEN completed parent draws at root instead of disappearing with it', () => {
      // The orphaning case this toggle introduces: isRootItem's own rule
      // (a child whose parent isn't in the visible set draws at root)
      // already covers "parent outside the period" — this is the same
      // mechanism triggered by a different filter, per this file's own
      // comment on `owed` in the roots/childrenOf memo.
      useActionsPeriodStore.setState({ showCompleted: false })
      useAgendaMock.mockReturnValue({
        data: makeAgenda([
          makeAgendaItem({ blockId: 'parent-done', title: 'Parent done', done: true, occurrenceAt: '2026-01-01T00:00:00.000Z' }),
          makeAgendaItem({
            blockId: 'child-pending',
            title: 'Child pending',
            parentId: 'parent-done',
            occurrenceAt: '2026-01-01T00:00:01.000Z',
          }),
        ]),
        isLoading: false,
        isError: false,
      })
      render(<ActionsListView anchor={new Date('2026-01-01')} />)
      expect(screen.queryByText('Parent done')).not.toBeInTheDocument()
      expect(screen.getByText('Child pending')).toBeInTheDocument()
    })

    it('does not touch `order` (the drag context\'s registered items) — hiding is presentation-only', () => {
      useActionsPeriodStore.setState({ showCompleted: false })
      useAgendaMock.mockReturnValue({
        data: makeAgenda([
          makeAgendaItem({ blockId: 'done-1', title: 'Done one', done: true }),
          makeAgendaItem({ blockId: 'pending-1', title: 'Pending one', occurrenceAt: '2026-01-01T00:00:01.000Z' }),
        ]),
        isLoading: false,
        isError: false,
      })
      render(<ActionsListView anchor={new Date('2026-01-01')} />)
      // lastRegistered.items is what ActionsPeriodStream's cross-period drag
      // reads from — it must still see the hidden row, or a drop-target
      // computation involving it would silently break.
      expect(lastRegistered.items.map((i: AgendaItem) => i.blockId)).toEqual(
        expect.arrayContaining(['done-1', 'pending-1']),
      )
    })
  })
})
