// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { loadPage } from './helpers.js';

vi.mock('../src/ui/map.js', () => ({ openMiniMap: vi.fn(), closeMiniMap: vi.fn(), resetMap: vi.fn() }));

import { displayStatistics } from '../src/ui/stats.js';
import { CONDITION_DISPLAY } from '../src/utils/stats.js';
import * as constants from '../src/constants.js';

const pct = new Map([['06-15', { P10: 10, P25: 25, P75: 75, P90: 90, min: 1, max: 100 }]]);
const at  = value => [0, 1].map(i => ({ date: new Date(2024, 5, 15, 12, i), value, qualifiers: [] }));

describe('condition colors in the statistics panel', () => {
    beforeEach(loadPage);

    it.each([
        ['high', 150], ['much-above', 95], ['above', 80], ['normal', 50],
        ['below', 15], ['much-below', 5], ['low', 0.5],
    ])('%s uses the map color', (key, value) => {
        displayStatistics(at(value), '00060', pct);
        const box = document.querySelector('.stat-condition');
        expect(box.textContent).toBe(CONDITION_DISPLAY[key].label);
        expect(box.innerHTML).toContain(`background:${constants.CONDITION_COLORS[key].fill}`);
    });
});
