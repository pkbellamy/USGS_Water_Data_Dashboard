// Checks that the live site and everything it depends on still work, and exits with 1 if
// not. Run twice a day by .github/workflows/monitor.yml.
//
//   node scripts/check-site.js <site URL>
//
// Makes 6 or so requests to USGS through the app's own code, so a change in the answers
// is noticed too. USGS_API_KEY is optional. The checks of the repository's schedules
// need GITHUB_REPOSITORY and are skipped without it.

import { pathToFileURL } from 'node:url';
import { STATE_FIPS, USGS_API_BASE } from '../src/constants.js';
import { fetchPercentileStats, fetchSiteTimeSeries, listGages } from '../src/api/usgs.js';
import { mapLimit } from '../src/api/waterdata.js';

const DAY_MS           = 86_400_000;
const MAX_FILE_AGE     = 3;    // days; the files stay usable for about a week
const INACTIVITY_LIMIT = 60;   // days until GitHub turns scheduled workflows off
const INACTIVITY_WARN  = 50;
const RETRY_AFTER_MS   = 60_000;

// A long-running gage with streamflow all year: Vermilion River near Danville, IL
const GAGE = '03339000';

const isoDay = time => new Date(time).toISOString().slice(0, 10);

async function get(url, options) {
    const response = await fetch(url, { signal: AbortSignal.timeout(30_000), ...options });
    if (!response.ok) throw new Error(`${url} answered ${response.status}`);
    return response;
}

/** The page loads, and so do its script and stylesheet. */
export async function checkPage(siteUrl) {
    const html  = await (await get(siteUrl)).text();
    const files = [...html.matchAll(/(?:src|href)="([^"]*\/assets\/[^"]+)"/g)].map(m => m[1]);
    if (!files.some(f => f.endsWith('.js')) || !files.some(f => f.endsWith('.css'))) {
        throw new Error('The page does not name its script and stylesheet');
    }
    for (const file of [...files, 'us-states.json']) await (await get(new URL(file, siteUrl))).arrayBuffer();
}

/** Every state has a daily map file that is not too old. */
export async function checkDailyFiles(siteUrl, now = Date.now()) {
    const missing = [], old = [];
    await mapLimit(Object.keys(STATE_FIPS), 6, async state => {
        const file = await get(new URL(`daily/${state}.json`, siteUrl)).then(r => r.json()).catch(() => null);
        if (!file) missing.push(state);
        else if (!(now - Date.parse(file.generated) <= MAX_FILE_AGE * DAY_MS)) old.push(state);
    });
    const problems = [
        missing.length && `missing: ${missing.sort().join(', ')}`,
        old.length     && `not updated for ${MAX_FILE_AGE} days: ${old.sort().join(', ')}`,
    ].filter(Boolean);
    if (problems.length) throw new Error(`Daily map files ${problems.join('; ')}. See the latest run of deploy.yml.`);
}

/** Readings, site details and sensors arrive and are recent. */
export async function checkReadings(now = Date.now()) {
    const { site, series } = await fetchSiteTimeSeries(GAGE, '00060', isoDay(now - 2 * DAY_MS), isoDay(now));
    if (!site.name || !Number.isFinite(site.lat)) throw new Error('The site details are incomplete');
    const newest = Math.max(...(series[0]?.data ?? []).filter(d => d.value !== null).map(d => d.date.getTime()));
    if (!(now - newest < DAY_MS)) throw new Error(`Gage ${GAGE} has no reading from the last day`);
}

export async function checkPercentiles() {
    const days = await fetchPercentileStats(GAGE, '00060', undefined);
    if (days === 'error') throw new Error('The request failed');
    if (!(days?.size >= 365)) throw new Error(`Gage ${GAGE} has percentiles for ${days?.size ?? 0} days`);
}

export async function checkGageList() {
    const gages = await listGages('DE');
    if (gages.length < 5) throw new Error(`Delaware has only ${gages.length} gages`);
}

/** The daily run is on, and will not be turned off soon for lack of activity. */
export async function checkSchedules(repository, token, now = Date.now()) {
    const api = path => get(`https://api.github.com/repos/${repository}${path}`,
        { headers: { Accept: 'application/vnd.github+json', ...(token && { Authorization: `Bearer ${token}` }) } }).then(r => r.json());

    const { state } = await api('/actions/workflows/deploy.yml');
    if (state !== 'active') throw new Error(`The daily run is turned off (${state}). Run: gh workflow enable deploy.yml`);

    const idle = Math.floor((now - Date.parse((await api('')).pushed_at)) / DAY_MS);
    if (idle >= INACTIVITY_WARN) {
        throw new Error(`Nothing has been pushed for ${idle} days. After ${INACTIVITY_LIMIT}, GitHub turns off ` +
            'the daily run and this check. Push a commit to prevent that.');
    }
}

/**
 * Send the key with USGS requests, and fail if USGS stops letting browsers read its
 * answers, which would not otherwise show outside a browser.
 */
function prepareFetch(siteUrl, key) {
    const plainFetch = globalThis.fetch;
    globalThis.fetch = async (url, options = {}) => {
        if (!String(url).startsWith(USGS_API_BASE)) return plainFetch(url, options);
        const headers  = { ...options.headers, Origin: new URL(siteUrl).origin, ...(key && { 'X-Api-Key': key }) };
        const response = await plainFetch(url, { ...options, headers });
        if (response.ok && !response.headers.has('access-control-allow-origin')) {
            throw new Error('USGS no longer allows requests from other websites');
        }
        return response;
    };
}

/** Run a check, and once more after a pause if it fails. @returns {Promise<string|null>} what is wrong */
export async function attempt(check, retryAfterMs = RETRY_AFTER_MS) {
    try { await check(); return null; } catch { /* try again */ }
    await new Promise(r => setTimeout(r, retryAfterMs));
    try { await check(); return null; } catch (error) { return error.message; }
}

async function main([siteUrl]) {
    if (!siteUrl) throw new Error('Name the address of the site.');
    const { USGS_API_KEY, GITHUB_REPOSITORY, GITHUB_TOKEN } = process.env;
    prepareFetch(siteUrl, USGS_API_KEY);

    const checks = {
        'Site':                () => checkPage(siteUrl),
        'Daily map files':     () => checkDailyFiles(siteUrl),
        'USGS readings':       () => checkReadings(),
        'USGS percentiles':    () => checkPercentiles(),
        'USGS gage list':      () => checkGageList(),
        ...(GITHUB_REPOSITORY && { 'Schedules': () => checkSchedules(GITHUB_REPOSITORY, GITHUB_TOKEN) }),
    };
    for (const [name, check] of Object.entries(checks)) {
        const problem = await attempt(check);
        console.log(problem ? `::error title=${name}::${problem}` : `${name}: OK`);
        if (problem) process.exitCode = 1;
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main(process.argv.slice(2));
