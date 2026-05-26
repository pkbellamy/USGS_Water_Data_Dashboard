import { loadWatchlist, removeWatchlistEntry, isInWatchlist } from '../api/watchlist.js';
import { escapeHtml } from '../utils/format.js';

// ── Module state ───────────────────────────────────────────────────────────────
let _onLoad    = null;  // (siteId, paramCd) → void
let _onCompare = null;  // (siteId, paramCd) → void

// ── Public API ─────────────────────────────────────────────────────────────────

/**
 * Initialize the watchlist drawer. Call once from main.js::init().
 * @param {{ onLoad: Function, onCompare: Function }} callbacks
 *   onLoad(siteId, paramCd)    — load a watchlist entry as the primary series
 *   onCompare(siteId, paramCd) — append a watchlist entry as a comparison series
 */
export function initWatchlistDrawer({ onLoad, onCompare }) {
    _onLoad    = onLoad;
    _onCompare = onCompare;

    document.getElementById('watchlistBtn').addEventListener('click', openWatchlistDrawer);
    document.getElementById('watchlistDrawerClose').addEventListener('click', closeWatchlistDrawer);
    document.getElementById('watchlistBackdrop').addEventListener('click', closeWatchlistDrawer);

    // Event delegation on the drawer body — handles Load, Compare, Remove buttons
    document.getElementById('watchlistDrawerBody').addEventListener('click', e => {
        const btn = e.target.closest('button[data-action]');
        if (!btn) return;
        const { action, entryId, siteId, paramCd } = btn.dataset;

        if (action === 'load') {
            _onLoad?.(siteId, paramCd);

        } else if (action === 'compare') {
            _onCompare?.(siteId, paramCd);

        } else if (action === 'remove') {
            removeWatchlistEntry(entryId);
            refreshWatchlistDrawer();
            _syncBadge();
        }
    });

    _syncBadge();  // show count at startup if watchlist is non-empty
}

/** Open the watchlist drawer, re-rendering entries first. */
export function openWatchlistDrawer() {
    refreshWatchlistDrawer();
    const drawer   = document.getElementById('watchlistDrawer');
    const backdrop = document.getElementById('watchlistBackdrop');
    drawer.removeAttribute('hidden');
    backdrop.removeAttribute('hidden');
    drawer.setAttribute('aria-hidden', 'false');
    // Defer adding .open so the transition plays (hidden→visible must settle first)
    requestAnimationFrame(() => drawer.classList.add('open'));
}

/** Close the watchlist drawer with a slide-out transition. */
export function closeWatchlistDrawer() {
    const drawer   = document.getElementById('watchlistDrawer');
    const backdrop = document.getElementById('watchlistBackdrop');
    drawer.classList.remove('open');
    drawer.setAttribute('aria-hidden', 'true');
    backdrop.setAttribute('hidden', '');
    drawer.addEventListener('transitionend', () => {
        if (!drawer.classList.contains('open')) drawer.setAttribute('hidden', '');
    }, { once: true });
}

/** Re-render the drawer body from the current watchlist state. */
export function refreshWatchlistDrawer() {
    const entries = loadWatchlist();
    const body    = document.getElementById('watchlistDrawerBody');
    if (!body) return;

    if (entries.length === 0) {
        body.innerHTML = `
            <div class="watchlist-empty">
                <p>No saved sites yet.</p>
                <p>Load a site and click ☆ next to<br>"Station Information" to save it.</p>
            </div>`;
        return;
    }

    body.innerHTML = entries.map(e => `
        <div class="watchlist-entry">
            <div class="watchlist-entry-info">
                <div class="watchlist-site-label" title="${escapeHtml(e.siteLabel)}">${escapeHtml(e.siteLabel)}</div>
                <div class="watchlist-param-label">${escapeHtml(e.paramLabel)}</div>
                <div class="watchlist-site-id">${escapeHtml(e.siteId)}</div>
            </div>
            <div class="watchlist-entry-actions">
                <button type="button" class="watchlist-action-btn watchlist-load-btn"
                        data-action="load"
                        data-site-id="${escapeHtml(e.siteId)}"
                        data-param-cd="${escapeHtml(e.paramCd)}"
                        title="Load as primary series">Load</button>
                <button type="button" class="watchlist-action-btn watchlist-compare-btn"
                        data-action="compare"
                        data-site-id="${escapeHtml(e.siteId)}"
                        data-param-cd="${escapeHtml(e.paramCd)}"
                        title="Add as comparison series">+ Compare</button>
                <button type="button" class="watchlist-action-btn watchlist-remove-btn"
                        data-action="remove"
                        data-entry-id="${escapeHtml(e.id)}"
                        title="Remove from watchlist">&#x2715;</button>
            </div>
        </div>`).join('');

    _syncBadge();
}

/**
 * Update the ☆/★ star button state based on whether the given site+param
 * is currently in the watchlist. Shows the button if it was hidden.
 * @param {string} siteId
 * @param {string} paramCd
 */
export function updateWatchlistStar(siteId, paramCd) {
    const btn = document.getElementById('watchlistStar');
    if (!btn) return;
    const saved = isInWatchlist(siteId, paramCd);
    btn.textContent = saved ? '★' : '☆';
    btn.classList.toggle('watchlist-star--saved', saved);
    btn.title = saved ? 'Remove from watchlist' : 'Save to watchlist';
    btn.dataset.siteId  = siteId;
    btn.dataset.paramCd = paramCd;
    btn.removeAttribute('hidden');
}

// ── Private helpers ────────────────────────────────────────────────────────────

/** Update the badge count on the sidebar header button. */
function _syncBadge() {
    const badge = document.getElementById('watchlistBadge');
    if (!badge) return;
    const count = loadWatchlist().length;
    badge.textContent = count > 0 ? String(count) : '';
}
