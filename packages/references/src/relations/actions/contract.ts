/**
 * `(References)·(Actions)` — confirms `packages/actions/src/relations/references/contract.ts`
 * (nau#120), written directly against `../../core/review-intent.ts`.
 *
 * **Re-scoped 2026-09-16** alongside `review-intent.ts` — read that file's
 * header first. `ReviewAggregateSpec`/`ReviewAggregateCompletion` are
 * unaffected by the rescope (the aggregate item and elevation both still
 * work exactly as drafted); what changed is open question 3, below, which
 * this rescope actually resolves rather than leaves open.
 *
 * ## Open question 1 — who creates the aggregate, and when
 *
 * **Lazily, on the first simple active note that needs it — never an
 * explicit workspace setup step.** Same pattern GTD's own "process tray X"
 * habit already uses (`tmp/gtd-blueprint.md` §3.1): the aggregate is
 * created (or kept alive) exactly when something pending needs it to exist,
 * not provisioned ahead of use. Concretely: whenever
 * `hasPendingReviews`(`../../core/review-intent.ts`) would need to answer
 * for a workspace and no aggregate item exists there yet, the persistence
 * layer (`apps/api`'s relation, on behalf of either side) creates one via
 * `ReviewAggregateSpec`. There is no "References confirms setup" step
 * because there is nothing to confirm — the spec is fully determined
 * (`text`, `recurrence`) with no per-workspace choice References defers to
 * a person.
 *
 * ## Open question 2 — the creation contract itself
 *
 * `ReviewAggregateSpec` (already published by Actions) is already sufficient
 * on its own — it needs no counterpart type from this side. References does
 * not construct an `actions.item`'s full properties (that is Actions'
 * shape, same as `orderIntoActions` never being References' to write); it
 * only supplies the two fields the blueprint already said are References'
 * decision. Nothing to add here.
 *
 * ## Open question 3 — where overdue-ness is resolved — RESOLVED 2026-09-16
 *
 * Was left open pending `(Time)·(Actions)` replacing the pre-rebuild
 * `agenda.service.ts` (nau#64). That relation is now real: `Planning`
 * (satellite table, `blockId @unique`) and `AgendaService` ship in
 * production, and `AgendaService.carriedInto` already has the exact "overdue
 * one-off" query this needs. Combined with the capabilities rescope
 * (`REFERENCES_NOTE_CAPABILITIES.schedulable: true`), a simple active note
 * now carries `Planning` directly — so `apps/api`'s
 * `ReferencesService.hasPendingReviewAggregate` queries `Block.count` against
 * `references.note` + `Planning.to < now` directly, the same shape
 * `carriedInto` uses, rather than taking an externally-resolved
 * `AggregateIsOverdue` callback. `AggregateIsOverdue` (below) is kept as a
 * type for documentation/future use (an elevated note's own item still
 * needs an equivalent "is this Actions item overdue" answer, via whatever
 * Actions itself exposes for its own items — that path was never blocked on
 * this question in the first place, since an elevated item is an ordinary
 * `actions.item` the existing agenda already resolves overdue-ness for).
 */

/**
 * Whether the real Actions item behind an ELEVATED note's own
 * `ReviewIntent.actionItemId` still claims attention. Backed by
 * `@nau/actions`' `core/attention.ts`'s `claimsAttention`, mediated through
 * whatever plan/occurrence data the persistence layer resolves; this
 * package never reasons about Time directly. Unlike the simple-note case
 * (resolved directly against `Planning`, see above), an elevated item's
 * overdue-ness is asked through Actions' own agenda machinery, since it is
 * an ordinary `actions.item` no different from any other.
 */
export type AggregateIsOverdue = (actionItemId: string) => boolean;
