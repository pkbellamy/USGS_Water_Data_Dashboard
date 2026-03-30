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
