import { PlanningService } from './planning.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { ScopedPrismaService } from '../core/tenancy/scoped-prisma.service';
import type { BlockEventsService } from '../blocks/block-events.service';
import type { WorkspaceTimeService } from './workspace-time.service';

/**
 * `PlanningService` had no spec of its own before this file — added
 * alongside `removeByBlockId` (2026-09-18, the new method this file
 * actually covers) rather than retroactively backfilling every existing
 * method, which is out of this change's own scope.
 */
describe('PlanningService.removeByBlockId', () => {
  let findUnique: jest.Mock;
  let deleteMock: jest.Mock;
  let assertBlockAccess: jest.Mock;
  let service: PlanningService;

  beforeEach(() => {
    findUnique = jest.fn();
    deleteMock = jest.fn().mockResolvedValue({});
    assertBlockAccess = jest.fn().mockResolvedValue({});

    const prisma = { planning: { findUnique, delete: deleteMock } } as unknown as PrismaService;
    const tenancy = { assertBlockAccess } as unknown as ScopedPrismaService;
    service = new PlanningService(
      prisma,
      tenancy,
      {} as unknown as BlockEventsService,
      {} as unknown as WorkspaceTimeService,
    );
  });

  it('deletes the Planning row keyed by blockId — the "drag back to pendientes" gesture only ever has blockId, never the Planning row\'s own id', async () => {
    findUnique.mockResolvedValue({ id: 'planning-1', blockId: 'block-1' });
    await service.removeByBlockId('u-1', 'block-1');
    expect(findUnique).toHaveBeenCalledWith({ where: { blockId: 'block-1' } });
    expect(deleteMock).toHaveBeenCalledWith({ where: { id: 'planning-1' } });
  });

  it('checks tenancy access on the block before touching anything', async () => {
    findUnique.mockResolvedValue({ id: 'planning-1', blockId: 'block-1' });
    await service.removeByBlockId('u-1', 'block-1');
    expect(assertBlockAccess).toHaveBeenCalledWith('u-1', 'block-1');
  });

  it('is a silent no-op when the block already has no Planning — never a 404, matching upsert\'s own tolerance for "make sure this is unplanned" being called again', async () => {
    findUnique.mockResolvedValue(null);
    await expect(service.removeByBlockId('u-1', 'block-1')).resolves.toEqual({ success: true });
    expect(deleteMock).not.toHaveBeenCalled();
  });

  it('resolves {success: true}, never an empty/void body — real bug found live 2026-09-20: a void return serializes as an empty 200 body, which apiClient.delete\'s own response.json() throws on, showing a false error notification even though the delete itself succeeded', async () => {
    findUnique.mockResolvedValue({ id: 'planning-1', blockId: 'block-1' });
    await expect(service.removeByBlockId('u-1', 'block-1')).resolves.toEqual({ success: true });
  });
});
