import type { Metadata, Viewport } from 'next'
import { Inter as FontSans } from 'next/font/google'
import { cn } from '@samuelaure/nau-ui/lib/utils'
import { AppProvider } from '@/providers/app-provider'
import './globals.css'
import React from 'react'

const fontSans = FontSans({
  subsets: ['latin'],
  variable: '--font-sans',
})

export const metadata: Metadata = {
  title: '9naŭ',
  description: 'Life & business growth',
  manifest: '/manifest.json',
}

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#ffffff' },
    { media: '(prefers-color-scheme: dark)', color: '#030712' } // gray-950
  ],
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
}

/**
 * Applies the `dark` class, and now also a `sidebar-collapsed` class, before
 * the first paint, synchronously — not in a React effect, which would only
 * run after hydration and produce exactly the flash this exists to avoid
 * (confirmed as the actual complaint: refreshing at night briefly shows
 * light before shell-store.ts's hydrateFromStorage runs; refreshing with the
 * sidebar collapsed briefly showed it expanded, then snapping shut, for the
 * same reason). Inline and blocking is the standard fix for this class of
 * problem precisely because nothing else runs early enough — React's own
 * state can only correct the DOM after it already committed one frame.
 *
 * `sidebar-collapsed`'s corresponding CSS lives in globals.css and only
 * governs the very first paint: it sets the aside's width and the main
 * content's margin directly, with no dependency on React having mounted at
 * all, since `AppShell`/`Sidebar` don't exist yet when this script runs.
 * `shell-store.ts`'s `isSidebarOpen` still owns the real state and every
 * update after mount (its own inline styles there take over and this class
 * becomes moot the moment React's first render commits) — this only has to
 * get the very first frame right.
 *
 * Collapsed is the default (`nau:sidebar-open` unset or absent) — the
 * opposite convention from theme's "dark is the default, light opts out."
 * Samuel's explicit call: a flash is unavoidable one way or the other
 * whenever the two states disagree (this script cannot know the shell
 * store's default without duplicating its logic, and duplicating it here
 * would drift the day one of them changes), so better that the rare flash
 * is "opens" (a previously-open sidebar, expanding into view) than "closes"
 * (collapsing out from under something the user was already reading).
 *
 * Dark is the default (`nau:theme` unset or absent) — light is the opt-out
 * now, not the other way around. `suppressHydrationWarning` on `<html>`
 * above tells React this element's attributes are deliberately allowed to
 * differ between server and client markup, which they always will here:
 * the server never knows the visitor's stored preference.
 */
const themeScript = `
(function () {
  try {
    var stored = localStorage.getItem('nau:theme');
    if (stored !== 'light') document.documentElement.classList.add('dark');
  } catch (e) {}
  try {
    var sidebar = localStorage.getItem('nau:sidebar-open');
    if (sidebar !== 'open') document.documentElement.classList.add('sidebar-collapsed');
  } catch (e) {}
})();
`

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className={cn('bg-background font-sans antialiased', fontSans.variable)}>
        <AppProvider>{children}</AppProvider>
      </body>
    </html>
  )
}
