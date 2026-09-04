'use client'

import { useEffect, useRef, useState } from 'react'
import { cn } from '@9nau/ui/lib/utils'

/**
 * Text that becomes editable when clicked.
 *
 * Saves on blur and on Ctrl/Cmd+Enter; Escape restores what was there before.
 * Nothing is written when the text comes back unchanged, so opening an entry to
 * read it never marks it as edited — which matters, because an edit flag changes
 * which version of the entry the summaries read.
 *
 * `singleLine` (used by Actions' `ActionRow` — a title, never prose) starts
 * at one row instead of `rows` and saves on a plain Enter — no modifier
 * needed, since a one-line title has no reason to want a literal newline
 * the way journal prose does. Still a `<textarea>` either way (see the
 * comment above its render for why an `<input>` doesn't work here): all
 * other behavior (auto-resize, blur commits, Escape cancels, unchanged
 * text writes nothing) is identical.
 */
export function EditableText({
  value,
  onSave,
  placeholder = 'Vacío',
  className,
  rows = 3,
  label,
  singleLine = false,
}: {
  value: string
  onSave: (next: string) => void
  placeholder?: string
  className?: string
  rows?: number
  label?: string
  singleLine?: boolean
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(value)
  const ref = useRef<HTMLTextAreaElement>(null)

  // The value can change underneath while not editing — another device, a
  // regenerated summary. Adopting it mid-edit would delete what is being
  // typed. Only reacts to `value` itself changing, not to `editing`
  // flipping: `commit()` sets `editing` false in the same tick it calls
  // `onSave`, whose mutation hasn't resolved yet — if this effect also
  // re-ran on the `editing` transition, `value` would still read the old
  // prop, and this would immediately stamp `draft` back to it, undoing the
  // "commit shows what was just typed" behavior in the display case below.
  useEffect(() => {
    if (!editing) setDraft(value)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value])

  useEffect(() => {
    if (!editing || !ref.current) return
    const el = ref.current
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [editing])

  const commit = () => {
    setEditing(false)
    const next = draft.trim()
    if (next === value.trim()) return
    onSave(next)
  }

  const cancel = () => {
    setDraft(value)
    setEditing(false)
  }

  if (!editing) {
    // `draft`, not `value`: `commit()` leaves edit mode immediately (see
    // below), before `onSave`'s mutation round-trips and the parent
    // re-renders with the real, saved `value`. Showing `value` here for
    // that gap flashed the *old* text back for an instant right after
    // committing new text — display shows the same text the field just
    // held, and `draft` is kept in sync with `value` the moment editing
    // ends (the effect above), so this is never stale once a save
    // actually lands.
    return (
      <div
        onClick={() => setEditing(true)}
        title={label ? `Editar ${label}` : 'Editar'}
        className={cn(
          // border-transparent: the textarea below has a real 1px border:
          // without a same-width transparent one here, the box's content
          // area shifts by that width the moment editing starts/ends, on
          // top of whatever height change the text itself causes.
          'cursor-text whitespace-pre-wrap rounded-md border border-transparent -mx-1 px-1 py-0.5 transition-colors',
          'hover:bg-gray-100/70 dark:hover:bg-gray-700/40',
          !draft && 'italic text-gray-400 dark:text-gray-500',
          className,
        )}
      >
        {draft || placeholder}
      </div>
    )
  }

  // A plain <input> was the first cut for singleLine, but an <input> can't
  // wrap text — the display state above wraps long text across lines
  // (whitespace-pre-wrap), so switching to a single-line, horizontally-
  // scrolling <input> on edit changed the block's own height and hid
  // whatever text scrolled off-screen, forcing a scroll to reach the end
  // to keep typing. A <textarea> that auto-resizes (same mechanism the
  // multi-line case already uses) wraps identically to the display div in
  // both states — the same rows=1 starting point, grown by content, with
  // `resize-none` and `overflow-hidden` so it never shows its own
  // scrollbar or drag handle. singleLine only changes what key commits.
  return (
    <textarea
      ref={ref}
      value={draft}
      rows={singleLine ? 1 : rows}
      onChange={(e) => {
        setDraft(e.target.value)
        e.target.style.height = 'auto'
        e.target.style.height = `${e.target.scrollHeight}px`
      }}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          cancel()
        }
        // Title (singleLine): plain Enter commits — no reason to want a
        // literal newline in a title. Prose (multi-line): needs the
        // Ctrl/Cmd modifier so Enter alone still types one.
        const commits = singleLine ? e.key === 'Enter' : e.key === 'Enter' && (e.metaKey || e.ctrlKey)
        if (commits) {
          e.preventDefault()
          commit()
        }
      }}
      className={cn(
        'w-full resize-none overflow-hidden rounded-md border border-emerald-300 bg-white px-2 py-1 outline-none',
        'focus:border-emerald-500 dark:border-emerald-700 dark:bg-gray-900',
        className,
      )}
    />
  )
}
