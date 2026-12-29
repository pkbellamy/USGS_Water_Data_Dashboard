import { WATCHLIST_KEY, getParamName } from '../constants.js';

// ── Constants ─────────────────────────────────────────────────────────────────

/** Maximum number of entries permitted in a single list. */
export const MAX_LIST_ENTRIES = 20;

const DEFAULT_LIST_NAME = 'My Watchlist';

// ── Type definitions ──────────────────────────────────────────────────────────

/**
 * @typedef {object} WatchlistEntry
 * @property {string} id         — unique identifier (crypto.randomUUID)
 * @property {string} siteId     — USGS site number, e.g. "01333000"
 * @property {string} siteLabel  — human-readable site name
 * @property {string} paramCd    — USGS parameter code, e.g. "00060"
 * @property {string} paramLabel — human-readable parameter name
 * @property {number} addedAt    — Date.now() at time of addition
 */

/**
 * @typedef {object} WatchlistList
 * @property {string}           id        — unique identifier
 * @property {string}           name      — user-defined list name
 * @property {number}           createdAt — Date.now() at creation
 * @property {WatchlistEntry[]} entries   — max MAX_LIST_ENTRIES items
 */

/**
 * @typedef {object} WatchlistData
 * @property {number}          version      — schema version (2)
 * @property {string|null}     activeListId — id of the currently selected list
 * @property {WatchlistList[]} lists
 */

// ── Storage helpers ───────────────────────────────────────────────────────────
// _saveWatchlistData / loadWatchlistData are the only places that touch localStorage.
// To migrate to a backend API, replace these two functions with async fetch calls
// and update callers accordingly.

function _emptyData() {
    return { version: 2, activeListId: null, lists: [] };
}

const _isText = v => typeof v === 'string' && v !== '';

/** Keep the entries that name a site and a parameter; fill in anything else that is missing. */
function _cleanEntries(entries) {
    if (!Array.isArray(entries)) return [];
    return entries
        .filter(e => _isText(e?.siteId) && _isText(e?.paramCd) && /^\d{5}$/.test(e.paramCd))
        .map(e => ({
            ...e,
            // Derived, not random: the id must be the same on every load for Remove to work
            id:         _isText(e.id)         ? e.id         : `${e.siteId}-${e.paramCd}`,
            siteLabel:  _isText(e.siteLabel)  ? e.siteLabel  : e.siteId,
            paramLabel: _isText(e.paramLabel) ? e.paramLabel : getParamName(e.paramCd),
        }));
}

/** Repair or skip damaged lists and entries, so they never stop the app from starting. */
function _cleanData(data) {
    const lists = data.lists
        .filter(l => l && typeof l === 'object' && !Array.isArray(l))
        .map((l, i) => ({
            ...l,
            id:      _isText(l.id)   ? l.id   : `list-${i}`,
            name:    _isText(l.name) ? l.name : DEFAULT_LIST_NAME,
            entries: _cleanEntries(l.entries),
        }));
    const activeListId = lists.some(l => l.id === data.activeListId)
        ? data.activeListId
        : lists[0]?.id ?? null;
    return { ...data, activeListId, lists };
}

/**
 * Load watchlist data from localStorage. Damaged lists and entries are left out.
 * Automatically migrates v1 (flat array) to v2.
 * Never throws — returns empty data on any parse error.
 * @returns {WatchlistData}
 */
export function loadWatchlistData() {
    try {
        const raw    = localStorage.getItem(WATCHLIST_KEY);
        if (!raw) return _emptyData();
        const parsed = JSON.parse(raw);

        // ── v1 migration: old format was a plain array of entries ──────────────
        if (Array.isArray(parsed)) {
            const list = {
                id:        _generateId(),
                name:      DEFAULT_LIST_NAME,
                createdAt: Date.now(),
                entries:   _cleanEntries(parsed).slice(0, MAX_LIST_ENTRIES),
            };
            const data = { version: 2, activeListId: list.id, lists: [list] };
            _saveWatchlistData(data);   // persist the migrated format
            return data;
        }

        if (parsed?.version === 2 && Array.isArray(parsed.lists)) return _cleanData(parsed);
        return _emptyData();
    } catch {
        return _emptyData();
    }
}

/**
 * Persist watchlist data to localStorage.
 * Fails silently (private browsing or quota exceeded).
 * @param {WatchlistData} data
 */
function _saveWatchlistData(data) {
    try {
        localStorage.setItem(WATCHLIST_KEY, JSON.stringify(data));
    } catch {
        // localStorage unavailable — fail silently
    }
}

// ── ID generator ──────────────────────────────────────────────────────────────

