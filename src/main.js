import { loadSettings, saveSettings } from './api/storage.js';
import { loadWatchlistData, addEntryToActiveList, removeEntry, isInActiveList } from './api/watchlist.js';
import { fetchSiteTimeSeries, fetchPercentileStats } from './api/usgs.js';
import { parseSeriesFromResponse } from './utils/parse.js';
import { validReadings } from './utils/stats.js';
import { SERIES_COLORS, FETCH_TIMEOUT_MS, MAX_SERIES, MAX_CHART_UNITS, getParamName, getParamUnit } from './constants.js';
import { escapeHtml } from './utils/format.js';

import { renderChart, updateChartOverlays, clearChartState, resetZoom, zoomIn, zoomOut } from './ui/chart.js';
import {
    showError, showErrorHtml, displayStatistics, displaySiteInfo,
    displayQualifierNotice, displayAdditionalParameters, initSiteInfoEvents,
} from './ui/stats.js';
import { openBrowseMap, closeBrowseMap, zoomBrowseMapToState, clearSavedMapState } from './ui/browseMap.js';
import {
    initWatchlistDrawer, openWatchlistDrawer, closeWatchlistDrawer, refreshWatchlistDrawer,
    updateWatchlistStar, showWatchlistStarFull,
} from './ui/watchlistDrawer.js';
import {
    getComparisonSeries, clearComparisonSeries,
    addComparisonSeriesRow, refreshAddSeriesBtn, pruneEmptySeriesRows,
} from './ui/series.js';
import {
    populateStates, setDefaultDates, detectAvailableParameters,
    whenDetectionSettled, isDetecting,
    initializeEventListeners, loadSitesForState,
    updateSiteSelectFromViewport, clearViewportSiteSelect,
} from './ui/controls.js';

// ── Naming convention ─────────────────────────────────────────────────────────
// Module-private state variables use the `_` prefix (e.g., _currentSiteLoc, _multiMethodData).
// Orchestrator and event-handler functions (fetchData, init, onBrowseMapSelect …)
// do NOT use `_` because they are named event targets or wired directly via
// addEventListener. This asymmetry is intentional — use `_` for new state vars,
// not for new top-level orchestrators.

// ── Global runtime state ──────────────────────────────────────────────────────
let currentData           = null;  // Array of series | null
let currentPercentileData = null;  // null | false | 'error' | Map<"MM-DD", {P10..P90}>
let fetchController       = null;  // AbortController for the load in flight; null when idle
let _loadId               = 0;     // number of the latest load; results from older loads are ignored
let _multiMethodData      = null;  // { apiData, parameterCode, color, methods[] } when multiple measurement methods exist
let _fetchRequestId       = 0;     // number of the latest fetchData call; older calls still waiting on detection give up
let _currentSiteLoc       = null;  // { lat, lon } of the most recently loaded gage, for map centering

// ── Settings helpers ──────────────────────────────────────────────────────────

function doSaveSettings() {
    saveSettings({
        siteNumber:    document.getElementById('siteNumber').value,
        parameterCode: document.getElementById('parameterSelect').value,
        startDate:     document.getElementById('startDate').value,
        endDate:       document.getElementById('endDate').value,
        seriesConfig:  getComparisonSeries().slice(),
    });
}

function _syncBackToMapBar() {
    document.getElementById('backToMapBar').style.display = _currentSiteLoc ? 'block' : 'none';
}

// ── Export helpers ────────────────────────────────────────────────────────────

function buildExportFilename(ext) {
    const s0    = currentData[0];
    const data  = validReadings(s0.data);
    const start = data[0].date.toISOString().slice(0, 10);
    const end   = data[data.length - 1].date.toISOString().slice(0, 10);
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

function triggerDownload(content, filename, mimeType) {
    const url = URL.createObjectURL(new Blob([content], { type: mimeType }));
    const a   = Object.assign(document.createElement('a'), { href: url, download: filename });
    a.click();
    URL.revokeObjectURL(url);
}

function exportCSV() {
    if (!currentData) return;
    const isMulti = currentData.length > 1;
    const rows = ['series,site_number,site_name,parameter_code,parameter_name,datetime,value,unit,qualifiers'];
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
        timezone:  s.tzLabel || null,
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
    noticeEl.innerHTML = `<strong>Multiple measurement methods available</strong><br>${btns}`;
    noticeEl.style.display = 'block';

    noticeEl.querySelectorAll('.method-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const idx = parseInt(btn.dataset.methodIndex, 10);
            if (idx === _multiMethodData.activeIndex) return;
            _multiMethodData.activeIndex = idx;
            const { apiData, parameterCode, color } = _multiMethodData;
            try {
                const parsed = parseSeriesFromResponse(apiData, parameterCode, color, idx);
                currentData[0] = parsed;
                renderChart(currentData, currentPercentileData, _chartOpts());
                if (document.getElementById('showStats').checked) {
                    displayStatistics(currentData[0].data, currentData[0].parameterCode, currentPercentileData);
                }
            } catch (e) {
                showError(`Could not switch method: ${e.message}`);
            }
            _renderMethodNotice();
        });
    });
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
 * Throws if nothing at all could be loaded.
 */
