'use client'

import * as React from 'react'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { GripVertical, ChevronDown, ChevronRight, Check, X, CalendarClock, User, ArrowRight, Layers } from 'lucide-react'
import { cn } from '@9nau/ui/lib/utils'
import { EditableText } from '@/components/journal/EditableText'
import type { AgendaItem } from '@/hooks/use-agenda-api'

/** ~macOS/Notion/Linear's long-press threshold for "hold to reveal options" — not tunable per-instance; one feel across the app. */
const LONG_PRESS_MS = 500

export interface ActionRowMoveTarget {
  label: string
  onSelect: () => void
}

/**
 * One row in Actions' own list — not `AgendaRow` (agenda-view's occurrence
 * row: hour, habit glyph, no sub-action tree) and not `EditableItem`
 * (shared with Journal, carries `Dashboard.tsx`'s own HTML5-drag-and-drop
 * handler, which has a real bug — nau#107 — reassigning a note's status on
 * drop). Built fresh against Actions' own hooks per the layout Samuel
 * specified 2026-09-04:
 *
 *   [DnD 6 points]  [sub-action toggle]  [checkmark]  [title]  [N sub-items]                [calendar] [person] [>]
 *
 * Left cluster and right cluster are visually separate groups — the gap
 * between them is a `flex-1` on this row's own root (BlockToolbar.tsx
 * already worked out why a wrapper div doesn't achieve this on its own:
 * the component whose internal `ml-auto` needs to push against real space
 * must itself take `flex-1`, not a div around it).
 *
 * Reordering uses `@dnd-kit/sortable`, the same library and pattern
 * `AgendaRow.tsx`/`AgendaView.tsx` already use in production (in
 * quarantine under the "AgendaView" tab, but the mechanism itself is
 * proven) — not HTML5 native drag-and-drop, which is what the buggy
 * `Dashboard.tsx` handler uses.
 */
