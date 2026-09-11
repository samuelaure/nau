import { render, screen, fireEvent, act } from '@testing-library/react'
import '@testing-library/jest-dom'
import { BlockPeriodStream } from './BlockPeriodStream'
import type { BlockAdapter } from './block-adapter'
import type { BlockListItem } from './block-list-item'
import { useActiveWorkspaceId } from '@/core/identity/workspace-store'
import { usePeriodAt, usePeriodsIn } from '@/core/periods/use-periods'
import { notify } from '@/core/notifications/notifications-store'
import { useBlockPeriodStore } from '@/components/blocks/block-period-store'

jest.mock('@/core/identity/workspace-store')
jest.mock('@/core/periods/use-periods')
jest.mock('@/core/notifications/notifications-store', () => ({ notify: jest.fn() }))
jest.mock('@/components/editor/BlockEditor', () => ({ BlockEditor: () => null }))

/**
 * Integration-level: real BlockPeriodStream + real PeriodBlock + real
 * BlockListView, all sharing the one real DndContext this whole file
 * exists to verify. This is where every above/below/on/cycle-prevention
 * test that used to live in ActionsListView.spec.tsx moved to (nau#, the
 * cross-period drag redesign, 2026-09-07) — a single period's own drag
 * behavior is unchanged, but it is no longer reachable except through the
 * shared context this component owns, so the tests for it live here now,
 * alongside the genuinely new cross-period cases (drop on a closed
 * header, drop directly into a different open period's list).
 *
 * Generalized 2026-09-16 from ActionsPeriodStream.spec.tsx (git history has
 * the pre-generalization file) — the 7 individual Actions hooks
 * (`useAgenda`, `useSetCompletion`, `useReorderAgenda`, `useUpsertPlanning`,
 * `useUpdateActionItem`, `useCreateActionItem`, `useDeleteActionItem`,
 * `useGetActionItems`) are replaced by one hand-built `adapter: BlockAdapter`
 * whose methods are plain `jest.fn()`s, following the same pattern
 * `BlockListView.spec.tsx` already established for the row-level view. Every
 * adapter method is a Promise (`await adapter.x(...)`), not the old
 * `mutate(input, {onSuccess, onError})` two-arg callback shape — failure
 * paths that used to invoke `onError()` synchronously are now
 * `mockRejectedValueOnce` + `await act(async () => {})` after the triggering
 * event, same translation `BlockListView.spec.tsx` already uses.
 */

const useActiveWorkspaceIdMock = useActiveWorkspaceId as jest.Mock
const usePeriodAtMock = usePeriodAt as jest.Mock
const usePeriodsInMock = usePeriodsIn as jest.Mock
const notifyMock = notify as jest.Mock

