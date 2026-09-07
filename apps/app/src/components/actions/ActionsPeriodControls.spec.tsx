import { render, screen, fireEvent } from '@testing-library/react'
import '@testing-library/jest-dom'
import { ActionsPeriodControls } from './ActionsPeriodControls'
import { useActionsPeriodStore } from './actions-period-store'

describe('ActionsPeriodControls', () => {
  beforeEach(() => {
    useActionsPeriodStore.setState({ scale: 'day', center: new Date(2026, 5, 15), past: 3, future: 1 })
  })

  it('renders one button per scale, in the same order GRANULARITIES declares them', () => {
    render(<ActionsPeriodControls />)
    const buttons = screen.getAllByRole('button')
    expect(buttons.map((b) => b.textContent)).toEqual(['Día', 'Semana', 'Mes', 'Trimestre', 'Año'])
  })

  it('marks the current scale as pressed, via aria-pressed', () => {
    render(<ActionsPeriodControls />)
    expect(screen.getByText('Día')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('Semana')).toHaveAttribute('aria-pressed', 'false')
  })

  it('clicking a scale navigates the store to it, keeping the current center', () => {
    render(<ActionsPeriodControls />)
    fireEvent.click(screen.getByText('Mes'))
    expect(useActionsPeriodStore.getState().scale).toBe('month')
    expect(useActionsPeriodStore.getState().center).toEqual(new Date(2026, 5, 15))
  })

  it('navigating resets the loaded past/future window back to its defaults', () => {
    useActionsPeriodStore.setState({ past: 12, future: 7 })
    render(<ActionsPeriodControls />)
    fireEvent.click(screen.getByText('Semana'))
    expect(useActionsPeriodStore.getState().past).toBe(3)
    expect(useActionsPeriodStore.getState().future).toBe(1)
  })

  it('does NOT reset to today — it keeps navigating from wherever the person already was', () => {
    // Samuel's own requirement isn't stated in these terms, but the
    // natural UX for "switch scale mid-browse": you were looking at some
    // point in time, changing scale should look at the SAME point, just
    // at a different grain — not silently jump back to now.
    const elsewhere = new Date(2026, 2, 3)
    useActionsPeriodStore.setState({ center: elsewhere })
    render(<ActionsPeriodControls />)
    fireEvent.click(screen.getByText('Año'))
    expect(useActionsPeriodStore.getState().center).toEqual(elsewhere)
  })

  it('the selected button reflects the store reactively after navigating', () => {
    render(<ActionsPeriodControls />)
    fireEvent.click(screen.getByText('Trimestre'))
    expect(screen.getByText('Trimestre')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('Día')).toHaveAttribute('aria-pressed', 'false')
  })
})
