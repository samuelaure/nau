import { render, screen, fireEvent } from '@testing-library/react'
import '@testing-library/jest-dom'
import { GroupingColumn } from './GroupingColumn'
import { usePeriodsIn } from '@/core/periods/use-periods'
import { useActiveWorkspaceId } from '@/core/identity/workspace-store'

jest.mock('@/core/periods/use-periods')
jest.mock('@/core/identity/workspace-store')

const usePeriodsInMock = usePeriodsIn as jest.Mock
const useActiveWorkspaceIdMock = useActiveWorkspaceId as jest.Mock

/** Days 2026-06-15 (Mon) through 2026-06-21 (Sun), one ISO week — newest first, same order ActionsPeriodStream's own anchorRun produces. */
const weekOfJune15 = [
  new Date('2026-06-21T12:00:00.000Z'),
  new Date('2026-06-20T12:00:00.000Z'),
  new Date('2026-06-19T12:00:00.000Z'),
  new Date('2026-06-18T12:00:00.000Z'),
  new Date('2026-06-17T12:00:00.000Z'),
  new Date('2026-06-16T12:00:00.000Z'),
  new Date('2026-06-15T12:00:00.000Z'),
]

const makeWeekPeriod = (fromDateKey: string, toDateKey: string, anchorDateKey = fromDateKey) => ({
  system: 'gregorian',
  scale: 'week',
  anchor: `${anchorDateKey}T00:00:00.000Z`,
  name: `semana del ${fromDateKey}`,
  from: `${fromDateKey}T00:00:00.000Z`,
  to: `${toDateKey}T23:59:59.999Z`,
  title: null,
})

