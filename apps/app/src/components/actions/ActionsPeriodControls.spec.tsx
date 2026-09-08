import { render, screen, fireEvent } from '@testing-library/react'
import '@testing-library/jest-dom'
import { ActionsPeriodControls } from './ActionsPeriodControls'
import { useActionsPeriodStore } from './actions-period-store'

describe('ActionsPeriodControls', () => {
  beforeEach(() => {
    useActionsPeriodStore.setState({
      scale: 'day',
      center: new Date(2026, 5, 15),
      past: 3,
      future: 1,
      showSubPeriods: false,
      showCompleted: true,
    })
  })

  it('renders one labeled button per scale, in the same order GRANULARITIES declares them, plus the two icon-only toggles', () => {
    render(<ActionsPeriodControls />)
    const buttons = screen.getAllByRole('button')
    // The two toggles are icon-only (no text content) — same shape
    // BandejaControls.tsx's own grid/list toggle already uses, distinct
    // from the scale picker's labeled buttons rather than sharing their
    // visual language (see this component's own file comment on why).
    expect(buttons.map((b) => b.textContent)).toEqual(['Día', 'Semana', 'Mes', 'Trimestre', 'Año', '', ''])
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

  describe('sub-periodos toggle', () => {
    it('starts unpressed — Samuel: "eso no debería ser así, al menos no de forma predeterminada"', () => {
      render(<ActionsPeriodControls />)
      expect(screen.getByTitle('Mostrar acciones de periodos inferiores')).toHaveAttribute('aria-pressed', 'false')
    })

    it('clicking it flips the store and its own title/pressed state', () => {
      render(<ActionsPeriodControls />)
      fireEvent.click(screen.getByTitle('Mostrar acciones de periodos inferiores'))
      expect(useActionsPeriodStore.getState().showSubPeriods).toBe(true)
      expect(screen.getByTitle('Ocultar acciones de periodos inferiores')).toHaveAttribute('aria-pressed', 'true')
    })

    it('clicking it again flips back', () => {
      render(<ActionsPeriodControls />)
      fireEvent.click(screen.getByTitle('Mostrar acciones de periodos inferiores'))
      fireEvent.click(screen.getByTitle('Ocultar acciones de periodos inferiores'))
      expect(useActionsPeriodStore.getState().showSubPeriods).toBe(false)
    })
  })

  describe('completadas toggle', () => {
    it('starts pressed — today\'s implicit behaviour (nothing hides completed items) stays the default', () => {
      render(<ActionsPeriodControls />)
      expect(screen.getByTitle('Ocultar completadas')).toHaveAttribute('aria-pressed', 'true')
    })

    it('clicking it flips the store off', () => {
      render(<ActionsPeriodControls />)
      fireEvent.click(screen.getByTitle('Ocultar completadas'))
      expect(useActionsPeriodStore.getState().showCompleted).toBe(false)
      expect(screen.getByTitle('Mostrar completadas')).toHaveAttribute('aria-pressed', 'false')
    })
  })
})
