// Browse-map overlay — national US view of all active stream gages.
// Gages load lazily as the user pans/zooms (viewport-triggered per state).
// Clicking a marker shows a popup with live current conditions and a
// "Load Full Data" button that closes the overlay and triggers a data load.

import { loadLeaflet } from './map.js';
import { escapeHtml, formatRelativeTime } from '../utils/format.js';
import { STATE_NAMES, PARAMETERS, getParamLabel, USGS_MISSING } from '../constants.js';

// ── State bounding boxes [minLat, minLon, maxLat, maxLon] ────────────────────
// Used for viewport detection and state-dropdown zoom.
// Supplemented with DC and PR which are not in STATE_NAMES.
const STATE_BOUNDS = {
    AL: [30.14, -88.47, 35.01, -84.89],
    AK: [51.21, -179.15, 71.37, -129.99],
    AZ: [31.33, -114.82, 37.00, -109.04],
    AR: [33.00, -94.62, 36.50, -89.64],
    CA: [32.53, -124.41, 42.01, -114.13],
    CO: [36.99, -109.06, 41.00, -102.04],
    CT: [40.98, -73.73, 42.05, -71.79],
    DE: [38.45, -75.79, 39.84, -74.98],
    DC: [38.79, -77.12, 38.99, -76.91],
    FL: [24.52, -87.63, 31.00, -80.03],
    GA: [30.36, -85.61, 35.00, -80.84],
    HI: [18.91, -160.25, 22.24, -154.81],
    ID: [41.99, -117.24, 49.00, -111.04],
    IL: [36.97, -91.51, 42.51, -87.49],
    IN: [37.77, -88.10, 41.76, -84.78],
    IA: [40.38, -96.64, 43.50, -90.14],
    KS: [36.99, -102.05, 40.00, -94.59],
    KY: [36.50, -89.57, 39.15, -81.96],
    LA: [28.93, -94.04, 33.02, -88.82],
    ME: [43.06, -71.08, 47.46, -66.95],
    MD: [37.91, -79.49, 39.72, -74.98],
    MA: [41.24, -73.51, 42.89, -69.93],
    MI: [41.70, -90.42, 48.31, -82.41],
    MN: [43.50, -97.24, 49.38, -89.49],
    MS: [30.17, -91.66, 35.01, -88.10],
    MO: [35.99, -95.77, 40.61, -89.10],
    MT: [44.36, -116.05, 49.00, -104.04],
    NE: [39.99, -104.05, 43.00, -95.31],
    NV: [35.00, -120.00, 42.00, -114.04],
    NH: [42.70, -72.56, 45.31, -70.61],
    NJ: [38.93, -75.56, 41.36, -73.89],
    NM: [31.33, -109.05, 37.00, -103.00],
    NY: [40.50, -79.76, 45.01, -71.86],
    NC: [33.84, -84.32, 36.59, -75.46],
    ND: [45.93, -104.05, 49.00, -96.55],
    OH: [38.40, -84.82, 42.33, -80.52],
    OK: [33.62, -103.00, 37.00, -94.43],
    OR: [41.99, -124.70, 46.26, -116.46],
    PA: [39.72, -80.52, 42.27, -74.69],
    PR: [17.91, -67.27, 18.52, -65.22],
    RI: [41.15, -71.91, 42.02, -71.12],
    SC: [32.05, -83.35, 35.22, -78.54],
    SD: [42.48, -104.06, 45.95, -96.44],
    TN: [34.99, -90.31, 36.68, -81.65],
    TX: [25.84, -106.65, 36.50, -93.51],
    UT: [37.00, -114.05, 42.00, -109.04],
    VT: [42.73, -73.44, 45.02, -71.46],
    VA: [36.54, -83.68, 39.47, -75.24],
    WA: [45.54, -124.77, 49.00, -116.92],
    WV: [37.20, -82.64, 40.64, -77.72],
    WI: [42.49, -92.89, 47.09, -86.25],
    WY: [40.99, -111.06, 45.01, -104.05],
};

// Display names for codes not in STATE_NAMES
const EXTRA_NAMES = { DC: 'Washington D.C.', PR: 'Puerto Rico' };

