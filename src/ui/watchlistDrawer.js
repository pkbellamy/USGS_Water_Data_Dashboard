import {
    MAX_LIST_ENTRIES,
    loadWatchlistData,
    getActiveList,
    isInActiveList,
    createList,
    renameList,
    deleteList,
    setActiveList,
    removeEntry,
    reorderEntries,
    watchlistSaveFailed,
    getWatchlistBackup,
    discardWatchlistBackup,
    exportWatchlists,
    importWatchlists,
} from '../api/watchlist.js';
import { escapeHtml } from '../utils/format.js';
import { triggerDownload } from '../utils/download.js';

// ── Module state ───────────────────────────────────────────────────────────────
let _onLoad    = null;  // (siteId, paramCd) → void
let _onCompare = null;  // (siteId, paramCd) → void

// Drag-and-drop state (reset at the start and end of every drag gesture)
let _dragSrcIndex = null;   // entry index being dragged
let _dragListId   = null;   // list the drag originated from

// Pending feedback timer on #watchlistStar (see showWatchlistStarMessage)
let _starFeedbackTimer = null;

// Result of the latest import, shown until the drawer changes again
let _importMessage = '';

// ── Public API ─────────────────────────────────────────────────────────────────

/**
 * Initialize the watchlist drawer. Call once from main.js::init().
 * @param {{ onLoad: Function, onCompare: Function }} callbacks
 *   onLoad(siteId, paramCd)    — load an entry as the primary series
 *   onCompare(siteId, paramCd) — append an entry as a comparison series
 */
