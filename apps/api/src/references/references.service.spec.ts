import { ReferencesService } from './references.service';
import { Prisma } from '@prisma/client';
import type { ScopedPrismaService } from '../core/tenancy/scoped-prisma.service';
import type { SubstrateService } from '../core/substrate/substrate.service';

const noteBlock = (over: Record<string, unknown> = {}) => ({
  id: 'note-1',
  kind: 'references.note',
  properties: {
    text: 'llamar a la empresa de mudanzas',
    content: 'llamar a la empresa de mudanzas',
    suggestedType: 'action',
  },
  ...over,
});

describe('ReferencesService.orderIntoActions', () => {
  let findOne: jest.Mock;
  let mutateKind: jest.Mock;
  let forUser: jest.Mock;
  let service: ReferencesService;

  beforeEach(() => {
    findOne = jest.fn().mockResolvedValue(noteBlock());
    mutateKind = jest.fn().mockResolvedValue(
      noteBlock({ kind: 'actions.item', properties: { text: 'llamar a la empresa de mudanzas', status: 'todo', priority: null, deadline: null } }),
    );
    forUser = jest.fn().mockResolvedValue({});

    const scoped = { forUser } as unknown as ScopedPrismaService;
    const substrate = { findOne, mutateKind } as unknown as SubstrateService;
    service = new ReferencesService(scoped, substrate);
  });

  it('reads the existing note before deciding the new properties', async () => {
    await service.orderIntoActions('u-1', 'ws-1', { blockId: 'note-1', suggestedText: 'x' } as never);
    expect(findOne).toHaveBeenCalledWith({}, 'note-1');
  });

  it('mutates the block to actions.item, never creating a second one', async () => {
    await service.orderIntoActions('u-1', 'ws-1', { blockId: 'note-1' } as never);

    expect(mutateKind).toHaveBeenCalledWith(
      {},
      'note-1',
      'actions.item',
      expect.objectContaining({ status: 'todo' }),
    );
  });

  it('carries the note text through when the order supplies no correction', async () => {
    await service.orderIntoActions('u-1', 'ws-1', { blockId: 'note-1' } as never);

    const properties = mutateKind.mock.calls[0][3];
    expect(properties.text).toBe('llamar a la empresa de mudanzas');
  });

  it('applies a text correction from the order over the note', async () => {
    await service.orderIntoActions('u-1', 'ws-1', {
      blockId: 'note-1',
      text: 'texto corregido',
    } as never);

    const properties = mutateKind.mock.calls[0][3];
    expect(properties.text).toBe('texto corregido');
  });

  it('carries priority and deadline from the order', async () => {
    await service.orderIntoActions('u-1', 'ws-1', {
      blockId: 'note-1',
      priority: 'high',
      deadline: '2026-09-01T00:00:00.000Z',
    } as never);

    const properties = mutateKind.mock.calls[0][3];
    expect(properties.priority).toBe('high');
    expect(properties.deadline).toBe('2026-09-01T00:00:00.000Z');
  });
});

describe('ReferencesService.orderIntoReferences', () => {
  let findOne: jest.Mock;
  let update: jest.Mock;
  let forUser: jest.Mock;
  let service: ReferencesService;

  beforeEach(() => {
    findOne = jest.fn().mockResolvedValue(
      noteBlock({
        properties: {
          title: 'Ideas de vacaciones',
          content: 'Portugal en primavera',
          attachments: [],
          suggestedType: 'references.note',
        },
      }),
    );
    update = jest.fn().mockResolvedValue(noteBlock());
    forUser = jest.fn().mockResolvedValue({});

    const scoped = { forUser } as unknown as ScopedPrismaService;
    const substrate = { findOne, update } as unknown as SubstrateService;
    service = new ReferencesService(scoped, substrate);
  });

  it('reads the existing note before deciding the new properties', async () => {
    await service.orderIntoReferences('u-1', 'ws-1', { blockId: 'note-1' });
    expect(findOne).toHaveBeenCalledWith({}, 'note-1');
  });

  it('never mutates the kind — it is already references.note, per nau#111', async () => {
    await service.orderIntoReferences('u-1', 'ws-1', { blockId: 'note-1' });

    expect(update).toHaveBeenCalledWith(
      {},
      'note-1',
      expect.objectContaining({
        properties: expect.objectContaining({ suggestedType: null }),
      }),
    );
  });

  it('clears suggestedType while leaving title, content and attachments untouched', async () => {
    await service.orderIntoReferences('u-1', 'ws-1', { blockId: 'note-1' });

    const properties = update.mock.calls[0][2].properties;
    expect(properties.suggestedType).toBeNull();
    expect(properties.title).toBe('Ideas de vacaciones');
    expect(properties.content).toBe('Portugal en primavera');
  });
});

describe('ReferencesService.hasPendingReviewAggregate', () => {
  // Queries Block.count directly (same shape AgendaService.carriedInto
  // already uses for overdue one-offs) rather than delegating to a
  // caller-supplied isOverdue — nau#120's open question 3 is resolved now
  // that Planning/AgendaService are real (see this method's own comment).
  let count: jest.Mock;
  let forUser: jest.Mock;
  let service: ReferencesService;

  beforeEach(() => {
    count = jest.fn();
    forUser = jest.fn().mockResolvedValue({ block: { count } });
    const scoped = { forUser } as unknown as ScopedPrismaService;
    service = new ReferencesService(scoped, {} as unknown as SubstrateService);
  });

  it('is false when no simple active note is overdue', async () => {
    count.mockResolvedValue(0);
    expect(await service.hasPendingReviewAggregate('u-1', 'ws-1')).toBe(false);
  });

  it('is true when at least one simple active note is overdue', async () => {
    count.mockResolvedValue(1);
    expect(await service.hasPendingReviewAggregate('u-1', 'ws-1')).toBe(true);
  });

  it('queries only references.note, undeleted, not marked done, with an overdue one-off Planning', async () => {
    count.mockResolvedValue(0);
    await service.hasPendingReviewAggregate('u-1', 'ws-1');
    expect(count).toHaveBeenCalledWith({
      where: {
        type: 'references.note',
        deletedAt: null,
        OR: [
          { properties: { path: ['status'], equals: Prisma.AnyNull } },
          { properties: { path: ['status'], not: 'done' } },
        ],
        planning: { is: { recurrence: null, to: { lte: expect.any(Date) } } },
      },
    });
  });

  it('excludes a note already marked done — real bug found live 2026-09-16: without this, a reviewed note stayed "overdue" forever and the aggregate never auto-completed', async () => {
    // This is a documentation test for the WHERE shape above — the actual
    // exclusion happens in Postgres, not in this mocked `count`, so this
    // repeats the shape assertion with a comment pointing at why the OR
    // clause exists at all rather than re-deriving intent from the query
    // alone. See `hasPendingReviewAggregate`'s own doc comment for the full
    // live-verification story (a note with `properties.status: 'done'` kept
    // counting as pending with a naive `not: 'done'` clause alone, because
    // Postgres JSON `not` against an ABSENT key is not "not equal" the way
    // it is for a present value — the `equals: Prisma.AnyNull` branch is
    // what restores "never touched by setCompletion" as pending too).
    count.mockResolvedValue(0);
    await service.hasPendingReviewAggregate('u-1', 'ws-1');
    const where = count.mock.calls[0]![0].where;
    expect(where.OR).toContainEqual({ properties: { path: ['status'], not: 'done' } });
    expect(where.OR).toContainEqual({ properties: { path: ['status'], equals: Prisma.AnyNull } });
  });
});
