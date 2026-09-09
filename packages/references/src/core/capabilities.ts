/**
 * What `references.note` can do, declared here rather than assumed by a
 * caller.
 *
 * The shape mirrors `apps/api/src/core/kinds/kind.contract.ts`'s
 * `KindCapabilities`, not by importing it: this package has no dependency on
 * `apps/api`, on purpose — it is meant to run wherever References' domain
 * rules are needed, including a device with no server relationship (per
 * nau-mobile's local-first requirement). `relations/api-references/notes.kinds.ts`
 * is what wires this into the api's kind registry; that wiring is api-shaped
 * and stays there.
 */
export interface ReferencesKindCapabilities {
  readonly schedulable: boolean;
  readonly taggable: boolean;
  readonly syncable: boolean;
  readonly nestable: boolean;
  readonly softDeletable: boolean;
}

/**
 * `schedulable: true` (flipped from `false`, 2026-09-16 —
 * tmp/flows/planning-scheduling-modal.md, "DECIDIDO Y CORREGIDO"). The
 * original `false` assumed declaring this would break Time's agenda by
 * making it expect a dates COLUMN on the note itself — not true against the
 * `Planning` model that actually shipped: `Planning.blockId @unique` is a
 * satellite row keyed by FK, not a column on `Block`, so any kind can have
 * one just by existing. That fear fit the older `Schedule` model (abandoned,
 * nau#93), not this one. A simple active note (not elevated — see
 * `review-intent.ts`) now carries its own `Planning` directly, exactly like
 * `actions.item` does — `AgendaService.schedulableTypes()` already asks the
 * kind registry `withCapability('schedulable')` rather than holding a
 * hardcoded type list, so this one flip is the entire wiring change; no
 * caller of the agenda needed to change.
 *
 * `ReviewIntent`/the aggregate "Review references" is NOT retired by this —
 * see `review-intent.ts`'s own updated comment. It re-scopes to only the
 * elevated case and the aggregate item itself, which still need a real
 * satellite `actions.item` because the point of elevating IS asking for a
 * visible row in Actions.
 *
 * `nestable: true` because a note may belong to a `Collection`, using the
 * same block tree every other nestable kind uses — References does not
 * invent a second hierarchy mechanism. `syncable: true` because nau-mobile
 * captures notes today and will keep doing so through its own rebuild.
 */
export const REFERENCES_NOTE_CAPABILITIES: ReferencesKindCapabilities = {
  schedulable: true,
  taggable: true,
  syncable: true,
  nestable: true,
  softDeletable: true,
};
