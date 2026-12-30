// Browse-map overlay — national US view of all active stream gages.
// Gages load lazily as the user pans/zooms (viewport-triggered per state).
// Hovering a marker shows a popup with live current conditions and a
// "Load Full Data" button that closes the overlay and triggers a data load.

import { loadLeaflet } from './map.js';
import { escapeHtml } from '../utils/format.js';
import { STATE_NAMES, CONDITION_COLORS } from '../constants.js';
import { fetchSitesForState } from '../api/usgs.js';
import { fetchStateConditions, rateGages } from '../api/conditions.js';
import { buildLoadingPopup, buildConditionsPopup, runSearch } from './browseMapPopup.js';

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

// Minimum zoom level before gage loading begins.
const MIN_ZOOM_LOAD = 6;

// Default CONUS (contiguous US) bounds for initial map view
const CONUS_BOUNDS = [[24.5, -124.8], [49.4, -66.9]];

// Short labels + percentile ranges used in the map legend
const CONDITION_LEGEND = [
    ['high',        'High (record for day)', '>max'],
    ['much-above',  'Much above normal',  '>P90'],
    ['above',       'Above normal',        'P76–P90'],
    ['normal',      'Normal',              'P25–P75'],
    ['below',       'Below normal',        'P10–P24'],
    ['much-below',  'Much below normal',   '<P10'],
    ['low',         'Low (record for day)', '<min'],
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
let _openId            = 0;     // changes when the map opens or closes; answers to older requests are ignored
let _clusterGroup      = null;  // L.markerClusterGroup — used only when clustering is on
let _plainLayer        = null;  // L.layerGroup — used when clustering is off (default)
let _isClustering      = false; // false = individual dots (default); true = opt-in clustering
let _loadHandler       = null;
let _onSelect          = null;
let _onMapStateSelect  = null;
let _stateHighlight    = null;
let _resizeObserver    = null;  // tells Leaflet when the sidebar changes the size of the map
let _insetMaps         = [];
let _insetWrapper      = null;
let _onViewportSites   = null;
let _savedMapState     = null;  // { center, zoom } when the map last closed, until Browse Map starts afresh
let _hoverTimer        = null;  // setTimeout ID for closing hover popup
let _activePopup       = null;  // currently open hover popup (shared instance)
let _popupSite         = null;  // site code that popup shows
let _stateGeoJson      = null;  // cached GeoJSON data — survives map close/reopen
let _stateGeoLayer     = null;  // Leaflet L.geoJSON layer — reset each close
let _selectedStateFeat = null;  // currently highlighted GeoJSON feature layer
let _stateSelectEl     = null;  // ref to the in-map state <select> element
let _stateFilter       = null;  // active state code filter, or null = show all
let _stateOnOpen       = null;  // state picked while the map library was still loading
let _nameFilter        = '';    // active gage name/number query, or '' = no filter
let _nameFilterTimer       = null;  // debounce setTimeout ID for name filter input
let _viewportNotifyTimer   = null;  // debounce setTimeout ID for _notifyViewportSites
let _ratingTimer           = null;  // debounce setTimeout ID for _rateVisibleGages
const _siteIndex     = new Map(); // siteCode → { id, name, lat, lon, zone, state, marker, condition, …reading } (see api/conditions.js)
const _loadedStates  = new Set(); // states whose gages are on the map
const _pendingStates = new Set();
const _failedStates  = new Set(); // states whose gage list could not be loaded
const _conditionStates  = new Set(); // states whose conditions are loaded or loading
const _failedConditions = new Set(); // states whose conditions could not be loaded
const _ratingInFlight   = new Set(); // siteCodes whose percentiles are being fetched
const _stateLayerMap = new Map(); // stateCode → L.geoJSON feature layer (built once per open)

// ── Public API ────────────────────────────────────────────────────────────────

export function closeBrowseMap() {
    _openId++;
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
    _resizeObserver?.disconnect();
    _insetMaps.forEach(({ map }) => { map.remove(); });
    _insetMaps    = [];
    _insetWrapper?.remove();
    _insetWrapper = null;
    if (_map) {
        _savedMapState = { center: _map.getCenter(), zoom: _map.getZoom() };
        try {
            localStorage.setItem('usgs_map_state', JSON.stringify(_savedMapState));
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
    _stateOnOpen       = null;
    _nameFilter        = '';
    clearTimeout(_nameFilterTimer);
    _nameFilterTimer       = null;
    clearTimeout(_viewportNotifyTimer);
    _viewportNotifyTimer   = null;
    clearTimeout(_ratingTimer);
    _ratingTimer           = null;
    _stateLayerMap.clear();
    // _stateGeoJson intentionally not cleared — cache persists across reopens
    _clearLoadState();
}

/** Forget every gage and every request made for them. */
function _clearLoadState() {
    for (const collection of [_siteIndex, _loadedStates, _pendingStates, _failedStates,
        _conditionStates, _failedConditions, _ratingInFlight]) collection.clear();
}

/** True if the map has closed at a position that openBrowseMap can return to. */
export function hasSavedMapState() { return _savedMapState !== null; }

export function clearSavedMapState() {
    _savedMapState = null;
    try { localStorage.removeItem('usgs_map_state'); } catch (_) { /* ignore */ }
}

export function zoomBrowseMapToState(stateCode) {
    if (!STATE_BOUNDS[stateCode]) return;
    if (!_map) {
        if (!document.getElementById('browseMapOverlay').hidden) _stateOnOpen = stateCode;
        return;
    }
    // Filter first: a long jump ends inside fitBounds, and what loads then depends on the filter
    _applyStateFilter(stateCode);
    const [s, w, n, e] = STATE_BOUNDS[stateCode];
    _map.fitBounds([[s, w], [n, e]], { padding: [20, 20] });
    _highlightState(stateCode);
    if (_stateSelectEl && _stateSelectEl.value !== stateCode) _stateSelectEl.value = stateCode;
    _loadVisibleStates();
}

/** Zoom to a state because of a click on the map, and select it in the sidebar too. */
function _pickState(stateCode) {
    zoomBrowseMapToState(stateCode);
    _onMapStateSelect?.(stateCode);
}

function _centerOnGage({ lat, lon }) { _map.setView([lat, lon], 10); }

/**
 * Set the initial map view: the position of the last visit, or else the lower 48 states.
 * The given gage comes first if that position would not show it.
 */
function _restoreMapPosition(initialCenter) {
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
        _centerOnGage(initialCenter);
    } else {
        _map.fitBounds(CONUS_BOUNDS, { padding: [10, 10] });
    }
    if (initialCenter && (_map.getZoom() < MIN_ZOOM_LOAD ||
        !_map.getBounds().contains([initialCenter.lat, initialCenter.lon]))) _centerOnGage(initialCenter);
    _map.invalidateSize();
}

/** Add tile layer, plain/cluster layer groups, and state GeoJSON polygons to the map. */
function _setupMapLayers() {
    const L = window.L;
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(_map);

    _plainLayer   = L.layerGroup();
    _clusterGroup = L.markerClusterGroup({ chunkedLoading: true });
    _isClustering = false;
    _map.addLayer(_plainLayer);   // default: individual markers, no clustering
    _addStateGeoLayer();          // state boundary polygons — added then sent to back
}

/** Add all custom controls (search, state zoom, name filter, legend, insets). */
function _addMapControls() {
    _addSearchControl();
    _addStateControl();
    _addNameFilterControl();
    _addLegend();
    _updateInsetsVisibility();  // creates insets lazily if viewport contains CONUS
}

/**
 * @param {Function}        onSelect
 * @param {Function}        [onMapStateSelect]
 * @param {Function}        [onViewportSites]
 * @param {{ lat: number, lon: number }|null} [initialCenter] — a gage that must be in view
 */
export async function openBrowseMap(onSelect, onMapStateSelect = null, onViewportSites = null, initialCenter = null) {
    const openId      = ++_openId;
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
    _clearLoadState();
    _stateFilter = null;
    _stateOnOpen = null;
    _nameFilter  = '';

    _loadHandler = (e) => {
        const btn = e.target.closest('[data-load-site]');
        if (btn && _onSelect) {
            if (!btn.dataset.loadSite) return;
            const cb = _onSelect;
            closeBrowseMap();
            cb(btn.dataset.loadSite);
        }
    };
    container.addEventListener('click', _loadHandler);

    try {
        await loadLeaflet();
    } catch (err) {
        if (openId !== _openId) return;
        statusEl.textContent = `Could not load the map: ${err.message}. Check your connection, then click Browse Map to try again.`;
        return;
    }

    await _loadStateGeoJson();
    if (openId !== _openId) return;   // closed or opened again meanwhile

    _map = window.L.map('browseMapContainer', { zoomControl: true, attributionControl: true });

    _setupMapLayers();
    _restoreMapPosition(initialCenter);
    _addMapControls();

    _map.on('moveend', _loadVisibleStates);
    _map.on('zoomend', _updateInsetsVisibility);
    _resizeObserver?.disconnect();
    _resizeObserver = new ResizeObserver(() => _map?.invalidateSize({ debounceMoveend: true }));
    _resizeObserver.observe(container);
    if (_stateOnOpen) zoomBrowseMapToState(_stateOnOpen);
    else _loadVisibleStates();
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
            const openId = _openId;
            const search = () => runSearch(input, btn, _showPlace, () => openId === _openId);
            btn.onclick     = search;
            input.onkeydown = (e) => { if (e.key === 'Enter') search(); };
            return div;
        },
    });
    _map.addControl(new SearchControl());
}

