// Lazy-loads Leaflet and manages the mini-map popover.

let _miniMap = null;
let _miniMapMarker = null;
let _closeHandler = null;
let _keyHandler = null;
let _leafletReady = null;

/**
 * Lazy-load Leaflet CSS + JS and Leaflet.markercluster from CDN.
 * Subsequent calls return the cached Promise.
 * After resolution: window.L and window.L.markerClusterGroup are available.
 */
export function loadLeaflet() {
    if (_leafletReady) return _leafletReady;
    _leafletReady = new Promise((resolve, reject) => {
        const tid = setTimeout(() => reject(new Error('Leaflet load timed out')), 15000);
        const done = () => { clearTimeout(tid); resolve(); };

        // All CSS can load in parallel (no execution dependency)
        [
            'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css',
            'https://cdn.jsdelivr.net/npm/leaflet.markercluster@1.5.3/dist/MarkerCluster.css',
            'https://cdn.jsdelivr.net/npm/leaflet.markercluster@1.5.3/dist/MarkerCluster.Default.css',
        ].forEach(href => {
            const link = document.createElement('link');
            link.rel = 'stylesheet';
            link.href = href;
            document.head.appendChild(link);
        });

        // Leaflet JS must load before markercluster JS
        const leaflet = document.createElement('script');
        leaflet.src = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js';
        leaflet.onload = () => {
            const cluster = document.createElement('script');
            cluster.src = 'https://cdn.jsdelivr.net/npm/leaflet.markercluster@1.5.3/dist/leaflet.markercluster.js';
            cluster.onload  = done;
            cluster.onerror = () => { clearTimeout(tid); reject(new Error('Failed to load Leaflet.markercluster')); };
            document.head.appendChild(cluster);
        };
        leaflet.onerror = () => { clearTimeout(tid); reject(new Error('Failed to load Leaflet')); };
        document.head.appendChild(leaflet);
    });
    return _leafletReady;
}

/** Close the mini-map popover and clean up event listeners. */
export function closeMiniMap() {
    const popover = document.getElementById('miniMapPopover');
    const toggle  = document.getElementById('miniMapToggle');
    if (!popover) return;

    popover.hidden = true;
    if (toggle) toggle.textContent = 'Show mini-map';

    if (_closeHandler) {
        document.removeEventListener('click', _closeHandler, true);
        _closeHandler = null;
    }
    if (_keyHandler) {
        document.removeEventListener('keydown', _keyHandler);
        _keyHandler = null;
    }
}

/** Reset map state when a new site is loaded (before re-injecting map HTML). */
export function resetMap() {
    closeMiniMap();
    _miniMap = null;
    _miniMapMarker = null;
}

/**
 * Open (or toggle) the mini-map popover at the given coordinates.
 * Loads Leaflet on first call; reuses existing map instance on subsequent calls.
 */
export async function openMiniMap(lat, lon) {
    const popover = document.getElementById('miniMapPopover');
    const toggle  = document.getElementById('miniMapToggle');

    // Toggle: close if already open
    if (popover && !popover.hidden) {
        closeMiniMap();
        return;
    }

    if (toggle) { toggle.textContent = 'Loading…'; toggle.disabled = true; }

    try {
        await loadLeaflet();
    } catch {
        if (toggle) {
            toggle.textContent = 'Show mini-map';
            toggle.disabled = false;
            toggle.insertAdjacentHTML('afterend',
                '<span class="map-link-err"> Map unavailable (offline?)</span>');
        }
        return;
    }

    if (toggle) { toggle.textContent = 'Hide mini-map'; toggle.disabled = false; }
    if (popover) popover.hidden = false;

    const L = window.L;
    if (!_miniMap) {
        _miniMap = L.map('miniMapContainer', {
            zoomControl: true,
            attributionControl: true,
            scrollWheelZoom: false,
        }).setView([lat, lon], 13);

        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
            maxZoom: 19,
            attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
        }).addTo(_miniMap);

        _miniMapMarker = L.marker([lat, lon]).addTo(_miniMap);
    } else {
        _miniMap.setView([lat, lon], 13);
        _miniMapMarker.setLatLng([lat, lon]);
    }

    _miniMap.invalidateSize();

    // Close on outside click
    _closeHandler = (e) => {
        if (popover && !popover.contains(e.target) && e.target !== toggle) closeMiniMap();
    };
    setTimeout(() => document.addEventListener('click', _closeHandler, true), 0);

    // Close on Escape
    _keyHandler = (e) => { if (e.key === 'Escape') closeMiniMap(); };
    document.addEventListener('keydown', _keyHandler);
}
