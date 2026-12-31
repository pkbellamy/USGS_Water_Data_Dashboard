import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { feature, stubUsgs } from './helpers.js';

let script;
beforeEach(async () => { vi.resetModules(); script = await import('../scripts/build-daily-files.js'); });
afterEach(() => vi.unstubAllGlobals());

const NOW = new Date('2026-12-28T09:17:00Z');

describe('the daily file script', () => {
    it('covers yesterday to a week ahead, in ranges that do not cross the new year', () => {
        const days = script.daysToCover(NOW);
        expect(days).toEqual(['12-27', '12-28', '12-29', '12-30', '12-31', '01-01', '01-02', '01-03', '01-04']);
        expect(script.dayRanges(days)).toEqual([{ from: '12-27', to: '12-31' }, { from: '01-01', to: '01-04' }]);
        expect(script.dayRanges(['06-01', '06-02'])).toEqual([{ from: '06-01', to: '06-02' }]);
        expect(script.dayRanges(['01-01', '01-02'])).toEqual([{ from: '01-01', to: '01-02' }]);
    });

    it('writes a file that the map can use, and sends the key only in a header', async () => {
        const series = (id, extra) => feature({ id, monitoring_location_id: 'USGS-1', parameter_code: '00060', end: null, computation_period_identifier: 'Points', ...extra });
        const mean   = (id, parent) => series(id, { computation_period_identifier: 'Daily', computation_identifier: 'Mean', parent_time_series_id: parent });
        const calls  = stubUsgs({
            'monitoring-locations': () => [feature({ monitoring_location_number: '1', monitoring_location_name: 'One', time_zone_abbreviation: 'EST', uses_daylight_savings: 'Y' }, 'USGS-1', [-75, 39])],
            'latest-continuous': () => [feature({ monitoring_location_id: 'USGS-1' })],
            'time-series-metadata': () => [series('s1'), series('s2', { primary: 'Primary' }), mean('m1', 's1'), mean('m2', 's2')],
            normals: q => [feature({ monitoring_location_id: 'USGS-1', data: ['m1', 'm2'].map((id, i) => ({
                parameter_code: '00060', parent_statistic_id: '00003', parent_time_series_id: id, values: [{
                    time_of_year: q.get('start_date'), time_of_year_type: 'day_of_year', computation: 'percentile',
                    percentiles: [25, 75], values: [String(10 + i * 100), String(20 + i * 100)], sample_count: 40 }] })) })],
        });
        const file = JSON.parse(JSON.stringify(await script.buildState('DE', NOW, { headers: { 'X-Api-Key': 'secret' } })));
        expect(calls.every(c => c.options.headers['X-Api-Key'] === 'secret' && !String(c.query).includes('secret'))).toBe(true);
        expect(JSON.stringify(file)).not.toContain('secret');
        expect(file.sensors).toEqual({ 'USGS-1': { '00060': ['s2', 's1'] } });
        expect(Object.keys(Object.fromEntries(file.percentiles['USGS-1']).s2)).toEqual(['12-27', '01-01']);

        // The map reads it back and rates the primary sensor against its own history
        vi.stubGlobal('fetch', vi.fn(async url => (url.includes('/daily/')
            ? Response.json({ ...file, generated: new Date().toISOString() })
            : Response.json({ features: ['s1', 's2'].map(id => feature({ monitoring_location_id: 'USGS-1', parameter_code: '00060',
                time_series_id: id, time: '2026-12-27T17:00:00Z', value: '115' })) }))));
        const { fetchStateConditions } = await import('../src/api/conditions.js');
        expect((await fetchStateConditions('DE', file.gages)).get('1')).toMatchObject({ sensorId: 's2', condition: 'normal' });
    });

    it('fails rather than leave out part of a state', async () => {
        stubUsgs({ 'monitoring-locations': () => [feature({ monitoring_location_number: '1', monitoring_location_name: 'One' }, 'USGS-1')],
            'latest-continuous': () => [feature({ monitoring_location_id: 'USGS-1' })], 'time-series-metadata': () => 500 });
        await expect(script.buildState('DE', NOW, {})).rejects.toMatchObject({ kind: 'http' });
    });

    it('reports how many states it updated, so that the workflow can fail when none were', async () => {
        const folder = mkdtempSync(join(tmpdir(), 'daily-')), output = join(folder, 'output');
        vi.stubEnv('GITHUB_OUTPUT', output);
        vi.stubEnv('USGS_API_KEY', 'refused');
        vi.spyOn(console, 'log').mockImplementation(() => {});
        try {
            stubUsgs({ 'monitoring-locations': () => 403 });
            await script.main([folder, '--states', 'DE,RI']);
            expect(readFileSync(output, 'utf8')).toBe('updated=0\n');
        } finally {
            rmSync(folder, { recursive: true });
            vi.unstubAllEnvs();
            vi.restoreAllMocks();
        }
    });

    it('retries live files, and tells one that is not there from one that could not be downloaded', async () => {
        const folder = mkdtempSync(join(tmpdir(), 'daily-')), tries = {};
        vi.spyOn(console, 'log').mockImplementation(() => {});
        vi.stubGlobal('fetch', vi.fn(async url => {
            const state = String(url).slice(-7, -5);
            tries[state] = (tries[state] ?? 0) + 1;
            if (state === 'RI') return new Response('', { status: 404 });
            if (state === 'SD' || (state === 'ND' && tries.ND === 1)) throw new TypeError('fetch failed');
            if (state === 'VT') return new Response(new ReadableStream({ start: c => c.error(new Error('broken off')) }));
            return Response.json({ gages: [{}] });
        }));
        try {
            const unread = await script.reuseLiveFiles(folder, 'https://example.org/app/', ['DE', 'ND', 'RI', 'SD', 'VT'], 0);
            expect(unread.sort()).toEqual(['SD', 'VT']);
            expect(readdirSync(folder).sort()).toEqual(['DE.json', 'ND.json']);
            expect(tries).toEqual({ DE: 1, ND: 2, RI: 3, SD: 3, VT: 3 });
        } finally {
            rmSync(folder, { recursive: true });
            vi.restoreAllMocks();
        }
    });

    it('stops a deployment that would delete a live file', async () => {
        const folder = mkdtempSync(join(tmpdir(), 'daily-'));
        const run = (...more) => script.main([folder, '--states', 'SD', '--reuse-from', 'https://example.org/app/', ...more]);
        vi.stubEnv('USGS_API_KEY', 'refused');
        vi.stubEnv('GITHUB_OUTPUT', '');
        vi.spyOn(console, 'log').mockImplementation(() => {});
        vi.stubGlobal('setTimeout', fn => { queueMicrotask(fn); });
        try {
            vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 503 })));
            await expect(run('--reuse-only')).rejects.toThrow(/live files of: SD/);
            await expect(run()).rejects.toThrow(/live files of: SD/);
            vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 404 })));
            await expect(run('--reuse-only')).resolves.toBeUndefined();
        } finally {
            rmSync(folder, { recursive: true });
            vi.unstubAllEnvs();
            vi.restoreAllMocks();
        }
    });

    it('does not replace a good file with an empty or much smaller one', () => {
        const file = (gages, rated) => ({ gages: Array(gages).fill({}), percentiles: Object.fromEntries(Array.from({ length: rated }, (_, i) => [i, []])) });
        expect(script.problemWith(file(0, 0), null)).toBe('no gages');
        expect(script.problemWith(file(5, 0), null)).toBeNull();
        expect(script.problemWith(file(79, 79), file(100, 80))).toMatch(/only 79 gages/);
        expect(script.problemWith(file(100, 60), file(100, 80))).toMatch(/only 60 gages with percentiles/);
        expect(script.problemWith(file(90, 70), file(100, 80))).toBeNull();
    });
});
