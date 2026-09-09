import { hasPendingReviews } from './review-intent';

describe('hasPendingReviews', () => {
  it('is false with no flags at all', () => {
    expect(hasPendingReviews([])).toBe(false);
  });

  it('is true when at least one simple active note is overdue', () => {
    expect(hasPendingReviews([false, true, false])).toBe(true);
  });

  it('is false when nothing is overdue', () => {
    expect(hasPendingReviews([false, false])).toBe(false);
  });

  // Elevated notes are no longer part of this input at all (post-rescope,
  // 2026-09-16) — they never reach this function, because the relation that
  // builds `overdueFlags` only queries simple active notes (their own
  // Planning) in the first place. There is nothing left here to filter by
  // elevation; that exclusion now happens upstream, by construction of the
  // query, not by a runtime check in this function.
});
