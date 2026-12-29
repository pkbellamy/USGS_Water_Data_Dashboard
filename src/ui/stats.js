import { QUALIFIER_CODES, OSM_BASE_URL, CONDITION_COLORS, getParamName, getParamUnit } from '../constants.js';
import { calculateTrend, validReadings, classifyCondition, CONDITION_DISPLAY } from '../utils/stats.js';
import { escapeHtml, formatRelativeTime } from '../utils/format.js';
import { toMonthDay } from '../utils/timezone.js';
import { openMiniMap, closeMiniMap, resetMap } from './map.js';

/** Render a plain-text error message into the chart container (HTML-escapes the text). */
export function showError(message) {
    const chart = document.getElementById('chart');
    if (chart) chart.innerHTML = `<div class="error">${escapeHtml(String(message))}</div>`;
}

/** Render a pre-built HTML error string into the chart container. Caller must escape dynamic content. */
export function showErrorHtml(htmlString) {
    const chart = document.getElementById('chart');
    if (chart) chart.innerHTML = `<div class="error">${htmlString}</div>`;
}

/**
 * Compute summary statistics for a single data series.
 * Pure function — no DOM access.
 * @param {Array<{date: Date, value: number|null}>} readings — missing readings are ignored
 * @param {string} paramCode
 * @param {import('../api/usgs.js').PercentileData} pctData
 * @param {object} [zone] — the gage's time zone, which decides the day to compare with
 * @returns {{ mean: number, min: number, max: number, median: number,
 *             unit: string, trend: object, relTime: string, conditionKey: string|null }}
 */
export function computeSeriesStats(readings, paramCode, pctData, zone) {
    const data   = validReadings(readings);
    const values = data.map(d => d.value);
    const n      = values.length;
    let sum = 0, minVal = values[0], maxVal = values[0];
    for (const v of values) {
        sum += v;
        if (v < minVal) minVal = v;
        if (v > maxVal) maxVal = v;
    }
    const mean   = sum / n;
    const min    = minVal;
    const max    = maxVal;
    const sorted = [...values].sort((a, b) => a - b);
    const median = n % 2 === 0
        ? (sorted[n / 2 - 1] + sorted[n / 2]) / 2
        : sorted[Math.floor(n / 2)];

    const unit      = getParamUnit(paramCode);
    const trend     = calculateTrend(data);
    const lastPoint = data[data.length - 1];
    const relTime   = lastPoint ? formatRelativeTime(lastPoint.date) : '—';

    let conditionKey = null;
    if (pctData && pctData !== 'error' && pctData !== false && lastPoint) {
        const pct = pctData.get(toMonthDay(lastPoint.date, zone));
        conditionKey = classifyCondition(lastPoint.value, pct);
    }

    return { mean, min, max, median, unit, trend, relTime, conditionKey };
}

/**
 * Render the statistics panel for a single series.
 * @param {Array<{date: Date, value: number}>} data
 * @param {string}         paramCode            — USGS parameter code
 * @param {import('../api/usgs.js').PercentileData} currentPercentileData
 * @param {object} [zone] — the gage's time zone
 */
export function displayStatistics(data, paramCode, currentPercentileData, zone) {
    const { mean, min, max, median, unit, trend, relTime, conditionKey }
        = computeSeriesStats(data, paramCode, currentPercentileData, zone);

    let conditionHTML = '';
    if (currentPercentileData === 'error') {
        conditionHTML = `
            <div class="stat-box">
                <div class="stat-label">Condition</div>
                <div class="stat-value" style="font-size:0.7em;color:#b45309;">Historical data<br>unavailable</div>
            </div>`;
    } else if (currentPercentileData === false) {
        conditionHTML = `
            <div class="stat-box">
                <div class="stat-label">Condition</div>
                <div class="stat-value" style="font-size:0.7em;color:#999;">No historical<br>data available</div>
            </div>`;
    } else if (conditionKey) {
        const { label } = CONDITION_DISPLAY[conditionKey];
        const { fill, border } = CONDITION_COLORS[conditionKey];
        conditionHTML = `
            <div class="stat-box">
                <div class="stat-label">Condition</div>
                <div class="stat-value stat-condition"><span class="stat-condition-dot" style="background:${fill};border-color:${border};"></span>${label}</div>
            </div>`;
    }

    const html = `
        <div class="stats-panel">
            <div class="stat-box">
                <div class="stat-label">Mean</div>
                <div class="stat-value">${mean.toFixed(2)} <span class="stat-unit">${unit}</span></div>
            </div>
            <div class="stat-box">
                <div class="stat-label">Minimum</div>
                <div class="stat-value">${min.toFixed(2)} <span class="stat-unit">${unit}</span></div>
            </div>
            <div class="stat-box">
                <div class="stat-label">Maximum</div>
                <div class="stat-value">${max.toFixed(2)} <span class="stat-unit">${unit}</span></div>
            </div>
            <div class="stat-box">
                <div class="stat-label">Median</div>
                <div class="stat-value">${median.toFixed(2)} <span class="stat-unit">${unit}</span></div>
            </div>
            <div class="stat-box">
                <div class="stat-label">Trend</div>
                <div class="stat-value ${trend.cssClass}">${trend.arrow} ${trend.direction}</div>
            </div>
            <div class="stat-box">
                <div class="stat-label">Last Reading</div>
                <div class="stat-value" style="font-size:0.9em;">${relTime}</div>
            </div>
            ${conditionHTML}
        </div>`;

    const panel = document.getElementById('statsPanel');
    panel.innerHTML = html;
    panel.style.display = 'block';
}

