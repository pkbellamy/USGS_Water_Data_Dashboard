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
    MAX_LIST_ENTRIES,
    loadWatchlistData,
    getActiveList,
    isInActiveList,
    createList,
    renameList,
    deleteList,
    setActiveList,
    addEntryToActiveList,
    removeEntry,
    reorderEntries,
    watchlistSaveFailed,
    getWatchlistBackup,
    discardWatchlistBackup,
    exportWatchlists,
    importWatchlists,
} = await import('../src/api/watchlist.js');

// ── loadWatchlistData ─────────────────────────────────────────────────────────

describe('loadWatchlistData', () => {
    it('returns empty data when localStorage is empty', () => {
        const data = loadWatchlistData();
        expect(data.version).toBe(2);
        expect(data.activeListId).toBeNull();
        expect(data.lists).toEqual([]);
    });

    it('returns empty data when stored JSON is malformed', () => {
        ls.setItem('usgs_watchlist', '{bad json');
        expect(loadWatchlistData().lists).toEqual([]);
    });

    it('returns empty data when stored value is a primitive', () => {
        ls.setItem('usgs_watchlist', JSON.stringify(42));
        expect(loadWatchlistData().lists).toEqual([]);
    });

    it('returns empty data when stored value is a plain object without version:2', () => {
        ls.setItem('usgs_watchlist', JSON.stringify({ foo: 'bar' }));
        expect(loadWatchlistData().lists).toEqual([]);
    });

    it('returns stored v2 data when valid', () => {
        const stored = {
            version: 2,
            activeListId: 'abc',
            lists: [{ id: 'abc', name: 'Test', createdAt: 0, entries: [] }],
        };
        ls.setItem('usgs_watchlist', JSON.stringify(stored));
        expect(loadWatchlistData()).toEqual(stored);
    });

    it('skips damaged lists and entries, and keeps the good ones', () => {
        const good = { id: 'e1', siteId: '1', siteLabel: 'A', paramCd: '00060', paramLabel: 'Flow', addedAt: 0 };
        ls.setItem('usgs_watchlist', JSON.stringify({
            version: 2, activeListId: 'gone',
            lists: [null, 'x', { id: 'a', name: 'Mine', entries: [good, null, { siteId: 5 }] }, { id: 'b', name: 'No entries' }],
        }));
        const data = loadWatchlistData();
        expect(data.activeListId).toBe('a');
        expect(data.lists.map(l => [l.name, l.entries])).toEqual([['Mine', [good]], ['No entries', []]]);
    });

    it('repairs an entry that lost its id and labels, so it can still be removed', () => {
        ls.setItem('usgs_watchlist', JSON.stringify({
            version: 2, activeListId: 'a', lists: [{ id: 'a', name: 'Mine', entries: [{ siteId: '1', paramCd: '00060' }] }],
        }));
        const [entry] = loadWatchlistData().lists[0].entries;
        expect(entry).toMatchObject({ siteLabel: '1', paramLabel: 'Streamflow' });
        expect(removeEntry('a', entry.id).lists[0].entries).toEqual([]);
    });

    // ── v1 migration ────────────────────────────────────────────────────────────

    it('migrates a v1 flat array to v2 format', () => {
        const v1 = [
            { id: 'e1', siteId: '01333000', siteLabel: 'Site A', paramCd: '00060', paramLabel: 'Flow', addedAt: 0 },
        ];
        ls.setItem('usgs_watchlist', JSON.stringify(v1));
        const data = loadWatchlistData();
        expect(data.version).toBe(2);
        expect(data.lists).toHaveLength(1);
        expect(data.lists[0].name).toBe('My Watchlist');
        expect(data.lists[0].entries).toHaveLength(1);
        expect(data.lists[0].entries[0].siteId).toBe('01333000');
        expect(data.activeListId).toBe(data.lists[0].id);
    });

    it('persists the migrated v2 data back to localStorage', () => {
        ls.setItem('usgs_watchlist', JSON.stringify([]));
        loadWatchlistData();
        const reparsed = JSON.parse(ls.getItem('usgs_watchlist'));
        expect(reparsed.version).toBe(2);
    });

    it('caps v1 migration at MAX_LIST_ENTRIES entries', () => {
        const v1 = Array.from({ length: MAX_LIST_ENTRIES + 5 }, (_, i) => ({
            id: `e${i}`, siteId: `0${i}`, siteLabel: `S${i}`, paramCd: '00060', paramLabel: 'Flow', addedAt: i,
        }));
        ls.setItem('usgs_watchlist', JSON.stringify(v1));
        const data = loadWatchlistData();
        expect(data.lists[0].entries).toHaveLength(MAX_LIST_ENTRIES);
    });
});

