'use client'

import * as React from 'react'

/**
 * Keeps a cursor-anchored context menu inside the viewport — flips to open
 * upward/leftward instead of overflowing past the bottom/right edge.
 *
 * Samuel, 2026-09-18: "El menú que se despliega con las opciones siempre se
 * despliega hacia abajo... cuando se hace casi en el bottom de la pantalla,
 * se oculta parte de las opciones fuera de la pantalla. Debería abrirse
 * hacia arriba. Lo mismo si lo hago a la derecha, se tapa parte fuera del
 * borde derecho." Two real menus (`BlockRow.tsx`, `NoteCard.tsx`) had this
 * exact bug independently — both anchor a `position: fixed` menu at the
 * raw `{x, y}` click coordinate with no viewport check, per the
 * `onContextMenu={(e) => setMenuPosition({x: e.clientX, y: e.clientY})}`
 * pattern each established on its own. Pulled out once here rather than
 * fixed twice, so the two menus can't drift into two different flip
 * thresholds later.
 *
 * The menu's own size is only known AFTER it mounts (its content — how
 * many items, whether one wraps to two lines — decides its height, and
 * this hook has no opinion on that), so this measures the real rendered
 * node via `useLayoutEffect` (before paint, so there's no visible jump)
 * rather than guessing a fixed menu size up front.
 */
export function useContextMenuPosition(
  origin: { x: number; y: number } | null,
): { ref: React.RefObject<HTMLDivElement>; style: React.CSSProperties } {
  const ref = React.useRef<HTMLDivElement>(null)
  const [style, setStyle] = React.useState<React.CSSProperties>({})

  React.useLayoutEffect(() => {
    if (!origin || !ref.current) {
      setStyle({})
      return
    }
    const rect = ref.current.getBoundingClientRect()
    const margin = 8 // keeps the menu from touching the viewport edge exactly
    // Flip up/left only when the menu, opened normally from this origin,
    // would genuinely overflow — a menu that already fits downward/
    // rightward keeps opening that way rather than always flipping near an
    // edge it wouldn't actually cross.
    const overflowsBottom = origin.y + rect.height > window.innerHeight - margin
    const overflowsRight = origin.x + rect.width > window.innerWidth - margin

    setStyle({
      position: 'fixed',
      left: overflowsRight ? Math.max(margin, origin.x - rect.width) : origin.x,
      top: overflowsBottom ? Math.max(margin, origin.y - rect.height) : origin.y,
    })
    // Depends on `origin` alone, not the menu's own measured size — every
    // menu using this hook has fixed content once mounted (a static list
    // of actions, never something that reflows while open), so a fresh
    // measurement on each new `origin` (each new right-click) is enough;
    // re-running on every render's fresh `getBoundingClientRect()` object
    // would never settle, since that call returns a new object each time.
  }, [origin])

  return { ref, style }
}
