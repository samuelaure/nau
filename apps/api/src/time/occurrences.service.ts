import { Injectable } from '@nestjs/common';
import {
  gregorian,
  gregorianOverdueRatio,
  visibleIn,
  type Interval,
  type Occurrence,
  type ResolveContext,
  type SystemId,
} from '@nau/time';
import { PrismaService } from '../prisma/prisma.service';
import { WorkspaceTimeService } from './workspace-time.service';

/**
 * When planned things occur, across a stretch of time.
 *
 * The half of the old agenda that was actually about time. What a block *is* —
 * an action, a habit, an appointment — and whether it is done are questions for
 * whoever owns the block; this service never reads `properties` and never sees
 * a block type.
 *
 * Items planned in any system are returned together, each carrying the system
 * it was planned in, so a view can merge them into one list or split them into
 * per-system lanes without asking for the data twice.
 */

export interface OccurrenceRef {
  readonly blockId: string;
  /** The instant the rule predicted. The key completion is recorded against. */
  readonly occurrenceAt: Date;
  /** Where it actually falls. Differs only when the occurrence was moved. */
  readonly effectiveAt: Date;
  readonly moved: boolean;
  /** An estimate rather than a commitment. See Occurrence.projected. */
  readonly projected: boolean;
  /** Preserved through translation so a view can group or filter by it. */
  readonly system: SystemId;
  readonly scale: string;
  /** The span the block occupies, as its own system resolved it. */
  readonly from: Date;
  readonly to: Date;
  readonly recurring: boolean;
  /** How far past due, as a multiple of the rule's own turn. 0 is on time. */
  readonly overdue: number;
  /**
   * How many occurrences of this same block this one row stands in for.
   *
   * 1 for everything except a recurring block collapsed under
   * `includeSubPeriods: false` at a scale coarser than its own rule's natural
   * grain (a daily habit viewed as a week) — there it is the count of real
   * occurrences that single row represents, so the person still knows it
   * happened without the view repeating the same row seven times. See
   * `inView`'s own comment on why collapsing, not omitting, was the choice.
   */
  readonly occurrenceCount: number;
}

export interface ViewQuery {
  readonly workspaceId: string;
  readonly range: Interval;
  /** The scale being displayed, which decides what is comparable to it. */
  readonly scale: string;
  readonly system?: SystemId;
  readonly now?: Date;
  /** Systems the viewer has hidden. A filter, never a capability. */
  readonly hiddenSystems?: readonly SystemId[];
  /** Latest completion per block, for rules that count from it. */
  readonly lastCompleted?: ReadonlyMap<string, Date>;
  /**
   * Whether a finer-grained planning (a day planned inside a week view, a
   * daily habit inside a month view) should surface at all.
   *
   * Samuel, 2026-09-11: "todas las acciones planificadas en los días se
   * están mostrando en sus periodos superiores y eso no debería ser así, al
   * menos no de forma predeterminada." Defaults to `false` — every existing
   * caller that doesn't pass this explicitly gets the new, narrower default
   * rather than silently keeping the old always-roll-up behaviour, which is
   * the bug being fixed here, not a feature to preserve opt-out-only.
   */
  readonly includeSubPeriods?: boolean;
}

