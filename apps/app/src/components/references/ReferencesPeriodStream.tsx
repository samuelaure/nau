'use client'

import { BlockPeriodStream } from '@/components/blocks/BlockPeriodStream'
import { useReferencesAdapter } from '@/references/use-references-adapter'

/**
 * References' own period stream — the References-tab counterpart to
 * `components/actions/ActionsPeriodStream.tsx`. Samuel, 2026-09-16: "Poder
 * ver las 'references para revisar' por periodo, moverlas, gestionarlas...
 * exactamente como con actions." Not yet mounted anywhere (no References tab
 * exists in `home/page.tsx` yet — see
 * tmp/flows/planning-scheduling-modal.md's own "not implemented" list for
 * what wiring this up requires); this file exists so the next session
 * mounts it directly rather than re-deriving the one-line wrapper.
 */
export function ReferencesPeriodStream() {
  const adapter = useReferencesAdapter()
  return <BlockPeriodStream adapter={adapter} />
}
