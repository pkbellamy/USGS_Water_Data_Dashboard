import { describe, it, expect, vi, afterEach } from 'vitest';

// ─── helpers ──────────────────────────────────────────────────────────────────

/**
 * Build a minimal USGS site-service RDB response text.
 * site_no, station_nm, dec_lat_va, dec_long_va columns included.
 */
function makeSiteRdb(sites) {
    const header = 'agency_cd\tsite_no\tstation_nm\tdec_lat_va\tdec_long_va';
    const types  = '5s\t15s\t50s\t16n\t16n';
    const rows   = sites.map(s => `USGS\t${s.code}\t${s.name}\t${s.lat}\t${s.lon}`);
    return [header, types, ...rows].join('\n');
}

function mockFetchOk(text) {
    return vi.fn().mockResolvedValue({ ok: true, text: () => Promise.resolve(text) });
}

function mockFetchNotOk(status = 500) {
    return vi.fn().mockResolvedValue({ ok: false, status, statusText: 'Server Error' });
}

// Because fetchSitesForState uses a module-level cache, we re-import the module
// dynamically inside each test group via vi.resetModules() in beforeEach.
// For the cache test we intentionally reuse the same import within one describe block.

// ─── fetchSitesForState ───────────────────────────────────────────────────────

describe('fetchSitesForState — success', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('parses RDB and returns sorted site objects', async () => {
        const rdb = makeSiteRdb([
            { code: '09001000', name: 'Zebra Creek', lat: 40.0, lon: -105.0 },
            { code: '09002000', name: 'Alpha River',  lat: 39.0, lon: -104.0 },
        ]);
        vi.stubGlobal('fetch', mockFetchOk(rdb));

        vi.resetModules();
        const { fetchSitesForState } = await import('../src/api/usgs.js');

        const sites = await fetchSitesForState('CO');
        expect(sites).toHaveLength(2);
        // Sorted alphabetically by name
        expect(sites[0].name).toBe('Alpha River');
        expect(sites[1].name).toBe('Zebra Creek');
    });

    it('returns objects with code, name, lat, lon properties', async () => {
        const rdb = makeSiteRdb([
            { code: '09001000', name: 'Test Creek', lat: 40.123, lon: -105.456 },
        ]);
        vi.stubGlobal('fetch', mockFetchOk(rdb));

        vi.resetModules();
        const { fetchSitesForState } = await import('../src/api/usgs.js');

        const [site] = await fetchSitesForState('CO');
        expect(site.code).toBe('09001000');
        expect(site.name).toBe('Test Creek');
        expect(site.lat).toBeCloseTo(40.123);
        expect(site.lon).toBeCloseTo(-105.456);
    });
});

describe('fetchSitesForState — cache', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('returns the same promise for repeated calls with the same state', async () => {
        const rdb = makeSiteRdb([{ code: '09001000', name: 'Test Creek', lat: 40, lon: -105 }]);
        const fetchMock = mockFetchOk(rdb);
        vi.stubGlobal('fetch', fetchMock);

        vi.resetModules();
        const { fetchSitesForState } = await import('../src/api/usgs.js');

        const p1 = fetchSitesForState('CO');
        const p2 = fetchSitesForState('CO');
        expect(p1).toBe(p2); // exact same Promise object
        await p1;
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('does not share cache across different states', async () => {
        const rdb = makeSiteRdb([{ code: '09001000', name: 'Test Creek', lat: 40, lon: -105 }]);
        const fetchMock = mockFetchOk(rdb);
        vi.stubGlobal('fetch', fetchMock);

        vi.resetModules();
        const { fetchSitesForState } = await import('../src/api/usgs.js');

        const p1 = fetchSitesForState('CO');
        const p2 = fetchSitesForState('CA');
        expect(p1).not.toBe(p2);
        await Promise.all([p1, p2]);
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });
});

describe('fetchSitesForState — cache eviction on failure', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('retries fetch after a failure (cache entry is removed)', async () => {
        const rdb = makeSiteRdb([{ code: '09001000', name: 'Test Creek', lat: 40, lon: -105 }]);

        // First call throws; second call succeeds
        const fetchMock = vi.fn()
            .mockRejectedValueOnce(new Error('network error'))
            .mockResolvedValue({ ok: true, text: () => Promise.resolve(rdb) });
        vi.stubGlobal('fetch', fetchMock);

        vi.resetModules();
        const { fetchSitesForState } = await import('../src/api/usgs.js');

        await expect(fetchSitesForState('CO')).rejects.toThrow();
        const sites = await fetchSitesForState('CO'); // should retry
        expect(sites).toHaveLength(1);
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });
});

