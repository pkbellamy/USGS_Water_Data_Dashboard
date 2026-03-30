// Browse-map overlay — national US view of all active stream gages.
// Gages load lazily as the user pans/zooms (viewport-triggered per state).
// Hovering a marker shows a popup with live current conditions and a
// "Load Full Data" button that closes the overlay and triggers a data load.

import { loadLeaflet } from './map.js';
import { escapeHtml, formatRelativeTime } from '../utils/format.js';
import { STATE_NAMES, getParamLabel, USGS_MISSING } from '../constants.js';
import { fetchSitesForState } from '../api/usgs.js';
import { parseRdbRows } from '../utils/parse.js';
import { classifyCondition, CONDITION_DISPLAY } from '../utils/stats.js';

// ── State bounding boxes [minLat, minLon, maxLat, maxLon] ────────────────────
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
const ALL_AREA_NAMES = { ...STATE_NAMES, ...EXTRA_NAMES };

// Minimum zoom level before gage loading begins.
const MIN_ZOOM_LOAD = 6;

// Inset maps (AK/HI/PR) are visible only at national scale — hidden once the
// user zooms in to state/regional level where gages start loading.
const INSET_MAX_ZOOM = 5;  // = MIN_ZOOM_LOAD - 1

// Default CONUS (contiguous US) bounds for initial map view
const CONUS_BOUNDS = [[24.5, -124.8], [49.4, -66.9]];

// IV data lookback window for browse-map condition fetches (ISO 8601 duration)
const BROWSE_MAP_PERIOD = 'PT3H';

// ── Condition color scheme (matches USGS National Water Dashboard) ────────────
// Each entry: { fill, border } CSS color strings for circleMarker styling.
const CONDITION_COLORS = {
    'much-above':  { fill: '#1460AA', border: '#0D3F75' },  // dark blue   > P90
    'above':       { fill: '#00B4D8', border: '#0077A8' },  // teal        P76–P90
    'normal':      { fill: '#00A800', border: '#007700' },  // green       P25–P75
    'below':       { fill: '#F4A100', border: '#B87800' },  // orange      P10–P24
    'much-below':  { fill: '#8B0000', border: '#5C0000' },  // dark red    < P10
    'not-flowing': { fill: '#B8860B', border: '#8B6508' },  // gold        value ≤ 0
    'not-ranked':  { fill: '#EEEEEE', border: '#888888' },  // white       no stats
    'no-data':     { fill: '#BBBBBB', border: '#888888' },  // gray        no IV data
};

// Labels for special conditions not covered by CONDITION_DISPLAY
const CONDITION_LABELS = {
    'not-flowing': 'Not flowing',
    'not-ranked':  'Not ranked',
    'no-data':     'Recent data unavailable',
};

// Short labels + percentile ranges used in the map legend
const CONDITION_LEGEND = [
    ['much-above',  'Much above normal',  '>P90'],
    ['above',       'Above normal',        'P76–P90'],
    ['normal',      'Normal',              'P25–P75'],
    ['below',       'Below normal',        'P10–P24'],
    ['much-below',  'Much below normal',   '<P10'],
    ['not-flowing', 'Not flowing',         ''],
    ['not-ranked',  'Not ranked',          ''],
    ['no-data',     'No recent data',      ''],
];

// ── State boundary layer styles ───────────────────────────────────────────────
const STATE_STYLE_DEFAULT  = { fillOpacity: 0,    weight: 0.8, color: '#aaaaaa', opacity: 0.4 };
const STATE_STYLE_HOVER    = { fillColor: '#2980b9', fillOpacity: 0.08, weight: 1.5, color: '#2980b9', opacity: 0.7 };
const STATE_STYLE_SELECTED = { fillColor: '#2980b9', fillOpacity: 0.06, weight: 2,   color: '#2980b9', opacity: 1, dashArray: '6, 5' };

// ── Module state ─────────────────────────────────────────────────────────────
let _map               = null;
let _clusterGroup      = null;  // L.markerClusterGroup — used only when clustering is on
let _plainLayer        = null;  // L.layerGroup — used when clustering is off (default)
let _isClustering      = false; // false = individual dots (default); true = opt-in clustering
let _loadHandler       = null;
let _onSelect          = null;
let _onMapStateSelect  = null;
let _stateHighlight    = null;
let _insetMaps         = [];
let _insetWrapper      = null;
let _onViewportSites   = null;
let _savedMapState     = null;
let _hoverTimer        = null;  // setTimeout ID for closing hover popup
let _activePopup       = null;  // currently open hover popup (shared instance)
let _stateGeoJson      = null;  // cached GeoJSON data — survives map close/reopen
let _stateGeoLayer     = null;  // Leaflet L.geoJSON layer — reset each close
let _selectedStateFeat = null;  // currently highlighted GeoJSON feature layer
let _stateSelectEl     = null;  // ref to the in-map state <select> element
let _stateFilter       = null;  // active state code filter, or null = show all
let _nameFilter        = '';    // active gage name/number query, or '' = no filter
let _nameFilterTimer       = null;  // debounce setTimeout ID for name filter input
let _viewportNotifyTimer   = null;  // debounce setTimeout ID for _notifyViewportSites
const _siteIndex     = new Map(); // siteCode → { name, lat, lon, condition, trend, value, unit, paramCode, dateTime, marker }
const _loadedStates  = new Set();
const _pendingStates = new Set();
const _stateLayerMap = new Map(); // stateCode → L.geoJSON feature layer (built once per open)

