// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { openMiniMap, resetMap } from '../src/ui/map.js';

const { made, L } = vi.hoisted(() => {
    const chain = { addTo: () => chain, setView: () => made };
    const made  = { ...chain, invalidateSize() {}, remove: vi.fn() };
    return { made, L: { map: vi.fn(() => made), tileLayer: () => chain, marker: () => chain } };
});
vi.mock('../src/ui/leaflet.js', () => ({ default: L }));

beforeEach(() => {
    document.body.innerHTML = '<button id="miniMapToggle"></button><div id="miniMapPopover" hidden></div>';
});

describe('the mini-map', () => {
    it('opens and closes with the same button', () => {
        const popover = document.getElementById('miniMapPopover');
        const toggle  = document.getElementById('miniMapToggle');
        openMiniMap(40, -80);
        expect([popover.hidden, toggle.textContent]).toEqual([false, 'Hide mini-map']);
        openMiniMap(40, -80);
        expect([popover.hidden, toggle.textContent]).toEqual([true, 'Show mini-map']);
        resetMap();
    });

    it('of the previous site is removed', () => {
        made.remove.mockClear();
        openMiniMap(40, -80);
        resetMap();
        expect(made.remove).toHaveBeenCalledTimes(1);
    });
});
