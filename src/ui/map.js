// Manages the mini-map popover.

import L from './leaflet.js';

let _miniMap = null;
let _miniMapMarker = null;
let _closeHandler = null;
let _keyHandler = null;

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
 * Reuses the existing map instance on subsequent calls.
 */
export function openMiniMap(lat, lon) {
    const popover = document.getElementById('miniMapPopover');
    const toggle  = document.getElementById('miniMapToggle');

    // Toggle: close if already open
    if (popover && !popover.hidden) {
        closeMiniMap();
        return;
    }

    if (toggle) toggle.textContent = 'Hide mini-map';
    if (popover) popover.hidden = false;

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
