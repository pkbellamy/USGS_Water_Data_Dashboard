import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Map-backed localStorage stub (no jsdom needed)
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
const {
    loadWatchlist,
    saveWatchlist,
    addWatchlistEntry,
    removeWatchlistEntry,
    isInWatchlist,
} = await import('../src/api/watchlist.js');

// ─── loadWatchlist ────────────────────────────────────────────────────────────

describe('loadWatchlist', () => {
    it('returns [] when localStorage is empty', () => {
        expect(loadWatchlist()).toEqual([]);
    });

    it('returns [] when stored JSON is malformed', () => {
        ls.setItem('usgs_watchlist', '{not valid json');
        expect(loadWatchlist()).toEqual([]);
    });

    it('returns [] when stored value is a plain object (not an array)', () => {
        ls.setItem('usgs_watchlist', JSON.stringify({ siteId: '01333000' }));
        expect(loadWatchlist()).toEqual([]);
    });

    it('returns [] when stored value is a primitive', () => {
        ls.setItem('usgs_watchlist', JSON.stringify(42));
        expect(loadWatchlist()).toEqual([]);
    });

    it('returns [] when stored value is null JSON', () => {
        ls.setItem('usgs_watchlist', 'null');
        expect(loadWatchlist()).toEqual([]);
    });

    it('returns the stored array when valid', () => {
        const entries = [
            { id: 'abc', siteId: '01333000', siteLabel: 'Test Site', paramCd: '00060', paramLabel: 'Streamflow', addedAt: 0 },
        ];
        ls.setItem('usgs_watchlist', JSON.stringify(entries));
        expect(loadWatchlist()).toEqual(entries);
    });
});

// ─── saveWatchlist ────────────────────────────────────────────────────────────

describe('saveWatchlist', () => {
    it('persists entries that loadWatchlist can retrieve', () => {
        const entries = [
            { id: 'x1', siteId: '01333000', siteLabel: 'Test', paramCd: '00060', paramLabel: 'Streamflow', addedAt: 0 },
        ];
        saveWatchlist(entries);
        expect(loadWatchlist()).toEqual(entries);
    });

    it('fails silently when localStorage.setItem throws', () => {
        vi.spyOn(ls, 'setItem').mockImplementation(() => {
            throw new Error('QuotaExceededError');
        });
        expect(() => saveWatchlist([])).not.toThrow();
    });
});

// ─── addWatchlistEntry ────────────────────────────────────────────────────────

describe('addWatchlistEntry', () => {
    it('adds an entry and returns the updated list', () => {
        const result = addWatchlistEntry({
            siteId: '01333000', siteLabel: 'Green River', paramCd: '00060', paramLabel: 'Streamflow',
        });
        expect(result).toHaveLength(1);
        expect(result[0].siteId).toBe('01333000');
        expect(result[0].paramCd).toBe('00060');
        expect(result[0].siteLabel).toBe('Green River');
        expect(result[0].paramLabel).toBe('Streamflow');
    });

    it('assigns a unique id to each entry', () => {
        addWatchlistEntry({ siteId: '01333000', siteLabel: 'A', paramCd: '00060', paramLabel: 'Flow' });
        addWatchlistEntry({ siteId: '02345678', siteLabel: 'B', paramCd: '00065', paramLabel: 'Height' });
        const entries = loadWatchlist();
        expect(entries[0].id).toBeTruthy();
        expect(entries[1].id).toBeTruthy();
        expect(entries[0].id).not.toBe(entries[1].id);
    });

    it('records addedAt as a number', () => {
        const before = Date.now();
        addWatchlistEntry({ siteId: '01333000', siteLabel: 'A', paramCd: '00060', paramLabel: 'Flow' });
        const after = Date.now();
        const { addedAt } = loadWatchlist()[0];
        expect(typeof addedAt).toBe('number');
        expect(addedAt).toBeGreaterThanOrEqual(before);
        expect(addedAt).toBeLessThanOrEqual(after);
    });

    it('does not duplicate an identical siteId+paramCd pair', () => {
        addWatchlistEntry({ siteId: '01333000', siteLabel: 'A', paramCd: '00060', paramLabel: 'Flow' });
        const result = addWatchlistEntry({ siteId: '01333000', siteLabel: 'A', paramCd: '00060', paramLabel: 'Flow' });
        expect(result).toHaveLength(1);
    });

    it('allows the same site with a different parameter', () => {
        addWatchlistEntry({ siteId: '01333000', siteLabel: 'A', paramCd: '00060', paramLabel: 'Flow' });
        const result = addWatchlistEntry({ siteId: '01333000', siteLabel: 'A', paramCd: '00065', paramLabel: 'Height' });
        expect(result).toHaveLength(2);
    });

    it('allows the same parameter at a different site', () => {
        addWatchlistEntry({ siteId: '01333000', siteLabel: 'Site A', paramCd: '00060', paramLabel: 'Flow' });
        const result = addWatchlistEntry({ siteId: '09876543', siteLabel: 'Site B', paramCd: '00060', paramLabel: 'Flow' });
        expect(result).toHaveLength(2);
    });

    it('persists the entry to localStorage', () => {
        addWatchlistEntry({ siteId: '01333000', siteLabel: 'A', paramCd: '00060', paramLabel: 'Flow' });
        expect(loadWatchlist()).toHaveLength(1);
    });
});

