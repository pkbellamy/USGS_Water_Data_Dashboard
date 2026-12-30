import { loadSettings, saveSettings } from './api/storage.js';
import { loadWatchlistData, addEntryToActiveList, removeEntry, isInActiveList, watchlistSaveFailed } from './api/watchlist.js';
import { fetchSiteTimeSeries, fetchPercentileStats } from './api/usgs.js';
import { RequestError } from './api/request.js';
import { toChartSeries, usableSeries } from './utils/parse.js';
import { validReadings } from './utils/stats.js';
import { SERIES_COLORS, MAX_SERIES, MAX_CHART_UNITS, getParamName, getParamUnit } from './constants.js';
import { escapeHtml } from './utils/format.js';
import { triggerDownload } from './utils/download.js';
import { toDay, zoneLabel } from './utils/timezone.js';

import { renderChart, updateChartOverlays, clearChartState, resetZoom, zoomIn, zoomOut, watchChartSize } from './ui/chart.js';
import {
    showError, showErrorHtml, displayStatistics, displaySiteInfo,
    displayQualifierNotice, initSiteInfoEvents,
} from './ui/stats.js';
import { openBrowseMap, closeBrowseMap, zoomBrowseMapToState, clearSavedMapState, hasSavedMapState } from './ui/browseMap.js';
import {
    initWatchlistDrawer, openWatchlistDrawer, closeWatchlistDrawer, refreshWatchlistDrawer,
    updateWatchlistStar, showWatchlistStarMessage,
} from './ui/watchlistDrawer.js';
import {
    getComparisonSeries, clearComparisonSeries,
    addComparisonSeriesRow, refreshAddSeriesBtn, pruneEmptySeriesRows,
} from './ui/series.js';
import {
    populateStates, setDefaultDates, detectAvailableParameters,
    whenDetectionSettled, isDetecting, isUnknownSite,
    initializeEventListeners, loadSitesForState,
    updateSiteSelectFromViewport, clearViewportSiteSelect,
} from './ui/controls.js';

// ── Naming convention ─────────────────────────────────────────────────────────
// Module-private state variables use the `_` prefix (e.g., _newSiteLoc, _multiMethodData).
// Orchestrator and event-handler functions (fetchData, init, onBrowseMapSelect …)
// do NOT use `_` because they are named event targets or wired directly via
// addEventListener. This asymmetry is intentional — use `_` for new state vars,
// not for new top-level orchestrators.

// ── Global runtime state ──────────────────────────────────────────────────────
let currentData           = null;  // Array of series | null
let currentPercentileData = null;  // null | false | 'error' | Map<"MM-DD", {P10..P90}>
let fetchController       = null;  // AbortController for the load in flight; null when idle
let _loadId               = 0;     // number of the latest load; results from older loads are ignored
let _multiMethodData      = null;  // { response, methods: { index, label }[], activeIndex } when the site has several sensors
let _fetchRequestId       = 0;     // number of the latest fetchData call; older calls still waiting on detection give up
let _newSiteLoc           = null;  // { lat, lon } of the gage loaded since the map was last open, for Back to Map

// ── Settings helpers ──────────────────────────────────────────────────────────

function doSaveSettings() {
    saveSettings({ ..._getFormState(), seriesConfig: getComparisonSeries().slice() });
}

/** Offer Back to Map while the map is closed and there is somewhere to go back to. */
function _syncBackToMapBar() {
    const mapOpen = !document.getElementById('browseMapOverlay').hidden;
    const show    = !mapOpen && (hasSavedMapState() || _newSiteLoc);
    document.getElementById('backToMapBar').style.display = show ? 'block' : 'none';
}

function _openMap(center = null) {
    openBrowseMap(onBrowseMapSelect, onMapStateSelect, onViewportSites, center);
    _syncBackToMapBar();
}

// ── Export helpers ────────────────────────────────────────────────────────────

