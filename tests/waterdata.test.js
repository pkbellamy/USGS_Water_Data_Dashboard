import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { stubUsgs } from './helpers.js';
import { chunkIds } from '../src/api/waterdata.js';
import { fetchPercentiles } from '../src/api/percentiles.js';
import { fetchSeries } from '../src/api/series.js';

const LIMIT = 2048;   // USGS refuses longer queries with a 403
const LONG  = Array.from({ length: 230 }, (_, i) => `USGS-${280000080000000 + i}`);
const SHORT = Array.from({ length: 230 }, (_, i) => `USGS-0${2000000 + i}`);

beforeEach(() => vi.stubGlobal('fetch', vi.fn()));
afterEach(() => vi.unstubAllGlobals());

const longestQuery = () => Math.max(...fetch.mock.calls.map(([url]) => new URL(url).search.length));

describe('requests for many sites', () => {
    it.each([['long', LONG], ['short', SHORT], ['mixed', [...SHORT, ...LONG]]])('stay under the limit with %s IDs, and miss none', async (_, ids) => {
        const calls = stubUsgs({ normals: () => [], 'time-series-metadata': () => [] });
        await fetchPercentiles(new Map(ids.map(id => [id, ['s']])), { parameterCode: '00060', from: '12-27', to: '12-31' });
        await fetchSeries(ids);
        expect(longestQuery()).toBeLessThan(LIMIT);
        const asked = name => calls.filter(c => c.name === name).flatMap(c => c.query.getAll('monitoring_location_id').join().split(','));
        expect(asked('normals')).toEqual(ids);
        expect(asked('time-series-metadata')).toEqual(ids);
    });

    it('keep to the number per request, and none are sent for no sites', () => {
        expect(chunkIds(['a', 'b', 'c'], 2, 0)).toEqual([['a', 'b'], ['c']]);
        expect(chunkIds([], 2, 0)).toEqual([]);
    });
});
