import {
    PARAMETERS, STATE_FIPS, QUALIFIER_NAMES, SITE_LIST_TIMEOUT_MS, getParamLabel,
} from '../constants.js';
import { RequestError } from './request.js';
import { getFeatures, mapLimit } from './waterdata.js';
import { fetchSeries, sensorIdsOf } from './series.js';
import { fetchPercentiles, percentilesForSensor } from './percentiles.js';
import { readCache, writeCache } from './cache.js';
import { loadDailyFile } from './dailyFile.js';
import { gageZone, startOfDay } from '../utils/timezone.js';
import { validReadings } from '../utils/stats.js';

/**
 * @typedef {null | false | 'error' | Map<string, import('./percentiles.js').DayPercentiles>} PercentileData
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
 *
 * @typedef {{ id: string, code: string, name: string, lat: number, lon: number,
 *             zone: object, county?: string, huc?: string }} Site
 *   id is what the USGS API uses ('USGS-03339000'); code is the site number users know
 *
 * @typedef {{ date: Date, value: number|null, qualifiers: string[] }} Reading
 */

/** Remember a promise per key, but forget it if it fails so that the next call tries again. */
function _memoize(fn) {
    const known = new Map();
    return key => {
        if (!known.has(key)) {
            const promise = fn(key);
            known.set(key, promise);
            promise.catch(() => known.delete(key));
        }
        return known.get(key);
    };
}

// ── Sites ─────────────────────────────────────────────────────────────────────

function _toSite({ id, properties: p, geometry }) {
    const [lon, lat] = geometry?.coordinates ?? [NaN, NaN];
    return {
        id, lat, lon,
        code: p.monitoring_location_number,
        name: p.monitoring_location_name,
        zone: gageZone(p.time_zone_abbreviation, p.uses_daylight_savings === 'Y'),
    };
}

const _isUsgs = site => site.id.startsWith('USGS-');

/**
 * Look up one site by its number. A few sites belong to other agencies.
 * Rejects with a 'not-found' RequestError if there is none.
 * @type {(siteNumber: string) => Promise<Site>}
 */
const _fetchSite = _memoize(async siteNumber => {
    const features = await getFeatures('monitoring-locations', { monitoring_location_number: siteNumber });
    const feature  = features.find(_isUsgs) ?? features[0];
    if (!feature) {
        throw new RequestError('not-found', `USGS has no site ${siteNumber}. Check the site number.`, 'site not found');
    }
    return { ..._toSite(feature), county: feature.properties.county_name, huc: feature.properties.hydrologic_unit_code };
});

/** All series of one site. @type {(siteId: string) => Promise<import('./series.js').SiteSeries>} */
const _fetchSiteSeries = _memoize(async siteId =>
    (await fetchSeries([siteId])).get(siteId) ?? { sensors: [], means: new Map() });

/**
 * Find the parameters a site measures continuously.
 * Returns a Map of paramCode → { name, unit, endDate } for known parameters only, which is
 * empty if there are none. endDate is the day of the latest reading ("YYYY-MM-DD") from any
 * sensor, or null if not given.
 */
