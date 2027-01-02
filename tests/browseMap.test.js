// @vitest-environment jsdom
// Runs the browse map on a stand-in for Leaflet that only tracks bounds, zoom and events.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { loadPage, deferred, flush, makeLocalStorage } from './helpers.js';

const fetchSitesForState = vi.fn();
vi.mock('../src/api/usgs.js', () => ({ fetchSitesForState: (...args) => fetchSitesForState(...args) }));
const fetchStateConditions = vi.fn(), rateGages = vi.fn();
vi.mock('../src/api/conditions.js', () => ({
    fetchStateConditions: (...args) => fetchStateConditions(...args),
    rateGages: (...args) => rateGages(...args),
}));
let L, map, markers, popup;   // the last ones made
vi.mock('../src/ui/leaflet.js', () => ({ get default() { return L; } }));

function fakeLeaflet() {
    const layer = () => {
        const items = new Set(), handlers = {};
        const self  = {
            addTo: () => self, setStyle: () => self, getLatLng: () => null,
            on: (type, fn) => { handlers[type] = fn; return self; }, fire: type => handlers[type](),
            addLayer: m => items.add(m), removeLayer: m => items.delete(m), hasLayer: m => items.has(m),
            getLayers: () => [...items],
        };
        return self;
    };
    const makeMap = () => {
        const handlers = {};
        const controls = [], zoomBox = document.createElement('div');
        document.getElementById('browseMapContainer').append(zoomBox);
        controls.push(zoomBox);
        let bounds, zoom;
        // Like Leaflet on a long jump: the view changes and moveend fires before returning
        const move = (b, z) => { bounds = b; zoom = z; handlers.moveend?.(); };
        return {
            on: (type, fn) => { handlers[type] = fn; },
            fitBounds: b => move(b, 5),
            setView: (at, z) => { const { lat, lng } = Array.isArray(at) ? { lat: at[0], lng: at[1] } : at; move([[lat - 1, lng - 1], [lat + 1, lng + 1]], z); },
            getBounds: () => ({
                getSouth: () => bounds[0][0], getWest: () => bounds[0][1],
                getNorth: () => bounds[1][0], getEast: () => bounds[1][1],
                contains: other => [other].flat(typeof other[0] === 'number' ? 0 : 1).every(([lat, lon]) =>
                    lat >= bounds[0][0] && lat <= bounds[1][0] && lon >= bounds[0][1] && lon <= bounds[1][1]),
            }),
            getZoom: () => zoom,
            zoomControl: { getContainer: () => zoomBox },
            getCenter: () => ({ lat: (bounds[0][0] + bounds[1][0]) / 2, lng: (bounds[0][1] + bounds[1][1]) / 2 }),
            addControl(c) { const el = c.onAdd(); controls.push(el); document.getElementById('browseMapContainer').append(el); },
            addLayer() {}, removeLayer() {}, invalidateSize() {},
            remove: () => controls.forEach(el => el.remove()),
        };
    };
    const makePopup = () => {
        const self = { setLatLng: () => self, setContent: html => { self.html = html; return self; }, isOpen: () => true, update() {}, getElement: () => null };
        popup = self;
        return self;
    };
    const noop = () => {};
    return {
        map: id => { const made = makeMap(); if (id === 'browseMapContainer') map = made; return made; }, tileLayer: layer, layerGroup: () => (markers = layer()), markerClusterGroup: layer,
        circleMarker: layer, rectangle: layer, popup: makePopup, latLngBounds: b => b,
        Control: { extend: proto => function () { return proto; } },
        DomUtil: { create: (tag, cls) => Object.assign(document.createElement(tag), { className: cls }) },
        DomEvent: { disableClickPropagation: noop, disableScrollPropagation: noop },
    };
}

const later  = ms => new Promise(r => setTimeout(r, ms));
const $      = selector => document.querySelector(selector);
const status = () => document.getElementById('browseMapStatus').textContent;
let browseMap;
beforeEach(async () => {
    loadPage();
    vi.stubGlobal('localStorage', makeLocalStorage());
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('no outlines')));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    L = fakeLeaflet();
    fetchSitesForState.mockReset();
    fetchSitesForState.mockImplementation(async code => [{ id: `USGS-${code}1`, code: `${code}1`, name: code, lat: 30, lon: -90 }]);
    fetchStateConditions.mockReset().mockResolvedValue(new Map());
    rateGages.mockReset();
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

    it('applies a state picked while the state outlines were loading', async () => {
        const loading = deferred();
        fetch.mockReturnValue(loading.promise);
        const opened = browseMap.openBrowseMap(vi.fn());
        browseMap.zoomBrowseMapToState('TX');
        loading.resolve({ ok: false });
        await opened;
        await flush();
        expect(status()).toContain('Showing 1 gages in Texas');
    });
});