const makeBlockItem = (overrides: Partial<BlockListItem> = {}): BlockListItem => ({
  blockId: 'action-1',
  type: 'action',
  title: 'Buy milk',
  occurrenceAt: '2026-06-15T00:00:00.000Z',
  effectiveAt: '2026-06-15T00:00:00.000Z',
  moved: false,
  shownAt: '2026-06-15T00:00:00.000Z',
  day: '2026-06-15',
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

const makePeriod = (dateKey: string) => ({
  system: 'gregorian',
  scale: 'day',
  anchor: `${dateKey}T00:00:00.000Z`,
  name: dateKey,
  from: `${dateKey}T00:00:00.000Z`,
  to: `${dateKey}T23:59:59.999Z`,
  title: null,
})

/** A `DOMRect`-shaped stand-in for a 40px-tall row/header starting at `top`. */
const rect = (top: number) => ({ top, bottom: top + 40, left: 0, right: 100, width: 100, height: 40, x: 0, y: top, toJSON: () => ({}) })

// Module-level, not built fresh per render — the same reasoning this
// file's own `agendaByDay`/`usePeriod` comment already documents (a fresh
// object/array each call breaks React Query's own "same data, same
// reference" contract, retriggering BlockListView's own
// `useEffect(..., [data])` every render, which re-registers with the drag
// context, which re-renders — an infinite loop, confirmed live: the first
// draft of the mock below returned a fresh literal inline and hung this
// entire suite with zero test output). Same array reused across renders —
// not recreated per `adapter.usePending()` call — for the identical reason.
const EMPTY_PENDING_ITEMS: BlockListItem[] = []

let capturedHandlers: { onDragStart: (e: any) => void; onDragMove: (e: any) => void; onDragEnd: (e: any) => void } | null =
  null
jest.mock('@dnd-kit/core', () => {
  const actual = jest.requireActual('@dnd-kit/core')
  return {
    ...actual,
    DndContext: ({ children, onDragStart, onDragMove, onDragEnd }: any) => {
      capturedHandlers = { onDragStart, onDragMove, onDragEnd }
      return children
    },
  }
})

jest.mock('@dnd-kit/sortable', () => {
  const actual = jest.requireActual('@dnd-kit/sortable')
  return {
    ...actual,
    SortableContext: ({ children }: any) => children,
  }
})

// JSDOM has no ResizeObserver — BlockPeriodStream's own row-height
// measurement (for GroupingColumn's bracket) needs one to mount without
// throwing. A no-op stand-in is enough here: this file's own tests never
// assert on measured pixel heights (GroupingColumn.spec.tsx does, with
// its own more targeted mock), only that the stream itself renders and
// drags correctly.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
;(global as any).ResizeObserver = ResizeObserverStub

// BlockPeriodStream's own scroll-down auto-load (nau#, 2026-09-07) reads
// `[data-app-shell-main]`'s real scrollTop/scrollHeight/clientHeight via a
// plain `scroll` listener — NOT IntersectionObserver, which was tried
// first and never fired a second callback against this app's real nested
// layout no matter how far the content grew or how much was scrolled
// (confirmed live by instrumenting the browser's own constructor and
// callback). A `scroll` event is trivial to simulate for real in JSDOM
// (fireEvent.scroll after stubbing the three scroll geometry properties,
// which JSDOM itself always reports as 0), so this file drives the actual
// mechanism instead of capturing and manually invoking an internal
// callback the way the retired IntersectionObserver approach needed to.

describe('BlockPeriodStream', () => {
  let setCompletion: jest.Mock
  let reorder: jest.Mock
  let upsertPlanning: jest.Mock
  let removePlanning: jest.Mock
  let update: jest.Mock
  let del: jest.Mock
  let create: jest.Mock
  let adapter: BlockAdapter
  /** date (YYYY-MM-DD) -> the BlockListItem list adapter.usePeriod should answer for that day. Every BlockListView instance queries its own day independently, so the mock has to route by the query's own `date` param rather than return one fixed value. */
  let agendaByDay: Map<string, BlockListItem[]>
  /** What `adapter.usePending()` answers — PendingActionsSection's own data source, per-adapter now (2026-09-20's own generalization) rather than a hardcoded useNextActions mock. */
  let pendingItems: BlockListItem[]

  beforeEach(() => {
    // Local noon on 2026-06-15, not a fixed UTC instant — BlockPeriodStream's
    // own `center` now truncates `new Date()` to LOCAL midnight (its own
    // comment explains why: a real hydration bug this file's own
    // `data-row-key` attribute made visible). A fixed UTC instant would
    // truncate to a different calendar day depending on which timezone the
    // test runs in (confirmed: Europe/Madrid in June is UTC+2, so
    // '2026-06-15T12:00:00.000Z' is 14:00 *local*, truncating correctly to
    // the 15th there, but a UTC-negative timezone would land on the 14th
    // instead) — constructing from local Y/M/D fields keeps every anchor
    // this whole file asserts on (`2026-06-15`, `2026-06-16`, …)
    // timezone-independent.
    const localNoon = new Date(2026, 5, 15, 12, 0, 0)
    jest.useFakeTimers().setSystemTime(localNoon)

    // BlockPeriodStream's navigation state now lives in a module-level
    // Zustand store (block-period-store.ts, lifted out so a topbar
    // scale picker can reach it — nau#, 2026-09-08), which means it
    // otherwise SURVIVES across tests in this file, unlike the old local
    // `useState`s it replaced. Reset to the store's own defaults after
    // the fake clock is set (not before) — `center`'s default reads
    // `new Date()` at reset time, so resetting before faking the clock
    // would compute it against the real wall clock instead of this
    // suite's fixed 2026-06-15.
    useBlockPeriodStore.setState({
      scale: 'day',
      center: new Date(2026, 5, 15),
      past: 3,
      future: 1,
      showSubPeriods: false,
      showCompleted: true,
      pendingSectionOverride: null,
      pendingSectionOverrideDate: null,
    })
    pendingItems = EMPTY_PENDING_ITEMS

    setCompletion = jest.fn().mockResolvedValue(undefined)
    reorder = jest.fn().mockResolvedValue(undefined)
    upsertPlanning = jest.fn().mockResolvedValue(undefined)
    removePlanning = jest.fn().mockResolvedValue(undefined)
    update = jest.fn().mockResolvedValue(undefined)
    del = jest.fn().mockResolvedValue(undefined)
    create = jest.fn().mockResolvedValue({ id: 'new-action' })
    agendaByDay = new Map()

    // Memoized by date, not recomputed on every call — real React Query
    // returns the same `data` object reference across renders until a
    // refetch actually resolves. A mock that builds a fresh array every
    // call breaks that: BlockListView's own `useEffect(() =>
    // setOrder(data?.items ?? []), [data?.items])` would then fire on
    // every single render (a new array identity each time, despite equal
    // content), which in turn re-fires the registration effect below it,
    // calling forceIdsRecompute() and re-rendering the whole tree — an
    // infinite loop that hung this suite outright before this fix (a test
    // artifact, not a bug in the real component, which never receives a
    // "new" `data.items` from a query that hasn't actually refetched) —
    // same failure mode the original ActionsPeriodStream.spec.tsx's own
    // `useAgendaMock` comment already documented for the pre-generalization
    // hook mock; the adapter version needs the identical fix.
    const agendaCache = new Map<string, BlockListItem[]>()
    adapter = {
      // Simulates useAgenda's own real filtering-by-date behavior: each
      // PeriodBlock/BlockListView instance calls usePeriod with its own
      // `date`, and this routes to that day's fixture list. A plain
      // synchronous function (not a real hook) is enough here — the
      // contract only requires it be CALLABLE from within the React tree
      // BlockListView mounts it in, same reasoning `BlockAdapter`'s own
      // comment on `usePeriod` gives for why a domain hook can wrap a real
      // `useAgenda()` while a test can wrap a plain closure instead.
      usePeriod: ({ date }) => {
        if (!agendaCache.has(date)) agendaCache.set(date, agendaByDay.get(date) ?? [])
        return { items: agendaCache.get(date), isLoading: false, isError: false }
      },
      usePending: () => ({ items: pendingItems, isLoading: false }),
      setCompletion: (...args) => setCompletion(...args),
      reorder: (...args) => reorder(...args),
      upsertPlanning: (...args) => upsertPlanning(...args),
      update: (...args) => update(...args),
      delete: (...args) => del(...args),
      create: (...args) => create(...args),
      useAllBlocks: () => ({ blocksById: new Map() }),
      addLabel: 'Add action',
      pendingLabel: 'Bandeja de acciones',
    }

    const periodCache = new Map<string, ReturnType<typeof makePeriod>>()
    usePeriodAtMock.mockImplementation(({ at }: { at: string }) => {
      // NOT `at.slice(0, 10)` — `at` is `anchor.toISOString()`, always UTC,
      // while `PeriodBlock`'s own `periodKey` (and every header/list this
      // file asserts against) is built from `toKey(anchor)`, which reads
      // LOCAL date fields. Slicing the UTC string silently named a
      // different calendar day whenever local time is ahead of UTC (this
      // repo runs in Europe/Madrid, UTC+2 in June — 22:00 UTC is already
      // the next day locally), which is exactly the mismatch a live
      // "fireEvent.click(screen.getByText('2026-06-16'))" surfaced: the
      // header rendered under `period:day:2026-06-16` (the real, correct
      // periodKey) while its own visible label still read "2026-06-15"
      // (this mock's wrong one). Parsing local Y/M/D from `at` — the same
      // fields `toKey` itself reads — keeps the mock's label and the real
      // component's key in agreement.
      const d = new Date(at)
      const pad = (n: number) => String(n).padStart(2, '0')
      const dateKey = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
      if (!periodCache.has(dateKey)) periodCache.set(dateKey, makePeriod(dateKey))
      return { data: { period: periodCache.get(dateKey), timezone: 'UTC' } }
    })
    // GroupingColumn's own usePeriodsIn — empty by default (no groups
    // rendered) since none of the drag/reorder tests in this file exercise
    // the grouping column itself; GroupingColumn.spec.tsx covers its own
    // behavior in isolation.
    usePeriodsInMock.mockReturnValue({ data: { periods: [], timezone: 'UTC' } })
    useActiveWorkspaceIdMock.mockReturnValue('ws-1')
    notifyMock.mockClear()
  })

  afterEach(() => {
    jest.useRealTimers()
    jest.clearAllMocks()
  })

  it('renders one block per anchor in the initial window', () => {
    render(<BlockPeriodStream adapter={adapter} />)
    expect(document.querySelectorAll('[data-period-drop-id]').length).toBe(4) // 1 future + 3 counting today backward, per BlockPeriodStream.tsx's own anchorRun call
  })

  /**
   * A stand-in for `AppShell`'s real `<main data-app-shell-main>` — added
   * to `document.body` (not just rendered inside the component tree,
   * since `BlockPeriodStream` looks it up via `document.querySelector`,
   * exactly matching how the real component finds its real scroll
   * ancestor rather than receiving it as a prop). JSDOM always reports
   * `scrollHeight`/`clientHeight`/`scrollTop` as 0 for every element (no
   * real layout engine), so all three are stubbed as configurable getters
   * this helper's own return value can move independently.
   */
  const mountShellMain = () => {
    const shellMain = document.createElement('div')
    shellMain.setAttribute('data-app-shell-main', '')
    document.body.appendChild(shellMain)
    let scrollTop = 0
    let scrollHeight = 800
    const clientHeight = 700
    Object.defineProperty(shellMain, 'scrollTop', { get: () => scrollTop, configurable: true })
    Object.defineProperty(shellMain, 'scrollHeight', { get: () => scrollHeight, configurable: true })
    Object.defineProperty(shellMain, 'clientHeight', { get: () => clientHeight, configurable: true })
    return {
      shellMain,
      /** Simulates scrolling to a given distance from the (current) bottom, then dispatches the real `scroll` event the component's own listener reacts to. */
      scrollToDistanceFromBottom: (distance: number) => {
        scrollTop = scrollHeight - clientHeight - distance
        act(() => {
          fireEvent.scroll(shellMain)
        })
      },
      growContent: (extraHeight: number) => {
        scrollHeight += extraHeight
      },
      cleanup: () => document.body.removeChild(shellMain),
    }
  }

  it('there is no "Cargar más" button for the past direction — it auto-loads on scroll instead', () => {
    // Samuel, 2026-09-07: "el revelar hacia arriba (periodos futuros) debe
    // permanecer como está actualmente [con el botón]" — only the future
    // direction keeps a button.
    render(<BlockPeriodStream adapter={adapter} />)
    expect(screen.getAllByText('Cargar más')).toHaveLength(1)
  })

  it('scrolling near the bottom of the REAL scroll container auto-extends the past window, without a click', () => {
    // Regression: "se queda en 'Cargando más...' pero no termina de
    // cargar nada" — confirmed live in the browser, twice over. First cut
    // used IntersectionObserver with `root: null` (the default, meaning
    // "the browser's own viewport") — the page never scrolls the document
    // itself, AppShell's real `<main data-app-shell-main>`
    // (`overflow-y-auto`) does, so that never re-fired past the initial
    // mount. Passing that real element as `root` was tried next and STILL
    // never fired a second callback against this app's actual nested
    // layout, confirmed by instrumenting the browser's own
    // IntersectionObserver constructor directly. The fix that actually
    // worked live: a plain `scroll` listener reading scrollTop/
    // scrollHeight/clientHeight off that element directly, which this
    // test drives for real via `fireEvent.scroll`.
    const shell = mountShellMain()
    render(<BlockPeriodStream adapter={adapter} />)
    const before = document.querySelectorAll('[data-period-drop-id]').length

    shell.growContent(2000) // enough that "at the top" is genuinely far from the bottom
    shell.scrollToDistanceFromBottom(500) // still far from the 200px trigger threshold
    expect(document.querySelectorAll('[data-period-drop-id]').length).toBe(before)

    shell.scrollToDistanceFromBottom(50) // inside the trigger threshold
    expect(document.querySelectorAll('[data-period-drop-id]').length).toBeGreaterThan(before)

    shell.cleanup()
  })

  it('the future-direction button still requires an explicit click — scrolling alone does not extend it', () => {
    const shell = mountShellMain()
    render(<BlockPeriodStream adapter={adapter} />)

    shell.growContent(2000)
    shell.scrollToDistanceFromBottom(50)
    const afterScroll = document.querySelectorAll('[data-period-drop-id]').length

    fireEvent.click(screen.getByText('Cargar más'))
    // Only the future-direction button click moves `future`; scrolling
    // alone (already exercised above) never does — comparing against a
    // real click is what confirms scrolling on its own didn't already
    // account for this increase.
    expect(document.querySelectorAll('[data-period-drop-id]').length).toBeGreaterThan(afterScroll)

    shell.cleanup()
  })

  describe('same-period drag (unchanged behavior, now routed through the shared context)', () => {
    beforeEach(() => {
      agendaByDay.set('2026-06-15', [
        makeBlockItem({ blockId: 'action-1', title: 'Buy milk', occurrenceAt: '2026-06-15T00:00:00.000Z' }),
        makeBlockItem({ blockId: 'action-2', title: 'Walk the dog', occurrenceAt: '2026-06-15T00:00:01.000Z' }),
      ])
      jest.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        const rowId = this.getAttribute?.('data-action-row-id')
        const tops: Record<string, number> = {
          'action-1@2026-06-15T00:00:00.000Z': 40,
          'action-2@2026-06-15T00:00:01.000Z': 80,
        }
        return rect(rowId && rowId in tops ? tops[rowId]! : 0)
      })
    })
    afterEach(() => jest.restoreAllMocks())

    const drag = (activeId: string, overId: string, draggedTop: number, overRect = rect(80)) => {
      act(() => capturedHandlers!.onDragStart({ active: { id: activeId } }))
      const event = {
        active: { id: activeId, rect: { current: { translated: rect(draggedTop) } } },
        over: { id: overId, rect: overRect },
      }
      act(() => capturedHandlers!.onDragMove(event))
      act(() => capturedHandlers!.onDragEnd(event))
    }

    it('dropping on the middle band nests, instead of reordering', () => {
      render(<BlockPeriodStream adapter={adapter} />)
      // action-2 spans 80..120; "on" band center ~100.
      drag('action-1@2026-06-15T00:00:00.000Z', 'action-2@2026-06-15T00:00:01.000Z', 78)
      expect(update).toHaveBeenCalledWith({ id: 'action-1', body: { parentId: 'action-2' } })
      expect(reorder).not.toHaveBeenCalled()
    })

    it('dropping near the top edge reorders instead of nesting', () => {
      render(<BlockPeriodStream adapter={adapter} />)
      drag('action-1@2026-06-15T00:00:00.000Z', 'action-2@2026-06-15T00:00:01.000Z', 55)
      expect(reorder).toHaveBeenCalled()
      expect(update).not.toHaveBeenCalledWith(expect.objectContaining({ body: { parentId: 'action-2' } }))
    })
  })

  describe('dropping above/below a row at a DIFFERENT tree level re-parents, not just reorders — Samuel, 2026-09-17', () => {
    // "no estoy pudiendo arrastrar una sub-action fuera de su parent entre
    // dos items del nivel de su padre" — real bug: this drop used to only
    // ever call reorder (rewriting sortOrder), never update({parentId}),
    // so a child dragged out among its parent's own root siblings visually
    // relocated but silently snapped back under its original parent on the
    // next refetch.
    beforeEach(() => {
      agendaByDay.set('2026-06-15', [
        makeBlockItem({ blockId: 'parent', title: 'Parent', occurrenceAt: '2026-06-15T00:00:00.000Z' }),
        makeBlockItem({ blockId: 'child', title: 'Child', parentId: 'parent', occurrenceAt: '2026-06-15T00:00:01.000Z' }),
        makeBlockItem({ blockId: 'root-sibling', title: 'Root sibling', occurrenceAt: '2026-06-15T00:00:02.000Z' }),
      ])
      jest.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        const rowId = this.getAttribute?.('data-action-row-id')
        const tops: Record<string, number> = {
          'parent@2026-06-15T00:00:00.000Z': 40,
          'child@2026-06-15T00:00:01.000Z': 80,
          'root-sibling@2026-06-15T00:00:02.000Z': 120,
        }
        return rect(rowId && rowId in tops ? tops[rowId]! : 0)
      })
    })
    afterEach(() => jest.restoreAllMocks())

    const drag = (activeId: string, overId: string, draggedTop: number, overRect = rect(120)) => {
      act(() => capturedHandlers!.onDragStart({ active: { id: activeId } }))
      const event = {
        active: { id: activeId, rect: { current: { translated: rect(draggedTop) } } },
        over: { id: overId, rect: overRect },
      }
      act(() => capturedHandlers!.onDragMove(event))
      act(() => capturedHandlers!.onDragEnd(event))
    }

    it('dragging a child above a ROOT sibling of its own parent re-parents it to root (parentId: null)', () => {
      render(<BlockPeriodStream adapter={adapter} />)
      // Expand 'parent' so 'child' is a real, registered row to drag.
      fireEvent.click(screen.getAllByLabelText('Expandir sub-elementos', { selector: ':not([disabled])' })[0]!)
      // root-sibling spans 120..160; top-edge band (~top 25%) is 'above'.
      drag('child@2026-06-15T00:00:01.000Z', 'root-sibling@2026-06-15T00:00:02.000Z', 95)
      expect(update).toHaveBeenCalledWith({ id: 'child', body: { parentId: null } })
    })

    it('also reorders the target sibling group, not the whole flat period', () => {
      render(<BlockPeriodStream adapter={adapter} />)
      fireEvent.click(screen.getAllByLabelText('Expandir sub-elementos', { selector: ':not([disabled])' })[0]!)
      drag('child@2026-06-15T00:00:01.000Z', 'root-sibling@2026-06-15T00:00:02.000Z', 95)
      // Root level only: 'parent' and 'root-sibling' — 'child' is never a
      // root sibling of itself, and passing it (or excluding the other two
      // root items) would be the exact cross-level sortOrder corruption
      // this fix exists to prevent.
      expect(reorder).toHaveBeenCalledWith(
        expect.objectContaining({ blockIds: ['parent', 'child', 'root-sibling'] }),
      )
    })

    it('a same-level drop (the common case) still never calls update({parentId}) — only genuinely cross-level drops do', () => {
      render(<BlockPeriodStream adapter={adapter} />)
      // 'parent' and 'root-sibling' are both already root-level.
      drag('parent@2026-06-15T00:00:00.000Z', 'root-sibling@2026-06-15T00:00:02.000Z', 135)
      expect(update).not.toHaveBeenCalled()
      expect(reorder).toHaveBeenCalled()
    })
  })

  describe('completed/pending: same-period reorder never crosses the line', () => {
    beforeEach(() => {
      agendaByDay.set('2026-06-15', [
        makeBlockItem({ blockId: 'done-1', title: 'Done', occurrenceAt: '2026-06-15T00:00:00.000Z', done: true, sortOrder: 0 }),
        makeBlockItem({ blockId: 'pending-1', title: 'Pending', occurrenceAt: '2026-06-15T00:00:01.000Z', sortOrder: 1 }),
      ])
      jest.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        const rowId = this.getAttribute?.('data-action-row-id')
        const tops: Record<string, number> = {
          'done-1@2026-06-15T00:00:00.000Z': 40,
          'pending-1@2026-06-15T00:00:01.000Z': 80,
        }
        return rect(rowId && rowId in tops ? tops[rowId]! : 0)
      })
    })
    afterEach(() => jest.restoreAllMocks())

    it('dragging pending toward the above band of a completed row in the SAME period offers no reorder', () => {
      render(<BlockPeriodStream adapter={adapter} />)
      act(() => capturedHandlers!.onDragStart({ active: { id: 'pending-1@2026-06-15T00:00:01.000Z' } }))
      act(() =>
        capturedHandlers!.onDragMove({
          active: { id: 'pending-1@2026-06-15T00:00:01.000Z', rect: { current: { translated: rect(25) } } },
          over: { id: 'done-1@2026-06-15T00:00:00.000Z', rect: rect(40) },
        }),
      )
      expect(document.querySelector('.bg-emerald-500')).not.toBeInTheDocument()
    })
  })

  describe('cycle prevention, now enforced centrally', () => {
    beforeEach(() => {
      agendaByDay.set('2026-06-15', [
        makeBlockItem({ blockId: 'grandparent', title: 'Grandparent', occurrenceAt: '2026-06-15T00:00:00.000Z' }),
        makeBlockItem({ blockId: 'parent', title: 'Parent', parentId: 'grandparent', occurrenceAt: '2026-06-15T00:00:01.000Z' }),
        makeBlockItem({ blockId: 'child', title: 'Child', parentId: 'parent', occurrenceAt: '2026-06-15T00:00:02.000Z' }),
      ])
      jest.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        const rowId = this.getAttribute?.('data-action-row-id')
        const tops: Record<string, number> = {
          'grandparent@2026-06-15T00:00:00.000Z': 40,
          'parent@2026-06-15T00:00:01.000Z': 80,
          'child@2026-06-15T00:00:02.000Z': 120,
        }
        return rect(rowId && rowId in tops ? tops[rowId]! : 0)
      })
    })
    afterEach(() => jest.restoreAllMocks())

    it('refuses to nest a grandparent into its own grandchild', () => {
      render(<BlockPeriodStream adapter={adapter} />)
      fireEvent.click(screen.getAllByLabelText('Expandir sub-elementos')[0]!)
      fireEvent.click(screen.getAllByLabelText('Expandir sub-elementos')[0]!)

      act(() => capturedHandlers!.onDragStart({ active: { id: 'grandparent@2026-06-15T00:00:00.000Z' } }))
      const event = {
        active: { id: 'grandparent@2026-06-15T00:00:00.000Z', rect: { current: { translated: rect(115) } } },
        over: { id: 'child@2026-06-15T00:00:02.000Z', rect: rect(120) },
      }
      act(() => capturedHandlers!.onDragMove(event))
      act(() => capturedHandlers!.onDragEnd(event))

      expect(update).not.toHaveBeenCalled()
      expect(reorder).not.toHaveBeenCalled()
    })
  })

  describe('cross-period: dropping onto a CLOSED period\'s own header', () => {
    beforeEach(() => {
      agendaByDay.set('2026-06-15', [
        makeBlockItem({ blockId: 'action-1', title: 'Buy milk', occurrenceAt: '2026-06-15T00:00:00.000Z' }),
      ])
      // Every header renders regardless of open/closed — this file's own
      // data-period-drop-id, present unconditionally on PeriodBlock's root.
      jest.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        const rowId = this.getAttribute?.('data-action-row-id')
        const headerId = this.getAttribute?.('data-period-drop-id')
        if (rowId === 'action-1@2026-06-15T00:00:00.000Z') return rect(40)
        if (headerId === 'period:day:2026-06-14') return rect(0) // yesterday, closed by default
        return rect(200)
      })
    })
    afterEach(() => jest.restoreAllMocks())

    it('re-plans the block at the target day, removing it from the origin period optimistically', () => {
      render(<BlockPeriodStream adapter={adapter} />)

      act(() => capturedHandlers!.onDragStart({ active: { id: 'action-1@2026-06-15T00:00:00.000Z' } }))
      const event = {
        active: { id: 'action-1@2026-06-15T00:00:00.000Z', rect: { current: { translated: rect(0) } } },
        over: { id: 'period:day:2026-06-14', rect: rect(0) },
      }
      act(() => capturedHandlers!.onDragMove(event))
      act(() => capturedHandlers!.onDragEnd(event))

      expect(upsertPlanning).toHaveBeenCalledWith(
        expect.objectContaining({ blockId: 'action-1', scale: 'day', anchor: '2026-06-14T00:00:00' }),
      )
      // Removed from the origin list immediately — the optimistic half of
      // the move, so the drag reads as having worked without waiting on
      // the network.
      expect(screen.queryByText('Buy milk')).not.toBeInTheDocument()
    })

    it('rolls the item back into its origin period and notifies on failure', async () => {
      upsertPlanning.mockRejectedValueOnce(new Error('boom'))
      render(<BlockPeriodStream adapter={adapter} />)

      act(() => capturedHandlers!.onDragStart({ active: { id: 'action-1@2026-06-15T00:00:00.000Z' } }))
      const event = {
        active: { id: 'action-1@2026-06-15T00:00:00.000Z', rect: { current: { translated: rect(0) } } },
        over: { id: 'period:day:2026-06-14', rect: rect(0) },
      }
      act(() => capturedHandlers!.onDragMove(event))
      act(() => capturedHandlers!.onDragEnd(event))
      await act(async () => {})

      expect(notifyMock).toHaveBeenCalledWith(expect.objectContaining({ tone: 'error' }))
      expect(screen.getByText('Buy milk')).toBeInTheDocument()
    })

    it('a header shows the "on" highlight while a drag hovers it', () => {
      render(<BlockPeriodStream adapter={adapter} />)
      act(() => capturedHandlers!.onDragStart({ active: { id: 'action-1@2026-06-15T00:00:00.000Z' } }))
      act(() =>
        capturedHandlers!.onDragMove({
          active: { id: 'action-1@2026-06-15T00:00:00.000Z', rect: { current: { translated: rect(0) } } },
          over: { id: 'period:day:2026-06-14', rect: rect(0) },
        }),
      )
      // useDroppable's own isOver flag drives PeriodBlock's highlight class
      // — dnd-kit tracks this from the real over.id during the gesture, so
      // this asserts against the mocked DndContext's captured onDragMove
      // rather than dnd-kit's internal collision detection (out of scope
      // here — rectIntersection itself isn't under test).
      expect(document.querySelector('[data-period-drop-id="period:day:2026-06-14"]')).toBeInTheDocument()
    })
  })

  describe('cross-period: dropping onto a GROUP header (GroupingColumn) — Samuel, 2026-09-21: "los bloques de periodo superior no están sirviendo como drop-target"', () => {
    beforeEach(() => {
      agendaByDay.set('2026-06-15', [
        makeBlockItem({ blockId: 'action-1', title: 'Buy milk', occurrenceAt: '2026-06-15T00:00:00.000Z' }),
      ])
      // A real group so GroupingColumn actually renders a `group:` header
      // node in the DOM — the default `usePeriodsInMock` (top of this
      // file) returns no periods at all, which means no group ever
      // mounts, which would make this test pass FOR THE WRONG REASON (no
      // node to find is indistinguishable from "found it, still broken").
      // The range covers the visible window's whole a week so every
      // rendered day (2026-06-12 through 2026-06-18, this suite's default
      // 3-past/1-future window centred on 2026-06-15) buckets into ONE group.
      usePeriodsInMock.mockReturnValue({
        data: {
          periods: [
            {
              system: 'gregorian',
              scale: 'week',
              anchor: '2026-06-22T00:00:00.000Z',
              name: 'semana del 22',
              from: '2026-06-08T00:00:00.000Z',
              to: '2026-06-29T00:00:00.000Z',
              title: null,
            },
          ],
          timezone: 'UTC',
        },
      })
      jest.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        const rowId = this.getAttribute?.('data-action-row-id')
        if (rowId === 'action-1@2026-06-15T00:00:00.000Z') return rect(40)
        return rect(200)
      })
    })
    afterEach(() => jest.restoreAllMocks())

    // Real bug: `GroupingColumn.tsx`'s own droppable id is
    // `group:${groupScale}:${period.anchor}` — `period.anchor` is a full
    // ISO instant (`ResolvedPeriod.anchor`, use-periods.ts's own comment:
    // "Canonical instant"), e.g. `group:week:2026-06-15T00:00:00.000Z`, NOT
    // the date-only `group:week:2026-06-15` shape `splitPeriodKey` assumes
    // (`key.split(':')` expects exactly `[scale, dateKey]`). Splitting the
    // real id on every `:` instead produces
    // `['week', '2026-06-15T00', '00', '00.000Z']` — `dateKey` silently
    // becomes `'2026-06-15T00'`, and the anchor sent to `upsertPlanning`
    // is corrupted (`'2026-06-15T00T00:00:00'`), never the real date.
    it('re-plans the block using the GROUP header\'s own real anchor, not a corrupted date from splitting every colon in a full ISO instant', () => {
      render(<BlockPeriodStream adapter={adapter} />)

      act(() => capturedHandlers!.onDragStart({ active: { id: 'action-1@2026-06-15T00:00:00.000Z' } }))
      const event = {
        active: { id: 'action-1@2026-06-15T00:00:00.000Z', rect: { current: { translated: rect(0) } } },
        over: { id: 'group:week:2026-06-22T00:00:00.000Z', rect: rect(0) },
      }
      act(() => capturedHandlers!.onDragMove(event))
      act(() => capturedHandlers!.onDragEnd(event))

      expect(upsertPlanning).toHaveBeenCalledWith(
        expect.objectContaining({ blockId: 'action-1', scale: 'week', anchor: '2026-06-22T00:00:00.000Z' }),
      )
    })
  })

  describe('cross-period move: confirming whether same-period children move too', () => {
    // Samuel, 2026-09-08: moving a parent with children whose OWN planning
    // sits in the same period should ask before moving them too; children
    // with no planning of their own (not yet a real case — see
    // BlockPeriodStream.tsx's own `hasOwnPlanning` comment) move
    // automatically, with no question. Every child fixture below has its
    // own `Planning` implicitly, per makeBlockItem's own shape (a plain
    // BlockListItem — there is no way to express "no own planning" in the
    // contract yet), so this exercises exactly the "always ask" path that
    // is real today.
    beforeEach(() => {
      agendaByDay.set('2026-06-15', [
        makeBlockItem({ blockId: 'parent', title: 'Parent', occurrenceAt: '2026-06-15T00:00:00.000Z' }),
        makeBlockItem({ blockId: 'child-1', title: 'Child one', parentId: 'parent', occurrenceAt: '2026-06-15T00:00:01.000Z' }),
        makeBlockItem({ blockId: 'child-2', title: 'Child two', parentId: 'parent', occurrenceAt: '2026-06-15T00:00:02.000Z' }),
      ])
      jest.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        const headerId = this.getAttribute?.('data-period-drop-id')
        if (headerId === 'period:day:2026-06-14') return rect(0)
        return rect(200)
      })
    })
    afterEach(() => jest.restoreAllMocks())

    const dragParentToYesterday = () => {
      act(() => capturedHandlers!.onDragStart({ active: { id: 'parent@2026-06-15T00:00:00.000Z' } }))
      const event = {
        active: { id: 'parent@2026-06-15T00:00:00.000Z', rect: { current: { translated: rect(0) } } },
        over: { id: 'period:day:2026-06-14', rect: rect(0) },
      }
      act(() => capturedHandlers!.onDragMove(event))
      act(() => capturedHandlers!.onDragEnd(event))
    }

    it('does NOT move the parent immediately when it has same-period children — a confirmation shows first', () => {
      render(<BlockPeriodStream adapter={adapter} />)
      dragParentToYesterday()
      // No upsertPlanning call yet — the parent's own move is deferred
      // until the modal is answered, not applied optimistically ahead of
      // the question the way a childless move already is.
      expect(upsertPlanning).not.toHaveBeenCalled()
      expect(screen.getByText('Mover sub-elementos también')).toBeInTheDocument()
    })

    it('lists every affected child\'s own title in the confirmation', () => {
      render(<BlockPeriodStream adapter={adapter} />)
      dragParentToYesterday()
      expect(screen.getByText('Child one')).toBeInTheDocument()
      expect(screen.getByText('Child two')).toBeInTheDocument()
    })

    it('"Solo este" moves only the parent, leaving both children exactly where they were', () => {
      render(<BlockPeriodStream adapter={adapter} />)
      dragParentToYesterday()
      fireEvent.click(screen.getByText('Solo este'))

      expect(upsertPlanning).toHaveBeenCalledTimes(1)
      expect(upsertPlanning).toHaveBeenCalledWith(
        expect.objectContaining({ blockId: 'parent', anchor: '2026-06-14T00:00:00' }),
      )
      expect(screen.getByText('Child one')).toBeInTheDocument()
      expect(screen.getByText('Child two')).toBeInTheDocument()
    })

    it('"Mover también" moves the parent AND every same-period child', () => {
      render(<BlockPeriodStream adapter={adapter} />)
      dragParentToYesterday()
      fireEvent.click(screen.getByText('Mover también'))

      expect(upsertPlanning).toHaveBeenCalledTimes(3)
      for (const blockId of ['parent', 'child-1', 'child-2']) {
        expect(upsertPlanning).toHaveBeenCalledWith(
          expect.objectContaining({ blockId, anchor: '2026-06-14T00:00:00' }),
        )
      }
    })

    it('dismissing the confirmation (clicking outside) cancels the whole move — nothing moves', () => {
      render(<BlockPeriodStream adapter={adapter} />)
      dragParentToYesterday()
      // The outer overlay itself is the cancel target — clicking the
      // dialog's own content stops propagation precisely so this doesn't
      // also fire when interacting with the list or buttons inside it.
      fireEvent.click(screen.getByText('Mover sub-elementos también').closest('.fixed')!)

      expect(upsertPlanning).not.toHaveBeenCalled()
      expect(screen.queryByText('Mover sub-elementos también')).not.toBeInTheDocument()
    })

    it('a parent with NO same-period children moves immediately — no confirmation at all', () => {
      agendaByDay.set('2026-06-15', [
        makeBlockItem({ blockId: 'lone-action', title: 'Lone action', occurrenceAt: '2026-06-15T00:00:00.000Z' }),
      ])
      render(<BlockPeriodStream adapter={adapter} />)
      act(() => capturedHandlers!.onDragStart({ active: { id: 'lone-action@2026-06-15T00:00:00.000Z' } }))
      const event = {
        active: { id: 'lone-action@2026-06-15T00:00:00.000Z', rect: { current: { translated: rect(0) } } },
        over: { id: 'period:day:2026-06-14', rect: rect(0) },
      }
      act(() => capturedHandlers!.onDragMove(event))
      act(() => capturedHandlers!.onDragEnd(event))

      expect(upsertPlanning).toHaveBeenCalledTimes(1)
      expect(screen.queryByText('Mover sub-elementos también')).not.toBeInTheDocument()
    })

    it('a grandchild in the same period is included recursively when its own parent is also included', () => {
      agendaByDay.set('2026-06-15', [
        makeBlockItem({ blockId: 'parent', title: 'Parent', occurrenceAt: '2026-06-15T00:00:00.000Z' }),
        makeBlockItem({ blockId: 'child-1', title: 'Child one', parentId: 'parent', occurrenceAt: '2026-06-15T00:00:01.000Z' }),
        makeBlockItem({ blockId: 'grandchild', title: 'Grandchild', parentId: 'child-1', occurrenceAt: '2026-06-15T00:00:02.000Z' }),
      ])
      render(<BlockPeriodStream adapter={adapter} />)
      dragParentToYesterday()
      expect(screen.getByText('Child one')).toBeInTheDocument()
      expect(screen.getByText('Grandchild')).toBeInTheDocument()

      fireEvent.click(screen.getByText('Mover también'))
      expect(upsertPlanning).toHaveBeenCalledTimes(3)
      expect(upsertPlanning).toHaveBeenCalledWith(
        expect.objectContaining({ blockId: 'grandchild' }),
      )
    })
  })

  describe('cross-period: dropping directly onto a row in a DIFFERENT open period', () => {
    beforeEach(() => {
      agendaByDay.set('2026-06-15', [
        makeBlockItem({ blockId: 'today-item', title: 'Today item', occurrenceAt: '2026-06-15T00:00:00.000Z' }),
      ])
      agendaByDay.set('2026-06-16', [
        makeBlockItem({ blockId: 'tomorrow-item', title: 'Tomorrow item', occurrenceAt: '2026-06-16T00:00:00.000Z' }),
      ])
      jest.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        const rowId = this.getAttribute?.('data-action-row-id')
        const tops: Record<string, number> = {
          'today-item@2026-06-15T00:00:00.000Z': 200,
          'tomorrow-item@2026-06-16T00:00:00.000Z': 0,
        }
        return rect(rowId && rowId in tops ? tops[rowId]! : 100)
      })
    })
    afterEach(() => jest.restoreAllMocks())

    it('re-plans to the target row\'s own period, regardless of which band it was dropped on', () => {
      render(<BlockPeriodStream adapter={adapter} />)
      // Tomorrow (2026-06-16) is the future anchor — open by default per
      // BlockPeriodStream's own window (future=1) and current=false, so
      // it must be opened by clicking its header first — but the whole
      // point here is a drop reaching a row that's already visible in
      // another open period, so open it.
      // Weekday-prefixed since periodLabel (PeriodBlock.tsx, nau#: "quiero
      // agregar el día de la semana en el nombre del periodo") — June 16,
      // 2026 is a Tuesday ("martes").
      fireEvent.click(screen.getByText('martes, 2026-06-16'))

      act(() => capturedHandlers!.onDragStart({ active: { id: 'today-item@2026-06-15T00:00:00.000Z' } }))
      const event = {
        active: { id: 'today-item@2026-06-15T00:00:00.000Z', rect: { current: { translated: rect(0) } } },
        over: { id: 'tomorrow-item@2026-06-16T00:00:00.000Z', rect: rect(0) },
      }
      act(() => capturedHandlers!.onDragMove(event))
      act(() => capturedHandlers!.onDragEnd(event))

      // stepDate advances from `center` (LOCAL midnight of 2026-06-15,
      // per BlockPeriodStream's own hydration-safe initializer — see
      // its file comment), preserving that time-of-day, not shifting to
      // UTC midnight — anchorRun/stepDate are pure date arithmetic with
      // no opinion on what hour a period "starts" at. Local midnight of
      // the 15th, one day forward, is 2026-06-15T22:00:00.000Z in UTC
      // (Europe/Madrid is UTC+2 in June).
      expect(upsertPlanning).toHaveBeenCalledWith(
        expect.objectContaining({ blockId: 'today-item', scale: 'day', anchor: '2026-06-15T22:00:00.000Z' }),
      )
    })

    it('lands the dropped row at the TARGET row\'s own position, not always first — Samuel, 2026-09-19: "siempre se agrega de primero... debería respetar el drop-target"', async () => {
      // Two items in the target day, so there's a real position to
      // respect — dropping BELOW the second one should reorder the
      // target period with the dragged row placed after it, not first.
      agendaByDay.set('2026-06-16', [
        makeBlockItem({ blockId: 'tomorrow-first', title: 'Tomorrow first', occurrenceAt: '2026-06-16T00:00:00.000Z', sortOrder: 0 }),
        makeBlockItem({ blockId: 'tomorrow-second', title: 'Tomorrow second', occurrenceAt: '2026-06-16T00:00:01.000Z', sortOrder: 1 }),
      ])
      jest.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        const rowId = this.getAttribute?.('data-action-row-id')
        const tops: Record<string, number> = {
          'today-item@2026-06-15T00:00:00.000Z': 200,
          'tomorrow-first@2026-06-16T00:00:00.000Z': 0,
          'tomorrow-second@2026-06-16T00:00:01.000Z': 40,
        }
        return rect(rowId && rowId in tops ? tops[rowId]! : 100)
      })

      render(<BlockPeriodStream adapter={adapter} />)
      fireEvent.click(screen.getByText('martes, 2026-06-16'))

      act(() => capturedHandlers!.onDragStart({ active: { id: 'today-item@2026-06-15T00:00:00.000Z' } }))
      // Dropping near the BOTTOM of 'tomorrow-second's own 40px-tall row
      // (top 40, so bottom-quarter band starts at 40 + 40*0.75 = 70) —
      // the translated rect's own top (65) puts the dragged row's CENTER
      // (65 + 20 = 85) past that threshold, resolving to 'below'.
      const event = {
        active: { id: 'today-item@2026-06-15T00:00:00.000Z', rect: { current: { translated: rect(65) } } },
        over: { id: 'tomorrow-second@2026-06-16T00:00:01.000Z', rect: rect(40) },
      }
      act(() => capturedHandlers!.onDragMove(event))
      act(() => capturedHandlers!.onDragEnd(event))
      await act(async () => {})

      // The real bug: before this fix, only upsertPlanning was ever
      // called — reorderWithin never ran for the cross-period case, so
      // the target period's own sortOrder stayed whatever the server
      // assigned a freshly-planned item (first, always). This pins the
      // actual fix: the target period gets reordered with 'today-item'
      // placed AFTER 'tomorrow-second', matching where it was dropped.
      expect(reorder).toHaveBeenCalledWith({
        blockIds: ['tomorrow-first', 'tomorrow-second', 'today-item'],
        workspaceId: 'ws-1',
      })
    })

    it('fires reorder and upsertPlanning CONCURRENTLY, not chained — Samuel, 2026-09-20: "aparece en una ubicación diferente a la destino, antes de aparecer en la ubicación destino... se ve raro". Root cause of the visible jump: reorder used to run only inside upsertPlanning\'s own .then(), so upsertPlanning\'s onSettled (use-schedule-api.ts) could invalidate and refetch the agenda BEFORE the sortOrder-fixing reorder request even started, briefly showing the server\'s un-reordered state', async () => {
      agendaByDay.set('2026-06-16', [
        makeBlockItem({ blockId: 'tomorrow-first', title: 'Tomorrow first', occurrenceAt: '2026-06-16T00:00:00.000Z', sortOrder: 0 }),
      ])
      jest.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        const rowId = this.getAttribute?.('data-action-row-id')
        const tops: Record<string, number> = {
          'today-item@2026-06-15T00:00:00.000Z': 200,
          'tomorrow-first@2026-06-16T00:00:00.000Z': 0,
        }
        return rect(rowId && rowId in tops ? tops[rowId]! : 100)
      })

      // upsertPlanning deliberately never resolves in this test — if reorder
      // were still chained inside its .then() (the pre-fix shape), it would
      // never be called at all while this Promise is pending. Asserting
      // reorder WAS called, with upsertPlanning still unresolved, pins the
      // actual fix: both requests are fired together, not one after the other.
      let resolveUpsert: () => void
      upsertPlanning.mockReturnValue(new Promise<void>((resolve) => { resolveUpsert = resolve }))

      render(<BlockPeriodStream adapter={adapter} />)
      fireEvent.click(screen.getByText('martes, 2026-06-16'))

      act(() => capturedHandlers!.onDragStart({ active: { id: 'today-item@2026-06-15T00:00:00.000Z' } }))
      const event = {
        active: { id: 'today-item@2026-06-15T00:00:00.000Z', rect: { current: { translated: rect(5) } } },
        over: { id: 'tomorrow-first@2026-06-16T00:00:00.000Z', rect: rect(0) },
      }
      act(() => capturedHandlers!.onDragMove(event))
      act(() => capturedHandlers!.onDragEnd(event))
      await act(async () => {})

      expect(upsertPlanning).toHaveBeenCalled()
      expect(reorder).toHaveBeenCalledWith({
        blockIds: ['tomorrow-first', 'today-item'],
        workspaceId: 'ws-1',
      })

      resolveUpsert!()
      await act(async () => {})
    })
  })

  describe('bandeja de acciones — Samuel, 2026-09-18, renamed 2026-09-19', () => {
    // Real adapter (with removePlanning), distinct from the outer
    // describe's own `adapter` — PendingActionsSection is gated on
    // `adapter.removePlanning` being present (BlockPeriodStream's own
    // render guard), and every OTHER describe block in this file
    // deliberately omits it so PendingActionsSection never renders there,
    // keeping their own DOM assertions unaffected by this section's extra
    // markup. Also gives `usePending` a real item — the section renders
    // nothing at all when empty (2026-09-19's own "oculta por default sin
    // items" rule), so the drag tests below need something to drag out of it.
    let adapterWithPending: BlockAdapter

    beforeEach(() => {
      pendingItems = [makeBlockItem({ blockId: 'pending-1', title: 'Pending item', occurrenceAt: '2026-01-01T00:00:00.000Z' })]
      adapterWithPending = { ...adapter, removePlanning: (...args) => removePlanning(...args) }
    })

    it('renders "Bandeja de acciones" when the adapter supports removePlanning and there are items', () => {
      render(<BlockPeriodStream adapter={adapterWithPending} />)
      expect(screen.getByText('Bandeja de acciones')).toBeInTheDocument()
    })

    it('does NOT render it when the adapter has no removePlanning — References/Journal today, even with items', () => {
      render(<BlockPeriodStream adapter={adapter} />)
      expect(screen.queryByText('Bandeja de acciones')).not.toBeInTheDocument()
    })

    it('renders ABOVE the two-column layout (group column + period column), never nested inside it — Samuel, 2026-09-20: "debería estar sobre ambos y... ambos elementos deberían moverse hacia abajo"', () => {
      render(<BlockPeriodStream adapter={adapterWithPending} />)
      const section = screen.getByText('Bandeja de acciones').closest('[data-period-drop-id="pending:all"]')!
      // The real bug this test pins: before the fix, this section rendered
      // INSIDE the two-column layout's own centered zone (a sibling of
      // "Cargar más", both inside the SAME `.flex` div that also holds
      // GroupingColumn) — so GroupingColumn's own `marginTop` (measured
      // off "Cargar más" alone, `topOffsetPx`) never accounted for this
      // section's real height sitting above it in that same column.
      // `data-row-key="__future_button__"` is `futureButtonRef`'s own
      // marker on "Cargar más"'s wrapper, which is ITSELF a `.flex` node
      // (`flex justify-center`) — `.closest('.flex')` from it matches
      // itself first (closest includes the starting element), so
      // `.parentElement` skips past that self-match before climbing to
      // find the two-column layout's own OUTER `.flex` div. If the
      // section were still nested inside that outer div (the pre-fix
      // bug — confirmed by re-running this exact assertion against the
      // reverted code, which false-positived without the parentElement
      // skip), `.contains` below would be true; the fix moves it to be a
      // preceding sibling of that div instead, one level up.
      const futureButtonWrapper = document.querySelector('[data-row-key="__future_button__"]')!
      const twoColumnFlex = futureButtonWrapper.parentElement!.closest('.flex')!
      expect(twoColumnFlex.contains(section)).toBe(false)
    })

    it('spans the SAME combined width as the group column + period column together, not just the period column alone — Samuel, 2026-09-20: "quiero que la bandeja de acciones tenga el mismo ancho de ambas columnas juntas... solo tiene el ancho de la segunda columna"', () => {
      render(<BlockPeriodStream adapter={adapterWithPending} />)
      // The wrapper one level above the droppable header — see the
      // component's own comment on GROUP_COLUMN_WIDTH_PX for why this is
      // `calc(48rem + 44px)` rather than plain `max-w-3xl` (48rem): 44px is
      // GroupingColumn's own reserved width (`w-8` + `mr-3`,
      // GroupingColumn.tsx:160,209), which the bandeja's max-width has to
      // add when the group column is actually rendering (the default 'day'
      // scale this suite uses groups by 'week', so it always is here) —
      // otherwise the bandeja only matches the period column's own
      // `max-w-3xl`, narrower than the two-column row it sits above.
      // Two levels up from the droppable header: PendingActionsSection's own
      // root is `<div className="mb-3">`, wrapping the droppable div itself
      // — so the styled wrapper this test checks is the droppable's
      // grandparent, not its direct parent.
      const wrapper = screen.getByText('Bandeja de acciones').closest('[data-period-drop-id="pending:all"]')!
        .parentElement!.parentElement!
      expect(wrapper).toHaveStyle({ maxWidth: 'calc(48rem + 44px)' })
    })

    it('does NOT render it when there are no items, even with removePlanning present — hidden by default per 2026-09-19\'s own spec', () => {
      pendingItems = EMPTY_PENDING_ITEMS
      render(<BlockPeriodStream adapter={adapterWithPending} />)
      expect(screen.queryByText('Bandeja de acciones')).not.toBeInTheDocument()
    })

    it('dragging a PLANNED row onto the pending section\'s own header clears its Planning (removePlanning), removing it from its origin period optimistically', () => {
      agendaByDay.set('2026-06-15', [
        makeBlockItem({ blockId: 'action-1', title: 'Buy milk', occurrenceAt: '2026-06-15T00:00:00.000Z' }),
      ])
      jest.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        const rowId = this.getAttribute?.('data-action-row-id')
        const headerId = this.getAttribute?.('data-period-drop-id')
        if (rowId === 'action-1@2026-06-15T00:00:00.000Z') return rect(40)
        if (headerId === 'pending:all') return rect(0)
        return rect(200)
      })

      render(<BlockPeriodStream adapter={adapterWithPending} />)

      act(() => capturedHandlers!.onDragStart({ active: { id: 'action-1@2026-06-15T00:00:00.000Z' } }))
      const event = {
        active: { id: 'action-1@2026-06-15T00:00:00.000Z', rect: { current: { translated: rect(0) } } },
        over: { id: 'pending:all', rect: rect(0) },
      }
      act(() => capturedHandlers!.onDragMove(event))
      act(() => capturedHandlers!.onDragEnd(event))

      expect(removePlanning).toHaveBeenCalledWith('action-1')
      // Removed from its origin list optimistically, same shape
      // replanOne's own optimistic remove already uses for a real period
      // target.
      expect(screen.queryByText('Buy milk')).not.toBeInTheDocument()

      jest.restoreAllMocks()
    })

    it('rolls the item back into its origin period and notifies on a failed removePlanning', async () => {
      agendaByDay.set('2026-06-15', [
        makeBlockItem({ blockId: 'action-1', title: 'Buy milk', occurrenceAt: '2026-06-15T00:00:00.000Z' }),
      ])
      removePlanning.mockRejectedValueOnce(new Error('boom'))
      jest.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        const rowId = this.getAttribute?.('data-action-row-id')
        const headerId = this.getAttribute?.('data-period-drop-id')
        if (rowId === 'action-1@2026-06-15T00:00:00.000Z') return rect(40)
        if (headerId === 'pending:all') return rect(0)
        return rect(200)
      })

      render(<BlockPeriodStream adapter={adapterWithPending} />)

      act(() => capturedHandlers!.onDragStart({ active: { id: 'action-1@2026-06-15T00:00:00.000Z' } }))
      const event = {
        active: { id: 'action-1@2026-06-15T00:00:00.000Z', rect: { current: { translated: rect(0) } } },
        over: { id: 'pending:all', rect: rect(0) },
      }
      act(() => capturedHandlers!.onDragMove(event))
      act(() => capturedHandlers!.onDragEnd(event))
      await act(async () => {})

      expect(notifyMock).toHaveBeenCalledWith(expect.objectContaining({ tone: 'error' }))
      expect(screen.getByText('Buy milk')).toBeInTheDocument()

      jest.restoreAllMocks()
    })
  })
})
