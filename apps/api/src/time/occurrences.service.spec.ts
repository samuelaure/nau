import { Test, TestingModule } from '@nestjs/testing';
import { OccurrencesService } from './occurrences.service';
import { PrismaService } from '../prisma/prisma.service';
import { WorkspaceTimeService } from './workspace-time.service';
import { SystemRegistry, gregorian } from '@nau/time';

jest.mock('@prisma/client', () => ({
  PrismaClient: jest.fn().mockImplementation(() => ({})),
  Prisma: {},
}));

/**
 * Samuel, 2026-09-11: "todas las acciones planificadas en los días se están
 * mostrando en sus periodos superiores y eso no debería ser así, al menos no
 * de forma predeterminada." — `inView`'s own size test (`visibleIn`) never
 * distinguished "this block's span happens to fit inside the view" from
 * "this block was actually planned at the view's own scale", which is what
 * let a day's action surface in every week/month/quarter/year view it
 * overlapped. These tests are the one place that distinction (and the
 * companion habit-collapsing behaviour) is exercised directly against the
 * real `visibleIn`/`expand` logic — `agenda.service.spec.ts` mocks `inView`
 * away entirely, so it could never have caught this.
 */

const WEEK_RANGE = { start: new Date('2026-08-17T00:00:00.000Z'), end: new Date('2026-08-24T00:00:00.000Z') };

const dayPlanning = (over: {
  id: string;
  from?: string;
  to?: string;
  recurrence?: string | null;
}) => ({
  id: `pl-${over.id}`,
  blockId: over.id,
  system: 'gregorian',
  scale: 'day',
  anchor: new Date(over.from ?? '2026-08-18T00:00:00.000Z'),
  from: new Date(over.from ?? '2026-08-18T00:00:00.000Z'),
  to: new Date(over.to ?? '2026-08-19T00:00:00.000Z'),
  recurrence: over.recurrence ?? null,
  recurrenceTimezone: null,
  recurrenceUntil: null,
  recurrenceMode: 'FIXED',
  overrides: [],
});

const weekPlanning = (over: { id: string; from?: string; to?: string }) => ({
  id: `pl-${over.id}`,
  blockId: over.id,
  system: 'gregorian',
  scale: 'week',
  anchor: new Date(over.from ?? '2026-08-17T00:00:00.000Z'),
  from: new Date(over.from ?? '2026-08-17T00:00:00.000Z'),
  to: new Date(over.to ?? '2026-08-24T00:00:00.000Z'),
  recurrence: null,
  recurrenceTimezone: null,
  recurrenceUntil: null,
  recurrenceMode: 'FIXED',
  overrides: [],
});

