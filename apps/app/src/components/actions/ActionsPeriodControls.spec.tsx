import { render, screen, fireEvent } from '@testing-library/react'
import '@testing-library/jest-dom'
import { ActionsPeriodControls } from './ActionsPeriodControls'
import { useActionsPeriodStore } from './actions-period-store'
import { useActiveWorkspaceId } from '@/core/identity/workspace-store'
import { useActionsAdapter } from './use-actions-adapter'
import { useReferencesAdapter } from '@/references/use-references-adapter'

// InboxToggle (2026-09-19) now reads its adapter's own `usePending`/
// `pendingLabel` rather than calling `useNextActions` directly (2026-09-20's
// own bandeja generalization — see this component's own file comment on
// InboxToggle) — mocking the two domain adapter hooks here, not the shared
// agenda hook, is what lets this suite exercise BOTH the Acciones and
// References branches of `activeTab`.
jest.mock('@/core/identity/workspace-store')
jest.mock('./use-actions-adapter')
jest.mock('@/references/use-references-adapter')

const useActiveWorkspaceIdMock = useActiveWorkspaceId as jest.Mock
const useActionsAdapterMock = useActionsAdapter as jest.Mock
const useReferencesAdapterMock = useReferencesAdapter as jest.Mock

const baseAdapter = {
  usePeriod: () => ({ items: [], isLoading: false, isError: false }),
  usePending: () => ({ items: [], isLoading: false }),
  setCompletion: async () => {},
  reorder: async () => {},
  upsertPlanning: async () => {},
  update: async () => {},
  addLabel: null,
}

