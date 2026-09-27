'use client'

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { cn } from '@samuelaure/nau-ui/lib/utils'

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
  padding = 'px-2 py-1',
  rows = 3,
  label,
  singleLine = false,
  startInEditMode = false,
}: {
  value: string
  onSave: (next: string) => void
  placeholder?: string
  className?: string
  /**
   * Mounts already in edit mode, focused, cursor ready — no click needed.
   * Use case: Actions' "+ Add action" (`ActionsListView.tsx` via
   * `ActionRow`'s own `autoFocusTitle`) creates a blank row and wants the
   * standard "click to add, type immediately" flow every mainstream list
   * (Notion, Linear, Todoist) uses. Only read once, at mount (`useState`'s
   * initializer) — later prop changes don't reopen edit mode, so a caller
   * that keeps passing `true` past the first render doesn't re-focus and
   * fight whatever the user does next. `ActionRow` is the caller that
   * actually needs to know when this row's initial focus has been
   * consumed, and does so via its own `onAutoFocusConsumed`, not through
   * this prop.
   */
  startInEditMode?: boolean
  /**
   * Padding utility classes, applied identically to both the display div
   * and the textarea — a dedicated prop rather than folded into
   * `className` because two Tailwind classes touching the same property
   * (this component's own default padding vs. whatever a caller's
   * `className` tries to override it with) resolve by where the compiled
   * stylesheet happens to place the rule, not by order of appearance in
   * the class string — "just pass a padding override in className" is not
   * reliable. ActionRow.tsx hit exactly this: its own `px-1 py-0` in
   * `className` landed with different resolved padding on the div than on
   * the textarea, despite both going through the same `cn()` call.
   */
  padding?: string
  rows?: number
  label?: string
  singleLine?: boolean
}) {
  const [editing, setEditing] = useState(startInEditMode)
  const [draft, setDraft] = useState(value)
  const ref = useRef<HTMLTextAreaElement>(null)

  // `border-box` (this element's own default) draws the border *inside*
  // whatever `height` is assigned, but `scrollHeight` already excludes the
  // border from its own measurement — assigning `height: scrollHeight`
  // alone under-sizes the box by the border's total width. Measured live
  // (Playwright + a real Chromium instance): 2px, exactly the gap that
  // read as a "jump" between the display div (which has no such
  // adjustment to make — its height comes from content flow, not a
  // manual assignment) and this field. One function so both call sites
  // (typing, and entering edit mode) apply the same correction.
  const resizeToContent = (el: HTMLTextAreaElement) => {
    const { borderTopWidth, borderBottomWidth } = getComputedStyle(el)
    const borderHeight = parseFloat(borderTopWidth) + parseFloat(borderBottomWidth)
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight + borderHeight}px`
  }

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

  // useLayoutEffect, not useEffect: this runs synchronously after the DOM
  // mutation but before the browser paints. A plain useEffect here left a
  // real, visible frame where the textarea sat at its native rows=1
  // height (a browser's own metric for "one row," which doesn't
  // necessarily match this text's actual line-height) before this height
  // correction landed — the small "jump" reported switching into/out of
  // edit mode. Painting the corrected height in the same frame the
  // textarea itself first appears removes that frame entirely.
  useLayoutEffect(() => {
    if (!editing || !ref.current) return
    const el = ref.current
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
    resizeToContent(el)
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
          // Box model must match the textarea below exactly — same border
          // width (transparent here, real there), same `padding` prop,
          // same explicit `leading-normal` — or the block visibly shifts
          // the instant editing starts/ends, on top of whatever height
          // change the text itself causes. `leading-normal` matters
          // because a bare <div> and a <textarea> can resolve line-height
          // slightly differently even at the same font-size (some user-
          // agent stylesheets give form controls their own line-height,
          // which Tailwind's preflight doesn't always fully neutralize) —
          // pinning it explicitly on both removes that as a source of
          // drift instead of trusting it to match implicitly.
          'cursor-text whitespace-pre-wrap rounded-md border border-transparent leading-normal transition-colors',
          padding,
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
        resizeToContent(e.target)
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
        // `block`, not the `<textarea>` user-agent default of
        // `inline-block`: an inline-level box reserves room for its line's
        // descender below its own content (the same gap an <img> without
        // `vertical-align` leaves) — invisible on a bare textarea, but it
        // made this element's *parent* (a `flex-1` div that sizes to its
        // content) measure taller than the textarea's own content-box
        // height. Measured live: 28px parent vs. 22px textarea, a 6px gap
        // that showed up as the whole ActionRow growing by ~4px the
        // instant editing starts — not a padding/margin difference at all,
        // a display-mode one. The sibling display <div> below never had
        // this because it's already block-level.
        'block w-full resize-none overflow-hidden rounded-md border border-emerald-300 bg-white leading-normal outline-none',
        padding,
        'focus:border-emerald-500 dark:border-emerald-700 dark:bg-gray-900',
        className,
      )}
    />
  )
}
