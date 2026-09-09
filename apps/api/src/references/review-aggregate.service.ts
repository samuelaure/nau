import { Injectable, NotFoundException, BadRequestException, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { ScopedPrismaService } from '../core/tenancy/scoped-prisma.service';
import { SubstrateService } from '../core/substrate/substrate.service';
import { EventsService } from '../core/substrate/events/events.service';
import { PlanningService } from '../time/planning.service';
import { OccurrencesService } from '../time/occurrences.service';
import { ActionItemSchema, ACTIONS_ITEM_KIND, type ActionItemProperties } from '@nau/actions';
import { elevate, unelevate, REFERENCES_NOTE_KIND, type NoteProperties } from '@nau/references';
import { ReferencesService } from './references.service';

/**
 * `(References)·(Actions)` — the aggregate "Revisar referencias" item, per
 * `tmp/references-blueprint.md` §3.1 and the two published contracts
 * (`packages/references/src/relations/actions/contract.ts`,
 * `packages/actions/src/relations/references/contract.ts`, nau#120).
 *
 * Lives under `references/` (not `actions/`) because References is the side
 * that asks "does this need to exist right now" — same reasoning
 * `GtdService` already established for `(GTD)·(Actions)`. Deliberately does
 * NOT import `ActionsModule`/`ActionsService`: `boundaries.spec.ts`'s "no
 * domain module imports a sibling domain module" rule forbids it, same as
 * every other cross-module relation in this api. Instead this reconstructs
 * the `actions.item` write directly via `SubstrateService` +
 * `ActionItemSchema`/`ACTIONS_ITEM_KIND` (the published, domain-agnostic
 * package, not the api module) — the exact pattern `GtdService.orderIntoActions`
 * already uses for the same reason.
 *
 * `PlanningService`/`EventsService` are `core/`-adjacent, owned by their own
 * modules (`TimeModule`, `EventsModule`), not by `actions/` — importing them
 * here is not a sibling-domain-module import.
 */
@Injectable()
export class ReviewAggregateService {
  private readonly logger = new Logger(ReviewAggregateService.name);

  constructor(
    private readonly scoped: ScopedPrismaService,
    private readonly substrate: SubstrateService,
    private readonly events: EventsService,
    private readonly planning: PlanningService,
    private readonly occurrences: OccurrencesService,
    // Same module (`references/`), not a sibling-domain-module import —
    // `boundaries.spec.ts`'s rule scopes by top-level folder, and both
    // classes live under `references/`.
    private readonly references: ReferencesService,
  ) {}

  /**
   * Finds this workspace's aggregate item, if it was ever created — never
   * more than one, kept findable by a stable `sourceRef` rather than a
   * second table just to track "the one aggregate block", same reasoning
   * `Block.source`/`sourceRef` already exist for (nau's substrate contract,
   * `core/substrate/substrate.service.ts`).
   */
  private async findAggregate(userId: string, workspaceId: string) {
    const client = await this.scoped.forUser(userId, workspaceId);
    return client.block.findFirst({
      where: { type: ACTIONS_ITEM_KIND, source: 'references', sourceRef: 'review-aggregate', deletedAt: null },
    });
  }

  /**
   * Creates the aggregate the first time it is needed, per the "lazily, on
   * the first simple active note that needs it" rule
   * (`relations/actions/contract.ts`'s "open question 1") — never an
   * explicit workspace setup step. Idempotent: a second call against a
   * workspace that already has one just returns it, so a caller never has to
   * check existence first.
   *
   * `spec.recurrence` is References' decision (the blueprint's own split,
   * restated in `ReviewAggregateSpec`'s own doc) — this method only persists
   * whatever it is handed, never invents a cadence.
   */
  async ensureAggregate(
    userId: string,
    workspaceId: string,
    spec: { text: string; recurrence: string },
  ) {
    const existing = await this.findAggregate(userId, workspaceId);
    if (existing) return existing;

    const properties = ActionItemSchema.parse({ text: spec.text, status: 'todo' });
    const client = await this.scoped.forUser(userId, workspaceId);
    const block = await this.substrate.create<ActionItemProperties>(client, {
      kind: ACTIONS_ITEM_KIND,
      properties,
      userId,
      source: 'references',
      sourceRef: 'review-aggregate',
    });

    // Recurring from the moment it's created — "today", anchored to the
    // instant of creation, is an arbitrary but harmless first anchor; the
    // recurrence rule (not the anchor) is what actually governs when it's
    // next due, same as any other habit.
    await this.planning.upsert(userId, {
      blockId: block.id,
      anchor: new Date(),
      recurrence: spec.recurrence,
    });

    return block;
  }

  /**
   * The two independent completion paths `review-intent.ts`'s own docstring
   * specifies, both real at once:
   *
   *   - `'auto'` — called once no simple active note is overdue any more.
   *     `onOccurrenceCompleted` (below) is the real caller: an event-driven
   *     hook off `AgendaService.setCompletion`, not a poll — see that
   *     method's own comment for why a cron was rejected.
   *   - `'explicit'` — the person completed it by hand while some notes
   *     remain overdue, recording a faithful partial session.
   *
   * Either way, this method ONLY writes the aggregate's own completion
   * event — never a note's. That invariant is enforced by this method's own
   * shape: it takes no note id as input at all, only the aggregate's.
   *
   * **`occurrenceAt` fixed 2026-09-16** — real bug found live (Playwright):
   * this used to record `occurrenceAt: new Date().toISOString()`, the
   * instant of the call. `AgendaService.setCompletion`'s own completion
   * lookup (`historyFor`'s `completionKey`, `blockId@ISO instant`) requires
   * an EXACT match against the occurrence Time actually predicts for the
   * aggregate's own recurring plan — the wall-clock instant of completing
   * it essentially never lands on that exact value, so the write appeared
   * to succeed (`{success: true}`) while completing nothing any read path
   * would ever recognize: the aggregate kept reading as not-done both
   * through the explicit endpoint and through `onOccurrenceCompleted`'s
   * auto-completion. `OccurrencesService.occurrenceAtNow` (added alongside
   * this fix) resolves the real occurrence instant the same way
   * `AgendaService` itself would.
   */
  async complete(userId: string, workspaceId: string) {
    const aggregate = await this.findAggregate(userId, workspaceId);
    if (!aggregate) throw new NotFoundException('No review aggregate exists for this workspace yet');

    const occurrenceAt = (await this.occurrences.occurrenceAtNow(aggregate.id, workspaceId)) ?? new Date();

    // Same event type AgendaService.setCompletion already records
    // (occurrence.completed) — the aggregate is an ordinary actions.item,
    // and reusing the type it and the agenda's own history-reading already
    // understand means no second completion vocabulary to keep in sync.
    await this.events.create(userId, aggregate.id, 'occurrence.completed', {
      occurrenceAt: occurrenceAt.toISOString(),
    });

    return { success: true };
  }

  /**
   * Elevates one note's review — gives it its own visible `actions.item` in
   * Actions rather than only counting toward the aggregate. Per
   * `review-intent.ts`'s own `ReviewIntent`: creates the satellite item
   * (text mirrors the note's own title/content, same "Sin título" fallback
   * `AgendaService.toItem` already uses elsewhere so this reads consistently
   * with every other unread-title row), plans it with whatever `plan` the
   * caller supplies (a note can be elevated to a punctual OR a recurring
   * review — elevation and recurrence are independent axes, same as any
   * other block), then points the note's own `reviewActionItemId` at it via
   * `@nau/references`' `elevate` — the pure function that also refuses to
   * silently re-point an already-elevated note (see its own doc comment).
   *
   * Idempotent against the SAME note being elevated twice with an
   * unspecified plan change: `elevate()` itself no-ops on a repeat call with
   * the same id, but this method always re-runs `PlanningService.upsert`
   * regardless — a second elevate call is also how a plan CHANGE on an
   * already-elevated note is applied, so skipping the upsert on the "already
   * pointed at this id" branch would silently ignore an intended re-plan.
   */
  async elevateNote(
    userId: string,
    workspaceId: string,
    noteId: string,
    plan: { anchor: Date; recurrence?: string | null },
  ) {
    const client = await this.scoped.forUser(userId, workspaceId);
    const note = await this.substrate.findOne<NoteProperties>(client, noteId);

    const actionItemId =
      note.properties.reviewActionItemId ??
      (
        await this.substrate.create<ActionItemProperties>(client, {
          kind: ACTIONS_ITEM_KIND,
          properties: ActionItemSchema.parse({ text: note.properties.title || note.properties.content || 'Sin título' }),
          userId,
          source: 'references',
          sourceRef: `elevated-review:${noteId}`,
        })
      ).id;

    await this.planning.upsert(userId, {
      blockId: actionItemId,
      anchor: plan.anchor,
      recurrence: plan.recurrence ?? null,
    });

    const properties = elevate(note.properties, actionItemId);
    await this.substrate.update<NoteProperties>(client, noteId, { properties });

    return { noteId, actionItemId };
  }

  /**
   * De-elevates a note — clears its `reviewActionItemId` (via `@nau/references`'
   * `unelevate`) so it becomes a simple active note again. The caller is
   * responsible for giving the note its own direct `Planning` afterward if
   * it should stay active (a separate `PATCH /time/planning` call, same as
   * planning any other block) — this method does not assume that intent,
   * since "de-elevate and archive" and "de-elevate but keep reviewing
   * normally" are both real outcomes a person might want.
   *
   * The orphaned satellite `actions.item` is left in place, not deleted —
   * same reasoning `elevate`'s own doc comment gives for refusing a silent
   * re-point: it may carry real completion history worth keeping, and
   * deleting it here would be an irreversible decision this method has no
   * basis to make on the caller's behalf. A future cleanup pass, if wanted,
   * is a deliberate decision to build, not a side effect of de-elevating.
   */
  async unelevateNote(userId: string, workspaceId: string, noteId: string) {
    const client = await this.scoped.forUser(userId, workspaceId);
    const note = await this.substrate.findOne<NoteProperties>(client, noteId);

    if (!note.properties.reviewActionItemId) {
      throw new BadRequestException('This note is not elevated');
    }

    const properties = unelevate(note.properties);
    await this.substrate.update<NoteProperties>(client, noteId, { properties });

    return { noteId };
  }

  /**
   * Auto-completion ('auto' in `ReviewAggregateCompletionCause`) — fires the
   * instant a simple (non-elevated) `references.note`'s review is marked
   * done, not on a poll.
   *
   * **A scheduled check was considered and rejected 2026-09-16** (Samuel's
   * own question, worth recording so it isn't re-proposed): a cron
   * re-evaluating every workspace on a timer means a real latency window
   * between the actual last review and the aggregate visibly completing,
   * plus wasted work on every tick against every workspace that changed
   * nothing. The only write that can ever flip
   * `hasPendingReviewAggregate` from `true` to `false` is
   * `AgendaService.setCompletion` marking a note's occurrence done — already
   * called on every "mark reviewed" click — so that write is the correct,
   * and only necessary, trigger.
   *
   * `AgendaService` (`actions/`) cannot import this class directly —
   * `boundaries.spec.ts`'s "no domain module imports a sibling domain
   * module" rule forbids it, same reason this class never imports
   * `ActionsService`. `EventEmitter2` (`@nestjs/event-emitter`,
   * `app.module.ts`'s `EventEmitterModule.forRoot()`) is the decoupling:
   * `AgendaService.setCompletion` emits a generic
   * `'occurrence.completed'` fact with no knowledge of who listens; this is
   * the one listener today.
   *
   * Filters to simple notes only (`blockType === REFERENCES_NOTE_KIND`,
   * `done === true`) — an elevated note's own completion never touches the
   * aggregate (it has its own visible item, per `review-intent.ts`'s own
   * rule), and un-completing (`done: false`) can only ever make the
   * aggregate MORE overdue, never resolve it, so there's nothing to check.
   * Swallows its own errors (logged, not rethrown) — this runs as a
   * side-effect of a request that already succeeded and already returned a
   * response to the person who ticked the checkbox; a failure here must
   * never surface as if their completion itself failed.
   */
  @OnEvent('occurrence.completed')
  async onOccurrenceCompleted(payload: {
    userId: string;
    workspaceId: string;
    blockId: string;
    blockType: string;
    done: boolean;
  }): Promise<void> {
    if (payload.blockType !== REFERENCES_NOTE_KIND || !payload.done) return;

    try {
      const stillPending = await this.references.hasPendingReviewAggregate(payload.userId, payload.workspaceId);
      if (stillPending) return;

      const aggregate = await this.findAggregate(payload.userId, payload.workspaceId);
      // No aggregate exists yet, or it's already resolved (its own status
      // isn't tracked here — `complete()` below is idempotent-in-spirit:
      // completing an already-done item just records another completion
      // event, harmless, same as clicking an already-checked checkbox
      // twice in the UI would be) — either way, nothing pending means
      // nothing forced to close, but calling complete() on a non-existent
      // aggregate would 404. Only call it when there's a real aggregate to
      // close.
      if (!aggregate) return;

      await this.complete(payload.userId, payload.workspaceId);
    } catch (err) {
      this.logger.warn(
        `Auto-completing the review aggregate failed for workspace ${payload.workspaceId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}
