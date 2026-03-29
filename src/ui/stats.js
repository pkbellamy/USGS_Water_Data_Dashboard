import { QUALIFIER_CODES, USGS_MISSING, OSM_BASE_URL, getParamName, getParamUnit } from '../constants.js';
import { calculateTrend, classifyCondition, CONDITION_DISPLAY } from '../utils/stats.js';
import { escapeHtml, formatRelativeTime, toMonthDay } from '../utils/format.js';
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
 * @param {Array<{date: Date, value: number}>} data
 * @param {string} paramCode
 * @param {import('../api/usgs.js').PercentileData} pctData
 * @returns {{ mean: number, min: number, max: number, median: number,
 *             unit: string, trend: object, relTime: string, conditionKey: string|null }}
 */
export function computeSeriesStats(data, paramCode, pctData) {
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
        const pct = pctData.get(toMonthDay(lastPoint.date));
        conditionKey = classifyCondition(lastPoint.value, pct);
    }

    return { mean, min, max, median, unit, trend, relTime, conditionKey };
}

/**
 * Render the statistics panel for a single series.
 * @param {Array<{date: Date, value: number}>} data
 * @param {string}         paramCode            — USGS parameter code
 * @param {import('../api/usgs.js').PercentileData} currentPercentileData
 */
export function displayStatistics(data, paramCode, currentPercentileData) {
    const { mean, min, max, median, unit, trend, relTime, conditionKey }
        = computeSeriesStats(data, paramCode, currentPercentileData);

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
        const { label, css } = CONDITION_DISPLAY[conditionKey];
        conditionHTML = `
            <div class="stat-box">
                <div class="stat-label">Condition</div>
                <div class="stat-value stat-condition ${css}">${label}</div>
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
 * Update the legend for a single-series chart.
 * @param {number}  mean
 * @param {number}  min
 * @param {number}  max
 * @param {string}  paramCode
 * @param {import('../api/usgs.js').PercentileData} currentPercentileData
 * @param {boolean} [showBands=false] — whether percentile band entries should appear in the legend
 */
export function updateLegend(mean, min, max, paramCode, currentPercentileData, showBands = false) {
    const legend   = document.getElementById('legend');
    const unit     = getParamUnit(paramCode);

    const pctLegend = (currentPercentileData && currentPercentileData !== 'error' && showBands) ? `
        <div class="legend-item">
            <div class="legend-pct-swatch" style="background:rgba(70,130,180,0.25);"></div>
            <span>Normal range (25th–75th)</span>
        </div>
        <div class="legend-item">
            <div class="legend-pct-swatch" style="background:rgba(70,130,180,0.12);"></div>
            <span>Low/High range (10th–90th)</span>
        </div>` : '';

    legend.innerHTML = `
        <div class="legend-item">
            <div class="legend-color" style="background:#4682b4;"></div>
            <span>${getParamName(paramCode)} values</span>
        </div>
        <div class="legend-item">
            <div class="legend-dash" style="border-color:#2d5016;"></div>
            <span>Mean: ${mean.toFixed(2)} ${unit}</span>
        </div>
        <div class="legend-item">
            <div class="legend-dash" style="border-color:#c33;"></div>
            <span>Min: ${min.toFixed(2)} · Max: ${max.toFixed(2)} ${unit}</span>
        </div>
        ${pctLegend}`;

    legend.style.display = 'flex';
}

/**
 * Render the site information panel and inject the mini-map UI.
 * @param {object} siteInfo — USGS sourceInfo object from the API response
 */
export function displaySiteInfo(siteInfo) {
    const panel = document.getElementById('siteInfo');
    const grid  = document.getElementById('siteInfoGrid');

    const county = siteInfo.siteProperty?.find(p => p.name === 'countyCd')?.value || 'N/A';
    const huc    = siteInfo.siteProperty?.find(p => p.name === 'hucCd')?.value    || 'N/A';

    grid.innerHTML = [
        ['Site Number', siteInfo.siteCode[0].value],
        ['Site Name',   siteInfo.siteName],
        ['Latitude',    siteInfo.geoLocation.geogLocation.latitude.toFixed(6)],
        ['Longitude',   siteInfo.geoLocation.geogLocation.longitude.toFixed(6)],
        ['County',      county],
        ['HUC',         huc],
    ].map(([label, value]) => `
        <div class="info-item">
            <div class="info-label">${label}</div>
            <div class="info-value">${escapeHtml(String(value))}</div>
        </div>`).join('');

    const lat = siteInfo.geoLocation.geogLocation.latitude;
    const lon = siteInfo.geoLocation.geogLocation.longitude;

    // Reset any previous map instance and remove old map UI
    resetMap();
    panel.querySelector('.map-links-row')?.remove();
    panel.querySelector('.mini-map-popover')?.remove();

    grid.insertAdjacentHTML('afterend', `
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
        .map(code => QUALIFIER_CODES[code].long);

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

/**
 * Render the additional parameters panel with latest values from the raw API response.
 * @param {object} apiData         — full USGS IV API JSON response
 * @param {string} primaryParamCode — code to exclude from the panel
 */
export function displayAdditionalParameters(apiData, primaryParamCode) {
    const params = {};
    apiData.value.timeSeries.forEach(ts => {
        const code = ts.variable.variableCode[0].value;
        if (code === primaryParamCode) return;

        const values     = ts.values?.[0]?.value ?? [];
        const latest     = values[values.length - 1];
        const latestVal  = latest ? parseFloat(latest.value) : NaN;

        if (!isNaN(latestVal) && latestVal !== USGS_MISSING) {
            params[code] = {
                name:  ts.variable.variableName,
                value: latestVal.toFixed(2),
                unit:  ts.variable.unit.unitCode,
            };
        }
    });

    if (Object.keys(params).length === 0) return;

    const grid  = document.getElementById('paramGrid');
    const panel = document.getElementById('additionalParams');

    grid.innerHTML = Object.entries(params).map(([, info]) => `
        <div class="param-item" title="${escapeHtml(info.name)}">
            <div class="param-name">${escapeHtml(info.name)}</div>
            <div class="param-value">${info.value} ${escapeHtml(info.unit)}</div>
        </div>`).join('');

    panel.style.display = 'block';
}
