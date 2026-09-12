import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import React from 'react'
import { PlanningModal } from './PlanningModal'
import { apiClient } from '@/lib/api-client'
import { notify } from '@/core/notifications/notifications-store'

jest.mock('@/lib/api-client', () => ({
  apiClient: { get: jest.fn(), post: jest.fn(), patch: jest.fn(), delete: jest.fn() },
}))
jest.mock('@/core/notifications/notifications-store', () => ({ notify: jest.fn() }))

const apiClientMock = apiClient as jest.Mocked<typeof apiClient>
const notifyMock = notify as jest.Mock

const queryClient = new QueryClient()
const wrapper = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
)

const EXISTING_PLANNING = {
  id: 'p-1',
  blockId: 'block-1',
  system: 'gregorian',
  scale: 'week',
  anchor: '2026-06-22T00:00:00.000Z',
  from: '2026-06-22T00:00:00.000Z',
  to: '2026-06-29T00:00:00.000Z',
  recurrence: 'FREQ=DAILY;INTERVAL=3',
  recurrenceTimezone: null,
  recurrenceMode: 'FIXED' as const,
  recurrenceUntil: null,
  createdAt: '2026-06-22T00:00:00.000Z',
  updatedAt: '2026-06-22T00:00:00.000Z',
}

describe('PlanningModal', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    queryClient.clear()
    jest.useFakeTimers().setSystemTime(new Date(2026, 5, 15, 12, 0, 0))
  })

  afterEach(() => jest.useRealTimers())

  it('reads GET /time/planning/:blockId on mount', async () => {
    apiClientMock.get.mockResolvedValue(null)
    render(<PlanningModal blockId="block-1" onClose={jest.fn()} />, { wrapper })
    await waitFor(() => expect(apiClientMock.get).toHaveBeenCalledWith('/time/planning/block-1'))
  })

  it('a block with no existing Planning defaults to day scale, today\'s date, and no frequency — the fresh/unplanned case', async () => {
    apiClientMock.get.mockResolvedValue(null)
    render(<PlanningModal blockId="block-1" onClose={jest.fn()} />, { wrapper })
    await waitFor(() => expect(screen.getByDisplayValue('2026-06-15')).toBeInTheDocument())
    expect(screen.getByText('Día')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByDisplayValue('Sin frecuencia')).toBeInTheDocument()
    // No existing Planning — nothing to clear, so the button doesn't render.
    expect(screen.queryByText('Quitar planificación')).not.toBeInTheDocument()
  })

  it('a block WITH an existing Planning pre-fills scale/date/frequency from it, not the blank defaults — the real bug risk this modal exists to avoid (silently discarding an existing recurrence the moment it opens)', async () => {
    apiClientMock.get.mockResolvedValue(EXISTING_PLANNING)
    render(<PlanningModal blockId="block-1" onClose={jest.fn()} />, { wrapper })
    await waitFor(() => expect(screen.getByText('Semana')).toHaveAttribute('aria-pressed', 'true'))
    expect(screen.getByDisplayValue('2026-06-22')).toBeInTheDocument()
    expect(screen.getByDisplayValue('Cada N días')).toBeInTheDocument()
    expect(screen.getByDisplayValue('3')).toBeInTheDocument()
    expect(screen.getByText('Quitar planificación')).toBeInTheDocument()
  })

  it('saving posts the selected scale/date/recurrence to upsertPlanning and closes', async () => {
    apiClientMock.get.mockResolvedValue(null)
    apiClientMock.post.mockResolvedValue({})
    const onClose = jest.fn()
    render(<PlanningModal blockId="block-1" onClose={onClose} />, { wrapper })
    await waitFor(() => expect(screen.getByDisplayValue('2026-06-15')).toBeInTheDocument())

    fireEvent.click(screen.getByText('Semana'))
    fireEvent.change(screen.getByDisplayValue('Sin frecuencia'), { target: { value: 'weekly' } })
    fireEvent.click(screen.getByText('Guardar'))

    // `new Date(\`${date}T00:00:00\`)` reads the date in the test runner's own
    // local timezone, same as the modal's real code does — not hardcoded to
    // UTC, since the environment running this suite isn't necessarily UTC
    // (confirmed live: it is not, this failed with a 2-hour offset before
    // this fix). Building the expected instant the same way the component
    // does is what keeps this test correct regardless of which timezone CI
    // or a given machine runs it in.
    await waitFor(() =>
      expect(apiClientMock.post).toHaveBeenCalledWith('/time/planning', {
        blockId: 'block-1',
        scale: 'week',
        anchor: new Date('2026-06-15T00:00:00').toISOString(),
        recurrence: 'FREQ=WEEKLY',
        recurrenceMode: 'FIXED',
      }),
    )
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  })

  it('selecting "Cada N días" shows the días input and sends the right INTERVAL/recurrenceMode', async () => {
    apiClientMock.get.mockResolvedValue(null)
    apiClientMock.post.mockResolvedValue({})
    render(<PlanningModal blockId="block-1" onClose={jest.fn()} />, { wrapper })
    await waitFor(() => expect(screen.getByDisplayValue('2026-06-15')).toBeInTheDocument())

    fireEvent.change(screen.getByDisplayValue('Sin frecuencia'), { target: { value: 'everyNDays' } })
    const daysInput = screen.getByDisplayValue('3')
    fireEvent.change(daysInput, { target: { value: '5' } })
    fireEvent.click(screen.getByText('Guardar'))

    await waitFor(() =>
      expect(apiClientMock.post).toHaveBeenCalledWith(
        '/time/planning',
        expect.objectContaining({ recurrence: 'FREQ=DAILY;INTERVAL=5', recurrenceMode: 'FIXED' }),
      ),
    )
  })

  it('"N días después de hacerlo" sends recurrenceMode AFTER_COMPLETION — the real distinction between everyNDays/afterNDays, same rrule either way', async () => {
    apiClientMock.get.mockResolvedValue(null)
    apiClientMock.post.mockResolvedValue({})
    render(<PlanningModal blockId="block-1" onClose={jest.fn()} />, { wrapper })
    await waitFor(() => expect(screen.getByDisplayValue('2026-06-15')).toBeInTheDocument())

    fireEvent.change(screen.getByDisplayValue('Sin frecuencia'), { target: { value: 'afterNDays' } })
    fireEvent.click(screen.getByText('Guardar'))

    await waitFor(() =>
      expect(apiClientMock.post).toHaveBeenCalledWith(
        '/time/planning',
        expect.objectContaining({ recurrence: 'FREQ=DAILY;INTERVAL=3', recurrenceMode: 'AFTER_COMPLETION' }),
      ),
    )
  })

  it('a failed save notifies with an error toast and does NOT close the modal', async () => {
    apiClientMock.get.mockResolvedValue(null)
    apiClientMock.post.mockRejectedValue(new Error('boom'))
    const onClose = jest.fn()
    render(<PlanningModal blockId="block-1" onClose={onClose} />, { wrapper })
    await waitFor(() => expect(screen.getByDisplayValue('2026-06-15')).toBeInTheDocument())

    fireEvent.click(screen.getByText('Guardar'))

    await waitFor(() =>
      expect(notifyMock).toHaveBeenCalledWith(
        expect.objectContaining({ tone: 'error', message: 'No se pudo guardar la planificación.' }),
      ),
    )
    expect(onClose).not.toHaveBeenCalled()
  })

  it('"Quitar planificación" deletes by blockId and closes', async () => {
    apiClientMock.get.mockResolvedValue(EXISTING_PLANNING)
    apiClientMock.delete.mockResolvedValue({})
    const onClose = jest.fn()
    render(<PlanningModal blockId="block-1" onClose={onClose} />, { wrapper })
    await waitFor(() => expect(screen.getByText('Quitar planificación')).toBeInTheDocument())

    fireEvent.click(screen.getByText('Quitar planificación'))

    await waitFor(() => expect(apiClientMock.delete).toHaveBeenCalledWith('/time/planning/by-block/block-1'))
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  })

  it('a failed "Quitar planificación" notifies with an error toast and does NOT close', async () => {
    apiClientMock.get.mockResolvedValue(EXISTING_PLANNING)
    apiClientMock.delete.mockRejectedValue(new Error('boom'))
    const onClose = jest.fn()
    render(<PlanningModal blockId="block-1" onClose={onClose} />, { wrapper })
    await waitFor(() => expect(screen.getByText('Quitar planificación')).toBeInTheDocument())

    fireEvent.click(screen.getByText('Quitar planificación'))

    await waitFor(() =>
      expect(notifyMock).toHaveBeenCalledWith(
        expect.objectContaining({ tone: 'error', message: 'No se pudo quitar la planificación.' }),
      ),
    )
    expect(onClose).not.toHaveBeenCalled()
  })

  it('Cancelar closes without saving anything', async () => {
    apiClientMock.get.mockResolvedValue(null)
    const onClose = jest.fn()
    render(<PlanningModal blockId="block-1" onClose={onClose} />, { wrapper })
    await waitFor(() => expect(screen.getByDisplayValue('2026-06-15')).toBeInTheDocument())

    fireEvent.click(screen.getByText('Cancelar'))

    expect(onClose).toHaveBeenCalledTimes(1)
    expect(apiClientMock.post).not.toHaveBeenCalled()
  })

  it('clicking the backdrop closes the modal — same convention MoveChildrenConfirm already uses', async () => {
    apiClientMock.get.mockResolvedValue(null)
    const onClose = jest.fn()
    render(<PlanningModal blockId="block-1" onClose={onClose} />, { wrapper })
    await waitFor(() => expect(screen.getByDisplayValue('2026-06-15')).toBeInTheDocument())

    fireEvent.click(screen.getByRole('dialog', { name: 'Planificación' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('clicking INSIDE the modal content does not close it — stopPropagation on the content wrapper', async () => {
    apiClientMock.get.mockResolvedValue(null)
    const onClose = jest.fn()
    render(<PlanningModal blockId="block-1" onClose={onClose} />, { wrapper })
    await waitFor(() => expect(screen.getByDisplayValue('2026-06-15')).toBeInTheDocument())

    fireEvent.click(screen.getByText('Escala'))
    expect(onClose).not.toHaveBeenCalled()
  })

  it('the X button closes the modal', async () => {
    apiClientMock.get.mockResolvedValue(null)
    const onClose = jest.fn()
    render(<PlanningModal blockId="block-1" onClose={onClose} />, { wrapper })
    await waitFor(() => expect(screen.getByDisplayValue('2026-06-15')).toBeInTheDocument())

    fireEvent.click(screen.getByLabelText('Cerrar'))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('renders as a portal to document.body — same stacking-context fix BlockRow\'s own context menu already needed (a transformed dnd-kit ancestor traps position:fixed descendants)', async () => {
    apiClientMock.get.mockResolvedValue(null)
    const { container } = render(<PlanningModal blockId="block-1" onClose={jest.fn()} />, { wrapper })
    await waitFor(() => expect(screen.getByDisplayValue('2026-06-15')).toBeInTheDocument())
    expect(container).toBeEmptyDOMElement()
    expect(screen.getByRole('dialog').parentElement).toBe(document.body)
  })
})
