import { WATCHLIST_KEY } from '../constants.js';

/**
 * @typedef {object} WatchlistEntry
 * @property {string} id         — unique identifier (crypto.randomUUID)
 * @property {string} siteId     — USGS site number, e.g. "01333000"
 * @property {string} siteLabel  — human-readable site name
 * @property {string} paramCd    — USGS parameter code, e.g. "00060"
 * @property {string} paramLabel — human-readable parameter name
 * @property {number} addedAt    — Date.now() at time of addition
 */

// ── Storage helpers ───────────────────────────────────────────────────────────
// These two functions are the only places that touch localStorage.
// To migrate to a backend API, replace loadWatchlist / saveWatchlist
// with async fetch calls and update callers accordingly.

/**
 * Load the watchlist from localStorage.
 * Returns [] on absent, corrupt, or non-array values — never throws.
 * @returns {WatchlistEntry[]}
 */
export function loadWatchlist() {
    try {
        const raw    = localStorage.getItem(WATCHLIST_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

/**
 * Persist the watchlist to localStorage.
 * Fails silently (private browsing or quota exceeded).
 * @param {WatchlistEntry[]} entries
 */
export function saveWatchlist(entries) {
    try {
        localStorage.setItem(WATCHLIST_KEY, JSON.stringify(entries));
    } catch {
        // localStorage unavailable — fail silently
    }
}

// ── Entry helpers ─────────────────────────────────────────────────────────────

/** Generate a unique ID, preferring crypto.randomUUID where available. */
function _generateId() {
    return typeof crypto?.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/**
 * Add a site+parameter pair to the watchlist.
 * No-ops silently if the exact siteId+paramCd combination already exists.
 * @param {{ siteId: string, siteLabel: string, paramCd: string, paramLabel: string }} entry
 * @returns {WatchlistEntry[]} the updated watchlist
 */
export function addWatchlistEntry({ siteId, siteLabel, paramCd, paramLabel }) {
    const entries = loadWatchlist();
    if (entries.some(e => e.siteId === siteId && e.paramCd === paramCd)) return entries;
    entries.push({ id: _generateId(), siteId, siteLabel, paramCd, paramLabel, addedAt: Date.now() });
    saveWatchlist(entries);
    return entries;
}

/**
 * Remove an entry by its unique id.
 * No-ops if the id is not found.
 * @param {string} id
 * @returns {WatchlistEntry[]} the updated watchlist
 */
export function removeWatchlistEntry(id) {
    const entries = loadWatchlist().filter(e => e.id !== id);
    saveWatchlist(entries);
    return entries;
}

/**
 * Return true if the given siteId+paramCd pair exists in the watchlist.
 * @param {string} siteId
 * @param {string} paramCd
 * @returns {boolean}
 */
export function isInWatchlist(siteId, paramCd) {
    return loadWatchlist().some(e => e.siteId === siteId && e.paramCd === paramCd);
}
