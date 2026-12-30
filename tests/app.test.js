// @vitest-environment jsdom
// Drives main.js against the real page markup with the network and maps faked.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { loadPage, deferred, flush, makeLocalStorage } from './helpers.js';
import { openBrowseMap, hasSavedMapState } from '../src/ui/browseMap.js';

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
    hasSavedMapState: vi.fn(() => false),
}));
vi.mock('../src/ui/map.js', () => ({ openMiniMap: vi.fn(), closeMiniMap: vi.fn(), resetMap: vi.fn() }));

const el    = id => document.getElementById(id);
const text  = id => el(id).textContent;
const shown = id => el(id).style.display !== 'none';

/** fetchSiteTimeSeries result with one sensor per list of values. A value of null is missing, flagged as ice. */
function response(site, param, ...sensors) {
    return {
        site: { id: `USGS-${site}`, code: site, name: `Site ${site}`, lat: 40, lon: -80, zone: { iana: 'America/Chicago', label: null } },
        parameterCode: param,
        series: sensors.map((values, s) => ({
            id: `sensor${s}`, label: `Sensor ${s}`,
            data: values.map((value, i) => ({
                date:       new Date(Date.now() - (values.length - i) * 3_600_000),
                value,
                qualifiers: value === null ? ['P', 'Ice'] : ['P'],
            })),
        })),
    };
}
const EMPTY = { series: [] };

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

/** Load the page as after a refresh; anything put in localStorage beforehand is restored. */
async function startApp() {
    loadPage();
    Object.defineProperty(el('chart'), 'clientWidth', { value: 700, configurable: true });
    // Call init directly so that inits from earlier tests' module copies never run
    vi.resetModules();
    const spy = vi.spyOn(document, 'addEventListener').mockImplementation(() => {});
    await import('../src/main.js');
    const init = spy.mock.calls.find(([type]) => type === 'DOMContentLoaded')[1];
    spy.mockRestore();
    init();
    await flush();
}

const save  = settings => localStorage.setItem('usgs_dashboard_settings', JSON.stringify(settings));
const saved = () => JSON.parse(localStorage.getItem('usgs_dashboard_settings'));

beforeEach(async () => {
    vi.stubGlobal('localStorage', makeLocalStorage());
    Object.values(api).forEach(fn => fn.mockReset());
    const codes = ['00060', '00065', '00010', '00400'];
    api.fetchAvailableParameters.mockResolvedValue(new Map(codes.map(c => [c, { name: c, unit: 'u' }])));
    api.fetchPercentileStats.mockResolvedValue(null);
    await startApp();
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
        expect(csv.startsWith('\uFEFF')).toBe(true);   // for Excel
        expect(csv.split('\n')[0]).toContain(',datetime_utc,');
        expect(JSON.parse(json).records.map(r => r.value)).toEqual([5, 7]);
    });
});

// ── Several sensors ───────────────────────────────────────────────────────────