describe('when requests fail', () => {
    const settle = async () => { await flush(); await flush(); };
    beforeEach(() => fetchSitesForState.mockImplementation(async code => {
        if (code === 'FL') throw new Error('HTTP 500');
        return [{ id: 'USGS-1', code: '1', name: code, lat: 30, lon: -90 }];
    }));

    it('keeps reporting a failed gage list after another state loads, until it succeeds', async () => {
        await browseMap.openBrowseMap(vi.fn());
        browseMap.zoomBrowseMapToState('FL');
        await settle();
        browseMap.zoomBrowseMapToState('TX');
        await settle();
        expect(status()).toContain("Couldn't load gages for FL");

        fetchSitesForState.mockResolvedValue([{ id: 'USGS-2', code: '2', name: 'x', lat: 28, lon: -82 }]);
        browseMap.zoomBrowseMapToState('FL');
        await settle();
        expect(status()).not.toContain("Couldn't load");
    });

    it('asks for conditions again on the next move, and only then', async () => {
        fetchStateConditions.mockRejectedValueOnce(new Error('HTTP 500'));
        await browseMap.openBrowseMap(vi.fn());
        browseMap.zoomBrowseMapToState('TX');
        await settle();
        expect(status()).toContain("Couldn't load current conditions for TX");
        expect(fetchStateConditions).toHaveBeenCalledTimes(1);

        browseMap.zoomBrowseMapToState('TX');
        await settle();
        expect(status()).not.toContain("Couldn't load");
        browseMap.zoomBrowseMapToState('TX');
        await settle();
        expect(fetchStateConditions).toHaveBeenCalledTimes(2);
    });
});

describe('gages the daily file does not cover', () => {
    const at = (code, lat) => ({ id: `USGS-${code}`, code, name: code, lat, lon: -99 });
    beforeEach(() => {
        fetchSitesForState.mockResolvedValue([at('1', 30), at('2', 60)]);   // the second is outside Texas
        fetchStateConditions.mockResolvedValue(new Map([['1', { condition: 'rating' }], ['2', { condition: 'rating' }]]));
    });

    it('are rated once they are in view, and again after a failure', async () => {
        rateGages.mockRejectedValueOnce(new Error('HTTP 500')).mockResolvedValue(new Map([['1', 'normal']]));
        await browseMap.openBrowseMap(vi.fn());
        browseMap.zoomBrowseMapToState('TX');
        await later(350);
        expect(rateGages.mock.calls.map(([state, gages]) => [state, gages.map(g => g.code)])).toEqual([['TX', ['1']]]);
        await later(350);
        expect(rateGages).toHaveBeenCalledTimes(1);   // no retry until the map moves

        browseMap.zoomBrowseMapToState('TX');
        await later(350);
        browseMap.zoomBrowseMapToState('TX');
        await later(350);
        expect(rateGages).toHaveBeenCalledTimes(2);
    });
});

describe('answers that arrive after the map closed', () => {
    it('are not added to the map that was opened next', async () => {
        const slow = deferred();
        fetchSitesForState.mockReturnValueOnce(slow.promise);
        await browseMap.openBrowseMap(vi.fn());
        browseMap.zoomBrowseMapToState('TX');
        browseMap.closeBrowseMap();
        await browseMap.openBrowseMap(vi.fn());
        browseMap.zoomBrowseMapToState('TX');
        slow.resolve([{ id: 'USGS-9', code: '9', name: 'late', lat: 30, lon: -99 }]);
        await flush();
        expect(markers.getLayers()).toHaveLength(1);
        expect(status()).toContain('Showing 1 gages in Texas');
    });

    it('do not build a map that was closed while the state outlines loaded', async () => {
        const loading = deferred();
        fetch.mockReturnValue(loading.promise);
        map = null;
        const opened = browseMap.openBrowseMap(vi.fn());
        browseMap.closeBrowseMap();
        loading.resolve({ ok: false });
        await opened;
        expect(map).toBeNull();
        expect(browseMap.hasSavedMapState()).toBe(false);
    });

    it('build one map when it was opened twice', async () => {
        const made = vi.spyOn(L, 'map');
        await Promise.all([browseMap.openBrowseMap(vi.fn()), browseMap.openBrowseMap(vi.fn())]);
        expect(made.mock.calls.filter(([id]) => id === 'browseMapContainer')).toHaveLength(1);
    });
});

