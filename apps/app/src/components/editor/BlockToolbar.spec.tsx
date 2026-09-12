import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import React from 'react'
import { BlockToolbar } from './BlockToolbar'
import { apiClient } from '@/lib/api-client'

/**
 * Shared between NoteCard's on-hover row and BlockEditor's open editor — see
 * BlockToolbar.tsx's docstring. No spec existed before this: the flex-1
 * right-alignment bug (nau session 2026-09-03/04) shipped and needed two
 * rounds of manual user testing to catch. These specs cover the parts a DOM
 * assertion actually can: menu open/close, the Eliminar action, and the
 * Planificación button's own gating/open behavior — not the visual alignment
 * itself (that needs a real layout engine, not jsdom).
 *
 * Recordatorio/Frecuencia/Mover a… (three separate disabled buttons) collapsed
 * into one "Planificación" button opening `PlanningModal` (2026-09-12, the
 * modal's own first implementation) — these specs now cover the ONE button
 * this file renders instead of the three retired placeholders.
 */
jest.mock('@/lib/api-client', () => ({
  apiClient: { get: jest.fn(), post: jest.fn(), patch: jest.fn(), delete: jest.fn() },
}))

const apiClientMock = apiClient as jest.Mocked<typeof apiClient>

const queryClient = new QueryClient()
const wrapper = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
)

describe('BlockToolbar', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    queryClient.clear()
    apiClientMock.get.mockResolvedValue(null)
  })

  it('renders Planificación (enabled, has a real blockId) and Etiquetas (still a disabled placeholder)', () => {
    render(<BlockToolbar blockId="block-1" onDelete={jest.fn()} />, { wrapper })
    expect(screen.getByTitle('Planificación')).not.toBeDisabled()
    expect(screen.getByTitle('Etiquetas — próximamente')).toBeDisabled()
  })

  it('Planificación is disabled when blockId is null — BlockEditor\'s own "capture a new note" mode, nothing real to plan yet', () => {
    render(<BlockToolbar blockId={null} onDelete={jest.fn()} />, { wrapper })
    // ToolbarButton's own title swaps to "<title> — próximamente" while
    // disabled (same convention Etiquetas already uses above).
    expect(screen.getByTitle('Planificación — próximamente')).toBeDisabled()
  })

  it('clicking Planificación opens PlanningModal', async () => {
    render(<BlockToolbar blockId="block-1" onDelete={jest.fn()} />, { wrapper })
    fireEvent.click(screen.getByTitle('Planificación'))
    expect(screen.getByRole('dialog', { name: 'Planificación' })).toBeInTheDocument()
    // Confirms the modal is actually wired to the SAME blockId this
    // toolbar was given, not a stale/placeholder one.
    await waitFor(() => expect(apiClientMock.get).toHaveBeenCalledWith('/time/planning/block-1'))
  })

  it('the Eliminar menu is closed by default', () => {
    render(<BlockToolbar blockId="block-1" onDelete={jest.fn()} />, { wrapper })
    expect(screen.queryByText('Eliminar')).not.toBeInTheDocument()
  })

  it('opens the menu on click and shows Eliminar', () => {
    render(<BlockToolbar blockId="block-1" onDelete={jest.fn()} />, { wrapper })
    fireEvent.click(screen.getByLabelText('Más opciones'))
    expect(screen.getByText('Eliminar')).toBeInTheDocument()
  })

  it('calls onDelete and closes the menu when Eliminar is clicked', () => {
    const onDelete = jest.fn()
    render(<BlockToolbar blockId="block-1" onDelete={onDelete} />, { wrapper })
    fireEvent.click(screen.getByLabelText('Más opciones'))
    fireEvent.click(screen.getByText('Eliminar'))
    expect(onDelete).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('Eliminar')).not.toBeInTheDocument()
  })

  it('disables Eliminar when canDelete is false', () => {
    render(<BlockToolbar blockId="block-1" onDelete={jest.fn()} canDelete={false} />, { wrapper })
    fireEvent.click(screen.getByLabelText('Más opciones'))
    expect(screen.getByText('Eliminar')).toBeDisabled()
  })

  it('closes the menu on an outside click', () => {
    render(
      <div>
        <BlockToolbar blockId="block-1" onDelete={jest.fn()} />
        <button>outside</button>
      </div>,
      { wrapper },
    )
    fireEvent.click(screen.getByLabelText('Más opciones'))
    expect(screen.getByText('Eliminar')).toBeInTheDocument()
    fireEvent.mouseDown(screen.getByText('outside'))
    expect(screen.queryByText('Eliminar')).not.toBeInTheDocument()
  })
})
