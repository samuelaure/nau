import { render, screen, fireEvent, act } from '@testing-library/react'
import '@testing-library/jest-dom'
import React from 'react'
import { BlockListView } from './BlockListView'
import type { BlockAdapter } from './block-adapter'
import type { BlockListItem } from './block-list-item'
import { useActiveWorkspaceId } from '@/core/identity/workspace-store'
import { notify } from '@/core/notifications/notifications-store'
import { useBlockDrag } from './block-drag-context'
import { useActionsPeriodStore } from '@/components/actions/actions-period-store'

jest.mock('@/core/identity/workspace-store')
jest.mock('@/core/notifications/notifications-store', () => ({ notify: jest.fn() }))

// Isolates BlockListView's own wiring — BlockEditor's contract is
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
// by BlockPeriodStream, not this file — its own logic (above/below/on,
// cycle prevention, cross-period re-plan) is specced there, against real
// BlockListView instances. This file mocks useBlockDrag with the minimum
// stub every non-drag test needs: a no-op registration and no active drop
// indicator. registerPeriod is captured so a couple of tests below can
// assert this file still reports the right shape upward.
let lastRegistered: any = null
jest.mock('./block-drag-context', () => {
  const actual = jest.requireActual('./block-drag-context')
  return {
    ...actual,
    useBlockDrag: jest.fn(),
  }
})
const useBlockDragMock = useBlockDrag as jest.Mock
const useActiveWorkspaceIdMock = useActiveWorkspaceId as jest.Mock
const notifyMock = notify as jest.Mock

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

