'use client'

import * as React from 'react'
import { useDroppable } from '@dnd-kit/core'
import { cn } from '@samuelaure/nau-ui/lib/utils'
import type { ScaleId } from '@nau/time'
import { usePeriodsIn, type ResolvedPeriod } from '@/core/periods/use-periods'
import { useActiveWorkspaceId } from '@/core/identity/workspace-store'
import { groupRowId } from '@/components/blocks/block-drag-context'

/**
 * 0.75rem = 12px — must match `PeriodBlock`'s own vertical rhythm exactly
 * (`ActionsPeriodStream`'s `space-y-3` around the PeriodBlock column) for
 * a group block's edges to actually land on its first/last day's own
 * edges. Not derived from that class programmatically (no clean way to
 * read a Tailwind utility's computed value without another DOM
 * measurement neither this component nor `ActionsPeriodStream` has a
 * dedicated element to hang it on) — kept as one explicit, shared
 * constant instead of two separately-hardcoded copies, exported here
 * (this file's own concept) so `ActionsPeriodStream`'s own
 * `topOffsetPx` calculation (the gap between its "Cargar más" button and
 * the first PeriodBlock) uses the identical value rather than risking
 * drift between two numbers that must always agree.
 */
export const ROW_GAP_PX = 12

/**
 * The vertical column of coarser-scale blocks to the LEFT of a run of
 * `PeriodBlock`s — a week spanning its own days, drawn as a bracket
 * against the days it contains. Samuel, 2026-09-07:
 *
 *   |------
 *   |------
 *   -
 *   |------
 *   |------
 *   ...
 *
 * where `------` is a `PeriodBlock` (unchanged) and `|` is one of these
 * group blocks, tall enough to visually bracket every day it contains.
 * Each group is also a drag-drop target (drop an action on the week
 * block to plan it for that week, same "on" highlight `PeriodBlock`'s
 * own header already uses) and a navigation shortcut (click it, with
 * nothing being dragged, to switch `ActionsPeriodStream`'s whole scale to
 * the group's own scale, centred on it — the same `onDrillDown` contract
 * `PeriodBlock` already exposes downward, offered here going the other
 * direction).
 *
 * Positioned OUTSIDE `ActionsPeriodStream`'s own centered
 * `mx-auto max-w-3xl` column, to its left, in the margin space that
 * column already leaves on wide viewports — Samuel was explicit this must
 * not shift where the existing centered content sits:
 *
 *   ------{______}------          (before)
 *   ----||-{______}------          (after — the existing block stays
 *                                   exactly as centered as it was)
 *
 * Not `------||-{______}------` (the centered block pushed further
 * right). `ActionsPeriodStream` achieves this with a grid whose middle
 * column is the untouched centered content and whose left column (this
 * component) only ever consumes width that was already empty margin.
 *
 * Scale-agnostic by design, per Samuel's own framing ("por ahora day-
 * >week pero diséñalo de manera que podamos jugar con esa forma de
 * mostrar otras escalas... quizá 3 niveles"): takes the CURRENT stream
 * scale and the coarser scale that groups it (`groupScale`, resolved by
 * the caller via `@/actions/periods`' `superGranularity` — this component
 * itself has no opinion on which scale groups which, same division of
 * concerns `PeriodBlock`'s own `subGranularity` split already
 * established for the opposite direction) plus the anchors currently on
 * screen, and does not assume those anchors are days or that the group is
 * a week — extending to a second level (grouping visible WEEKS under
 * MONTH blocks) is another `GroupingColumn` stacked to this one's own
 * left, not a rewrite of this one.
 */
