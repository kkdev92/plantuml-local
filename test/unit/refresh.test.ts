import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { refreshOnceMore } from '../../src/preview/refresh';

const WITHIN = 2_000;
const AFTER = 1_500;

describe('refreshOnceMore', () => {
  let ran: number[];
  const run = (): void => {
    ran.push(Date.now());
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(100_000);
    ran = [];
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** The times of the refreshes, from the first call. */
  const times = (): number[] => ran.map((at) => at - 100_000);

  it('runs a refresh at once, and no more for a refresh on its own', () => {
    const refresh = refreshOnceMore(run, { within: WITHIN, after: AFTER });
    refresh();
    expect(times()).toEqual([0]);

    vi.advanceTimersByTime(60_000);
    expect(times()).toEqual([0]);
  });

  it('counts a document placeholder as a pending load, even before the first refresh', () => {
    const refresh = refreshOnceMore(run, { within: WITHIN, after: AFTER });
    refresh.loading();
    refresh.loading();
    vi.advanceTimersByTime(WITHIN + 1);
    expect(times()).toEqual([]);
    refresh();
    vi.advanceTimersByTime(60_000);
    expect(times()).toEqual([WITHIN + 1, WITHIN + 1 + AFTER]);
    refresh();
    vi.advanceTimersByTime(60_000);
    expect(ran).toHaveLength(3);
  });

  it('drops a pending load when the preview is disposed', () => {
    const refresh = refreshOnceMore(run, { within: WITHIN, after: AFTER });
    refresh.loading();
    refresh.cancel();
    refresh();
    vi.advanceTimersByTime(60_000);
    expect(times()).toEqual([0]);
  });

  it('runs once more after a refresh that came soon after another', () => {
    const refresh = refreshOnceMore(run, { within: WITHIN, after: AFTER });
    refresh();
    vi.advanceTimersByTime(600);
    refresh();
    expect(times()).toEqual([0, 600]);

    vi.advanceTimersByTime(AFTER - 1);
    expect(times()).toEqual([0, 600]);
    vi.advanceTimersByTime(1);
    expect(times()).toEqual([0, 600, 600 + AFTER]);
  });

  it('runs no more after the one more: the row ends', () => {
    const refresh = refreshOnceMore(run, { within: WITHIN, after: AFTER });
    refresh();
    vi.advanceTimersByTime(600);
    refresh();
    vi.advanceTimersByTime(60_000);
    expect(times()).toEqual([0, 600, 600 + AFTER]);
  });

  it('runs once more only after the last of a row of refreshes', () => {
    const refresh = refreshOnceMore(run, { within: WITHIN, after: AFTER });
    for (let n = 0; n < 5; n += 1) {
      refresh();
      vi.advanceTimersByTime(600);
    }
    // Five refreshes 600 ms apart: the one more of each gave way to the next.
    expect(times()).toEqual([0, 600, 1_200, 1_800, 2_400]);

    vi.advanceTimersByTime(60_000);
    expect(times()).toEqual([0, 600, 1_200, 1_800, 2_400, 2_400 + AFTER]);
  });

  it.each([WITHIN, WITHIN + 1, 60_000])('runs no more after a refresh %i ms after the one before', (gap) => {
    const refresh = refreshOnceMore(run, { within: WITHIN, after: AFTER });
    refresh();
    vi.advanceTimersByTime(gap);
    refresh();
    vi.advanceTimersByTime(60_000);
    expect(times()).toEqual([0, gap]);
  });

  it('runs once more after a refresh just inside the time', () => {
    const refresh = refreshOnceMore(run, { within: WITHIN, after: AFTER });
    refresh();
    vi.advanceTimersByTime(WITHIN - 1);
    refresh();
    vi.advanceTimersByTime(60_000);
    expect(times()).toEqual([0, WITHIN - 1, WITHIN - 1 + AFTER]);
  });

  it('counts the one more as a refresh for the one that follows it', () => {
    const refresh = refreshOnceMore(run, { within: WITHIN, after: AFTER });
    refresh();
    vi.advanceTimersByTime(600);
    refresh();
    vi.advanceTimersByTime(AFTER);
    expect(times()).toEqual([0, 600, 2_100]);

    // Long after the refreshes asked for, soon after the one more.
    vi.advanceTimersByTime(1_000);
    refresh();
    vi.advanceTimersByTime(60_000);
    expect(times()).toEqual([0, 600, 2_100, 3_100, 3_100 + AFTER]);
  });

  it('drops the one more when cancelled, and goes on afterwards', () => {
    const refresh = refreshOnceMore(run, { within: WITHIN, after: AFTER });
    refresh();
    vi.advanceTimersByTime(600);
    refresh();
    refresh.cancel();
    vi.advanceTimersByTime(60_000);
    expect(times()).toEqual([0, 600]);

    refresh();
    vi.advanceTimersByTime(600);
    refresh();
    vi.advanceTimersByTime(60_000);
    expect(times()).toEqual([0, 600, 60_600, 61_200, 61_200 + AFTER]);
  });

  it('reads the time it is given', () => {
    let at = 0;
    const refresh = refreshOnceMore(run, { within: WITHIN, after: AFTER, now: () => at });
    refresh();
    at = WITHIN;
    refresh();
    vi.advanceTimersByTime(60_000);
    expect(ran).toHaveLength(2);

    at = WITHIN + 1;
    refresh();
    vi.advanceTimersByTime(60_000);
    expect(ran).toHaveLength(4);
  });
});
