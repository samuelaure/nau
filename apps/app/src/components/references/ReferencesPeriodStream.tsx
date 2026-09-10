'use client'

import { BlockPeriodStream } from '@/components/blocks/BlockPeriodStream'
import { useReferencesAdapter } from '@/references/use-references-adapter'

/**
 * References' own period stream — the References-tab counterpart to
 * `components/actions/ActionsPeriodStream.tsx`. Samuel, 2026-09-16: "Poder
 * ver las 'references para revisar' por periodo, moverlas, gestionarlas...
 * exactamente como con actions." Mounted in `home/page.tsx`'s References tab.
 * As of 2026-09-20, `useReferencesAdapter` implements `removePlanning` and
 * `usePending` too, so "Bandeja de acciones" (`BlockPeriodStream`'s own
 * `PendingActionsSection`) now renders here exactly as it does for Actions —
 * no References-specific wiring needed, since `BlockPeriodStream` was
 * already domain-agnostic and only the adapter was missing these two methods.
 */
export function ReferencesPeriodStream() {
  const adapter = useReferencesAdapter()
  return <BlockPeriodStream adapter={adapter} />
}