export function ActionRow({
  item,
  hasChildren,
  childCount,
  childrenExpanded,
  onToggleChildrenExpanded,
  onToggleComplete,
  onCancel,
  onMoveToTomorrow,
  onMoveToThisWeek,
  onTitleChange,
  onOpenInBlockEditor,
  onMoveTo,
  onAssign,
  level = 0,
  dropIndicator = null,
}: {
  item: AgendaItem
  hasChildren: boolean
  /** Direct children count in the current list — 0 renders no counter, matching Badges' "silence means nothing to say" rule elsewhere in this codebase. */
  childCount: number
  childrenExpanded: boolean
  onToggleChildrenExpanded: () => void
  onToggleComplete: (done: boolean) => void
  onCancel: () => void
  onMoveToTomorrow: () => void
  onMoveToThisWeek: () => void
  onTitleChange: (nextTitle: string) => void
  onOpenInBlockEditor: () => void
  /** Calendar icon — "move to" a period/project. Disabled placeholder until nau#149's hierarchical navigator lands (this is Actions' own copy of the same gap ActionsSection.tsx's MoveTo already flags). */
  onMoveTo?: () => void
  /** Person icon — "assign to". No backend concept exists for this yet (confirmed: no assignee/assignedTo anywhere in @nau/actions or elsewhere) — always a disabled placeholder today. See nau#158. */
  onAssign?: () => void
  level?: number
  /**
   * Which drop zone the currently-dragged item (if any) is hovering,
   * computed by `ActionsListView` from the pointer's real position — not
   * derived here. `'above'`/`'below'` draw a thin insertion line;
   * `'on'` highlights the whole row (this is about to become the dragged
   * item's parent). `null` means nothing is being dragged over this row.
   */
  dropIndicator?: 'above' | 'below' | 'on' | null
}) {
  const id = `${item.blockId}@${item.occurrenceAt}`
  // No `disabled` here based on `dropIndicator` — a first attempt tried
  // that (disabling sort participation for the current "on" target alone),
  // but `useSortable`'s `disabled` only stops a row from being *picked up*,
  // not from having its own transform recalculated as a *neighbor* being
  // dragged makes way for it. The real fix lives in ActionsListView: no row
  // ever animates apart from another during a drag — the `strategy` passed
  // to `SortableContext` is unconditionally `() => null` — so there is no
  // live-reorder transform to fight with drag-into-nest in the first place;
  // `dropIndicator` is the only feedback during the gesture.
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id })

  const [isMenuOpen, setIsMenuOpen] = React.useState(false)
  const menuRef = React.useRef<HTMLDivElement>(null)
  const longPressTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  // Distinguishes "long-press fired, suppress the upcoming click-driven
  // toggle" from a normal short click — without this a long-press that
  // opens the menu would also immediately toggle completion underneath it.
  const longPressFired = React.useRef(false)

  React.useEffect(() => {
    if (!isMenuOpen) return
    const onPointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setIsMenuOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    return () => document.removeEventListener('mousedown', onPointerDown)
  }, [isMenuOpen])

  const clearLongPressTimer = () => {
    if (longPressTimer.current) {
      clearTimeout(longPressTimer.current)
      longPressTimer.current = null
    }
  }

  const handleCheckboxMouseDown = () => {
    longPressFired.current = false
    longPressTimer.current = setTimeout(() => {
      longPressFired.current = true
      setIsMenuOpen(true)
    }, LONG_PRESS_MS)
  }

  const handleCheckboxMouseUp = () => {
    clearLongPressTimer()
  }

  const handleCheckboxClick = (e: React.MouseEvent) => {
    e.preventDefault() // this is a <button>, not a real checkbox <input> — see below for why
    if (longPressFired.current) {
      // The long-press already opened the menu; this trailing click (from
      // the same press-release) must not also toggle completion.
      longPressFired.current = false
      return
    }
    onToggleComplete(!item.done)
  }

  return (
    <div
      ref={setNodeRef}
      // Read by ActionsListView's onDragStart to snapshot every row's
      // original (pre-drag, unshifted) rect — see the comment on
      // `originalRectsRef` there for why the snapshot matters.
      data-action-row-id={id}
      style={{ transform: CSS.Transform.toString(transform), transition, marginLeft: level > 0 ? '1.5rem' : 0 }}
      className={cn(
        'group relative flex items-center gap-2 rounded-lg px-2 py-1.5',
        'hover:bg-gray-50 dark:hover:bg-gray-800/60',
        isDragging && 'opacity-60 shadow-lg',
        item.done && 'opacity-60',
        // 'on': the whole row highlights — it's about to become the
        // dragged item's parent. 'above'/'below' get a thin insertion line
        // instead (rendered below, absolutely positioned) rather than a
        // background change, matching how every mainstream tree/list drag
        // (Notion, Linear, VSCode's explorer) distinguishes "into" from
        // "between".
        dropIndicator === 'on' && 'bg-emerald-50 ring-2 ring-emerald-400 dark:bg-emerald-950/30 dark:ring-emerald-600',
      )}
      onDoubleClick={(e) => {
        // "Anywhere else than the title text box and other component
        // features" — the title has its own onClick (EditableText) that
        // already stops this from reaching here while editing; the
        // interactive controls (drag handle, checkbox, expand toggle,
        // trailing icons) each stop propagation on their own events below,
        // so a bare double-click on the row's own background/padding is
        // what's left to reach this handler.
        onOpenInBlockEditor()
      }}
    >
      {dropIndicator === 'above' && (
        <div className="absolute -top-px left-2 right-2 h-0.5 rounded-full bg-emerald-500" />
      )}
      {dropIndicator === 'below' && (
        <div className="absolute -bottom-px left-2 right-2 h-0.5 rounded-full bg-emerald-500" />
      )}
      {/* [DnD 6 points] — visible only on hover, per spec. */}
      <button
        {...attributes}
        {...listeners}
        aria-label="Reordenar"
        className="shrink-0 cursor-grab touch-none text-transparent transition-colors hover:text-gray-500 active:cursor-grabbing group-hover:text-gray-300 dark:group-hover:text-gray-600 dark:hover:text-gray-400"
      >
        <GripVertical className="h-4 w-4" />
      </button>

      {/* [sub-action toggle icon] — before the checkmark, per spec. Always reserves its width (even with no children) so rows align in a column regardless of which rows have sub-actions. */}
      <button
        onClick={(e) => {
          e.stopPropagation()
          onToggleChildrenExpanded()
        }}
        disabled={!hasChildren}
        aria-label={childrenExpanded ? 'Colapsar sub-acciones' : 'Expandir sub-acciones'}
        className={cn(
          'shrink-0 rounded p-0.5 text-gray-400 transition-colors hover:bg-gray-100 dark:hover:bg-gray-700',
          !hasChildren && 'invisible',
        )}
      >
        {childrenExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
      </button>

      {/* [checkmark] — click toggles complete; hold opens Cancelar/Mover a mañana/Mover a esta semana. Rendered as a <button>, not <input type="checkbox">, because a native checkbox has no long-press affordance to build the hold-to-open-menu gesture on. */}
      <div ref={menuRef} className="relative shrink-0">
        <button
          onMouseDown={handleCheckboxMouseDown}
          onMouseUp={handleCheckboxMouseUp}
          onMouseLeave={handleCheckboxMouseUp}
          onClick={handleCheckboxClick}
          role="checkbox"
          aria-checked={item.done}
          aria-label={item.done ? 'Marcada como completada' : 'Marcar como completada'}
          className={cn(
            'flex h-4 w-4 items-center justify-center rounded-[3px] border transition-colors',
            item.done
              ? 'border-emerald-600 bg-emerald-600 text-white'
              : 'border-gray-300 bg-white hover:border-emerald-500 dark:border-gray-600 dark:bg-gray-900',
          )}
        >
          {item.done && <Check className="h-3 w-3" />}
        </button>

        {isMenuOpen && (
          <div className="absolute left-0 top-full z-20 mt-1 w-44 rounded-md border bg-white py-1 shadow-lg dark:border-gray-700 dark:bg-gray-800">
            <button
              onClick={() => {
                setIsMenuOpen(false)
                onCancel()
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-gray-600 hover:bg-gray-50 dark:text-gray-300 dark:hover:bg-gray-700"
            >
              <X className="h-3.5 w-3.5" />
              Cancelar
            </button>
            <button
              onClick={() => {
                setIsMenuOpen(false)
                onMoveToTomorrow()
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-gray-600 hover:bg-gray-50 dark:text-gray-300 dark:hover:bg-gray-700"
            >
              <CalendarClock className="h-3.5 w-3.5" />
              Mover a mañana
            </button>
            <button
              onClick={() => {
                setIsMenuOpen(false)
                onMoveToThisWeek()
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-gray-600 hover:bg-gray-50 dark:text-gray-300 dark:hover:bg-gray-700"
            >
              <CalendarClock className="h-3.5 w-3.5" />
              Mover a esta semana
            </button>
          </div>
        )}
      </div>

      {/* [title] — click to edit in-place; the rest of the row's double-click-to-open never fires from here (EditableText owns its own click). */}
      <div className="min-w-0 flex-1" onDoubleClick={(e) => e.stopPropagation()}>
        <EditableText
          value={item.title}
          onSave={onTitleChange}
          singleLine
          label="el título"
          padding="px-1 py-0"
          className={cn(
            'border-transparent bg-transparent text-sm text-gray-800 hover:bg-gray-100/70 dark:text-gray-200 dark:hover:bg-gray-700/40',
            item.done && 'text-gray-400 line-through dark:text-gray-500',
          )}
        />
      </div>

      {/* [number + sub-items icon] — right after the title, only when there's something to say. */}
      {childCount > 0 && (
        <span
          className="flex shrink-0 items-center gap-1 text-xs text-gray-400 dark:text-gray-500"
          title={`${childCount} sub-acción${childCount === 1 ? '' : 'es'}`}
        >
          <Layers className="h-3 w-3" />
          {childCount}
        </span>
      )}

      {/* Right cluster: calendar (move to) / person (assign) / open-in-BlockEditor. flex-1 above already opened the gap; this cluster just needs ml-auto is not itself required since the flex-1 wrapper (title's min-w-0 flex-1) plus this row's own items-center already produce the separation — see the width the title's flex-1 leaves. */}
      <div className="ml-auto flex shrink-0 items-center gap-1">
        <button
          onClick={(e) => {
            e.stopPropagation()
            onMoveTo?.()
          }}
          disabled={!onMoveTo}
          title={onMoveTo ? 'Mover a…' : 'Mover a… — próximamente (navegador jerárquico, nau#149)'}
          className={cn(
            'rounded p-1 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-700',
            !onMoveTo && 'cursor-not-allowed opacity-40 hover:bg-transparent hover:text-gray-400',
          )}
        >
          <CalendarClock className="h-4 w-4" />
        </button>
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
    </div>
  )
}