// ── Public API ────────────────────────────────────────────────────────────────

export function closeBrowseMap(saveState = false) {
    clearTimeout(_hoverTimer);
    _hoverTimer  = null;
    _activePopup = null;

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
        try {
            const s = { center: _map.getCenter(), zoom: _map.getZoom() };
            localStorage.setItem('usgs_map_state', JSON.stringify(s));
        } catch (_) { /* storage unavailable — ignore */ }
        _map.remove();
        _map = null;
    }
    _clusterGroup      = null;
    _plainLayer        = null;
    _isClustering      = false;
    _onSelect          = null;
    _onMapStateSelect  = null;
    _onViewportSites   = null;
    _stateHighlight    = null;
    _stateGeoLayer     = null;
    _selectedStateFeat = null;
    _stateSelectEl     = null;
    _stateFilter       = null;
    _nameFilter        = '';
    clearTimeout(_nameFilterTimer);
    _nameFilterTimer       = null;
    clearTimeout(_viewportNotifyTimer);
    _viewportNotifyTimer   = null;
    _stateLayerMap.clear();
    // _stateGeoJson intentionally not cleared — cache persists across reopens
    _siteIndex.clear();
    _loadedStates.clear();
    _pendingStates.clear();
}

export function clearSavedMapState() {
    _savedMapState = null;
    try { localStorage.removeItem('usgs_map_state'); } catch (_) { /* ignore */ }
}

export function zoomBrowseMapToState(stateCode) {
    if (!_map || !STATE_BOUNDS[stateCode]) return;
    const [s, w, n, e] = STATE_BOUNDS[stateCode];
    _map.fitBounds([[s, w], [n, e]], { padding: [20, 20] });
    _highlightState(stateCode);
    if (_stateSelectEl && _stateSelectEl.value !== stateCode) _stateSelectEl.value = stateCode;
    _applyStateFilter(stateCode);
}

/**
 * @param {Function}        onSelect
 * @param {Function}        [onMapStateSelect]
 * @param {Function}        [onViewportSites]
 * @param {{ lat: number, lon: number }|null} [initialCenter]
 */
export async function openBrowseMap(onSelect, onMapStateSelect = null, onViewportSites = null, initialCenter = null) {
    _onSelect         = onSelect;
    _onMapStateSelect = onMapStateSelect;
    _onViewportSites  = onViewportSites;

    const overlay   = document.getElementById('browseMapOverlay');
    const statusEl  = document.getElementById('browseMapStatus');
    const container = document.getElementById('browseMapContainer');

    statusEl.textContent = 'Loading map… — zoom in to a state to see stream gages';
    overlay.hidden = false;

    if (_loadHandler && container) {
        container.removeEventListener('click', _loadHandler);
        _loadHandler = null;
    }
    if (_map) { _map.remove(); _map = null; }
    _loadedStates.clear();
    _pendingStates.clear();

    _loadHandler = (e) => {
        const btn = e.target.closest('[data-load-site]');
        if (btn && _onSelect) {
            if (!btn.dataset.loadSite) return;
            const cb = _onSelect;
            closeBrowseMap(true);
            cb(btn.dataset.loadSite);
        }
    };
    container.addEventListener('click', _loadHandler);

    try {
        await loadLeaflet();
    } catch (err) {
        statusEl.textContent = `Could not load map library: ${err.message}`;
        return;
    }

    await _loadStateGeoJson();

    const L = window.L;
    _map = L.map('browseMapContainer', { zoomControl: true, attributionControl: true });

    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(_map);

    _plainLayer   = L.layerGroup();
    _clusterGroup = L.markerClusterGroup({ chunkedLoading: true });
    _isClustering = false;
    _map.addLayer(_plainLayer);   // default: individual markers, no clustering
    _addStateGeoLayer();          // state boundary polygons — added then sent to back

    // Restore previous position, or center on current gage, or show CONUS
    let _lsMapState = null;
    try {
        const raw = localStorage.getItem('usgs_map_state');
        if (raw) _lsMapState = JSON.parse(raw);
    } catch (_) { /* corrupt entry — ignore */ }

    if (_savedMapState) {
        _map.setView(_savedMapState.center, _savedMapState.zoom);
    } else if (
        typeof _lsMapState?.center?.lat === 'number' && isFinite(_lsMapState.center.lat) &&
        typeof _lsMapState?.center?.lng === 'number' && isFinite(_lsMapState.center.lng) &&
        typeof _lsMapState?.zoom        === 'number' && isFinite(_lsMapState.zoom)
    ) {
        _map.setView(_lsMapState.center, _lsMapState.zoom);
    } else if (initialCenter) {
        _map.setView([initialCenter.lat, initialCenter.lon], 10);
    } else {
        _map.fitBounds(CONUS_BOUNDS, { padding: [10, 10] });
    }
    _map.invalidateSize();

    _addSearchControl();
    _addStateControl();
    _addNameFilterControl();
    _addLegend();
    _createInsets();

    _updateInsetsVisibility();

    _map.on('moveend', _loadVisibleStates);
    _map.on('zoomend', _updateInsetsVisibility);
    _loadVisibleStates();
}

