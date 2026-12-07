import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toApiRange } from './DateFilter';

/** Local-time calendar day → the UTC instant the API receives. */
const local = (y: number, m: number, d: number) => new Date(y, m - 1, d).toISOString();

describe('toApiRange (UI date filter → API query)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 7, 15, 30)); // 7 Dec 2026, 15:30 local time
  });
  afterEach(() => vi.useRealTimers());

  it('sends no bounds for "All time"', () => {
    expect(toApiRange({ preset: 'ALL', fromDay: '', toDay: '' })).toEqual({});
  });

  it('covers the whole local day for "Today" (from inclusive, to exclusive)', () => {
    expect(toApiRange({ preset: 'TODAY', fromDay: '', toDay: '' })).toEqual({
      from: local(2026, 12, 7),
      to: local(2026, 12, 8),
    });
  });

  it('includes today and the 6 previous days for "Last 7 days"', () => {
    expect(toApiRange({ preset: 'LAST_7', fromDay: '', toDay: '' })).toEqual({
      from: local(2026, 12, 1),
      to: local(2026, 12, 8),
    });
  });

  it('includes today and the 29 previous days for "Last 30 days"', () => {
    expect(toApiRange({ preset: 'LAST_30', fromDay: '', toDay: '' })).toEqual({
      from: local(2026, 11, 8),
      to: local(2026, 12, 8),
    });
  });

  it('makes the custom "To" day inclusive by sending the next midnight', () => {
    expect(toApiRange({ preset: 'CUSTOM', fromDay: '2026-12-01', toDay: '2026-12-03' })).toEqual({
      from: local(2026, 12, 1),
      to: local(2026, 12, 4),
    });
  });

  it('allows an open-ended custom range', () => {
    expect(toApiRange({ preset: 'CUSTOM', fromDay: '2026-12-01', toDay: '' })).toEqual({ from: local(2026, 12, 1), to: undefined });
    expect(toApiRange({ preset: 'CUSTOM', fromDay: '', toDay: '' })).toEqual({ from: undefined, to: undefined });
  });
});
