// @vitest-environment jsdom
// Runs the browse map on a stand-in for Leaflet that only tracks bounds, zoom and events.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { loadPage, deferred, flush, makeLocalStorage } from './helpers.js';

const fetchSitesForState = vi.fn();
vi.mock('../src/api/usgs.js', () => ({ fetchSitesForState: (...args) => fetchSitesForState(...args) }));
vi.mock('../src/ui/browseMapConditions.js', () => ({ fetchStateConditions: async () => new Map() }));
let leaflet;
vi.mock('../src/ui/map.js', () => ({ loadLeaflet: () => leaflet }));

function fakeLeaflet() {
    const layer = () => {
        const items = new Set();
        const self  = {
            addTo: () => self, on: () => self, setStyle: () => self,
            addLayer: m => items.add(m), removeLayer: m => items.delete(m), hasLayer: m => items.has(m),
            getLayers: () => [...items],
        };
        return self;
    };
    const makeMap = () => {
        const handlers = {};
        let bounds, zoom;
        // Like Leaflet on a long jump: the view changes and moveend fires before returning
        const move = (b, z) => { bounds = b; zoom = z; handlers.moveend?.(); };
        return {
            on: (type, fn) => { handlers[type] = fn; },
            fitBounds: b => move(b, 5),
            setView: ({ lat, lng }, z) => move([[lat - 1, lng - 1], [lat + 1, lng + 1]], z),
            getBounds: () => ({
                getSouth: () => bounds[0][0], getWest: () => bounds[0][1],
                getNorth: () => bounds[1][0], getEast: () => bounds[1][1], contains: () => false,
            }),
            getZoom: () => zoom, getCenter: () => ({ lat: 0, lng: 0 }),
            addControl: c => c.onAdd(), addLayer() {}, removeLayer() {}, invalidateSize() {}, remove() {},
        };
    };
    const noop = () => {};
    return {
        map: makeMap, tileLayer: layer, layerGroup: layer, markerClusterGroup: layer, circleMarker: layer, rectangle: layer,
        latLngBounds: noop,
        Control: { extend: proto => function () { return proto; } },
        DomUtil: { create: (tag, cls) => Object.assign(document.createElement(tag), { className: cls }) },
        DomEvent: { disableClickPropagation: noop, disableScrollPropagation: noop },
    };
}

const status = () => document.getElementById('browseMapStatus').textContent;
let browseMap;
beforeEach(async () => {
    loadPage();
    vi.stubGlobal('localStorage', makeLocalStorage());
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('no outlines')));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    window.L = fakeLeaflet();
    leaflet  = Promise.resolve();
    fetchSitesForState.mockReset();
    fetchSitesForState.mockImplementation(async code => [{ code: `${code}1`, name: code, lat: 30, lon: -90 }]);
    vi.resetModules();
    browseMap = await import('../src/ui/browseMap.js');
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('zoomBrowseMapToState', () => {
    it('loads a distant state after another state', async () => {
        await browseMap.openBrowseMap(vi.fn());
        browseMap.zoomBrowseMapToState('FL');
        await flush();
        browseMap.zoomBrowseMapToState('TX');
        await flush();
        expect(fetchSitesForState.mock.calls.map(c => c[0])).toEqual(['FL', 'TX']);
        expect(status()).toContain('Showing 1 gages in Texas');
    });

    it('applies a state picked while the map library was loading', async () => {
        const loading = deferred();
        leaflet = loading.promise;
        const opened = browseMap.openBrowseMap(vi.fn());
        browseMap.zoomBrowseMapToState('TX');
        loading.resolve();
        await opened;
        await flush();
        expect(status()).toContain('Showing 1 gages in Texas');
    });
});