/** Move to a search result. A state filter would hide the gages there. */
function _showPlace(bounds) {
    if (_stateFilter) _resetStateFilter();
    _map.fitBounds(bounds, { maxZoom: 12, padding: [16, 16] });   // moveend then loads the gages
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
                _pickState(code);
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
                    _setNameFilter(input.value.trim());
                }, 250);
            };

            clearBtn.onclick = () => {
                input.value   = '';
                clearBtn.hidden = true;
                clearTimeout(_nameFilterTimer);
                _setNameFilter('');
            };

            return div;
        },
    });
    _map.addControl(new NameFilterControl());
}

function _setNameFilter(query) {
    _nameFilter = query;
    _syncMarkerVisibility();
    _updateStatusBar();
    if (_loadedStates.size) _scheduleNotifyViewport();
}

/** Streamflow-condition legend — bottom-right corner. Starts folded on narrow maps, which it would cover. */
function _addLegend() {
    const L = window.L;
    const LegendControl = L.Control.extend({
        options: { position: 'bottomright' },
        onAdd() {
            const div = L.DomUtil.create('details', 'bm-legend');
            div.open  = document.getElementById('browseMapContainer').clientWidth >= 600;
            L.DomEvent.disableClickPropagation(div);
            L.DomEvent.disableScrollPropagation(div);
            div.innerHTML =
                '<summary class="bm-legend-title">Streamflow Condition</summary>' +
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
        const resp = await fetch(import.meta.env.BASE_URL + 'us-states.json');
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
                    _pickState(stateCode);
                },
            });
        },
    }).addTo(_map);
    _stateGeoLayer.bringToBack();
}