@Injectable()
export class OccurrencesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly time: WorkspaceTimeService,
  ) {}

  /**
   * Everything owed inside a view.
   *
   * Two independent tests decide what appears, each doing its own job: whether
   * the block overlaps the stretch being viewed, and whether it was placed at a
   * scale comparable to this view's. The second is what keeps a task spanning
   * all of August out of each of August's thirty-one day views — without
   * needing to know that it is a task.
   */
  async inView(query: ViewQuery): Promise<readonly OccurrenceRef[]> {
    const now = query.now ?? new Date();
    const viewSystem = query.system ?? gregorian.id;

    const scale = this.time.registry_().scale(viewSystem, query.scale);
    if (!scale) return [];

    const { start, end } = query.range;
    if (!end) return [];

    // Anything whose span touches the window. The scale comparison happens in
    // memory, since it is a property of the scale rather than of a row.
    //
    // Two separate branches, not one `from < end AND to > start` applied to
    // every row alike — that single-branch version is nau#161: `to` bounds
    // only the FIRST occurrence's own span (the schema's own comment on
    // `recurrenceUntil` says so explicitly — "a habit placed on one day can
    // recur for a year"), so treating it as the recurring row's lifetime
    // excluded a `FREQ=DAILY` habit from any view once the calendar moved
    // past its original creation-week `to`, regardless of the rule having
    // no end. Confirmed live (2026-09-07): a habit created 2026-09-01 with
    // `to: 2026-09-01T22:00` and no `recurrenceUntil` returned zero rows
    // for `date=2026-09-07`, though `FREQ=DAILY` plainly still applies.
    //
    // A recurring row's real lifetime is bounded by `recurrenceUntil`
    // instead (null = repeats indefinitely, matching the schema's own
    // doc), so it only needs `from < end` (the rule can't have started
    // after the view) and, when set, `recurrenceUntil > start` (the rule
    // hadn't already ended before the view began) — `to` plays no part in
    // whether a recurring row is even fetched.
    const plannings = await this.prisma.planning.findMany({
      where: {
        block: { workspaceId: query.workspaceId, deletedAt: null },
        OR: [
          { recurrence: null, from: { lt: end }, to: { gt: start } },
          {
            recurrence: { not: null },
            from: { lt: end },
            OR: [{ recurrenceUntil: null }, { recurrenceUntil: { gt: start } }],
          },
        ],
      },
      include: { overrides: true },
    });

    const hidden = new Set(query.hiddenSystems ?? []);
    const includeSubPeriods = query.includeSubPeriods ?? false;
    const contexts = new Map<SystemId, ResolveContext>();
    const out: OccurrenceRef[] = [];

    for (const planning of plannings) {
      if (hidden.has(planning.system)) continue;

      const span: Interval = { start: planning.from, end: planning.to };
      const recurring = Boolean(planning.recurrence);

      let ctx = contexts.get(planning.system);
      if (!ctx) {
        ctx = await this.time.resolveContext(query.workspaceId, planning.system, start);
        contexts.set(planning.system, ctx);
      }

      // A block planned at a finer scale than the one being viewed (a day
      // inside a week view, a daily habit inside a month view) — the
      // condition `includeSubPeriods` gates. `undefined` (an unregistered
      // scale, cross-system) is never finer by this test, which is the safe
      // default: never hide something this check cannot actually evaluate.
      const ownScale = this.time.registry_().scale(planning.system, planning.scale);
      const isFinerThanView = ownScale != null && ownScale.typicalMs < scale.typicalMs;

      if (!recurring) {
        // A one-off is shown where it was placed — Time's own rule for
        // "does this belong in a view of this size" is `visibleIn`'s size
        // test, but that test alone is what let a single day's action
        // surface inside every week/month/quarter/year view it happened to
        // overlap (nau, Samuel 2026-09-11) — a day is always "comparable
        // enough" to a week under `SCALE_TOLERANCE`. Its OWN scale is the
        // fact that actually answers "does this belong to a week view, or
        // only to a day view" — `visibleIn`'s size test still applies on
        // top, so a genuinely long-running one-off (planned at 'week'
        // scale) is still excluded from a 'month' view it doesn't fit
        // inside comfortably, exactly as before.
        if (!visibleIn(span, query.range, scale.typicalMs)) continue;
        if (isFinerThanView && !includeSubPeriods) continue;

        const [occurrence] = this.singleOccurrence(planning);
        if (!occurrence) continue;
        out.push(
          this.toRef(planning, occurrence, now, query.lastCompleted?.get(planning.blockId), 1),
        );
        continue;
      }

      // Recurring — governed by its rule rather than by a span, so the size
      // test above never applied to it (unchanged). What's new: collapsing
      // to one representative row + a count when the rule's own scale is
      // finer than the view and sub-periods are hidden — Samuel: "prefiero
      // ... solo mostrarlo una vez con un conteo de ocurrencias en ese
      // periodo... para no perder la utilidad de poder verlas."
      const occurrences = this.expand(
        planning,
        query.range,
        ctx,
        query.lastCompleted?.get(planning.blockId),
      );
      if (occurrences.length === 0) continue;

      if (isFinerThanView && !includeSubPeriods) {
        // The first occurrence in the range stands in for all of them — same
        // "earliest wins" convention `out.sort` below already applies to
        // every other row, so a collapsed habit sorts exactly where its
        // first occurrence would have.
        out.push(
          this.toRef(
            planning,
            occurrences[0]!,
            now,
            query.lastCompleted?.get(planning.blockId),
            occurrences.length,
          ),
        );
        continue;
      }

      for (const occurrence of occurrences) {
        out.push(
          this.toRef(planning, occurrence, now, query.lastCompleted?.get(planning.blockId), 1),
        );
      }
    }

    return out.sort((a, b) => a.effectiveAt.getTime() - b.effectiveAt.getTime());
  }

  /** One `OccurrenceRef` from a planning row and one of its resolved occurrences. */
  private toRef(
    planning: {
      blockId: string;
      system: string;
      scale: string;
      from: Date;
      to: Date;
      recurrence: string | null;
      recurrenceTimezone: string | null;
      recurrenceMode: string;
      anchor: Date;
    },
    occurrence: Occurrence,
    now: Date,
    lastCompletedAt: Date | undefined,
    occurrenceCount: number,
  ): OccurrenceRef {
    return {
      blockId: planning.blockId,
      occurrenceAt: occurrence.at,
      effectiveAt: occurrence.effectiveAt,
      moved: occurrence.moved,
      projected: occurrence.projected,
      system: planning.system,
      scale: planning.scale,
      from: planning.from,
      to: planning.to,
      recurring: Boolean(planning.recurrence),
      occurrenceCount,
      overdue:
        planning.recurrenceMode === 'AFTER_COMPLETION' && planning.recurrence
          ? gregorianOverdueRatio(
              {
                system: planning.system,
                expression: planning.recurrence,
                timezone: planning.recurrenceTimezone,
              },
              occurrence.effectiveAt,
              now,
              lastCompletedAt ?? planning.anchor,
            )
          : 0,
    };
  }

  /**
   * The single occurrence a specific block owes right now — the missing
   * piece `references/review-aggregate.service.ts`'s `complete()` needed
   * (nau, 2026-09-16 — found live, Playwright): completing a recurring
   * block requires recording the event against the EXACT `occurrenceAt` the
   * rule predicts for the period containing `now`, per
   * `AgendaService.setCompletion`'s own `completionKey` (`blockId@ISO
   * instant`, exact match required) — `new Date()` almost never lands on
   * that instant, so a caller with no access to a resolved occurrence could
   * write a real event that no read path (`historyFor`'s own
   * `completionKey` lookup) would ever recognize as completing anything.
   * `inView` (above) solves the same problem for a whole view's worth of
   * blocks at once; this is the one-block version, so a caller that only
   * has a single `blockId` doesn't pay for resolving the entire workspace
   * just to find its own row in the result.
   *
   * `scale: 'day'` — the aggregate (today's only real caller) is planned at
   * day scale; a future caller planned at a coarser scale would need this
   * parameterized, not assumed, so revisit if one shows up.
   */
  async occurrenceAtNow(blockId: string, workspaceId: string, now = new Date()): Promise<Date | null> {
    const planning = await this.prisma.planning.findFirst({
      where: { blockId, block: { workspaceId, deletedAt: null } },
      include: { overrides: true },
    });
    if (!planning) return null;

    const ctx = await this.time.resolveContext(workspaceId, planning.system, now);
    const system = this.time.registry_().find(planning.system);
    if (!system) return null;

    if (!planning.recurrence) {
      const [occurrence] = this.singleOccurrence(planning);
      return occurrence?.at ?? null;
    }

    const todayPeriod = system.periodAt('day', now, ctx);
    if (!todayPeriod) return null;

    const occurrences = this.expand(planning, todayPeriod.interval, ctx, undefined);
    return occurrences[0]?.at ?? null;
  }

  /**
   * The one occurrence of a block that does not repeat.
   *
   * Overrides apply here exactly as they do to a rule. Skipping a one-off is a
   * decision like any other, and reading `anchor` straight would make a skipped
   * item reappear for ever and a moved one draw on the date it was moved from.
   */
  private singleOccurrence(planning: {
    anchor: Date;
    overrides: { occurrenceAt: Date; kind: string; movedTo: Date | null }[];
  }): readonly Occurrence[] {
    const override = planning.overrides.find(
      (o) => o.occurrenceAt.getTime() === planning.anchor.getTime(),
    );

    if (override?.kind === 'SKIPPED') return [];

    const movedTo = override?.kind === 'MOVED' ? override.movedTo : null;

    return [
      {
        at: planning.anchor,
        effectiveAt: movedTo ?? planning.anchor,
        moved: Boolean(movedTo),
        projected: false,
      },
    ];
  }

  private expand(
    planning: {
      system: string;
      anchor: Date;
      recurrence: string | null;
      recurrenceTimezone: string | null;
      recurrenceMode: string;
      recurrenceUntil: Date | null;
      overrides: { occurrenceAt: Date; kind: string; movedTo: Date | null }[];
    },
    range: Interval,
    ctx: ResolveContext,
    lastCompletedAt: Date | undefined,
  ): readonly Occurrence[] {
    const system = this.time.registry_().find(planning.system);
    if (!system || !planning.recurrence) return [];

    return system.occurrences(
      {
        system: planning.system,
        expression: planning.recurrence,
        timezone: planning.recurrenceTimezone,
      },
      range,
      {
        ...ctx,
        startAt: planning.anchor,
        overrides: planning.overrides.map((o) => ({
          occurrenceAt: o.occurrenceAt,
          kind: o.kind as 'SKIPPED' | 'MOVED',
          movedTo: o.movedTo,
        })),
        ...(lastCompletedAt ? { lastCompletedAt } : {}),
        ...(planning.recurrenceUntil ? { endAt: planning.recurrenceUntil } : {}),
        mode: planning.recurrenceMode,
      } as never,
    );
  }
}