function buildExportFilename(ext) {
    const s0    = currentData[0];
    const data  = validReadings(s0.data);
    const start = toDay(data[0].date, s0.zone);
    const end   = toDay(data[data.length - 1].date, s0.zone);
    const sfx   = currentData.length > 1 ? '_comparison' : '';
    return `usgs_${s0.siteCode}_${s0.parameterCode}_${start}_${end}${sfx}.${ext}`;
}

/** Read the current display-option checkbox states for passing to renderChart. */
function _chartOpts() {
    return {
        showBands: document.getElementById('showBands').checked,
        showStats: document.getElementById('showStats').checked,
    };
}

function exportCSV() {
    if (!currentData) return;
    const isMulti = currentData.length > 1;
    // Excel needs the byte order mark to read units such as ft³/s correctly
    const rows = ['\uFEFFseries,site_number,site_name,parameter_code,parameter_name,datetime_utc,value,unit,qualifiers'];
    currentData.forEach(s => {
        const seriesLabel = isMulti
            ? `"${(s.siteName + ' — ' + getParamName(s.parameterCode)).replace(/"/g, '""')}"`
            : `"${s.siteName.replace(/"/g, '""')}"`;
        validReadings(s.data).forEach(d => {
            const dt    = d.date.toISOString().replace('T', ' ').slice(0, 19);
            const quals = (d.qualifiers || []).join(' ');
            rows.push(`${seriesLabel},${s.siteCode},"${s.siteName.replace(/"/g, '""')}",${s.parameterCode},"${getParamName(s.parameterCode).replace(/"/g, '""')}",${dt},${d.value},${getParamUnit(s.parameterCode)},${quals}`);
        });
    });
    triggerDownload(rows.join('\n'), buildExportFilename('csv'), 'text/csv');
}

function exportJSON() {
    if (!currentData) return;
    const toRecord = d => ({ datetime: d.date.toISOString(), value: d.value, qualifiers: d.qualifiers || [] });
    const toSeries = s => ({
        site:      { number: s.siteCode, name: s.siteName },
        parameter: { code: s.parameterCode, name: getParamName(s.parameterCode), unit: getParamUnit(s.parameterCode) },
        timezone:  [...new Set(validReadings(s.data).map(d => zoneLabel(d.date, s.zone)))].join('/'),
        records:   validReadings(s.data).map(toRecord),
    });
    const payload = currentData.length > 1 ? currentData.map(toSeries) : toSeries(currentData[0]);
    triggerDownload(JSON.stringify(payload, null, 2), buildExportFilename('json'), 'application/json');
}

// ── Fetch & error helpers ─────────────────────────────────────────────────────

function appendRetryBtn() {
    const errEl = document.getElementById('chart').querySelector('.error');
    if (!errEl) return;
    const btn = Object.assign(document.createElement('button'), { textContent: 'Retry' });
    btn.classList.add('retry-btn');
    btn.addEventListener('click', fetchData, { once: true });
    errEl.appendChild(btn);
}

// ── Multiple-method notice helper ─────────────────────────────────────────────

function _renderMethodNotice() {
    if (!_multiMethodData) return;
    const { methods, activeIndex } = _multiMethodData;
    const noticeEl = document.getElementById('multipleSeriesNotice');
    const btns = methods.map(m => {
        const active = m.index === activeIndex ? ' method-btn-active' : '';
        return `<button type="button" class="method-btn${active}" data-method-index="${m.index}">${escapeHtml(m.label)}</button>`;
    }).join(' ');
    noticeEl.className = 'info-notice';
    noticeEl.innerHTML = `<strong>This site has several sensors for this parameter</strong><br>${btns}`;
    noticeEl.style.display = 'block';

    noticeEl.querySelectorAll('.method-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const idx = parseInt(btn.dataset.methodIndex, 10);
            if (idx === _multiMethodData.activeIndex) return;
            _multiMethodData.activeIndex = idx;
            // Each sensor has its own history, so the previous one's percentiles do not apply
            currentPercentileData = null;
            currentData = [toChartSeries(_multiMethodData.response, SERIES_COLORS[0], idx)];
            renderChart(currentData, currentPercentileData, _chartOpts());
            _showStatistics();
            displayQualifierNotice(currentData[0].data);
            _renderMethodNotice();
            _loadPercentiles();
        });
    });
}