describe('a site with several sensors', () => {
    const PCT = { sensor0: percentiles(25, 75), sensor1: percentiles(1, 2) };   // 50 is normal, then much above
    beforeEach(async () => {
        api.fetchPercentileStats.mockImplementation(async (site, param, sensorId) => PCT[sensorId]);
        serve({ '1|00060': response('1', '00060', [50, 50], [null, 50, 50], [null, null]) });
        await enterSite('1');
        await clickLoad();
    });
    const buttons = () => [...document.querySelectorAll('.method-btn')];

    it('offers the sensors that have data', () => {
        expect(buttons().map(b => b.textContent)).toEqual(['Sensor 0', 'Sensor 1']);
        expect(text('statsPanel')).toContain('Near Normal');
    });

    it('rates each sensor against its own history', async () => {
        buttons()[1].click();
        expect(text('statsPanel')).not.toContain('Condition');   // the first sensor's no longer applies
        expect(text('qualifierNotice')).toContain('Ice-affected');
        await flush();
        expect(text('statsPanel')).toContain('Much Above Normal');
        expect(buttons()[1].className).toContain('method-btn-active');
    });

    it('ignores percentiles of a sensor that is no longer shown', async () => {
        const late = deferred();
        api.fetchPercentileStats.mockReturnValueOnce(late.promise);
        buttons()[1].click();
        buttons()[0].click();
        await flush();
        late.resolve(PCT.sensor1);
        await flush();
        expect(text('statsPanel')).toContain('Near Normal');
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

// ── Gages picked from a list ──────────────────────────────────────────────────

describe('a gage from the "Visible in map" list', () => {
    beforeEach(async () => {
        serve({ '01|00060': response('01', '00060', [1, 2]) });
        mapCallbacks.onViewport([{ code: '01', name: 'Alpha' }], 1);
        el('siteSelect').value = '01';
        el('siteSelect').dispatchEvent(new Event('change'));
        await flush();
    });

    it('can be loaded twice', async () => {
        await clickLoad();
        await clickLoad();
        expect(api.fetchSiteTimeSeries.mock.calls.map(c => c[0])).toEqual(['01', '01']);
        expect(text('chartTitle')).toBe('Streamflow — Site 01');
    });

    it('is saved as soon as it is picked, and restored after a refresh', async () => {
        expect(saved().siteNumber).toBe('01');
        await clickLoad();
        await startApp();
        expect(el('siteNumber').value).toBe('01');
        expect(el('parameterSelect').value).toBe('00060');
    });
});

// ── Starting up ───────────────────────────────────────────────────────────────

describe('starting with saved settings', () => {
    beforeEach(() => openBrowseMap.mockClear());

    it('opens the map while parameter detection is still running', async () => {
        const detection = deferred();
        api.fetchAvailableParameters.mockReturnValueOnce(detection.promise);
        save({ siteNumber: '1', parameterCode: '00065' });
        await startApp();
        expect(openBrowseMap).toHaveBeenCalledTimes(1);

        detection.resolve(new Map([['00060', { unit: 'u' }], ['00065', { unit: 'u' }]]));
        await flush();
        expect(el('parameterSelect').value).toBe('00065');
        expect(text('paramRestoreNotice')).toBe('Restored: Gage Height');
    });

    it('leaves a gage picked during detection alone', async () => {
        api.fetchAvailableParameters.mockReturnValueOnce(new Promise(() => {}));
        serve({ '2|00060': response('2', '00060', [1, 2]) });
        save({ siteNumber: '1', parameterCode: '00065' });
        await startApp();
        mapCallbacks.onSelect('2');
        await flush();
        expect(text('chartTitle')).toBe('Streamflow — Site 2');
        expect(shown('paramRestoreNotice')).toBe(false);
    });

    it.each([
        ['a parameter code that breaks a CSS selector', { siteNumber: '1', parameterCode: '"]' }],
        ['bad comparison entries', { siteNumber: '1', seriesConfig: [null, 5, { siteNumber: '2', paramCode: '00065' }] }],
        ['values of the wrong type', { siteNumber: {}, startDate: 5, seriesConfig: 'x' }],
    ])('opens the map despite %s', async (_, settings) => {
        save(settings);
        await startApp();
        expect(openBrowseMap).toHaveBeenCalledTimes(1);
    });

    it('opens the map despite a damaged watchlist', async () => {
        localStorage.setItem('usgs_watchlist', JSON.stringify({ version: 2, activeListId: 'a', lists: [null, { id: 'a' }] }));
        await startApp();
        el('watchlistBtn').click();
        expect(openBrowseMap).toHaveBeenCalledTimes(1);
        expect(text('watchlistDrawerBody')).toContain('This list is empty');
    });
});

describe('Back to Map', () => {
    beforeEach(() => openBrowseMap.mockClear());
    afterEach(() => hasSavedMapState.mockReturnValue(false));

    it('is offered even if the gage picked on the map does not load', async () => {
        hasSavedMapState.mockReturnValue(true);
        serve({});
        mapCallbacks.onSelect('1');
        await flush();
        expect(text('chart')).toContain('No data available');
        expect(shown('backToMapBar')).toBe(true);
    });

    it('goes to a gage loaded since the map closed, but not after the user cancels the map', async () => {
        serve({ '1|00060': response('1', '00060', [1, 2]) });
        await enterSite('1');
        await clickLoad();
        el('backToMapBtn').click();
        expect(openBrowseMap.mock.lastCall[3]).toEqual({ lat: 40, lon: -80 });
        el('browseMapClose').click();
        el('backToMapBtn').click();
        expect(openBrowseMap.mock.lastCall[3]).toBeNull();
    });
});

describe('the sidebar', () => {
    it('offers D.C. and Puerto Rico', () => {
        const codes = [...el('stateSelect').options].map(o => o.value);
        expect(codes).toEqual(expect.arrayContaining(['DC', 'PR']));
    });

    it('drops the "Restored" notice when another gage is picked', async () => {
        save({ siteNumber: '1', parameterCode: '00065' });
        await startApp();
        expect(shown('paramRestoreNotice')).toBe(true);
        await enterSite('2');
        expect(shown('paramRestoreNotice')).toBe(false);
    });
});

// ── Failures ──────────────────────────────────────────────────────────────────

describe('when loading fails', () => {
    const failure = async (kind, message, note) => {
        const { RequestError } = await import('../src/api/request.js');
        return new RequestError(kind, message, note);
    };

    it('shows the original reason, not a generic one', async () => {
        serve({ '1|00060': await failure('timeout', 'USGS did not answer', 'timed out'), '2|00060': new Error('later') });
        await enterSite('1');
        addComparison('2', '00060');
        await clickLoad();
        expect(text('chart')).toContain('USGS did not answer');
        expect(text('chart')).toContain('Retry');
        expect(el('fetchData').disabled).toBe(false);
    });

    it('gives the reason for each comparison left out', async () => {
        serve({ '1|00060': response('1', '00060', [1, 2]), '2|00060': await failure('denied', 'x', 'refused by USGS') });
        await enterSite('1');
        addComparison('2', '00060');
        await clickLoad();
        expect(text('multipleSeriesNotice')).toContain('2 / Streamflow (refused by USGS)');
    });

    it('says so when the site does not exist', async () => {
        api.fetchAvailableParameters.mockRejectedValue(await failure('not-found', 'x'));
        el('siteNumber').value = '99999999';
        el('siteNumber').dispatchEvent(new Event('blur'));
        await clickLoad();
        expect(text('chart')).toContain('USGS has no site 99999999');
        expect(api.fetchSiteTimeSeries).not.toHaveBeenCalled();
    });

    it('still loads a gage picked on the map when detection fails', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        api.fetchAvailableParameters.mockRejectedValue(new Error('HTTP 500'));
        serve({ '1|00060': response('1', '00060', [1, 2]) });
        mapCallbacks.onSelect('1');
        await flush();
        expect(text('chartTitle')).toBe('Streamflow — Site 1');
        vi.restoreAllMocks();
    });
});

// ── Escaping and storage failures ─────────────────────────────────────────────

describe('a parameter code that holds markup', () => {
    const BAD = '<img src=x>';

    it('is shown as text when the primary has no data', async () => {
        serve({});
        el('siteNumber').value = '111';
        el('parameterSelect').disabled = false;
        el('parameterSelect').add(new Option('Bad', BAD, true, true));
        await clickLoad();
        expect(text('chart')).toContain(BAD);
        expect(el('chart').querySelector('img')).toBeNull();
    });

    it('is shown as text when a comparison fails', async () => {
        serve({ '111|00060': response('111', '00060', [1, 2]) });
        await mapCallbacks.onSelect('111');
        await flush();
        el('addSeriesBtn').click();
        document.querySelector('.series-param-select').add(new Option('Bad', BAD));
        const input = document.querySelector('.series-site-input'), select = document.querySelector('.series-param-select');
        input.value = '222';  input.dispatchEvent(new Event('input'));
        select.value = BAD;   select.dispatchEvent(new Event('change'));
        await clickLoad();
        expect(text('multipleSeriesNotice')).toContain(BAD);
        expect(el('multipleSeriesNotice').querySelector('img')).toBeNull();
    });
});

describe('watchlist star', () => {
    it('says so when the gage could not be saved', async () => {
        serve({ '111|00060': response('111', '00060', [1, 2]) });
        await mapCallbacks.onSelect('111');
        await flush();
        localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
        el('watchlistStar').click();
        expect(text('watchlistStar')).toBe('Not saved');
    });
});