// ── MAX_LIST_ENTRIES constant ─────────────────────────────────────────────────

describe('MAX_LIST_ENTRIES', () => {
    it('equals 20', () => {
        expect(MAX_LIST_ENTRIES).toBe(20);
    });
});

// ── createList ────────────────────────────────────────────────────────────────

describe('createList', () => {
    it('creates a list with the given name', () => {
        const data = createList('Pacific Northwest');
        expect(data.lists).toHaveLength(1);
        expect(data.lists[0].name).toBe('Pacific Northwest');
    });

    it('sets the new list as active', () => {
        const data = createList('Flood Watch');
        expect(data.activeListId).toBe(data.lists[0].id);
    });

    it('assigns a unique id and a createdAt timestamp', () => {
        const data = createList('A');
        expect(data.lists[0].id).toBeTruthy();
        expect(typeof data.lists[0].createdAt).toBe('number');
    });

    it('initialises with empty entries', () => {
        const data = createList('A');
        expect(data.lists[0].entries).toEqual([]);
    });

    it('defaults name to "My Watchlist" when blank', () => {
        const data = createList('');
        expect(data.lists[0].name).toBe('My Watchlist');
    });

    it('defaults name to "My Watchlist" when whitespace only', () => {
        const data = createList('   ');
        expect(data.lists[0].name).toBe('My Watchlist');
    });

    it('creates multiple lists without collision', () => {
        createList('A');
        const data = createList('B');
        expect(data.lists).toHaveLength(2);
        expect(data.lists[0].id).not.toBe(data.lists[1].id);
    });

    it('sets the most recently created list as active', () => {
        createList('A');
        const data = createList('B');
        expect(data.activeListId).toBe(data.lists[1].id);
    });
});

// ── renameList ────────────────────────────────────────────────────────────────

describe('renameList', () => {
    it('renames an existing list', () => {
        const created = createList('Old Name');
        const id = created.lists[0].id;
        const data = renameList(id, 'New Name');
        expect(data.lists[0].name).toBe('New Name');
    });

    it('trims whitespace from the new name', () => {
        const created = createList('A');
        const id = created.lists[0].id;
        const data = renameList(id, '  Trimmed  ');
        expect(data.lists[0].name).toBe('Trimmed');
    });

    it('does not rename when new name is blank', () => {
        const created = createList('Keep This');
        const id = created.lists[0].id;
        const data = renameList(id, '');
        expect(data.lists[0].name).toBe('Keep This');
    });

    it('no-ops silently when listId is not found', () => {
        createList('A');
        const data = renameList('unknown-id', 'New');
        expect(data.lists[0].name).toBe('A');
    });
});

// ── deleteList ────────────────────────────────────────────────────────────────

describe('deleteList', () => {
    it('removes the list from the lists array', () => {
        const created = createList('To Delete');
        const id = created.lists[0].id;
        const data = deleteList(id);
        expect(data.lists).toHaveLength(0);
    });

    it('sets activeListId to null when the only list is deleted', () => {
        const created = createList('Only');
        const data = deleteList(created.lists[0].id);
        expect(data.activeListId).toBeNull();
    });

    it('sets activeListId to the first remaining list when the active list is deleted', () => {
        createList('First');
        const second = createList('Second');  // active after creation
        const firstId = loadWatchlistData().lists[0].id;
        const data = deleteList(second.lists[1].id);
        expect(data.activeListId).toBe(firstId);
    });

    it('preserves activeListId when a non-active list is deleted', () => {
        createList('First');
        const second = createList('Second');  // becomes active
        const activeId = second.activeListId;
        const firstId  = loadWatchlistData().lists[0].id;
        const data = deleteList(firstId);
        expect(data.activeListId).toBe(activeId);
    });

    it('no-ops silently when listId is not found', () => {
        createList('A');
        const data = deleteList('no-such-id');
        expect(data.lists).toHaveLength(1);
    });
});