export function initWatchlistDrawer({ onLoad, onCompare }) {
    _onLoad    = onLoad;
    _onCompare = onCompare;

    document.getElementById('watchlistBtn').addEventListener('click', openWatchlistDrawer);
    document.getElementById('watchlistDrawerClose').addEventListener('click', closeWatchlistDrawer);
    document.getElementById('watchlistBackdrop').addEventListener('click', closeWatchlistDrawer);

    const body = document.getElementById('watchlistDrawerBody');

    // Click delegation — handles all button actions in the drawer
    body.addEventListener('click', e => {
        const btn = e.target.closest('button[data-action]');
        if (!btn) return;
        const { action, listId, entryId, siteId, paramCd } = btn.dataset;

        if (action === 'create-list') {
            _promptCreateList();

        } else if (action === 'rename-list') {
            _promptRenameList(listId, btn.dataset.listName);

        } else if (action === 'delete-list') {
            _confirmDeleteList(listId, btn.dataset.listName);

        } else if (action === 'load') {
            _onLoad?.(siteId, paramCd);

        } else if (action === 'compare') {
            _onCompare?.(siteId, paramCd);

        } else if (action === 'remove') {
            removeEntry(listId, entryId);
            refreshWatchlistDrawer();
        }
    });

    // Change delegation — handles the list selector dropdown
    body.addEventListener('change', e => {
        if (e.target.id === 'watchlistListSelect') {
            setActiveList(e.target.value);
            refreshWatchlistDrawer();
        }
    });

    document.getElementById('watchlistExport').addEventListener('click', () => {
        const day = new Date().toLocaleDateString('en-CA');  // YYYY-MM-DD, local
        triggerDownload(exportWatchlists(), `usgs_watchlists_${day}.json`, 'application/json');
    });

    const fileInput = document.getElementById('watchlistImportFile');
    document.getElementById('watchlistImport').addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', async () => {
        const [file] = fileInput.files;
        if (!file) return;
        const text = await file.text().catch(() => '');
        fileInput.value = '';  // so the same file can be chosen again
        _importMessage = _describeImport(importWatchlists(text));
        _render();
    });

    document.getElementById('watchlistNotice').addEventListener('click', e => {
        const { action } = e.target.dataset;
        if (action === 'download-backup') {
            triggerDownload(JSON.stringify(getWatchlistBackup(), null, 2), 'usgs_watchlists_damaged.json', 'application/json');
        } else if (action === 'discard-backup') {
            if (!window.confirm('Delete the copy of the damaged data? This cannot be undone.')) return;
            discardWatchlistBackup();
            refreshWatchlistDrawer();
        }
    });

    // ── Drag-and-drop reordering ───────────────────────────────────────────────
    body.addEventListener('dragstart', e => {
        // draggable="true" is on the handle, so e.target IS the handle.
        // Walk up to find the parent entry row which carries data-index / data-list-id.
        const entry = e.target.closest('.watchlist-entry[data-index]');
        if (!entry) return;
        _dragSrcIndex = parseInt(entry.dataset.index, 10);
        _dragListId   = entry.dataset.listId;
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', String(_dragSrcIndex));
        // Show the whole row as the ghost image, centred on the handle
        e.dataTransfer.setDragImage(entry, 24, Math.round(entry.offsetHeight / 2));
        // Defer adding .wl-dragging so the ghost snapshot is taken at full opacity first
        requestAnimationFrame(() => entry.classList.add('wl-dragging'));
    });

    body.addEventListener('dragover', e => {
        const entry = e.target.closest('.watchlist-entry[data-index]');
        if (!entry || _dragSrcIndex === null) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';

        // Determine whether cursor is in the top or bottom half of the target row
        const rect  = entry.getBoundingClientRect();
        const isTop = e.clientY < rect.top + rect.height / 2;
        const idx   = parseInt(entry.dataset.index, 10);

        // insertBeforeIndex: top half → before idx, bottom half → before idx+1
        const insertBefore = isTop ? idx : idx + 1;
        const isNoop = insertBefore === _dragSrcIndex || insertBefore === _dragSrcIndex + 1;

        // Clear previous indicators, apply current one
        _clearDragIndicators(body);
        if (!isNoop) {
            entry.classList.add(isTop ? 'wl-drop-above' : 'wl-drop-below');
        }
    });

    body.addEventListener('dragleave', e => {
        // Only clear indicator when leaving the body entirely (not child→child)
        if (!body.contains(e.relatedTarget)) _clearDragIndicators(body);
    });

    body.addEventListener('drop', e => {
        const entry = e.target.closest('.watchlist-entry[data-index]');
        if (!entry || _dragSrcIndex === null || !_dragListId) return;
        e.preventDefault();

        const rect  = entry.getBoundingClientRect();
        const isTop = e.clientY < rect.top + rect.height / 2;
        const idx          = parseInt(entry.dataset.index, 10);
        const insertBefore = isTop ? idx : idx + 1;

        reorderEntries(_dragListId, _dragSrcIndex, insertBefore);
        _dragSrcIndex = null;
        _dragListId   = null;
        refreshWatchlistDrawer();
    });

    body.addEventListener('dragend', () => {
        _clearDragIndicators(body);
        body.querySelectorAll('.watchlist-entry').forEach(el => el.classList.remove('wl-dragging'));
        _dragSrcIndex = null;
        _dragListId   = null;
    });

    _syncBadge();  // show count at startup if lists are non-empty
}

function _clearDragIndicators(body) {
    body.querySelectorAll('.wl-drop-above, .wl-drop-below').forEach(el => {
        el.classList.remove('wl-drop-above', 'wl-drop-below');
    });
}