describe('the state filter', () => {
    const at = (code, lat, lon) => ({ id: `USGS-${code}`, code, name: code, lat, lon });
    beforeEach(() => browseMap.openBrowseMap(vi.fn()));

    it('resets the dropdown and loads the neighbors when cleared', async () => {
        browseMap.zoomBrowseMapToState('DE');
        await flush();
        map.setView({ lat: 39, lng: -75.5 }, 8);
        expect(fetchSitesForState).toHaveBeenCalledTimes(1);
        $('.bm-clear-filter-btn').click();
        await flush();
        expect($('.bm-state-select').value).toBe('');
        expect(fetchSitesForState.mock.calls.map(c => c[0])).toContain('NJ');
    });

    it('is cleared by a search, which would otherwise find an empty map', async () => {
        browseMap.zoomBrowseMapToState('OH');
        await flush();
        vi.stubGlobal('fetch', vi.fn(async () => Response.json([{ display_name: 'Dallas', boundingbox: ['32', '33', '-97', '-96'] }])));
        vi.spyOn(map, 'fitBounds').mockImplementation(() => map.setView({ lat: 32.5, lng: -96.5 }, 10));
        $('.bm-search-input').value = 'Dallas';
        $('.bm-search-btn').click();
        await flush();
        await flush();
        expect($('.bm-state-select').value).toBe('');
        expect(fetchSitesForState.mock.calls.map(c => c[0])).toEqual(['OH', 'TX']);
    });

    it('stays when the search finds nothing', async () => {
        browseMap.zoomBrowseMapToState('OH');
        await flush();
        vi.stubGlobal('fetch', vi.fn(async () => Response.json([])));
        $('.bm-search-input').value = 'Nowhere';
        $('.bm-search-btn').click();
        await flush();
        await flush();
        expect(status()).toContain('No results found');
        expect($('.bm-state-select').value).toBe('OH');
    });

    it('does not say to zoom in while gages are on the map', async () => {
        fetchSitesForState.mockResolvedValue([at('1', 39, -75.5)]);
        browseMap.zoomBrowseMapToState('DE');
        await flush();
        map.setView({ lat: 39, lng: -75.5 }, 4);
        $('.bm-clear-filter-btn').click();
        expect(status()).toMatch(/^1 gages loaded .* zoom in to load more/);
    });
});

describe('the home button', () => {
    it('shows the full map again, without the state filter, and keeps the gages', async () => {
        await browseMap.openBrowseMap(vi.fn());
        const start = map.getCenter();
        browseMap.zoomBrowseMapToState('TX');
        await flush();
        expect(map.getCenter()).not.toEqual(start);
        $('.bm-home-btn').click();
        await flush();
        expect(map.getCenter()).toEqual(start);
        expect($('.bm-state-select').value).toBe('');
        expect(status()).toMatch(/^1 gages loaded/);
        expect(fetchSitesForState).toHaveBeenCalledTimes(1);
    });
});

describe('the map and the sidebar', () => {
    it('hears about a click on an inset', async () => {
        const onState = vi.fn();
        await browseMap.openBrowseMap(vi.fn(), onState);
        const label = [...document.querySelectorAll('.bm-inset-label')].find(l => l.textContent === 'Puerto Rico');
        label.click();
        expect(onState).toHaveBeenCalledWith('PR');
    });

    it('lists only the gages that match the name filter', async () => {
        const onViewport = vi.fn();
        fetchSitesForState.mockImplementation(async code => (code === 'TX'
            ? [{ id: 'a', code: '1', name: 'Green River', lat: 30, lon: -99 }, { id: 'b', code: '2', name: 'Red River', lat: 30, lon: -99 }] : []));
        await browseMap.openBrowseMap(vi.fn(), null, onViewport);
        map.setView({ lat: 30, lng: -99 }, 8);
        await later(100);
        expect(onViewport.mock.lastCall[1]).toBe(2);
        $('.bm-name-filter-input').value = 'green';
        $('.bm-name-filter-input').oninput();
        await later(400);
        expect(onViewport.mock.lastCall).toEqual([[{ code: '1', name: 'Green River' }], 1]);
    });

    it('fills an open popup once the readings arrive', async () => {
        const slow = deferred();
        fetchStateConditions.mockReturnValue(slow.promise);
        await browseMap.openBrowseMap(vi.fn());
        browseMap.zoomBrowseMapToState('TX');
        await flush();
        markers.getLayers()[0].fire('mouseover');
        expect(popup.html).toContain('Loading conditions');
        slow.resolve(new Map([['TX1', { condition: 'normal', paramCode: '00060', value: 7 }]]));
        await flush();
        expect(popup.html).toContain('7 ft³/s');
    });
});

describe('opening the map again', () => {
    const center = () => map.getCenter();
    beforeEach(async () => {
        await browseMap.openBrowseMap(vi.fn());
        map.setView({ lat: 31, lng: -99 }, 8);
        browseMap.closeBrowseMap();
    });

    it('returns to where it was closed', async () => {
        await browseMap.openBrowseMap(vi.fn());
        expect(center()).toEqual({ lat: 31, lng: -99 });
    });

    it('keeps that position if it shows the loaded gage, and otherwise goes to the gage', async () => {
        await browseMap.openBrowseMap(vi.fn(), null, null, { lat: 31.5, lon: -99.5 });
        expect(center()).toEqual({ lat: 31, lng: -99 });
        browseMap.closeBrowseMap();
        await browseMap.openBrowseMap(vi.fn(), null, null, { lat: 45, lon: -69 });
        expect(center()).toEqual({ lat: 45, lng: -69 });
    });
});