// ── setActiveList ─────────────────────────────────────────────────────────────

describe('setActiveList', () => {
    it('sets the active list to an existing list', () => {
        const d1 = createList('First');
        createList('Second');  // becomes active
        const firstId = d1.lists[0].id;
        const data = setActiveList(firstId);
        expect(data.activeListId).toBe(firstId);
    });

    it('no-ops when listId does not exist', () => {
        createList('Only');
        const before = loadWatchlistData().activeListId;
        const data   = setActiveList('non-existent');
        expect(data.activeListId).toBe(before);
    });
});

// ── getActiveList ─────────────────────────────────────────────────────────────

describe('getActiveList', () => {
    it('returns null when no lists exist', () => {
        expect(getActiveList()).toBeNull();
    });

    it('returns the active list', () => {
        createList('Mine');
        const list = getActiveList();
        expect(list).not.toBeNull();
        expect(list.name).toBe('Mine');
    });

    it('returns the correct list after switching', () => {
        const d1 = createList('First');
        createList('Second');
        setActiveList(d1.lists[0].id);
        expect(getActiveList().name).toBe('First');
    });
});

// ── addEntryToActiveList ──────────────────────────────────────────────────────

describe('addEntryToActiveList', () => {
    it('returns result "ok" and adds entry to the active list', () => {
        createList('Test');
        const { result, data } = addEntryToActiveList({
            siteId: '01333000', siteLabel: 'Green River', paramCd: '00060', paramLabel: 'Streamflow',
        });
        expect(result).toBe('ok');
        expect(data.lists[0].entries).toHaveLength(1);
        expect(data.lists[0].entries[0].siteId).toBe('01333000');
    });

    it('auto-creates a default list when none exists', () => {
        const { result, data } = addEntryToActiveList({
            siteId: '01333000', siteLabel: 'G', paramCd: '00060', paramLabel: 'Flow',
        });
        expect(result).toBe('ok');
        expect(data.lists).toHaveLength(1);
        expect(data.lists[0].name).toBe('My Watchlist');
        expect(data.activeListId).toBe(data.lists[0].id);
    });

    it('returns result "duplicate" and does not add when siteId+paramCd already exists', () => {
        createList('Test');
        addEntryToActiveList({ siteId: '01333000', siteLabel: 'G', paramCd: '00060', paramLabel: 'Flow' });
        const { result, data } = addEntryToActiveList({
            siteId: '01333000', siteLabel: 'G', paramCd: '00060', paramLabel: 'Flow',
        });
        expect(result).toBe('duplicate');
        expect(data.lists[0].entries).toHaveLength(1);
    });

    it('returns result "max_entries" when the list is full', () => {
        createList('Full');
        for (let i = 0; i < MAX_LIST_ENTRIES; i++) {
            addEntryToActiveList({ siteId: `0${i}`, siteLabel: `S${i}`, paramCd: '00060', paramLabel: 'Flow' });
        }
        const { result } = addEntryToActiveList({
            siteId: '99999999', siteLabel: 'Extra', paramCd: '00060', paramLabel: 'Flow',
        });
        expect(result).toBe('max_entries');
    });

    it('does not add the entry when max_entries is reached', () => {
        createList('Full');
        for (let i = 0; i < MAX_LIST_ENTRIES; i++) {
            addEntryToActiveList({ siteId: `0${i}`, siteLabel: `S${i}`, paramCd: '00060', paramLabel: 'Flow' });
        }
        addEntryToActiveList({ siteId: '99999999', siteLabel: 'Extra', paramCd: '00060', paramLabel: 'Flow' });
        expect(getActiveList().entries).toHaveLength(MAX_LIST_ENTRIES);
    });

    it('allows same site+param in different lists', () => {
        const d1 = createList('List 1');
        addEntryToActiveList({ siteId: '01333000', siteLabel: 'G', paramCd: '00060', paramLabel: 'Flow' });
        createList('List 2');
        const { result } = addEntryToActiveList({
            siteId: '01333000', siteLabel: 'G', paramCd: '00060', paramLabel: 'Flow',
        });
        expect(result).toBe('ok');
        // Both lists each have one entry
        const stored = loadWatchlistData();
        expect(stored.lists[0].entries).toHaveLength(1);
        expect(stored.lists[1].entries).toHaveLength(1);
    });

    it('records addedAt as a number', () => {
        createList('T');
        const before = Date.now();
        addEntryToActiveList({ siteId: '01333000', siteLabel: 'G', paramCd: '00060', paramLabel: 'Flow' });
        const after = Date.now();
        const { addedAt } = getActiveList().entries[0];
        expect(typeof addedAt).toBe('number');
        expect(addedAt).toBeGreaterThanOrEqual(before);
        expect(addedAt).toBeLessThanOrEqual(after);
    });

    it('assigns unique ids to each entry', () => {
        createList('T');
        addEntryToActiveList({ siteId: '01333000', siteLabel: 'A', paramCd: '00060', paramLabel: 'Flow' });
        addEntryToActiveList({ siteId: '09876543', siteLabel: 'B', paramCd: '00065', paramLabel: 'Height' });
        const entries = getActiveList().entries;
        expect(entries[0].id).not.toBe(entries[1].id);
    });
});

