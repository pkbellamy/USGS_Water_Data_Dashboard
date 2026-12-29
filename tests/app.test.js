// @vitest-environment jsdom
// Drives main.js against the real page markup with the network and maps faked.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { loadPage, deferred, flush, makeLocalStorage } from './helpers.js';

const api = {
    fetchSiteTimeSeries: vi.fn(),
    fetchPercentileStats: vi.fn(),
    fetchAvailableParameters: vi.fn(),
    fetchSitesForState: vi.fn(),
};
vi.mock('../src/api/usgs.js', () => Object.fromEntries(
    ['fetchSiteTimeSeries', 'fetchPercentileStats', 'fetchAvailableParameters', 'fetchSitesForState']
        .map(name => [name, (...args) => api[name](...args)])));

let mapCallbacks;
vi.mock('../src/ui/browseMap.js', () => ({
    openBrowseMap: vi.fn((onSelect, onState, onViewport) => { mapCallbacks = { onSelect, onState, onViewport }; }),
    closeBrowseMap: vi.fn(), zoomBrowseMapToState: vi.fn(), clearSavedMapState: vi.fn(),
}));
vi.mock('../src/ui/map.js', () => ({ openMiniMap: vi.fn(), closeMiniMap: vi.fn(), resetMap: vi.fn() }));

const el    = id => document.getElementById(id);
const text  = id => el(id).textContent;
const shown = id => el(id).style.display !== 'none';

/** USGS-style response. A value of null becomes the missing-data sentinel, flagged as ice. */
function response(site, param, values) {
    const start = Date.now() - values.length * 3_600_000;
    return { value: { timeSeries: [{
        variable:   { variableCode: [{ value: param }], variableName: param, unit: { unitCode: 'u' } },
        sourceInfo: {
            siteName: `Site ${site}`, siteCode: [{ value: site }], siteProperty: [],
            geoLocation: { geogLocation: { latitude: 40, longitude: -80 } },
        },
        values: [{ method: [], value: values.map((v, i) => ({
            dateTime:   new Date(start + i * 3_600_000).toISOString(),
            value:      String(v ?? -999999),
            qualifiers: v === null ? ['P', 'Ice'] : ['P'],
        })) }],
    }] } };
}
const EMPTY = { value: { timeSeries: [] } };

