// Which time series ("sensors") a site has for a parameter, and which one to show first.
// USGS gives every sensor its own time series ID, and lists daily statistics such as
// the daily mean as separate series that name the sensor they were computed from.

import { getFeatures, chunkIds, mapLimit } from './waterdata.js';

/**
 * @typedef {{ id: string, label: string|null, primary: boolean, hasMean: boolean,
 *             parameterCode: string, end: string|null }} Sensor
 * @typedef {{ sensors: Sensor[], means: Map<string, string> }} SiteSeries
 *   sensors are ordered best first; means maps a daily mean's series ID to its sensor's ID
 */

const _isSensor    = p => p.computation_period_identifier === 'Points';
const _isDailyMean = p => p.computation_period_identifier === 'Daily' && p.computation_identifier === 'Mean';

/**
 * Best first: the one USGS calls primary, then the one its daily means come from, then the
 * site's general series rather than one for a named part of it, then the latest.
 */
function _compareSensors(a, b) {
    return b.primary - a.primary
        || b.hasMean - a.hasMean
        || !b.label - !a.label
        || (b.end ?? '').localeCompare(a.end ?? '')
        || a.id.localeCompare(b.id);
}

/**
 * Look up the series of some sites.
 * @param {string[]} siteIds — e.g. ['USGS-03339000']; sent in batches
 * @param {{ parameterCode?: string }} [filter]
 * @returns {Promise<Map<string, SiteSeries>>} keyed by site ID; sites without series are left out
 */
export async function fetchSeries(siteIds, { parameterCode } = {}, options) {
    const batches  = chunkIds(siteIds, 100, encodeURIComponent(',').length);
    const features = (await mapLimit(batches, 2, ids => getFeatures('time-series-metadata', {
        monitoring_location_id: ids.join(','),
        ...(parameterCode && { parameter_code: parameterCode }),
        skipGeometry: true,
    }, options))).flat();

    const bySite = new Map();
    for (const { properties: p } of features) {
        if (!bySite.has(p.monitoring_location_id)) bySite.set(p.monitoring_location_id, { sensors: [], means: new Map() });
        const site = bySite.get(p.monitoring_location_id);
        if (_isSensor(p)) {
            site.sensors.push({
                id: p.id, parameterCode: p.parameter_code, primary: p.primary === 'Primary', end: p.end,
                label: p.web_description || p.sublocation_identifier || null, hasMean: false,
            });
        } else if (_isDailyMean(p) && p.parent_time_series_id) {
            site.means.set(p.id, p.parent_time_series_id);
        }
    }
    for (const { sensors, means } of bySite.values()) {
        const withMeans = new Set(means.values());
        sensors.forEach(s => { s.hasMean = withMeans.has(s.id); });
        sensors.sort(_compareSensors);
    }
    return bySite;
}

/** IDs of a site's sensors for one parameter, best first. @param {SiteSeries} [site] */
export function sensorIdsOf(site, parameterCode) {
    return (site?.sensors ?? []).filter(s => s.parameterCode === parameterCode).map(s => s.id);
}
