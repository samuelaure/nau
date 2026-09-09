import { ReviewAggregateService } from './review-aggregate.service';
import type { ScopedPrismaService } from '../core/tenancy/scoped-prisma.service';
import type { SubstrateService } from '../core/substrate/substrate.service';
import type { EventsService } from '../core/substrate/events/events.service';
import type { PlanningService } from '../time/planning.service';
import type { OccurrencesService } from '../time/occurrences.service';
import type { ReferencesService } from './references.service';

const spec = { text: 'Revisar referencias', recurrence: 'FREQ=DAILY' };

describe('ReviewAggregateService.ensureAggregate', () => {
  let findFirst: jest.Mock;
  let create: jest.Mock;
  let upsertPlanning: jest.Mock;
  let forUser: jest.Mock;
  let service: ReviewAggregateService;

  beforeEach(() => {
    findFirst = jest.fn().mockResolvedValue(null);
    forUser = jest.fn().mockResolvedValue({ block: { findFirst } });
    create = jest.fn().mockResolvedValue({ id: 'agg-1', type: 'actions.item' });
    upsertPlanning = jest.fn().mockResolvedValue({});

    const scoped = { forUser } as unknown as ScopedPrismaService;
    const substrate = { create } as unknown as SubstrateService;
    const events = {} as unknown as EventsService;
    const planning = { upsert: upsertPlanning } as unknown as PlanningService;
    service = new ReviewAggregateService(
      scoped,
      substrate,
      events,
      planning,
      {} as unknown as OccurrencesService,
      {} as unknown as ReferencesService,
    );
  });

  it('returns the existing aggregate without creating a second one', async () => {
    findFirst.mockResolvedValue({ id: 'existing-agg' });
    const result = await service.ensureAggregate('u-1', 'ws-1', spec);
    expect(result).toEqual({ id: 'existing-agg' });
    expect(create).not.toHaveBeenCalled();
  });

  it('finds the existing aggregate by its stable source/sourceRef, never a second table', async () => {
    await service.ensureAggregate('u-1', 'ws-1', spec);
    expect(findFirst).toHaveBeenCalledWith({
      where: { type: 'actions.item', source: 'references', sourceRef: 'review-aggregate', deletedAt: null },
    });
  });

  it('creates an actions.item stamped with source/sourceRef when none exists', async () => {
    await service.ensureAggregate('u-1', 'ws-1', spec);
    expect(create).toHaveBeenCalledWith(
      expect.anything(), // the scoped client — its exact shape isn't this test's concern
      expect.objectContaining({
        kind: 'actions.item',
        properties: expect.objectContaining({ text: 'Revisar referencias', status: 'todo' }),
        userId: 'u-1',
        source: 'references',
        sourceRef: 'review-aggregate',
      }),
    );
  });

  it('plans the new aggregate with the recurrence References supplied, never inventing one', async () => {
    await service.ensureAggregate('u-1', 'ws-1', spec);
    expect(upsertPlanning).toHaveBeenCalledWith(
      'u-1',
      expect.objectContaining({ blockId: 'agg-1', recurrence: 'FREQ=DAILY' }),
    );
  });
});

describe('ReviewAggregateService.complete', () => {
  let findFirst: jest.Mock;
  let createEvent: jest.Mock;
  let occurrenceAtNow: jest.Mock;
  let forUser: jest.Mock;
  let service: ReviewAggregateService;

  beforeEach(() => {
    findFirst = jest.fn();
    forUser = jest.fn().mockResolvedValue({ block: { findFirst } });
    createEvent = jest.fn().mockResolvedValue({});
    occurrenceAtNow = jest.fn().mockResolvedValue(new Date('2026-09-16T08:00:00.000Z'));

    const scoped = { forUser } as unknown as ScopedPrismaService;
    const events = { create: createEvent } as unknown as EventsService;
    const occurrences = { occurrenceAtNow } as unknown as OccurrencesService;
    service = new ReviewAggregateService(
      scoped,
      {} as unknown as SubstrateService,
      events,
      {} as unknown as PlanningService,
      occurrences,
      {} as unknown as ReferencesService,
    );
  });

  it('throws when no aggregate exists yet for this workspace', async () => {
    findFirst.mockResolvedValue(null);
    await expect(service.complete('u-1', 'ws-1')).rejects.toThrow(
      'No review aggregate exists for this workspace yet',
    );
  });

  it('records occurrence.completed against the REAL resolved occurrence instant, not the wall-clock moment of the call — the bug found live 2026-09-16', async () => {
    findFirst.mockResolvedValue({ id: 'agg-1' });
    await service.complete('u-1', 'ws-1');
    expect(occurrenceAtNow).toHaveBeenCalledWith('agg-1', 'ws-1');
    expect(createEvent).toHaveBeenCalledWith('u-1', 'agg-1', 'occurrence.completed', {
      occurrenceAt: '2026-09-16T08:00:00.000Z',
    });
  });

  it('falls back to the wall-clock instant if Time could not resolve an occurrence — never throws, still records something', async () => {
    findFirst.mockResolvedValue({ id: 'agg-1' });
    occurrenceAtNow.mockResolvedValue(null);
    await service.complete('u-1', 'ws-1');
    expect(createEvent).toHaveBeenCalledWith(
      'u-1',
      'agg-1',
      'occurrence.completed',
      expect.objectContaining({ occurrenceAt: expect.any(String) }),
    );
  });
});

