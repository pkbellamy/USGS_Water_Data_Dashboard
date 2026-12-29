import { describe, it, expect, vi } from 'vitest';

// Mock Leaflet-dependent map module so src/ui/stats.js can be imported in node
vi.mock('../src/ui/map.js', () => ({
    openMiniMap: vi.fn(),
    closeMiniMap: vi.fn(),
    resetMap: vi.fn(),
}));

import { computeSeriesStats } from '../src/ui/stats.js';

// ─── helpers ──────────────────────────────────────────────────────────────────

function makeData(values) {
    // Use a recent but fixed past date so relTime is predictable as "X days ago"
    const baseMs = new Date('2020-01-01T00:00:00Z').getTime();
    return values.map((value, i) => ({ date: new Date(baseMs + i * 60_000), value }));
}

// pctData Map that classifies a value of 50 as 'normal' (P25=25, P75=75)
function makePctMap(monthDay) {
    return new Map([[monthDay, { P10: 10, P25: 25, P75: 75, P90: 90 }]]);
}

// ─── mean / min / max / median ────────────────────────────────────────────────

describe('computeSeriesStats — summary statistics', () => {
    it('computes mean correctly', () => {
        const { mean } = computeSeriesStats(makeData([10, 20, 30]), '00060', null);
        expect(mean).toBe(20);
    });

    it('computes min correctly', () => {
        const { min } = computeSeriesStats(makeData([10, 20, 30]), '00060', null);
        expect(min).toBe(10);
    });

    it('computes max correctly', () => {
        const { max } = computeSeriesStats(makeData([10, 20, 30]), '00060', null);
        expect(max).toBe(30);
    });

    it('computes median for odd-length array', () => {
        const { median } = computeSeriesStats(makeData([3, 1, 2]), '00060', null);
        expect(median).toBe(2);
    });

    it('computes median for even-length array (averages middle two)', () => {
        const { median } = computeSeriesStats(makeData([1, 2, 3, 4]), '00060', null);
        expect(median).toBe(2.5);
    });
});

// ─── unit ─────────────────────────────────────────────────────────────────────

describe('computeSeriesStats — unit', () => {
    it('returns ft³/s for paramCode 00060', () => {
        const { unit } = computeSeriesStats(makeData([100]), '00060', null);
        expect(unit).toBe('ft³/s');
    });

    it('returns ft for paramCode 00065', () => {
        const { unit } = computeSeriesStats(makeData([5]), '00065', null);
        expect(unit).toBe('ft');
    });

    it('returns empty string for unknown paramCode', () => {
        const { unit } = computeSeriesStats(makeData([1]), '99999', null);
        expect(unit).toBe('');
    });
});

// ─── trend ────────────────────────────────────────────────────────────────────

describe('computeSeriesStats — trend', () => {
    it('returns an object with direction, arrow, and cssClass', () => {
        const { trend } = computeSeriesStats(makeData([1, 2, 3]), '00060', null);
        expect(trend).toHaveProperty('direction');
        expect(trend).toHaveProperty('arrow');
        expect(trend).toHaveProperty('cssClass');
    });
});

// ─── relTime ──────────────────────────────────────────────────────────────────

describe('computeSeriesStats — relTime', () => {
    it('returns a string', () => {
        const { relTime } = computeSeriesStats(makeData([100, 200]), '00060', null);
        expect(typeof relTime).toBe('string');
        expect(relTime.length).toBeGreaterThan(0);
    });
});

// ─── conditionKey ─────────────────────────────────────────────────────────────

describe('computeSeriesStats — conditionKey', () => {
    it('returns null when pctData is null', () => {
        const { conditionKey } = computeSeriesStats(makeData([50]), '00060', null);
        expect(conditionKey).toBeNull();
    });

    it('returns null when pctData is false', () => {
        const { conditionKey } = computeSeriesStats(makeData([50]), '00060', false);
        expect(conditionKey).toBeNull();
    });

    it('returns null when pctData is "error"', () => {
        const { conditionKey } = computeSeriesStats(makeData([50]), '00060', 'error');
        expect(conditionKey).toBeNull();
    });

    it('returns a condition string when pctData has today\'s MM-DD key', () => {
        const now = new Date();
        const mm = String(now.getMonth() + 1).padStart(2, '0');
        const dd = String(now.getDate()).padStart(2, '0');
        const pctData = makePctMap(`${mm}-${dd}`);
        // Last data point is "now" (recent date so MM-DD matches today)
        const data = [{ date: now, value: 50 }];
        const { conditionKey } = computeSeriesStats(data, '00060', pctData);
        expect(conditionKey).toBe('normal');
    });

    it('returns null when pctData exists but today\'s key is absent', () => {
        // Use Jan 1 key; actual test date won't be Jan 1 most of the time
        // To be safe, use a key that definitely won't match today
        const pctData = new Map([['00-00', { P10: 10, P25: 25, P75: 75, P90: 90 }]]);
        const data = [{ date: new Date(), value: 50 }];
        const { conditionKey } = computeSeriesStats(data, '00060', pctData);
        expect(conditionKey).toBeNull();
    });
});

// ─── missing readings ─────────────────────────────────────────────────────────

describe('computeSeriesStats — missing readings', () => {
    it('ignores nulls in every statistic, the trend and the condition', () => {
        const valid = [...Array(10).fill(10), ...Array(10).fill(50)];
        const gappy = [null, ...valid.slice(0, 5), null, null, ...valid.slice(5), null];
        const pct   = makePctMap('01-01');
        const data  = makeData(gappy).map(d => ({ ...d, date: new Date(2020, 0, 1, 12) }));
        const clean = data.filter(d => d.value !== null);
        const result = computeSeriesStats(data, '00060', pct);
        expect(result).toEqual(computeSeriesStats(clean, '00060', pct));
        expect(result.min).toBe(10);
        expect(result.conditionKey).toBe('normal');
    });
});