// ── removeEntry ───────────────────────────────────────────────────────────────

describe('removeEntry', () => {
    it('removes the entry from the specified list', () => {
        createList('T');
        addEntryToActiveList({ siteId: '01333000', siteLabel: 'G', paramCd: '00060', paramLabel: 'Flow' });
        const { id: listId, entries } = getActiveList();
        const entryId = entries[0].id;
        removeEntry(listId, entryId);
        expect(getActiveList().entries).toHaveLength(0);
    });

    it('persists the removal to localStorage', () => {
        createList('T');
        addEntryToActiveList({ siteId: '01333000', siteLabel: 'G', paramCd: '00060', paramLabel: 'Flow' });
        const list = getActiveList();
        removeEntry(list.id, list.entries[0].id);
        expect(loadWatchlistData().lists[0].entries).toHaveLength(0);
    });

    it('only removes the matching entry when multiple exist', () => {
        createList('T');
        addEntryToActiveList({ siteId: '01333000', siteLabel: 'A', paramCd: '00060', paramLabel: 'Flow' });
        addEntryToActiveList({ siteId: '09876543', siteLabel: 'B', paramCd: '00065', paramLabel: 'Height' });
        const list = getActiveList();
        removeEntry(list.id, list.entries[0].id);
        expect(getActiveList().entries).toHaveLength(1);
        expect(getActiveList().entries[0].siteId).toBe('09876543');
    });

    it('no-ops silently when entryId is not found', () => {
        createList('T');
        addEntryToActiveList({ siteId: '01333000', siteLabel: 'G', paramCd: '00060', paramLabel: 'Flow' });
        const list = getActiveList();
        removeEntry(list.id, 'no-such-entry');
        expect(getActiveList().entries).toHaveLength(1);
    });

    it('no-ops silently when listId is not found', () => {
        createList('T');
        addEntryToActiveList({ siteId: '01333000', siteLabel: 'G', paramCd: '00060', paramLabel: 'Flow' });
        removeEntry('no-such-list', 'any-entry-id');
        expect(getActiveList().entries).toHaveLength(1);
    });
});

// ── isInActiveList ────────────────────────────────────────────────────────────