// Minimum zoom level before gage loading begins.
// Below this level the entire US (48+ states) would be in the viewport,
// causing ~48 simultaneous API requests on every pan/zoom.
const MIN_ZOOM_LOAD = 6;

// ── Module state ─────────────────────────────────────────────────────────────
let _map               = null;
let _clusterGroup      = null;
let _loadHandler       = null;
let _onSelect          = null;
let _onMapStateSelect  = null;  // called when user picks a state in the in-map dropdown
let _stateHighlight    = null;  // L.rectangle for the current sidebar-selected state
let _insetMaps         = [];    // [{ map, clusterGroup, code, deactivate }] for AK/HI/PR
let _insetWrapper      = null;  // wrapper div holding all three insets
let _onViewportSites   = null;  // called with (sites, totalCount) on each moveend
let _savedMapState     = null;  // { center, zoom } captured when closing via Load Full Data
const _siteIndex     = new Map(); // siteCode → { name, lat, lon } for main-map gages
const _loadedStates  = new Set(); // states whose gages are already on the map
const _pendingStates = new Set(); // states whose fetch is in-flight

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Close the browse-map overlay and destroy the Leaflet instance.
 * @param {boolean} [saveState] — if true, capture center/zoom for Back to Map restore
 */
export function closeBrowseMap(saveState = false) {
    const overlay   = document.getElementById('browseMapOverlay');
    const container = document.getElementById('browseMapContainer');
    if (overlay)  overlay.hidden = true;
    if (_loadHandler && container) {
        container.removeEventListener('click', _loadHandler);
        _loadHandler = null;
    }
    _insetMaps.forEach(({ map, deactivate }) => { deactivate(); map.remove(); });
    _insetMaps    = [];
    _insetWrapper?.remove();
    _insetWrapper = null;
    if (_map) {
        if (saveState) _savedMapState = { center: _map.getCenter(), zoom: _map.getZoom() };
        _map.remove();
        _map = null;
    }
    _clusterGroup      = null;
    _onSelect          = null;
    _onMapStateSelect  = null;
    _onViewportSites   = null;
    _stateHighlight    = null;
    _siteIndex.clear();
    _loadedStates.clear();
    _pendingStates.clear();
}

/** Clear any saved map state so the next openBrowseMap() opens fresh at CONUS view. */
export function clearSavedMapState() {
    _savedMapState = null;
}

/**
 * Zoom the browse map to a state's bounding box and highlight it with a
 * dashed rectangle.  Called by the sidebar state dropdown.
 * No-ops if the browse map is not currently open.
 * @param {string} stateCode — two-letter state/territory code
 */
export function zoomBrowseMapToState(stateCode) {
    if (!_map || !STATE_BOUNDS[stateCode]) return;
    const [s, w, n, e] = STATE_BOUNDS[stateCode];
    _map.fitBounds([[s, w], [n, e]], { padding: [20, 20] });

    // Replace any previous state highlight
    if (_stateHighlight) _map.removeLayer(_stateHighlight);
    _stateHighlight = window.L.rectangle([[s, w], [n, e]], {
        color: '#2980b9', weight: 2, fillOpacity: 0.06, dashArray: '6, 5',
    }).addTo(_map);
}

/**
 * Open the browse-map overlay to a national US view.
 * @param {Function} onSelect           - Called with (siteCode) when user clicks Load Full Data
 * @param {Function} [onMapStateSelect] - Called with (stateCode) when user picks a state
 *                                        from the in-map dropdown; syncs the sidebar
 * @param {Function} [onViewportSites]  - Called with (sites, totalCount) on each moveend
 *                                        when zoom ≥ MIN_ZOOM_LOAD; syncs the sidebar site list
 */
