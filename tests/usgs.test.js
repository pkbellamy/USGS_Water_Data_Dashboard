import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { feature, recorded, stubUsgs } from './helpers.js';

// The pause after a 429 and the remembered answers are module state, so every test starts afresh
let api;
beforeEach(async () => {
    vi.resetModules();
    api = await import('../src/api/usgs.js');
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

const location = (code, extra = {}, id = `USGS-${code}`) => feature({
    monitoring_location_number: code, monitoring_location_name: `Gage ${code}`,
    time_zone_abbreviation: 'CST', uses_daylight_savings: 'N', ...extra,
}, id, [-105.456, 40.123]);
const active  = (...ids) => ids.map(id => feature({ monitoring_location_id: id }));
const sensor  = (id, extra = {}) => feature({
    id, monitoring_location_id: 'USGS-1', parameter_code: '00060', computation_period_identifier: 'Points',
    computation_identifier: 'Instantaneous', primary: null, web_description: null, end: '2026-12-28T00:00:00+00:00', ...extra,
});
const reading = (id, time, value = '1', extra = {}) =>
    feature({ time_series_id: id, time, value, approval_status: 'Provisional', qualifier: null, ...extra });

// ─── Recorded responses ───────────────────────────────────────────────────────

describe('recorded USGS responses', () => {
    const load = async (code, start, end) => {
        const calls = stubUsgs({
            'monitoring-locations': () => recorded(`location-${code}`),
            'time-series-metadata': () => recorded(`metadata-${code}`),
            continuous:             () => recorded(`continuous-${code}`),
        });
        return { calls, result: await api.fetchSiteTimeSeries(code, '00060', start, end) };
    };
    const oldValues = code => recorded(`old-iv-${code}`).value.timeSeries
        .flatMap(t => t.values).map(v => v.value).filter(v => v.length > 0);

    it.each([
        ['03339000', '2026-07-01'],
        ['15356000', '2026-11-20'],   // has an outage
        ['08159000', '2026-11-01'],   // has two sensors
    ])('at gage %s give the same readings as the old service', async (code, day) => {
        const { result } = await load(code, day, day);
        const toPairs = list => list.map(([time, value]) => [time, value]).sort((a, b) => a[0] - b[0]);
        const sensors = oldValues(code).map(values => toPairs(values.map(v =>
            [Date.parse(v.dateTime), Number(v.value) === -999999 ? null : Number(v.value)])));
        expect(result.series.length).toBe(sensors.length);
        for (const { data } of result.series) {
            const pairs = toPairs(data.map(d => [d.date.getTime(), d.value]));
            // The old samples start earlier and end later
            const during = ([time]) => time >= pairs[0][0] && time <= pairs.at(-1)[0];
            expect(sensors.map(s => s.filter(during))).toContainEqual(pairs);
        }
    });

    it('describe the site and its days', async () => {
        const { calls, result } = await load('03339000', '2026-07-01', '2026-07-01');
        expect(result.site).toMatchObject({
            id: 'USGS-03339000', code: '03339000', name: 'VERMILION RIVER NEAR DANVILLE, IL',
            county: 'Vermilion County', huc: '051201090906',
        });
        expect(result.site.lat).toBeCloseTo(40.101);
        expect(result.site.lon).toBeCloseTo(-87.598);
        // This gage stays on CST all year, so its days begin at 06:00 UTC
        expect(calls.find(c => c.name === 'continuous').query.get('time')).toBe('2026-07-01T06:00:00Z/2026-07-02T05:59:59Z');
    });
});

// ─── fetchSiteTimeSeries ──────────────────────────────────────────────────────

describe('fetchSiteTimeSeries', () => {
    const load = (routes, start = '2026-01-01', end = '2026-01-02') => {
        const calls = stubUsgs({ 'monitoring-locations': () => [location('1')], 'time-series-metadata': () => [], ...routes });
        return { calls, result: api.fetchSiteTimeSeries('1', '00060', start, end) };
    };

    it('keeps missing readings, and turns qualifiers into the codes of the old service', async () => {
        const { result } = load({ continuous: () => [
            reading('a', '2026-01-01T07:00:00Z', null, { qualifier: ['ICE', 'NEW'] }),
            reading('a', '2026-01-01T06:00:00Z', '5.5', { approval_status: 'Approved' }),
        ] });
        expect((await result).series[0].data).toEqual([
            { date: new Date('2026-01-01T06:00:00Z'), value: 5.5, qualifiers: ['A'] },
            { date: new Date('2026-01-01T07:00:00Z'), value: null, qualifiers: ['P', 'Ice', 'NEW'] },
        ]);
    });

    it('splits a long range into years that neither overlap nor leave a gap', async () => {
        const { calls, result } = load({ continuous: () => [] }, '2024-01-01', '2026-06-30');
        await result;
        const windows = calls.filter(c => c.name === 'continuous').map(c => c.query.get('time').split('/').map(Date.parse));
        expect(windows).toHaveLength(3);
        expect(windows[0][0]).toBe(Date.parse('2024-01-01T06:00:00Z'));
        expect(windows[2][1]).toBe(Date.parse('2026-07-01T05:59:59Z'));
        expect(windows[1][0] - windows[0][1]).toBe(1000);
        expect(windows[2][0] - windows[1][1]).toBe(1000);
    });

    it('follows links to further pages', async () => {
        const next = 'https://elsewhere.test/ogcapi/v1/collections/continuous/items?page=2';
        const { calls, result } = load({ continuous: q => (q.get('page')
            ? { features: [reading('a', '2026-01-01T07:00:00Z')], links: [] }
            : { features: [reading('a', '2026-01-01T06:00:00Z')], links: [{ rel: 'next', href: next }] }) });
        expect((await result).series[0].data).toHaveLength(2);
        expect(calls.filter(c => c.name === 'continuous')).toHaveLength(2);
        // Pages go through the app's own base address, whatever host the link names
        expect(fetch.mock.calls.every(([url]) => !url.includes('elsewhere'))).toBe(true);
    });

    const twice = id => [reading(id, '2026-01-01T06:00:00Z'), reading(id, '2026-01-01T07:00:00Z')];
    const mean  = (id, parent) => sensor(id, {
        parent_time_series_id: parent, computation_period_identifier: 'Daily', computation_identifier: 'Mean' });

    it.each([
        ['the primary sensor', [sensor('a'), sensor('b', { primary: 'Primary' })]],
        ['the sensor its daily means come from', [sensor('a'), sensor('b'), mean('m', 'b')]],
        ['the general sensor before a named one', [sensor('a', { web_description: 'Left bank' }), sensor('b')]],
    ])('shows %s first', async (_, metadata) => {
        const { result } = load({ 'time-series-metadata': () => metadata, continuous: () => [...twice('a'), ...twice('b')] });
        expect((await result).series.map(s => s.id)).toEqual(['b', 'a']);
    });

    it('shows a sensor with readings before a better one without', async () => {
        const { result } = load({
            'time-series-metadata': () => [sensor('a', { primary: 'Primary' }), sensor('b')],
            continuous: () => [reading('a', '2026-01-01T06:00:00Z', null), ...twice('b')],
        });
        expect((await result).series.map(s => s.id)).toEqual(['b', 'a']);
    });

    it('does without sensor names if they cannot be loaded', async () => {
        const { result } = load({ 'time-series-metadata': () => 500, continuous: () => twice('a') });
        expect((await result).series).toMatchObject([{ id: 'a', label: 'Discharge (Streamflow)' }]);
    });
});

// ─── fetchAvailableParameters ─────────────────────────────────────────────────

describe('fetchAvailableParameters', () => {
    it('reports the latest reading from any sensor of a parameter', async () => {
        const of = (code, end) => sensor(`${code}${end}`, { parameter_code: code, end: end && `${end}T10:00:00+00:00` });
        stubUsgs({ 'monitoring-locations': () => [location('1')], 'time-series-metadata': () => [
            of('00060', '2026-12-28'), of('00060', '1993-09-04'), of('00065', '1993-09-04'), of('00065', '2020-01-01'),
            of('00010', '1993-09-04'), of('00010', null), of('99999', '2026-12-28'),
        ] });
        const params = await api.fetchAvailableParameters('1');
        expect(new Map([...params].map(([code, p]) => [code, p.endDate])))
            .toEqual(new Map([['00060', '2026-12-28'], ['00065', '2020-01-01'], ['00010', null]]));
    });

    it('says so when the site does not exist', async () => {
        stubUsgs({ 'monitoring-locations': () => [] });
        await expect(api.fetchAvailableParameters('1')).rejects.toMatchObject({ kind: 'not-found' });
    });
});

// ─── fetchSitesForState ───────────────────────────────────────────────────────

describe('fetchSitesForState', () => {
    const state = (locations, latest = active(...locations.map(l => l.id))) =>
        stubUsgs({ 'monitoring-locations': () => locations, 'latest-continuous': () => latest });

    it('lists active gages by name', async () => {
        const calls = state([
            location('1', { monitoring_location_name: 'Zebra Creek' }),
            location('2', { monitoring_location_name: 'Alpha River' }),
            location('3', { monitoring_location_name: 'Closed in 1950' }),
        ], active('USGS-1', 'USGS-2'));
        const sites = await api.fetchSitesForState('CO');
        expect(sites.map(s => s.name)).toEqual(['Alpha River', 'Zebra Creek']);
        expect(sites[0]).toMatchObject({ id: 'USGS-2', code: '2', lat: 40.123, lon: -105.456, zone: { label: 'CST' } });
        expect(calls.map(c => c.query.get('state_code'))).toEqual(['08', '08']);
        expect(calls.find(c => c.name === 'monitoring-locations').query.get('country_code')).toBe('US');
    });

    it('prefers the USGS site where agencies share a number', async () => {
        state([location('1', {}, 'USGS-1'), location('1', {}, 'TX071-1')]);
        expect((await api.fetchSitesForState('TX')).map(s => s.id)).toEqual(['USGS-1']);
    });

    it('reads recorded responses', async () => {
        stubUsgs({ 'monitoring-locations': () => recorded('locations-TX'), 'latest-continuous': () => recorded('latest-TX') });
        const sites = await api.fetchSitesForState('TX');
        expect(sites.length).toBeGreaterThan(0);
        expect(sites.find(s => s.code === '08159000')).toMatchObject({ id: 'USGS-08159000', zone: { iana: 'America/Chicago' } });
    });

    it('asks once per state, and again after a failure', async () => {
        let fail = true;
        const calls = stubUsgs({
            'monitoring-locations': () => (fail ? 500 : [location('1')]), 'latest-continuous': () => active('USGS-1') });
        await expect(api.fetchSitesForState('CO')).rejects.toThrow(/HTTP error/);
        fail = false;
        calls.length = 0;
        expect(await api.fetchSitesForState('CO')).toHaveLength(1);
        await api.fetchSitesForState('CO');
        expect(calls).toHaveLength(2);
        await api.fetchSitesForState('CA');
        expect(calls).toHaveLength(4);
    });

    it('rejects when there are none', async () => {
        state([]);
        await expect(api.fetchSitesForState('CO')).rejects.toThrow(/No sites found/);
    });

    it('uses the daily file instead of USGS while it is recent', async () => {
        const file = age => ({ generated: new Date(Date.now() - age * 86_400_000).toISOString(), gages: [{ code: 'from file' }] });
        const calls = stubUsgs({
            daily: (_, path) => file(path.endsWith('CO.json') ? 1 : 15),
            'monitoring-locations': () => [location('1')], 'latest-continuous': () => active('USGS-1'),
        });
        expect(await api.fetchSitesForState('CO')).toEqual([{ code: 'from file' }]);
        expect(calls.map(c => c.name)).toEqual(['daily']);
        expect((await api.fetchSitesForState('CA'))[0].code).toBe('1');
    });
});

// ─── fetchPercentileStats ─────────────────────────────────────────────────────

describe('fetchPercentileStats', () => {
    it('gives a year of percentiles, null without history, and "error" on failure', async () => {
        let normals = q => ({ features: recorded('normals').features
            .filter(f => q.getAll('monitoring_location_id').includes(f.properties.monitoring_location_id)) });
        stubUsgs({
            'monitoring-locations': q => recorded(`location-${q.get('monitoring_location_number')}`),
            'time-series-metadata': q => recorded(`metadata-${q.get('monitoring_location_id').slice(5)}`),
            normals: q => normals(q),
        });
        const first = code => recorded(`continuous-${code}`).features[0].properties.time_series_id;
        const days  = await api.fetchPercentileStats('03339000', '00060', first('03339000'));
        expect(days.get('12-28')).toMatchObject({ P25: expect.any(Number), P75: expect.any(Number) });

        normals = () => 500;
        expect(await api.fetchPercentileStats('15356000', '00060', 'x')).toBe('error');
        normals = () => [];
        expect(await api.fetchPercentileStats('15356000', '00060', 'x')).toBeNull();
    });
});

// ─── Failures ─────────────────────────────────────────────────────────────────

describe('failed requests', () => {
    const load = signal => api.fetchSiteTimeSeries('1', '00060', '2026-01-01', '2026-01-02', signal);
    const answer = status => stubUsgs({ 'monitoring-locations': () => status });
    /** Like fetch, never answers but does honour its signal. */
    const hang = (_, { signal }) => new Promise((_, reject) => {
        const abort = () => reject(new DOMException('aborted', 'AbortError'));
        if (signal.aborted) abort();
        signal.addEventListener('abort', abort);
    });

    it.each([[400, 'bad-request'], [403, 'denied'], [429, 'rate-limit'], [404, 'not-found'], [500, 'http']])(
        'HTTP %i is reported as %s', async (status, kind) => {
            answer(status);
            await expect(load()).rejects.toMatchObject({ kind, message: expect.stringContaining(String(status)) });
        });

    it('after too many requests, none are sent for a while', async () => {
        vi.useFakeTimers();
        const calls = answer(429);
        await expect(load()).rejects.toMatchObject({ kind: 'rate-limit' });
        await expect(api.fetchAvailableParameters('2')).rejects.toMatchObject({ kind: 'rate-limit' });
        expect(calls).toHaveLength(1);
        vi.advanceTimersByTime(5 * 60_000);
        await expect(load()).rejects.toMatchObject({ kind: 'rate-limit' });
        expect(calls).toHaveLength(2);
    });

    it.each(['Failed to fetch', 'Load failed', 'NetworkError when attempting to fetch resource.'])(
        'being offline is recognized from "%s"', async text => {
            vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError(text)));
            await expect(load()).rejects.toMatchObject({ kind: 'network' });
        });

    it.each([['fetchSiteTimeSeries', 30], ['fetchAvailableParameters', 30], ['fetchSitesForState', 60]])(
        '%s gives up after %i seconds', async (name, seconds) => {
            vi.useFakeTimers();
            vi.stubGlobal('fetch', vi.fn((url, options) =>
                (url.includes('/daily/') ? Promise.resolve(new Response('', { status: 404 })) : hang(url, options))));
            const result = expect(api[name]('CO', '00060', '2026-01-01', '2026-01-02')).rejects.toMatchObject({ kind: 'timeout' });
            await vi.advanceTimersByTimeAsync(seconds * 1000);
            await result;
        });

    it('a time limit also covers a response that stops partway', async () => {
        vi.useFakeTimers();
        vi.stubGlobal('fetch', vi.fn(async (url, options) => ({ ok: true, json: () => hang(url, options) })));
        const result = expect(load()).rejects.toMatchObject({ kind: 'timeout' });
        await vi.advanceTimersByTimeAsync(30_000);
        await result;
    });

    it('a cancelled request stays an AbortError', async () => {
        const locationRoute = Response.json({ features: [location('1')] });
        vi.stubGlobal('fetch', vi.fn((url, options) =>
            (url.includes('monitoring-locations') ? Promise.resolve(locationRoute) : hang(url, options))));
        const controller = new AbortController();
        const result     = expect(load(controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
        await vi.waitFor(() => expect(fetch.mock.calls.some(([url]) => url.includes('/continuous/'))).toBe(true));
        controller.abort();
        await result;
    });
});