// ── Statistics of the series on the chart ─────────────────────────────────────

/** Show the statistics panel for a single series, if the user wants it. */
function _showStatistics() {
    if (!document.getElementById('showStats').checked) return;
    const { data, parameterCode, zone } = currentData[0];
    displayStatistics(data, parameterCode, currentPercentileData, zone);
}

/** Fetch percentiles for the single series on the chart and add them once they arrive. */
async function _loadPercentiles() {
    const series = currentData[0];
    const stats  = await fetchPercentileStats(series.siteCode, series.parameterCode, series.sensorId);
    if (currentData?.[0] !== series) return;  // another gage or sensor has replaced it
    currentPercentileData = stats ?? false;
    _showStatistics();
    // Incremental update: pass pctData so the chart gets the bands without a full rebuild
    updateChartOverlays({ ..._chartOpts(), pctData: currentPercentileData });
}

// ── Main data fetch orchestrator ──────────────────────────────────────────────

/** Read the current form inputs as a plain object. */
function _getFormState() {
    return {
        siteNumber:    (document.getElementById('siteNumber').value.trim()
                     || document.getElementById('siteSelect').value),
        parameterCode: document.getElementById('parameterSelect').value,
        startDate:     document.getElementById('startDate').value,
        endDate:       document.getElementById('endDate').value,
    };
}

/**
 * Validate form inputs before a fetch.
 * @returns {string|null} Error message, or null if all inputs pass.
 */
function _validateFetchInputs(siteNumber, parameterCode, startDate, endDate, series) {
    if (!siteNumber)    return 'Please select a stream gage or enter a site number.';
    if (isUnknownSite(siteNumber)) return `USGS has no site ${siteNumber} with real-time data. Check the site number.`;
    if (!parameterCode) return 'Please select a parameter.';
    if (!startDate || !endDate) return 'Please select both start and end dates.';
    if (new Date(startDate) > new Date(endDate)) return 'Start date must be before end date.';
    for (let i = 0; i < series.length; i++) {
        if (!series[i].siteNumber?.trim()) return `Series ${i + 2}: please enter a site number.`;
    }
    return null;
}

/**
 * Reset the chart area and hide all result panels, entering loading state.
 * @param {string[]} panelIds — element IDs to hide
 */
function _resetLoadingUI(panelIds) {
    document.getElementById('chart').innerHTML = '<div class="loading">Loading data…</div>';
    for (const id of panelIds) {
        const el = document.getElementById(id);
        if (el) el.style.display = 'none';
    }
}

/**
 * Turn Promise.allSettled results into parsed series. A comparison series that cannot
 * be shown is reported in failedSeries and does not stop the others.
 * Returns { parsedSeries, failedSeries: { idx, note }[] }, or null if the primary has no
 * usable data (error already shown to user; caller should return immediately on null).
 * Throws the first request error if nothing at all could be loaded.
 */
