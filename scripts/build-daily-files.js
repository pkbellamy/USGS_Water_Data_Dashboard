// Writes one file per state with its gages and the next days' streamflow percentiles, for
// the browse map. See src/api/dailyFile.js for the format. Run by .github/workflows/deploy.yml.
//
//   node scripts/build-daily-files.js <folder> [--reuse-from <site URL>] [--reuse-only] [--states DE,RI]
//
// --reuse-from downloads the files that are live now, so that a state that fails keeps its
// last good file. --reuse-only stops after that, for deployments that are not the daily run.
// A deployment replaces the whole site, so the script fails rather than drop a live file that
// it could not download.
// The API key is read from USGS_API_KEY. Without one, only a state or two fit in the hourly
// limit, so on GitHub the script then only reuses files.

import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { STATE_FIPS } from '../src/constants.js';
import { listGages } from '../src/api/usgs.js';
import { fetchSeries, sensorIdsOf } from '../src/api/series.js';
import { fetchPercentiles, packPercentiles } from '../src/api/percentiles.js';
import { mapLimit } from '../src/api/waterdata.js';

const DISCHARGE   = '00060';
const GAGE_HEIGHT = '00065';
const DAYS_AHEAD  = 7;      // so that a few late or failed runs do no harm
const REUSE_TRIES = 3;
const RETRY_AFTER_MS = 5_000;
const MIN_SHARE   = 0.8;    // a file that lost more than a fifth of its gages is not trusted

/** Days to cover, starting yesterday because the day changes later in the west than in UTC. */
export function daysToCover(now) {
    return Array.from({ length: DAYS_AHEAD + 2 }, (_, i) =>
        new Date(now.getTime() + (i - 1) * 86_400_000).toISOString().slice(5, 10));
}

/** Split days into ranges that do not cross the new year, which USGS answers with nothing. */
export function dayRanges(days) {
    const newYear = days.indexOf('01-01');
    const parts   = newYear > 0 ? [days.slice(0, newYear), days.slice(newYear)] : [days];
    return parts.map(part => ({ from: part[0], to: part.at(-1) }));
}

/** @returns {Promise<import('../src/api/dailyFile.js').DailyFile>} rejects if any request fails */
export async function buildState(state, now, options) {
    const gages  = await listGages(state, options);
    const series = await fetchSeries(gages.map(g => g.id), {}, options);

    const sensors = {}, flowSensors = new Map();
    for (const [siteId, site] of series) {
        for (const code of [DISCHARGE, GAGE_HEIGHT]) {
            const ids = sensorIdsOf(site, code);
            if (ids.length > 1) (sensors[siteId] ??= {})[code] = ids;
            if (ids.length > 0 && code === DISCHARGE) flowSensors.set(siteId, ids);
        }
    }

    const days = daysToCover(now), merged = new Map();
    for (const range of dayRanges(days)) {
        const found = await fetchPercentiles(flowSensors, { parameterCode: DISCHARGE, ...range }, { series, ...options });
        for (const [siteId, list] of found) {
            const known = merged.get(siteId) ?? [];
            for (const { sensorId, days: more } of list) {
                const same = known.find(k => k.sensorId === sensorId);
                if (same) more.forEach((value, day) => same.days.set(day, value));
                else known.push({ sensorId, days: more });
            }
            merged.set(siteId, known);
        }
    }

    return {
        generated: now.toISOString(), gages, sensors, days,
        percentiles: Object.fromEntries([...merged].map(([siteId, list]) => [siteId, packPercentiles(list)])),
    };
}

/** Why a new file must not replace the old one, or null if it may. */
export function problemWith(file, previous) {
    const count = f => [f.gages.length, Object.keys(f.percentiles).length];
    const [gages, rated] = count(file);
    if (gages === 0) return 'no gages';
    if (!previous) return null;
    const [oldGages, oldRated] = count(previous);
    if (gages < oldGages * MIN_SHARE) return `only ${gages} gages, was ${oldGages}`;
    if (rated < oldRated * MIN_SHARE) return `only ${rated} gages with percentiles, was ${oldRated}`;
    return null;
}

