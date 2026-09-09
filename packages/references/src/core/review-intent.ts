/**
 * The intention to review a note, and the rule that turns many of them into
 * one aggregate item on the agenda.
 *
 * Per `tmp/references-blueprint.md` §2.3: a note is "archived" simply by
 * having no active review plan, and "active" by having one. Neither state is
 * a stored field on the note — it is derived from whether a plan exists,
 * same discipline Actions already applies to its own derived `Shape`
 * (`@nau/actions`' `shapeOf`). Organization (`Collection`, tags — see
 * `organization.ts`) is transversal to this: neither knows a review plan
 * exists.
 *
 * **Re-scoped 2026-09-16** (tmp/flows/planning-scheduling-modal.md,
 * "DECIDIDO Y CORREGIDO" — do not re-read this as the file's original
 * design, which proposed retiring this concept outright; Samuel corrected
 * that: "la relación References-Actions debe mantenerse... este use case
 * está documentado... junto con el concepto de 'elevar'... no se debe
 * perder"). What changed is WHERE a plain active note's plan lives, not
 * whether elevation exists:
 *
 *   - A SIMPLE active note (not elevated) now carries `Planning` directly on
 *     its own block (`REFERENCES_NOTE_CAPABILITIES.schedulable: true`) — no
 *     `ReviewIntent`, no satellite `actions.item`. This is the common case,
 *     and the indirection it used to require was the exact thing Samuel
 *     flagged as confusing.
 *   - An ELEVATED note still goes through a real `ReviewIntent`, below —
 *     because elevating specifically means "give this review its own
 *     visible row in Actions", which only a real `actions.item` provides.
 *     `ReviewIntent` is not retired; it is the mechanism for exactly this
 *     one case, not the path every active note takes any more.
 */

/**
 * An ELEVATED note's plan to be revisited — a reference to the real Actions
 * item that carries the plan (punctual or recurring) and its own completion
 * history. A non-elevated active note has no `ReviewIntent` at all any more;
 * its plan is its own `Planning`, read directly, no relation needed.
 */
export interface ReviewIntent {
  readonly noteId: string;
  /** The Actions item that owns the plan and the completion state. */
  readonly actionItemId: string;
  /**
   * Always `true` for a `ReviewIntent` that exists at all, post-rescope — a
   * non-elevated active note no longer has one of these to hold `false` in;
   * it just has its own `Planning`. Kept as an explicit field rather than
   * dropped, so a caller checking `elevated` does not need a separate "does
   * this ReviewIntent exist at all" branch — the two questions collapse into
   * one read.
   *
   * Still appears in the "references to review" list inside the References
   * view (filtered by "active with an occurrence in the period", which now
   * means "has `Planning` directly OR has an elevated `ReviewIntent`", not
   * by elevation) — confirmed explicitly during design, 2026-08-30.
   */
  readonly elevated: true;
}

/**
 * Whether the aggregate "Review references" item should be alive right now.
 *
 * **Re-scoped 2026-09-16 alongside `ReviewIntent` above.** Used to filter a
 * `ReviewIntent[]` by `!elevated` — that set no longer exists, since a
 * non-elevated note carries `Planning` directly and never becomes a
 * `ReviewIntent` at all any more (see the file header). The relation
 * (`relations/actions/`, api-shaped) now queries `references.note` blocks
 * with their own overdue `Planning` directly — this function's contract
 * shifts to match: a plain list of "is this note's own plan overdue"
 * answers, one per simple active note, with no elevation filter needed here
 * (an elevated note was never a candidate for this query in the first
 * place — it has no `Planning` of its own to ask Time about, only its
 * `ReviewIntent`'s `actionItemId` does, and that path is excluded upstream
 * by construction, not by a filter in this function).
 *
 * References still does not compute overdue-ness itself — that stays
 * Actions/Time's job over each note's `Planning`. This function only asks
 * "is at least one true" — trivial once the filtering moved to the query,
 * kept as a named function anyway so the *meaning* ("this is the rule that
 * decides if the aggregate is alive") has one place to live and to change,
 * exactly like before the rescope.
 */
export function hasPendingReviews(overdueFlags: readonly boolean[]): boolean {
  return overdueFlags.some(Boolean);
}

/**
 * The two independent ways "Review references" can be marked done, both
 * confirmed during design (2026-08-30) and both real at once:
 *
 *   - it auto-completes once no simple active note's own `Planning` is
 *     overdue any more (the tray-emptying pattern GTD already uses for its
 *     own "process tray X" habit) — Actions/Time decide this, References
 *     only supplies the rule above that they evaluate against.
 *   - it can also be completed explicitly even while some remain overdue,
 *     to record a faithful history of a partial review session. Completing
 *     it this way must never mark the outstanding notes as reviewed — only
 *     the aggregate's own completion is written, never a note's.
 *
 * This is an invariant the caller (the Actions relation, when it implements
 * the aggregate's completion) must uphold — marking the aggregate done is
 * not the same act as marking a note reviewed, and the two must never be
 * conflated into one write. Nothing to enforce here in code; `core/` has no
 * persistence to guard.
 */
