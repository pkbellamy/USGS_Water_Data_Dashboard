// Current conditions for the browse map: the latest reading of every gage in a state,
// rated against the percentiles for the day.
//
// Readings come from one request per state. Percentiles come from the daily file (see
// dailyFile.js). If that is missing or does not cover the day, the map asks the Statistics
// API instead, and only for gages in view.

import { STATE_FIPS } from '../constants.js';
import { getFeatures, chunk, mapLimit } from './waterdata.js';
import { fetchSeries, sensorIdsOf } from './series.js';
import { fetchPercentiles, percentilesForSensor, packPercentiles, unpackPercentiles } from './percentiles.js';
import { readCache, writeCache } from './cache.js';
import { loadDailyFile } from './dailyFile.js';
import { classifyCondition } from '../utils/stats.js';
import { toMonthDay } from '../utils/timezone.js';

const DISCHARGE   = '00060';
const GAGE_HEIGHT = '00065';
const LOOKBACK    = 'PT3H';   // long enough for two readings from gages that report hourly

/**
 * @typedef {{ value: number, date: Date, trend: 'rising'|'falling'|'steady', paramCode: string,
 *             sensorId: string, sensorIds: string[] }} MapReading
 */

/**
 * Two-point trend: the latest reading against the one before it. The 2% relative / 0.05
 * absolute threshold is more sensitive than the 5% / 10-point window in utils/stats.js,
 * where a longer series is expected.
 */
function _trend(latest, prior) {
    if (prior === undefined) return 'steady';
    const delta  = latest - prior;
    const thresh = Math.max(Math.abs(latest) * 0.02, 0.05);
    return delta > thresh ? 'rising' : delta < -thresh ? 'falling' : 'steady';
}

/**
 * Latest reading of every gage in a state: streamflow, or gage height for gages that have
 * reported no streamflow.
 * @param {import('./dailyFile.js').DailyFile['sensors']} knownSensors
 * @returns {Promise<Map<string, MapReading>>} keyed by site ID
 */
async function _fetchLatest(state, knownSensors) {
    const features = await getFeatures('continuous', {
        state_code: STATE_FIPS[state], parameter_code: `${DISCHARGE},${GAGE_HEIGHT}`, time: LOOKBACK,
        properties: 'monitoring_location_id,parameter_code,time_series_id,time,value', skipGeometry: true,
    });

    // site ID → parameter code → sensor ID → readings, without missing ones
    const sites = new Map();
    const child = (map, key, make) => { if (!map.has(key)) map.set(key, make()); return map.get(key); };
    for (const { properties: p } of features) {
        const value = parseFloat(p.value);
        if (!Number.isFinite(value)) continue;
        const params = child(sites, p.monitoring_location_id, () => new Map());
        child(child(params, p.parameter_code, () => new Map()), p.time_series_id, () => [])
            .push({ value, date: new Date(p.time) });
    }

    const chosen = [...sites].map(([siteId, params]) => {
        const paramCode = params.has(DISCHARGE) ? DISCHARGE : GAGE_HEIGHT;
        return { siteId, paramCode, sensors: params.get(paramCode) };
    });

    // Where a gage has several sensors, show the same one that its chart shows first
    const unknown = chosen.filter(c => c.sensors.size > 1 && !knownSensors[c.siteId]?.[c.paramCode]).map(c => c.siteId);
    const looked  = new Map((await mapLimit(chunk(unknown, 100), 2,
        ids => fetchSeries(ids).catch(() => new Map()))).flatMap(found => [...found]));

    return new Map(chosen.map(({ siteId, paramCode, sensors }) => {
        const order    = knownSensors[siteId]?.[paramCode] ?? sensorIdsOf(looked.get(siteId), paramCode);
        const sensorId = order.find(id => sensors.has(id)) ?? [...sensors.keys()][0];
        const [latest, prior] = sensors.get(sensorId).sort((a, b) => b.date - a.date);
        return [siteId, {
            value: latest.value, date: latest.date, trend: _trend(latest.value, prior?.value),
            // Sensors that are offline count too: percentiles may belong to one of them
            paramCode, sensorId, sensorIds: [...new Set([...order, ...sensors.keys()])],
        }];
    }));
}

/**
 * Condition of a gage from its reading and percentiles.
 * Only streamflow is rated. Zero or reverse flow is "not flowing"; a gage height of zero
 * or less is an ordinary reading.
 */
function _rate(reading, monthDay, percentiles) {
    if (reading.paramCode !== DISCHARGE) return 'not-ranked';
    if (reading.value <= 0) return 'not-flowing';
    const days = percentilesForSensor(percentiles, reading.sensorId, reading.sensorIds.length);
    return classifyCondition(reading.value, days?.get(monthDay)) ?? 'not-ranked';
}

/**
 * Get the current condition of every given gage in a state.
 * A gage whose percentiles are not in the daily file gets the condition 'rating'; pass it
 * to rateGages when it is in view. Rejects if the readings could not be loaded.
 * @param {string} state
 * @param {import('./usgs.js').Site[]} sites
 * @returns {Promise<Map<string, object>>} keyed by site code
 */
export async function fetchStateConditions(state, sites) {
    const file     = await loadDailyFile(state);
    const readings = await _fetchLatest(state, file?.sensors ?? {});

    return new Map(sites.map(({ id, code, zone }) => {
        const reading = readings.get(id);
        if (!reading) return [code, { condition: 'no-data' }];
        const monthDay    = toMonthDay(reading.date, zone);
        const needsRating = reading.paramCode === DISCHARGE && reading.value > 0 && !file?.days.includes(monthDay);
        const packed      = file?.percentiles[id];
        return [code, {
            ...reading,
            condition: needsRating ? 'rating' : _rate(reading, monthDay, packed && unpackPercentiles(packed)),
        }];
    }));
}

/**
 * Rate gages from the Statistics API, for those the daily file does not cover.
 * Answers are kept between visits, because percentiles change at most daily.
 * @param {string} state
 * @param {Array<{ id: string, code: string, zone: object } & MapReading>} gages
 * @returns {Promise<Map<string, string>>} site code → condition; rejects if a request fails
 */
export async function rateGages(state, gages) {
    const byDay = new Map();   // usually one day, or two around midnight
    for (const gage of gages) {
        const monthDay = toMonthDay(gage.date, gage.zone);
        if (!byDay.has(monthDay)) byDay.set(monthDay, []);
        byDay.get(monthDay).push(gage);
    }

    const result = new Map();
    for (const [monthDay, list] of byDay) {
        const key     = `percentiles/${state}/${monthDay}`;
        const saved   = await readCache(key, 86_400_000) ?? {};
        const missing = list.filter(g => !(g.id in saved));
        if (missing.length > 0) {
            const found = await fetchPercentiles(new Map(missing.map(g => [g.id, g.sensorIds])),
                { parameterCode: DISCHARGE, from: monthDay, to: monthDay });
            for (const { id } of missing) saved[id] = packPercentiles(found.get(id) ?? []);
            await writeCache(key, saved);
        }
        for (const gage of list) result.set(gage.code, _rate(gage, monthDay, unpackPercentiles(saved[gage.id])));
    }
    return result;
}
