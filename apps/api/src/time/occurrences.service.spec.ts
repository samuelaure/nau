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