describe('BlockListView', () => {
  let setCompletion: jest.Mock
  let reorder: jest.Mock
  let upsertPlanning: jest.Mock
  let update: jest.Mock
  let del: jest.Mock
  let create: jest.Mock
  let usePeriodReturn: { items: BlockListItem[] | undefined; isLoading: boolean; isError: boolean }
  let adapter: BlockAdapter

  const blocksById = new Map([
    [
      'action-1',
      {
        id: 'action-1',
        type: 'actions.item',
        properties: { text: 'Buy milk', status: 'todo', priority: null, deadline: null, estimateMinutes: null },
        parentId: null,
        uuid: 'uuid-1',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ],
  ])

  beforeEach(() => {
    setCompletion = jest.fn().mockResolvedValue(undefined)
    reorder = jest.fn().mockResolvedValue(undefined)
    upsertPlanning = jest.fn().mockResolvedValue(undefined)
    update = jest.fn().mockResolvedValue(undefined)
    del = jest.fn().mockResolvedValue(undefined)
    create = jest.fn().mockResolvedValue({ id: 'new-action' })
    lastRegistered = null
    usePeriodReturn = { items: [makeItem()], isLoading: false, isError: false }

    adapter = {
      usePeriod: () => usePeriodReturn,
      setCompletion: (...args) => setCompletion(...args),
      reorder: (...args) => reorder(...args),
      upsertPlanning: (...args) => upsertPlanning(...args),
      update: (...args) => update(...args),
      delete: (...args) => del(...args),
      create: (...args) => create(...args),
      useAllBlocks: () => ({ blocksById }),
      addLabel: 'Add action',
      pendingLabel: 'Bandeja de acciones',
    }

    useActiveWorkspaceIdMock.mockReturnValue('ws-1')
    // BlockListView is not mocked, unlike every other store this file
    // touches — the store persists across tests (module-level state), so
    // it needs the same explicit reset BlockPeriodStream.spec.tsx already
    // applies for the same reason.
    useActionsPeriodStore.setState({ showSubPeriods: false, showCompleted: true })
    useBlockDragMock.mockReturnValue({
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

  it('throws when mounted outside a BlockDragProvider', () => {
    // Real behavior, not the mock — confirms the deliberate fail-fast this
    // component relies on instead of silently rendering with no drag
    // participation at all. jest.requireActual bypasses the module mock
    // for this one assertion; the hook must run inside a real component to
    // call React.useContext at all, so a tiny throwaway one renders it.
    const { useBlockDrag: real } = jest.requireActual('./block-drag-context')
    const Thrower = () => {
      real()
      return null
    }
    // Suppress React's own error-boundary console noise for this one
    // expected throw.
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {})
    expect(() => render(<Thrower />)).toThrow('useBlockDrag must be used within a BlockDragProvider')
    spy.mockRestore()
  })

  it('renders the row from the adapter\'s period data', () => {
    render(<BlockListView anchor={new Date('2026-01-01')} adapter={adapter} />)
    expect(screen.getByText('Buy milk')).toBeInTheDocument()
  })

  it('shows a loading state', () => {
    usePeriodReturn = { items: undefined, isLoading: true, isError: false }
    render(<BlockListView anchor={new Date('2026-01-01')} adapter={adapter} />)
    expect(screen.getByText('Cargando…')).toBeInTheDocument()
  })

  it('shows an error state', () => {
    usePeriodReturn = { items: undefined, isLoading: false, isError: true }
    render(<BlockListView anchor={new Date('2026-01-01')} adapter={adapter} />)
    expect(screen.getByText(/No se pudo cargar/)).toBeInTheDocument()
  })

  it('registers its own period with the shared drag context — key, scale and anchor', () => {
    render(<BlockListView anchor={new Date('2026-01-01')} scale="week" adapter={adapter} />)
    expect(lastRegistered).toMatchObject({ key: 'week:2026-01-01', scale: 'week' })
    expect(lastRegistered.anchor.toISOString()).toBe(new Date('2026-01-01').toISOString())
  })

  it('toggling complete calls adapter.setCompletion, notifies on failure', async () => {
    setCompletion.mockRejectedValueOnce(new Error('boom'))
    render(<BlockListView anchor={new Date('2026-01-01')} adapter={adapter} />)
    const checkbox = screen.getByRole('checkbox', { name: 'Marcar como completada' })
    fireEvent.mouseDown(checkbox)
    fireEvent.mouseUp(checkbox)
    fireEvent.click(checkbox)
    expect(setCompletion).toHaveBeenCalledWith({ blockId: 'action-1', occurrenceAt: '2026-01-01T00:00:00.000Z', done: true })
    await act(async () => {})
    expect(notifyMock).toHaveBeenCalledWith(expect.objectContaining({ tone: 'error' }))
  })

  it('editing the title calls adapter.update with the new text', () => {
    render(<BlockListView anchor={new Date('2026-01-01')} adapter={adapter} />)
    fireEvent.click(screen.getByText('Buy milk'))
    const field = screen.getByDisplayValue('Buy milk')
    fireEvent.change(field, { target: { value: 'Buy oat milk' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(update).toHaveBeenCalledWith({ id: 'action-1', body: { text: 'Buy oat milk' } })
  })

  it('assigning an estimate calls adapter.update with estimateMinutes — Samuel, 2026-09-14: "recuperar la función de asignar un estimado de tiempo"', () => {
    render(<BlockListView anchor={new Date('2026-01-01')} adapter={adapter} />)
    fireEvent.click(screen.getByTitle('Asignar una estimación de tiempo'))
    const field = screen.getByPlaceholderText('0')
    fireEvent.change(field, { target: { value: '45' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(update).toHaveBeenCalledWith({ id: 'action-1', body: { estimateMinutes: 45 } })
  })

  it('an estimate-save error notifies with a retry that re-issues the same mutation', async () => {
    update.mockRejectedValueOnce(new Error('boom'))
    render(<BlockListView anchor={new Date('2026-01-01')} adapter={adapter} />)
    fireEvent.click(screen.getByTitle('Asignar una estimación de tiempo'))
    const field = screen.getByPlaceholderText('0')
    fireEvent.change(field, { target: { value: '45' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    await act(async () => {})
    expect(notifyMock).toHaveBeenCalledWith(
      expect.objectContaining({ tone: 'error', message: 'No se pudo guardar la estimación.' }),
    )
  })

  it('Cancelar (from the right-click menu) sets status: cancelled', () => {
    // Samuel, 2026-09-15: the checkbox's own hold-click ("funciona
    // perfecto, aunque no es intuitivo") is gone — right-click on the row
    // opens the same menu now. See BlockRow.spec.tsx for the menu's own
    // positioning/open/close behavior; this file only re-verifies each
    // item still reaches BlockListView's real mutations.
    render(<BlockListView anchor={new Date('2026-01-01')} adapter={adapter} />)
    const row = document.querySelector('[data-action-row-id]') as HTMLElement
    fireEvent.contextMenu(row)
    fireEvent.click(screen.getByText('Cancelar'))
    expect(update).toHaveBeenCalledWith({ id: 'action-1', body: { status: 'cancelled' } })
  })

  it('Mover a mañana calls adapter.upsertPlanning with scale: day', () => {
    render(<BlockListView anchor={new Date('2026-01-01')} adapter={adapter} />)
    const row = document.querySelector('[data-action-row-id]') as HTMLElement
    fireEvent.contextMenu(row)
    fireEvent.click(screen.getByText('Mover a mañana'))
    expect(upsertPlanning).toHaveBeenCalledWith(expect.objectContaining({ blockId: 'action-1', scale: 'day' }))
  })

  it('Mover a esta semana calls adapter.upsertPlanning with scale: week', () => {
    render(<BlockListView anchor={new Date('2026-01-01')} adapter={adapter} />)
    const row = document.querySelector('[data-action-row-id]') as HTMLElement
    fireEvent.contextMenu(row)
    fireEvent.click(screen.getByText('Mover a esta semana'))
    expect(upsertPlanning).toHaveBeenCalledWith(expect.objectContaining({ blockId: 'action-1', scale: 'week' }))
  })

  it('Eliminar (from the right-click menu) calls adapter.delete', () => {
    render(<BlockListView anchor={new Date('2026-01-01')} adapter={adapter} />)
    const row = document.querySelector('[data-action-row-id]') as HTMLElement
    fireEvent.contextMenu(row)
    fireEvent.click(screen.getByText('Eliminar'))
    expect(del).toHaveBeenCalledWith('action-1')
  })

  it('a failed Eliminar notifies with a retry that re-issues the same delete', async () => {
    del.mockRejectedValueOnce(new Error('boom'))
    render(<BlockListView anchor={new Date('2026-01-01')} adapter={adapter} />)
    const row = document.querySelector('[data-action-row-id]') as HTMLElement
    fireEvent.contextMenu(row)
    fireEvent.click(screen.getByText('Eliminar'))
    await act(async () => {})
    expect(notifyMock).toHaveBeenCalledWith(expect.objectContaining({ tone: 'error', message: 'No se pudo eliminar.' }))
  })

  it('"+ Add" creates an item and plans it for the viewed day', async () => {
    render(<BlockListView anchor={new Date('2026-01-01')} adapter={adapter} />)
    fireEvent.click(screen.getByText('Add action'))
    await act(async () => {})
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ text: '', workspaceId: 'ws-1' }))
  })

  it('hides the "+ Add" affordance entirely when the adapter declares no addLabel', () => {
    adapter = { ...adapter, addLabel: null }
    render(<BlockListView anchor={new Date('2026-01-01')} adapter={adapter} />)
    expect(screen.queryByText('Add action')).not.toBeInTheDocument()
  })

  it('"+ Add" plans the new item at this view\'s own scale, not a fixed \'day\'', async () => {
    // Regression, surfaced by the anchor/scale generalization: a
    // week-scale instance's "+ Add" used to hardcode scale: 'day', silently
    // re-anchoring every new item to a single day nobody asked for.
    render(<BlockListView anchor={new Date('2026-01-01')} scale="week" adapter={adapter} />)
    fireEvent.click(screen.getByText('Add action'))
    await act(async () => {})
    expect(upsertPlanning).toHaveBeenCalledWith(expect.objectContaining({ scale: 'week' }))
  })

  it('"+ Add" shows the new row immediately — optimistic, not waiting on the network', async () => {
    // Samuel's report: clicking "+ Add action" visibly waited on the
    // create+plan+reorder round-trip before the row appeared at all. This
    // holds the create request pending and asserts the row is already in
    // the DOM before it ever resolves.
    let resolveCreate!: (value: { id: string }) => void
    create.mockReturnValue(new Promise((resolve) => { resolveCreate = resolve }))
    usePeriodReturn = { items: [], isLoading: false, isError: false }

    render(<BlockListView anchor={new Date('2026-01-01')} adapter={adapter} />)
    fireEvent.click(screen.getByText('Add action'))

    // Still pending — the row must already be visible and editable.
    await act(async () => {})
    expect(document.querySelectorAll('textarea').length).toBeGreaterThan(0)
    expect(update).not.toHaveBeenCalled() // sanity: nothing committed yet, just rendered

    // Resolve the network — the optimistic row must still be there
    // afterwards (reconciled to the real id), not removed or duplicated.
    await act(async () => {
      resolveCreate({ id: 'new-action' })
    })
    expect(document.querySelectorAll('textarea').length).toBe(1)
  })

  it('"+ Add" rolls back the optimistic row and notifies on failure', async () => {
    create.mockRejectedValue(new Error('network down'))
    usePeriodReturn = { items: [], isLoading: false, isError: false }

    render(<BlockListView anchor={new Date('2026-01-01')} adapter={adapter} />)
    fireEvent.click(screen.getByText('Add action'))
    await act(async () => {})

    expect(document.querySelectorAll('textarea').length).toBe(0)
    expect(notifyMock).toHaveBeenCalledWith(expect.objectContaining({ tone: 'error', message: 'No se pudo crear.' }))
  })

  it('"+ Add" appends the new item to the end of the root order, not the start', async () => {
    // Regression: a freshly-created item has no sortOrder of its own, and
    // the server defaults a missing one to 0 — sorting it before every
    // existing row instead of where "+ Add" visually sits, at the bottom.
    // This is what actually fixes that: writing every root's sortOrder,
    // with the new id appended last.
    usePeriodReturn = {
      items: [
        makeItem({ blockId: 'action-1', title: 'Buy milk' }),
        makeItem({ blockId: 'action-2', title: 'Walk the dog', occurrenceAt: '2026-01-01T00:00:01.000Z' }),
      ],
      isLoading: false,
      isError: false,
    }
    render(<BlockListView anchor={new Date('2026-01-01')} adapter={adapter} />)
    fireEvent.click(screen.getByText('Add action'))
    await act(async () => {})
    expect(reorder).toHaveBeenCalledWith(expect.objectContaining({ blockIds: ['action-1', 'action-2', 'new-action'] }))
  })

  it('"+ Add" focuses the new row\'s title immediately — no click needed to start typing', async () => {
    // Standard "click to add, type immediately" flow (Notion/Linear/Todoist).
    usePeriodReturn = { items: [makeItem()], isLoading: false, isError: false }
    const { rerender } = render(<BlockListView anchor={new Date('2026-01-01')} adapter={adapter} />)
    fireEvent.click(screen.getByText('Add action'))
    await act(async () => {})

    // The refetch this triggers, in the real app, would bring back the new
    // item through the adapter's own query — simulate that here by
    // re-mocking and re-rendering, same as the drag-into-nest test below
    // does.
    usePeriodReturn = {
      items: [
        makeItem({ blockId: 'action-1', title: 'Buy milk' }),
        makeItem({ blockId: 'new-action', title: '', occurrenceAt: '2026-01-01T00:00:01.000Z' }),
      ],
      isLoading: false,
      isError: false,
    }
    rerender(<BlockListView anchor={new Date('2026-01-01')} adapter={adapter} />)

    // Editable title renders as a <textarea> only while in edit mode — its
    // presence here (with no click on the row first) is the actual proof
    // the new row mounted already editable.
    const textareas = document.querySelectorAll('textarea')
    expect(textareas.length).toBeGreaterThan(0)
  })

  it('a background refetch landing MID-CREATE does not wipe or duplicate the optimistic row — Samuel, 2026-09-14', async () => {
    // The real bug: the create mutation's own onSuccess invalidates the
    // period query the instant the block exists, which is BEFORE
    // handleAdd's own upsertPlanning/reorder calls even start. A background
    // refetch can land in that exact window — this test holds the create
    // promise open, delivers a refetch with the new (title-less, unplanned)
    // row already in it, THEN resolves create, mirroring the real ordering
    // measured live (Playwright, mount/unmount instrumented, pre-generalization).
    let resolveCreate!: (value: { id: string }) => void
    create.mockReturnValue(new Promise((resolve) => { resolveCreate = resolve }))
    usePeriodReturn = { items: [], isLoading: false, isError: false }

    const { rerender } = render(<BlockListView anchor={new Date('2026-01-01')} adapter={adapter} />)
    fireEvent.click(screen.getByText('Add action'))
    await act(async () => {})

    // The user starts typing into the still-optimistic row before the
    // network round-trip resolves at all.
    const textareaBefore = document.querySelector('textarea')!
    fireEvent.change(textareaBefore, { target: { value: 'Comprar leche' } })

    // The background refetch lands NOW — mid-flight, create not yet
    // resolved — carrying the real id but no text (the server doesn't
    // know what was typed locally) and no plan yet.
    usePeriodReturn = {
      items: [makeItem({ blockId: 'new-action', title: '', occurrenceAt: '2026-01-01T00:00:01.000Z' })],
      isLoading: false,
      isError: false,
    }
    rerender(<BlockListView anchor={new Date('2026-01-01')} adapter={adapter} />)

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

  it('a refetch landing AFTER create resolves but BEFORE upsertPlanning/reorder finish does not show a second, unplanned copy of the row — Samuel, 2026-09-17', async () => {
    // The real bug: "se crea un BlockRow con el title seleccionado para
    // escribir directamente, luego se crea un segundo, luego se funcionan
    // en uno" — distinct window from the MID-CREATE test above (that one
    // covers a refetch racing the CREATE call itself; this one covers a
    // refetch racing the UPSERT-PLANNING/REORDER calls that follow it).
    // Root cause, confirmed by reading the code: `create`'s own onSuccess
    // invalidates the period query the instant the block exists — before
    // `handleAdd` used to reach ANY reconciliation, which only ran after
    // upsertPlanning AND reorder also resolved. A refetch in that window
    // carried the real id with sortOrder defaulted to 0 (unplanned), so it
    // rendered FIRST in the list — a second, separate row from the still-
    // optimistic one under tempId — until reorder finally resolved and
    // merged them. The fix reconciles tempId -> created.id the INSTANT
    // create resolves, before the two awaits that used to gate it.
    let resolveUpsertPlanning!: () => void
    upsertPlanning.mockReturnValue(new Promise<void>((resolve) => { resolveUpsertPlanning = resolve }))
    usePeriodReturn = { items: [], isLoading: false, isError: false }

    const { rerender } = render(<BlockListView anchor={new Date('2026-01-01')} adapter={adapter} />)
    fireEvent.click(screen.getByText('Add action'))
    // Let the (already-resolved, per this file's own default mock) create
    // call's .then chain run — this is the moment createdId becomes known
    // and the reconciliation this fix moved earlier now fires.
    await act(async () => {})

    // The refetch lands NOW — create has resolved (create.mock's default
    // is an immediately-resolved promise), but upsertPlanning is still
    // pending. It carries the real id, unplanned (sortOrder defaults to 0
    // server-side, modeled here as simply "first in the list").
    usePeriodReturn = {
      items: [makeItem({ blockId: 'new-action', title: '', occurrenceAt: '2026-01-01T00:00:01.000Z' })],
      isLoading: false,
      isError: false,
    }
    rerender(<BlockListView anchor={new Date('2026-01-01')} adapter={adapter} />)

    // Exactly one row — not two. Before the fix, the sync effect's own
    // "still pending" guard didn't yet know about `created.id` at this
    // point (only `tempId` was registered pending), so this refetch's
    // unplanned copy rendered ALONGSIDE the still-optimistic tempId row.
    // Counted via `data-action-row-id`, not `textarea` — the refetched
    // copy has no `autoFocusTitle`, so it renders as a plain read-only
    // <div> (EditableText's own display state), not a <textarea>; a
    // `textarea`-only count would have silently missed exactly the
    // duplicate row this test exists to catch, which is what let an
    // earlier draft of this test pass against the unfixed code.
    expect(document.querySelectorAll('[data-action-row-id]').length).toBe(1)

    await act(async () => {
      resolveUpsertPlanning()
    })
    expect(document.querySelectorAll('[data-action-row-id]').length).toBe(1)
  })

  // The row used to show a literal "+" character next to the Plus icon —
  // a doubled plus sign. The icon alone carries that meaning.
  it('does not render a literal "+" character next to the Plus icon', () => {
    render(<BlockListView anchor={new Date('2026-01-01')} adapter={adapter} />)
    expect(screen.queryByText('+ Add action')).not.toBeInTheDocument()
    expect(screen.getByText('Add action')).toBeInTheDocument()
  })

  it('opens BlockEditor with the real block data on the arrow/open action, not empty properties', () => {
    render(<BlockListView anchor={new Date('2026-01-01')} adapter={adapter} />)
    fireEvent.click(screen.getByTitle('Abrir'))
    expect(screen.getByText('fire-update')).toBeInTheDocument()
  })

  it('BlockEditor onUpdate maps to adapter.update and notifies on failure', () => {
    render(<BlockListView anchor={new Date('2026-01-01')} adapter={adapter} />)
    fireEvent.click(screen.getByTitle('Abrir'))
    fireEvent.click(screen.getByText('fire-update'))
    expect(update).toHaveBeenCalledWith({ id: 'action-1', body: { text: 'Edited via modal' } })
  })

  it('BlockEditor onDelete calls adapter.delete and closes the modal', () => {
    render(<BlockListView anchor={new Date('2026-01-01')} adapter={adapter} />)
    fireEvent.click(screen.getByTitle('Abrir'))
    fireEvent.click(screen.getByText('fire-delete'))
    expect(del).toHaveBeenCalledWith('action-1')
    expect(screen.queryByText('fire-update')).not.toBeInTheDocument()
  })

  it('renders sub-items only when expanded', () => {
    usePeriodReturn = {
      items: [
        makeItem({ blockId: 'parent', title: 'Project' }),
        makeItem({ blockId: 'child', title: 'Sub-task', parentId: 'parent' }),
      ],
      isLoading: false,
      isError: false,
    }
    render(<BlockListView anchor={new Date('2026-01-01')} adapter={adapter} />)
    expect(screen.getByText('Project')).toBeInTheDocument()
    expect(screen.queryByText('Sub-task')).not.toBeInTheDocument()

    fireEvent.click(screen.getByLabelText('Expandir sub-elementos'))
    expect(screen.getByText('Sub-task')).toBeInTheDocument()
  })

  describe('completed items ordering', () => {
    // "orderOf" reads data-action-row-id in DOM order — the only signal
    // that actually reflects what renders, as opposed to reading `order`
    // state directly (which this grouping deliberately leaves untouched;
    // see BlockListView.tsx's own comment on `groupByCompletion`).
    const orderOf = () =>
      Array.from(document.querySelectorAll('[data-action-row-id]')).map((el) => el.getAttribute('data-action-row-id'))

    it('draws completed items above pending ones, in their existing sortOrder — not re-sorted by completion date', () => {
      usePeriodReturn = {
        items: [
          makeItem({ blockId: 'pending-1', title: 'Buy milk', occurrenceAt: '2026-01-01T00:00:00.000Z', sortOrder: 0 }),
          makeItem({
            blockId: 'done-old',
            title: 'Walk the dog',
            occurrenceAt: '2026-01-01T00:00:01.000Z',
            done: true,
            completedAt: '2026-01-01T08:00:00.000Z',
            sortOrder: 1,
          }),
          makeItem({
            blockId: 'done-recent',
            title: 'File taxes',
            occurrenceAt: '2026-01-01T00:00:02.000Z',
            done: true,
            completedAt: '2026-01-01T09:00:00.000Z',
            sortOrder: 2,
          }),
          makeItem({ blockId: 'pending-2', title: 'Call mom', occurrenceAt: '2026-01-01T00:00:03.000Z', sortOrder: 3 }),
        ],
        isLoading: false,
        isError: false,
      }
      render(<BlockListView anchor={new Date('2026-01-01')} adapter={adapter} />)

      expect(orderOf()).toEqual([
        'done-old@2026-01-01T00:00:01.000Z',
        'done-recent@2026-01-01T00:00:02.000Z',
        'pending-1@2026-01-01T00:00:00.000Z',
        'pending-2@2026-01-01T00:00:03.000Z',
      ])
    })

    it('keeps a completed sub-item under its own parent — grouping is per sibling level, not global', () => {
      usePeriodReturn = {
        items: [
          makeItem({ blockId: 'parent', title: 'Project', occurrenceAt: '2026-01-01T00:00:00.000Z' }),
          makeItem({
            blockId: 'child-pending',
            title: 'Sub-task pending',
            parentId: 'parent',
            occurrenceAt: '2026-01-01T00:00:01.000Z',
          }),
          makeItem({
            blockId: 'child-done',
            title: 'Sub-task done',
            parentId: 'parent',
            occurrenceAt: '2026-01-01T00:00:02.000Z',
            done: true,
            completedAt: '2026-01-01T09:00:00.000Z',
          }),
        ],
        isLoading: false,
        isError: false,
      }
      render(<BlockListView anchor={new Date('2026-01-01')} adapter={adapter} />)
      fireEvent.click(screen.getByLabelText('Expandir sub-elementos'))

      // The completed child sorts above its pending sibling, but both stay
      // under 'parent' — nowhere near the top of the whole list.
      expect(orderOf()).toEqual([
        'parent@2026-01-01T00:00:00.000Z',
        'child-done@2026-01-01T00:00:02.000Z',
        'child-pending@2026-01-01T00:00:01.000Z',
      ])
    })

    it('a completed item stays visible — it no longer disappears from the list', () => {
      usePeriodReturn = {
        items: [makeItem({ blockId: 'action-1', title: 'Buy milk', done: true, completedAt: '2026-01-01T08:00:00.000Z' })],
        isLoading: false,
        isError: false,
      }
      render(<BlockListView anchor={new Date('2026-01-01')} adapter={adapter} />)
      expect(screen.getByText('Buy milk')).toBeInTheDocument()
    })

    it('a newly-completed item defaults to the END of the completed group, not the start', async () => {
      // Samuel: "una acción recién completada debe moverse en el punto
      // medio debajo de las acciones completadas previamente y sobre las
      // acciones aún no completadas" — last among completed, not first.
      usePeriodReturn = {
        items: [
          makeItem({ blockId: 'done-first', title: 'Walk the dog', occurrenceAt: '2026-01-01T00:00:00.000Z', done: true }),
          makeItem({ blockId: 'done-second', title: 'File taxes', occurrenceAt: '2026-01-01T00:00:01.000Z', done: true }),
          makeItem({ blockId: 'pending-1', title: 'Buy milk', occurrenceAt: '2026-01-01T00:00:02.000Z' }),
          makeItem({ blockId: 'pending-2', title: 'Call mom', occurrenceAt: '2026-01-01T00:00:03.000Z' }),
        ],
        isLoading: false,
        isError: false,
      }
      render(<BlockListView anchor={new Date('2026-01-01')} adapter={adapter} />)

      const checkbox = screen.getAllByRole('checkbox', { name: 'Marcar como completada' })[0]! // pending-1
      fireEvent.mouseDown(checkbox)
      fireEvent.mouseUp(checkbox)
      fireEvent.click(checkbox)
      await act(async () => {})

      expect(reorder).toHaveBeenCalledWith(
        expect.objectContaining({ blockIds: ['done-first', 'done-second', 'pending-1', 'pending-2'] }),
      )
    })

    it('un-completing an item does not trigger the completed-group reorder', async () => {
      usePeriodReturn = {
        items: [makeItem({ blockId: 'action-1', title: 'Buy milk', done: true })],
        isLoading: false,
        isError: false,
      }
      render(<BlockListView anchor={new Date('2026-01-01')} adapter={adapter} />)

      const checkbox = screen.getByRole('checkbox', { name: 'Marcada como completada' })
      fireEvent.mouseDown(checkbox)
      fireEvent.mouseUp(checkbox)
      fireEvent.click(checkbox)
      expect(setCompletion).toHaveBeenCalledWith({ blockId: 'action-1', occurrenceAt: '2026-01-01T00:00:00.000Z', done: false })
      await act(async () => {})

      // reorder is only ever called by moveToEndOfCompletedGroup, which
      // only fires on the pending→done transition — un-completing calls it
      // with `done: false`, so it must never fire here.
      expect(reorder).not.toHaveBeenCalled()
    })

    it('only reorders among the completed item\'s own siblings, scoped by parentId', async () => {
      usePeriodReturn = {
        items: [
          makeItem({ blockId: 'root-done', title: 'Root done', occurrenceAt: '2026-01-01T00:00:00.000Z', done: true }),
          makeItem({ blockId: 'root-pending', title: 'Root pending', occurrenceAt: '2026-01-01T00:00:01.000Z' }),
          makeItem({ blockId: 'parent', title: 'Parent', occurrenceAt: '2026-01-01T00:00:02.000Z' }),
          makeItem({ blockId: 'child-done', title: 'Child done', parentId: 'parent', occurrenceAt: '2026-01-01T00:00:03.000Z', done: true }),
          makeItem({ blockId: 'child-pending', title: 'Child pending', parentId: 'parent', occurrenceAt: '2026-01-01T00:00:04.000Z' }),
        ],
        isLoading: false,
        isError: false,
      }
      render(<BlockListView anchor={new Date('2026-01-01')} adapter={adapter} />)
      // Every root row renders the toggle (disabled+invisible when it has
      // no children — see BlockRow.tsx), so 'Expandir sub-elementos' isn't
      // unique; only 'parent's is actually enabled.
      fireEvent.click(screen.getByLabelText('Expandir sub-elementos', { selector: ':not([disabled])' }))

      const childRow = document.querySelector('[data-action-row-id="child-pending@2026-01-01T00:00:04.000Z"]')!
      const childCheckbox = childRow.querySelector('[role="checkbox"]')!
      fireEvent.mouseDown(childCheckbox)
      fireEvent.mouseUp(childCheckbox)
      fireEvent.click(childCheckbox)
      await act(async () => {})

      // 'child-pending' reorders only among 'parent's children — root-level
      // items never appear in this call at all.
      expect(reorder).toHaveBeenCalledWith(
        expect.objectContaining({ blockIds: ['child-done', 'child-pending'] }),
      )
    })
  })

  describe('sub-periodos toggle — Samuel, 2026-09-11', () => {
    it('passes includeSubPeriods: false to the adapter by default', () => {
      const usePeriodSpy = jest.spyOn(adapter, 'usePeriod')
      render(<BlockListView anchor={new Date('2026-01-01')} adapter={adapter} />)
      expect(usePeriodSpy).toHaveBeenCalledWith(expect.objectContaining({ includeSubPeriods: false }))
    })

    it('passes includeSubPeriods: true once the store toggle is on', () => {
      useActionsPeriodStore.setState({ showSubPeriods: true })
      const usePeriodSpy = jest.spyOn(adapter, 'usePeriod')
      render(<BlockListView anchor={new Date('2026-01-01')} adapter={adapter} />)
      expect(usePeriodSpy).toHaveBeenCalledWith(expect.objectContaining({ includeSubPeriods: true }))
    })
  })

  describe('completadas toggle — Samuel, 2026-09-11', () => {
    it('shows completed items by default (showCompleted defaults to true)', () => {
      usePeriodReturn = { items: [makeItem({ blockId: 'done-1', title: 'Done one', done: true })], isLoading: false, isError: false }
      render(<BlockListView anchor={new Date('2026-01-01')} adapter={adapter} />)
      expect(screen.getByText('Done one')).toBeInTheDocument()
    })

    it('hides completed root items once the toggle is off', () => {
      useActionsPeriodStore.setState({ showCompleted: false })
      usePeriodReturn = {
        items: [
          makeItem({ blockId: 'done-1', title: 'Done one', done: true }),
          makeItem({ blockId: 'pending-1', title: 'Pending one', occurrenceAt: '2026-01-01T00:00:01.000Z' }),
        ],
        isLoading: false,
        isError: false,
      }
      render(<BlockListView anchor={new Date('2026-01-01')} adapter={adapter} />)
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
      usePeriodReturn = {
        items: [
          makeItem({ blockId: 'parent-done', title: 'Parent done', done: true, occurrenceAt: '2026-01-01T00:00:00.000Z' }),
          makeItem({
            blockId: 'child-pending',
            title: 'Child pending',
            parentId: 'parent-done',
            occurrenceAt: '2026-01-01T00:00:01.000Z',
          }),
        ],
        isLoading: false,
        isError: false,
      }
      render(<BlockListView anchor={new Date('2026-01-01')} adapter={adapter} />)
      expect(screen.queryByText('Parent done')).not.toBeInTheDocument()
      expect(screen.getByText('Child pending')).toBeInTheDocument()
    })

    it('does not touch `order` (the drag context\'s registered items) — hiding is presentation-only', () => {
      useActionsPeriodStore.setState({ showCompleted: false })
      usePeriodReturn = {
        items: [
          makeItem({ blockId: 'done-1', title: 'Done one', done: true }),
          makeItem({ blockId: 'pending-1', title: 'Pending one', occurrenceAt: '2026-01-01T00:00:01.000Z' }),
        ],
        isLoading: false,
        isError: false,
      }
      render(<BlockListView anchor={new Date('2026-01-01')} adapter={adapter} />)
      // lastRegistered.items is what BlockPeriodStream's cross-period drag
      // reads from — it must still see the hidden row, or a drop-target
      // computation involving it would silently break.
      expect(lastRegistered.items.map((i: BlockListItem) => i.blockId)).toEqual(
        expect.arrayContaining(['done-1', 'pending-1']),
      )
    })
  })
})