// ─── removeWatchlistEntry ─────────────────────────────────────────────────────

describe('removeWatchlistEntry', () => {
    it('removes an entry by id', () => {
        addWatchlistEntry({ siteId: '01333000', siteLabel: 'A', paramCd: '00060', paramLabel: 'Flow' });
        const id = loadWatchlist()[0].id;
        const result = removeWatchlistEntry(id);
        expect(result).toHaveLength(0);
    });

    it('persists the removal to localStorage', () => {
        addWatchlistEntry({ siteId: '01333000', siteLabel: 'A', paramCd: '00060', paramLabel: 'Flow' });
        const id = loadWatchlist()[0].id;
        removeWatchlistEntry(id);
        expect(loadWatchlist()).toHaveLength(0);
    });

    it('only removes the matching entry when multiple exist', () => {
        addWatchlistEntry({ siteId: '01333000', siteLabel: 'A', paramCd: '00060', paramLabel: 'Flow' });
        addWatchlistEntry({ siteId: '09876543', siteLabel: 'B', paramCd: '00065', paramLabel: 'Height' });
        const id = loadWatchlist()[0].id;
        const result = removeWatchlistEntry(id);
        expect(result).toHaveLength(1);
        expect(result[0].siteId).toBe('09876543');
    });

    it('no-ops silently when id is not found', () => {
        addWatchlistEntry({ siteId: '01333000', siteLabel: 'A', paramCd: '00060', paramLabel: 'Flow' });
        const result = removeWatchlistEntry('no-such-id');
        expect(result).toHaveLength(1);
    });

    it('returns [] when called on an empty watchlist', () => {
        expect(removeWatchlistEntry('anything')).toEqual([]);
    });
});

// ─── isInWatchlist ────────────────────────────────────────────────────────────

describe('isInWatchlist', () => {
    it('returns false when the watchlist is empty', () => {
        expect(isInWatchlist('01333000', '00060')).toBe(false);
    });

    it('returns true when the exact siteId+paramCd pair exists', () => {
        addWatchlistEntry({ siteId: '01333000', siteLabel: 'A', paramCd: '00060', paramLabel: 'Flow' });
        expect(isInWatchlist('01333000', '00060')).toBe(true);
    });

    it('returns false when site matches but param differs', () => {
        addWatchlistEntry({ siteId: '01333000', siteLabel: 'A', paramCd: '00060', paramLabel: 'Flow' });
        expect(isInWatchlist('01333000', '00065')).toBe(false);
    });

    it('returns false when param matches but site differs', () => {
        addWatchlistEntry({ siteId: '01333000', siteLabel: 'A', paramCd: '00060', paramLabel: 'Flow' });
        expect(isInWatchlist('09876543', '00060')).toBe(false);
    });

    it('returns false after the entry has been removed', () => {
        addWatchlistEntry({ siteId: '01333000', siteLabel: 'A', paramCd: '00060', paramLabel: 'Flow' });
        const id = loadWatchlist()[0].id;
        removeWatchlistEntry(id);
        expect(isInWatchlist('01333000', '00060')).toBe(false);
    });
});