export function GroupingColumn({
  anchors,
  scale,
  groupScale,
  rowHeights,
  onNavigate,
}: {
  /** The stream's own currently-visible anchors, same array `ActionsPeriodStream` already builds via `anchorRun` — oldest last, per its own newest-first order. */
  anchors: readonly Date[]
  scale: ScaleId
  groupScale: ScaleId
  /**
   * Each anchor's own PURE rendered height in pixels — no gap included,
   * measured by the caller, since only it owns the actual `PeriodBlock`
   * DOM nodes to measure. Same length/order as `anchors`. A group's own
   * block height sums the heights of the anchors it contains PLUS
   * `(count - 1) * ROW_GAP_PX` for the real `space-y-3` gaps BETWEEN
   * those anchors — never a gap at the group's own trailing edge, which
   * would extend it past its own last day into the next group's own
   * first day. See this component's own render for why: an earlier cut
   * had the caller pre-add a gap per anchor, and it double-counted
   * whenever a `flex gap` was also applied here — confirmed live as a
   * small, cumulative vertical drift.
   */
  rowHeights: readonly number[]
  /** Switches the whole stream to `groupScale`, centred on the clicked group's own anchor — the up-direction counterpart of `PeriodBlock`'s own `onDrillDown`. */
  onNavigate: (anchor: Date, scale: ScaleId) => void
}) {
  const workspaceId = useActiveWorkspaceId()

  // The server resolves which weeks (or whichever groupScale) actually
  // touch the visible range — no client-side week-boundary arithmetic,
  // same discipline usePeriodAt/usePeriodsIn already established
  // elsewhere in Actions (nau#58's own fix: the frontend used to
  // reimplement "where does a week start" and it drifted from the
  // server).
  const from = anchors.length > 0 ? anchors[anchors.length - 1]!.toISOString() : new Date().toISOString()
  const to = anchors.length > 0 ? anchors[0]!.toISOString() : new Date().toISOString()
  const { data } = usePeriodsIn({ scale: groupScale, from, to, workspaceId: workspaceId ?? null })
  const groups = data?.periods ?? []

  // Anchors are newest-first (ActionsPeriodStream's own anchorRun order);
  // groups need to render in the same visual order (top to bottom) as the
  // PeriodBlocks they bracket, so this walks `anchors` once, bucketing
  // each into whichever resolved group's [from, to) it falls inside —
  // O(anchors × groups), fine at stream-window sizes (tens, not
  // thousands).
  const buckets = React.useMemo(() => {
    const out: { period: ResolvedPeriod; startIndex: number; count: number }[] = []
    anchors.forEach((anchor, index) => {
      const t = anchor.getTime()
      const group = groups.find((g) => t >= new Date(g.from).getTime() && (g.to === null || t < new Date(g.to).getTime()))
      if (!group) return
      const last = out[out.length - 1]
      if (last && last.period.anchor === group.anchor) {
        last.count += 1
      } else {
        out.push({ period: group, startIndex: index, count: 1 })
      }
    })
    return out
  }, [anchors, groups])

  return (
    // mr-3, not padding on the parent flex zone (ActionsPeriodStream's own
    // comment on why: padding there widened that zone's min-content floor
    // and broke centering, confirmed live). A margin on THIS element's own
    // box affects only where it sits inside its parent's already-fixed
    // width, never that parent's own flex-basis calculation.
    //
    // NO `gap` on this flex container — tried first (`gap: '0.75rem'`,
    // matching the PeriodBlock column's own `space-y-3`) and it broke the
    // very alignment Samuel asked for (2026-09-07: a group block's top/
    // bottom flush with its first/last day's own top/bottom). A uniform
    // flex `gap` adds space between EVERY pair of blocks unconditionally
    // — including between two DAYS inside the same week, where there is
    // no real gap to represent (a week block is one continuous bracket,
    // not two blocks with a seam between its own days), so it inflated
    // every group's own height past its real content. The gap that
    // legitimately belongs BETWEEN two different groups — the same
    // `space-y-3` visible between two PeriodBlocks that happen to fall in
    // different weeks — is instead applied per-block below, only when a
    // block isn't the first one, via `marginTop` (a margin on one box, not
    // a gap between all children, is what lets it be conditional).
    <div className="mr-3 flex flex-col">
      {buckets.map(({ period, startIndex, count }, bucketIndex) => {
        // Sum of this group's own days, plus one gap between each pair of
        // them (count - 1 gaps for count days) — this IS real vertical
        // space to bracket (the space-y-3 gap between two days inside the
        // same week), never a gap past the group's own last day, which
        // would extend it past where that day actually ends.
        const height =
          rowHeights.slice(startIndex, startIndex + count).reduce((a, b) => a + b, 0) + Math.max(0, count - 1) * ROW_GAP_PX
        return (
          <GroupBlock
            key={period.anchor}
            period={period}
            groupScale={groupScale}
            height={height}
            // The gap toward the PREVIOUS group only — see this file's
            // own comment on why a uniform flex `gap` was wrong.
            marginTop={bucketIndex > 0 ? ROW_GAP_PX : 0}
            onNavigate={onNavigate}
          />
        )
      })}
    </div>
  )
}

