'use client'

import { BlockListView } from '@/components/blocks/BlockListView'
import { useActionsAdapter } from './use-actions-adapter'
import type { Granularity } from '@/actions/periods'

/**
 * Actions' own list-by-period — generalized 2026-09-16 into `BlockListView`
 * (`components/blocks/`), hydrated here by `useActionsAdapter`. This file is
 * now a one-line wrapper; the full design log (sub-action tree, in-place
 * title edit, the long-press/right-click menu, optimistic create, the
 * completed/pending grouping rules, the cycle guards) lives in
 * `BlockListView.tsx`'s own comment and in this file's git history.
 *
 * `scale`/`anchor` unchanged from before generalization — every existing
 * caller (`components/blocks/PeriodBlock.tsx`, mounted once per visible
 * period by `ActionsPeriodStream`) needs no change.
 */
export function ActionsListView({
  anchor,
  scale = 'day',
}: {
  anchor: Date
  scale?: Granularity
}) {
  const adapter = useActionsAdapter()
  return <BlockListView anchor={anchor} scale={scale} adapter={adapter} />
}
