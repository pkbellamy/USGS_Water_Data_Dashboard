// Historical percentiles for each day of the year, from the USGS Statistics API.
// The browse map, the statistics panel and scripts/build-daily-files.js all use this
// parser, so a gage is always rated by the same rules.

import { getNormals, chunkIds, mapLimit } from './waterdata.js';
import { fetchSeries } from './series.js';
import { MIN_RANK_YEARS } from '../constants.js';

/**
 * @typedef {{ P10: number, P25: number, P75: number, P90: number, min?: number, max?: number, n?: number }} DayPercentiles
 * @typedef {{ sensorId: string|null, days: Map<string, DayPercentiles> }} SensorPercentiles
 *   days is keyed "MM-DD"; sensorId is null if the sensor behind the daily means is not known
 */

const BATCH       = 50;
const ID_CHARS    = '&monitoring_location_id='.length;   // repeated for every site
const CONCURRENCY = 3;
const TIMEOUT_MS  = 60_000;

/**
 * Combine the separate results for one series into one entry per day.
 * P25 and P75 are required, because they define the normal range. P10 and P90 fall back
 * to them, because USGS leaves the outer percentiles out of short records.
 */
function _parseDays(values) {
    const raw = new Map();
    for (const v of values) {
        if (v.time_of_year_type !== 'day_of_year') continue;
        if (!raw.has(v.time_of_year)) raw.set(v.time_of_year, {});
        const day = raw.get(v.time_of_year);
        if (v.computation === 'percentile') {
            v.percentiles.forEach((p, i) => { day[`P${p}`] = parseFloat(v.values[i]); });
            day.n = v.sample_count;
        } else if (v.computation === 'minimum') {
            day.min = parseFloat(v.value);
        } else if (v.computation === 'maximum') {
            day.max = parseFloat(v.value);
        }
    }

    const days = new Map();
    for (const [monthDay, { P10, P25, P75, P90, min, max, n }] of raw) {
        if (!Number.isFinite(P25) || !Number.isFinite(P75)) continue;
        days.set(monthDay, {
            P10: Number.isFinite(P10) ? P10 : P25, P25, P75, P90: Number.isFinite(P90) ? P90 : P75,
            ...(Number.isFinite(min) && { min }), ...(Number.isFinite(max) && { max }), ...(Number.isFinite(n) && { n }),
        });
    }
    // February 29 has a quarter of the years of other days, too few to rank most gages by
    const feb28 = days.get('02-28'), feb29 = days.get('02-29');
    if (feb28 && !(feb29 && (feb29.n ?? MIN_RANK_YEARS) >= MIN_RANK_YEARS)) days.set('02-29', feb28);
    return days;
}

/**
 * Parse observationNormals features. USGS also has percentiles of the daily minimum and
 * maximum for many gages; only those of the daily mean are used.
 * @returns {Map<string, Array<{ meanId: string, days: Map<string, DayPercentiles> }>>} keyed by site ID
 */
export function parseNormals(features, parameterCode) {
    const bySite = new Map();
    for (const { properties } of features) {
        const series = properties.data
            .filter(d => d.parameter_code === parameterCode && d.parent_statistic_id === '00003')
            .map(d => ({ meanId: d.parent_time_series_id, days: _parseDays(d.values) }))
            .filter(s => s.days.size > 0);
        if (series.length > 0) bySite.set(properties.monitoring_location_id, series);
    }
    return bySite;
}

/**
 * Get percentiles for a range of days, which may not cross the new year.
 * @param {Map<string, string[]>} sensorIds — the sensors in use at each site, keyed by site ID
 * @param {{ parameterCode: string, from: string, to: string }} query — days as "MM-DD"
 * @returns {Promise<Map<string, SensorPercentiles[]>>} keyed by site ID; sites without percentiles are left out
 */
export async function fetchPercentiles(sensorIds, { parameterCode, from, to }, { series, ...options } = {}) {
    const batches = await mapLimit(chunkIds([...sensorIds.keys()], BATCH, ID_CHARS), CONCURRENCY, async siteIds => {
        const normals = parseNormals(await getNormals({
            monitoring_location_id: siteIds,
            parameter_code: parameterCode, start_date: from === '02-29' ? '02-28' : from, end_date: to, normal_type: 'DOY',
            computation_type: ['percentile', 'minimum', 'maximum'],
        }, { timeoutMs: TIMEOUT_MS, ...options }), parameterCode);

        // With one sensor and one daily mean there is nothing to tell apart
        const unclear = [...normals].filter(([id, list]) => list.length > 1 || sensorIds.get(id).length > 1).map(([id]) => id);
        const known   = series ?? (unclear.length ? await fetchSeries(unclear, { parameterCode }, options) : new Map());

        return [...normals].map(([id, list]) => [id, list.map(({ meanId, days }) =>
            ({ sensorId: known.get(id)?.means.get(meanId) ?? null, days }))]);
    });
    return new Map(batches.flat());
}

/**
 * Pick the percentiles that belong to one sensor. A gage is left unrated rather than rated
 * against another sensor's history.
 * @param {SensorPercentiles[]|undefined} list
 * @param {string} sensorId
 * @param {number} sensorCount — sensors in use at the site for this parameter
 * @returns {Map<string, DayPercentiles>|null}
 */
export function percentilesForSensor(list, sensorId, sensorCount) {
    const match = list?.find(p => p.sensorId === sensorId);
    if (match) return match.days;
    return list?.length === 1 && sensorCount === 1 ? list[0].days : null;
}

// ── Compact form for the daily files and the browser cache ───────────────────

const FIELDS = ['P10', 'P25', 'P75', 'P90', 'min', 'max', 'n'];

/** @param {SensorPercentiles[]} list */
export function packPercentiles(list) {
    return list.map(({ sensorId, days }) =>
        [sensorId, Object.fromEntries([...days].map(([day, p]) => [day, FIELDS.map(f => p[f] ?? null)]))]);
}

export function unpackPercentiles(packed) {
    return packed.map(([sensorId, days]) => ({
        sensorId,
        days: new Map(Object.entries(days).map(([day, values]) =>
            [day, Object.fromEntries(FIELDS.map((f, i) => [f, values[i]]).filter(([, v]) => v !== null))])),
    }));
}