function GroupBlock({
  period,
  groupScale,
  height,
  marginTop,
  onNavigate,
}: {
  period: ResolvedPeriod
  groupScale: ScaleId
  height: number
  /** The gap toward the PREVIOUS group's own last block — 0 for the first block in the column. See `GroupingColumn`'s own render for why this lives on the block itself rather than a flex `gap`. */
  marginTop: number
  onNavigate: (anchor: Date, scale: ScaleId) => void
}) {
  const { setNodeRef, isOver } = useDroppable({ id: groupRowId(`${groupScale}:${period.anchor}`) })

  return (
    <button
      ref={setNodeRef}
      data-period-drop-id={groupRowId(`${groupScale}:${period.anchor}`)}
      onClick={() => onNavigate(new Date(period.anchor), groupScale)}
      style={{ height: `${height}px`, marginTop: `${marginTop}px` }}
      title={period.title ? `${period.name} · ${period.title}` : period.name}
      className={cn(
        'flex w-8 shrink-0 items-center justify-center rounded-md border-2 border-gray-200 bg-gray-50 text-[11px] font-semibold text-gray-400 transition-colors hover:border-gray-300 hover:bg-gray-100 dark:border-gray-700 dark:bg-gray-800/50 dark:text-gray-500 dark:hover:border-gray-600',
        // Same 'on' visual language PeriodBlock's own header uses while a
        // drag hovers it — a group block reads as a valid drop target
        // exactly the way a period header does.
        isOver && 'border-emerald-400 bg-emerald-50 dark:border-emerald-600 dark:bg-emerald-950/30',
      )}
    >
      <span className="[writing-mode:vertical-rl] rotate-180">{groupLabel(period)}</span>
    </button>
  )
}

/**
 * The short label inside a group block — "S36" for a Gregorian week,
 * prefixed per Samuel's own spec ("quizá con una W o S de prefijo según
 * el idioma"). Reads the ISO week number out of the resolved period's own
 * `from` rather than computing one client-side (the same discipline every
 * other date fact in this file already follows) — `name` itself
 * ("semana del 1 al 7 de septiembre", say) is too long to fit the
 * narrow vertical block, so this derives a compact form from data the
 * period already carries rather than asking Time for a second, differently-
 * shaped answer to the same question.
 */
function groupLabel(period: ResolvedPeriod): string {
  if (period.scale !== 'week') return period.name
  const date = new Date(period.from)
  // ISO 8601 week number — Thursday-of-this-week's year and week-of-year,
  // the standard algorithm (used because it's locale-independent, unlike
  // "week 1 starts on the workspace's own firstDayOfWeek", which Time
  // itself resolves for period BOUNDARIES but not for a week's ordinal
  // number — no such field exists on ResolvedPeriod, so this is the
  // closest well-defined number derivable from `from` alone).
  const target = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()))
  const dayNum = (target.getUTCDay() + 6) % 7
  target.setUTCDate(target.getUTCDate() - dayNum + 3)
  const firstThursday = new Date(Date.UTC(target.getUTCFullYear(), 0, 4))
  const weekNumber = 1 + Math.round(((target.getTime() - firstThursday.getTime()) / 86400000 - 3 + ((firstThursday.getUTCDay() + 6) % 7)) / 7)
  return `S${weekNumber}`
}