describe('isInActiveList', () => {
    it('returns false when no lists exist', () => {
        expect(isInActiveList('01333000', '00060')).toBe(false);
    });

    it('returns true when the exact siteId+paramCd pair is in the active list', () => {
        createList('T');
        addEntryToActiveList({ siteId: '01333000', siteLabel: 'G', paramCd: '00060', paramLabel: 'Flow' });
        expect(isInActiveList('01333000', '00060')).toBe(true);
    });

    it('returns false when site matches but param differs', () => {
        createList('T');
        addEntryToActiveList({ siteId: '01333000', siteLabel: 'G', paramCd: '00060', paramLabel: 'Flow' });
        expect(isInActiveList('01333000', '00065')).toBe(false);
    });

    it('returns false when param matches but site differs', () => {
        createList('T');
        addEntryToActiveList({ siteId: '01333000', siteLabel: 'G', paramCd: '00060', paramLabel: 'Flow' });
        expect(isInActiveList('09876543', '00060')).toBe(false);
    });

    it('reflects the active list after switching', () => {
        const d1 = createList('List 1');
        addEntryToActiveList({ siteId: '01333000', siteLabel: 'G', paramCd: '00060', paramLabel: 'Flow' });
        createList('List 2');  // becomes active — entry not here
        expect(isInActiveList('01333000', '00060')).toBe(false);
        setActiveList(d1.lists[0].id);
        expect(isInActiveList('01333000', '00060')).toBe(true);
    });

    it('returns false after the entry has been removed', () => {
        createList('T');
        addEntryToActiveList({ siteId: '01333000', siteLabel: 'G', paramCd: '00060', paramLabel: 'Flow' });
        const list = getActiveList();
        removeEntry(list.id, list.entries[0].id);
        expect(isInActiveList('01333000', '00060')).toBe(false);
    });
});

// ── reorderEntries ────────────────────────────────────────────────────────────

describe('reorderEntries', () => {
    // Helper: create a list with entries labelled A, B, C, D, E
    function makeList() {
        createList('T');
        const list = getActiveList();
        ['A', 'B', 'C', 'D', 'E'].forEach((label, i) => {
            addEntryToActiveList({ siteId: `0${i}`, siteLabel: label, paramCd: '00060', paramLabel: 'Flow' });
        });
        return list.id;
    }

    function siteLabels() {
        return getActiveList().entries.map(e => e.siteLabel);
    }

    it('moves an item forward (drag first to last position)', () => {
        const listId = makeList();
        reorderEntries(listId, 0, 5);          // insert A before index 5 (after E)
        expect(siteLabels()).toEqual(['B', 'C', 'D', 'E', 'A']);
    });

    it('moves an item backward (drag last to first position)', () => {
        const listId = makeList();
        reorderEntries(listId, 4, 0);          // insert E before index 0
        expect(siteLabels()).toEqual(['E', 'A', 'B', 'C', 'D']);
    });

    it('moves an item one step forward', () => {
        const listId = makeList();
        reorderEntries(listId, 1, 3);          // move B before D (after C)
        expect(siteLabels()).toEqual(['A', 'C', 'B', 'D', 'E']);
    });

    it('moves an item one step backward', () => {
        const listId = makeList();
        reorderEntries(listId, 2, 1);          // move C before B
        expect(siteLabels()).toEqual(['A', 'C', 'B', 'D', 'E']);
    });

    it('moves middle item to end', () => {
        const listId = makeList();
        reorderEntries(listId, 2, 5);          // move C to after E
        expect(siteLabels()).toEqual(['A', 'B', 'D', 'E', 'C']);
    });

    // ── No-op cases ───────────────────────────────────────────────────────────

    it('no-ops when insertBeforeIndex === fromIndex (drop on self, top half)', () => {
        const listId = makeList();
        reorderEntries(listId, 2, 2);
        expect(siteLabels()).toEqual(['A', 'B', 'C', 'D', 'E']);
    });

    it('no-ops when insertBeforeIndex === fromIndex + 1 (drop on self, bottom half)', () => {
        const listId = makeList();
        reorderEntries(listId, 2, 3);
        expect(siteLabels()).toEqual(['A', 'B', 'C', 'D', 'E']);
    });

    it('no-ops when listId is not found', () => {
        makeList();
        reorderEntries('no-such-id', 0, 4);
        expect(siteLabels()).toEqual(['A', 'B', 'C', 'D', 'E']);
    });

    it('no-ops when fromIndex is negative', () => {
        const listId = makeList();
        reorderEntries(listId, -1, 3);
        expect(siteLabels()).toEqual(['A', 'B', 'C', 'D', 'E']);
    });

    it('no-ops when fromIndex equals list length (out of bounds)', () => {
        const listId = makeList();
        reorderEntries(listId, 5, 0);
        expect(siteLabels()).toEqual(['A', 'B', 'C', 'D', 'E']);
    });

    // ── Persistence ───────────────────────────────────────────────────────────

    it('persists the new order to localStorage', () => {
        const listId = makeList();
        reorderEntries(listId, 0, 5);
        expect(loadWatchlistData().lists[0].entries.map(e => e.siteLabel))
            .toEqual(['B', 'C', 'D', 'E', 'A']);
    });

    // ── Boundary: insertBeforeIndex clamping ──────────────────────────────────

    it('clamps insertBeforeIndex below 0 to 0', () => {
        const listId = makeList();
        reorderEntries(listId, 4, -5);         // clamp to 0 → move E to start
        expect(siteLabels()).toEqual(['E', 'A', 'B', 'C', 'D']);
    });

    it('clamps insertBeforeIndex above n to n', () => {
        const listId = makeList();
        reorderEntries(listId, 0, 999);        // clamp to 5 → move A to end
        expect(siteLabels()).toEqual(['B', 'C', 'D', 'E', 'A']);
    });
});

