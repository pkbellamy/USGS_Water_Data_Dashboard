// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { buildConditionsPopup, buildLoadingPopup, runSearch } from '../src/ui/browseMapPopup.js';

const cache = new Map();
vi.mock('../src/api/cache.js', () => ({
    readCache: async key => cache.get(key) ?? null, writeCache: async (key, value) => { cache.set(key, value); },
}));

const entry = extra => ({
    name: 'Test Creek', paramCode: '00060', value: 12.345, date: new Date('2026-07-01T06:05:00Z'), trend: 'rising',
    condition: 'normal', zone: { iana: 'America/Chicago', label: null }, ...extra,
});
const show = html => {
    document.body.innerHTML = html;
    return document.querySelector('.bm-popup-body').textContent;
};

describe('map popups', () => {
    it('give the value, the time at the gage, the condition and the trend', () => {
        const text = show(buildConditionsPopup('01', entry()));
        for (const part of ['12.35 ft³/s', '01:05 CDT', 'Near normal', 'Rising']) expect(text).toContain(part);
    });

    it.each([
        [{ condition: 'not-flowing', value: 0 }, 'Not flowing'],
        [{ condition: 'not-flowing', value: -3 }, 'Flowing in reverse'],
        [{ condition: 'rating' }, 'Comparing with past years'],
        [{ condition: 'rating-failed' }, 'Could not compare with past years'],
        [{ condition: 'no-data' }, 'Recent data unavailable'],
        [{ condition: 'load-failed' }, 'Could not load current data'],
    ])('for %o say "%s"', (extra, text) => {
        expect(show(buildConditionsPopup('01', entry(extra)))).toContain(text);
    });

    it('show names as text, not markup', () => {
        for (const html of [buildConditionsPopup('01', entry({ name: '<img src=x>' })), buildLoadingPopup({ code: '01', name: '<img src=x>' })]) {
            show(html);
            expect(document.querySelector('img')).toBeNull();
        }
    });
});

describe('the place search', () => {
    const answer = results => ({ ok: true, json: async () => results });
    const search = async query => {
        const showPlace = vi.fn();
        await runSearch({ value: query }, document.createElement('button'), showPlace, () => true);
        return { showPlace, status: document.getElementById('browseMapStatus').textContent };
    };
    beforeEach(() => {
        cache.clear();
        document.body.innerHTML = '<div id="browseMapStatus"></div>';
        vi.stubGlobal('fetch', vi.fn());
    });
    afterEach(() => vi.unstubAllGlobals());

    it('asks once for the same place', async () => {
        fetch.mockResolvedValue(answer([{ display_name: 'Dover, Delaware', boundingbox: ['39.1', '39.2', '-75.6', '-75.5'] }]));
        for (const query of ['Dover, DE', ' dover, de ']) {
            const { showPlace, status } = await search(query);
            expect(showPlace).toHaveBeenCalledWith([[39.1, -75.6], [39.2, -75.5]]);
            expect(status).toBe('Showing: Dover, Delaware');
        }
        expect(fetch).toHaveBeenCalledTimes(1);
    });

    it.each([
        ['no result', [], 'No results found'],
        ['an unusable result', [{ display_name: 'x', boundingbox: ['a', 'b', 'c', 'd'] }], 'invalid coordinates'],
    ])('reports %s and does not keep it', async (_, results, message) => {
        fetch.mockResolvedValue(answer(results));
        const { showPlace, status } = await search('Dover');
        expect(showPlace).not.toHaveBeenCalled();
        expect(status).toContain(message);
        expect(cache.size).toBe(0);
    });
});
