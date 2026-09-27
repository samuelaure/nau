import { useState, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { Block, UpdateBlockDto } from '@samuelaure/nau-types'
import { cn } from '@samuelaure/nau-ui/lib/utils'
import { CheckSquare, BookOpen, Bookmark, Trash2 } from 'lucide-react'
import { useDashboardStore } from '@/lib/state/dashboard-store'
import { useUpdateNote, useDeleteNote } from '@/references/use-notes'
import { useOrder } from '@/gtd/use-gtd'
import { useActiveWorkspaceId } from '@/core/identity/workspace-store'
import { notify } from '@/core/notifications/notifications-store'
import { BlockBottomBar } from '@/components/editor/BlockBottomBar'
import { BlockEditor } from '@/components/editor/BlockEditor'
import { useContextMenuPosition } from '@/core/ui/use-context-menu-position'

interface NoteCardProps {
  note: Block
}

export function NoteCard({ note }: NoteCardProps) {
  const { setDraggedItem, draggedItem } = useDashboardStore((s) => ({
    setDraggedItem: s.actions.setDraggedItem,
    draggedItem: s.draggedItem,
  }))
  const [isEditorOpen, setIsEditorOpen] = useState(false)
  const activeWorkspaceId = useActiveWorkspaceId()

  // Domain hooks for update/delete. The note passes through the Block bridge for now
  // because the page-level data fetch is still via /blocks (nau#136). Once the
  // page migrates to useGetNotes the prop will be Note, not Block, and the
  // workspaceId will come from note.workspaceId directly.
  const updateNote = useUpdateNote(activeWorkspaceId)
  const deleteNote = useDeleteNote(activeWorkspaceId)
  const order = useOrder()

  // Where the right-click menu opens — cursor position, not anchored to
  // any one control on the card. `null` means closed. Samuel, 2026-09-17:
  // "quiero agregar un right-click menú en tab Bandeja para Eliminar y
  // asignar type" — same interaction pattern BlockRow.tsx already
  // established for Actions/References rows (right-click anywhere on the
  // row, cursor-anchored menu), applied here for consistency rather than
  // inventing a second convention for "assign a type to a captured note".
  const [menuPosition, setMenuPosition] = useState<{ x: number; y: number } | null>(null)
  // Flips the menu up/left instead of overflowing the viewport's
  // bottom/right edge — Samuel, 2026-09-18. Same bug, same fix as
  // BlockRow.tsx's own context menu — see the hook's own comment.
  const { ref: menuRef, style: menuStyle } = useContextMenuPosition(menuPosition)

  useEffect(() => {
    if (!menuPosition) return
    const onPointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuPosition(null)
    }
    document.addEventListener('mousedown', onPointerDown)
    return () => document.removeEventListener('mousedown', onPointerDown)
  }, [menuPosition, menuRef])

  const handleDragStart = (e: React.DragEvent) => {
    e.dataTransfer.setData('text/plain', note.id)
    e.dataTransfer.effectAllowed = 'move'
    setDraggedItem(note)
  }

  const handleDragEnd = () => {
    setDraggedItem(null)
  }

  return (
    <div
      draggable
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onContextMenu={(e) => {
        // Whole card is the target, matching BlockRow.tsx's own
        // right-click convention — not just one control on it.
        // `preventDefault` stops the browser's own native menu from
        // appearing underneath, same reasoning that fix needed there.
        e.preventDefault()
        setMenuPosition({ x: e.clientX, y: e.clientY })
      }}
      className={cn(
        'bg-card border rounded-lg shadow-sm cursor-pointer break-inside-avoid group relative flex flex-col',
        draggedItem?.id === note.id ? 'opacity-50' : 'opacity-100'
      )}
    >
      <div onClick={() => setIsEditorOpen(true)} className="p-4 flex-grow">
        {Boolean(note.properties.title) && (
          <p className="mb-1 text-sm font-medium text-card-foreground break-words">
            {note.properties.title as string}
          </p>
        )}
        <p className="whitespace-pre-wrap text-sm text-card-foreground break-words max-h-80 overflow-hidden">
          {(note.properties.text ?? note.properties.content ?? '') as string}
        </p>
      </div>
      {/* The exact same bottom bar BlockEditor's open editor renders — see
          BlockBottomBar.tsx. showClose=false: nothing is open here. */}
      <div className="px-2 pb-2 opacity-0 transition-opacity group-hover:opacity-100">
        <BlockBottomBar blockId={note.id} onDelete={() => deleteNote.mutate(note.id)} showClose={false} />
      </div>

      {/*
        Mounted locally, not through a global editingNote store — that
        indirection (NoteCard writes an id to dashboard-store, a separately-
        mounted EditNoteModal in AppProvider reads it back out and renders
        BlockEditor) was legacy wiring left over from when BlockEditorModal/
        EditNoteModal were their own editors and needed a shared place to
        live; nothing else ever read editingNote. EditableItem already
        proved the simpler shape works (local isModalOpen state, BlockEditor
        mounted right where the click happened) — this brings NoteCard in
        line with it. onMouseDown, not onClick: the click above already
        opens the editor via onClick, and a plain onClick here would fire
        after it on the same event in a way that reads as fragile; stopping
        propagation on this div keeps the two independent regardless.
      */}
      {isEditorOpen && (
        <div onClick={(e) => e.stopPropagation()}>
          <BlockEditor
            mode="overlay"
            block={note}
            onClose={() => setIsEditorOpen(false)}
            onUpdate={(id, dto: UpdateBlockDto) => {
              const props = dto.properties as Record<string, unknown> | undefined
              const body = {
                title: (props?.title as string | null) ?? null,
                content: (props?.text as string) ?? '',
              }
              // BlockEditor already closed by the time this fires (nau#153)
              // — a failure here can only be reported after the fact.
              updateNote.mutate(
                { id, body },
                {
                  onError: () =>
                    notify({
                      tone: 'error',
                      message: 'No se pudo guardar la edición de la nota.',
                      action: { label: 'Reintentar', onClick: () => updateNote.mutate({ id, body }) },
                    }),
                },
              )
            }}
            onDelete={(id) => {
              setIsEditorOpen(false)
              deleteNote.mutate(id, {
                onError: () =>
                  notify({
                    tone: 'error',
                    message: 'No se pudo eliminar la nota.',
                    action: { label: 'Reintentar', onClick: () => deleteNote.mutate(id) },
                  }),
              })
            }}
          />
        </div>
      )}

      {/* Right-click menu — Es Acción/Journal, Eliminar. Portaled
          to document.body, not a sibling here — this card sits inside
          `NoteGrid`'s own masonry/grid layout, which (like ActionRow.tsx's
          own dnd-kit transform) is a real risk of becoming a `position:
          fixed` containing block for descendants; portaling sidesteps that
          class of bug outright rather than auditing every ancestor's own
          CSS for a transform. See BlockRow.tsx's own comment for the full
          root-cause story that first surfaced this. */}
      {menuPosition &&
        createPortal(
          <div
            ref={menuRef}
            // See BlockRow.tsx's own comment on this exact style prop
            // shape — the raw click coordinate first, menuStyle's
            // (possibly flipped) values winning once measured.
            style={{ left: menuPosition.x, top: menuPosition.y, ...menuStyle }}
            className="fixed z-20 w-48 rounded-md border bg-white py-1 shadow-lg dark:border-gray-700 dark:bg-gray-800"
          >
            {/* "Es {type}" — Samuel, 2026-09-17, corrected 2026-09-18,
                relabeled "Asignar como X" -> "Es X" 2026-09-20 (shorter,
                reads as stating what the note IS about to become, not an
                action verb). GTD's own destination vocabulary (useOrder,
                gtd.controller.ts's OrderBody): all THREE of
                'actions'/'journal'/'references' are real, distinct
                destinations — 'references' was wrongly omitted at first
                on the assumption that a note already IS a
                `references.note` in type, so ordering into it would be a
                no-op. Wrong: type and tray membership are two different
                facts. A note sitting in the general/root tray is still
                `references.note` in type but has NOT been ordered — it's
                still "somewhere to be decided", same as any other
                captured item. Confirmed against
                `packages/references/src/relations/gtd/contract.ts`'s own
                doc comment: "References as default destination... this
                is the one destination that never needs a suggestedType
                at all to be correct" — the simplest of the three, not a
                skippable one. Ordering here never mutates `type`
                (`orderIntoReferences`'s own contract), only ends the
                item's tray membership. */}
            <button
              onClick={() => {
                setMenuPosition(null)
                order.mutate(
                  { blockId: note.id, destination: 'actions', workspaceId: activeWorkspaceId ?? undefined },
                  {
                    onError: () =>
                      notify({
                        tone: 'error',
                        message: 'No se pudo asignar como acción.',
                        action: {
                          label: 'Reintentar',
                          onClick: () =>
                            order.mutate({ blockId: note.id, destination: 'actions', workspaceId: activeWorkspaceId ?? undefined }),
                        },
                      }),
                  },
                )
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-gray-600 hover:bg-gray-50 dark:text-gray-300 dark:hover:bg-gray-700"
            >
              <CheckSquare className="h-3.5 w-3.5" />
              Es Acción
            </button>
            <button
              onClick={() => {
                setMenuPosition(null)
                order.mutate(
                  { blockId: note.id, destination: 'journal', workspaceId: activeWorkspaceId ?? undefined },
                  {
                    onError: () =>
                      notify({
                        tone: 'error',
                        message: 'No se pudo asignar como entrada de journal.',
                        action: {
                          label: 'Reintentar',
                          onClick: () =>
                            order.mutate({ blockId: note.id, destination: 'journal', workspaceId: activeWorkspaceId ?? undefined }),
                        },
                      }),
                  },
                )
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-gray-600 hover:bg-gray-50 dark:text-gray-300 dark:hover:bg-gray-700"
            >
              <BookOpen className="h-3.5 w-3.5" />
              Es Journal
            </button>
            <button
              onClick={() => {
                setMenuPosition(null)
                order.mutate(
                  { blockId: note.id, destination: 'references', workspaceId: activeWorkspaceId ?? undefined },
                  {
                    onError: () =>
                      notify({
                        tone: 'error',
                        message: 'No se pudo asignar como referencia.',
                        action: {
                          label: 'Reintentar',
                          onClick: () =>
                            order.mutate({ blockId: note.id, destination: 'references', workspaceId: activeWorkspaceId ?? undefined }),
                        },
                      }),
                  },
                )
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-gray-600 hover:bg-gray-50 dark:text-gray-300 dark:hover:bg-gray-700"
            >
              <Bookmark className="h-3.5 w-3.5" />
              Es Referencia
            </button>
            <button
              onClick={() => {
                setMenuPosition(null)
                deleteNote.mutate(note.id, {
                  onError: () =>
                    notify({
                      tone: 'error',
                      message: 'No se pudo eliminar.',
                      action: { label: 'Reintentar', onClick: () => deleteNote.mutate(note.id) },
                    }),
                })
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
