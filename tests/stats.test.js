import { describe, it, expect } from 'vitest';
import { calculateTrend, buildPercentileBandData, classifyCondition } from '../src/utils/stats.js';
import { MIN_RANK_YEARS } from '../src/constants.js';

// ─── calculateTrend ───────────────────────────────────────────────────────────

function makeData(values) {
    return values.map((value, i) => ({ date: new Date(i * 60_000), value }));
}

describe('calculateTrend', () => {
    it('returns Steady for fewer than 10 data points', () => {
        const result = calculateTrend(makeData([1, 2, 3]));
        expect(result).toEqual({ direction: 'Steady', arrow: '→', cssClass: 'trend-steady' });
    });

    it('returns Rising when recent mean is >5% above prior mean', () => {
        // 20 points: n = Math.max(2, floor(20*0.1)) = 2
        // recent = positions [18,19], prior = positions [16,17]
        // Put low values at 16-17, high values at 18-19
        const data = makeData([...Array(16).fill(50), 100, 100, 120, 120]);
        expect(calculateTrend(data).direction).toBe('Rising');
        expect(calculateTrend(data).arrow).toBe('↑');
    });

    it('returns Falling when recent mean is >5% below prior mean', () => {
        const data = makeData([...Array(16).fill(50), 100, 100, 80, 80]);
        expect(calculateTrend(data).direction).toBe('Falling');
        expect(calculateTrend(data).arrow).toBe('↓');
    });

    it('returns Steady when change is within ±5%', () => {
        // recent 102, prior 100 — 2% change
        const data = makeData([...Array(10).fill(100), ...Array(10).fill(102)]);
        expect(calculateTrend(data).direction).toBe('Steady');
    });

    it('returns Steady when prior mean is 0 (division guard)', () => {
        const data = makeData([...Array(10).fill(0), ...Array(10).fill(10)]);
        expect(calculateTrend(data).direction).toBe('Steady');
    });
});

// ─── buildPercentileBandData ──────────────────────────────────────────────────

describe('buildPercentileBandData', () => {
    const pctMap = new Map([
        ['01-01', { P10: 10, P25: 25, P75: 75, P90: 90 }],
        ['01-02', { P10: 11, P25: 26, P75: 76, P90: 91 }],
        ['01-03', { P10: 12, P25: 27, P75: 77, P90: 92 }],
    ]);

    it('returns one entry per calendar day in range', () => {
        // Use local-time constructors to avoid UTC-offset shifting mm-dd keys
        const start = new Date(2024, 0, 1); // Jan 1 local midnight
        const end   = new Date(2024, 0, 3); // Jan 3 local midnight
        const { data } = buildPercentileBandData(start, end, pctMap);
        expect(data).toHaveLength(3);
    });

    it('each entry has correct percentile values', () => {
        const start = new Date(2024, 0, 1);
        const end   = new Date(2024, 0, 1);
        const { data } = buildPercentileBandData(start, end, pctMap);
        expect(data[0]).toMatchObject({ P10: 10, P25: 25, P75: 75, P90: 90 });
    });

    it('skips days not present in the map and sets hasGaps', () => {
        const start  = new Date(2024, 0, 1);
        const end    = new Date(2024, 0, 5); // Jan 4 and 5 not in map
        const { data, hasGaps } = buildPercentileBandData(start, end, pctMap);
        expect(data).toHaveLength(3);
        expect(hasGaps).toBe(true);
    });

    it('hasGaps is false when all days in range are present', () => {
        const start = new Date(2024, 0, 1);
        const end   = new Date(2024, 0, 3);
        const { hasGaps } = buildPercentileBandData(start, end, pctMap);
        expect(hasGaps).toBe(false);
    });

    it('returns an empty data array when no days match', () => {
        const start  = new Date(2024, 5, 1); // June 1
        const end    = new Date(2024, 5, 3); // June 3
        const { data, hasGaps } = buildPercentileBandData(start, end, pctMap);
        expect(data).toHaveLength(0);
        expect(hasGaps).toBe(true);
    });

    it('ends with the values of the last day when the range ends during a day', () => {
        const end = new Date(2024, 0, 2, 18);
        const { data } = buildPercentileBandData(new Date(2024, 0, 1), end, pctMap);
        expect(data).toHaveLength(3);
        expect(data[2]).toMatchObject({ date: end, P25: 26 });
    });

    it('does not extend a day without values', () => {
        const { data } = buildPercentileBandData(new Date(2024, 0, 3), new Date(2024, 0, 4, 18), pctMap);
        expect(data).toHaveLength(1);
    });

    it('result dates are at midnight', () => {
        const start  = new Date(2024, 0, 1, 15, 30); // Jan 1 at 3:30pm
        const end    = new Date(2024, 0, 1, 15, 30);
        const { data } = buildPercentileBandData(start, end, pctMap);
        expect(data[0].date.getHours()).toBe(0);
        expect(data[0].date.getMinutes()).toBe(0);
    });
});