// ── Leaflet in-map controls ───────────────────────────────────────────────────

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
            btn.onclick     = () => _runSearch(input, btn);
            input.onkeydown = (e) => { if (e.key === 'Enter') _runSearch(input, btn); };
            return div;
        },
    });
    _map.addControl(new SearchControl());
}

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
            _stateSelectEl = sel;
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

function _addNameFilterControl() {
    const L = window.L;
    const NameFilterControl = L.Control.extend({
        options: { position: 'topright' },
        onAdd() {
            const div = L.DomUtil.create('div', 'bm-name-filter-control');
            div.innerHTML =
                `<input type="text" class="bm-name-filter-input"` +
                ` placeholder="Filter gages by name or #\u2026"` +
                ` autocomplete="off" spellcheck="false">` +
                `<button type="button" class="bm-name-filter-clear" hidden>\u00d7</button>`;
            L.DomEvent.disableClickPropagation(div);
            L.DomEvent.disableScrollPropagation(div);

            const input    = div.querySelector('.bm-name-filter-input');
            const clearBtn = div.querySelector('.bm-name-filter-clear');

            input.oninput = () => {
                clearBtn.hidden = !input.value;
                clearTimeout(_nameFilterTimer);
                _nameFilterTimer = setTimeout(() => {
                    _nameFilter = input.value.trim();
                    _syncMarkerVisibility();
                    _updateStatusBar();
                }, 250);
            };

            clearBtn.onclick = () => {
                input.value   = '';
                clearBtn.hidden = true;
                _nameFilter   = '';
                _syncMarkerVisibility();
                _updateStatusBar();
            };

            return div;
        },
    });
    _map.addControl(new NameFilterControl());
}

/** Streamflow-condition legend — bottom-right corner. */
function _addLegend() {
    const L = window.L;
    const LegendControl = L.Control.extend({
        options: { position: 'bottomright' },
        onAdd() {
            const div = L.DomUtil.create('div', 'bm-legend');
            L.DomEvent.disableClickPropagation(div);
            L.DomEvent.disableScrollPropagation(div);
            div.innerHTML =
                '<div class="bm-legend-title">Streamflow Condition</div>' +
                CONDITION_LEGEND.map(([key, label, range]) => {
                    const { fill, border } = CONDITION_COLORS[key];
                    return `<div class="bm-legend-row">` +
                        `<span class="bm-legend-dot" style="background:${fill};border-color:${border}"></span>` +
                        `<span class="bm-legend-label">${label}</span>` +
                        (range ? `<span class="bm-legend-range">${range}</span>` : '') +
                        `</div>`;
                }).join('') +
                '<div class="bm-legend-divider"></div>' +
                '<label class="bm-legend-toggle">' +
                '<input type="checkbox" id="bm-cluster-toggle"> Cluster markers' +
                '</label>' +
                '<div class="bm-legend-hint">Shift+drag to zoom to area</div>';
            div.querySelector('#bm-cluster-toggle')
               .addEventListener('change', e => _toggleClustering(e.target.checked));
            return div;
        },
    });
    _map.addControl(new LegendControl());
}

/** Switch between individual markers (default) and clustered markers (opt-in). */
function _toggleClustering(enable) {
    if (enable === _isClustering) return;
    _isClustering = enable;

    const from = enable ? _plainLayer   : _clusterGroup;
    const to   = enable ? _clusterGroup : _plainLayer;

    _map.removeLayer(from);
    _map.addLayer(to);

    for (const [code, entry] of _siteIndex) {
        if (!entry.marker) continue;
        from.removeLayer(entry.marker);
        if (_isVisible(code, entry)) to.addLayer(entry.marker);
    }
}

// ── State boundary GeoJSON layer ──────────────────────────────────────────────

/** Fetch and cache the US states GeoJSON from the static asset. Safe to call multiple times. */
async function _loadStateGeoJson() {
    if (_stateGeoJson) return;
    try {
        const resp = await fetch('/us-states.json');
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        _stateGeoJson = await resp.json();
    } catch (err) {
        console.warn('State boundary data unavailable:', err.message);
        _stateGeoJson = null;
    }
}

/** Return the two-letter state code from a GeoJSON feature, or null if unrecognised. */
function _getStateCode(feature) {
    const code = feature?.id;
    return (typeof code === 'string' && STATE_BOUNDS[code]) ? code : null;
}

