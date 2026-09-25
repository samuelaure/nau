'use client'

import { useCallback, useMemo } from 'react'
import { useRouter, useSearchParams, usePathname } from 'next/navigation'
import { useGetNotes, type Note } from '@/references/use-notes'
import { Block } from '@samuelaure/nau-types'
import { useActiveWorkspaceId } from '@/core/identity/workspace-store'
import { useTrayContents, ROOT_TRAY_ID } from '@/gtd/use-gtd'
import { useNextActions } from '@/hooks/use-agenda-api'
import { BlockEditor } from '@/components/editor/BlockEditor'
import { BandejaGeneral } from '@/components/home/BandejaGeneral'
import { BandejaControls } from '@/components/home/BandejaControls'
import { ActionsPeriodStream } from '@/components/actions/ActionsPeriodStream'
import { BlockPeriodControls } from '@/components/blocks/BlockPeriodControls'
import { ReferencesPeriodStream } from '@/components/references/ReferencesPeriodStream'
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

/**
 * Static shape (no badge yet) — the actual `HOME_TABS` array rendered is
 * built inside the component below (`useMemo`, `actionsBadgeCount`
 * plugged into "acciones" specifically) so the "Acciones (#)" badge
 * (Samuel, 2026-09-18) can reflect live `useNextActions` data. Kept here,
 * module-level, only for `HOME_TAB_IDS` — the valid-tab-id check doesn't
 * need live counts, and a fresh array identity every render would
 * otherwise recompute that Set on every render for no reason.
 */
const HOME_TAB_SHAPE: Array<Pick<ContentTabDef<HomeTab>, 'id' | 'label'>> = [
  { id: 'overview', label: 'Overview' },
  { id: 'bandeja', label: 'Bandeja' },
  { id: 'acciones', label: 'Acciones' },
  { id: 'journal', label: 'Journal' },
  { id: 'references', label: 'References' },
  { id: 'ideas', label: 'Ideas' },
]

const HOME_TAB_IDS = new Set<string>(HOME_TAB_SHAPE.map((t) => t.id))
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

  // "Acciones (#)" badge — Samuel, 2026-09-18: a count per tab wherever
  // that tab's own "bandeja" has entries. Always fetched (not gated on
  // `activeTab === 'acciones'`) since the badge needs to show even while
  // looking at a DIFFERENT tab — that's the whole point of a badge,
  // catching attention before someone switches there on their own.
  //
  // Hidden from the TAB LABEL specifically while Acciones is the active
  // tab — Samuel, 2026-09-19: "cuando el usuario está en otra tab, el tab
  // con elementos en su bandeja muestra su badge counter junto a su
  // nombre... pero al abrirla, el badge se quita de allí para mostrarse en
  // el inbox icon." The count itself is unchanged (still fetched, still
  // real) — only WHERE it's drawn moves, to `BlockPeriodControls`'s own
  // `InboxToggle` (mounted in `tabControls` below, only while this tab is
  // active), so the same number is never shown in two places on screen at
  // once.
  //
  // `useNextActions`/`GET /agenda/next` mixes every schedulable kind
  // together (same root cause `PendingActionsSection`'s own 2026-09-20
  // generalization fixed) — filtered to `actions.item` here since this
  // badge is specifically the ACCIONES tab's own count, not a cross-domain
  // total; a References note ordered-but-unscheduled shouldn't inflate the
  // "Acciones (#)" label.
  const { data: nextActionsData } = useNextActions({ workspaceId: activeWorkspaceId ?? undefined })
  const actionsBadgeCount =
    activeTab === 'acciones' ? 0 : (nextActionsData?.items.filter((i) => i.type === 'actions.item').length ?? 0)

  const homeTabs = useMemo<Array<ContentTabDef<HomeTab>>>(
    () =>
      HOME_TAB_SHAPE.map((tab) =>
        tab.id === 'acciones' ? { ...tab, badgeCount: actionsBadgeCount } : tab,
      ),
    [actionsBadgeCount],
  )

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
        tabs={homeTabs}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        tabControls={
          activeTab === 'bandeja' ? (
            <BandejaControls />
          ) : activeTab === 'acciones' || activeTab === 'references' ? (
            // Same stream-wide scale/sub-periods/completed controls for
            // both tabs — Samuel asked for these applying to every visible
            // period regardless of which domain hydrates it (2026-09-11),
            // per BlockListView.tsx's own comment on why one shared store
            // is the right default until a real need says otherwise.
            // `activeTab` tells it which adapter's own `usePending`/
            // `pendingLabel` its InboxToggle should read (2026-09-20's own
            // bandeja generalization) — without it, the icon would keep
            // reading Actions' own data and label even on the References tab.
            <BlockPeriodControls activeTab={activeTab} />
          ) : undefined
        }
        breadcrumb={<Breadcrumb items={[{ id: 'home', label: 'Inicio', onClick: () => {} }]} />}
      />

      <div className="px-4 py-6 md:px-8">
        {activeTab === 'acciones' ? (
          // BlockRow/BlockListView (generalized 2026-09-16 from Actions' own
          // ActionRow/ActionsListView, built 2026-09-04 — see
          // tmp/flows/planning-scheduling-modal.md's "BlockListView"
          // section); ActionsPeriodStream/PeriodBlock (2026-09-06,
          // generalized to blocks/PeriodBlock same day as BlockListView) is
          // the jerárquico-expandible period-view container around it — one
          // collapsible PeriodBlock per visible day/week/etc., each holding
          // one ActionsListView, hydrated by Actions' own adapter.
          <ActionsPeriodStream />
        ) : activeTab === 'references' ? (
          // Same BlockListView/PeriodBlock/BlockPeriodStream machinery,
          // hydrated by References' own adapter (useReferencesAdapter) —
          // "más sencillo, obviamente" per Samuel's own framing: no manual
          // "+ Add" affordance (a note needs real content, unlike an empty
          // action; see useReferencesAdapter's own comment on `create`).
          // First mount of this tab — verify live that "Revisar referencias
          // pendientes"/"Revisar reference X" (the aggregate + an elevated
          // note, both real actions.item rows once they exist) show up on
          // the Acciones tab automatically, per Samuel's own explicit ask
          // that they should — nothing filters them out of useActionsAdapter,
          // but this was a hypothesis until verified in the browser, not a
          // confirmed fact.
          <ReferencesPeriodStream />
        ) : activeTab !== 'bandeja' ? (
          // Overview/Journal/Ideas are intentionally empty for now.
          // JournalView/SearchView/ProjectsView still exist, just not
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