describe('OccurrencesService.inView — sub-period rollup', () => {
  let service: OccurrencesService;
  let planningFindMany: jest.Mock;

  beforeEach(async () => {
    planningFindMany = jest.fn().mockResolvedValue([]);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OccurrencesService,
        {
          provide: PrismaService,
          useValue: { planning: { findMany: planningFindMany } },
        },
        {
          // Real SystemRegistry/gregorian, same reasoning agenda.service.spec.ts
          // already documents: `inView` resolves scale.typicalMs through the
          // registry, so a hand-rolled stub would have to reimplement it anyway.
          provide: WorkspaceTimeService,
          useValue: {
            resolveContext: jest.fn().mockResolvedValue({ timezone: 'UTC', config: { firstDayOfWeek: 1 } }),
            registry_: () => new SystemRegistry([gregorian]),
          },
        },
      ],
    }).compile();

    service = module.get(OccurrencesService);
  });

  it('excludes a day-scale one-off from a week view by default (includeSubPeriods unset)', async () => {
    planningFindMany.mockResolvedValue([dayPlanning({ id: 'day-action' })]);

    const result = await service.inView({ workspaceId: 'ws-1', range: WEEK_RANGE, scale: 'week' });

    expect(result).toHaveLength(0);
  });

  it('includes it once includeSubPeriods is true, carrying its own day scale', async () => {
    planningFindMany.mockResolvedValue([dayPlanning({ id: 'day-action' })]);

    const result = await service.inView({
      workspaceId: 'ws-1',
      range: WEEK_RANGE,
      scale: 'week',
      includeSubPeriods: true,
    });

    expect(result).toHaveLength(1);
    expect(result[0]!.scale).toBe('day');
    expect(result[0]!.occurrenceCount).toBe(1);
  });

  it('still shows a week-scale item in a week view by default — this is not "hide everything"', async () => {
    planningFindMany.mockResolvedValue([weekPlanning({ id: 'week-action' })]);

    const result = await service.inView({ workspaceId: 'ws-1', range: WEEK_RANGE, scale: 'week' });

    expect(result).toHaveLength(1);
    expect(result[0]!.blockId).toBe('week-action');
  });

  it('a week-scale item is still excluded from a day view by visibleIn\'s own size test — unrelated to, and unchanged by, this feature', async () => {
    const dayRange = { start: new Date('2026-08-18T00:00:00.000Z'), end: new Date('2026-08-19T00:00:00.000Z') };
    planningFindMany.mockResolvedValue([weekPlanning({ id: 'week-action' })]);

    const result = await service.inView({ workspaceId: 'ws-1', range: dayRange, scale: 'day' });

    // A week-long span was never "comparable" to a day-sized view even
    // before this change — comparableToScale's own tolerance runs one
    // direction only (up to 1.5x the view's typicalMs). This rule's own
    // `isFinerThanView` check is never what excludes this case (a week is
    // coarser than a day, not finer), confirmed by the fact that the
    // exclusion holds with includeSubPeriods left at its default either way.
    expect(result).toHaveLength(0);
  });

  it('collapses a daily habit viewed as a week into one row with the real occurrence count', async () => {
    // Mon..Sun, RRULE-style daily — 7 real occurrences inside WEEK_RANGE.
    planningFindMany.mockResolvedValue([
      dayPlanning({ id: 'daily-habit', from: '2026-08-17T09:00:00.000Z', recurrence: 'FREQ=DAILY' }),
    ]);

    const result = await service.inView({ workspaceId: 'ws-1', range: WEEK_RANGE, scale: 'week' });

    expect(result).toHaveLength(1);
    expect(result[0]!.blockId).toBe('daily-habit');
    expect(result[0]!.occurrenceCount).toBe(7);
    // The collapsed row stands in for the EARLIEST occurrence — same
    // "earliest wins" convention the final sort already applies elsewhere.
    expect(result[0]!.occurrenceAt.toISOString()).toBe('2026-08-17T09:00:00.000Z');
  });

  it('expands every occurrence of that same habit once includeSubPeriods is true, each with occurrenceCount 1', async () => {
    planningFindMany.mockResolvedValue([
      dayPlanning({ id: 'daily-habit', from: '2026-08-17T09:00:00.000Z', recurrence: 'FREQ=DAILY' }),
    ]);

    const result = await service.inView({
      workspaceId: 'ws-1',
      range: WEEK_RANGE,
      scale: 'week',
      includeSubPeriods: true,
    });

    expect(result).toHaveLength(7);
    expect(result.every((r) => r.occurrenceCount === 1)).toBe(true);
  });

  it('never collapses a habit viewed at its own scale — a daily habit in a day view is one real occurrence, not a rollup', async () => {
    const dayRange = { start: new Date('2026-08-18T00:00:00.000Z'), end: new Date('2026-08-19T00:00:00.000Z') };
    planningFindMany.mockResolvedValue([
      dayPlanning({ id: 'daily-habit', from: '2026-08-17T09:00:00.000Z', recurrence: 'FREQ=DAILY' }),
    ]);

    const result = await service.inView({ workspaceId: 'ws-1', range: dayRange, scale: 'day' });

    expect(result).toHaveLength(1);
    expect(result[0]!.occurrenceCount).toBe(1);
  });
});

/**
 * nau#161: the DB query's own `where` clause is what excluded a recurring
 * planning whose `to` (the FIRST occurrence's own span, per the schema's
 * own comment on `recurrenceUntil`) predates the view — regardless of the
 * rule having no end. The tests above all mock `planningFindMany` to
 * RETURN whatever the fixture wants, which proves `expand`/collapsing work
 * correctly once a row reaches them, but can never catch a row that Prisma
 * never returns in the first place. These assert on the query Prisma
 * actually receives instead.
 */
