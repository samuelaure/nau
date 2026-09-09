'use client'

import { BlockPeriodStream } from '@/components/blocks/BlockPeriodStream'
import { useActionsAdapter } from './use-actions-adapter'

/**
 * Actions' own period stream — generalized 2026-09-16 into
 * `BlockPeriodStream` (`components/blocks/`), hydrated here by
 * `useActionsAdapter`. This file is now a one-line wrapper; the full design
 * log (button-vs-scroll asymmetry, three-zone centering, cross-period drag)
 * lives in `BlockPeriodStream.tsx`'s own comment and in this file's git
 * history for anyone tracing the original decisions.
 *
 * `home/page.tsx`'s Acciones tab mounts this with no props — unchanged by
 * the generalization.
 */
export function ActionsPeriodStream() {
  const adapter = useActionsAdapter()
  return <BlockPeriodStream adapter={adapter} />
}