function _clearHighlight() {
    _selectedStateFeat?.setStyle(STATE_STYLE_DEFAULT);
    _selectedStateFeat = null;
    if (_stateHighlight) _map.removeLayer(_stateHighlight);
    _stateHighlight = null;
}

/**
 * Highlight the named state: style its GeoJSON polygon as selected, or fall back
 * to a dashed L.rectangle if the GeoJSON layer is unavailable.
 * Clears any previous polygon or rectangle highlight first.
 */
function _highlightState(stateCode) {
    _clearHighlight();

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
    if (!_map) return;
    const conus = window.L.latLngBounds(CONUS_BOUNDS);
    const shouldShow = _map.getBounds().contains(conus) && !_stateFilter;
    if (shouldShow && !_insetWrapper) _createInsets();
    _insetWrapper?.classList.toggle('bm-insets-hidden', !shouldShow);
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
        labelEl.addEventListener('click', (e) => {
            e.stopPropagation();
            _pickState(code);
        });
        insetDiv.appendChild(labelEl);

        const mapDiv = document.createElement('div');
        mapDiv.style.cssText = 'width:100%;height:100%;';
        insetDiv.appendChild(mapDiv);

        _insetWrapper.appendChild(insetDiv);

        insetDiv.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-load-site]');
            if (btn && _onSelect) {
                const cb = _onSelect;
                closeBrowseMap();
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

        const [s, w, n, e] = STATE_BOUNDS[code];
        iMap.fitBounds([[s, w], [n, e]], { padding: [4, 4] });

        if (_stateGeoJson) {
            L.geoJSON(_stateGeoJson, {
                style: STATE_STYLE_DEFAULT,
                filter: feature => _getStateCode(feature) === code,
                onEachFeature(_, layer) {
                    layer.on({
                        mouseover(e) { e.target.setStyle(STATE_STYLE_HOVER); },
                        mouseout(e)  { e.target.setStyle(STATE_STYLE_DEFAULT); },
                    });
                },
            }).addTo(iMap).bringToBack();
        }

        iMap.on('click', () => _pickState(code));

        _insetMaps.push({ map: iMap, code });
    });
}

