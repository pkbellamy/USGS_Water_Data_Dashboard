import { PARAMETERS, SERIES_COLORS, MAX_SERIES, getParamLabel } from '../constants.js';
import { escapeHtml } from '../utils/format.js';

// ── Module state ───────────────────────────────────────────────────────────────
let comparisonSeries = [];

export function getComparisonSeries() { return comparisonSeries; }

/** Replace the full array (used during settings restore). */
export function clearComparisonSeries() { comparisonSeries = []; }

// ── Helpers ────────────────────────────────────────────────────────────────────

/** Build <option> elements for the parameter select in a comparison row. */
function buildParamOptions(selectedCode) {
    const priority = Object.keys(PARAMETERS);
    return priority
        .filter(code => PARAMETERS[code])
        .map(code => {
            const sel = code === selectedCode ? ' selected' : '';
            return `<option value="${code}"${sel}>${getParamLabel(code)} (${PARAMETERS[code].unit})</option>`;
        })
        .join('');
}

// ── Exports ────────────────────────────────────────────────────────────────────

/**
 * Remove any comparison series rows where the site number is empty.
 * Called before fetchData() so blank rows never block a load. Skips the "Remove?"
 * confirmation, which is only for the user's own clicks.
 * @param {Function} onSaveSettings — called after each removal
 */
export function pruneEmptySeriesRows(onSaveSettings) {
    const container = document.getElementById('comparisonSeriesContainer');
    container.querySelectorAll('.comparison-series-row').forEach(row => {
        const input = row.querySelector('.series-site-input');
        if (!input?.value.trim()) removeComparisonSeriesRow(row, onSaveSettings);
    });
}

/** Enable / disable the "Add Series" button based on current count. */
export function refreshAddSeriesBtn() {
    const btn = document.getElementById('addSeriesBtn');
    if (!btn) return;
    const maxExtra = MAX_SERIES - 1; // e.g. MAX_SERIES=4 → max 3 extras
    btn.disabled = comparisonSeries.length >= maxExtra;
    btn.title    = btn.disabled
        ? `Maximum ${MAX_SERIES} series (1 primary + ${maxExtra} comparison)`
        : 'Add another series for comparison';
}

/**
 * Build the DOM element for a single comparison series row.
 * Pure DOM construction — no event wiring.
 * @param {number} idx        — series index (0-based, offset +1 from primary)
 * @param {string} siteNumber — pre-fill value (may be empty)
 * @param {string} paramCode  — pre-selected parameter code
 * @returns {HTMLElement}
 */
function _buildRowEl(idx, siteNumber, paramCode) {
    const color = SERIES_COLORS[(idx + 1) % SERIES_COLORS.length];
    const row   = document.createElement('div');
    row.className       = 'comparison-series-row';
    row.dataset.seriesIdx = idx;
    row.innerHTML = `
        <div class="series-color-swatch" style="background:${color};"></div>
        <input type="text" placeholder="Site #" value="${escapeHtml(siteNumber || '')}"
               class="series-site-input">
        <select class="series-param-select">${buildParamOptions(paramCode || '00060')}</select>
        <button type="button" class="remove-series-btn" title="Remove series">&times;</button>`;
    return row;
}

/**
 * Append a new comparison series row to the container.
 * @param {string}   siteNumber        — pre-fill value (may be empty)
 * @param {string}   paramCode         — pre-selected parameter code
 * @param {Function} onSaveSettings    — called whenever a row value changes
 */
export function addComparisonSeriesRow(siteNumber, paramCode, onSaveSettings) {
    const idx = comparisonSeries.length;
    if (idx >= MAX_SERIES - 1) return;

    comparisonSeries.push({ siteNumber: siteNumber || '', paramCode: paramCode || '00060' });

    const container = document.getElementById('comparisonSeriesContainer');
    const row       = _buildRowEl(idx, siteNumber, paramCode);

    row.querySelector('.series-site-input').addEventListener('input', e => {
        comparisonSeries[parseInt(row.dataset.seriesIdx, 10)].siteNumber = e.target.value;
        onSaveSettings?.();
    });
    row.querySelector('.series-param-select').addEventListener('change', e => {
        comparisonSeries[parseInt(row.dataset.seriesIdx, 10)].paramCode = e.target.value;
        onSaveSettings?.();
    });
    row.querySelector('.remove-series-btn').addEventListener('click', function () {
        if (this.classList.contains('remove-pending')) {
            removeComparisonSeriesRow(row, onSaveSettings);
        } else {
            this.classList.add('remove-pending');
            this.textContent = 'Remove?';
            const timer = setTimeout(() => {
                this.classList.remove('remove-pending');
                this.textContent = '×';
            }, 3000);
            this.dataset.removeTimer = timer;
        }
    });

    container.appendChild(row);
    refreshAddSeriesBtn();
}

/**
 * Remove a comparison series row and re-index remaining rows.
 * @param {HTMLElement} row
 * @param {Function}    onSaveSettings
 */
export function removeComparisonSeriesRow(row, onSaveSettings) {
    const btn = row.querySelector('.remove-series-btn');
    if (btn?.dataset.removeTimer) clearTimeout(parseInt(btn.dataset.removeTimer, 10));
    const idx = parseInt(row.dataset.seriesIdx, 10);
    comparisonSeries.splice(idx, 1);
    row.remove();

    // Re-index remaining rows and update color swatches
    const container = document.getElementById('comparisonSeriesContainer');
    container.querySelectorAll('.comparison-series-row').forEach((r, i) => {
        r.dataset.seriesIdx = i;
        r.querySelector('.series-color-swatch').style.background = SERIES_COLORS[i + 1];
    });

    refreshAddSeriesBtn();
    onSaveSettings?.();
}
