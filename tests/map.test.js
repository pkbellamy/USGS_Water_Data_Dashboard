// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';

let map;
beforeEach(async () => {
    document.head.innerHTML = '';
    document.body.innerHTML = '<button id="miniMapToggle"></button><div id="miniMapPopover" hidden></div>';
    vi.resetModules();
    map = await import('../src/ui/map.js');
});

const scripts = () => [...document.head.querySelectorAll('script')];

describe('loadLeaflet', () => {
    it('tries again after a failed download', async () => {
        const first = map.loadLeaflet();
        scripts()[0].onerror();
        await expect(first).rejects.toThrow();
        expect(document.head.children).toHaveLength(0);

        const second = map.loadLeaflet();
        scripts()[0].onload();          // Leaflet itself, which then requests markercluster
        scripts()[1].onload();
        await expect(second).resolves.toBeUndefined();
        expect(document.head.querySelectorAll('link')).toHaveLength(3);
    });

    it('downloads once when it succeeds', async () => {
        const first = map.loadLeaflet();
        expect(map.loadLeaflet()).toBe(first);
        expect(scripts()).toHaveLength(1);
    });
});

describe('openMiniMap', () => {
    it('removes the map of the previous site', async () => {
        const remove = vi.fn();
        const chain  = { addTo: () => chain, setView: () => made };
        const made   = { ...chain, invalidateSize() {}, remove };
        window.L = { map: () => made, tileLayer: () => chain, marker: () => chain };
        const opened = map.openMiniMap(40, -80);
        scripts()[0].onload();
        scripts()[1].onload();
        await opened;
        map.resetMap();
        expect(remove).toHaveBeenCalledTimes(1);
    });

    it('shows one error message however often it fails', async () => {
        for (let i = 0; i < 2; i++) {
            const opened = map.openMiniMap(40, -80);
            scripts()[0].onerror();
            await opened;
        }
        expect(document.querySelectorAll('.map-link-err')).toHaveLength(1);
    });
});
