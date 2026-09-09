/**
 * The row shape `BlockRow`/`BlockListView`/`BlockPeriodStream` render —
 * generalized from `AgendaItem` (`@/hooks/use-agenda-api`) so the same
 * components can be hydrated by Actions (`actions.item`) or References
 * (`references.note`, elevated or simple) without either owning the
 * visual/interaction layer. Samuel, 2026-09-16: "una abstracción completa
 * para que sea exactamente lo mismo en Actions y References, solo que
 * hidratado con Actions o References respectivamente" — including the
 * period-view stream, not just the row.
 *
 * Every field here already exists on `AgendaItem` and already flows through
 * `AgendaService.toItem` (`apps/api/src/actions/agenda.service.ts`) for ANY
 * schedulable block, not just `actions.item` — verified by reading it, not
 * assumed: `toItem` reads `block.type`/`props.text`/`props.name` generically,
 * never branches on kind. A `references.note` with its own `Planning`
 * (`REFERENCES_NOTE_CAPABILITIES.schedulable: true`, shipped
 * 2026-09-16 — see tmp/flows/planning-scheduling-modal.md) already produces
 * a well-formed row through the exact same agenda endpoint `ActionsListView`
 * already calls. This type does not invent new data; it names the existing
 * shape so `BlockRow` can stop assuming it is always Actions.
 */
export interface BlockListItem {
  blockId: string
  /** `Block.type` — `'actions.item'`, `'references.note'`, whatever kind produced this row. Never branched on inside BlockRow; only an adapter's own rendering hooks (if any) would need it. */
  type: string
  title: string
  occurrenceAt: string
  effectiveAt: string
  moved: boolean
  shownAt: string
  day: string
  spansPeriod: boolean
  recurring: boolean
  /**
   * Derived from having a recurrence — never a stored field, same principle
   * `AgendaService.toItem`'s own `isHabit` already applies. Kept under this
   * name in the generic type too: a recurring REFERENCE is not a "habit" in
   * the domain sense, but the visual treatment (violet wash, circular
   * checkmark below) is the same signal — "this repeats" — regardless of
   * which module owns the block. An adapter wanting different copy for its
   * own tooltip can still do so; `isRecurring` would read equally correctly
   * but `isHabit` is kept to avoid a pointless rename of a field every
   * existing test/comment already refers to under this name.
   */
  isHabit: boolean
  projected: boolean
  done: boolean
  completedAt: string | null
  sortOrder: number
  estimateMinutes: number | null
  priority: string | null
  parentId: string | null
  carriedFrom: string | null
  carriedPeriods: number
  rescheduledCount: number
  overdue: number
  ownScale: string
  occurrenceCount: number
}

/**
 * A square completes, a circle is performed — decided in 2022 (ActionRow.tsx's
 * own comment, ported verbatim), and Samuel's own framing for this
 * generalization (2026-09-16): "Una Reference que se revisa una vez, debe
 * tener un checkmark cuadrado y otra que se revisa periódicamente un circle
 * checkmark" — explicitly the SAME rule as Actions' action/habit distinction,
 * not a new one invented for References. Derived here from `isHabit` alone
 * (never a stored field, same discipline as `isHabit` itself) so both
 * modules get the correct shape for free the moment a block has — or does
 * not have — a recurring `Planning`, with no per-module branch anywhere in
 * `BlockRow`.
 */
export function doneStyleFor(item: Pick<BlockListItem, 'isHabit'>): 'square' | 'circle' {
  return item.isHabit ? 'circle' : 'square'
}