export async function openBrowseMap(onSelect, onMapStateSelect = null, onViewportSites = null) {
    _onSelect         = onSelect;
    _onMapStateSelect = onMapStateSelect;
    _onViewportSites  = onViewportSites;

    const overlay   = document.getElementById('browseMapOverlay');
    const statusEl  = document.getElementById('browseMapStatus');
    const container = document.getElementById('browseMapContainer');

    statusEl.textContent = 'Loading map… — zoom in to a state to see stream gages';
    overlay.hidden = false;

    // Clean up any previous instance
    if (_loadHandler && container) {
        container.removeEventListener('click', _loadHandler);
        _loadHandler = null;
    }
    if (_map) { _map.remove(); _map = null; }
    _loadedStates.clear();
    _pendingStates.clear();

    // Delegate "Load Full Data" clicks from popup content
    _loadHandler = (e) => {
        const btn = e.target.closest('[data-load-site]');
        if (btn && _onSelect) {
            const cb = _onSelect;
            closeBrowseMap(true);  // save center/zoom for Back to Map
            cb(btn.dataset.loadSite);
        }
    };
    container.addEventListener('click', _loadHandler);

    // Load Leaflet + markercluster
    try {
        await loadLeaflet();
    } catch (err) {
        statusEl.textContent = `Could not load map library: ${err.message}`;
        return;
    }

    const L = window.L;
    _map = L.map('browseMapContainer', { zoomControl: true, attributionControl: true });

    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(_map);

    _clusterGroup = L.markerClusterGroup({ chunkedLoading: true });
    _map.addLayer(_clusterGroup);

    // Restore previous position if returning via Back to Map; otherwise default to CONUS
    if (_savedMapState) {
        _map.setView(_savedMapState.center, _savedMapState.zoom);
    } else {
        _map.fitBounds([[24.5, -124.8], [49.4, -66.9]], { padding: [10, 10] });
    }
    _map.invalidateSize();

    // Add search box as a floating control (top-left, inside the map)
    _addSearchControl();

    // Add state-zoom dropdown as a floating control (top-right, inside the map)
    _addStateControl();

    // AK/HI/PR inset maps in the bottom-left corner
    _createInsets();

    // Load gages whenever the viewport changes
    _map.on('moveend', _loadVisibleStates);

    // Trigger initial load for whatever is visible at zoom 4
    _loadVisibleStates();
}

// ── Leaflet in-map controls ───────────────────────────────────────────────────

/** Floating search box — top-left corner of the map. */
function _addSearchControl() {
    const L = window.L;
    const SearchControl = L.Control.extend({
        options: { position: 'topleft' },
        onAdd() {
            const div = L.DomUtil.create('div', 'bm-search-control');
            div.innerHTML =
                `<input  type="text"   class="bm-search-input"
                         placeholder="Search city, town, or zip…"
                         autocomplete="off" autocorrect="off" spellcheck="false">` +
                `<button type="button" class="bm-search-btn">Search</button>`;
            L.DomEvent.disableClickPropagation(div);
            L.DomEvent.disableScrollPropagation(div);

            const input = div.querySelector('.bm-search-input');
            const btn   = div.querySelector('.bm-search-btn');
            btn.onclick           = () => _runSearch(input, btn);
            input.onkeydown       = (e) => { if (e.key === 'Enter') _runSearch(input, btn); };
            return div;
        },
    });
    _map.addControl(new SearchControl());
}

/** Floating state-zoom dropdown — top-right corner of the map. */
function _addStateControl() {
    const L = window.L;
    const StateControl = L.Control.extend({
        options: { position: 'topright' },
        onAdd() {
            const div = L.DomUtil.create('div', 'bm-state-control');
            div.innerHTML = '<select class="bm-state-select"><option value="">— Zoom to State —</option></select>';
            L.DomEvent.disableClickPropagation(div);
            L.DomEvent.disableScrollPropagation(div);

            const sel = div.querySelector('.bm-state-select');
            _populateStateSelect(sel);
            sel.onchange = (e) => {
                const code = e.target.value;
                if (!code) return;
                zoomBrowseMapToState(code);
                if (_onMapStateSelect) _onMapStateSelect(code);
            };
            return div;
        },
    });
    _map.addControl(new StateControl());
}

// ── AK / HI / PR inset maps ───────────────────────────────────────────────────

/**
 * Create three small locked Leaflet maps (Alaska, Hawaiʻi, Puerto Rico) and
 * position them as an inset row along the bottom-left of #browseMapContainer.
 * Each inset loads its state's gages independently of the main map.
 */
