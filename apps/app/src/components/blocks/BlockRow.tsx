'use client'

import * as React from 'react'
import { createPortal } from 'react-dom'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { GripVertical, ChevronDown, ChevronRight, Check, X, CalendarClock, User, ArrowRight, Layers, CornerDownRight, MoveRight, Repeat, Play, Trash2 } from 'lucide-react'
import { cn } from '@samuelaure/nau-ui/lib/utils'
import { EditableText } from '@/components/journal/EditableText'
import { useContextMenuPosition } from '@/core/ui/use-context-menu-position'
import { PlanningModal } from './PlanningModal'
import { doneStyleFor, type BlockListItem } from './block-list-item'

/**
 * How late something is, as a background wash — ported verbatim from
 * `AgendaRow.tsx` (Samuel, 2026-09-11: "recupera los indicadores visuales
 * de arrastre y pospuesto que se tiene en AgendaView"). Kept as its own
 * copy rather than a shared import: `AgendaRow` is quarantined behind the
 * "AgendaView" tab per this file's own header comment, and the two rows'
 * styling is otherwise deliberately independent (different left cluster,
 * different tree structure) — importing one function from a component
 * this one explicitly does not share code with would be a stranger
 * coupling than just keeping the four-line scale duplicated.
 *
 * The server reports lateness as a multiple of the schedule's own
 * interval, so a daily habit and a monthly one turn red at the same
 * *relative* point rather than the same number of days. Fully red at two
 * intervals late: one interval is a slip, two is a decision not to do it.
 */
function overdueTint(overdue: number): string {
  if (overdue <= 0) return ''
  if (overdue < 0.5) return 'bg-amber-50/60 dark:bg-amber-500/5'
  if (overdue < 1) return 'bg-amber-100/70 dark:bg-amber-500/10'
  if (overdue < 2) return 'bg-orange-100/70 dark:bg-orange-500/15'
  return 'bg-red-100/80 dark:bg-red-500/20'
}

/** Same formatting AgendaRow.tsx/AgendaView.tsx already use — duplicated rather than shared, same reasoning as `overdueTint`'s own comment above. */
function formatDuration(minutes: number): string {
  if (minutes < 60) return `${minutes} min`
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return m ? `${h} h ${m} min` : `${h} h`
}

/**
 * One row in a `BlockListView` — generalized 2026-09-16 from Actions' own
 * `ActionRow.tsx` (git history has the full pre-generalization file), per
 * Samuel: "una abstracción completa para que sea exactamente lo mismo en
 * Actions y References, solo que hidratado con Actions o References
 * respectivamente." Every visual/interaction decision below is unchanged
 * from `ActionRow` — this file is a rename + de-Actions-ing pass, not a
 * redesign. See `tmp/flows/planning-scheduling-modal.md`'s "BlockListView"
 * section for the full scope this generalization covers.
 *
 * Not `AgendaRow` (agenda-view's occurrence row: hour, habit glyph, no
 * sub-item tree, quarantined behind the retired "AgendaView" tab) and not
 * `EditableItem` (shared with Journal, its own HTML5-drag bug nau#107).
 *
 *   [DnD 6 points]  [sub-item toggle]  [checkmark]  [title]  [N sub-items]                [calendar] [person] [>]
 *
 * Reordering uses `@dnd-kit/sortable`, same as before generalization.
 *
 * `doneStyleFor(item)` (square/circle) replaces the old direct `item.isHabit
 * ? 'rounded-full' : 'rounded-[3px]'` — same rule, same value, named
 * separately in `block-list-item.ts` so a References row (a note reviewed
 * once vs. reviewed periodically) gets the identical square/circle
 * distinction with zero branching added here, per Samuel's own framing of
 * this generalization: "una Reference que se revisa una vez, debe tener un
 * checkmark cuadrado y otra que se revisa periódicamente un circle
 * checkmark."
 */
