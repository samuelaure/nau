import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ScopedPrismaService } from '../core/tenancy/scoped-prisma.service';
import { SubstrateService } from '../core/substrate/substrate.service';
import {
  buildNewNote,
  applyNoteEdit,
  REFERENCES_NOTE_KIND,
  type Attachment,
  type NoteProperties,
} from '@nau/references';
// `@nau/actions/relations/gtd`, declared only via `package.json`'s `exports`
// field, cannot be resolved under this project's `moduleResolution: "node"`
// (tsconfig.base.json) — the classic resolver ignores `exports` subpaths
// entirely. `dist/relations/gtd/package.json` (built alongside the rest,
// see `@nau/actions`' `build` script) is what makes this path self-
// describing and resolvable without it: a self-contained sub-package,
// exactly how `moduleResolution: "node"` was already finding nested
// packages before `exports` existed. Same latent gap exists in `@nau/journal`'s
// identical `./relations/gtd` export; unexercised until this file, the
// first to import either from an app using this resolver.
import { orderIntoActions, type OrderIntoActions } from '@nau/actions/relations/gtd';
import { ACTIONS_ITEM_KIND } from '@nau/actions';
import { orderIntoReferences, type OrderIntoReferences } from '@nau/references/relations/gtd';
import { hasPendingReviews } from '@nau/references';

/**
 * References owns one thing: the note, and the CRUD every note-taking
 * surface needs (create, edit, list, delete). The substance of the write —
 * validation against `@nau/references`' schema, tree placement, soft-delete —
 * is `SubstrateService`'s job; this class only builds the properties a note
 * takes before handing them to it, following the split Journal already
 * established (nau#92): a relation reaches the substrate through the scope,
 * never through a service outside itself.
 *
 * Ordering into Actions — mutating a note's own `type` into `actions.item`
 * (nau#111) — lands here now that `@nau/actions/relations/gtd` exists
 * (nau#114). `orderIntoActions` decides the properties, purely; this method
 * is the persistence-layer act, using `SubstrateService.mutateKind` (also
 * added by nau#114 — the substrate had no operation for changing what a
 * block *is*, only for editing what it holds).
 */
@Injectable()
export class ReferencesService {
  constructor(
    private readonly scoped: ScopedPrismaService,
    private readonly substrate: SubstrateService,
  ) {}

  async createNote(params: {
    userId: string;
    workspaceId: string;
    title?: string | null;
    content?: string;
    attachments?: Attachment[];
    parentId?: string | null;
    source?: string;
    sourceRef?: string;
  }) {
    const properties = buildNewNote({
      title: params.title,
      content: params.content,
      attachments: params.attachments,
    });

    const client = await this.scoped.forUser(params.userId, params.workspaceId);
    return this.substrate.create<NoteProperties>(client, {
      kind: REFERENCES_NOTE_KIND,
      properties,
      parentId: params.parentId ?? null,
      userId: params.userId,
      source: params.source ?? null,
      sourceRef: params.sourceRef ?? null,
    });
  }

  async getNote(userId: string, workspaceId: string, id: string) {
    const client = await this.scoped.forUser(userId, workspaceId);
    return this.substrate.findOne<NoteProperties>(client, id);
  }

  async listNotes(
    userId: string,
    workspaceId: string,
    query: { parentId?: string | null; take?: number; skip?: number } = {},
  ) {
    const client = await this.scoped.forUser(userId, workspaceId);
    return this.substrate.find<NoteProperties>(client, {
      kind: REFERENCES_NOTE_KIND,
      parentId: query.parentId,
      take: query.take,
      skip: query.skip,
    });
  }

  async updateNote(
    userId: string,
    workspaceId: string,
    id: string,
    edit: { title?: string | null; content?: string; attachments?: Attachment[] },
  ) {
    const client = await this.scoped.forUser(userId, workspaceId);
    const current = await this.substrate.findOne<NoteProperties>(client, id);
    const properties = applyNoteEdit({ current: current.properties, ...edit });

    return this.substrate.update<NoteProperties>(client, id, { properties });
  }

  async deleteNote(userId: string, workspaceId: string, id: string) {
    const client = await this.scoped.forUser(userId, workspaceId);
    await this.substrate.remove(client, id);
  }

  /**
   * GTD's `order` act, when the destination is Actions: mutates the note's
   * own `type` to `actions.item` in place (nau#111) — never creates a second
   * block. `orderIntoActions` (pure, `@nau/actions/relations/gtd`) decides
   * the properties from the note's current ones plus whatever GTD's
   * processing corrected; this method reads the note, computes the result,
   * and writes it via `SubstrateService.mutateKind`.
   */
  async orderIntoActions(userId: string, workspaceId: string, order: OrderIntoActions) {
    const client = await this.scoped.forUser(userId, workspaceId);
    const existing = await this.substrate.findOne<Record<string, unknown>>(client, order.blockId);
    const properties = orderIntoActions(order, existing.properties);

    return this.substrate.mutateKind(client, order.blockId, ACTIONS_ITEM_KIND, properties);
  }

