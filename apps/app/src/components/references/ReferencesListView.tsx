'use client'

import { BlockListView } from '@/components/blocks/BlockListView'
import { useReferencesAdapter } from '@/references/use-references-adapter'
import type { Granularity } from '@/actions/periods'

/**
 * References' own list-by-period — the References-tab counterpart to
 * `components/actions/ActionsListView.tsx`, both thin wrappers over the
 * shared `BlockListView` (`components/blocks/`). Samuel, 2026-09-16: "Me
 * gusta la idea de poder tener lo mismo que tengo hoy para Actions
 * (ActionsListView), pero para References (más sencillo, obviamente)."
 *
 * "Más sencillo": the adapter (`useReferencesAdapter`) declares no
 * `addLabel`, so `BlockListView` renders no "+ Add" affordance here — a
 * note needs real content to be valid, unlike an empty action (see the
 * adapter's own comment on `create`).
 */
export function ReferencesListView({
  anchor,
  scale = 'day',
}: {
  anchor: Date
  scale?: Granularity
}) {
  const adapter = useReferencesAdapter()
  return <BlockListView anchor={anchor} scale={scale} adapter={adapter} />
}