export function BlockRow({
  item,
  viewScale,
  hasChildren,
  childCount,
  childrenExpanded,
  onToggleChildrenExpanded,
  onToggleComplete,
  onCancel,
  onMoveToTomorrow,
  onMoveToThisWeek,
  onDelete,
  onTitleChange,
  onEstimateChange,
  onOpenInBlockEditor,
  onAssign,
  level = 0,
  dropIndicator = null,
  autoFocusTitle = false,
  onAutoFocusConsumed,
}: {
  item: BlockListItem
  /**
   * The scale this list itself is drawn at (`BlockListView`'s own `scale`
   * prop) — compared against `item.ownScale` to tell a row that genuinely
   * belongs to this period from one rolled up from a finer one (only ever
   * present at all when the sub-periods toggle requested them). Samuel,
   * 2026-09-11: "deberían estar identificadas visualmente separando las que
   * son de periodos inferiores... de las que son propiamente del periodo."
   */
  viewScale: string
  hasChildren: boolean
  /** Direct children count in the current list — 0 renders no counter, matching Badges' "silence means nothing to say" rule elsewhere in this codebase. */
  childCount: number
  childrenExpanded: boolean
  onToggleChildrenExpanded: () => void
  onToggleComplete: (done: boolean) => void
  /** Right-click menu's own "Cancelar" — deletes/cancels the block outright, same as BlockEditor.tsx's own delete (no confirm() dialog there either, so none added here for consistency). */
  onCancel: () => void
  onMoveToTomorrow: () => void
  onMoveToThisWeek: () => void
  /** Right-click menu's own "Eliminar". */
  onDelete: () => void
  onTitleChange: (nextTitle: string) => void
  /**
   * `estimateMinutes` — `null` clears the estimate (the badge below
   * disappears — Badges' own "silence means nothing to say" rule already
   * governs every other badge here). An adapter whose domain has no
   * estimate concept can still pass this through unchanged; it just never
   * gets called if the row shows no estimate badge to click (not gated
   * here — every row always shows the badge/affordance, same as before
   * generalization; a domain that truly wants it hidden is a future prop,
   * not built speculatively now).
   */
  onEstimateChange: (nextMinutes: number | null) => void
  onOpenInBlockEditor: () => void
  /** Person icon — "assign to". No backend concept exists for this yet in either domain — always a disabled placeholder today. See nau#158. */
  onAssign?: () => void
  level?: number
  /**
   * Which drop zone the currently-dragged item (if any) is hovering,
   * computed by `BlockListView` from the pointer's real position — not
   * derived here. `'above'`/`'below'` draw a thin insertion line;
   * `'on'` highlights the whole row (this is about to become the dragged
   * item's parent). `null` means nothing is being dragged over this row.
   */
  dropIndicator?: 'above' | 'below' | 'on' | null
  /**
   * True for exactly one render — the row the list's own "+ Add" affordance
   * just created — so its title mounts already editable, focused, ready to
   * type. Standard "click to add, type immediately" flow (Notion, Linear,
   * Todoist).
   */
  autoFocusTitle?: boolean
  /**
   * Fired once, right after this row actually mounts with `autoFocusTitle`
   * true — how `BlockListView` knows to stop passing it, without relying on
   * a timer that has no idea when (or whether) this row's create+plan+
   * reorder round-trip actually finished and this row appeared.
   */
  onAutoFocusConsumed?: () => void
}) {
  const id = `${item.blockId}@${item.occurrenceAt}`
  // No `disabled` here based on `dropIndicator` — a first attempt tried
  // that (disabling sort participation for the current "on" target alone),
  // but `useSortable`'s `disabled` only stops a row from being *picked up*,
  // not from having its own transform recalculated as a *neighbor* being
  // dragged makes way for it. The real fix lives in BlockListView: no row
  // ever animates apart from another during a drag — the `strategy` passed
  // to `SortableContext` is unconditionally `() => null` — so there is no
  // live-reorder transform to fight with drag-into-nest in the first place;
  // `dropIndicator` is the only feedback during the gesture.
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id })

  // Reports back to BlockListView the moment this row actually mounts
  // with autoFocusTitle — see onAutoFocusConsumed's own comment for why
  // this is the correct signal instead of a timer. `[]` deps: only the
  // initial mount matters, matching EditableText's own `startInEditMode`,
  // which likewise only reads its prop once at mount.
  React.useEffect(() => {
    if (autoFocusTitle) onAutoFocusConsumed?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Where the context menu opens — the actual cursor position at the
  // moment of right-click, not anchored to any one control on the row.
  // `null` means closed. Samuel, 2026-09-15, after trying the checkbox's
  // own hold-click first: "no es intuitivo... vamos a quitar el hold-click
  // en el checkmark para reemplazarlo por el right-click con trackeo de
  // posición para que el menú se posicione donde está el mouse."
  const [menuPosition, setMenuPosition] = React.useState<{ x: number; y: number } | null>(null)
  // The right cluster's own calendar icon opens the global Planning modal
  // directly — `item.blockId` is already on hand, no need for
  // `BlockListView` to thread a callback down just to open something this
  // row already has everything to open itself. Replaces the old
  // `onMoveTo?: () => void` prop (never had a real provider — every caller
  // left it `undefined`, so the button was permanently disabled) — see
  // this component's own comment on the button below for the ambiguity
  // that prop name carried before this fix.
  const [isPlanningOpen, setIsPlanningOpen] = React.useState(false)
  // Flips the menu up/left instead of overflowing the viewport's
  // bottom/right edge — Samuel, 2026-09-18. See the hook's own comment for
  // why this couldn't just be a fixed {left, top} at the click coordinate.
  const { ref: menuRef, style: menuStyle } = useContextMenuPosition(menuPosition)

  React.useEffect(() => {
    if (!menuPosition) return
    const onPointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuPosition(null)
    }
    document.addEventListener('mousedown', onPointerDown)
    return () => document.removeEventListener('mousedown', onPointerDown)
  }, [menuPosition, menuRef])

  const handleCheckboxClick = (e: React.MouseEvent) => {
    e.preventDefault() // this is a <button>, not a real checkbox <input> — see below for why
    onToggleComplete(!item.done)
  }

  // A row rolled up from a finer scale than this list itself is drawn at —
  // only possible at all when the sub-periods toggle requested them.
  // Compared by string equality, not a time-registry lookup: the view
  // already knows its own scale id, and `ownScale` is that same vocabulary,
  // so there's nothing to resolve just to answer "same or different".
  const isSubPeriodItem = item.ownScale !== viewScale
  // A habit (or a recurring reference) collapsed into one representative
  // row standing in for several real occurrences — see
  // OccurrencesService.inView's own comment on why collapsing (not
  // omitting) was the choice. Only possible when isSubPeriodItem is also
  // true (collapsing only ever happens at a scale coarser than the item's
  // own), but checked independently since a future non-recurring rollup
  // case should never accidentally inherit this badge.
  const occurrenceBadge = item.occurrenceCount > 1 ? item.occurrenceCount : null

  // "Sin título" isn't a placeholder — it's the real, literal `title`
  // AgendaService writes server-side for any block with no text at all
  // (agenda.service.ts's own `toItem`: `props.text || props.name || 'Sin
  // título'`). Passed straight through to EditableText's `value` before
  // this, it read as real content the user had to select-all-and-delete
  // before typing a real title — Samuel, 2026-09-14: "el 'Sin título' no
  // es un simple placeholder, es literalmente texto que hay que eliminar
  // para colocar el otro." Treated as empty here instead, with the same
  // string handed to `placeholder` — EditableText already renders
  // `draft || placeholder` in its own display state, so an empty `value`
  // shows exactly this text, faded, same as a genuinely-empty title
  // always has, and typing starts a real title with nothing to clear
  // first. The one real ambiguity this can't resolve — a title someone
  // deliberately set to the literal words "Sin título" — is already
  // indistinguishable at the source (the backend uses this exact string
  // as its own empty-sentinel), not a new gap this introduces.
  const isUntitled = item.title === 'Sin título'

  // "arrastrada ×N" badge's own date — same computation AgendaRow.tsx uses,
  // ported alongside overdueTint.
  const carriedOn = item.carriedFrom
    ? new Date(item.carriedFrom).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })
    : null

  const doneStyle = doneStyleFor(item)

  return (
    <div
      ref={setNodeRef}
      // Read by BlockListView's onDragStart to snapshot every row's
      // original (pre-drag, unshifted) rect — see the comment on
      // `originalRectsRef` there for why the snapshot matters.
      data-action-row-id={id}
      // `level * 1.5rem`, not a flat 1.5rem for "any nested level" — the
      // flat version made every level past the first look like a direct
      // child of the same root: level 2 and level 3 both sat 1.5rem from
      // the margin, so a grandchild read as just another child of the
      // grandparent. Scaling by `level` is what actually draws the tree.
      style={{ transform: CSS.Transform.toString(transform), transition, marginLeft: `${level * 1.5}rem` }}
      className={cn(
        'group relative flex items-center gap-2 rounded-lg px-2 py-1.5',
        'hover:bg-gray-50 dark:hover:bg-gray-800/60',
        // Recurring-item wash — Samuel, 2026-09-14: "vamos a reforzar la
        // identificación visual de las acciones recurrentes... con un
        // fondo ligeramente colorado", on top of the Repeat-icon badge
        // (kept as-is, see the badge below) rather than replacing it — a
        // second, independent signal, not a redesign of the first. Placed
        // BEFORE overdueTint so overdue's own wash (a more urgent signal —
        // something is actually late) wins when a recurring item is also
        // overdue, instead of the two competing on identical specificity.
        item.isHabit && 'bg-violet-50/50 dark:bg-violet-500/5',
        // Overdue wash — ported from AgendaRow.tsx (see overdueTint's own
        // comment). Applied before isDragging/done so those still win
        // visually when they co-occur (an overdue item mid-drag or already
        // completed shouldn't fight the tint for attention).
        overdueTint(item.overdue),
        isDragging && 'opacity-60 shadow-lg',
        item.done && 'opacity-60',
        // A rolled-up sub-period item reads visually distinct from this
        // period's own rows — Samuel's own explicit ask, not just a nice-
        // to-have: without this, a shown-by-toggle day inside a week view
        // looks identical to a genuine week-level item, which defeats the
        // point of labeling where something actually lives. Dashed border
        // + slightly lower opacity, not a background tint — a tint would
        // collide with the 'on' drop highlight below and with `item.done`'s
        // own opacity, both of which can co-occur with this.
        isSubPeriodItem && 'border border-dashed border-gray-200 opacity-80 dark:border-gray-700',
        // 'on': the whole row highlights — it's about to become the
        // dragged item's parent. 'above'/'below' get a thin insertion line
        // instead (rendered below, absolutely positioned) rather than a
        // background change, matching how every mainstream tree/list drag
        // (Notion, Linear, VSCode's explorer) distinguishes "into" from
        // "between".
        dropIndicator === 'on' && 'bg-emerald-50 ring-2 ring-emerald-400 dark:bg-emerald-950/30 dark:ring-emerald-600',
      )}
      onDoubleClick={() => {
        // "Anywhere else than the title text box and other component
        // features" — the title has its own onClick (EditableText) that
        // already stops this from reaching here while editing; the
        // interactive controls (drag handle, checkbox, expand toggle,
        // trailing icons) each stop propagation on their own events below,
        // so a bare double-click on the row's own background/padding is
        // what's left to reach this handler.
        onOpenInBlockEditor()
      }}
      onContextMenu={(e) => {
        // Replaces the checkbox's own hold-click for this same menu —
        // Samuel, 2026-09-15, after actually trying hold-click: "funciona
        // perfecto, aunque no es intuitivo... vamos a quitar el hold-click
        // en el checkmark para reemplazarlo por el right-click." The whole
        // row is the target, not just the checkbox, matching how a native
        // context menu works — right-click anywhere on the row opens it.
        // `preventDefault` is what actually stops the browser's own menu
        // from appearing underneath.
        e.preventDefault()
        setMenuPosition({ x: e.clientX, y: e.clientY })
      }}
    >
      {dropIndicator === 'above' && (
        <div className="absolute -top-px left-2 right-2 h-0.5 rounded-full bg-emerald-500" />
      )}
      {dropIndicator === 'below' && (
        <div className="absolute -bottom-px left-2 right-2 h-0.5 rounded-full bg-emerald-500" />
      )}
      {/* Left icon cluster (drag, play, sub-item toggle, checkmark) — its
          own `gap-1`, tighter than the row's own `gap-2` between this
          cluster and the title. Samuel, 2026-09-17: "antes de agregar el
          play, había espacio vacío. Al agregarse, se mantuvo algo de ese
          espacio. Quiero igualar el espacio entre los íconos... con tantas
          funciones se va ocupando mucho espacio." Before this wrapper, all
          four controls were direct flex children of the row root sharing
          its own `gap-2`, so adding Play widened the whole cluster by a
          full 8px gap on top of the icon itself — this wrapper is what lets
          the cluster's own internal spacing shrink independently of the
          (unchanged) gap toward the title. `BlockListView`'s own "+ Add"
          placeholder mirrors this exact wrapper (gap included) so the two
          stay pixel-aligned — keep them in sync if this changes again. */}
      <div className="flex shrink-0 items-center gap-1">
        {/* [DnD 6 points] — visible only on hover, per spec. */}
        <button
          {...attributes}
          {...listeners}
          aria-label="Reordenar"
          className="shrink-0 cursor-grab touch-none text-transparent transition-colors hover:text-gray-500 active:cursor-grabbing group-hover:text-gray-300 dark:group-hover:text-gray-600 dark:hover:text-gray-400"
        >
          <GripVertical className="h-4 w-4" />
        </button>

        {/*
          [Play icon] — placeholder, no behaviour yet. Samuel, 2026-09-14:
          "agregar un ícono de 'Play' on-hover entre los 6 puntos del
          drag-n-drop y el toggle sub-items icon... por ahora no tiene uso,
          pero lo dejarás con la nota y referencia al issue" — for a future
          "selección y medición de tiempo invertido en la acción" (active
          time-tracking, start/stop across sessions, per nau#163's own
          design). `disabled`, not a stubbed onClick: a clickable button
          that silently does nothing is worse than one that visibly can't be
          clicked yet.
        */}
        <button
          disabled
          title="Medir tiempo invertido — próximamente (nau#163)"
          aria-label="Medir tiempo invertido — próximamente"
          className="shrink-0 cursor-not-allowed text-transparent transition-colors group-hover:text-gray-300 dark:group-hover:text-gray-600"
        >
          <Play className="h-4 w-4" />
        </button>

        {/* [sub-item toggle icon] — before the checkmark, per spec. Always reserves its width (even with no children) so rows align in a column regardless of which rows have sub-items. */}
        <button
          onClick={(e) => {
            e.stopPropagation()
            onToggleChildrenExpanded()
          }}
          disabled={!hasChildren}
          aria-label={childrenExpanded ? 'Colapsar sub-elementos' : 'Expandir sub-elementos'}
          className={cn(
            'shrink-0 rounded p-0.5 text-gray-400 transition-colors hover:bg-gray-100 dark:hover:bg-gray-700',
            !hasChildren && 'invisible',
          )}
        >
          {childrenExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        </button>

        {/* [checkmark] — click toggles complete. Right-click anywhere on the row (not just here) opens Cancelar/Mover a mañana/Mover a esta semana/Eliminar — see the row root's own onContextMenu. Rendered as a <button>, not <input type="checkbox">, only because a plain <input> can't take the icon-swap styling (square/circle, filled-when-done) this row already had before right-click existed. */}
        <button
          onClick={handleCheckboxClick}
          role="checkbox"
          aria-checked={item.done}
          aria-label={item.isHabit ? 'Marcar como hecho' : item.done ? 'Marcada como completada' : 'Marcar como completada'}
          className={cn(
            'flex h-4 w-4 shrink-0 items-center justify-center border transition-colors',
            // A square completes, a circle is performed — see
            // `doneStyleFor`'s own comment (block-list-item.ts) for why this
            // is the same rule for a recurring Reference as for a habit, not
            // a new one invented for this generalization.
            doneStyle === 'circle' ? 'rounded-full' : 'rounded-[3px]',
            item.done
              ? 'border-emerald-600 bg-emerald-600 text-white'
              : 'border-gray-300 bg-white hover:border-emerald-500 dark:border-gray-600 dark:bg-gray-900',
          )}
        >
          {item.done && <Check className="h-3 w-3" />}
        </button>
      </div>

      {/* [title] — click to edit in-place; the rest of the row's double-click-to-open never fires from here (EditableText owns its own click). */}
      <div className="min-w-0 flex-1" onDoubleClick={(e) => e.stopPropagation()}>
        <EditableText
          value={isUntitled ? '' : item.title}
          placeholder="Sin título"
          onSave={onTitleChange}
          singleLine
          label="el título"
          padding="px-1 py-0"
          startInEditMode={autoFocusTitle}
          className={cn(
            'border-transparent bg-transparent text-sm text-gray-800 hover:bg-gray-100/70 dark:text-gray-200 dark:hover:bg-gray-700/40',
            item.done && 'text-gray-400 line-through dark:text-gray-500',
          )}
        />
      </div>

      {/* Recurrence indicator — bare Repeat icon, "Se repite" tooltip, no
          label text, per Samuel's own instruction (kept exactly as
          ActionsSection.tsx's own Badges component rendered it before this
          generalization): "vas a mantener el indicador visual de
          recurrencia como está." The circle checkmark and violet wash
          above are the reinforcement; this icon is unchanged. Tooltip text
          generalized from "Hábito" (Actions-specific) to "Se repite" — a
          recurring reference is not a habit in the domain sense, but the
          icon's meaning ("this repeats") is identical either way. */}
      {item.isHabit && (
        <span
          className="inline-flex shrink-0 items-center gap-0.5 text-gray-400 dark:text-gray-500"
          title="Se repite"
        >
          <Repeat className="h-3 w-3" />
        </span>
      )}

      {/* Sub-period badge — the day (or whatever finer period) this rolled-up
          row actually belongs to, so "shown here but not really this
          period's own" reads at a glance rather than only through the
          dashed-border styling on the row itself, which alone wouldn't say
          WHICH other period. es-ES day/month, short form — enough to
          place it without competing with the title for width. */}
      {isSubPeriodItem && (
        <span
          className="shrink-0 rounded border border-gray-200 px-1 py-0.5 text-[10px] font-medium text-gray-400 dark:border-gray-700 dark:text-gray-500"
          title="Planificada en un período inferior, mostrada aquí por el toggle de sub-periodos"
        >
          {new Date(item.shownAt).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })}
        </span>
      )}

      {/* Occurrence-count badge — a recurring item collapsed into one row
          standing in for several real occurrences this period (see
          OccurrencesService.inView's own comment). Distinct from the
          sub-items counter below: this counts OCCURRENCES OF THIS SAME
          block, not distinct children. */}
      {occurrenceBadge !== null && (
        <span
          className="flex shrink-0 items-center gap-0.5 rounded bg-gray-100 px-1 py-0.5 text-[10px] font-medium text-gray-500 dark:bg-gray-800 dark:text-gray-400"
          title={`${occurrenceBadge} ocurrencias en este período`}
        >
          ×{occurrenceBadge}
        </span>
      )}

      {/* [number + sub-items icon] — right after the title, only when there's something to say. */}
      {childCount > 0 && (
        <span
          className="flex shrink-0 items-center gap-1 text-xs text-gray-400 dark:text-gray-500"
          title={`${childCount} sub-elemento${childCount === 1 ? '' : 's'}`}
        >
          <Layers className="h-3 w-3" />
          {childCount}
        </span>
      )}

      {/* "arrastrada ×N" / "pospuesta ×N" — ported from AgendaRow.tsx.
          Two separate badges because they mean different things: time
          passing (carried, unattended across periods) is not a decision,
          while a manual reschedule is — one number would hide which
          happened, same reasoning AgendaRow's own comment states. */}
      {carriedOn && (
        <span
          className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-100 px-1.5 py-px text-[10px] font-medium text-amber-700 dark:bg-amber-500/15 dark:text-amber-400"
          title={`Sin completar desde el ${carriedOn}`}
        >
          <CornerDownRight className="h-3 w-3" />
          arrastrada ×{item.carriedPeriods}
        </span>
      )}

      {item.rescheduledCount > 0 && (
        <span
          className="inline-flex shrink-0 items-center gap-1 rounded-full bg-sky-100 px-1.5 py-px text-[10px] font-medium text-sky-700 dark:bg-sky-500/15 dark:text-sky-400"
          title="Veces que la has pospuesto a mano"
        >
          <MoveRight className="h-3 w-3" />
          pospuesta ×{item.rescheduledCount}
        </span>
      )}

      {/* Estimated-duration badge — click to edit/assign. See EstimateBadge's own comment for why it's a small popover rather than an inline swap like the title's. Last of the informational badges, right before the right-side action cluster, since it's interactive (not just informational) the way every badge above it is. */}
      <EstimateBadge minutes={item.estimateMinutes} onChange={onEstimateChange} />

      {/* Right cluster: calendar (planificación) / person (assign) / open-in-BlockEditor. flex-1 above already opened the gap. */}
      <div className="ml-auto flex shrink-0 items-center gap-1">
        <button
          onClick={(e) => {
            e.stopPropagation()
            setIsPlanningOpen(true)
          }}
          title="Planificación"
          className="rounded p-1 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-700"
        >
          <CalendarClock className="h-4 w-4" />
        </button>
        {isPlanningOpen && (
          <PlanningModal blockId={item.blockId} onClose={() => setIsPlanningOpen(false)} />
        )}
        <button
          onClick={(e) => {
            e.stopPropagation()
            onAssign?.()
          }}
          disabled
          title="Asignar a… — próximamente (naŭ no tiene asignación multi-usuario todavía, nau#158)"
          className="cursor-not-allowed rounded p-1 text-gray-300 opacity-40 dark:text-gray-600"
        >
          <User className="h-4 w-4" />
        </button>
        <button
          onClick={(e) => {
            e.stopPropagation()
            onOpenInBlockEditor()
          }}
          title="Abrir"
          className="rounded p-1 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-700"
        >
          <ArrowRight className="h-4 w-4" />
        </button>
      </div>

      {/* Right-click menu — Cancelar/Mover a mañana/Mover a esta semana/
          Eliminar, at the cursor's own position (`fixed`, not anchored to
          any control on the row).

          Portaled to `document.body`, not rendered as a sibling here —
          Samuel, 2026-09-16: "el fondo del menú desplegable... parece no
          tener fondo, es incómodo de ver porque sus textos se sobreponen a
          los que están detrás." Root cause, confirmed against MDN's own
          stacking-context rules rather than assumed: this row's own root
          carries `transform` (dnd-kit's `CSS.Transform.toString`), and any
          `transform` other than `none` makes its element the containing
          block for `position: fixed` descendants — exactly like `position:
          absolute` would behave. That silently re-scoped this menu's
          `fixed` positioning to THIS row's own stacking context instead of
          the viewport, so any row rendered later in the DOM (further down
          the list) painted its own stacking context on top of the menu
          regardless of `z-20` — z-index only wins comparisons within the
          SAME stacking context, never across two different ones. A portal
          sidesteps the whole problem: the menu becomes a direct child of
          `<body>`, with no transformed ancestor to get trapped inside. */}
      {menuPosition &&
        createPortal(
          <div
            ref={menuRef}
            // `position: fixed` stays in the className (not menuStyle) so
            // the FIRST render — before useLayoutEffect has measured
            // anything, menuStyle is still `{}` — is already positioned
            // relative to the viewport, not in normal document flow. A
            // menu measured while sitting in-flow (full body width) would
            // report a wrong, much wider rect than its actual rendered
            // size, corrupting the very measurement the flip logic depends
            // on. `left`/`top` fall back to the raw click coordinate
            // first, then menuStyle's own (possibly flipped) values win
            // once useLayoutEffect has measured — imperceptible, since
            // that happens before paint.
            style={{ left: menuPosition.x, top: menuPosition.y, ...menuStyle }}
            className="fixed z-20 w-44 rounded-md border bg-white py-1 shadow-lg dark:border-gray-700 dark:bg-gray-800"
          >
            <button
              onClick={() => {
                setMenuPosition(null)
                onCancel()
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-gray-600 hover:bg-gray-50 dark:text-gray-300 dark:hover:bg-gray-700"
            >
              <X className="h-3.5 w-3.5" />
              Cancelar
            </button>
            <button
              onClick={() => {
                setMenuPosition(null)
                onMoveToTomorrow()
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-gray-600 hover:bg-gray-50 dark:text-gray-300 dark:hover:bg-gray-700"
            >
              <CalendarClock className="h-3.5 w-3.5" />
              Mover a mañana
            </button>
            <button
              onClick={() => {
                setMenuPosition(null)
                onMoveToThisWeek()
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-gray-600 hover:bg-gray-50 dark:text-gray-300 dark:hover:bg-gray-700"
            >
              <CalendarClock className="h-3.5 w-3.5" />
              Mover a esta semana
            </button>
            <button
              onClick={() => {
                setMenuPosition(null)
                onDelete()
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/30"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Eliminar
            </button>
          </div>,
          document.body,
        )}
    </div>
  )
}

/**
 * Click-to-edit duration badge — Samuel, 2026-09-14: "recuperar la función
 * de asignar un estimado de tiempo a las acciones." Follows the same
 * click-to-edit shape as the title next to it, just with its own small
 * popover instead of swapping in place — a bare number with no unit reads
 * ambiguously inline ("30" could be anything), so the input needs the "min"
 * label INSIDE the editing state, which a plain inline swap has no room for
 * at this badge's size.
 */
function EstimateBadge({
  minutes,
  onChange,
}: {
  minutes: number | null
  onChange: (nextMinutes: number | null) => void
}) {
  const [isEditing, setIsEditing] = React.useState(false)
  const [draft, setDraft] = React.useState('')
  const inputRef = React.useRef<HTMLInputElement>(null)

  const startEditing = () => {
    setDraft(minutes != null ? String(minutes) : '')
    setIsEditing(true)
  }

  // Focuses the instant the popover mounts — same "click to edit, type
  // immediately" expectation EditableText's own click-to-edit already sets
  // for the title right next to this badge.
  React.useEffect(() => {
    if (isEditing) inputRef.current?.focus()
  }, [isEditing])

  const commit = () => {
    setIsEditing(false)
    const trimmed = draft.trim()
    if (trimmed === '') {
      if (minutes != null) onChange(null) // cleared — only a real change writes
      return
    }
    const parsed = Number(trimmed)
    if (!Number.isFinite(parsed) || parsed <= 0) return // invalid input — silently discarded, same as leaving the field as it was
    if (parsed !== minutes) onChange(Math.round(parsed))
  }

  if (isEditing) {
    return (
      <span
        className="inline-flex shrink-0 items-center gap-1 rounded border border-emerald-300 bg-white px-1 py-0.5 text-[10px] dark:border-emerald-700 dark:bg-gray-900"
        onClick={(e) => e.stopPropagation()}
      >
        <input
          ref={inputRef}
          type="number"
          min={0}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              commit()
            } else if (e.key === 'Escape') {
              setIsEditing(false)
            }
          }}
          placeholder="0"
          className="w-10 bg-transparent text-gray-700 outline-none dark:text-gray-200"
        />
        min
      </span>
    )
  }

  // Silence means nothing to say (Badges' own rule, elsewhere in this
  // file) — an unestimated item shows a faint "+" affordance rather than
  // nothing at all, since this is the one badge meant to be clicked into
  // existence rather than only edited once already present.
  return (
    <button
      onClick={(e) => {
        e.stopPropagation()
        startEditing()
      }}
      title={minutes != null ? 'Cambiar estimación' : 'Asignar una estimación de tiempo'}
      className={cn(
        'inline-flex shrink-0 items-center gap-0.5 rounded px-1 py-0.5 text-[10px] font-medium transition-colors',
        minutes != null
          ? 'text-gray-400 hover:bg-gray-100 dark:text-gray-500 dark:hover:bg-gray-700'
          : 'text-transparent group-hover:text-gray-300 hover:!bg-gray-100 hover:!text-gray-500 dark:group-hover:text-gray-600',
      )}
    >
      {minutes != null ? formatDuration(minutes) : '+ min'}
    </button>
  )
}