/**
 * Add a GeoJSON state-boundary layer to _map with click + hover interaction.
 * Layer is sent to back so it renders behind gage markers.
 */
function _addStateGeoLayer() {
    if (!_stateGeoJson || !_map) return;
    const L = window.L;
    _stateGeoLayer = L.geoJSON(_stateGeoJson, {
        style: STATE_STYLE_DEFAULT,
        onEachFeature(feature, layer) {
            const sc = _getStateCode(feature);
            if (sc) _stateLayerMap.set(sc, layer);
            layer.on({
                mouseover(e) {
                    if (e.target !== _selectedStateFeat) e.target.setStyle(STATE_STYLE_HOVER);
                },
                mouseout(e) {
                    if (e.target !== _selectedStateFeat) e.target.setStyle(STATE_STYLE_DEFAULT);
                },
                click(e) {
                    const stateCode = _getStateCode(feature);
                    if (!stateCode) return;
                    L.DomEvent.stopPropagation(e);
                    _highlightState(stateCode);
                    const [s, w, n, east] = STATE_BOUNDS[stateCode];
                    _map.fitBounds([[s, w], [n, east]], { padding: [20, 20] });
                    if (_stateSelectEl) _stateSelectEl.value = stateCode;
                    _applyStateFilter(stateCode);
                    if (_onMapStateSelect) _onMapStateSelect(stateCode);
                },
            });
        },
    }).addTo(_map);
    _stateGeoLayer.bringToBack();
}

/**
 * Highlight the named state: style its GeoJSON polygon as selected, or fall back
 * to a dashed L.rectangle if the GeoJSON layer is unavailable.
 * Clears any previous polygon or rectangle highlight first.
 */
function _highlightState(stateCode) {
    if (_selectedStateFeat) {
        _selectedStateFeat.setStyle(STATE_STYLE_DEFAULT);
        _selectedStateFeat = null;
    }
    if (_stateHighlight) { _map.removeLayer(_stateHighlight); _stateHighlight = null; }

    if (_stateGeoLayer) {
        const layer = _stateLayerMap.get(stateCode);
        if (layer) {
            layer.setStyle(STATE_STYLE_SELECTED);
            _selectedStateFeat = layer;
        }
    } else if (_map && STATE_BOUNDS[stateCode]) {
        const [s, w, n, e] = STATE_BOUNDS[stateCode];
        _stateHighlight = window.L.rectangle([[s, w], [n, e]], {
            color: '#2980b9', weight: 2, fillOpacity: 0.06, dashArray: '6, 5',
        }).addTo(_map);
    }
}

function _updateInsetsVisibility() {
    if (!_insetWrapper || !_map) return;
    _insetWrapper.classList.toggle('bm-insets-hidden', _map.getZoom() > INSET_MAX_ZOOM);
}

// ── AK / HI / PR inset maps ───────────────────────────────────────────────────

function _createInsets() {
    const L = window.L;
    const container = document.getElementById('browseMapContainer');

    _insetWrapper = document.createElement('div');
    _insetWrapper.className = 'bm-inset-wrapper';
    container.appendChild(_insetWrapper);

    const defs = [
        { code: 'AK', label: 'Alaska'     },
        { code: 'HI', label: 'Hawaiʻi'    },
        { code: 'PR', label: 'Puerto Rico' },
    ];

    defs.forEach(({ code, label }) => {
        const insetDiv = document.createElement('div');
        insetDiv.className = 'bm-inset';

        const labelEl = document.createElement('div');
        labelEl.className = 'bm-inset-label';
        labelEl.textContent = label;
        insetDiv.appendChild(labelEl);

        const mapDiv = document.createElement('div');
        mapDiv.style.cssText = 'width:100%;height:100%;';
        insetDiv.appendChild(mapDiv);

        _insetWrapper.appendChild(insetDiv);

        insetDiv.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-load-site]');
            if (btn && _onSelect) {
                const cb = _onSelect;
                closeBrowseMap(true);
                cb(btn.dataset.loadSite);
            }
        });

        L.DomEvent.disableClickPropagation(insetDiv);
        L.DomEvent.disableScrollPropagation(insetDiv);

        const iMap = L.map(mapDiv, {
            zoomControl: false, attributionControl: false,
            dragging: false, scrollWheelZoom: false, doubleClickZoom: false,
            touchZoom: false, keyboard: false, boxZoom: false,
        });

        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(iMap);

        const iLayer = L.layerGroup();
        iMap.addLayer(iLayer);

        const [s, w, n, e] = STATE_BOUNDS[code];
        iMap.fitBounds([[s, w], [n, e]], { padding: [4, 4] });

        let active = true;
        _insetMaps.push({ map: iMap, code, deactivate: () => { active = false; } });

        // Load sites then async color them
        _fetchSitesWithCoords(code)
            .then(sites => {
                if (!active) return;
                _addSitesToCluster(sites, iLayer);
                return _fetchStateConditions(code, sites.map(s => s.code));
            })
            .then(condData => {
                if (!active || !condData) return;
                _applyConditionColors(condData);
            })
            .catch(() => {});
    });
}

