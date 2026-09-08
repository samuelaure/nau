'use client'

import { useCallback, useMemo } from 'react'
import { useRouter, useSearchParams, usePathname } from 'next/navigation'
import { useGetNotes, type Note } from '@/references/use-notes'
import { Block } from '@9nau/types'
import { useActiveWorkspaceId } from '@/core/identity/workspace-store'
import { useTrayContents, ROOT_TRAY_ID } from '@/gtd/use-gtd'
import { BlockEditor } from '@/components/editor/BlockEditor'
import { BandejaGeneral } from '@/components/home/BandejaGeneral'
import { BandejaControls } from '@/components/home/BandejaControls'
import { ActionsPeriodStream } from '@/components/actions/ActionsPeriodStream'
import { ActionsPeriodControls } from '@/components/actions/ActionsPeriodControls'
import { ContentTopBar, type ContentTabDef } from '@/core/shell/content-topbar'
import { Breadcrumb } from '@/core/shell/breadcrumb'

/**
 * Adapts a `Note` onto the `Block` shape `BandejaGeneral` expects.
 *
 * Deliberately local and disposable rather than a change to `BandejaGeneral`
 * itself — the only reason this exists at all is that `BandejaGeneral` was
 * built against the generic `Block` shape back when Bandeja read from the
 * same polymorphic blocks endpoint Journal/Actions did too. It can be
 * deleted the day `BandejaGeneral`/`NoteGrid` are rebuilt to read `Note`
 * natively (nau#136's remaining scope).
 */
function noteToBlock(note: Note): Block {
  return {
    id: note.id,
    type: 'note',
    properties: {
      text: note.properties.content,
      title: note.properties.title,
      sortOrder: note.properties.sortOrder,
    },
    parentId: note.parentId,
    uuid: note.uuid,
    source: note.source,
    sourceRef: note.sourceRef,
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
    deletedAt: null,
  }
}

type HomeTab = 'overview' | 'bandeja' | 'acciones' | 'journal' | 'references' | 'ideas'

const HOME_TABS: Array<ContentTabDef<HomeTab>> = [
  { id: 'overview', label: 'Overview' },
  { id: 'bandeja', label: 'Bandeja' },
  { id: 'acciones', label: 'Acciones' },
  { id: 'journal', label: 'Journal' },
  { id: 'references', label: 'References' },
  { id: 'ideas', label: 'Ideas' },
]

const HOME_TAB_IDS = new Set<string>(HOME_TABS.map((t) => t.id))
const DEFAULT_HOME_TAB: HomeTab = 'overview'

/** Bare `/home` (no `?tab=`) means Overview; an unrecognized value falls back to Overview too, rather than 404ing or silently picking Bandeja. */
function parseHomeTab(raw: string | null): HomeTab {
  if (raw && HOME_TAB_IDS.has(raw)) return raw as HomeTab
  return DEFAULT_HOME_TAB
}

export default function HomePage() {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const activeTab = parseHomeTab(searchParams.get('tab'))
  // Overview is the implicit default and never appears in the URL — landing
  // on it keeps the address bar at bare `/home`, matching what a fresh visit
  // already looks like instead of immediately rewriting it to `?tab=overview`.
  const setActiveTab = useCallback(
    (tab: HomeTab) => {
      const params = new URLSearchParams(searchParams.toString())
      if (tab === DEFAULT_HOME_TAB) params.delete('tab')
      else params.set('tab', tab)
      const query = params.toString()
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false })
    },
    [router, pathname, searchParams],
  )
  const activeWorkspaceId = useActiveWorkspaceId()

  const {
    data: notesData,
    isLoading: notesLoading,
    isError: notesError,
  } = useGetNotes({ workspaceId: activeWorkspaceId })
  const {
    data: rootTray,
    isLoading: trayLoading,
    isError: trayError,
  } = useTrayContents({ trayId: ROOT_TRAY_ID, workspaceId: activeWorkspaceId })

  const isLoading = notesLoading || trayLoading
  const isError = notesError || trayError

  // Bandeja shows only what's actually still in naŭ's root tray — notes
  // that were captured through GTD and not yet processed/ordered out. Not
  // every References note qualifies: one created before this wiring
  // existed, or through a path that bypasses GTD capture entirely, never
  // got a `gtd.capture` movement recorded and so never entered any tray
  // (see nau#153's GTD follow-up — this used to show every note
  // unconditionally, which is a real behavior difference, not cosmetic).
  const trayNotes = useMemo(() => {
    const notes = (notesData ?? []).map(noteToBlock)
    const trayBlockIds = new Set(rootTray?.blockIds ?? [])
    return notes.filter((note) => trayBlockIds.has(note.id))
  }, [notesData, rootTray])

  return (
    <div>
      <ContentTopBar
        title="Inicio"
        tabs={HOME_TABS}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        tabControls={
          activeTab === 'bandeja' ? (
            <BandejaControls />
          ) : activeTab === 'acciones' ? (
            <ActionsPeriodControls />
          ) : undefined
        }
        breadcrumb={<Breadcrumb items={[{ id: 'home', label: 'Inicio', onClick: () => {} }]} />}
      />

      <div className="px-4 py-6 md:px-8">
        {activeTab === 'acciones' ? (
          // ActionRow/ActionsListView, built 2026-09-04 per the layout spec
          // in tmp/flows/IMPLEMENTATION-PLAN.md §4; ActionsPeriodStream/
          // PeriodBlock (2026-09-06) is the jerárquico-expandible period-view
          // container around it — one collapsible PeriodBlock per visible
          // day/week/etc., each holding one ActionsListView.
          <ActionsPeriodStream />
        ) : activeTab !== 'bandeja' ? (
          // Overview/Journal/References/Ideas are intentionally empty for
          // now. JournalView/SearchView/ProjectsView still exist, just not
          // mounted onto any tab yet.
          <div className="mx-auto max-w-6xl py-16 text-center text-sm text-gray-400 dark:text-gray-500">
            Próximamente.
          </div>
        ) : isLoading ? (
          <div className="mt-10 text-center text-gray-500 dark:text-gray-400">Loading data...</div>
        ) : isError ? (
          <div className="mt-10 text-center text-red-500">Failed to load data. Please try again later.</div>
        ) : (
          <div className="mx-auto max-w-6xl">
            <BlockEditor />
            <BandejaGeneral notes={trayNotes} />
          </div>
        )}
      </div>
    </div>
  )
}

