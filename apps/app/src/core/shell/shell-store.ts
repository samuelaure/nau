import { create } from 'zustand'
import { readPersisted } from '@/lib/state/persisted-field'

/**
 * How the frame around the content is arranged.
 *
 * Only preferences that are true regardless of what is being shown belong
 * here. Anything that depends on the current module's data or its way of
 * presenting time is that module's, not the shell's — the old `ui-store`
 * failed this test by holding `activeView` (now the URL's job) and
 * `searchQuery` (now the search capability's).
 */

const THEME_KEY = 'nau:theme'
const NOTES_VIEW_MODE_KEY = 'nau:notes-view-mode'
const SIDEBAR_OPEN_KEY = 'nau:sidebar-open'

type NotesViewMode = 'grid' | 'list'

interface ShellState {
  isSidebarOpen: boolean
  isDarkMode: boolean
  /** Keep's grid/list toggle for the notes tray — a display preference, not tied to any one module's data. */
  notesViewMode: NotesViewMode
  toggleSidebar: () => void
  toggleDarkMode: () => void
  setNotesViewMode: (mode: NotesViewMode) => void
  /** Pulls in whatever was persisted, once mounted client-side. See the comment below for why this can't happen at store-creation time. */
  hydrateFromStorage: () => void
}

/**
 * `isDarkMode` starts `true` and `isSidebarOpen` starts `false` here —
 * each matching the same-named class the inline script in `app/layout.tsx`
 * applies before first paint (`dark`, `sidebar-collapsed`), so React's own
 * first render agrees with what's already on screen instead of fighting it
 * a frame later. Without that script, starting the store at these defaults
 * would only move the flash from "briefly wrong on screen" to "server
 * always renders one way, client always the other," since the server can
 * never read `localStorage` — the script is what actually prevents the
 * flash; these defaults just keep React's first render consistent with it.
 *
 * The two defaults encode opposite conventions on purpose: dark is the
 * default unless the visitor opted into light (light is rarer and a
 * deliberate choice); collapsed is the default unless the visitor
 * explicitly opened the sidebar (Samuel's call, 2026-09-05 — see
 * layout.tsx's script comment for why "opens" was chosen as the direction
 * the unavoidable flash goes, over "closes").
 *
 * `notesViewMode` has no such script (it doesn't affect first paint the
 * same way — nothing above the fold depends on it) and stays SSR-safe at
 * its light/grid default: reading `localStorage` inside `create()`'s
 * initializer runs at module-evaluation time, before React reconciles
 * against the server's markup, and a mismatch there is a real hydration
 * error (confirmed via the grid/list icon's own `<svg>` failing to match).
 * `hydrateFromStorage`, called from `AppShell`'s mount effect, corrects
 * all three fields to their real persisted values after the first paint is
 * already committed and matched.
 */
export const useShellStore = create<ShellState>((set) => ({
  isSidebarOpen: false,
  isDarkMode: true,
  notesViewMode: 'grid',

  toggleSidebar: () =>
    set((state) => {
      const isSidebarOpen = !state.isSidebarOpen
      if (typeof window !== 'undefined') {
        localStorage.setItem(SIDEBAR_OPEN_KEY, isSidebarOpen ? 'open' : 'closed')
      }
      return { isSidebarOpen }
    }),

  toggleDarkMode: () =>
    set((state) => {
      const isDarkMode = !state.isDarkMode
      if (typeof window !== 'undefined') {
        localStorage.setItem(THEME_KEY, isDarkMode ? 'dark' : 'light')
        document.documentElement.classList.toggle('dark', isDarkMode)
      }
      return { isDarkMode }
    }),

  setNotesViewMode: (mode) =>
    set(() => {
      if (typeof window !== 'undefined') {
        localStorage.setItem(NOTES_VIEW_MODE_KEY, mode)
      }
      return { notesViewMode: mode }
    }),

  hydrateFromStorage: () => {
    if (typeof window === 'undefined') return
    // Same rule as the inline script in app/layout.tsx: dark unless the
    // visitor explicitly opted into light. Keeping both in sync matters —
    // this store disagreeing with the script would mean the class the
    // script already applied gets flipped back off a moment later.
    const isDarkMode = localStorage.getItem(THEME_KEY) !== 'light'
    const notesViewMode = readPersisted<NotesViewMode>(
      NOTES_VIEW_MODE_KEY,
      (v): v is NotesViewMode => v === 'grid' || v === 'list',
      'grid',
    )
    // Opposite of theme's rule: default collapsed unless the visitor
    // explicitly opened it — see the store's own top comment for why. A
    // first-ever visit (nothing stored) lands collapsed, matching
    // layout.tsx's inline script.
    const isSidebarOpen = localStorage.getItem(SIDEBAR_OPEN_KEY) === 'open'
    document.documentElement.classList.toggle('dark', isDarkMode)
    set({ isDarkMode, notesViewMode, isSidebarOpen })
  },
}))