// ── Backup of damaged data ────────────────────────────────────────────────────

const entry = (siteId, paramCd = '00060') => ({ siteId, siteLabel: `Site ${siteId}`, paramCd, paramLabel: 'Flow' });
const store = value => ls.setItem('usgs_watchlist', typeof value === 'string' ? value : JSON.stringify(value));
const v2    = (...lists) => ({ version: 2, activeListId: lists[0]?.id ?? null, lists });

describe('backup of damaged data', () => {
    it.each([
        ['malformed JSON',         '{bad json'],
        ['an unknown version',     { version: 3, lists: [] }],
        ['a damaged entry',        v2({ id: 'a', name: 'Mine', entries: [entry('1'), { siteId: 5 }] })],
        ['a damaged list',         v2({ id: 'a', name: 'Mine', entries: [] }, null)],
        ['entries of a wrong type', v2({ id: 'a', name: 'Mine', entries: { 0: entry('1') } })],
        ['a v1 array over the limit', Array.from({ length: 21 }, (_, i) => entry(String(i)))],
    ])('keeps the original text of %s, even after a save', (_, value) => {
        store(value);
        const original = ls.getItem('usgs_watchlist');
        loadWatchlistData();
        addEntryToActiveList(entry('99'));
        loadWatchlistData();
        expect(getWatchlistBackup().map(c => c.raw)).toEqual([original]);
    });

    it('makes no copy of good data', () => {
        store([entry('1')]);  // v1
        loadWatchlistData();
        createList('B');
        store(v2({ id: 'a', name: 'No entries field' }));
        loadWatchlistData();
        expect(getWatchlistBackup()).toEqual([]);
    });

    it('does not overwrite damaged data when the copy cannot be stored', () => {
        store('{bad json');
        const setItem = ls.setItem;
        ls.setItem = (k, v) => {
            if (k === 'usgs_watchlist_backup') throw new Error('QuotaExceededError');
            setItem(k, v);
        };
        expect(addEntryToActiveList(entry('1')).result).toBe('save_failed');
        expect(ls.getItem('usgs_watchlist')).toBe('{bad json');
    });

    it('deletes the copy when asked, and does not make it again', () => {
        store(v2({ id: 'a', name: 'Mine', entries: [entry('1'), null] }));
        loadWatchlistData();
        discardWatchlistBackup();
        expect(loadWatchlistData().lists[0].entries).toHaveLength(1);
        expect(getWatchlistBackup()).toEqual([]);
    });
});