/**
 * Render the site information panel and inject the mini-map UI.
 * @param {import('../api/usgs.js').Site} site
 */
export function displaySiteInfo({ code, name, lat, lon, county, huc }) {
    const panel = document.getElementById('siteInfo');
    const grid  = document.getElementById('siteInfoGrid');

    grid.innerHTML = [
        ['Site Number', code],
        ['Site Name',   name],
        ['Latitude',    Number.isFinite(lat) ? lat.toFixed(6) : 'N/A'],
        ['Longitude',   Number.isFinite(lon) ? lon.toFixed(6) : 'N/A'],
        ['County',      county || 'N/A'],
        ['HUC',         huc || 'N/A'],
    ].map(([label, value]) => `
        <div class="info-item">
            <div class="info-label">${label}</div>
            <div class="info-value">${escapeHtml(String(value))}</div>
        </div>`).join('');

    // Reset any previous map instance and remove old map UI
    resetMap();
    panel.querySelector('.map-links-row')?.remove();
    panel.querySelector('.mini-map-popover')?.remove();

    if (Number.isFinite(lat) && Number.isFinite(lon)) grid.insertAdjacentHTML('afterend', `
        <div class="map-links-row">
            <a class="map-link"
               href="${OSM_BASE_URL}?mlat=${lat}&mlon=${lon}&zoom=13"
               target="_blank" rel="noopener">View on map ↗</a>
            <span class="map-link-sep">·</span>
            <button class="map-link-btn" id="miniMapToggle" type="button"
                    data-lat="${lat}" data-lon="${lon}">Show mini-map</button>
        </div>
        <div class="mini-map-popover" id="miniMapPopover" hidden>
            <button class="mini-map-close" id="miniMapClose" type="button"
                    aria-label="Close map">×</button>
            <div id="miniMapContainer"></div>
        </div>`);

    panel.style.display = 'block';
}

/**
 * Show data quality notices based on qualifier codes in the primary series data.
 * @param {Array} chartData — data points with .qualifiers arrays
 */
export function displayQualifierNotice(chartData) {
    const notice  = document.getElementById('qualifierNotice');
    const present = new Set(chartData.flatMap(d => d.qualifiers));

    const messages = [...present]
        .filter(code => QUALIFIER_CODES[code]?.long)
        .map(code => escapeHtml(QUALIFIER_CODES[code].long));

    if (messages.length > 0) {
        notice.className = 'qualifier-notice';
        notice.innerHTML = '<strong>Data Quality Notice:</strong> ' + messages.join(' · ');
        notice.style.display = 'block';
    } else {
        notice.style.display = 'none';
    }
}

/**
 * Wire mini-map button events via event delegation on the stable #siteInfo container.
 * Call once from main.js::init(). Does not need to be called on each site load.
 */
export function initSiteInfoEvents() {
    document.getElementById('siteInfo').addEventListener('click', e => {
        if (e.target.id === 'miniMapToggle') {
            openMiniMap(parseFloat(e.target.dataset.lat), parseFloat(e.target.dataset.lon));
        } else if (e.target.id === 'miniMapClose') {
            closeMiniMap();
        }
    });
}