// ── State dropdown ────────────────────────────────────────────────────────────

function _populateStateSelect(sel) {
    sel.innerHTML = '<option value="">— Zoom to State —</option>';
    const allNames = ALL_AREA_NAMES;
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

function _getVisibleStates() {
    if (!_map) return [];
    const b = _map.getBounds();
    const n = b.getNorth(), s = b.getSouth(), e = b.getEast(), w = b.getWest();
    return Object.keys(STATE_BOUNDS).filter(code => {
        const [minLat, minLon, maxLat, maxLon] = STATE_BOUNDS[code];
        return minLat < n && maxLat > s && minLon < e && maxLon > w;
    });
}

async function _loadVisibleStates() {
    const statusEl = document.getElementById('browseMapStatus');

    if (_map.getZoom() < MIN_ZOOM_LOAD) {
        if (statusEl) statusEl.textContent = 'Zoom in to a state to see stream gages.';
        return;
    }

    const toLoad = _getVisibleStates()
        .filter(c => !_loadedStates.has(c) && !_pendingStates.has(c))
        .filter(c => !_stateFilter || c === _stateFilter);
    if (toLoad.length === 0) {
        _scheduleNotifyViewport();
        return;
    }

    toLoad.forEach(c => _pendingStates.add(c));

    if (statusEl) {
        const loaded = _loadedStates.size;
        const total  = Object.keys(STATE_BOUNDS).length;
        statusEl.textContent = `Loading gages… (${loaded}/${total} areas loaded)`;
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
            toLoad.forEach(c => _pendingStates.delete(c));
        }
    });

    if (_map) _updateStatusBar();

    _scheduleNotifyViewport();

    // Kick off async color fetch for newly-loaded states (does not block marker display)
    results.forEach(r => {
        if (r.status !== 'fulfilled' || r.value.sites.length === 0) return;
        const { code, sites } = r.value;
        _fetchStateConditions(code, sites.map(s => s.code))
            .then(condData => _applyConditionColors(condData))
            .catch(() => {});
    });
}

// ── Marker filter (state + name) ──────────────────────────────────────────────

/** Returns true when lat/lon is within the active filter state, or when no state filter is set. */
function _inFilterState(lat, lon) {
    if (!_stateFilter) return true;
    const [s, w, n, e] = STATE_BOUNDS[_stateFilter];
    return lat >= s && lat <= n && lon >= w && lon <= e;
}

/** Returns true when entry name or site code matches the active name query, or when no query is set. */
function _matchesNameFilter(siteCode, entry) {
    if (!_nameFilter) return true;
    const q = _nameFilter.toLowerCase();
    return entry.name.toLowerCase().includes(q) || siteCode.includes(q);
}

/** Combined visibility predicate — a marker is shown only when it passes both filters. */
function _isVisible(siteCode, entry) {
    return _inFilterState(entry.lat, entry.lon) && _matchesNameFilter(siteCode, entry);
}

/** Re-evaluate every marker in _siteIndex against the current filters in one pass. */
function _syncMarkerVisibility() {
    const activeLayer = _isClustering ? _clusterGroup : _plainLayer;
    if (!activeLayer) return;
    for (const [code, entry] of _siteIndex) {
        if (!entry.marker) continue;
        const show    = _isVisible(code, entry);
        const inLayer = activeLayer.hasLayer(entry.marker);
        if ( show && !inLayer) activeLayer.addLayer(entry.marker);
        if (!show &&  inLayer) activeLayer.removeLayer(entry.marker);
    }
}

/** Update the status bar to reflect the current filter state. Single source of truth. */
function _updateStatusBar() {
    const statusEl = document.getElementById('browseMapStatus');
    if (!statusEl || !_map) return;

    const allNames = ALL_AREA_NAMES;

    if (!_stateFilter && !_nameFilter) {
        // No filters — standard gage count
        const activeLayer = _isClustering ? _clusterGroup : _plainLayer;
        const total       = activeLayer ? activeLayer.getLayers().length : 0;
        const areasLoaded = _loadedStates.size;
        const areasTotal  = Object.keys(STATE_BOUNDS).length;
        statusEl.textContent = areasLoaded < areasTotal
            ? `${total.toLocaleString()} gages loaded (${areasLoaded}/${areasTotal} areas) — pan or zoom to load more`
            : `${total.toLocaleString()} active gages — hover a marker for conditions`;
        return;
    }

    // Count markers: total in state (denominator) and matching both filters (numerator)
    let inState = 0, shown = 0;
    for (const [code, entry] of _siteIndex) {
        if (!entry.marker || !_inFilterState(entry.lat, entry.lon)) continue;
        inState++;
        if (_matchesNameFilter(code, entry)) shown++;
    }

    const stateName = _stateFilter ? (allNames[_stateFilter] || _stateFilter) : null;
    let text;
    if (_stateFilter && _nameFilter) {
        text = `Showing ${shown.toLocaleString()} of ${inState.toLocaleString()} gages in ${stateName} matching '${_nameFilter}'`;
    } else if (_stateFilter) {
        text = `Showing ${shown.toLocaleString()} gages in ${stateName}`;
    } else {
        const grandTotal = [..._siteIndex.values()].filter(e => e.marker).length;
        text = `Showing ${shown.toLocaleString()} of ${grandTotal.toLocaleString()} loaded gages matching '${_nameFilter}'`;
    }

    if (_stateFilter) {
        statusEl.innerHTML = `${escapeHtml(text)} <button class="bm-clear-filter-btn" type="button">\u2715 Clear filter</button>`;
        statusEl.querySelector('.bm-clear-filter-btn').addEventListener('click', _clearStateFilter);
    } else {
        statusEl.textContent = text;
    }
}