/**
 * Copy the live files to the folder.
 * @returns {Promise<string[]>} the states whose file may be live but could not be downloaded
 */
export async function reuseLiveFiles(folder, siteUrl, states, retryAfterMs = RETRY_AFTER_MS) {
    const absent = [], unread = [];
    await mapLimit(states, 6, async state => {
        for (let tries = 1; ; tries++) {
            let status, problem;
            try {
                const response = await fetch(new URL(`daily/${state}.json`, siteUrl), { signal: AbortSignal.timeout(30_000) });
                status = response.status;
                if (!response.ok) throw new Error(`answered ${status}`);
                status = null;   // a download that breaks off says nothing about the file
                const text = await response.text();
                status = response.status;
                if (!JSON.parse(text).gages?.length) throw new Error('has no gages');
                await writeFile(join(folder, `${state}.json`), text);
                return;
            } catch (error) { problem = error.message; }
            if (tries < REUSE_TRIES) {
                await new Promise(r => setTimeout(r, retryAfterMs));
                continue;
            }
            console.log(`::warning::The live file of ${state} was not reused: ${problem}`);
            // 404: there is nothing to lose. A damaged file is not worth keeping either.
            (status === 404 || status === 200 ? absent : unread).push(state);
            return;
        }
    });
    console.log(`Reused ${states.length - absent.length - unread.length} of ${states.length} live files.`);
    return unread;
}

/** Tell the workflow how many states were updated. It fails the run, after publishing, if none were. */
async function _report(updated) {
    if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `updated=${updated}\n`);
}

export async function main(args) {
    const folder = args[0];
    const valueOf = flag => (args.includes(flag) ? args[args.indexOf(flag) + 1] : null);
    if (!folder || folder.startsWith('--')) throw new Error('Name the folder to write to.');
    const states = valueOf('--states')?.split(',') ?? Object.keys(STATE_FIPS);

    await mkdir(folder, { recursive: true });
    const unread = valueOf('--reuse-from') ? await reuseLiveFiles(folder, valueOf('--reuse-from'), states) : [];
    const stopIfLost = lost => {
        if (lost.length) throw new Error(`Deploying now would delete the live files of: ${lost.join(', ')}. Run the workflow again.`);
    };
    if (args.includes('--reuse-only')) return stopIfLost(unread);

    const key     = process.env.USGS_API_KEY;
    const options = key ? { headers: { 'X-Api-Key': key } } : {};
    if (!key && process.env.CI) {
        console.log('::warning::USGS_API_KEY is not set, so the daily files were not updated.');
        stopIfLost(unread);
        await _report(0);
        return;
    }

    const now = new Date(), failed = [];
    for (const state of states) {   // one at a time, to go easy on USGS
        const path = join(folder, `${state}.json`);
        try {
            const previous = await readFile(path, 'utf8').then(JSON.parse, () => null);
            const file     = await buildState(state, now, options);
            const problem  = problemWith(file, previous);
            if (problem) throw new Error(problem);
            await writeFile(path, JSON.stringify(file));
            console.log(`${state}: ${file.gages.length} gages, ${Object.keys(file.percentiles).length} with percentiles`);
        } catch (error) {
            failed.push(state);
            console.log(`::warning::${state} kept its previous file, if any: ${error.message}`);
            if (error.kind === 'rate-limit') {
                failed.push(...states.slice(states.indexOf(state) + 1));
                break;   // the remaining states would fail too
            }
        }
    }
    // Files that did succeed are still published, so this does not fail the deployment
    if (failed.length) console.log(`::warning::Not updated: ${failed.join(', ')}`);
    stopIfLost(failed.filter(state => unread.includes(state)));
    await _report(states.length - failed.length);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main(process.argv.slice(2));
