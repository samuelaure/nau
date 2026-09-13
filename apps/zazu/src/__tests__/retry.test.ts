import { describe, it, expect, vi } from 'vitest'
import { withRetry } from '../lib/retry'

describe('withRetry', () => {
  it('succeeds on first try if function does not throw', async () => {
    const fn = vi.fn().mockResolvedValue('ok')
    const res = await withRetry(fn)
    expect(res).toBe('ok')
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('retries up to specified retries on error', async () => {
    const fn = vi.fn()
      .mockRejectedValueOnce(new Error('transient'))
      .mockResolvedValueOnce('ok')

    const res = await withRetry(fn, { retries: 2, baseDelayMs: 1 })
    expect(res).toBe('ok')
    expect(fn).toHaveBeenCalledTimes(2)
  })

  it('bails out immediately without retrying if shouldRetry returns false', async () => {
    const fn = vi.fn().mockRejectedValue(new Error('400: Bad Request: file is too big'))
    const shouldRetry = (err: unknown) => !(err instanceof Error && err.message.includes('file is too big'))

    await expect(withRetry(fn, { retries: 3, baseDelayMs: 1, shouldRetry })).rejects.toThrow('file is too big')
    expect(fn).toHaveBeenCalledTimes(1)
  })
})
