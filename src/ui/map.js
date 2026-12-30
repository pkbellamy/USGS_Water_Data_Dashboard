// Lazy-loads Leaflet and manages the mini-map popover.

let _miniMap = null;
let _miniMapMarker = null;
let _closeHandler = null;
let _keyHandler = null;
let _leafletReady = null;

/**
 * Lazy-load Leaflet CSS + JS and Leaflet.markercluster from CDN.
 * Subsequent calls return the cached Promise. After a failure the next call tries again.
 * After resolution: window.L and window.L.markerClusterGroup are available.
 */
export function loadLeaflet() {
    if (_leafletReady) return _leafletReady;
    _leafletReady = new Promise((resolve, reject) => {
        const added = [];
        const add   = el => { added.push(el); document.head.appendChild(el); };
        const tid   = setTimeout(() => fail('the map library took too long to load'), 15000);
        const done  = () => { clearTimeout(tid); resolve(); };
        // Remove every tag, so a late download cannot interfere with the next attempt
        const fail  = reason => {
            clearTimeout(tid);
            added.forEach(el => { el.onload = el.onerror = null; el.remove(); });
            _leafletReady = null;
            reject(new Error(reason));
        };

        // All CSS can load in parallel (no execution dependency)
        const CSS_RESOURCES = [
            { href: 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css',
              integrity: 'sha384-sHL9NAb7lN7rfvG5lfHpm643Xkcjzp4jFvuavGOndn6pjVqS6ny56CAt3nsEVT4H' },
            { href: 'https://cdn.jsdelivr.net/npm/leaflet.markercluster@1.5.3/dist/MarkerCluster.css',
              integrity: 'sha384-pmjIAcz2bAn0xukfxADbZIb3t8oRT9Sv0rvO+BR5Csr6Dhqq+nZs59P0pPKQJkEV' },
            { href: 'https://cdn.jsdelivr.net/npm/leaflet.markercluster@1.5.3/dist/MarkerCluster.Default.css',
              integrity: 'sha384-wgw+aLYNQ7dlhK47ZPK7FRACiq7ROZwgFNg0m04avm4CaXS+Z9Y7nMu8yNjBKYC+' },
        ];
        CSS_RESOURCES.forEach(({ href, integrity }) => {
            const link = document.createElement('link');
            link.rel         = 'stylesheet';
            link.href        = href;
            link.integrity   = integrity;
            link.crossOrigin = 'anonymous';
            add(link);
        });

        // Leaflet JS must load before markercluster JS
        const leaflet         = document.createElement('script');
        leaflet.src           = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js';
        leaflet.integrity     = 'sha384-cxOPjt7s7Iz04uaHJceBmS+qpjv2JkIHNVcuOrM+YHwZOmJGBXI00mdUXEq65HTH';
        leaflet.crossOrigin   = 'anonymous';
        leaflet.onload = () => {
            const cluster         = document.createElement('script');
            cluster.src           = 'https://cdn.jsdelivr.net/npm/leaflet.markercluster@1.5.3/dist/leaflet.markercluster.js';
            cluster.integrity     = 'sha384-eXVCORTRlv4FUUgS/xmOyr66XBVraen8ATNLMESp92FKXLAMiKkerixTiBvXriZr';
            cluster.crossOrigin   = 'anonymous';
            cluster.onload  = done;
            cluster.onerror = () => fail('the marker library did not load');
            add(cluster);
        };
        leaflet.onerror = () => fail('the map library did not load');
        add(leaflet);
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
    _miniMap?.remove();   // also takes its listeners off the window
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

    document.querySelector('.map-link-err')?.remove();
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