function _createInsets() {
    const L = window.L;
    const container = document.getElementById('browseMapContainer');

    _insetWrapper = document.createElement('div');
    _insetWrapper.className = 'bm-inset-wrapper';
    container.appendChild(_insetWrapper);

    const defs = [
        { code: 'AK', label: 'Alaska'      },
        { code: 'HI', label: 'Hawaiʻi'     },
        { code: 'PR', label: 'Puerto Rico'  },
    ];

    defs.forEach(({ code, label }) => {
        // Outer container
        const insetDiv = document.createElement('div');
        insetDiv.className = 'bm-inset';

        // State name label
        const labelEl = document.createElement('div');
        labelEl.className = 'bm-inset-label';
        labelEl.textContent = label;
        insetDiv.appendChild(labelEl);

        // Map div — Leaflet needs an id or container reference
        const mapDiv = document.createElement('div');
        mapDiv.style.cssText = 'width:100%;height:100%;';
        insetDiv.appendChild(mapDiv);

        _insetWrapper.appendChild(insetDiv);

        // "Load Full Data" click handler must be registered BEFORE
        // disableClickPropagation so it fires on the inset element itself.
        insetDiv.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-load-site]');
            if (btn && _onSelect) {
                const cb = _onSelect;
                closeBrowseMap(true);  // save center/zoom for Back to Map
                cb(btn.dataset.loadSite);
            }
        });

        // Stop inset interactions from reaching the main map's event handlers.
        L.DomEvent.disableClickPropagation(insetDiv);
        L.DomEvent.disableScrollPropagation(insetDiv);

        // Locked Leaflet instance — no pan / zoom controls
        const iMap = L.map(mapDiv, {
            zoomControl:      false,
            attributionControl: false,
            dragging:         false,
            scrollWheelZoom:  false,
            doubleClickZoom:  false,
            touchZoom:        false,
            keyboard:         false,
            boxZoom:          false,
        });

        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
            maxZoom: 19,
        }).addTo(iMap);

        const iCluster = L.markerClusterGroup({ chunkedLoading: true });
        iMap.addLayer(iCluster);

        const [s, w, n, e] = STATE_BOUNDS[code];
        iMap.fitBounds([[s, w], [n, e]], { padding: [4, 4] });

        // Flag so async fetch can detect a close() before it finishes
        let active = true;
        _insetMaps.push({ map: iMap, clusterGroup: iCluster, code, deactivate: () => { active = false; } });

        // Fetch gages — reuse main-map helpers but target this inset's cluster
        _fetchSitesWithCoords(code)
            .then(sites => {
                if (!active) return;
                _addSitesToCluster(sites, iCluster);
            })
            .catch(() => { /* inset silently shows no gages if fetch fails */ });
    });
}

// ── State dropdown ────────────────────────────────────────────────────────────

function _populateStateSelect(sel) {
    sel.innerHTML = '<option value="">— Zoom to State —</option>';
    const allNames = { ...STATE_NAMES, ...EXTRA_NAMES };
    Object.keys(STATE_BOUNDS)
        .sort((a, b) => (allNames[a] || a).localeCompare(allNames[b] || b))
        .forEach(code => {
            const opt = document.createElement('option');
            opt.value       = code;
            opt.textContent = `${allNames[code] || code} (${code})`;
            sel.appendChild(opt);
        });
}

// ── Viewport-triggered loading ────────────────────────────────────────────────

/** Find states whose bounding box overlaps the current map viewport. */
function _getVisibleStates() {
    if (!_map) return [];
    const b = _map.getBounds();
    const n = b.getNorth(), s = b.getSouth(), e = b.getEast(), w = b.getWest();
    return Object.keys(STATE_BOUNDS).filter(code => {
        const [minLat, minLon, maxLat, maxLon] = STATE_BOUNDS[code];
        return minLat < n && maxLat > s && minLon < e && maxLon > w;
    });
}