function _parseFetchResults(settled, allRequests) {
    const loaded = [], failedSeries = [];

    for (const [idx, result] of settled.entries()) {
        const { siteNumber: sn, parameterCode: pc, colorIdx } = allRequests[idx];
        const isPrimary = idx === 0;

        if (result.status === 'rejected') {
            failedSeries.push({ idx, note: result.reason.note ?? 'request failed' });
            continue;
        }

        const response = result.value;
        if (response.series.length === 0) {
            if (isPrimary) {
                showErrorHtml(
                    `No data available for site ${escapeHtml(sn)} with parameter ${escapeHtml(getParamName(pc))}.<br><br>` +
                    'Possible reasons: parameter not measured at this site, no data for the date range, or incorrect site number.'
                );
                return null;
            }
            failedSeries.push({ idx, note: 'no data available' });
            continue;
        }

        try {
            loaded.push({ idx, parsed: toChartSeries(response, SERIES_COLORS[colorIdx]), response });
        } catch (e) {
            if (isPrimary) {
                showError(e.message);
                return null;
            }
            failedSeries.push({ idx, note: e.message });
        }
    }

    // Without a primary result, nothing loaded means at least one request was rejected
    if (loaded.length === 0) throw settled.find(r => r.status === 'rejected').reason;

    // A chart has two Y axes, so series in a third unit cannot be shown with the others
    const unitOf       = s => getParamUnit(s.parsed.parameterCode);
    const units        = [...new Set(loaded.map(unitOf))].slice(0, MAX_CHART_UNITS);
    const parsedSeries = loaded.filter(s => units.includes(unitOf(s)));
    loaded.filter(s => !units.includes(unitOf(s)))
        .forEach(s => failedSeries.push({ idx: s.idx, note: `a chart can show only ${MAX_CHART_UNITS} units` }));

    return { parsedSeries, failedSeries };
}

/**
 * Render all UI panels after a successful fetch + parse.
 * Sets currentData as a side-effect.
 * Labels come from the series that loaded, which may not include the requested primary.
 */
function _renderLoadedData(parsedSeries, failedSeries, allRequests) {
    currentData         = parsedSeries.map(s => s.parsed);
    const parameterCode = currentData[0].parameterCode;
    const isMulti = currentData.length > 1;

    // Warn about partial failures (without aborting)
    if (failedSeries.length > 0) {
        const descs = failedSeries.map(f => {
            const req = allRequests[f.idx];
            return `${escapeHtml(req.siteNumber)} / ${escapeHtml(getParamName(req.parameterCode))} (${escapeHtml(f.note)})`;
        });
        const noticeEl = document.getElementById('multipleSeriesNotice');
        noticeEl.className = 'info-notice';
        noticeEl.innerHTML = `<strong>Warning:</strong> Not shown: ${descs.join('; ')}. Displaying available series only.`;
        noticeEl.style.display = 'block';
    }

    // Multiple-method notice (single-series only, no other failures shown)
    _multiMethodData = null;
    if (!isMulti && failedSeries.length === 0) {
        const { response } = parsedSeries[0];
        const methods      = usableSeries(response);
        if (methods.length > 1) {
            _multiMethodData = { response, methods, activeIndex: 0 };
            _renderMethodNotice();
        }
    }

    // Site info (first loaded series)
    const { site } = parsedSeries[0].response;
    displaySiteInfo(site);
    if (site.lat && site.lon) {
        _newSiteLoc = { lat: site.lat, lon: site.lon };
        _syncBackToMapBar();
    }

    displayQualifierNotice(currentData[0].data);

    if (!isMulti) {
        _showStatistics();
    } else {
        document.getElementById('statsPanel').style.display = 'none';
    }

    document.getElementById('chartTitle').textContent = isMulti
        ? 'Comparison'
        : `${getParamName(parameterCode)} — ${currentData[0].siteName}`;

    document.getElementById('zoomControls').style.display = 'flex';

    // Last, because the chart takes the height that the rest leaves
    renderChart(currentData, currentPercentileData, _chartOpts());

    // Update watchlist star to reflect whether this site+param is already saved
    if (!isMulti) {
        updateWatchlistStar(currentData[0].siteCode, currentData[0].parameterCode);
    } else {
        // Hide the star when multiple series are loaded (no single primary site to save)
        const star = document.getElementById('watchlistStar');
        if (star) star.setAttribute('hidden', '');
    }

    doSaveSettings();
}