  /**
   * GTD's `order` act, when the destination is References itself (nau#117):
   * unlike `orderIntoActions`, no kind mutation happens — `references.note`
   * is already the block's kind (nau#111), so this only clears the pending
   * `suggestedType` a tray item carried while awaiting confirmation.
   * `orderIntoReferences` (pure, `@nau/references/relations/gtd`) decides
   * the properties; this method reads the note and writes the result back
   * via the ordinary `update`, since `type` never changes here.
   */
  async orderIntoReferences(userId: string, workspaceId: string, order: OrderIntoReferences) {
    const client = await this.scoped.forUser(userId, workspaceId);
    const existing = await this.substrate.findOne<NoteProperties>(client, order.blockId);
    const properties = orderIntoReferences(order, existing.properties);

    return this.substrate.update<NoteProperties>(client, order.blockId, { properties });
  }

  /**
   * Whether the aggregate "Revisar referencias" item should be alive right
   * now, per `@nau/references`' own `hasPendingReviews` (`core/review-intent.ts`).
   *
   * **Implemented for real 2026-09-16** — the nau#120 contract's "open
   * question 3" (where `isOverdue` resolution lives) is resolved by this
   * point: `AgendaService`/`Planning` are the real, shipped `(Time)·(Actions)`
   * relation the old comment here was waiting on (the pre-rebuild
   * `agenda.service.ts` it referenced no longer exists — replaced entirely,
   * nau#64 is done). No second overdue algorithm is written here: this
   * queries `Planning.to < now` directly, the exact same "overdue one-off"
   * shape `AgendaService.carriedInto` already uses, applied to
   * `references.note` blocks instead of `actions.item` ones.
   *
   * Only SIMPLE active notes are candidates — a note with `Planning` of its
   * own, per `REFERENCES_NOTE_CAPABILITIES.schedulable: true`
   * (`packages/references/src/core/capabilities.ts`). An ELEVATED note never
   * reaches this query: it has no `Planning` of its own (its plan lives on
   * the satellite `actions.item` `ReviewIntent.actionItemId` points at), and
   * excluding it here is by construction — nothing to filter by `elevated`
   * at runtime, unlike the pre-rescope version of this method.
   *
   * Recurring notes (`Planning.recurrence` set) are excluded from THIS
   * query on purpose — a recurring review's overdue-ness is a moving target
   * evaluated per-occurrence, the same reasoning `carriedInto` already
   * applies to one-offs only (`recurrence: null` in its own `where`). A
   * recurring note still surfaces through the ordinary agenda path once
   * `schedulable: true` makes it eligible; this method only answers for the
   * aggregate's own "did a punctual review get missed" signal.
   *
   * **`properties.status: 'done'` excluded — real bug found and fixed
   * 2026-09-16**, confirmed live (Playwright) in two rounds:
   *
   *   1. The query originally only checked `Planning.to <= now`, never
   *      whether the note had actually been marked reviewed. Marking a note
   *      done never touches its own `Planning` — `AgendaService.setCompletion`
   *      writes `status: 'done'` onto `Block.properties` for any
   *      non-recurring block (agenda.service.ts's own `if
   *      (!planning.recurrence)` branch, generic across kinds — References'
   *      note included, even though `NoteProperties`' own schema never
   *      declares `status`; `.passthrough()` lets it ride along). Without
   *      this filter, a reviewed note stayed "overdue" forever —
   *      `hasPendingReviewAggregate` never went `false`, so
   *      `onOccurrenceCompleted`'s auto-completion hook
   *      (`review-aggregate.service.ts`) could never fire.
   *   2. The first fix (`properties: { path: ['status'], not: 'done' }`
   *      alone) broke the common case instead: a note that was NEVER
   *      completed has no `status` key in its JSON at all (a fresh note is
   *      never touched by `setCompletion`), and Prisma/Postgres's JSON
   *      `not` against an absent path does not mean "not equal" the way it
   *      would for a real, present value — confirmed live, a brand-new
   *      overdue note stopped counting as pending at all with only that
   *      clause. Fixed by explicitly allowing "the key is absent" as an
   *      alternative to "the key is present and not 'done'" — `equals:
   *      Prisma.DbNull`/`Prisma.JsonNull` do not apply here (`status` being
   *      absent from the object is different from the object holding an
   *      explicit JSON null at that key), so `path: ['status'], equals:
   *      Prisma.AnyNull` is the operator Prisma documents for exactly
   *      "this path does not exist or is null".
   *
   * `carriedInto` avoids this same gap by checking `history.done` off the
   * event log; this query uses the block's own mirrored `status` instead,
   * since a one-off note's completion state IS the block's own state (same
   * reasoning `setCompletion`'s own comment gives for why that mirror
   * exists at all).
   */
  async hasPendingReviewAggregate(userId: string, workspaceId: string): Promise<boolean> {
    const client = await this.scoped.forUser(userId, workspaceId);
    const overdueCount = await client.block.count({
      where: {
        type: REFERENCES_NOTE_KIND,
        deletedAt: null,
        OR: [
          { properties: { path: ['status'], equals: Prisma.AnyNull } },
          { properties: { path: ['status'], not: 'done' } },
        ],
        planning: { is: { recurrence: null, to: { lte: new Date() } } },
      },
    });
    return hasPendingReviews([overdueCount > 0]);
  }
}