export async function fetchAvailableParameters(siteNumber) {
    const site = await _fetchSite(siteNumber);
    const { sensors } = await _fetchSiteSeries(site.id);

    const result = new Map();
    for (const { parameterCode: code, end } of sensors) {
        if (!PARAMETERS[code]) continue;
        const endDate = end?.slice(0, 10) ?? null;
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

// ── Readings ──────────────────────────────────────────────────────────────────

const WINDOW_DAYS = 365;   // USGS allows 1100 days per request, but a year is one page for most gages

/** Split a range of days into request-sized "start/end" times in UTC. */
function _timeWindows(startDate, endDate, zone) {
    const end     = startOfDay(endDate, zone, 1);   // the end date is included
    const windows = [];
    for (let days = 0, from = startOfDay(startDate, zone); from < end; days += WINDOW_DAYS) {
        const next = startOfDay(startDate, zone, days + WINDOW_DAYS);
        const to   = new Date(Math.min(next, end) - 1000);
        windows.push([from, to].map(d => d.toISOString().replace('.000Z', 'Z')).join('/'));
        from = next;
    }
    return windows;
}

function _toReading(p) {
    const value  = parseFloat(p.value);
    const status = p.approval_status === 'Approved' ? 'A' : 'P';
    return {
        date:       new Date(p.time),
        value:      Number.isFinite(value) ? value : null,
        qualifiers: [status, ...(p.qualifier ?? []).map(q => QUALIFIER_NAMES[q] ?? q)],
    };
}

/**
 * Fetch the readings of one parameter at one site, from every sensor that has any.
 * Dates are calendar days at the gage. Rejects as described for request().
 * @returns {Promise<{ site: Site, parameterCode: string,
 *                     series: Array<{ id: string, label: string, data: Reading[] }> }>}
 *   series starts with the one to show first
 */
export async function fetchSiteTimeSeries(siteNumber, parameterCode, startDate, endDate, signal) {
    const site = await _fetchSite(siteNumber);
    const [pages, sensors] = await Promise.all([
        mapLimit(_timeWindows(startDate, endDate, site.zone), 4, time => getFeatures('continuous', {
            monitoring_location_id: site.id, parameter_code: parameterCode, time,
            properties: 'time_series_id,time,value,approval_status,qualifier', skipGeometry: true,
        }, { signal })),
        // Only names and orders the sensors, so the chart does without it if it fails
        _fetchSiteSeries(site.id).then(s => s.sensors, () => []),
    ]);

    const bySensor = new Map();
    for (const { properties: p } of pages.flat()) {
        if (!bySensor.has(p.time_series_id)) bySensor.set(p.time_series_id, []);
        bySensor.get(p.time_series_id).push(_toReading(p));
    }

    const order  = sensors.map(s => s.id);
    const rank   = ({ id }) => (order.includes(id) ? order.indexOf(id) : order.length);
    const usable = s => validReadings(s.data).length > 1;
    const series = [...bySensor]
        .map(([id, data]) => ({
            id, data: data.sort((a, b) => a.date - b.date),
            label: sensors.find(s => s.id === id)?.label ?? getParamLabel(parameterCode),
        }))
        .sort((a, b) => usable(b) - usable(a) || rank(a) - rank(b));
    return { site, parameterCode, series };
}

// ── Percentiles ───────────────────────────────────────────────────────────────

const _fetchSitePercentiles = _memoize(async key => {
    const [siteNumber, parameterCode] = key.split('|');
    const site      = await _fetchSite(siteNumber);
    const series    = await _fetchSiteSeries(site.id);
    const sensorIds = sensorIdsOf(series, parameterCode);
    const found     = await fetchPercentiles(new Map([[site.id, sensorIds]]),
        { parameterCode, from: '01-01', to: '12-31' }, { series: new Map([[site.id, series]]), timeoutMs: 30_000 });
    return { list: found.get(site.id), sensorCount: sensorIds.length };
});

/**
 * Fetch historical percentiles of the daily mean for one sensor, for the whole year.
 * Returns a Map (keyed "MM-DD") on success, null if no data exists for this sensor,
 * or the string 'error' on network/server failure.
 */
export async function fetchPercentileStats(siteNumber, parameterCode, sensorId) {
    try {
        const { list, sensorCount } = await _fetchSitePercentiles(`${siteNumber}|${parameterCode}`);
        return percentilesForSensor(list, sensorId, sensorCount);
    } catch {
        return 'error';
    }
}

// ── Gages in a state ──────────────────────────────────────────────────────────

const STREAM_FILTER = {
    'filter-lang': 'cql-text',
    filter: "site_type_code IN ('ST','ST-CA','ST-DCH','ST-TS')",
};
const SITE_LIST_MAX_AGE_MS = 86_400_000;

/**
 * Ask USGS for the stream gages in a state with readings in the past half year.
 * @returns {Promise<Site[]>} sorted by name
 */
export async function listGages(stateCd, extraOptions) {
    const query   = { state_code: STATE_FIPS[stateCd], ...STREAM_FILTER };
    const options = { timeoutMs: SITE_LIST_TIMEOUT_MS, ...extraOptions };
    const [locations, latest] = await Promise.all([
        // Includes sites that closed long ago, so it takes the second request to tell which are active
        // Canadian provinces use some of the same codes: Saskatchewan is 10, like Delaware
        getFeatures('monitoring-locations', { ...query, country_code: 'US',
            properties: 'monitoring_location_number,monitoring_location_name,time_zone_abbreviation,uses_daylight_savings' }, options),
        getFeatures('latest-continuous', { ...query,
            time: 'P183D', properties: 'monitoring_location_id', skipGeometry: true }, options),
    ]);

    const active = new Set(latest.map(f => f.properties.monitoring_location_id));
    const byCode = new Map();
    for (const site of locations.filter(f => active.has(f.id)).map(_toSite)) {
        if (site.code && site.name && (!byCode.has(site.code) || _isUsgs(site))) byCode.set(site.code, site);
    }
    if (byCode.size === 0) throw new Error('No sites found for this state.');
    return [...byCode.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Get the active stream gages of a US state or territory, sorted by name: from the daily
 * file, else from an earlier visit, else from USGS. Kept for the page session.
 * Rejects if the request fails or there are none.
 * @type {(stateCd: string) => Promise<Site[]>} stateCd — two-letter code (e.g. 'CA', 'PR')
 */
export const fetchSitesForState = _memoize(async stateCd => {
    const saved = (await loadDailyFile(stateCd))?.gages ?? await readCache(`sites/${stateCd}`, SITE_LIST_MAX_AGE_MS);
    if (saved) return saved;
    const sites = await listGages(stateCd);
    writeCache(`sites/${stateCd}`, sites);
    return sites;
});