/**
 * Wait for any parameter detection in flight, so a load never reads a half-built
 * dropdown. Typing a site number and clicking Load Data starts one via the blur event.
 * @returns {Promise<boolean>} false if a newer fetchData call has taken over
 */
async function _waitForDetection() {
    const requestId = ++_fetchRequestId;
    const fetchBtn  = document.getElementById('fetchData');
    if (isDetecting()) {
        fetchBtn.textContent = 'Waiting for parameters…';
        await whenDetectionSettled();
        if (requestId !== _fetchRequestId) return false;
    }
    fetchBtn.textContent = 'Load Data';
    return true;
}

async function fetchData() {
    if (!await _waitForDetection()) return;

    pruneEmptySeriesRows(doSaveSettings);

    const { siteNumber, parameterCode, startDate, endDate } = _getFormState();
    const series = getComparisonSeries();

    const validationError = _validateFetchInputs(siteNumber, parameterCode, startDate, endDate, series);
    if (validationError) { showError(validationError); return; }

    // Keep the gage in the site number box: closing the map empties the list it came from
    document.getElementById('siteNumber').value = siteNumber;
    closeBrowseMap();
    _syncBackToMapBar();   // now, so that it is there even if this load fails
    clearViewportSiteSelect();

    // Drop everything about the previous gage, so nothing of it can appear beside
    // this load's results or error
    const loadId = ++_loadId;
    currentData           = null;
    currentPercentileData = null;
    _multiMethodData      = null;
    clearChartState();

    if (fetchController) fetchController.abort();
    const controller = new AbortController();
    fetchController  = controller;

    const fetchBtn = document.getElementById('fetchData');
    fetchBtn.disabled = true;

    _resetLoadingUI(['siteInfo', 'statsPanel', 'legend',
                     'zoomControls', 'multipleSeriesNotice', 'qualifierNotice']);

    try {
        const allRequests = [
            { siteNumber, parameterCode, colorIdx: 0 },
            ...series.map((s, i) => ({ siteNumber: s.siteNumber.trim(), parameterCode: s.paramCode, colorIdx: i + 1 })),
        ];

        const settled = await Promise.allSettled(
            allRequests.map(req =>
                fetchSiteTimeSeries(req.siteNumber, req.parameterCode, startDate, endDate, controller.signal))
        );
        if (loadId !== _loadId) return;  // a newer load has taken over

        const parseResult = _parseFetchResults(settled, allRequests);
        if (!parseResult) return;  // fatal error already shown

        const { parsedSeries, failedSeries } = parseResult;
        _renderLoadedData(parsedSeries, failedSeries, allRequests);
        // Percentiles are not awaited, so a slow answer never holds up the chart
        if (currentData.length === 1) _loadPercentiles();

    } catch (error) {
        showError(error instanceof RequestError ? error.message : `Could not show the data. ${error.message}`);
        appendRetryBtn();

    } finally {
        if (loadId === _loadId) {
            fetchController   = null;
            fetchBtn.disabled = false;
        }
    }
}

// ── Sidebar resize ────────────────────────────────────────────────────────────

function initSidebarResize() {
    const resizer = document.getElementById('sidebar-resizer');
    const sidebar = document.getElementById('sidebar');
    let startX, startWidth;

    resizer.addEventListener('mousedown', e => {
        startX     = e.clientX;
        startWidth = sidebar.offsetWidth;
        resizer.classList.add('resizing');
        document.body.style.cursor    = 'col-resize';
        document.body.style.userSelect = 'none';
    });

    document.addEventListener('mousemove', e => {
        if (!resizer.classList.contains('resizing')) return;
        const newWidth = startWidth + (e.clientX - startX);
        const min = parseInt(getComputedStyle(sidebar).minWidth, 10) || 200;
        const max = parseInt(getComputedStyle(sidebar).maxWidth, 10) || 600;
        sidebar.style.width = `${Math.min(max, Math.max(min, newWidth))}px`;
    });

    document.addEventListener('mouseup', () => {
        resizer.classList.remove('resizing');
        document.body.style.cursor    = '';
        document.body.style.userSelect = '';
    });
}