// ─── classifyCondition ────────────────────────────────────────────────────────

describe('classifyCondition', () => {
    const pct = { P10: 10, P25: 25, P75: 75, P90: 90 };

    it('returns null when the gage has fewer than MIN_RANK_YEARS years of data', () => {
        expect(classifyCondition(50, { ...pct, n: MIN_RANK_YEARS - 1 })).toBeNull();
        expect(classifyCondition(9999, { ...pct, n: 3, max: 200 })).toBeNull();
    });

    it('ranks normally at exactly MIN_RANK_YEARS years of data', () => {
        expect(classifyCondition(50, { ...pct, n: MIN_RANK_YEARS })).toBe('normal');
    });

    it('ranks normally when n is absent or NaN', () => {
        expect(classifyCondition(50, pct)).toBe('normal');
        expect(classifyCondition(50, { ...pct, n: NaN })).toBe('normal');
    });

    it('returns high when value exceeds the historical max for the day', () => {
        expect(classifyCondition(201, { ...pct, max: 200 })).toBe('high');
    });

    it('value === max is much-above, not high', () => {
        expect(classifyCondition(200, { ...pct, max: 200 })).toBe('much-above');
    });

    it('returns low when value is below the historical min for the day', () => {
        expect(classifyCondition(4, { ...pct, min: 5 })).toBe('low');
    });

    it('value === min is much-below, not low', () => {
        expect(classifyCondition(5, { ...pct, min: 5 })).toBe('much-below');
    });

    it('never returns low when min is absent or NaN', () => {
        expect(classifyCondition(1, pct)).toBe('much-below');
        expect(classifyCondition(1, { ...pct, min: NaN })).toBe('much-below');
    });

    it('never returns high when max is absent or NaN', () => {
        expect(classifyCondition(9999, pct)).toBe('much-above');
        expect(classifyCondition(9999, { ...pct, max: NaN })).toBe('much-above');
    });

    it('returns null when pct is null', () => {
        expect(classifyCondition(50, null)).toBeNull();
    });

    it('returns null when pct is undefined', () => {
        expect(classifyCondition(50, undefined)).toBeNull();
    });

    it('returns null when value is NaN', () => {
        expect(classifyCondition(NaN, pct)).toBeNull();
    });

    it('returns null when value is Infinity', () => {
        expect(classifyCondition(Infinity, pct)).toBeNull();
    });

    it('returns much-above when value > P90', () => {
        expect(classifyCondition(91, pct)).toBe('much-above');
    });

    it('returns above when value > P75 and <= P90', () => {
        expect(classifyCondition(80, pct)).toBe('above');
    });

    it('returns normal when value >= P25 and <= P75', () => {
        expect(classifyCondition(50, pct)).toBe('normal');
    });

    it('returns below when value >= P10 and < P25', () => {
        expect(classifyCondition(15, pct)).toBe('below');
    });

    it('returns much-below when value < P10', () => {
        expect(classifyCondition(5, pct)).toBe('much-below');
    });

    it('boundary: value === P90 returns above (not much-above)', () => {
        expect(classifyCondition(90, pct)).toBe('above');
    });

    it('boundary: value === P25 returns normal', () => {
        expect(classifyCondition(25, pct)).toBe('normal');
    });
});