function _generateId() {
    return typeof crypto?.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

// ── List accessors ────────────────────────────────────────────────────────────

/**
 * Return the active list, or null if no lists exist or activeListId is unset.
 * @returns {WatchlistList|null}
 */
export function getActiveList() {
    const data = loadWatchlistData();
    return data.lists.find(l => l.id === data.activeListId) ?? null;
}

/**
 * Return true if the active list contains the given siteId+paramCd pair.
 * Returns false when there is no active list.
 * @param {string} siteId
 * @param {string} paramCd
 * @returns {boolean}
 */
export function isInActiveList(siteId, paramCd) {
    const list = getActiveList();
    return list ? list.entries.some(e => e.siteId === siteId && e.paramCd === paramCd) : false;
}

// ── List management ───────────────────────────────────────────────────────────

/**
 * Create a new named list and set it as the active list.
 * @param {string} name — trimmed to DEFAULT_LIST_NAME if blank
 * @returns {WatchlistData} updated data
 */
export function createList(name) {
    const data = loadWatchlistData();
    const list = {
        id:        _generateId(),
        name:      name?.trim() || DEFAULT_LIST_NAME,
        createdAt: Date.now(),
        entries:   [],
    };
    data.lists.push(list);
    data.activeListId = list.id;
    _saveWatchlistData(data);
    return data;
}

/**
 * Rename an existing list. No-ops if listId is not found.
 * @param {string} listId
 * @param {string} newName — trimmed; unchanged if blank
 * @returns {WatchlistData} updated data
 */
export function renameList(listId, newName) {
    const data = loadWatchlistData();
    const list = data.lists.find(l => l.id === listId);
    if (list && newName?.trim()) list.name = newName.trim();
    _saveWatchlistData(data);
    return data;
}

/**
 * Delete a list by id.
 * If the deleted list was active, the active list is set to the first remaining
 * list, or null if no lists remain.
 * No-ops if listId is not found.
 * @param {string} listId
 * @returns {WatchlistData} updated data
 */
export function deleteList(listId) {
    const data = loadWatchlistData();
    data.lists = data.lists.filter(l => l.id !== listId);
    if (data.activeListId === listId) {
        data.activeListId = data.lists[0]?.id ?? null;
    }
    _saveWatchlistData(data);
    return data;
}

/**
 * Set the active list. No-ops if listId does not correspond to an existing list.
 * @param {string} listId
 * @returns {WatchlistData} updated data
 */
export function setActiveList(listId) {
    const data = loadWatchlistData();
    if (data.lists.some(l => l.id === listId)) data.activeListId = listId;
    _saveWatchlistData(data);
    return data;
}

// ── Entry management ──────────────────────────────────────────────────────────

/**
 * Add a site+parameter entry to the active list.
 * Auto-creates a default list if none exists.
 * @param {{ siteId: string, siteLabel: string, paramCd: string, paramLabel: string }} entry
 * @returns {{ result: 'ok'|'max_entries'|'duplicate', data: WatchlistData }}
 */
export function addEntryToActiveList({ siteId, siteLabel, paramCd, paramLabel }) {
    const data = loadWatchlistData();
    let list = data.lists.find(l => l.id === data.activeListId);

    // Auto-create a default list when none exists
    if (!list) {
        list = { id: _generateId(), name: DEFAULT_LIST_NAME, createdAt: Date.now(), entries: [] };
        data.lists.push(list);
        data.activeListId = list.id;
    }

    if (list.entries.some(e => e.siteId === siteId && e.paramCd === paramCd)) {
        return { result: 'duplicate', data };
    }
    if (list.entries.length >= MAX_LIST_ENTRIES) {
        return { result: 'max_entries', data };
    }

    list.entries.push({ id: _generateId(), siteId, siteLabel, paramCd, paramLabel, addedAt: Date.now() });
    _saveWatchlistData(data);
    return { result: 'ok', data };
}

/**
 * Remove an entry from a specific list.
 * No-ops if either id is not found.
 * @param {string} listId
 * @param {string} entryId
 * @returns {WatchlistData} updated data
 */
export function removeEntry(listId, entryId) {
    const data = loadWatchlistData();
    const list = data.lists.find(l => l.id === listId);
    if (list) list.entries = list.entries.filter(e => e.id !== entryId);
    _saveWatchlistData(data);
    return data;
}

/**
 * Reorder entries within a list by moving the item at `fromIndex` so that it
 * is inserted *before* `insertBeforeIndex` in the original array.
 *
 * `insertBeforeIndex` ranges from 0 (insert at start) to n (insert at end),
 * mirroring the visual drop-indicator position between rows.
 *
 * No-ops when:
 *   - listId is not found
 *   - fromIndex is out of range
 *   - the move produces no visible change (drop onto itself or adjacent gap)
 *
 * @param {string} listId
 * @param {number} fromIndex          — current index of the dragged entry
 * @param {number} insertBeforeIndex  — position before which to insert (0…n)
 * @returns {WatchlistData} updated data
 */
export function reorderEntries(listId, fromIndex, insertBeforeIndex) {
    const data = loadWatchlistData();
    const list = data.lists.find(l => l.id === listId);
    if (!list) return data;

    const n = list.entries.length;
    if (fromIndex < 0 || fromIndex >= n) return data;

    const clamped = Math.max(0, Math.min(n, insertBeforeIndex));
    // Inserting immediately before or after the dragged item changes nothing
    if (clamped === fromIndex || clamped === fromIndex + 1) return data;

    const [moved]   = list.entries.splice(fromIndex, 1);
    // After removing the item, indices ≥ fromIndex shift down by one, so
    // adjust insertBeforeIndex if it was to the right of fromIndex.
    const adjusted  = fromIndex < clamped ? clamped - 1 : clamped;
    list.entries.splice(adjusted, 0, moved);

    _saveWatchlistData(data);
    return data;
}