describe('ActionsPeriodControls', () => {
  beforeEach(() => {
    useActionsPeriodStore.setState({
      scale: 'day',
      center: new Date(2026, 5, 15),
      past: 3,
      future: 1,
      showSubPeriods: false,
      showCompleted: true,
      pendingSectionOverride: null,
      pendingSectionOverrideDate: null,
    })
    useActiveWorkspaceIdMock.mockReturnValue('ws-1')
    useActionsAdapterMock.mockReturnValue({ ...baseAdapter, pendingLabel: 'Bandeja de acciones' })
    useReferencesAdapterMock.mockReturnValue({ ...baseAdapter, pendingLabel: 'Bandeja de referencias' })
  })

  it('renders one labeled button per scale, in the same order GRANULARITIES declares them, plus the three icon-only toggles (sub-periodos, completadas, bandeja)', () => {
    render(<ActionsPeriodControls activeTab="acciones" />)
    const buttons = screen.getAllByRole('button')
    // The three toggles are icon-only (no text content) — same shape
    // BandejaControls.tsx's own grid/list toggle already uses, distinct
    // from the scale picker's labeled buttons rather than sharing their
    // visual language (see this component's own file comment on why).
    expect(buttons.map((b) => b.textContent)).toEqual(['Día', 'Semana', 'Mes', 'Trimestre', 'Año', '', '', ''])
  })

  it('marks the current scale as pressed, via aria-pressed', () => {
    render(<ActionsPeriodControls activeTab="acciones" />)
    expect(screen.getByText('Día')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('Semana')).toHaveAttribute('aria-pressed', 'false')
  })

  it('clicking a scale navigates the store to it, keeping the current center', () => {
    render(<ActionsPeriodControls activeTab="acciones" />)
    fireEvent.click(screen.getByText('Mes'))
    expect(useActionsPeriodStore.getState().scale).toBe('month')
    expect(useActionsPeriodStore.getState().center).toEqual(new Date(2026, 5, 15))
  })

  it('navigating resets the loaded past/future window back to its defaults', () => {
    useActionsPeriodStore.setState({ past: 12, future: 7 })
    render(<ActionsPeriodControls activeTab="acciones" />)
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
    render(<ActionsPeriodControls activeTab="acciones" />)
    fireEvent.click(screen.getByText('Año'))
    expect(useActionsPeriodStore.getState().center).toEqual(elsewhere)
  })

  it('the selected button reflects the store reactively after navigating', () => {
    render(<ActionsPeriodControls activeTab="acciones" />)
    fireEvent.click(screen.getByText('Trimestre'))
    expect(screen.getByText('Trimestre')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('Día')).toHaveAttribute('aria-pressed', 'false')
  })

  describe('sub-periodos toggle', () => {
    it('starts unpressed — Samuel: "eso no debería ser así, al menos no de forma predeterminada"', () => {
      render(<ActionsPeriodControls activeTab="acciones" />)
      expect(screen.getByTitle('Mostrar acciones de periodos inferiores')).toHaveAttribute('aria-pressed', 'false')
    })

    it('clicking it flips the store and its own title/pressed state', () => {
      render(<ActionsPeriodControls activeTab="acciones" />)
      fireEvent.click(screen.getByTitle('Mostrar acciones de periodos inferiores'))
      expect(useActionsPeriodStore.getState().showSubPeriods).toBe(true)
      expect(screen.getByTitle('Ocultar acciones de periodos inferiores')).toHaveAttribute('aria-pressed', 'true')
    })

    it('clicking it again flips back', () => {
      render(<ActionsPeriodControls activeTab="acciones" />)
      fireEvent.click(screen.getByTitle('Mostrar acciones de periodos inferiores'))
      fireEvent.click(screen.getByTitle('Ocultar acciones de periodos inferiores'))
      expect(useActionsPeriodStore.getState().showSubPeriods).toBe(false)
    })
  })

  describe('completadas toggle', () => {
    it('starts pressed — today\'s implicit behaviour (nothing hides completed items) stays the default', () => {
      render(<ActionsPeriodControls activeTab="acciones" />)
      expect(screen.getByTitle('Ocultar completadas')).toHaveAttribute('aria-pressed', 'true')
    })

    it('clicking it flips the store off', () => {
      render(<ActionsPeriodControls activeTab="acciones" />)
      fireEvent.click(screen.getByTitle('Ocultar completadas'))
      expect(useActionsPeriodStore.getState().showCompleted).toBe(false)
      expect(screen.getByTitle('Mostrar completadas')).toHaveAttribute('aria-pressed', 'false')
    })
  })

  describe('InboxToggle — the topbar\'s own inbox icon, Samuel, 2026-09-19', () => {
    it('shows a badge with the real pending count', () => {
      useActionsAdapterMock.mockReturnValue({
        ...baseAdapter,
        pendingLabel: 'Bandeja de acciones',
        usePending: () => ({ items: [{}, {}, {}], isLoading: false }),
      })
      render(<ActionsPeriodControls activeTab="acciones" />)
      expect(screen.getByText('3')).toBeInTheDocument()
    })

    it('shows no badge when there is nothing pending', () => {
      render(<ActionsPeriodControls activeTab="acciones" />)
      expect(screen.queryByText('0')).not.toBeInTheDocument()
    })

    it('with items, clicking cycles the SAME store field PendingActionsSection reads — expanded -> collapsed -> hidden -> expanded', () => {
      useActionsAdapterMock.mockReturnValue({
        ...baseAdapter,
        pendingLabel: 'Bandeja de acciones',
        usePending: () => ({ items: [{}], isLoading: false }),
      })
      render(<ActionsPeriodControls activeTab="acciones" />)
      const btn = screen.getByTitle('Retraer bandeja de acciones') // resolved default: expanded
      fireEvent.click(btn)
      expect(useActionsPeriodStore.getState().pendingSectionOverride).toBe('collapsed')
      fireEvent.click(screen.getByTitle('Ocultar bandeja de acciones'))
      expect(useActionsPeriodStore.getState().pendingSectionOverride).toBe('hidden')
      fireEvent.click(screen.getByTitle('Mostrar bandeja de acciones'))
      expect(useActionsPeriodStore.getState().pendingSectionOverride).toBe('expanded')
    })

    it('without items, clicking only toggles shown <-> hidden — never "collapsed"', () => {
      render(<ActionsPeriodControls activeTab="acciones" />)
      fireEvent.click(screen.getByTitle('Mostrar bandeja de acciones')) // resolved default: hidden
      expect(useActionsPeriodStore.getState().pendingSectionOverride).toBe('expanded')
      fireEvent.click(screen.getByTitle('Ocultar bandeja de acciones'))
      expect(useActionsPeriodStore.getState().pendingSectionOverride).toBe('hidden')
    })

    it('aria-pressed reflects whether the section is currently visible at all (expanded or collapsed), not just expanded', () => {
      useActionsAdapterMock.mockReturnValue({
        ...baseAdapter,
        pendingLabel: 'Bandeja de acciones',
        usePending: () => ({ items: [{}], isLoading: false }),
      })
      useActionsPeriodStore.setState({ pendingSectionOverride: 'collapsed', pendingSectionOverrideDate: '2020-01-01' })
      render(<ActionsPeriodControls activeTab="acciones" />)
      expect(screen.getByTitle('Ocultar bandeja de acciones')).toHaveAttribute('aria-pressed', 'true')
    })

    it('reads the REFERENCES adapter\'s own usePending/pendingLabel when activeTab is "references" — Samuel, 2026-09-20: "no es Actions-only". Real bug this pins: before this fix, InboxToggle always called useNextActions directly (unfiltered by kind, labeled "bandeja de acciones" unconditionally), so switching to the References tab kept showing Actions\' own count and text', () => {
      useReferencesAdapterMock.mockReturnValue({
        ...baseAdapter,
        pendingLabel: 'Bandeja de referencias',
        usePending: () => ({ items: [{}, {}], isLoading: false }),
      })
      render(<ActionsPeriodControls activeTab="references" />)
      expect(screen.getByText('2')).toBeInTheDocument()
      expect(screen.getByTitle('Retraer bandeja de referencias')).toBeInTheDocument()
      expect(screen.queryByTitle(/bandeja de acciones/i)).not.toBeInTheDocument()
    })
  })
})