describe('fetchSitesForState — error cases', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('rejects when the HTTP response is not ok', async () => {
        vi.stubGlobal('fetch', mockFetchNotOk(500));

        vi.resetModules();
        const { fetchSitesForState } = await import('../src/api/usgs.js');

        await expect(fetchSitesForState('CO')).rejects.toThrow(/HTTP error/);
    });

    it('rejects with "No sites found" when RDB has no data rows', async () => {
        const rdb = [
            'agency_cd\tsite_no\tstation_nm\tdec_lat_va\tdec_long_va',
            '5s\t15s\t50s\t16n\t16n',
        ].join('\n');
        vi.stubGlobal('fetch', mockFetchOk(rdb));

        vi.resetModules();
        const { fetchSitesForState } = await import('../src/api/usgs.js');

        await expect(fetchSitesForState('CO')).rejects.toThrow(/No sites found/);
    });

    it('rejects with "Unexpected response format" when required columns are missing', async () => {
        // RDB missing station_nm column
        const rdb = [
            'agency_cd\tsite_no\tdec_lat_va',
            '5s\t15s\t16n',
            'USGS\t09001000\t40.0',
        ].join('\n');
        vi.stubGlobal('fetch', mockFetchOk(rdb));

        vi.resetModules();
        const { fetchSitesForState } = await import('../src/api/usgs.js');

        await expect(fetchSitesForState('CO')).rejects.toThrow(/Unexpected response format/);
    });
});

// ─── fetchAvailableParameters ─────────────────────────────────────────────────

describe('fetchAvailableParameters', () => {
    afterEach(() => vi.unstubAllGlobals());

    const rdb = rows => ['site_no\tparm_cd\tbegin_date\tend_date', '15s\t5s\t20d\t20d',
        ...rows.map(([code, end]) => `1\t${code}\t1990-01-01\t${end}`)].join('\n');

    it('reports the latest reading from any sensor of a parameter', async () => {
        vi.stubGlobal('fetch', mockFetchOk(rdb([
            ['00060', '2026-12-28'], ['00060', '1993-09-04'], ['00065', '1993-09-04'], ['00065', '2020-01-01'],
            ['00010', '1993-09-04'], ['00010', ''],
        ])));
        const { fetchAvailableParameters } = await import('../src/api/usgs.js');
        const params = await fetchAvailableParameters('1');
        expect([...params].map(([code, p]) => [code, p.endDate]))
            .toEqual([['00060', '2026-12-28'], ['00065', '2020-01-01'], ['00010', null]]);
    });
});

// ─── Failures ─────────────────────────────────────────────────────────────────

describe('failed requests', () => {
    afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

    const load = async signal => {
        const { fetchSiteTimeSeries } = await import('../src/api/usgs.js');
        return fetchSiteTimeSeries('1', '00060', '2026-01-01', '2026-01-02', signal);
    };
    /** Like fetch, never answers but does honour its signal. */
    const hang = (_, { signal }) => new Promise((_, reject) => {
        const abort = () => reject(new DOMException('aborted', 'AbortError'));
        if (signal.aborted) abort();
        signal.addEventListener('abort', abort);
    });

    it.each([[400, 'bad-request'], [403, 'denied'], [429, 'denied'], [404, 'not-found'], [500, 'http']])(
        'HTTP %i is reported as %s', async (status, kind) => {
            vi.stubGlobal('fetch', mockFetchNotOk(status));
            await expect(load()).rejects.toMatchObject({ kind, message: expect.stringContaining(String(status)) });
        });

    it.each(['Failed to fetch', 'Load failed', 'NetworkError when attempting to fetch resource.'])(
        'being offline is recognized from "%s"', async text => {
            vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError(text)));
            await expect(load()).rejects.toMatchObject({ kind: 'network' });
        });

    it.each([['fetchSiteTimeSeries', 30], ['fetchAvailableParameters', 30], ['fetchSitesForState', 60]])(
        '%s gives up after %i seconds', async (name, seconds) => {
            vi.useFakeTimers();
            vi.stubGlobal('fetch', vi.fn(hang));
            const api    = await import('../src/api/usgs.js');
            const result = expect(api[name]('ZZ')).rejects.toMatchObject({ kind: 'timeout' });
            await vi.advanceTimersByTimeAsync(seconds * 1000);
            await result;
        });

    it('a time limit also covers a response that stops partway', async () => {
        vi.useFakeTimers();
        vi.stubGlobal('fetch', vi.fn(async (url, opts) => ({ ok: true, json: () => hang(url, opts) })));
        const result = expect(load()).rejects.toMatchObject({ kind: 'timeout' });
        await vi.advanceTimersByTimeAsync(30_000);
        await result;
    });

    it('a cancelled request stays an AbortError', async () => {
        vi.stubGlobal('fetch', vi.fn(hang));
        const controller = new AbortController();
        const result     = expect(load(controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
        controller.abort();
        await result;
    });
});
