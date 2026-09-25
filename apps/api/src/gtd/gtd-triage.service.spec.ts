import { Test, TestingModule } from '@nestjs/testing';
import { GtdTriageService } from './gtd-triage.service';
import { BlocksService } from '../blocks/blocks.service';
import { NauthenticityService } from '../integrations/nauthenticity.service';
import { FlownauIntegrationService } from '../integrations/flownau.service';
import { PrismaService } from '../prisma/prisma.service';

const mockParseCompletion = jest.fn();
jest.mock('@samuelaure/nau-llm-client', () => ({
  getClientForFeature: jest.fn(() => ({
    client: { parseCompletion: mockParseCompletion },
    model: 'gpt-4o',
  })),
}));

/**
 * Covers the mapping `saveTriagedBlocks` (private, exercised only through
 * `processRawText`) applies from the LLM's triage `category` onto a real
 * block — specifically the `appointment` case, added when nau#139 retired
 * `appointment` as a distinct `Block.type`. Before this fix,
 * `const type = segment.category` would have created a block with the
 * literal `type: 'appointment'`, which no other code in the system still
 * recognizes as real (agenda.service.ts's `AGENDA_TYPES` no longer lists
 * it) — reproducing the same bug this whole change exists to remove.
 */
describe('GtdTriageService — appointment category mapping (nau#139)', () => {
  let service: GtdTriageService;
  let createInternal: jest.Mock;

  beforeEach(async () => {
    createInternal = jest.fn().mockImplementation((dto) => Promise.resolve({ id: 'block-1', ...dto }));
    mockParseCompletion.mockReset()

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        GtdTriageService,
        {
          provide: BlocksService,
          useValue: { createInternal, findAllInternal: jest.fn().mockResolvedValue([]), updateInternal: jest.fn() },
        },
        { provide: NauthenticityService, useValue: { getBrandDnaLight: jest.fn(), getBrandsForWorkspace: jest.fn().mockResolvedValue([]) } },
        { provide: FlownauIntegrationService, useValue: { resolveAccountByBrandId: jest.fn(), ingestIdeas: jest.fn() } },
        { provide: PrismaService, useValue: { user: { findFirst: jest.fn() } } },
      ],
    }).compile();

    service = module.get(GtdTriageService);
  });

  it('creates an actions.item with properties.isFixed: true for an "appointment" segment, not type: "appointment"', async () => {
    mockParseCompletion.mockResolvedValue({
      data: {
        segments: [
          {
            category: 'appointment',
            reasoning: 'Scheduled meeting',
            text: 'Reunión con Roberto a las once',
            metadata: { deadline: '2026-06-22T11:00:00.000Z' },
          },
        ],
      },
    });

    await service.processRawText('Reunión con Roberto a las once', 'user-1', undefined, null, 'ws-1');

    expect(createInternal).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'actions.item',
        properties: expect.objectContaining({
          isFixed: true,
          text: 'Reunión con Roberto a las once',
          deadline: '2026-06-22T11:00:00.000Z',
        }),
      }),
    );
  })

  it('does not set isFixed for a plain "action" segment', async () => {
    mockParseCompletion.mockResolvedValue({
      data: {
        segments: [
          { category: 'action', reasoning: 'Simple task', text: 'Comprar leche', metadata: null },
        ],
      },
    });

    await service.processRawText('Comprar leche', 'user-1', undefined, null, 'ws-1');

    const [dto] = createInternal.mock.calls[0];
    expect(dto.type).toBe('action');
    expect(dto.properties.isFixed).toBeUndefined();
  })
})