function _parseFetchResults(settled, allRequests) {
    const loaded = [], failedSeries = [];

    for (const [idx, result] of settled.entries()) {
        const { siteNumber: sn, parameterCode: pc, colorIdx } = allRequests[idx];
        const isPrimary = idx === 0;

        if (result.status === 'rejected') {
            failedSeries.push({ idx, note: 'request failed' });
            continue;
        }

        const data = result.value;
        if (!data.value?.timeSeries?.length) {
            if (isPrimary) {
                showErrorHtml(
                    `No data available for site ${escapeHtml(sn)} with parameter ${getParamName(pc)}.<br><br>` +
                    'Possible reasons: parameter not measured at this site, no data for the date range, or incorrect site number.'
                );
                return null;
            }
            failedSeries.push({ idx, note: 'no data available' });
            continue;
        }

        try {
            loaded.push({ idx, parsed: parseSeriesFromResponse(data, pc, SERIES_COLORS[colorIdx]), apiData: data });
        } catch (e) {
            if (isPrimary) {
                showError(e.message);
                return null;
            }
            failedSeries.push({ idx, note: e.message });
        }
    }

    if (loaded.length === 0) throw new Error('All series failed to load.');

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
            return `${escapeHtml(req.siteNumber)} / ${getParamName(req.parameterCode)} (${escapeHtml(f.note)})`;
        });
        const noticeEl = document.getElementById('multipleSeriesNotice');
        noticeEl.className = 'info-notice';
        noticeEl.innerHTML = `<strong>Warning:</strong> Not shown: ${descs.join('; ')}. Displaying available series only.`;
        noticeEl.style.display = 'block';
    }

    // Multiple-method notice (single-series only, no other failures shown)
    _multiMethodData = null;
    if (!isMulti && failedSeries.length === 0) {
        const primaryApi        = parsedSeries[0].apiData;
        const allMatchingSeries = primaryApi.value.timeSeries.filter(
            ts => ts.variable.variableCode[0].value === parameterCode
        );
        if (allMatchingSeries.length > 1) {
            const methods = allMatchingSeries.map((ts, j) => {
                const method = ts.values[0]?.method?.[0]?.methodDescription?.trim();
                return { label: method || ts.variable.variableName, index: j };
            });
            _multiMethodData = { apiData: primaryApi, parameterCode, color: SERIES_COLORS[0], methods, activeIndex: 0 };
            _renderMethodNotice();
        }
    }

    // Site info (first loaded series)
    const primaryTs = parsedSeries[0].apiData.value.timeSeries.find(
        ts => ts.variable.variableCode[0].value === parameterCode
    );
    if (primaryTs) {
        displaySiteInfo(primaryTs.sourceInfo);
        const geo = primaryTs.sourceInfo.geoLocation?.geogLocation;
        if (geo?.latitude && geo?.longitude) {
            _currentSiteLoc = { lat: geo.latitude, lon: geo.longitude };
            _syncBackToMapBar();
        }
    }

    displayQualifierNotice(currentData[0].data);

    if (!isMulti && document.getElementById('showStats').checked) {
        displayStatistics(currentData[0].data, currentData[0].parameterCode, currentPercentileData);
    } else if (isMulti) {
        document.getElementById('statsPanel').style.display = 'none';
    }

    renderChart(currentData, currentPercentileData, _chartOpts());

    if (!isMulti) {
        displayAdditionalParameters(parsedSeries[0].apiData, parameterCode);
    } else {
        document.getElementById('additionalParams').style.display = 'none';
    }

    document.getElementById('chartTitle').textContent = isMulti
        ? 'Comparison'
        : `${getParamName(parameterCode)} — ${currentData[0].siteName}`;

    document.getElementById('zoomControls').style.display = 'flex';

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

    closeBrowseMap();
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
    let fetchTimedOut = false;
    const tid = setTimeout(() => { fetchTimedOut = true; controller.abort(); }, FETCH_TIMEOUT_MS);

    const fetchBtn = document.getElementById('fetchData');
    fetchBtn.disabled = true;

    _resetLoadingUI(['siteInfo', 'statsPanel', 'legend', 'additionalParams',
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
        const isMulti = currentData.length > 1;

        // A2: Fetch percentile stats asynchronously (single-series only)
        if (!isMulti) {
            const siteCode  = currentData[0].siteCode;
            const paramCode = currentData[0].parameterCode;
            fetchPercentileStats(siteCode, paramCode).then(stats => {
                // These percentiles belong to this load's gage only
                if (loadId !== _loadId) return;
                currentPercentileData = stats ?? false;
                if (document.getElementById('showStats').checked) {
                    displayStatistics(currentData[0].data, currentData[0].parameterCode, currentPercentileData);
                }
                // Use incremental update: pass pctData so _chartState gets the new
                // percentile info and band data without a full SVG rebuild
                updateChartOverlays({ ..._chartOpts(), pctData: currentPercentileData });
            });
        }

    } catch (error) {
        if (error.name === 'AbortError') {
            if (fetchTimedOut) {
                showError('Request timed out after 30 seconds. Try a smaller date range or check your connection.');
                appendRetryBtn();
            }
            // Otherwise aborted because a newer fetch started — stay silent.
            return;
        }

        let msg = 'Failed to fetch data from USGS. ';
        if (error.message.includes('Failed to fetch') || error.message.includes('NetworkError')) {
            msg += 'Check your internet connection.';
        } else {
            msg += escapeHtml(error.message);
        }
        showErrorHtml(msg);
        appendRetryBtn();

    } finally {
        clearTimeout(tid);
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
    await detectAvailableParameters(siteId);
    const sel = document.getElementById('parameterSelect');
    if (sel.querySelector(`option[value="${CSS.escape(paramCd)}"]`)) sel.value = paramCd;
    // If detection failed, the select is left disabled/blank until its own fallback
    // timer fires — don't fetch with an empty parameter code in the meantime.
    if (sel.value) fetchData();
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
    loadSitesForState();
}

/** Called on each moveend with gages visible in the current viewport. */
function onViewportSites(sites, totalCount) {
    updateSiteSelectFromViewport(sites, totalCount);
}

async function onBrowseMapSelect(siteCode) {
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
        document.getElementById('backToMapBar').style.display = 'none';
        openBrowseMap(onBrowseMapSelect, onMapStateSelect, onViewportSites, null);
    });
    document.getElementById('browseMapClose').addEventListener('click', () => {
        closeBrowseMap();
        clearViewportSiteSelect();
        _syncBackToMapBar();
    });

    // Back to Map — returns to browse map at the saved position
    document.getElementById('backToMapBtn').addEventListener('click', () => {
        document.getElementById('backToMapBar').style.display = 'none';
        openBrowseMap(onBrowseMapSelect, onMapStateSelect, onViewportSites, _currentSiteLoc);
    });

    document.getElementById('resetZoom').addEventListener('click', resetZoom);

    document.getElementById('zoomIn').addEventListener('click', zoomIn);
    document.getElementById('zoomOut').addEventListener('click', zoomOut);

    document.getElementById('exportCSV').addEventListener('click', exportCSV);
    document.getElementById('exportJSON').addEventListener('click', exportJSON);

    document.getElementById('showStats').addEventListener('change', () => {
        if (!currentData) return;
        const isMulti = currentData.length > 1;
        if (document.getElementById('showStats').checked && !isMulti) {
            displayStatistics(currentData[0].data, currentData[0].parameterCode, currentPercentileData);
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
        } else {
            // Add to active list
            const { result } = addEntryToActiveList({
                siteId,
                siteLabel:  primary.siteName,
                paramCd,
                paramLabel: getParamName(paramCd),
            });
            // If the list is full, give brief visual feedback on the star button
            if (result === 'max_entries') {
                showWatchlistStarFull();
                return;
            }
        }

        updateWatchlistStar(siteId, paramCd);
        refreshWatchlistDrawer();  // keep drawer in sync if it's open
    });
}

