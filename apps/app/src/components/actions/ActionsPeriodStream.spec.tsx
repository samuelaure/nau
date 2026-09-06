import { render, screen, fireEvent } from '@testing-library/react'
import '@testing-library/jest-dom'
import { ActionsPeriodStream } from './ActionsPeriodStream'

// PeriodBlock is specced on its own (PeriodBlock.spec.tsx) — this isolates
// the stream's own concerns (how many blocks, in what order, how
// past/future/drill-down change the window) from a period block's own
// open/closed/drill-down-button logic. Same isolation pattern
// PeriodBlock.spec.tsx itself uses for ActionsListView.
jest.mock('./PeriodBlock', () => ({
  PeriodBlock: ({ anchor, scale, onDrillDown }: { anchor: Date; scale: string; onDrillDown?: (a: Date, s: string) => void }) => (
    <div data-testid="period-block">
      <span>{`${scale}:${anchor.toISOString()}`}</span>
      {onDrillDown && <button onClick={() => onDrillDown(anchor, 'day')}>drill-down</button>}
    </div>
  ),
}))

describe('ActionsPeriodStream', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-06-15T12:00:00.000Z'))
  })

  afterEach(() => jest.useRealTimers())

  it('renders one block per anchor in the initial window: 1 future day + 3 days counting today backward', () => {
    // anchorRun(scale, past, future, today): `future` steps strictly ahead of
    // today, plus `past` steps starting AT today (i=0 is today itself) and
    // going back — so "today" is the first of the `past` entries, not a
    // separate one. Default window here is past=3, future=1: 1 + 3 = 4.
    render(<ActionsPeriodStream />)
    expect(screen.getAllByTestId('period-block')).toHaveLength(4)
  })

  it('every block starts at the day scale', () => {
    render(<ActionsPeriodStream />)
    for (const el of screen.getAllByTestId('period-block')) {
      expect(el.textContent).toMatch(/^day:/)
    }
  })

  it('newest first: the future day leads, and the window reaches back 2 days before today (past=3 counts today as its first step)', () => {
    render(<ActionsPeriodStream />)
    const blocks = screen.getAllByTestId('period-block')
    expect(blocks[0]!.textContent).toContain('day:2026-06-16T12:00:00.000Z')
    expect(blocks[blocks.length - 1]!.textContent).toContain('day:2026-06-13T12:00:00.000Z')
  })

  it('"Cargar más" above extends the future window without touching the past one', () => {
    render(<ActionsPeriodStream />)
    fireEvent.click(screen.getAllByText('Cargar más')[0]!)
    // 1 future -> 4 future, past stays 3: 4 + 3 = 7
    expect(screen.getAllByTestId('period-block')).toHaveLength(7)
  })

  it('"Cargar más" below extends the past window without touching the future one', () => {
    render(<ActionsPeriodStream />)
    fireEvent.click(screen.getAllByText('Cargar más')[1]!)
    // future stays 1, past 3 -> 6: 1 + 6 = 7
    expect(screen.getAllByTestId('period-block')).toHaveLength(7)
  })

  it('drilling down from a block switches every block in the stream to the child scale, re-centred on that anchor', () => {
    render(<ActionsPeriodStream />)
    fireEvent.click(screen.getAllByText('drill-down')[0]!)
    for (const el of screen.getAllByTestId('period-block')) {
      expect(el.textContent).toMatch(/^day:/)
    }
    // Re-centred on the drilled-into block's own anchor (2026-06-16, the
    // future day every block's stub drill-down reports), not left at
    // "today" — the stream's middle block should now read that instant.
    expect(screen.getByText('day:2026-06-16T12:00:00.000Z')).toBeInTheDocument()
  })

  it('drilling down resets the load-more window back to the default span', () => {
    render(<ActionsPeriodStream />)
    fireEvent.click(screen.getAllByText('Cargar más')[0]!)
    fireEvent.click(screen.getAllByText('Cargar más')[1]!)
    expect(screen.getAllByTestId('period-block')).toHaveLength(10) // 4 + 6

    fireEvent.click(screen.getAllByText('drill-down')[0]!)
    expect(screen.getAllByTestId('period-block')).toHaveLength(4) // back to 1 + 3
  })
})
