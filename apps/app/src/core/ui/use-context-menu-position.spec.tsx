import { renderHook } from '@testing-library/react'
import { useContextMenuPosition } from './use-context-menu-position'

/**
 * jsdom lays out nothing for real — `getBoundingClientRect` always returns
 * zeros unless mocked. Every test here stubs the ref's own rect explicitly
 * (a fixed menu size) and `window.innerWidth`/`innerHeight` (the viewport),
 * exactly the two inputs the hook's own flip decision depends on.
 */
function mockRect(el: HTMLElement, width: number, height: number) {
  jest.spyOn(el, 'getBoundingClientRect').mockReturnValue({
    width,
    height,
    top: 0,
    left: 0,
    right: width,
    bottom: height,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  })
}

describe('useContextMenuPosition', () => {
  const originalInnerWidth = window.innerWidth
  const originalInnerHeight = window.innerHeight

  afterEach(() => {
    Object.defineProperty(window, 'innerWidth', { value: originalInnerWidth, configurable: true })
    Object.defineProperty(window, 'innerHeight', { value: originalInnerHeight, configurable: true })
  })

  it('returns an empty style when there is no origin (menu closed)', () => {
    const { result } = renderHook(() => useContextMenuPosition(null))
    expect(result.current.style).toEqual({})
  })

  it('opens downward/rightward at the exact click coordinate when the menu fits — Samuel, 2026-09-18: unchanged default behavior', () => {
    Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true })
    Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true })

    const { result, rerender } = renderHook(({ origin }) => useContextMenuPosition(origin), {
      initialProps: { origin: { x: 100, y: 100 } as { x: number; y: number } | null },
    })
    // The ref only exists once React has actually mounted a node under it
    // — attach a real element and re-run with the same origin so the
    // effect measures it.
    const el = document.createElement('div')
    document.body.appendChild(el)
    mockRect(el, 180, 200)
    ;(result.current.ref as React.MutableRefObject<HTMLDivElement | null>).current = el
    rerender({ origin: { x: 100, y: 100 } })

    expect(result.current.style).toMatchObject({ left: 100, top: 100 })
  })

  it('flips upward when the menu would overflow the bottom edge — the real bug: "se oculta parte de las opciones fuera de la pantalla"', () => {
    Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true })
    Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true })

    const { result, rerender } = renderHook(({ origin }) => useContextMenuPosition(origin), {
      initialProps: { origin: { x: 100, y: 750 } as { x: number; y: number } | null }, // near the bottom
    })
    const el = document.createElement('div')
    document.body.appendChild(el)
    mockRect(el, 180, 200) // 750 + 200 = 950 > 800 — genuinely overflows
    ;(result.current.ref as React.MutableRefObject<HTMLDivElement | null>).current = el
    rerender({ origin: { x: 100, y: 750 } })

    // Opens UPWARD from the click point — top is now above y=750, not below it.
    expect(result.current.style.top).toBe(750 - 200)
    expect(result.current.style.left).toBe(100) // x-axis unaffected, it fit
  })

  it('flips leftward when the menu would overflow the right edge — "si lo hago a la derecha, se tapa parte fuera del borde derecho"', () => {
    Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true })
    Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true })

    const { result, rerender } = renderHook(({ origin }) => useContextMenuPosition(origin), {
      initialProps: { origin: { x: 1200, y: 100 } as { x: number; y: number } | null }, // near the right edge
    })
    const el = document.createElement('div')
    document.body.appendChild(el)
    mockRect(el, 180, 200) // 1200 + 180 = 1380 > 1280 — genuinely overflows
    ;(result.current.ref as React.MutableRefObject<HTMLDivElement | null>).current = el
    rerender({ origin: { x: 1200, y: 100 } })

    expect(result.current.style.left).toBe(1200 - 180)
    expect(result.current.style.top).toBe(100) // y-axis unaffected, it fit
  })

  it('flips both axes at once when the click is near the bottom-right corner', () => {
    Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true })
    Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true })

    const { result, rerender } = renderHook(({ origin }) => useContextMenuPosition(origin), {
      initialProps: { origin: { x: 1200, y: 750 } as { x: number; y: number } | null },
    })
    const el = document.createElement('div')
    document.body.appendChild(el)
    mockRect(el, 180, 200)
    ;(result.current.ref as React.MutableRefObject<HTMLDivElement | null>).current = el
    rerender({ origin: { x: 1200, y: 750 } })

    expect(result.current.style.left).toBe(1200 - 180)
    expect(result.current.style.top).toBe(750 - 200)
  })

  it('clamps at an 8px margin rather than going negative when a flip would overshoot past the opposite edge', () => {
    // A tiny viewport where the menu (180x200) is wider/taller than the
    // viewport itself — flipping naively (origin - menuSize) would land at
    // a negative coordinate, pushing the menu off the OTHER edge instead
    // of just fitting it. The margin floor is what stops that.
    Object.defineProperty(window, 'innerWidth', { value: 200, configurable: true })
    Object.defineProperty(window, 'innerHeight', { value: 220, configurable: true })

    const { result, rerender } = renderHook(({ origin }) => useContextMenuPosition(origin), {
      initialProps: { origin: { x: 190, y: 210 } as { x: number; y: number } | null }, // near the corner
    })
    const el = document.createElement('div')
    document.body.appendChild(el)
    mockRect(el, 180, 200) // overflows both edges; flipping naively gives left: 10, top: 10 — still fits here, so push further
    ;(result.current.ref as React.MutableRefObject<HTMLDivElement | null>).current = el
    rerender({ origin: { x: 190, y: 210 } })

    // 190 - 180 = 10, 210 - 200 = 10 — both already >= the 8px margin, so
    // this particular case doesn't hit the clamp; asserting the exact
    // flipped values here pins the formula itself (origin - rect size),
    // which is what the clamp (`Math.max(margin, ...)`) wraps.
    expect(result.current.style.left).toBe(10)
    expect(result.current.style.top).toBe(10)
  })

  it('the clamp floor itself: a flip that would go negative is pulled back to the 8px margin', () => {
    Object.defineProperty(window, 'innerWidth', { value: 200, configurable: true })
    Object.defineProperty(window, 'innerHeight', { value: 220, configurable: true })

    // origin.x (150) - rect.width (180) = -30 — negative, so the clamp
    // must win: left should be `margin` (8), not -30.
    const { result, rerender } = renderHook(({ origin }) => useContextMenuPosition(origin), {
      initialProps: { origin: { x: 150, y: 100 } as { x: number; y: number } | null },
    })
    const el = document.createElement('div')
    document.body.appendChild(el)
    mockRect(el, 180, 50) // wide enough that 150 + 180 = 330 > 200 overflows right, but 150 - 180 < 0
    ;(result.current.ref as React.MutableRefObject<HTMLDivElement | null>).current = el
    rerender({ origin: { x: 150, y: 100 } })

    expect(result.current.style.left).toBe(8)
  })
})