// ── App initialization ────────────────────────────────────────────────────────

async function init() {
    initSidebarResize();
    initSidebarCollapse();
    populateStates();
    setDefaultDates();

    // Wire sidebar controls
    initializeEventListeners({
        onSaveSettings:   doSaveSettings,
        onStateSelect:    (state) => zoomBrowseMapToState(state),
        onSiteNumberEdit: () => {
            document.getElementById('backToMapBar').style.display = 'none';
            // onSaveSettings() is called by controls.js immediately after this callback
        },
    });

    // Wire main panel controls
    initMainPanelEvents();
    initSiteInfoEvents();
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

        // Detect params, then restore the saved parameter selection
        await detectAvailableParameters(saved.siteNumber);

        if (saved.parameterCode) {
            const sel = document.getElementById('parameterSelect');
            if (sel.querySelector(`option[value="${saved.parameterCode}"]`)) {
                sel.value = saved.parameterCode;
                const notice = document.getElementById('paramRestoreNotice');
                notice.textContent  = `Restored: ${getParamName(saved.parameterCode)}`;
                notice.style.display = 'block';
            }
        }

    }

    // Open the browse map as the default landing view
    openBrowseMap(onBrowseMapSelect, onMapStateSelect, onViewportSites);
}

document.addEventListener('DOMContentLoaded', init);