/** Percentiles for every day of the year that rate a value of 50 as `normal` or as a record. */
function percentiles(P25, P75) {
    const map = new Map();
    for (let d = new Date(2024, 0, 1); d.getFullYear() === 2024; d.setDate(d.getDate() + 1)) {
        const key = `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        map.set(key, { P10: P25 / 2, P25, P75, P90: P75 * 2 });
    }
    return map;
}

async function enterSite(site, param = '00060') {
    el('siteNumber').value = site;
    el('siteNumber').dispatchEvent(new Event('blur'));
    await flush();
    el('parameterSelect').value = param;
}
async function clickLoad() { el('fetchData').click(); await flush(); }

function addComparison(site, param) {
    el('addSeriesBtn').click();
    const row = [...document.querySelectorAll('.comparison-series-row')].at(-1);
    const input = row.querySelector('.series-site-input'), select = row.querySelector('.series-param-select');
    input.value = site;   input.dispatchEvent(new Event('input'));
    select.value = param; select.dispatchEvent(new Event('change'));
}

/** Answer time-series requests from a table keyed "site|param"; an Error rejects. */
function serve(table) {
    api.fetchSiteTimeSeries.mockImplementation(async (site, param) => {
        const r = table[`${site}|${param}`] ?? EMPTY;
        if (r instanceof Error) throw r;
        return r;
    });
}

beforeEach(async () => {
    vi.stubGlobal('localStorage', makeLocalStorage());
    loadPage();
    Object.defineProperty(el('chart'), 'clientWidth', { value: 700, configurable: true });
    Object.values(api).forEach(fn => fn.mockReset());
    const codes = ['00060', '00065', '00010', '00400'];
    api.fetchAvailableParameters.mockResolvedValue(new Map(codes.map(c => [c, { name: c, unit: 'u' }])));
    api.fetchPercentileStats.mockResolvedValue(null);

    // Call init directly so that inits from earlier tests' module copies never run
    vi.resetModules();
    const spy = vi.spyOn(document, 'addEventListener').mockImplementation(() => {});
    await import('../src/main.js');
    const init = spy.mock.calls.find(([type]) => type === 'DOMContentLoaded')[1];
    spy.mockRestore();
    await init();
});
afterEach(() => vi.unstubAllGlobals());

// ── Selection ─────────────────────────────────────────────────────────────────

describe('Load Data', () => {
    it('does not load a gage the user did not pick', async () => {
        await enterSite('1');
        el('siteNumber').value = '';
        mapCallbacks.onViewport([{ code: '01', name: 'Alpha' }], 1);
        await clickLoad();
        expect(api.fetchSiteTimeSeries).not.toHaveBeenCalled();
        expect(text('chart')).toContain('Please select a stream gage');
    });

    it('waits for parameter detection', async () => {
        const detection = deferred();
        api.fetchAvailableParameters.mockReturnValueOnce(detection.promise);
        serve({ '1|00060': response('1', '00060', [1, 2]) });
        el('siteNumber').value = '1';
        el('siteNumber').dispatchEvent(new Event('blur'));
        await clickLoad();
        expect(text('fetchData')).toBe('Waiting for parameters…');
        expect(text('chart')).not.toContain('Please select a parameter');

        detection.resolve(new Map([['00060', { name: 'x', unit: 'u' }]]));
        await flush();
        expect(api.fetchSiteTimeSeries).toHaveBeenCalledTimes(1);
        expect(text('fetchData')).toBe('Load Data');
        expect(text('chartTitle')).toBe('Streamflow — Site 1');
    });
});

// ── Ratings ───────────────────────────────────────────────────────────────────

describe('percentiles from an earlier load', () => {
    it('never rate the next gage', async () => {
        const statsA = deferred(), statsB = deferred(), dataB = deferred();
        api.fetchPercentileStats.mockReturnValueOnce(statsA.promise).mockReturnValueOnce(statsB.promise);
        api.fetchSiteTimeSeries
            .mockResolvedValueOnce(response('A', '00060', [50, 50]))
            .mockReturnValueOnce(dataB.promise);
        await enterSite('A');
        await clickLoad();
        await enterSite('B');
        await clickLoad();

        statsA.resolve(percentiles(1, 2));       // rates 50 as much above normal
        await flush();
        dataB.resolve(response('B', '00060', [50, 50]));
        await flush();
        expect(text('statsPanel')).not.toContain('Condition');

        statsB.resolve(percentiles(25, 75));
        await flush();
        expect(text('statsPanel')).toContain('Near Normal');
    });

    it('do not bring back old statistics beside an error', async () => {
        const statsA = deferred();
        api.fetchPercentileStats.mockReturnValueOnce(statsA.promise);
        serve({ 'A|00060': response('A', '00060', [50, 50]) });
        await enterSite('A');
        await clickLoad();
        await enterSite('B');
        await clickLoad();
        expect(text('chart')).toContain('No data available for site B');

        statsA.resolve(percentiles(25, 75));
        await flush();
        el('showStats').click();
        el('showStats').click();
        expect(shown('statsPanel')).toBe(false);
        expect(shown('legend')).toBe(false);
    });
});

// ── Missing readings ──────────────────────────────────────────────────────────

describe('missing readings', () => {
    let blobs;
    beforeEach(async () => {
        blobs = [];
        vi.stubGlobal('Blob', class { constructor(parts) { blobs.push(parts.join('')); } });
        URL.createObjectURL = () => 'blob:x';
        URL.revokeObjectURL = () => {};
        vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
        serve({ '1|00060': response('1', '00060', [null, 5, null, 7]) });
        await enterSite('1');
        await clickLoad();
    });
    afterEach(() => vi.restoreAllMocks());

    it('are explained in the quality notice', () => {
        expect(text('qualifierNotice')).toContain('Ice-affected');
    });

    it('are left out of both exports', () => {
        el('exportCSV').click();
        el('exportJSON').click();
        const [csv, json] = blobs;
        expect(csv.split('\n')).toHaveLength(3);    // header + 2 readings
        expect(csv).not.toContain('null');
        expect(JSON.parse(json).records.map(r => r.value)).toEqual([5, 7]);
    });
});

// ── Comparison ────────────────────────────────────────────────────────────────

describe('comparison charts', () => {
    it('ignore a blank row and save its removal', async () => {
        serve({ '1|00060': response('1', '00060', [1, 2]) });
        await enterSite('1');
        el('addSeriesBtn').click();
        await clickLoad();
        expect(text('chartTitle')).toBe('Streamflow — Site 1');
        expect(document.querySelectorAll('.comparison-series-row')).toHaveLength(0);
        expect(JSON.parse(localStorage.getItem('usgs_dashboard_settings')).seriesConfig).toEqual([]);
    });

    it('survive a comparison with no data', async () => {
        serve({
            '1|00060': response('1', '00060', [1, 2]),
            '3|00060': response('3', '00060', [null, null]),
            '4|00060': response('4', '00060', [3, 4]),
        });
        await enterSite('1');
        addComparison('2', '00060');
        addComparison('3', '00060');
        addComparison('4', '00060');
        await clickLoad();
        expect(document.querySelectorAll('[class*=line-series-]')).toHaveLength(2);
        expect(text('multipleSeriesNotice')).toContain('2 / Streamflow (no data available)');
        expect(text('multipleSeriesNotice')).toContain('Ice affected');
    });

    it('still stop when the primary has no data', async () => {
        serve({ '2|00060': response('2', '00060', [1, 2]) });
        await enterSite('1');
        addComparison('2', '00060');
        await clickLoad();
        expect(text('chart')).toContain('No data available for site 1');
    });

    it('are labelled from the series that loaded when the primary fails', async () => {
        serve({ 'A|00060': new Error('HTTP 500'), 'B|00010': response('B', '00010', [11, 12]) });
        await enterSite('A');
        addComparison('B', '00010');
        await clickLoad();
        expect(text('chartTitle')).toBe('Temperature, water — Site B');
        expect(shown('siteInfo')).toBe(true);
        expect(text('siteInfoGrid')).toContain('Site B');
        expect(text('multipleSeriesNotice')).toContain('A / Streamflow (request failed)');
    });

    it('leave out a third unit and say so', async () => {
        serve({
            '1|00060': response('1', '00060', [1, 2]),
            '1|00065': response('1', '00065', [3, 4]),
            '1|00400': response('1', '00400', [7, 7]),
        });
        await enterSite('1');
        addComparison('1', '00065');
        addComparison('1', '00400');
        await clickLoad();
        expect(document.querySelectorAll('[class*=line-series-]')).toHaveLength(2);
        expect(text('multipleSeriesNotice')).toContain('1 / pH (a chart can show only 2 units)');
    });
});
