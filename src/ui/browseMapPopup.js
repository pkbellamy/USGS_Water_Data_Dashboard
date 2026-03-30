// Popup HTML builders and geocoding search for the USGS browse map.

import { escapeHtml, formatRelativeTime } from '../utils/format.js';
import { getParamLabel } from '../constants.js';
import { CONDITION_DISPLAY } from '../utils/stats.js';

// Labels for special conditions not covered by CONDITION_DISPLAY
const CONDITION_LABELS = {
    'not-flowing': 'Not flowing',
    'not-ranked':  'Not ranked',
    'no-data':     'Recent data unavailable',
};

/**
 * Format an ISO 8601 datetime string (as returned by USGS IV API) to
 * "HH:MM TZ" for display in the popup.
 * e.g. "2026-03-26T21:45:00.000-04:00"  →  "21:45 EDT"
 */
function _formatPopupTime(isoStr) {
    const timePart   = isoStr.match(/T(\d{2}):(\d{2})/);
    const offsetPart = isoStr.match(/([+-]\d{2}:\d{2})$/);
    if (!timePart) return isoStr;

    const TZ_MAP = {
        '-04:00': 'EDT', '-05:00': 'EST',
        '-06:00': 'CST', '-07:00': 'MST',
        '-08:00': 'PST', '-09:00': 'AKST', '-10:00': 'HST',
        '+00:00': 'UTC',
    };
    const tz = offsetPart ? (TZ_MAP[offsetPart[1]] ?? offsetPart[1]) : '';
    return `${timePart[1]}:${timePart[2]}${tz ? ' ' + tz : ''}`;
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
    const condLabel  = CONDITION_DISPLAY[entry.condition]?.tooltip ?? CONDITION_LABELS[entry.condition] ?? 'Data unavailable';
    const trendLabel = { rising: 'Rising', steady: 'Remaining steady', falling: 'Falling' }[entry.trend];

    let bodyHtml;
    if (entry.condition === 'no-data') {
        bodyHtml = `<div class="bm-popup-no-data">Recent data unavailable</div>`;
    } else {
        const valueStr = entry.value != null
            ? `${entry.value % 1 === 0 ? entry.value : entry.value.toFixed(2)} ${escapeHtml(entry.unit ?? '')}`
            : '—';
        const timeStr  = entry.dateTime ? ` @ ${_formatPopupTime(entry.dateTime)}` : '';
        const relTime  = entry.dateTime ? formatRelativeTime(new Date(entry.dateTime)) : '';
        const paramLabel = getParamLabel(entry.paramCode);
        bodyHtml =
            `<div class="bm-popup-param">${escapeHtml(paramLabel)}, ${escapeHtml(entry.unit ?? '')}</div>` +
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

async function _geocode(query) {
    const url = 'https://nominatim.openstreetmap.org/search?' +
        `format=json&limit=1&countrycodes=us&q=${encodeURIComponent(query)}`;
    const resp = await fetch(url, { headers: { 'Accept': 'application/json' } });
    if (!resp.ok) throw new Error(`Geocoder error (HTTP ${resp.status})`);
    const results = await resp.json();
    if (!results.length) throw new Error(`No results found for "${query}"`);
    return results[0];
}

/**
 * Geocode the input query and pan the given Leaflet map to the result.
 * @param {HTMLInputElement} input
 * @param {HTMLButtonElement} btn
 * @param {L.Map} map  — the Leaflet map instance to pan
 */
export async function runSearch(input, btn, map) {
    if (btn.disabled) return;
    const statusEl = document.getElementById('browseMapStatus');
    const query    = input.value.trim();
    if (!query || !map) return;

    btn.disabled    = true;
    btn.textContent = 'Searching…';
    if (statusEl) statusEl.textContent = `Searching for "${query}"…`;

    try {
        const result = await _geocode(query);
        const bb = result.boundingbox;
        if (!Array.isArray(bb) || bb.length < 4) throw new Error('Geocoder returned unexpected result format');
        const [s, n, w, e] = bb.map(parseFloat);
        if ([s, n, w, e].some(v => !isFinite(v))) throw new Error('Geocoder returned invalid coordinates');
        map.fitBounds([[s, w], [n, e]], { maxZoom: 12, padding: [16, 16] });
        if (statusEl) statusEl.textContent = `Showing: ${result.display_name}`;
    } catch (err) {
        if (statusEl) statusEl.textContent = `Search: ${err.message}`;
    } finally {
        btn.disabled    = false;
        btn.textContent = 'Search';
    }
}
