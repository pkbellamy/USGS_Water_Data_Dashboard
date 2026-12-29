import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { feature, stubUsgs } from './helpers.js';

let api;
beforeEach(async () => { vi.resetModules(); api = await import('../src/api/conditions.js'); });
afterEach(() => vi.unstubAllGlobals());

const CENTRAL = { iana: 'Etc/GMT+6', label: 'CST' };
const site    = code => ({ id: `USGS-${code}`, code, zone: CENTRAL });
const reading = (code, value, minute = 0, { param = '00060', sensor = `${code}-${param}` } = {}) => feature({
    monitoring_location_id: `USGS-${code}`, parameter_code: param, time_series_id: sensor,
    time: `2026-12-29T04:${String(minute).padStart(2, '0')}:00Z`, value: value === null ? null : String(value) });   // still 12-28 in CST
const days = { '12-28': [10, 20, 30, 40, 5, 50, 60] };   // P10, P25, P75, P90, min, max, years
const file = extra => ({ generated: new Date().toISOString(), gages: [], sensors: {}, days: ['12-28'], percentiles: {}, ...extra });

describe('fetchStateConditions', () => {
    const load = async (codes, readings, daily) => {
        const calls  = stubUsgs({ continuous: () => readings, ...(daily && { daily: () => daily }), 'time-series-metadata': () => [] });
        return { calls, result: await api.fetchStateConditions('TX', codes.map(site)) };
    };

    it('rates each gage by the day at the gage, with one request', async () => {
        const values = { a: 60, b: 45, c: 35, d: 25, e: 15, f: 7, g: 1, h: 0, i: -5 };
        const codes  = Object.keys(values);
        const { calls, result } = await load(codes, codes.map(c => reading(c, values[c])),
            file({ percentiles: Object.fromEntries(codes.map(c => [`USGS-${c}`, [[null, days]]])) }));
        expect(codes.map(c => result.get(c).condition)).toEqual(
            ['high', 'much-above', 'above', 'normal', 'below', 'much-below', 'low', 'not-flowing', 'not-flowing']);
        expect(calls.map(c => c.name)).toEqual(['daily', 'continuous']);
        expect(calls[1].query.get('state_code')).toBe('48');
    });

    it('takes the latest reading, skips missing ones, and compares it with the one before', async () => {
        const { result } = await load(['a', 'b', 'c'], [
            reading('a', null, 30), reading('a', 20, 15), reading('a', 10, 0),
            reading('b', 10, 15), reading('b', 20, 0),
            reading('c', 100, 15), reading('c', 99, 0),
        ], file());
        expect(['a', 'b', 'c'].map(c => [result.get(c).value, result.get(c).trend]))
            .toEqual([[20, 'rising'], [10, 'falling'], [100, 'steady']]);
    });

    it('shows gage height, unrated, where there is no streamflow', async () => {
        const { result } = await load(['a'], [reading('a', -1, 0, { param: '00065' })], file());
        expect(result.get('a')).toMatchObject({ paramCode: '00065', value: -1, condition: 'not-ranked' });
    });

    it('marks gages without readings, and those that still need percentiles', async () => {
        const { result } = await load(['a', 'b', 'c'], [reading('a', 25), reading('b', 0)]);
        expect(['a', 'b', 'c'].map(c => result.get(c).condition)).toEqual(['rating', 'not-flowing', 'no-data']);
    });

    it('asks for percentiles of a day the file does not cover', async () => {
        const { result } = await load(['a'], [reading('a', 25)], file({ days: ['12-29'] }));
        expect(result.get('a').condition).toBe('rating');
    });

    it('shows and rates the best sensor that is reporting', async () => {
        const { calls, result } = await load(['a'], [reading('a', 25, 0, { sensor: 's1' }), reading('a', 45, 0, { sensor: 's2' })],
            file({ sensors: { 'USGS-a': { '00060': ['offline', 's2', 's1'] } },
                percentiles: { 'USGS-a': [['s1', { '12-28': [1, 2, 3, 4] }], ['s2', days]] } }));
        expect(result.get('a')).toMatchObject({ sensorId: 's2', value: 45, condition: 'much-above' });
        expect(calls.some(c => c.name === 'time-series-metadata')).toBe(false);
    });

    it('rejects if the readings cannot be loaded', async () => {
        stubUsgs({ continuous: () => 500 });
        await expect(api.fetchStateConditions('TX', [site('a')])).rejects.toMatchObject({ kind: 'http' });
    });
});

describe('rateGages', () => {
    const gage = (code, value, time = '2026-12-29T04:00:00Z') => ({
        ...site(code), value, date: new Date(time), paramCode: '00060', sensorId: 's', sensorIds: ['s'] });
    const normals = q => q.getAll('monitoring_location_id').filter(id => id !== 'USGS-none').map(id => feature({
        monitoring_location_id: id, data: [{ parameter_code: '00060', parent_statistic_id: '00003', parent_time_series_id: 'm', values: [
            { time_of_year: q.get('start_date'), time_of_year_type: 'day_of_year', computation: 'percentile', percentiles: [25, 75], values: ['20', '30'], sample_count: 60 }] }] }));

    it('asks for each day at the gage separately', async () => {
        const calls  = stubUsgs({ normals });
        const result = await api.rateGages('TX', [gage('a', 25), gage('b', 35, '2026-12-29T07:00:00Z'), gage('none', 25)]);
        expect([...result]).toEqual([['a', 'normal'], ['none', 'not-ranked'], ['b', 'much-above']]);
        expect(calls.map(c => [c.query.get('start_date'), c.query.get('end_date')])).toEqual([['12-28', '12-28'], ['12-29', '12-29']]);
    });

    it('keeps the answers, also for gages without percentiles', async () => {
        const store = new Map();
        vi.stubGlobal('location', { origin: 'https://app.test' });
        vi.stubGlobal('caches', { open: async () => ({
            match: async key => store.get(key.url ?? key)?.clone(), put: async (key, r) => { store.set(key, r); },
            keys: async () => [...store.keys()].map(url => ({ url })), delete: async key => store.delete(key.url) }) });
        const calls = stubUsgs({ normals });
        await api.rateGages('TX', [gage('a', 25), gage('none', 25)]);
        const again = await api.rateGages('TX', [gage('a', 35), gage('none', 25), gage('c', 25)]);
        expect([...again]).toEqual([['a', 'much-above'], ['none', 'not-ranked'], ['c', 'normal']]);
        expect(calls.map(c => c.query.getAll('monitoring_location_id'))).toEqual([['USGS-a', 'USGS-none'], ['USGS-c']]);
    });
});
