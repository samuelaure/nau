import type { ScaleId } from '@nau/time'
import type { ResolvedPeriod } from '@/core/periods/use-periods'
import { anchorRun, stepDate } from '@/core/periods/scroll-window'

/**
 * Actions' own vocabulary for "what size are the periods in this list".
 *
 * Not a new type — an alias. `@nau/time`'s `Scale`/`ScaleId` is the source of
 * truth (nau#93); this exists only so Actions' own code can say `Granularity`
 * without spelling out `ScaleId` everywhere, and so this file is the one place
 * that would need to change if Actions ever needed a name spanning more than
 * one time system's scales. Today it does not: Gregorian's ids already are
 * `day | week | month | quarter | year`.
 */
export type Granularity = ScaleId

/**
 * A period, in the shape Actions' components read.
 *
 * Everything here is the server's answer (`ResolvedPeriod`, from
 * `core/periods/use-periods.ts`) reshaped into what the deleted
 * `lib/periods.ts` used to hand-compute. The computation is gone; the shape
 * survives because the components built against it. `start`/`end` are `Date`
 * instead of the wire's ISO strings because callers already do `Date` math on
 * them — HierarchicalSection, ItemComposer, the scroll window.
 */
export interface PeriodSlot {
  /** Stable identity, and the anchor to hand back to the server. */
  key: string
  start: Date
  end: Date
  label: string
  granularity: Granularity
}

/** What Time's period-resolution endpoints call the same thing. */
export const API_SCALE: Record<Granularity, string> = {
  day: 'day',
  week: 'week',
  month: 'month',
  quarter: 'quarter',
  year: 'year',
}

export const GRANULARITIES: { value: Granularity; label: string }[] = [
  { value: 'day', label: 'Día' },
  { value: 'week', label: 'Semana' },
  { value: 'month', label: 'Mes' },
  { value: 'quarter', label: 'Trimestre' },
  { value: 'year', label: 'Año' },
]

const pad = (n: number) => String(n).padStart(2, '0')

export function toKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/**
 * The finer scale to expand a period into, for showing sub-periods in place
 * (`PeriodBlock`'s "Días"/"Meses" toggle).
 *
 * NOT `childScale(gregorian.scales, granularity)` — tried first, and wrong.
 * `Scale.parent` in `@nau/time`'s contract only points *upward*
 * (`month.parent === 'quarter'`), deliberately: the core's own doc comment
 * says a clean two-way hierarchy would break on the first system that
 * doesn't nest cleanly (a Gregorian week already doesn't — it crosses month
 * boundaries and has no parent at all). `childScale('month')` therefore
 * correctly returns `null` by walking that same field looking for a
 * *reverse* match — there is no scale whose declared parent is `'month'`,
 * because nothing between day and month declares a `parent` at all. This
 * was silently wrong in the pre-nau#64 legacy `PeriodBlock.tsx`, which used
 * this exact call and never surfaced "Días" for a month block — nobody
 * seems to have exercised that path since, so it was reintroduced now,
 * from PeriodBlock.spec.tsx's own coverage of the toggle.
 *
 * The direction this function actually needs — which finer scale a person
 * expands *into* — is a presentation decision, not a fact `@nau/time` ever
 * claimed to know: per the module's own naming table, "Agenda... is a view,
 * and views belong to the module that consumes them." So it is a small,
 * explicit, Gregorian-only table here, not a second field on the shared
 * `Scale` contract. A system whose scales don't nest into a total order —
 * naŭ's own "fin de mes" is an explicit example the Time blueprint gives —
 * would need its own such table when it grows a period view; nothing here
 * assumes every system has one.
 */
const GREGORIAN_DRILL_DOWN: Partial<Record<Granularity, Granularity>> = {
  year: 'quarter',
  quarter: 'month',
  month: 'day',
}

export function subGranularity(granularity: Granularity): Granularity | null {
  return GREGORIAN_DRILL_DOWN[granularity] ?? null
}

/**
 * The coarser scale that visually GROUPS a run of periods at this scale —
 * the inverse direction of `subGranularity` above, and a genuinely
 * different question from it. `subGranularity('month')` asks "what do I
 * expand a month INTO"; this asks "what wider period do several days
 * belong UNDER" (`PeriodStreamGroups`' own vertical week-column, Samuel
 * 2026-09-07: "colocar los periodos superiores a la izquierda... bloques
 * de semanas que abarquen sus días").
 *
 * Reads `Scale.parent` directly (not reversed, unlike `subGranularity`) —
 * `week` is the one Gregorian scale that famously has NO declared parent
 * (crosses month boundaries), so `week`'s own case has to be a real
 * one-off table entry rather than derived from the contract even in this
 * direction. `month.parent === 'quarter'` IS already the correct answer
 * for month→quarter grouping, so this table only needs to cover the gaps
 * `Scale.parent` itself leaves — today just `day → week`. Extending this
 * to a second table level (e.g. week → month, for Samuel's own "quizá 3
 * niveles" — grouping visible WEEKS under MONTH blocks once day→week is
 * validated) is adding one more entry here, not a redesign — the caller
 * (`PeriodStreamGroups`) already asks "what scale groups the CURRENT one"
 * generically, with no assumption baked in about which scale that is.
 */
const GREGORIAN_GROUPING: Partial<Record<Granularity, Granularity>> = {
  day: 'week',
}

export function superGranularity(granularity: Granularity): Granularity | null {
  return GREGORIAN_GROUPING[granularity] ?? null
}

/**
 * A server-resolved period, reshaped into a `PeriodSlot`.
 *
 * The server is the source of truth for where a period starts and ends — see
 * `usePeriodsIn`/`usePeriodAt`. This function does no calendar arithmetic of
 * its own; it only relabels fields, which is the entire point of the
 * migration off `lib/periods.ts`'s client-side `periodOf`.
 */
export function toSlot(period: ResolvedPeriod): PeriodSlot {
  return {
    key: toKey(new Date(period.anchor)),
    start: new Date(period.from),
    // A period with no known end (Time's `openEnded` systems, e.g. `someday`)
    // has no `to`. Falling back to `from` keeps `end` a `Date` rather than
    // pushing null-handling onto every caller — none of Actions' current
    // views render an open-ended period, so this is a safe placeholder rather
    // than a claim about when it ends.
    end: period.to ? new Date(period.to) : new Date(period.from),
    label: period.title ?? period.name,
    granularity: period.scale,
  }
}

/** Whether a slot's range contains the given instant. */
export function isCurrent(slot: PeriodSlot, now = new Date()): boolean {
  return now >= slot.start && now <= slot.end
}

/**
 * The anchors for a run of periods, newest first, centred on today — for the
 * infinite scroll to resolve against the server.
 *
 * A thin re-export of `core/periods/scroll-window`'s `anchorRun`/`stepDate`,
 * kept in this file so Actions' components import one module for "everything
 * about the periods on screen" rather than reaching into `core/periods`
 * directly for half of it. `scroll-window` itself does no resolving — see the
 * note on `anchorRun`: these are anchors, not periods, and `usePeriodsIn` is
 * what turns them into slots.
 */
export function periodAnchors(
  granularity: Granularity,
  past: number,
  future: number,
  today = new Date(),
): Date[] {
  return anchorRun(granularity, past, future, today)
}

/** The anchor one step away from a given one, forward or back. */
export function stepAnchor(anchor: Date, granularity: Granularity, steps: number): Date {
  return stepDate(anchor, granularity, steps)
}
