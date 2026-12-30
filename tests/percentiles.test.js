import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { feature, recorded, stubUsgs } from './helpers.js';

let api;
beforeEach(async () => { vi.resetModules(); api = await import('../src/api/percentiles.js'); });
afterEach(() => vi.unstubAllGlobals());

const day = (monthDay, computation, rest) => ({ time_of_year: monthDay, time_of_year_type: 'day_of_year', computation, ...rest });
const percentiles = (monthDay, list, n = 50) => day(monthDay, 'percentile',
    { percentiles: Object.keys(list).map(Number), values: Object.values(list).map(String), sample_count: n });
const normals = (siteId, ...series) => feature({ monitoring_location_id: siteId, data: series.map(([id, values, stat = '00003']) =>
    ({ parameter_code: '00060', parent_statistic_id: stat, parent_time_series_id: id, values })) });
const USUAL = { 10: 1, 25: 2, 75: 3, 90: 4 };

describe('parseNormals', () => {
    it('matches the old service for recorded responses', () => {
        const [header, , ...rows] = recorded('old-stat').split('\n').map(line => line.split('\t'));
        const parsed = api.parseNormals(recorded('normals').features, '00060');
        expect(rows.length).toBeGreaterThan(0);
        for (const row of rows) {
            const old = name => Number(row[header.indexOf(name)]);
            const candidates = parsed.get(`USGS-${row[header.indexOf('site_no')]}`).map(s => s.days.get('12-28'));
            // The new service adds a year of data at some gages, so the values may differ a little
            const close = p => ['P25', 'P75'].every(k => Math.abs(p[k] / old(`${k.toLowerCase()}_va`) - 1) < 0.05);
            expect(candidates.some(close)).toBe(true);
        }
    });

    it('ignores percentiles of the daily minimum and maximum', () => {
        const parsed = api.parseNormals([normals('A',
            ['max', [percentiles('12-28', { 25: 90, 75: 99 })], '00001'],
            ['mean', [percentiles('12-28', USUAL)]],
            ['min', [percentiles('12-28', { 25: 0, 75: 1 })], '00002'])], '00060');
        expect(parsed.get('A').map(s => s.meanId)).toEqual(['mean']);
    });

    it('adds the record values, fills in missing outer percentiles, and skips days without a normal range', () => {
        const [{ days }] = api.parseNormals([normals('A', ['mean', [
            percentiles('12-28', { 25: 2, 75: 3 }, 12), day('12-28', 'minimum', { value: '0.5' }), day('12-28', 'maximum', { value: '9' }),
            percentiles('12-29', { 50: 2 }), { ...percentiles('12', USUAL), time_of_year_type: 'month_of_year' },
        ]])], '00060').get('A');
        expect([...days]).toEqual([['12-28', { P10: 2, P25: 2, P75: 3, P90: 3, min: 0.5, max: 9, n: 12 }]]);
    });
});

describe('February 29', () => {
    const parse = (...values) => api.parseNormals([normals('A', ['m', values])], '00060').get('A')[0].days.get('02-29');

    it('uses February 28 unless it has enough years of its own', () => {
        const feb28 = percentiles('02-28', { 10: 5, 25: 6, 75: 7, 90: 8 }, 60);
        expect(parse(feb28, percentiles('02-29', USUAL, 15))).toMatchObject({ P25: 6, n: 60 });
        expect(parse(feb28)).toMatchObject({ P25: 6, n: 60 });
        expect(parse(feb28, percentiles('02-29', USUAL, 25))).toMatchObject({ P25: 2, n: 25 });
        expect(parse(percentiles('02-29', USUAL, 15))).toMatchObject({ P25: 2, n: 15 });
    });

    it('is always requested together with February 28', async () => {
        const calls = stubUsgs({ normals: () => [] });
        await api.fetchPercentiles(new Map([['A', ['s']]]), { parameterCode: '00060', from: '02-29', to: '02-29' });
        expect([calls[0].query.get('start_date'), calls[0].query.get('end_date')]).toEqual(['02-28', '02-29']);
    });
});

describe('fetchPercentiles', () => {
    const query  = { parameterCode: '00060', from: '12-28', to: '12-28' };
    const series = (id, extra) => feature({ id, monitoring_location_id: 'A', parameter_code: '00060', end: null, ...extra });
    const points = { computation_period_identifier: 'Points' };
    const mean   = parent => ({ computation_period_identifier: 'Daily', computation_identifier: 'Mean', parent_time_series_id: parent });

    it('asks for 50 sites at a time and follows further pages', async () => {
        const ids   = Array.from({ length: 120 }, (_, i) => `S${i}`);
        const calls = stubUsgs({ normals: q => (q.get('next_token')
            ? { features: [normals('S1', ['m', [percentiles('12-28', USUAL)]])], next: null }
            : { features: [normals(q.get('monitoring_location_id'), ['m', [percentiles('12-28', USUAL)]])],
                next: q.get('monitoring_location_id') === 'S0' ? 'more' : null }) });
        const found = await api.fetchPercentiles(new Map(ids.map(id => [id, ['s']])), query);
        expect([...found.keys()].sort()).toEqual(['S0', 'S1', 'S100', 'S50']);
        expect(calls.map(c => c.query.getAll('monitoring_location_id').length).sort()).toEqual([20, 50, 50, 50]);
    });

    it('looks up which sensor each history belongs to only where that is unclear', async () => {
        const calls = stubUsgs({
            normals: () => [normals('A', ['m1', [percentiles('12-28', USUAL)]], ['m2', [percentiles('12-28', USUAL)]]),
                normals('B', ['m3', [percentiles('12-28', USUAL)]])],
            'time-series-metadata': () => [series('s1', points), series('s2', points), series('m1', mean('s1')), series('m2', mean('s2'))],
        });
        const found = await api.fetchPercentiles(new Map([['A', ['s1', 's2']], ['B', ['s3']]]), query);
        expect(found.get('A').map(p => p.sensorId)).toEqual(['s1', 's2']);
        expect(calls.find(c => c.name === 'time-series-metadata').query.get('monitoring_location_id')).toBe('A');
    });
});

describe('percentilesForSensor', () => {
    const days = new Map(), other = new Map([['x', {}]]);
    it.each([
        ['the history of that sensor', [{ sensorId: 'b', days: other }, { sensorId: 'a', days }], 2, days],
        ['the only history of the only sensor', [{ sensorId: null, days }], 1, days],
        ['nothing if the only history may be of another sensor', [{ sensorId: null, days }], 2, null],
        ['nothing if there is none', undefined, 1, null],
    ])('gives %s', (_, list, count, expected) => {
        expect(api.percentilesForSensor(list, 'a', count)).toBe(expected);
    });
});

it('percentiles survive being packed as JSON', () => {
    const list = [{ sensorId: 'a', days: new Map([['12-28', { P10: 0, P25: 1, P75: 2, P90: 3 }], ['12-29', { P10: 0, P25: 1, P75: 2, P90: 3, min: 0, max: 9, n: 30 }]]) }];
    expect(api.unpackPercentiles(JSON.parse(JSON.stringify(api.packPercentiles(list))))).toEqual(list);
});