/** Fetch gages for any visible states not yet loaded or in-flight. */
async function _loadVisibleStates() {
    const statusEl = document.getElementById('browseMapStatus');

    if (_map.getZoom() < MIN_ZOOM_LOAD) {
        if (statusEl) statusEl.textContent = 'Zoom in to a state to see stream gages.';
        return;
    }

    const toLoad = _getVisibleStates()
        .filter(c => !_loadedStates.has(c) && !_pendingStates.has(c));
    if (toLoad.length === 0) {
        // All visible states already loaded — update the sidebar list immediately.
        _notifyViewportSites();
        return;
    }

    toLoad.forEach(c => _pendingStates.add(c));

    if (statusEl) {
        const loaded = _loadedStates.size;
        const total  = Object.keys(STATE_BOUNDS).length;
        statusEl.textContent =
            `Loading gages… (${loaded}/${total} areas loaded)`;
    }

    const results = await Promise.allSettled(
        toLoad.map(async code => {
            const sites = await _fetchSitesWithCoords(code);
            return { code, sites };
        })
    );

    results.forEach(r => {
        if (r.status === 'fulfilled') {
            const { code, sites } = r.value;
            _pendingStates.delete(code);
            _loadedStates.add(code);
            if (sites.length > 0) _addSitesToCluster(sites);
        } else {
            // On failure, remove from pending so it can retry on next moveend
            toLoad.forEach(c => _pendingStates.delete(c));
        }
    });

    if (statusEl && _map) {
        const total = _clusterGroup ? _clusterGroup.getLayers().length : 0;
        const areasLoaded = _loadedStates.size;
        const areasTotal  = Object.keys(STATE_BOUNDS).length;
        statusEl.textContent = areasLoaded < areasTotal
            ? `${total.toLocaleString()} gages loaded (${areasLoaded}/${areasTotal} areas) — pan or zoom to load more`
            : `${total.toLocaleString()} active gages — click a marker for conditions`;
    }

    // Update sidebar with newly-loaded gages now in the viewport.
    _notifyViewportSites();
}

/**
 * Filter _siteIndex to sites within the current map bounds and fire
 * _onViewportSites(sites, totalCount).  Results are sorted by name and
 * capped at 150 entries; the caller receives the full count separately.
 */
function _notifyViewportSites() {
    if (!_onViewportSites || !_map) return;
    const b = _map.getBounds();
    const n = b.getNorth(), s = b.getSouth(), e = b.getEast(), w = b.getWest();
    const CAP = 150;
    const visible = [];
    for (const [code, site] of _siteIndex) {
        if (site.lat >= s && site.lat <= n && site.lon >= w && site.lon <= e) {
            visible.push({ code, name: site.name });
        }
    }
    visible.sort((a, b) => a.name.localeCompare(b.name));
    _onViewportSites(visible.slice(0, CAP), visible.length);
}

// ── Marker management ─────────────────────────────────────────────────────────

function _addSitesToCluster(sites, targetCluster = _clusterGroup) {
    const L = window.L;
    // Index main-cluster sites for viewport filtering; skip inset clusters.
    const isMain = targetCluster === _clusterGroup;
    sites.forEach(site => {
        if (isMain) _siteIndex.set(site.code, { name: site.name, lat: site.lat, lon: site.lon });
        const m = L.circleMarker([site.lat, site.lon], {
            radius: 6, fillColor: '#2980b9', color: '#1a5276',
            weight: 1.5, opacity: 1, fillOpacity: 0.8,
        });

        m.bindPopup(_loadingPopupHtml(site), { minWidth: 210, maxWidth: 300 });

        m.on('popupopen', async () => {
            const popup = m.getPopup();
            let cond = null;
            try { cond = await _fetchCurrentConditions(site.code); } catch (_) { /* show no-data */ }
            if (m.isPopupOpen()) {
                popup.setContent(_conditionsPopupHtml(site, cond));
                popup.update();
            }
        });

        targetCluster.addLayer(m);
    });
}

// ── Popup HTML builders ───────────────────────────────────────────────────────

function _loadingPopupHtml(site) {
    return `<div class="bm-popup">
        <div class="bm-popup-name">${escapeHtml(site.name)}</div>
        <div class="bm-popup-code">${escapeHtml(site.code)}</div>
        <div class="bm-popup-cond bm-popup-loading">Loading conditions…</div>
        <button class="bm-popup-load-btn" data-load-site="${escapeHtml(site.code)}">Load Full Data →</button>
    </div>`;
}