const note = (properties: Record<string, unknown> = {}) => ({
  id: 'note-1',
  type: 'references.note',
  properties: { title: 'Artículo interesante', content: 'contenido', reviewActionItemId: null, ...properties },
});

describe('ReviewAggregateService.elevateNote', () => {
  let findOne: jest.Mock;
  let create: jest.Mock;
  let update: jest.Mock;
  let upsertPlanning: jest.Mock;
  let service: ReviewAggregateService;

  beforeEach(() => {
    findOne = jest.fn().mockResolvedValue(note());
    create = jest.fn().mockResolvedValue({ id: 'satellite-1' });
    update = jest.fn().mockResolvedValue({});
    upsertPlanning = jest.fn().mockResolvedValue({});

    const scoped = { forUser: jest.fn().mockResolvedValue({}) } as unknown as ScopedPrismaService;
    const substrate = { findOne, create, update } as unknown as SubstrateService;
    const planning = { upsert: upsertPlanning } as unknown as PlanningService;
    service = new ReviewAggregateService(
      scoped,
      substrate,
      {} as unknown as EventsService,
      planning,
      {} as unknown as OccurrencesService,
      {} as unknown as ReferencesService,
    );
  });

  it('creates a satellite actions.item, titled from the note, when the note has none yet', async () => {
    await service.elevateNote('u-1', 'ws-1', 'note-1', { anchor: new Date('2026-09-20') });
    expect(create).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        kind: 'actions.item',
        properties: expect.objectContaining({ text: 'Artículo interesante' }),
        source: 'references',
        sourceRef: 'elevated-review:note-1',
      }),
    );
  });

  it('reuses the existing satellite item instead of creating a second one when already elevated', async () => {
    findOne.mockResolvedValue(note({ reviewActionItemId: 'satellite-1' }));
    await service.elevateNote('u-1', 'ws-1', 'note-1', { anchor: new Date('2026-09-20') });
    expect(create).not.toHaveBeenCalled();
  });

  it('plans the satellite item with the supplied anchor/recurrence', async () => {
    await service.elevateNote('u-1', 'ws-1', 'note-1', { anchor: new Date('2026-09-20'), recurrence: 'FREQ=WEEKLY' });
    expect(upsertPlanning).toHaveBeenCalledWith(
      'u-1',
      expect.objectContaining({ blockId: 'satellite-1', recurrence: 'FREQ=WEEKLY' }),
    );
  });

  it('writes reviewActionItemId back onto the note', async () => {
    await service.elevateNote('u-1', 'ws-1', 'note-1', { anchor: new Date('2026-09-20') });
    expect(update).toHaveBeenCalledWith(
      expect.anything(),
      'note-1',
      expect.objectContaining({ properties: expect.objectContaining({ reviewActionItemId: 'satellite-1' }) }),
    );
  });

  it('re-planning an already-elevated note still upserts — a second elevate call is how a plan change applies', async () => {
    findOne.mockResolvedValue(note({ reviewActionItemId: 'satellite-1' }));
    await service.elevateNote('u-1', 'ws-1', 'note-1', { anchor: new Date('2026-09-21'), recurrence: 'FREQ=DAILY' });
    expect(upsertPlanning).toHaveBeenCalledWith(
      'u-1',
      expect.objectContaining({ blockId: 'satellite-1', recurrence: 'FREQ=DAILY' }),
    );
  });

  it('falls back to "Sin título" when the note has neither title nor content', async () => {
    findOne.mockResolvedValue(note({ title: null, content: '' }));
    await service.elevateNote('u-1', 'ws-1', 'note-1', { anchor: new Date('2026-09-20') });
    expect(create).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ properties: expect.objectContaining({ text: 'Sin título' }) }),
    );
  });
});