/** Open the watchlist drawer, re-rendering content first. */
export function openWatchlistDrawer() {
    refreshWatchlistDrawer();
    const drawer   = document.getElementById('watchlistDrawer');
    const backdrop = document.getElementById('watchlistBackdrop');
    drawer.removeAttribute('hidden');
    backdrop.removeAttribute('hidden');
    drawer.setAttribute('aria-hidden', 'false');
    // Defer adding .open so the CSS transition plays (hidden→visible must settle first)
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

/** Re-render the full drawer body from the current watchlist state. */
export function refreshWatchlistDrawer() {
    _importMessage = '';
    _render();
}

function _render() {
    const body = document.getElementById('watchlistDrawerBody');
    if (!body) return;

    const data       = loadWatchlistData();
    const activeList = data.lists.find(l => l.id === data.activeListId) ?? null;

    body.innerHTML = _renderListBar(data, activeList) + _renderEntries(data, activeList);
    document.getElementById('watchlistNotice').innerHTML = _renderNotice();
    document.getElementById('watchlistExport').disabled  = data.lists.length === 0;
    _syncBadge();

    // The change may have added or removed the gage on the chart. Not while the star shows a message.
    const star = document.getElementById('watchlistStar');
    if (star && !star.hidden && _starFeedbackTimer === null) {
        updateWatchlistStar(star.dataset.siteId, star.dataset.paramCd);
    }
}

/**
 * Update the ☆/★ star button state based on whether the given site+param
 * is in the active list. Shows the button (removes `hidden`) if needed.
 * @param {string} siteId
 * @param {string} paramCd
 */
export function updateWatchlistStar(siteId, paramCd) {
    const btn = document.getElementById('watchlistStar');
    if (!btn) return;
    // A pending feedback timer refers to whatever site was showing
    // when it was scheduled — cancel it so it can't stomp this (possibly different) state.
    if (_starFeedbackTimer !== null) {
        clearTimeout(_starFeedbackTimer);
        _starFeedbackTimer = null;
    }
    const saved = isInActiveList(siteId, paramCd);
    btn.textContent = saved ? '★' : '☆';
    btn.classList.toggle('watchlist-star--saved', saved);
    btn.title = saved ? 'Remove from active list' : 'Save to active list';
    btn.dataset.siteId  = siteId;
    btn.dataset.paramCd = paramCd;
    btn.disabled = false;
    btn.removeAttribute('hidden');
}

/**
 * Briefly show a message such as "Full" on the watchlist star and disable it, then
 * restore normal state after 2s. Superseded by any updateWatchlistStar() call in the
 * meantime (e.g. the user loads a different site), which cancels this timer.
 */
export function showWatchlistStarMessage(message) {
    const btn = document.getElementById('watchlistStar');
    if (!btn) return;
    if (_starFeedbackTimer !== null) clearTimeout(_starFeedbackTimer);
    btn.textContent = message;
    btn.disabled = true;
    _starFeedbackTimer = setTimeout(() => updateWatchlistStar(btn.dataset.siteId, btn.dataset.paramCd), 2000);
}

// ── Rendering helpers ─────────────────────────────────────────────────────────

/** Messages above the lists: a failed save, damaged data, the result of an import. */
function _renderNotice() {
    const notices = [];
    if (_importMessage) notices.push(escapeHtml(_importMessage));
    if (watchlistSaveFailed()) {
        notices.push('The last change was not saved. Your browser\'s storage may be full or turned off.');
    }
    if (getWatchlistBackup().length > 0) {
        notices.push(`Some saved gages were damaged and could not be shown. A copy of the original data was kept.<br>
            <button type="button" data-action="download-backup">Download copy</button>
            <button type="button" data-action="discard-backup">Delete copy</button>`);
    }
    return notices.map(n => `<p>${n}</p>`).join('');
}

const _count = (n, noun) => `${n} ${noun}${n === 1 ? '' : 's'}`;

/** Put the result of importWatchlists into words. */
function _describeImport({ error, lists, entries, noRoom, damaged }) {
    if (error === 'unreadable')  return 'This file is not a watchlist export. Nothing was imported.';
    if (error === 'save_failed') return 'Nothing was imported.';
    const parts = [lists + entries === 0
        ? 'Nothing new was added.'
        : `Added ${_count(entries, 'gage')} and ${_count(lists, 'list')}.`];
    if (noRoom)  parts.push(`${_count(noRoom, 'gage')} did not fit: a list holds ${MAX_LIST_ENTRIES}.`);
    if (damaged) parts.push('Some of the file could not be read and was skipped.');
    return parts.join(' ');
}

/** Render the list management bar (selector + rename + delete + new). */
function _renderListBar(data, activeList) {
    if (data.lists.length === 0) {
        // No lists yet — only show the Create button
        return `
            <div class="watchlist-list-bar watchlist-list-bar--empty">
                <button type="button" class="watchlist-new-list-btn" data-action="create-list">
                    + New List
                </button>
            </div>`;
    }

    const options = data.lists.map(l => `
        <option value="${escapeHtml(l.id)}"${l.id === data.activeListId ? ' selected' : ''}>
            ${escapeHtml(l.name)}
        </option>`).join('');

    const listId   = activeList?.id   ?? '';
    const listName = activeList?.name ?? '';

    return `
        <div class="watchlist-list-bar">
            <select id="watchlistListSelect" class="watchlist-list-select" title="Switch list">
                ${options}
            </select>
            <button type="button" class="watchlist-list-btn watchlist-rename-btn"
                    data-action="rename-list"
                    data-list-id="${escapeHtml(listId)}"
                    data-list-name="${escapeHtml(listName)}"
                    title="Rename this list">✎</button>
            <button type="button" class="watchlist-list-btn watchlist-delete-btn"
                    data-action="delete-list"
                    data-list-id="${escapeHtml(listId)}"
                    data-list-name="${escapeHtml(listName)}"
                    title="Delete this list">✕</button>
            <button type="button" class="watchlist-new-list-btn" data-action="create-list"
                    title="Create a new list">+ New</button>
        </div>`;
}

/** Render the entries section for the active list (or an empty/no-list state). */
function _renderEntries(data, activeList) {
    if (data.lists.length === 0) {
        return `
            <div class="watchlist-empty">
                <p>No lists yet.</p>
                <p>Click <strong>+ New List</strong> to create one,<br>
                   then load a site and click ☆ to save it.</p>
            </div>`;
    }

    if (!activeList || activeList.entries.length === 0) {
        return `
            <div class="watchlist-empty">
                <p>This list is empty.</p>
                <p>Load a site and click ☆ next to<br>
                   "Station Information" to save it here.</p>
            </div>`;
    }

    const count    = activeList.entries.length;
    const listId   = escapeHtml(activeList.id);
    const isFull   = count >= MAX_LIST_ENTRIES;
    const countCls = isFull ? 'watchlist-count watchlist-count--full' : 'watchlist-count';

    const rows = activeList.entries.map((e, i) => `
        <div class="watchlist-entry"
             data-index="${i}"
             data-list-id="${listId}">
            <div class="watchlist-drag-handle" draggable="true" title="Drag to reorder">⠿</div>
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
                        data-list-id="${listId}"
                        data-entry-id="${escapeHtml(e.id)}"
                        title="Remove from list">&#x2715;</button>
            </div>
        </div>`).join('');

    return rows + `<div class="${countCls}">${count} / ${MAX_LIST_ENTRIES} sites</div>`;
}

// ── List management actions ───────────────────────────────────────────────────

function _promptCreateList() {
    // prompt() is intentionally used here for simplicity.
    // Replace with an inline input field for a more polished experience.
    const name = window.prompt('Name for new list:');
    if (name === null) return;  // cancelled
    createList(name);
    refreshWatchlistDrawer();
}

function _promptRenameList(listId, currentName) {
    const name = window.prompt('Rename list:', currentName);
    if (name === null) return;  // cancelled
    renameList(listId, name);
    refreshWatchlistDrawer();
}

function _confirmDeleteList(listId, listName) {
    // confirm() is intentionally used here for safety on a destructive action.
    if (!window.confirm(`Delete list "${listName}" and all its sites?`)) return;
    deleteList(listId);
    refreshWatchlistDrawer();
}

// ── Badge helpers ─────────────────────────────────────────────────────────────

/** Update the count badge on the sidebar header watchlist button. */
function _syncBadge() {
    const badge = document.getElementById('watchlistBadge');
    if (!badge) return;
    // Show total entries across all lists
    const total = loadWatchlistData().lists.reduce((sum, l) => sum + l.entries.length, 0);
    badge.textContent = total > 0 ? String(total) : '';
}