// ── Sidebar collapse ──────────────────────────────────────────────────────────

function initSidebarCollapse() {
    document.getElementById('sidebar-collapse-btn').addEventListener('click', () => {
        document.getElementById('sidebar').classList.toggle('collapsed');
    });
}

// ── Watchlist callbacks ───────────────────────────────────────────────────────

/**
 * Load a watchlist entry as the primary series.
 * Detects available parameters for the site, selects the saved param, then fetches.
 */
async function onWatchlistLoad(siteId, paramCd) {
    closeWatchlistDrawer();
    clearViewportSiteSelect();
    document.getElementById('siteNumber').value    = siteId;
    document.getElementById('stateSelect').value  = '';
    document.getElementById('siteSelect').value   = '';
    document.getElementById('siteSelect').disabled = true;
    doSaveSettings();
    await detectAvailableParameters(siteId, paramCd);
    fetchData();
}

/**
 * Append a watchlist entry as a comparison series and re-fetch.
 * If no data is currently loaded, loads the entry as the primary series instead.
 */
function onWatchlistCompare(siteId, paramCd) {
    closeWatchlistDrawer();
    // currentData is also null while a load is running; that load's primary still counts
    if (!currentData && !fetchController) {
        onWatchlistLoad(siteId, paramCd);
        return;
    }
    if (getComparisonSeries().length >= MAX_SERIES - 1) {
        window.alert(`Maximum ${MAX_SERIES} series (1 primary + ${MAX_SERIES - 1} comparison) already reached.`);
        return;
    }
    addComparisonSeriesRow(siteId, paramCd, doSaveSettings);
    fetchData();
}

// ── Browse-map callbacks ──────────────────────────────────────────────────────

/** Called when the user picks a state from the in-map state dropdown. */
function onMapStateSelect(stateCode) {
    document.getElementById('stateSelect').value = stateCode;
    loadSitesForState({ syncMap: false });
}

/** Called on each moveend with gages visible in the current viewport. */
function onViewportSites(sites, totalCount) {
    updateSiteSelectFromViewport(sites, totalCount);
}

async function onBrowseMapSelect(siteCode) {
    _newSiteLoc = null;   // the map was open until now
    _syncBackToMapBar();
    clearViewportSiteSelect();
    document.getElementById('siteNumber').value    = siteCode;
    document.getElementById('stateSelect').value  = '';
    document.getElementById('siteSelect').value   = '';
    document.getElementById('siteSelect').disabled = true;
    doSaveSettings();
    await detectAvailableParameters(siteCode);
    fetchData();
}

// ── Main panel event wiring ───────────────────────────────────────────────────