/** Show only markers within the selected state; suppress viewport mode. */
function _applyStateFilter(stateCode) {
    _stateFilter = stateCode;
    _syncMarkerVisibility();
    _updateStatusBar();
}

/** Clear state filter, restore markers that pass remaining filters, resume viewport mode. */
function _clearStateFilter() {
    _stateFilter = null;
    _syncMarkerVisibility();
    _updateStatusBar();
    _scheduleNotifyViewport();
}

/**
 * Debounced entry point for _notifyViewportSites.
 * Waits 75 ms after the last call before firing, so rapid moveend
 * events (e.g. fitBounds animations) coalesce into a single sort+filter pass.
 */
function _scheduleNotifyViewport() {
    clearTimeout(_viewportNotifyTimer);
    _viewportNotifyTimer = setTimeout(_notifyViewportSites, 75);
}

/**
 * Filter _siteIndex to sites within the current map bounds and fire
 * _onViewportSites(sites, totalCount). Results sorted by name, capped at 500.
 */
function _notifyViewportSites() {
    if (_stateFilter) return;
    if (!_onViewportSites || !_map) return;
    const b = _map.getBounds();
    const n = b.getNorth(), s = b.getSouth(), e = b.getEast(), w = b.getWest();
    const CAP = 500;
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

function _addSitesToCluster(sites, targetLayer = null) {
    const L = window.L;
    // null = main map; resolve to the currently active layer (plain or cluster)
    const isMain = targetLayer === null;
    const target = targetLayer ?? (_isClustering ? _clusterGroup : _plainLayer);

    sites.forEach(site => {
        // All sites (main + inset) go into _siteIndex for condition tracking
        if (!_siteIndex.has(site.code)) {
            _siteIndex.set(site.code, {
                name: site.name, lat: site.lat, lon: site.lon,
                condition: null, trend: null, value: null,
                unit: null, paramCode: null, dateTime: null, marker: null,
            });
        }
        const entry = _siteIndex.get(site.code);

        const col = CONDITION_COLORS['no-data'];
        const m = L.circleMarker([site.lat, site.lon], {
            radius: 6, fillColor: col.fill, color: col.border,
            weight: 1.5, opacity: 1, fillOpacity: 0.9,
        });
        entry.marker = m;
        // Immediately re-apply cached condition color if available from a prior load,
        // so markers appear colored on re-open before the fresh fetch completes.
        if (entry.condition) {
            const cached = CONDITION_COLORS[entry.condition] ?? CONDITION_COLORS['no-data'];
            m.setStyle({ fillColor: cached.fill, color: cached.border });
        }

        if (isMain) {
            // Main map: hover to open shared popup
            m.on('mouseover', () => {
                clearTimeout(_hoverTimer);
                _showSitePopup(site.code, m);
            });
            m.on('mouseout', () => {
                _hoverTimer = setTimeout(_closeHoverPopup, 300);
            });
        } else {
            // Inset maps: click to open popup (insets too small for reliable hover)
            m.bindPopup(() => {
                const e = _siteIndex.get(site.code);
                return e?.condition != null
                    ? _conditionsPopupHtml(site.code, e)
                    : _loadingPopupHtml(site);
            }, { minWidth: 210, maxWidth: 300 });
        }

        if (isMain) {
            if (_isVisible(site.code, entry)) target.addLayer(m);
        } else {
            target.addLayer(m);   // inset maps are never filtered
        }
    });
}

// ── Hover popup management ───────────────────────────────────────────────────

/**
 * Open (or update) the shared hover popup above the given marker.
 * Uses cached condition data from _siteIndex; shows loading state if not yet available.
 */
function _showSitePopup(siteCode, marker) {
    if (!_map) return;
    const entry = _siteIndex.get(siteCode);
    const html  = entry?.condition != null
        ? _conditionsPopupHtml(siteCode, entry)
        : _loadingPopupHtml({ code: siteCode, name: entry?.name ?? siteCode });

    const L = window.L;
    if (!_activePopup) {
        _activePopup = L.popup({
            autoClose: false, closeButton: false, closeOnClick: false,
            minWidth: 220, maxWidth: 310,
        });
    }
    _activePopup.setLatLng(marker.getLatLng()).setContent(html);
    if (!_activePopup.isOpen()) _activePopup.openOn(_map);
    else _activePopup.update();

    // Attach hover handlers to the popup wrapper element so the popup stays
    // open while the mouse moves from the marker to the popup content.
    requestAnimationFrame(() => {
        const el = _activePopup?.getElement();
        if (!el) return;
        el.onmouseenter = () => clearTimeout(_hoverTimer);
        el.onmouseleave = () => {
            _hoverTimer = setTimeout(_closeHoverPopup, 100);
        };
    });
}

function _closeHoverPopup() {
    if (_activePopup && _map) _map.closePopup(_activePopup);
    _activePopup = null;
}

// ── Popup HTML builders ───────────────────────────────────────────────────────

function _loadingPopupHtml(site) {
    return `<div class="bm-popup">
        <div class="bm-popup-name">${escapeHtml(site.name)}</div>
        <div class="bm-popup-code">USGS ${escapeHtml(site.code)}</div>
        <div class="bm-popup-body">
            <div class="bm-popup-loading">Loading conditions…</div>
        </div>
        <button class="bm-popup-load-btn" data-load-site="${escapeHtml(site.code)}">Load Full Data →</button>
    </div>`;
}

function _conditionsPopupHtml(siteCode, entry) {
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

// ── Data fetchers ─────────────────────────────────────────────────────────────

/**
 * Batch-fetch current discharge conditions + today's daily percentile stats
 * for all sites in a state. Returns a Map<siteCode, conditionData>.
 * Both fetches are fire-and-forget tolerant — errors produce 'no-data' entries.
 */
async function _fetchStateConditions(state, siteCodes) {
    const now = new Date();

    const ivBySite   = new Map();  // siteCode → { value, unit, dateTime, trend, paramCode }
    const statsBySite = new Map(); // siteCode → { P10, P25, P75, P90 } (discharge only)

    /** Parse a USGS IV JSON timeSeries array into ivBySite; discharge wins over gage height. */
    const _parseIV = (timeSeries, paramCode) => {
        for (const ts of timeSeries) {
            const code = ts.sourceInfo.siteCode[0].value;
            // Never overwrite confirmed discharge data with gage height
            if (paramCode === '00065' && ivBySite.has(code)) continue;
            const vals = ts.values[0]?.value ?? [];
            let latestGood = null, priorGood = null;
            for (let i = vals.length - 1; i >= 0; i--) {
                const v = vals[i];
                if (v.value !== null && parseFloat(v.value) !== USGS_MISSING) {
                    if (!latestGood) latestGood = v;
                    else            { priorGood = v; break; }
                }
            }
            if (!latestGood) continue;
            const latestVal = parseFloat(latestGood.value);
            let trend = 'steady';
            if (priorGood) {
                const delta = latestVal - parseFloat(priorGood.value);
                // Two-point delta (latest vs immediately prior reading) over the short BROWSE_MAP_PERIOD
                // window. Uses 2% relative / 0.05 absolute threshold — more sensitive than
                // the 5% / 10-point window in utils/stats.js, where a longer series is expected.
                const thresh = Math.max(Math.abs(latestVal) * 0.02, 0.05);
                if (delta > thresh)       trend = 'rising';
                else if (delta < -thresh) trend = 'falling';
            }
            ivBySite.set(code, {
                value: latestVal, unit: ts.variable.unit.unitCode,
                paramCode, dateTime: latestGood.dateTime, trend,
            });
        }
    };

    // 1a. State-wide discharge fetch (00060) — fast batch, covers most sites
    try {
        const url = `https://waterservices.usgs.gov/nwis/iv/?format=json` +
            `&stateCd=${encodeURIComponent(state)}&siteStatus=active` +
            `&siteTypeCd=ST,ST-CA,ST-DCH,ST-TS&period=${BROWSE_MAP_PERIOD}&parameterCd=00060`;
        const resp = await fetch(url);
        if (resp.ok) _parseIV((await resp.json()).value?.timeSeries ?? [], '00060');
    } catch (_) { /* markers stay no-data */ }

    // 1b. Per-site fallback for sites missed by the state-wide query, batched ≤100
    const BATCH = 100;
    const _fetchIVBatch = async (codes, paramCode) => {
        const promises = [];
        for (let i = 0; i < codes.length; i += BATCH) {
            const chunk = codes.slice(i, i + BATCH);
            promises.push(
                fetch(`https://waterservices.usgs.gov/nwis/iv/?format=json` +
                    `&sites=${chunk.join(',')}&period=${BROWSE_MAP_PERIOD}&parameterCd=${paramCode}`)
                    .then(r => r.ok ? r.json() : null)
                    .then(data => { if (data) _parseIV(data.value?.timeSeries ?? [], paramCode); })
                    .catch(() => { /* chunk failed; those sites stay no-data */ })
            );
        }
        await Promise.allSettled(promises);
    };

    const missing = siteCodes.filter(c => !ivBySite.has(c));
    if (missing.length > 0) {
        // First try discharge per-site — catches sites filtered out of the state-wide query
        await _fetchIVBatch(missing, '00060');
        // Then gage height for sites still without any data
        const noData = missing.filter(c => !ivBySite.has(c));
        if (noData.length > 0) await _fetchIVBatch(noData, '00065');
    }

    // 2. Daily percentile stats for discharge sites.
    //    Stats API: max 10 sites/request, no stateCd, no date params.
    //    Returns all 365 calendar-day rows; filter client-side to today's month/day.
    const month = now.getMonth() + 1;
    const day   = now.getDate();

    const _parseStats = (text) => {
        const rdb = parseRdbRows(text);
        if (!rdb) return;
        const { headers: h, rows } = rdb;
        const siteNoIdx = h.indexOf('site_no'),   monthIdx = h.indexOf('month_nu'),
              dayIdx  = h.indexOf('day_nu'),     p10i     = h.indexOf('p10_va'),
              p25i    = h.indexOf('p25_va'),     p75i     = h.indexOf('p75_va'),
              p90i    = h.indexOf('p90_va');
        if (siteNoIdx === -1 || monthIdx === -1 || dayIdx === -1 || p10i === -1) return;
        for (const cols of rows) {
            if (parseInt(cols[monthIdx], 10) !== month || parseInt(cols[dayIdx], 10) !== day) continue;
            const code = cols[siteNoIdx]?.trim();
            if (!code) continue;
            const p10 = parseFloat(cols[p10i]), p25 = parseFloat(cols[p25i]),
                  p75 = parseFloat(cols[p75i]), p90 = parseFloat(cols[p90i]);
            // p75 and p90 may be blank for sites with limited historical record;
            // require only p10 and p25. NaN values stored for p75/p90 are handled
            // safely — JS comparisons with NaN return false, so those thresholds
            // are skipped gracefully rather than misclassifying the site as not-ranked.
            if (!isNaN(p10) && !isNaN(p25))
                statsBySite.set(code, { P10: p10, P25: p25, P75: p75, P90: p90 });
        }
    };

    const STATS_BATCH = 10;
    const dischargeSites = [...ivBySite.entries()]
        .filter(([, v]) => v.paramCode === '00060')
        .map(([k]) => k);
    const statsChunks = [];
    for (let i = 0; i < dischargeSites.length; i += STATS_BATCH)
        statsChunks.push(dischargeSites.slice(i, i + STATS_BATCH));
    await Promise.allSettled(statsChunks.map(async chunk => {
        try {
            const url = `https://waterservices.usgs.gov/nwis/stat/?format=rdb` +
                `&sites=${chunk.join(',')}&statReportType=daily` +
                `&statTypeCd=P10,P25,P75,P90&parameterCd=00060`;
            const resp = await fetch(url);
            if (resp.ok) _parseStats(await resp.text());
        } catch (_) { /* chunk degrades to not-ranked */ }
    }));

    // 3. Merge IV + stats → condition classification
    const out = new Map();
    for (const code of siteCodes) {
        const iv    = ivBySite.get(code);
        // Stats are only available for discharge (00060); gage-height sites get not-ranked
        const stats = (iv?.paramCode === '00060') ? statsBySite.get(code) : undefined;
        if (!iv) { out.set(code, { condition: 'no-data' }); continue; }

        const condition = iv.value <= 0
            ? 'not-flowing'
            : (classifyCondition(iv.value, stats) ?? 'not-ranked');

        out.set(code, {
            condition, trend: iv.trend, value: iv.value,
            unit: iv.unit, paramCode: iv.paramCode, dateTime: iv.dateTime,
        });
    }
    return out;
}

/**
 * Write condition data from _fetchStateConditions into _siteIndex and
 * update each marker's fill/border color in place.
 */
function _applyConditionColors(condData) {
    for (const [code, data] of condData) {
        const entry = _siteIndex.get(code);
        if (!entry) continue;
        Object.assign(entry, data);
        if (entry.marker) {
            const col = CONDITION_COLORS[data.condition] ?? CONDITION_COLORS['no-data'];
            entry.marker.setStyle({ fillColor: col.fill, color: col.border });
        }
    }
}

async function _fetchSitesWithCoords(state) {
    const sites = await fetchSitesForState(state);
    return sites.filter(s => !isNaN(s.lat) && !isNaN(s.lon));
}

// ── Utility helpers ───────────────────────────────────────────────────────────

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

async function _runSearch(input, btn) {
    if (btn.disabled) return;
    const statusEl = document.getElementById('browseMapStatus');
    const query    = input.value.trim();
    if (!query || !_map) return;

    btn.disabled    = true;
    btn.textContent = 'Searching…';
    if (statusEl) statusEl.textContent = `Searching for "${query}"…`;

    try {
        const result = await _geocode(query);
        const bb = result.boundingbox;
        if (!Array.isArray(bb) || bb.length < 4) throw new Error('Geocoder returned unexpected result format');
        const [s, n, w, e] = bb.map(parseFloat);
        if ([s, n, w, e].some(v => !isFinite(v))) throw new Error('Geocoder returned invalid coordinates');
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
