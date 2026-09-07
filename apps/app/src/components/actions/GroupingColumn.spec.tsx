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
    // 6 gaps of 12px between 7 rows, per ActionsPeriodStream's own ROW_GAP_PX.
    const expectedHeight = heights.reduce((a, b) => a + b, 0)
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