function _conditionsPopupHtml(site, cond) {
    const condHtml = cond
        ? `<div class="bm-popup-cond">
               <div class="bm-popup-value">${escapeHtml(cond.value)}<span class="bm-popup-unit"> ${escapeHtml(cond.unit)}</span></div>
               <div class="bm-popup-param">${escapeHtml(cond.paramName)}</div>
               <div class="bm-popup-time">${escapeHtml(formatRelativeTime(new Date(cond.dateTime)))}</div>
           </div>`
        : `<div class="bm-popup-cond bm-popup-no-data">No recent data available</div>`;

    return `<div class="bm-popup">
        <div class="bm-popup-name">${escapeHtml(site.name)}</div>
        <div class="bm-popup-code">${escapeHtml(site.code)}</div>
        ${condHtml}
        <button class="bm-popup-load-btn" data-load-site="${escapeHtml(site.code)}">Load Full Data →</button>
    </div>`;
}

// ── Data fetchers ─────────────────────────────────────────────────────────────

async function _fetchCurrentConditions(siteCode) {
    const url = `https://waterservices.usgs.gov/nwis/iv/?format=json` +
        `&sites=${encodeURIComponent(siteCode)}&period=PT2H&siteStatus=all`;
    const resp = await fetch(url);
    if (!resp.ok) return null;
    const data = await resp.json();

    const timeSeries = data.value?.timeSeries;
    if (!timeSeries?.length) return null;

    const priority = ['00060', '00065', '00010', '00045', '00400', '00095'];
    let ts = null;
    for (const code of priority) {
        ts = timeSeries.find(t => t.variable.variableCode[0].value === code);
        if (ts) break;
    }
    if (!ts) ts = timeSeries[0];

    const values = ts.values[0]?.value ?? [];
    const latest = [...values].reverse()
        .find(v => v.value !== null && parseFloat(v.value) !== USGS_MISSING);
    if (!latest) return null;

    const paramCode = ts.variable.variableCode[0].value;
    const paramName = PARAMETERS[paramCode]
        ? getParamLabel(paramCode)
        : ts.variable.variableName.split(',')[0].trim();

    return { paramName, value: latest.value, unit: ts.variable.unit.unitCode, dateTime: latest.dateTime };
}

async function _runSearch(input, btn) {
    if (btn.disabled) return;  // search already in progress
    const statusEl = document.getElementById('browseMapStatus');
    const query    = input.value.trim();
    if (!query || !_map) return;

    btn.disabled    = true;
    btn.textContent = 'Searching…';
    if (statusEl) statusEl.textContent = `Searching for "${query}"…`;

    try {
        const result = await _geocode(query);
        const [s, n, w, e] = result.boundingbox.map(parseFloat);
        _map.fitBounds([[s, w], [n, e]], { maxZoom: 12, padding: [16, 16] });
        if (statusEl) statusEl.textContent = `Showing: ${result.display_name}`;
    } catch (err) {
        if (statusEl) statusEl.textContent = `Search: ${err.message}`;
    } finally {
        btn.disabled    = false;
        btn.textContent = 'Search';
    }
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

async function _fetchSitesWithCoords(state) {
    const url = `https://waterservices.usgs.gov/nwis/site/?format=rdb` +
        `&stateCd=${encodeURIComponent(state)}&hasDataTypeCd=iv&siteStatus=active` +
        `&siteTypeCd=ST,ST-CA,ST-DCH,ST-TS`;
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);

    const text  = await resp.text();
    const lines = text.split('\n').filter(l => !l.startsWith('#') && l.trim());
    if (lines.length < 3) return [];

    const headers   = lines[0].split('\t');
    const siteNoIdx = headers.indexOf('site_no');
    const nameIdx   = headers.indexOf('station_nm');
    const latIdx    = headers.indexOf('dec_lat_va');
    const lonIdx    = headers.indexOf('dec_long_va');

    if (siteNoIdx === -1 || nameIdx === -1 || latIdx === -1 || lonIdx === -1) return [];

    return lines.slice(2)
        .map(line => {
            const cols = line.split('\t');
            return {
                code: cols[siteNoIdx]?.trim(),
                name: cols[nameIdx]?.trim(),
                lat:  parseFloat(cols[latIdx]),
                lon:  parseFloat(cols[lonIdx]),
            };
        })
        .filter(s => s.code && s.name && !isNaN(s.lat) && !isNaN(s.lon));
}
