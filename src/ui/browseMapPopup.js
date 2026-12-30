// Popup HTML builders and geocoding search for the USGS browse map.

import { escapeHtml, formatRelativeTime } from '../utils/format.js';
import { toClock, zoneLabel } from '../utils/timezone.js';
import { readCache, writeCache } from '../api/cache.js';
import { getParamLabel, getParamUnit } from '../constants.js';
import { CONDITION_DISPLAY } from '../utils/stats.js';

// Labels for special conditions not covered by CONDITION_DISPLAY
const CONDITION_LABELS = {
    'not-flowing':   'Not flowing',
    'not-ranked':    'Not ranked',
    'no-data':       'Recent data unavailable',
    'load-failed':   'Could not load current data. Move the map to try again.',
    'rating':        'Comparing with past years…',
    'rating-failed': 'Could not compare with past years. Move the map to try again.',
};

/** Time of a reading on the gage's own clock, e.g. "21:45 EDT". */
function _formatPopupTime(date, zone) {
    return `${toClock(date, zone).toISOString().slice(11, 16)} ${zoneLabel(date, zone)}`;
}

/** Build the popup HTML for a site with no condition data yet (loading state). */
export function buildLoadingPopup(site) {
    return `<div class="bm-popup">
        <div class="bm-popup-name">${escapeHtml(site.name)}</div>
        <div class="bm-popup-code">USGS ${escapeHtml(site.code)}</div>
        <div class="bm-popup-body">
            <div class="bm-popup-loading">Loading conditions…</div>
        </div>
        <button class="bm-popup-load-btn" data-load-site="${escapeHtml(site.code)}">Load Full Data →</button>
    </div>`;
}

/** Build the popup HTML for a site with condition data from _siteIndex. */
export function buildConditionsPopup(siteCode, entry) {
    const unit       = getParamUnit(entry.paramCode);
    const condLabel  = entry.condition === 'not-flowing' && entry.value < 0
        ? 'Flowing in reverse'   // tides or backwater
        : CONDITION_DISPLAY[entry.condition]?.tooltip ?? CONDITION_LABELS[entry.condition] ?? 'Data unavailable';
    const trendLabel = { rising: 'Rising', steady: 'Remaining steady', falling: 'Falling' }[entry.trend];

    let bodyHtml;
    if (entry.condition === 'no-data' || entry.condition === 'load-failed') {
        bodyHtml = `<div class="bm-popup-no-data">${escapeHtml(condLabel)}</div>`;
    } else {
        const valueStr = entry.value != null
            ? `${entry.value % 1 === 0 ? entry.value : entry.value.toFixed(2)} ${unit}`
            : '—';
        const timeStr  = entry.date ? ` @ ${_formatPopupTime(entry.date, entry.zone)}` : '';
        const relTime  = entry.date ? formatRelativeTime(entry.date) : '';
        const paramLabel = getParamLabel(entry.paramCode);
        bodyHtml =
            `<div class="bm-popup-param">${escapeHtml(paramLabel)}, ${escapeHtml(unit)}</div>` +
            `<div class="bm-popup-value-line">${escapeHtml(valueStr)}${escapeHtml(timeStr)}</div>` +
            (relTime  ? `<div class="bm-popup-time">${escapeHtml(relTime)}</div>` : '') +
            `<div class="bm-popup-condition">${escapeHtml(condLabel)}</div>` +
            (trendLabel ? `<div class="bm-popup-trend">${escapeHtml(trendLabel)}</div>` : '');
    }

    return `<div class="bm-popup">
        <div class="bm-popup-name">${escapeHtml(entry.name)}</div>
        <div class="bm-popup-code">USGS ${escapeHtml(siteCode)}</div>
        <div class="bm-popup-body">${bodyHtml}</div>
        <button class="bm-popup-load-btn" data-load-site="${escapeHtml(siteCode)}">Load Full Data →</button>
    </div>`;
}

const PLACE_MAX_AGE_MS = 7 * 86_400_000;

/**
 * Find a place by name. Answers are kept for a week, as the search service asks of its users.
 * @returns {Promise<{ name: string, bounds: number[][] }>} bounds: [[south, west], [north, east]]
 */
async function _geocode(query) {
    const key   = `place/${encodeURIComponent(query.toLowerCase())}`;
    const saved = await readCache(key, PLACE_MAX_AGE_MS);
    if (saved) return saved;

    const url = 'https://nominatim.openstreetmap.org/search?' +
        `format=json&limit=1&countrycodes=us&q=${encodeURIComponent(query)}`;
    const resp = await fetch(url, { headers: { 'Accept': 'application/json' } });
    if (!resp.ok) throw new Error(`Geocoder error (HTTP ${resp.status})`);
    const results = await resp.json();
    if (!results.length) throw new Error(`No results found for "${query}"`);

    const bb = results[0].boundingbox;
    if (!Array.isArray(bb) || bb.length < 4) throw new Error('Geocoder returned unexpected result format');
    const [s, n, w, e] = bb.map(parseFloat);
    if ([s, n, w, e].some(v => !isFinite(v))) throw new Error('Geocoder returned invalid coordinates');
    const place = { name: results[0].display_name, bounds: [[s, w], [n, e]] };
    writeCache(key, place);
    return place;
}

/**
 * Geocode the input query and show the result on the map.
 * @param {HTMLInputElement} input
 * @param {HTMLButtonElement} btn
 * @param {(bounds: number[][]) => void} showPlace — moves the map to [[south, west], [north, east]]
 * @param {() => boolean} isOpen — false once the map that was searched has closed
 */
export async function runSearch(input, btn, showPlace, isOpen) {
    if (btn.disabled) return;
    const statusEl = document.getElementById('browseMapStatus');
    const query    = input.value.trim();
    if (!query) return;

    btn.disabled    = true;
    btn.textContent = 'Searching…';
    if (statusEl) statusEl.textContent = `Searching for "${query}"…`;

    try {
        const place = await _geocode(query);
        if (!isOpen()) return;
        showPlace(place.bounds);
        if (statusEl) statusEl.textContent = `Showing: ${place.name}`;
    } catch (err) {
        if (statusEl && isOpen()) statusEl.textContent = `Search: ${err.message}`;
    } finally {
        btn.disabled    = false;
        btn.textContent = 'Search';
    }
}
