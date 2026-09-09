import { render } from '@testing-library/react'
import '@testing-library/jest-dom'
import { ActionsListView } from './ActionsListView'
import { useActionsAdapter } from './use-actions-adapter'
import { BlockListView } from '@/components/blocks/BlockListView'

/**
 * `ActionsListView` is now a thin wrapper — `BlockListView`'s own real
 * behavior (rendering, drag, optimistic create, completion grouping, etc.)
 * is fully specced in `components/blocks/BlockListView.spec.tsx` against the
 * generic component directly. `useActionsAdapter`'s own hydration of each
 * `BlockAdapter` method against Actions' real hooks is specced in
 * `use-actions-adapter.spec.ts`. This file only re-verifies the wiring: the
 * wrapper renders `BlockListView`, passing through its own props and the
 * adapter `useActionsAdapter` returns.
 */
jest.mock('./use-actions-adapter')
jest.mock('@/components/blocks/BlockListView', () => ({
  BlockListView: jest.fn(() => null),
}))

const useActionsAdapterMock = useActionsAdapter as jest.Mock
const BlockListViewMock = BlockListView as unknown as jest.Mock

describe('ActionsListView', () => {
  it('renders BlockListView with its own anchor/scale and the adapter from useActionsAdapter', () => {
    const adapter = { addLabel: 'Add action' }
    useActionsAdapterMock.mockReturnValue(adapter)
    const anchor = new Date('2026-01-01')

    render(<ActionsListView anchor={anchor} scale="week" />)

    expect(BlockListViewMock).toHaveBeenCalledWith(
      expect.objectContaining({ anchor, scale: 'week', adapter }),
      expect.anything(),
    )
  })

  it('defaults scale to "day" when omitted, same as before generalization', () => {
    useActionsAdapterMock.mockReturnValue({ addLabel: 'Add action' })
    render(<ActionsListView anchor={new Date('2026-01-01')} />)
    expect(BlockListViewMock).toHaveBeenCalledWith(expect.objectContaining({ scale: 'day' }), expect.anything())
  })
})