function initMainPanelEvents() {
    document.getElementById('fetchData').addEventListener('click', fetchData);

    // Browse map
    document.getElementById('browseMapBtn').addEventListener('click', () => {
        doSaveSettings();
        clearSavedMapState();
        _openMap();
    });
    document.getElementById('browseMapClose').addEventListener('click', () => {
        closeBrowseMap();
        clearViewportSiteSelect();
        _newSiteLoc = null;   // go back to where the user left the map, not to the gage
        _syncBackToMapBar();
    });

    // Back to Map — returns to the saved position, or to a gage loaded since then
    document.getElementById('backToMapBtn').addEventListener('click', () => _openMap(_newSiteLoc));

    document.getElementById('resetZoom').addEventListener('click', resetZoom);

    document.getElementById('zoomIn').addEventListener('click', zoomIn);
    document.getElementById('zoomOut').addEventListener('click', zoomOut);

    document.getElementById('exportCSV').addEventListener('click', exportCSV);
    document.getElementById('exportJSON').addEventListener('click', exportJSON);

    document.getElementById('showStats').addEventListener('change', () => {
        if (!currentData) return;
        const isMulti = currentData.length > 1;
        if (document.getElementById('showStats').checked && !isMulti) {
            _showStatistics();
        } else {
            document.getElementById('statsPanel').style.display = 'none';
        }
        updateChartOverlays(_chartOpts());
    });

    document.getElementById('showBands').addEventListener('change', () => {
        if (!currentData) return;
        updateChartOverlays(_chartOpts());
    });

    // Watchlist star toggle — delegates on the stable #siteInfo container
    document.getElementById('siteInfo').addEventListener('click', e => {
        if (e.target.id !== 'watchlistStar') return;
        const { siteId, paramCd } = e.target.dataset;
        if (!siteId || !paramCd || !currentData) return;
        const primary = currentData[0];

        if (isInActiveList(siteId, paramCd)) {
            // Remove from active list
            const data  = loadWatchlistData();
            const list  = data.lists.find(l => l.id === data.activeListId);
            const entry = list?.entries.find(en => en.siteId === siteId && en.paramCd === paramCd);
            if (entry) removeEntry(list.id, entry.id);
            if (watchlistSaveFailed()) {
                showWatchlistStarMessage('Not saved');
                return;
            }
        } else {
            // Add to active list
            const { result } = addEntryToActiveList({
                siteId,
                siteLabel:  primary.siteName,
                paramCd,
                paramLabel: getParamName(paramCd),
            });
            if (result === 'max_entries' || result === 'save_failed') {
                showWatchlistStarMessage(result === 'max_entries' ? 'Full' : 'Not saved');
                return;
            }
        }

        updateWatchlistStar(siteId, paramCd);
        refreshWatchlistDrawer();  // keep drawer in sync if it's open
    });
}

// ── App initialization ────────────────────────────────────────────────────────

/** List the saved site's parameters and select the saved one. */
async function _restoreParameter(siteNumber, parameterCode) {
    await detectAvailableParameters(siteNumber, parameterCode);
    if (!parameterCode || isDetecting()) return;  // nothing saved, or the user has picked another gage
    const { siteNumber: currentSite, parameterCode: currentParam } = _getFormState();
    if (currentSite !== siteNumber || currentParam !== parameterCode) return;
    const notice = document.getElementById('paramRestoreNotice');
    notice.textContent   = `Restored: ${getParamName(parameterCode)}`;
    notice.style.display = 'block';
}

function init() {
    initSidebarResize();
    initSidebarCollapse();
    populateStates();
    setDefaultDates();

    // Wire sidebar controls
    initializeEventListeners({
        onSaveSettings: doSaveSettings,
        onStateSelect:  zoomBrowseMapToState,
    });

    // Wire main panel controls
    initMainPanelEvents();
    initSiteInfoEvents();
    watchChartSize();
    initWatchlistDrawer({ onLoad: onWatchlistLoad, onCompare: onWatchlistCompare });

    // Restore saved settings
    const saved = loadSettings();
    if (saved?.siteNumber) {
        document.getElementById('siteNumber').value = saved.siteNumber;
        if (saved.startDate) document.getElementById('startDate').value = saved.startDate;
        if (saved.endDate)   document.getElementById('endDate').value   = saved.endDate;

        if (Array.isArray(saved.seriesConfig) && saved.seriesConfig.length > 0) {
            clearComparisonSeries();
            saved.seriesConfig.forEach(s => addComparisonSeriesRow(s.siteNumber, s.paramCode, doSaveSettings));
            refreshAddSeriesBtn();
        }

        // Not awaited: a slow or failed lookup must not hold up the map
        _restoreParameter(saved.siteNumber, saved.parameterCode);
    }

    // Open the browse map as the default landing view
    _openMap();
}

document.addEventListener('DOMContentLoaded', init);