describe('OccurrencesService.inView — the DB query itself (nau#161)', () => {
  let service: OccurrencesService;
  let planningFindMany: jest.Mock;

  beforeEach(async () => {
    planningFindMany = jest.fn().mockResolvedValue([]);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OccurrencesService,
        { provide: PrismaService, useValue: { planning: { findMany: planningFindMany } } },
        {
          provide: WorkspaceTimeService,
          useValue: {
            resolveContext: jest.fn().mockResolvedValue({ timezone: 'UTC', config: { firstDayOfWeek: 1 } }),
            registry_: () => new SystemRegistry([gregorian]),
          },
        },
      ],
    }).compile();

    service = module.get(OccurrencesService);
  });

  const DAY_RANGE = { start: new Date('2026-09-07T00:00:00.000Z'), end: new Date('2026-09-08T00:00:00.000Z') };

  it('a recurring row is never filtered by its own `to` — only `from` and, when set, `recurrenceUntil`', async () => {
    await service.inView({ workspaceId: 'ws-1', range: DAY_RANGE, scale: 'day' });

    const where = planningFindMany.mock.calls[0]![0].where;
    // Regression shape: a single `{ from: {lt}, to: {gt} }` applied to
    // every row alike is exactly what nau#161 was — asserting the query
    // has a distinct branch for recurring rows, rather than asserting a
    // resulting row count, is what actually pins the fix in place; a
    // future edit that collapsed the two branches back into one would
    // fail this even if it happened to still return the right rows for
    // every case these fixtures cover.
    const recurringBranch = where.OR.find((clause: Record<string, unknown>) => clause.recurrence !== null);
    expect(recurringBranch).toMatchObject({
      recurrence: { not: null },
      from: { lt: DAY_RANGE.end },
      OR: [{ recurrenceUntil: null }, { recurrenceUntil: { gt: DAY_RANGE.start } }],
    });
    expect(recurringBranch.to).toBeUndefined();
  });

  it('a one-off row keeps the original from/to filter — only recurring rows changed', async () => {
    await service.inView({ workspaceId: 'ws-1', range: DAY_RANGE, scale: 'day' });

    const where = planningFindMany.mock.calls[0]![0].where;
    const oneOffBranch = where.OR.find((clause: Record<string, unknown>) => clause.recurrence === null);
    expect(oneOffBranch).toEqual({
      recurrence: null,
      from: { lt: DAY_RANGE.end },
      to: { gt: DAY_RANGE.start },
    });
  });

  it('fetches a recurring row whose own `to` predates the view but has no recurrenceUntil — the exact nau#161 scenario', async () => {
    // Mirrors the real dev-DB shape that surfaced this: a daily habit
    // created 2026-09-01, `to` pinned to that first day's own span, no
    // recurrenceUntil, viewed a week later.
    planningFindMany.mockResolvedValue([
      dayPlanning({
        id: 'old-habit',
        from: '2026-08-31T22:00:00.000Z',
        to: '2026-09-01T22:00:00.000Z',
        recurrence: 'FREQ=DAILY',
      }),
    ]);

    const result = await service.inView({ workspaceId: 'ws-1', range: DAY_RANGE, scale: 'day' });

    // Reaching `expand` at all is the fix — DAY_RANGE (Sept 7) is well past
    // `to` (Sept 1), which is exactly the condition the old single-branch
    // filter excluded on.
    expect(result).toHaveLength(1);
    expect(result[0]!.blockId).toBe('old-habit');
  });
});

describe('OccurrencesService.occurrenceAtNow', () => {
  let service: OccurrencesService;
  let planningFindFirst: jest.Mock;

  beforeEach(async () => {
    planningFindFirst = jest.fn().mockResolvedValue(null);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OccurrencesService,
        { provide: PrismaService, useValue: { planning: { findFirst: planningFindFirst } } },
        {
          provide: WorkspaceTimeService,
          useValue: {
            resolveContext: jest.fn().mockResolvedValue({ timezone: 'UTC', config: { firstDayOfWeek: 1 } }),
            registry_: () => new SystemRegistry([gregorian]),
          },
        },
      ],
    }).compile();

    service = module.get(OccurrencesService);
  });

  it('returns null when the block has no Planning at all', async () => {
    const result = await service.occurrenceAtNow('b1', 'ws-1', new Date('2026-09-16T12:00:00.000Z'));
    expect(result).toBeNull();
  });

  it('resolves the day\'s own occurrence for a recurring block — the real bug found live: `new Date()` never matched the completionKey a recurring plan actually predicts', async () => {
    planningFindFirst.mockResolvedValue(
      dayPlanning({ id: 'habit-1', from: '2026-09-10T00:00:00.000Z', recurrence: 'FREQ=DAILY' }),
    );

    const now = new Date('2026-09-16T14:00:00.000Z');
    const result = await service.occurrenceAtNow('habit-1', 'ws-1', now);

    // The occurrence for the day CONTAINING `now` — 2026-09-16, at the
    // recurring rule's own anchor time (midnight UTC, from the fixture's
    // `from`), never the wall-clock instant `now` itself.
    expect(result).not.toBeNull();
    expect(result!.toISOString().slice(0, 10)).toBe('2026-09-16');
  });

  it('resolves the single anchor for a one-off (non-recurring) block, regardless of `now`', async () => {
    planningFindFirst.mockResolvedValue(dayPlanning({ id: 'action-1', from: '2026-09-07T09:00:00.000Z', recurrence: null }));

    const result = await service.occurrenceAtNow('action-1', 'ws-1', new Date('2026-09-16T14:00:00.000Z'));
    expect(result?.toISOString()).toBe('2026-09-07T09:00:00.000Z');
  });

  it('scopes the Planning lookup to the given block and workspace, excluding a deleted block', async () => {
    await service.occurrenceAtNow('b1', 'ws-1', new Date('2026-09-16T12:00:00.000Z'));
    expect(planningFindFirst).toHaveBeenCalledWith({
      where: { blockId: 'b1', block: { workspaceId: 'ws-1', deletedAt: null } },
      include: { overrides: true },
    });
  });
});