describe('GroupingColumn', () => {
  beforeEach(() => {
    useActiveWorkspaceIdMock.mockReturnValue('ws-1')
  })
  afterEach(() => jest.clearAllMocks())

  it('renders one group block per resolved week', () => {
    usePeriodsInMock.mockReturnValue({
      data: { periods: [makeWeekPeriod('2026-06-15', '2026-06-21')], timezone: 'UTC' },
    })
    render(
      <GroupingColumn
        anchors={weekOfJune15}
        scale="day"
        groupScale="week"
        rowHeights={weekOfJune15.map(() => 40)}
        onNavigate={jest.fn()}
      />,
    )
    expect(screen.getAllByRole('button')).toHaveLength(1)
  })

  it('sizes each group block to the sum of its own days\' measured heights, plus the gap between them', () => {
    usePeriodsInMock.mockReturnValue({
      data: { periods: [makeWeekPeriod('2026-06-15', '2026-06-21')], timezone: 'UTC' },
    })
    // 7 days, alternating heights, so the total isn't a round multiple that
    // could pass by coincidence with the wrong formula.
    const heights = [40, 60, 40, 60, 40, 60, 40]
    render(
      <GroupingColumn
        anchors={weekOfJune15}
        scale="day"
        groupScale="week"
        rowHeights={heights}
        onNavigate={jest.fn()}
      />,
    )
    // `rowHeights` is PURE per-day height now (no gap pre-added by the
    // caller — see this component's own prop comment on why) — 6 gaps of
    // 12px BETWEEN 7 rows within this one group, added by GroupingColumn
    // itself, never a 7th gap past the last day (that would extend the
    // block past its own bottom edge, which is exactly what Samuel asked
    // to fix, 2026-09-07).
    const expectedHeight = heights.reduce((a, b) => a + b, 0) + 6 * 12
    expect(screen.getByRole('button')).toHaveStyle({ height: `${expectedHeight}px` })
  })

  it('splits into separate blocks when the visible anchors span two different weeks', () => {
    // Add one more day, from the NEXT ISO week (2026-06-22, a Monday) —
    // newest-first, so it's the first anchor.
    const twoWeeks = [new Date('2026-06-22T12:00:00.000Z'), ...weekOfJune15]
    usePeriodsInMock.mockReturnValue({
      data: {
        periods: [
          makeWeekPeriod('2026-06-22', '2026-06-28'),
          makeWeekPeriod('2026-06-15', '2026-06-21'),
        ],
        timezone: 'UTC',
      },
    })
    render(
      <GroupingColumn
        anchors={twoWeeks}
        scale="day"
        groupScale="week"
        rowHeights={twoWeeks.map(() => 40)}
        onNavigate={jest.fn()}
      />,
    )
    expect(screen.getAllByRole('button')).toHaveLength(2)
  })

  it('a group\'s own height never includes the gap toward the NEXT group — its bottom edge stays flush with its own last day', () => {
    // Samuel, 2026-09-07: "el top y el bottom de este elemento vertical
    // [deben estar] alineados con el top y el bottom del primer y último
    // sub-periodo respectivamente." A first cut had the caller pre-add a
    // trailing gap to every anchor's own height (including the LAST
    // anchor of the single-day-only second week here), which extended
    // that group's own bottom 12px past its real last day — this is the
    // regression test for that: the single day in the second week must
    // report exactly its own pure height, no trailing gap tacked on.
    const twoWeeks = [new Date('2026-06-22T12:00:00.000Z'), ...weekOfJune15]
    usePeriodsInMock.mockReturnValue({
      data: {
        periods: [
          makeWeekPeriod('2026-06-22', '2026-06-28'),
          makeWeekPeriod('2026-06-15', '2026-06-21'),
        ],
        timezone: 'UTC',
      },
    })
    render(
      <GroupingColumn
        anchors={twoWeeks}
        scale="day"
        groupScale="week"
        rowHeights={twoWeeks.map(() => 40)}
        onNavigate={jest.fn()}
      />,
    )
    const [firstBlock] = screen.getAllByRole('button')
    // Exactly one day in this group (2026-06-22 alone) → its pure height,
    // no gap — not 40 + 12.
    expect(firstBlock).toHaveStyle({ height: '40px' })
  })

  it('the gap between two DIFFERENT groups lives on the second block\'s own top margin, not doubled into either block\'s height', () => {
    const twoWeeks = [new Date('2026-06-22T12:00:00.000Z'), ...weekOfJune15]
    usePeriodsInMock.mockReturnValue({
      data: {
        periods: [
          makeWeekPeriod('2026-06-22', '2026-06-28'),
          makeWeekPeriod('2026-06-15', '2026-06-21'),
        ],
        timezone: 'UTC',
      },
    })
    render(
      <GroupingColumn
        anchors={twoWeeks}
        scale="day"
        groupScale="week"
        rowHeights={twoWeeks.map(() => 40)}
        onNavigate={jest.fn()}
      />,
    )
    const [firstBlock, secondBlock] = screen.getAllByRole('button')
    expect(firstBlock).toHaveStyle({ marginTop: '0px' })
    expect(secondBlock).toHaveStyle({ marginTop: '12px' })
  })

  it('clicking a group block navigates to it, at the group\'s own scale and anchor', () => {
    const period = makeWeekPeriod('2026-06-15', '2026-06-21')
    usePeriodsInMock.mockReturnValue({ data: { periods: [period], timezone: 'UTC' } })
    const onNavigate = jest.fn()
    render(
      <GroupingColumn
        anchors={weekOfJune15}
        scale="day"
        groupScale="week"
        rowHeights={weekOfJune15.map(() => 40)}
        onNavigate={onNavigate}
      />,
    )
    fireEvent.click(screen.getByRole('button'))
    expect(onNavigate).toHaveBeenCalledWith(new Date(period.anchor), 'week')
  })

  it('shows an ISO week number prefixed with S, derived from the period itself rather than asked from Time a second time', () => {
    // 2026-06-15 is ISO week 25 of 2026 (verified against a standard ISO
    // week calendar) — the ISO algorithm this label uses is
    // locale-independent by design, unlike the workspace's own
    // firstDayOfWeek (which governs period BOUNDARIES, not a week's
    // ordinal number).
    usePeriodsInMock.mockReturnValue({
      data: { periods: [makeWeekPeriod('2026-06-15', '2026-06-21')], timezone: 'UTC' },
    })
    render(
      <GroupingColumn
        anchors={weekOfJune15}
        scale="day"
        groupScale="week"
        rowHeights={weekOfJune15.map(() => 40)}
        onNavigate={jest.fn()}
      />,
    )
    expect(screen.getByText('S25')).toBeInTheDocument()
  })

  it('renders nothing when no anchors are visible', () => {
    usePeriodsInMock.mockReturnValue({ data: { periods: [], timezone: 'UTC' } })
    render(<GroupingColumn anchors={[]} scale="day" groupScale="week" rowHeights={[]} onNavigate={jest.fn()} />)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })
})