describe('ReviewAggregateService.onOccurrenceCompleted', () => {
  let findFirst: jest.Mock;
  let createEvent: jest.Mock;
  let hasPendingReviewAggregate: jest.Mock;
  let forUser: jest.Mock;
  let service: ReviewAggregateService;

  const payload = {
    userId: 'u-1',
    workspaceId: 'ws-1',
    blockId: 'note-1',
    blockType: 'references.note',
    done: true,
  };

  beforeEach(() => {
    findFirst = jest.fn().mockResolvedValue({ id: 'agg-1' });
    forUser = jest.fn().mockResolvedValue({ block: { findFirst } });
    createEvent = jest.fn().mockResolvedValue({});
    hasPendingReviewAggregate = jest.fn().mockResolvedValue(false);

    const scoped = { forUser } as unknown as ScopedPrismaService;
    const events = { create: createEvent } as unknown as EventsService;
    const occurrences = { occurrenceAtNow: jest.fn().mockResolvedValue(new Date()) } as unknown as OccurrencesService;
    const references = { hasPendingReviewAggregate } as unknown as ReferencesService;
    service = new ReviewAggregateService(
      scoped,
      {} as unknown as SubstrateService,
      events,
      {} as unknown as PlanningService,
      occurrences,
      references,
    );
  });

  it('ignores a completion of a non-references.note block — an actions.item completing is not this class\'s concern', async () => {
    await service.onOccurrenceCompleted({ ...payload, blockType: 'actions.item' });
    expect(hasPendingReviewAggregate).not.toHaveBeenCalled();
  });

  it('ignores un-completing a note (done: false) — un-completing can only make the aggregate MORE overdue, never resolve it', async () => {
    await service.onOccurrenceCompleted({ ...payload, done: false });
    expect(hasPendingReviewAggregate).not.toHaveBeenCalled();
  });

  it('does nothing when other notes are still pending — the aggregate stays open', async () => {
    hasPendingReviewAggregate.mockResolvedValue(true);
    await service.onOccurrenceCompleted(payload);
    expect(createEvent).not.toHaveBeenCalled();
  });

  it('auto-completes the aggregate once nothing else is pending', async () => {
    hasPendingReviewAggregate.mockResolvedValue(false);
    await service.onOccurrenceCompleted(payload);
    expect(createEvent).toHaveBeenCalledWith(
      'u-1',
      'agg-1',
      'occurrence.completed',
      expect.objectContaining({ occurrenceAt: expect.any(String) }),
    );
  });

  it('does nothing when nothing is pending but no aggregate was ever created — never 404s trying to complete one that doesn\'t exist', async () => {
    findFirst.mockResolvedValue(null);
    await service.onOccurrenceCompleted(payload);
    expect(createEvent).not.toHaveBeenCalled();
  });

  it('swallows its own errors rather than throwing — this runs after the person\'s own completion already succeeded and returned', async () => {
    hasPendingReviewAggregate.mockRejectedValue(new Error('boom'));
    await expect(service.onOccurrenceCompleted(payload)).resolves.toBeUndefined();
  });
});

describe('ReviewAggregateService.unelevateNote', () => {
  let findOne: jest.Mock;
  let update: jest.Mock;
  let service: ReviewAggregateService;

  beforeEach(() => {
    findOne = jest.fn();
    update = jest.fn().mockResolvedValue({});
    const scoped = { forUser: jest.fn().mockResolvedValue({}) } as unknown as ScopedPrismaService;
    const substrate = { findOne, update } as unknown as SubstrateService;
    service = new ReviewAggregateService(
      scoped,
      substrate,
      {} as unknown as EventsService,
      {} as unknown as PlanningService,
      {} as unknown as OccurrencesService,
      {} as unknown as ReferencesService,
    );
  });

  it('refuses a note that is not elevated', async () => {
    findOne.mockResolvedValue(note());
    await expect(service.unelevateNote('u-1', 'ws-1', 'note-1')).rejects.toThrow('This note is not elevated');
  });

  it('clears reviewActionItemId, leaving the satellite item and everything else untouched', async () => {
    findOne.mockResolvedValue(note({ reviewActionItemId: 'satellite-1' }));
    await service.unelevateNote('u-1', 'ws-1', 'note-1');
    expect(update).toHaveBeenCalledWith(
      expect.anything(),
      'note-1',
      expect.objectContaining({ properties: expect.objectContaining({ reviewActionItemId: null }) }),
    );
  });
});