// ── State dropdown ────────────────────────────────────────────────────────────

function _populateStateSelect(sel) {
    sel.innerHTML = '<option value="">— Zoom to State —</option>';
    Object.keys(STATE_BOUNDS)
        .sort((a, b) => STATE_NAMES[a].localeCompare(STATE_NAMES[b]))
        .forEach(code => {
            const opt = document.createElement('option');
            opt.value       = code;
            opt.textContent = `${STATE_NAMES[code]} (${code})`;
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
    if (!_map) return;   // the event after a resize comes late, maybe after the map closed
    const statusEl = document.getElementById('browseMapStatus');

    if (_map.getZoom() < MIN_ZOOM_LOAD && !_stateFilter) {
        if (_loadedStates.size) {   // gages loaded earlier are still on the map
            _updateStatusBar();
            _scheduleNotifyViewport();
        } else if (statusEl) {
            statusEl.textContent = 'Zoom in to a state to see stream gages.';
        }
        return;
    }

    const inView = _stateFilter ? [_stateFilter] : _getVisibleStates();
    inView.filter(c => _loadedStates.has(c)).forEach(_loadConditions);   // only those that failed before
    _scheduleRating();

    const toLoad = inView.filter(c => !_loadedStates.has(c) && !_pendingStates.has(c));
    if (toLoad.length === 0) {
        if (_pendingStates.size === 0) _updateStatusBar();
        _scheduleNotifyViewport();
        return;
    }

    const openId = _openId;
    toLoad.forEach(c => _pendingStates.add(c));

    if (statusEl) {
        const loaded = _loadedStates.size;
        const total  = Object.keys(STATE_BOUNDS).length;
        statusEl.textContent = `Loading gages… (${loaded}/${total} areas loaded)`;
    }

    // Handle each state independently: markers for a fast state appear as soon as
    // its own request returns, instead of waiting for the slowest state in view.
    // A failed state only clears its own pending flag, so it retries on the next pan/zoom.
    await Promise.allSettled(toLoad.map(async code => {
        let sites;
        try {
            sites = await _fetchSitesWithCoords(code);
        } catch (_) {
            if (openId !== _openId) return;
            _pendingStates.delete(code);
            _failedStates.add(code);
            _updateStatusBar();
            return;
        }
        if (openId !== _openId) return;    // the map was closed, and maybe opened again, meanwhile
        _pendingStates.delete(code);
        _failedStates.delete(code);
        _loadedStates.add(code);
        if (sites.length > 0) _addSitesToCluster(sites, null, code);
        _updateStatusBar();
        _scheduleNotifyViewport();

        // Colors load async per state and never block marker display
        _loadConditions(code);
    }));
}

/**
 * Load current conditions for a state whose gages are on the map. Does nothing if they are
 * loaded or loading. After a failure the next pan or zoom calls this again.
 */
async function _loadConditions(state) {
    if (_conditionStates.has(state)) return;
    _conditionStates.add(state);
    const openId = _openId;
    const sites = [..._siteIndex].filter(([, e]) => e.state === state)
        .map(([code, { id, zone }]) => ({ code, id, zone }));
    try {
        const conditions = sites.length > 0 ? await fetchStateConditions(state, sites) : new Map();
        if (openId !== _openId) return;
        _applyConditions(conditions);
        _failedConditions.delete(state);
    } catch (error) {
        if (openId !== _openId) return;
        console.warn(`Conditions for ${state} unavailable:`, error.message);
        _applyConditions(new Map(sites.map(s => [s.code, { condition: 'load-failed' }])));
        _conditionStates.delete(state);
        _failedConditions.add(state);
    }
    _updateStatusBar();
    _scheduleRating();
}

function _scheduleRating() {
    clearTimeout(_ratingTimer);
    _ratingTimer = setTimeout(_rateVisibleGages, 300);
}

/** Get ratings for the gages in view that the daily percentile file does not cover. */
async function _rateVisibleGages() {
    if (!_map) return;
    const openId = _openId;
    const b = _map.getBounds();
    const n = b.getNorth(), s = b.getSouth(), e = b.getEast(), w = b.getWest();
    const byState = new Map();
    for (const [code, entry] of _siteIndex) {
        if (entry.condition !== 'rating' && entry.condition !== 'rating-failed') continue;
        if (_ratingInFlight.has(code) || !_inFilterState(entry)) continue;
        if (entry.lat < s || entry.lat > n || entry.lon < w || entry.lon > e) continue;
        if (!byState.has(entry.state)) byState.set(entry.state, []);
        byState.get(entry.state).push({ ...entry, code });
    }

    await Promise.all([...byState].map(async ([state, gages]) => {
        gages.forEach(g => _ratingInFlight.add(g.code));
        const all = condition => new Map(gages.map(g => [g.code, { condition }]));
        _applyConditions(all('rating'));
        try {
            const ratings = await rateGages(state, gages);
            if (openId !== _openId) return;
            _applyConditions(new Map([...ratings].map(([code, condition]) => [code, { condition }])));
        } catch (error) {
            if (openId !== _openId) return;
            console.warn(`Percentiles for ${state} unavailable:`, error.message);
            _applyConditions(all('rating-failed'));
        } finally {
            if (openId === _openId) gages.forEach(g => _ratingInFlight.delete(g.code));
        }
    }));
}

// ── Marker filter (state + name) ──────────────────────────────────────────────

/** Returns true when the entry belongs to the active filter state, or when no state filter is set. */
function _inFilterState(entry) {
    if (!_stateFilter) return true;
    if (entry.state) return entry.state === _stateFilter;
    // Fallback: bounding box check for entries without a stored state code
    const [s, w, n, e] = STATE_BOUNDS[_stateFilter];
    return entry.lat >= s && entry.lat <= n && entry.lon >= w && entry.lon <= e;
}

/** Returns true when entry name or site code matches the active name query, or when no query is set. */
function _matchesNameFilter(siteCode, entry) {
    if (!_nameFilter) return true;
    const q = _nameFilter.toLowerCase();
    return entry.name.toLowerCase().includes(q) || siteCode.includes(q);
}

/** Combined visibility predicate — a marker is shown only when it passes both filters. */
function _isVisible(siteCode, entry) {
    return _inFilterState(entry) && _matchesNameFilter(siteCode, entry);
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

/** What could not be loaded, for the end of the status bar; '' if nothing failed. */
function _failureText() {
    const parts = [];
    if (_failedStates.size)     parts.push(`gages for ${[..._failedStates].join(', ')}`);
    if (_failedConditions.size) parts.push(`current conditions for ${[..._failedConditions].join(', ')}`);
    return parts.length ? ` · Couldn't load ${parts.join(' or ')} — pan or zoom to retry` : '';
}

/** Update the status bar to reflect the current filter state. Single source of truth. */
function _updateStatusBar() {
    const statusEl = document.getElementById('browseMapStatus');
    if (!statusEl || !_map) return;

    if (!_stateFilter && !_nameFilter) {
        // No filters — standard gage count
        const activeLayer = _isClustering ? _clusterGroup : _plainLayer;
        const total       = activeLayer ? activeLayer.getLayers().length : 0;
        const areasLoaded = _loadedStates.size;
        const areasTotal  = Object.keys(STATE_BOUNDS).length;
        statusEl.textContent = (areasLoaded < areasTotal
            ? `${total.toLocaleString()} gages loaded (${areasLoaded}/${areasTotal} areas) — ${_map.getZoom() < MIN_ZOOM_LOAD ? 'zoom in' : 'pan or zoom'} to load more`
            : `${total.toLocaleString()} active gages — hover a marker for conditions`) + _failureText();
        return;
    }

    // Count markers: total in state (denominator) and matching both filters (numerator)
    let inState = 0, shown = 0;
    for (const [code, entry] of _siteIndex) {
        if (!entry.marker || !_inFilterState(entry)) continue;
        inState++;
        if (_matchesNameFilter(code, entry)) shown++;
    }

    const stateName = _stateFilter ? (STATE_NAMES[_stateFilter] || _stateFilter) : null;
    let text;
    if (_stateFilter && _nameFilter) {
        text = `Showing ${shown.toLocaleString()} of ${inState.toLocaleString()} gages in ${stateName} matching '${_nameFilter}'`;
    } else if (_stateFilter) {
        text = `Showing ${shown.toLocaleString()} gages in ${stateName}`;
    } else {
        const grandTotal = [..._siteIndex.values()].filter(e => e.marker).length;
        text = `Showing ${shown.toLocaleString()} of ${grandTotal.toLocaleString()} loaded gages matching '${_nameFilter}'`;
    }

    text += _failureText();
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
    _updateInsetsVisibility();
}

/** Drop the state filter, and with it the choice in the dropdown and the outline. */
function _resetStateFilter() {
    _stateFilter = null;
    if (_stateSelectEl) _stateSelectEl.value = '';
    _clearHighlight();
    _syncMarkerVisibility();
    _updateStatusBar();
    _updateInsetsVisibility();
    _scheduleNotifyViewport();
}

/** Resume viewport mode, including the neighbors that were not loaded because of the filter. */
function _clearStateFilter() {
    _resetStateFilter();
    _loadVisibleStates();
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
 * Filter _siteIndex to sites on show within the current map bounds and fire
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
        if (site.lat >= s && site.lat <= n && site.lon >= w && site.lon <= e && _isVisible(code, site)) {
            visible.push({ code, name: site.name });
        }
    }
    visible.sort((a, b) => a.name.localeCompare(b.name));
    _onViewportSites(visible.slice(0, CAP), visible.length);
}

// ── Marker management ─────────────────────────────────────────────────────────

function _addSitesToCluster(sites, targetLayer = null, stateCode = null) {
    const L = window.L;
    // null = main map; resolve to the currently active layer (plain or cluster)
    const isMain = targetLayer === null;
    const target = targetLayer ?? (_isClustering ? _clusterGroup : _plainLayer);

    sites.forEach(site => {
        // All sites (main + inset) go into _siteIndex for condition tracking
        if (!_siteIndex.has(site.code)) {
            _siteIndex.set(site.code, {
                id: site.id, name: site.name, lat: site.lat, lon: site.lon, zone: site.zone,
                state: stateCode, condition: null, marker: null,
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
            // Main map: hover to open shared popup; click to load site directly
            m.on('mouseover', () => {
                clearTimeout(_hoverTimer);
                _showSitePopup(site.code, m);
            });
            m.on('mouseout', () => {
                _hoverTimer = setTimeout(_closeHoverPopup, 300);
            });
            m.on('click', () => {
                if (!_onSelect) return;
                const cb = _onSelect;
                closeBrowseMap();
                cb(site.code);
            });
        } else {
            // Inset maps: click to open popup (insets too small for reliable hover)
            m.bindPopup(() => {
                const e = _siteIndex.get(site.code);
                return e?.condition != null
                    ? buildConditionsPopup(site.code, e)
                    : buildLoadingPopup(site);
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

function _popupHtml(siteCode) {
    const entry = _siteIndex.get(siteCode);
    return entry?.condition != null
        ? buildConditionsPopup(siteCode, entry)
        : buildLoadingPopup({ code: siteCode, name: entry?.name ?? siteCode });
}

/**
 * Open (or update) the shared hover popup above the given marker.
 * Uses cached condition data from _siteIndex; shows loading state if not yet available.
 */
function _showSitePopup(siteCode, marker) {
    if (!_map) return;
    _popupSite = siteCode;

    const L = window.L;
    if (!_activePopup) {
        _activePopup = L.popup({
            autoClose: false, closeButton: false, closeOnClick: false,
            minWidth: 220, maxWidth: 310,
        });
    }
    _activePopup.setLatLng(marker.getLatLng()).setContent(_popupHtml(siteCode));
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

// ── Data fetchers ─────────────────────────────────────────────────────────────

/**
 * Write condition data (siteCode → fields) into _siteIndex, and update each marker's
 * fill/border color and an open popup in place.
 */
function _applyConditions(condData) {
    for (const [code, data] of condData) {
        const entry = _siteIndex.get(code);
        if (!entry) continue;
        Object.assign(entry, data);
        if (entry.marker) {
            const col = CONDITION_COLORS[data.condition] ?? CONDITION_COLORS['no-data'];
            entry.marker.setStyle({ fillColor: col.fill, color: col.border });
        }
    }
    if (_activePopup && condData.has(_popupSite)) _activePopup.setContent(_popupHtml(_popupSite));
}

async function _fetchSitesWithCoords(state) {
    const sites = await fetchSitesForState(state);
    return sites.filter(s => Number.isFinite(s.lat) && Number.isFinite(s.lon));   // NaN is null once cached
}

