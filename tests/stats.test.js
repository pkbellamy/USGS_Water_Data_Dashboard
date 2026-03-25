import { describe, it, expect } from 'vitest';
import { calculateTrend, buildPercentileBandData } from '../src/utils/stats.js';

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
        const result = buildPercentileBandData(start, end, pctMap);
        expect(result).toHaveLength(3);
    });

    it('each entry has correct percentile values', () => {
        const start = new Date(2024, 0, 1);
        const end   = new Date(2024, 0, 1);
        const result = buildPercentileBandData(start, end, pctMap);
        expect(result[0]).toMatchObject({ P10: 10, P25: 25, P75: 75, P90: 90 });
    });

    it('skips days not present in the map', () => {
        const start  = new Date(2024, 0, 1);
        const end    = new Date(2024, 0, 5); // Jan 4 and 5 not in map
        const result = buildPercentileBandData(start, end, pctMap);
        expect(result).toHaveLength(3);
    });

    it('returns an empty array when no days match', () => {
        const start  = new Date(2024, 5, 1); // June 1
        const end    = new Date(2024, 5, 3); // June 3
        const result = buildPercentileBandData(start, end, pctMap);
        expect(result).toHaveLength(0);
    });

    it('result dates are at midnight', () => {
        const start  = new Date(2024, 0, 1, 15, 30); // Jan 1 at 3:30pm
        const end    = new Date(2024, 0, 1, 15, 30);
        const result = buildPercentileBandData(start, end, pctMap);
        expect(result[0].date.getHours()).toBe(0);
        expect(result[0].date.getMinutes()).toBe(0);
    });
});
