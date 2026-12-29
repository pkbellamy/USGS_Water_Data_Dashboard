import { PARAMETERS, getParamLabel, SITE_LIST_TIMEOUT_MS } from '../constants.js';
import { request } from './request.js';
import { parseRdbPercentiles, parseRdbRows } from '../utils/parse.js';

/**
 * @typedef {null | false | 'error' | Map<string, {P10: number, P25: number, P75: number, P90: number}>} PercentileData
 *
 * Represents the result of a historical percentile statistics request:
 *   - null    — not yet fetched (initial app state)
 *   - false   — fetch succeeded but no historical data exists for this site/parameter
 *   - 'error' — network or server error during fetch
 *   - Map     — success; keys are "MM-DD" strings, values are percentile thresholds
 *
 * Do NOT collapse null and false — they have distinct UI meanings:
 *   null  → no condition box rendered (loading state)
 *   false → "No historical data available" box rendered
 */

const BASE_IV  = 'https://waterservices.usgs.gov/nwis/iv/';
const BASE_STAT = 'https://waterservices.usgs.gov/nwis/stat/';
const BASE_SITE = 'https://waterservices.usgs.gov/nwis/site/';

/**
 * Fetch instantaneous-values data for one series.
 * Returns the parsed JSON response. Rejects as described for request().
 */
export async function fetchSiteTimeSeries(siteNumber, parameterCode, startDate, endDate, signal) {
    const url = `${BASE_IV}?format=json` +
        `&sites=${encodeURIComponent(siteNumber)}` +
        `&startDT=${encodeURIComponent(startDate)}` +
        `&endDT=${encodeURIComponent(endDate)}` +
        `&parameterCd=${encodeURIComponent(parameterCode)}` +
        `&siteStatus=all`;

    return request(url, r => r.json(), { signal });
}

/**
 * Fetch available IV parameters for a site using the Site Service metadata endpoint.
 * Returns a Map of paramCode → { name, unit, endDate } for known parameters only.
 * endDate is the latest reading ("YYYY-MM-DD") from any sensor, or null if not given.
 * Returns an empty Map if the site has no data or no recognized parameters.
 * Uses RDB metadata (bytes) rather than full IV data (MB).
 */
export async function fetchAvailableParameters(siteNumber, signal) {
    const url = `${BASE_SITE}?format=rdb` +
        `&sites=${encodeURIComponent(siteNumber)}` +
        `&outputDataTypeCd=iv&siteStatus=all`;

    const rdb = parseRdbRows(await request(url, r => r.text(), { signal }));
    if (!rdb) return new Map();

    const parmIdx = rdb.headers.indexOf('parm_cd');
    if (parmIdx === -1) return new Map();
    const endIdx = rdb.headers.indexOf('end_date');

    const result = new Map();
    for (const cols of rdb.rows) {
        const code = cols[parmIdx]?.trim();
        if (!code || !PARAMETERS[code]) continue;
        const endDate = cols[endIdx]?.trim() || null;
        const known   = result.get(code);
        if (!known) {
            result.set(code, { name: getParamLabel(code), unit: PARAMETERS[code].unit, endDate });
        } else if (!known.endDate || !endDate) {
            known.endDate = null;   // a sensor without an end date may still be running
        } else if (endDate > known.endDate) {
            known.endDate = endDate;
        }
    }
    return result;
}

/**
 * Fetch historical daily percentile stats from the USGS Statistics Service.
 * Returns a Map (keyed "MM-DD") on success, null if no data exists,
 * or the string 'error' on network/server failure.
 */
export async function fetchPercentileStats(siteCode, paramCode) {
    const url = `${BASE_STAT}?format=rdb` +
        `&sites=${encodeURIComponent(siteCode)}` +
        `&parameterCd=${encodeURIComponent(paramCode)}` +
        `&statReportType=daily&statTypeCd=all`;  // NOT P10,P25,P75,P90 — the service returns p90_va blank when P90 is requested by name

    const ctrl = new AbortController();
    const tid  = setTimeout(() => ctrl.abort(), 15_000);
    try {
        const resp = await fetch(url, { signal: ctrl.signal });
        if (!resp.ok) return 'error';
        return parseRdbPercentiles(await resp.text());
    } catch {
        return 'error';
    } finally {
        clearTimeout(tid);
    }
}

// Module-level session cache: stateCode → Promise<sites[]>
// Eliminates duplicate fetches when sidebar + map request the same state simultaneously.
const _siteCache = new Map();

/**
 * Fetch active IV-capable stream gages for a US state or territory.
 * Returns { code, name, lat, lon }[] sorted alphabetically by name.
 * Results are cached for the lifetime of the page session.
 * Throws if the HTTP request fails or the response contains no sites.
 * @param {string} stateCd — two-letter USGS state code (e.g. 'CA', 'PR')
 * @returns {Promise<Array<{code:string, name:string, lat:number, lon:number}>>}
 */
export function fetchSitesForState(stateCd) {
    if (_siteCache.has(stateCd)) return _siteCache.get(stateCd);
    const promise = _doFetchSitesForState(stateCd);
    _siteCache.set(stateCd, promise);
    promise.catch(() => _siteCache.delete(stateCd)); // retry on next call after failure
    return promise;
}

async function _doFetchSitesForState(stateCd) {
    const url = `${BASE_SITE}?format=rdb` +
        `&stateCd=${encodeURIComponent(stateCd)}` +
        `&hasDataTypeCd=iv&siteStatus=active&siteTypeCd=ST,ST-CA,ST-DCH,ST-TS`;

    const rdb = parseRdbRows(await request(url, r => r.text(), { timeoutMs: SITE_LIST_TIMEOUT_MS }));
    if (!rdb) throw new Error('No sites found for this state.');

    const { headers, rows } = rdb;
    const siteNoIdx = headers.indexOf('site_no');
    const nameIdx   = headers.indexOf('station_nm');
    const latIdx    = headers.indexOf('dec_lat_va');
    const lonIdx    = headers.indexOf('dec_long_va');

    if (siteNoIdx === -1 || nameIdx === -1)
        throw new Error('Unexpected response format from USGS site service.');

    const sites = rows
        .map(cols => ({
            code: cols[siteNoIdx]?.trim(),
            name: cols[nameIdx]?.trim(),
            lat:  latIdx  !== -1 ? parseFloat(cols[latIdx])  : NaN,
            lon:  lonIdx  !== -1 ? parseFloat(cols[lonIdx]) : NaN,
        }))
        .filter(s => s.code && s.name);

    if (sites.length === 0) throw new Error('No sites found for this state.');
    return sites.sort((a, b) => a.name.localeCompare(b.name));
}