describe('save failures', () => {
    it('reports a failed save until one succeeds', () => {
        const setItem = ls.setItem;
        ls.setItem = () => { throw new Error('QuotaExceededError'); };
        expect(addEntryToActiveList(entry('1')).result).toBe('save_failed');
        expect(watchlistSaveFailed()).toBe(true);
        ls.setItem = setItem;
        expect(addEntryToActiveList(entry('1')).result).toBe('ok');
        expect(watchlistSaveFailed()).toBe(false);
    });
});

// ── Export and import ─────────────────────────────────────────────────────────

describe('export and import', () => {
    const contents = () => loadWatchlistData().lists.map(l => [l.name, l.entries.map(e => e.siteId)]);

    it('restores an export in an empty browser, with the same active list', () => {
        createList('A'); addEntryToActiveList(entry('1'));
        createList('B'); addEntryToActiveList(entry('2'));
        setActiveList(loadWatchlistData().lists[0].id);
        const file = exportWatchlists();
        ls.clear();
        expect(importWatchlists(file)).toEqual({ lists: 2, entries: 2, noRoom: 0, damaged: false });
        expect(contents()).toEqual([['A', ['1']], ['B', ['2']]]);
        expect(getActiveList().name).toBe('A');
    });

    it('adds only what is missing, and changes nothing the second time', () => {
        createList('Mine'); addEntryToActiveList(entry('1'));
        const file = JSON.stringify(v2(
            { id: 'x', name: 'Mine',  entries: [entry('1'), entry('2')] },
            { id: 'y', name: 'Other', entries: [entry('3')] }));
        expect(importWatchlists(file)).toMatchObject({ lists: 1, entries: 2 });
        expect(importWatchlists(file)).toMatchObject({ lists: 0, entries: 0 });
        expect(contents()).toEqual([['Mine', ['1', '2']], ['Other', ['3']]]);
        expect(getActiveList().name).toBe('Mine');
    });

    it('matches a renamed list by its id, and keeps its new name', () => {
        createList('Old'); addEntryToActiveList(entry('1'));
        const file = exportWatchlists();
        renameList(getActiveList().id, 'New');
        importWatchlists(file);
        expect(contents()).toEqual([['New', ['1']]]);
    });

    it('keeps two lists of one name apart', () => {
        importWatchlists(JSON.stringify(v2(
            { id: 'x', name: 'Same', entries: [entry('1')] }, { id: 'y', name: 'Same', entries: [entry('2')] })));
        expect(contents()).toEqual([['Same', ['1']], ['Same', ['2']]]);
    });

    it('counts the gages that do not fit', () => {
        createList('Mine');
        for (let i = 0; i < MAX_LIST_ENTRIES - 1; i++) addEntryToActiveList(entry(`0${i}`));
        const file = JSON.stringify(v2({ id: 'x', name: 'Mine', entries: [entry('91'), entry('92'), entry('93')] }));
        expect(importWatchlists(file)).toMatchObject({ entries: 1, noRoom: 2 });
    });

    it('imports the good part of a damaged file and says so', () => {
        const file = JSON.stringify(v2({ id: 'x', name: 'Mine', entries: [entry('1'), null] }));
        expect(importWatchlists(file)).toMatchObject({ entries: 1, damaged: true });
    });

    it.each(['', 'not json', '{}', '42', 'null'])('rejects %j and leaves the lists alone', text => {
        createList('Mine');
        expect(importWatchlists(text)).toEqual({ error: 'unreadable' });
        expect(contents()).toEqual([['Mine', []]]);
    });

    it('reports a failed save', () => {
        ls.setItem = () => { throw new Error('QuotaExceededError'); };
        expect(importWatchlists(JSON.stringify(v2()))).toEqual({ error: 'save_failed' });
    });
});
