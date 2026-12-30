import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Provide a Map-backed localStorage stub in the node environment —
// no jsdom needed; exercises the same read/write contract.
function makeLocalStorage() {
    const store = new Map();
    return {
        getItem:    (k)    => store.has(k) ? store.get(k) : null,
        setItem:    (k, v) => store.set(k, String(v)),
        removeItem: (k)    => store.delete(k),
        clear:      ()     => store.clear(),
        get length()       { return store.size; },
    };
}

let ls;
beforeEach(() => {
    ls = makeLocalStorage();
    vi.stubGlobal('localStorage', ls);
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

// Import AFTER stubbing so the module sees the stubbed global
const { loadSettings, saveSettings } = await import('../src/api/storage.js');

// ─── loadSettings ─────────────────────────────────────────────────────────────

describe('loadSettings', () => {
    it('returns null when localStorage is empty', () => {
        expect(loadSettings()).toBeNull();
    });

    it('returns null when stored JSON is malformed', () => {
        ls.setItem('usgs_dashboard_settings', '{not valid json');
        expect(loadSettings()).toBeNull();
    });

    it('returns null when stored value is an array (not a plain object)', () => {
        ls.setItem('usgs_dashboard_settings', JSON.stringify([1, 2, 3]));
        expect(loadSettings()).toBeNull();
    });

    it('returns null when stored value is a primitive', () => {
        ls.setItem('usgs_dashboard_settings', JSON.stringify(42));
        expect(loadSettings()).toBeNull();
    });

    it('returns the parsed object for a valid stored settings object', () => {
        const settings = { siteNumber: '09001000', parameterCode: '00060' };
        ls.setItem('usgs_dashboard_settings', JSON.stringify(settings));
        expect(loadSettings()).toEqual(settings);
    });
});

describe('loadSettings with damaged values', () => {
    it('drops them and keeps the rest', () => {
        ls.setItem('usgs_dashboard_settings', JSON.stringify({
            siteNumber: '1', parameterCode: 'constructor', startDate: 'soon', endDate: '2026-01-02',
            seriesConfig: [null, { siteNumber: 3, paramCode: '00060' }, { siteNumber: '2', paramCode: '00065' }],
        }));
        expect(loadSettings()).toEqual({
            siteNumber: '1', endDate: '2026-01-02', seriesConfig: [{ siteNumber: '2', paramCode: '00065' }],
        });
    });
});

// ─── saveSettings / roundtrip ─────────────────────────────────────────────────

describe('saveSettings', () => {
    it('persists settings that loadSettings can retrieve', () => {
        const settings = { siteNumber: '12345678', parameterCode: '00065', days: 7 };
        saveSettings(settings);
        expect(loadSettings()).toEqual(settings);
    });

    it('overwrites previously saved settings', () => {
        saveSettings({ siteNumber: 'first' });
        saveSettings({ siteNumber: 'second' });
        expect(loadSettings().siteNumber).toBe('second');
    });

    it('fails silently when localStorage.setItem throws', () => {
        vi.spyOn(ls, 'setItem').mockImplementation(() => {
            throw new Error('QuotaExceededError');
        });
        expect(() => saveSettings({ siteNumber: '12345678' })).not.toThrow();
    });
});
