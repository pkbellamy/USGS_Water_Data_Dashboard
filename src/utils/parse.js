import { USGS_MISSING, QUALIFIER_CODES } from '../constants.js';
import { validReadings } from './stats.js';

/**
 * Parse a USGS RDB response body into headers and data rows.
 * Strips comment lines (starting with '#') and the RDB datatype row (index 1).
 * Returns { headers: string[], rows: string[][] }
 * Returns null if the response has fewer than 3 non-comment lines (no data rows).
 */
export function parseRdbRows(text) {
    const lines = text.split('\n').filter(l => !l.startsWith('#') && l.trim() !== '');
    if (lines.length < 3) return null;
    return {
        headers: lines[0].split('\t'),
        rows:    lines.slice(2).map(l => l.split('\t')),
    };
}

/**
 * Parse a single USGS IV API response into a series object.
 * Throws an Error with a user-facing message if the data is unusable.
 * Missing readings stay in `data` with value null and their qualifiers, so outages
 * can be drawn as gaps and explained; use validReadings() to exclude them.
 *
 * @param {object} data          — parsed USGS JSON response
 * @param {string} parameterCode — e.g. '00060'
 * @param {string} color         — hex color string for this series
 * @param {number} [seriesIndex] — which matching time series to use (default 0)
 * @returns {{ data, parameterCode, siteName, siteCode, tzLabel, color }}
 */
export function parseSeriesFromResponse(data, parameterCode, color, seriesIndex = 0) {
    const allMatchingSeries = data.value.timeSeries.filter(
        ts => ts.variable.variableCode[0].value === parameterCode
    );

    if (allMatchingSeries.length === 0) {
        throw new Error('No matching time series found for the selected parameter.');
    }

    const timeSeries = allMatchingSeries[Math.min(seriesIndex, allMatchingSeries.length - 1)];
    const siteInfo   = timeSeries.sourceInfo;
    const values     = timeSeries.values?.[0]?.value ?? [];

    const tzMatch = values[0]?.dateTime?.match(/([+-]\d{2}:\d{2}|Z)$/);
    const tzLabel = tzMatch ? tzMatch[1] : '';

    const chartData = values
        .map(v => {
            const value = parseFloat(v.value);
            return {
                date:       new Date(v.dateTime),
                value:      isNaN(value) || value === USGS_MISSING ? null : value,
                qualifiers: v.qualifiers || [],
            };
        });

    const validCount = validReadings(chartData).length;
    if (validCount === 0) {
        // Provisional/Approved describe review status, not why readings are missing
        const reasons = [...new Set(chartData.flatMap(d => d.qualifiers))]
            .filter(code => QUALIFIER_CODES[code] && code !== 'P' && code !== 'A')
            .map(code => QUALIFIER_CODES[code].short);
        throw new Error('No valid data points found for the selected parameters.' +
            (reasons.length ? ` USGS marked the readings as: ${reasons.join(', ')}.` : ''));
    }
    if (validCount === 1) {
        throw new Error('Only one data point found for the selected range. Please widen the date range.');
    }

    return {
        data: chartData,
        parameterCode,
        siteName: siteInfo.siteName,
        siteCode: siteInfo.siteCode[0].value,
        tzLabel,
        color,
    };
}

/**
 * Parse a USGS Statistics Service RDB response into a Map keyed by "MM-DD".
 * Each value is { P10, P25, P75, P90 } plus `max` / `min` (historical extremes for the day)
 * and `n` (years of data for the day) when the response includes max_va / min_va / count_nu (statTypeCd=all).
 * Returns null if the response is empty, missing required columns, or has no usable rows.
 *
 * Note: P10/P90 fall back to P25/P75 when absent (some sites only report inner percentiles).
 */
export function parseRdbPercentiles(text) {
    const lines = text.split('\n').filter(l => !l.startsWith('#') && l.trim() !== '');
    if (lines.length < 3) return null;

    const headers  = lines[0].split('\t');
    // lines[1] is the RDB format/type row — skip it
    const monthIdx = headers.indexOf('month_nu');
    const dayIdx   = headers.indexOf('day_nu');
    const p10Idx   = headers.indexOf('p10_va');
    const p25Idx   = headers.indexOf('p25_va');
    const p75Idx   = headers.indexOf('p75_va');
    const p90Idx   = headers.indexOf('p90_va');
    const maxIdx   = headers.indexOf('max_va');
    const minIdx   = headers.indexOf('min_va');
    const nIdx     = headers.indexOf('count_nu');

    if ([monthIdx, dayIdx, p10Idx, p25Idx, p75Idx, p90Idx].some(i => i === -1)) return null;

    const result = new Map();
    for (const line of lines.slice(2)) {
        const cols  = line.split('\t');
        const month = cols[monthIdx]?.padStart(2, '0');
        const day   = cols[dayIdx]?.padStart(2, '0');
        if (!month || !day) continue;

        const P10 = parseFloat(cols[p10Idx]);
        const P25 = parseFloat(cols[p25Idx]);
        const P75 = parseFloat(cols[p75Idx]);
        const P90 = parseFloat(cols[p90Idx]);

        // P25 and P75 are required (define the normal range)
        if (isNaN(P25) || isNaN(P75)) continue;

        const max = maxIdx === -1 ? NaN : parseFloat(cols[maxIdx]);
        const min = minIdx === -1 ? NaN : parseFloat(cols[minIdx]);
        const n   = nIdx   === -1 ? NaN : parseInt(cols[nIdx], 10);

        result.set(`${month}-${day}`, {
            P10: isNaN(P10) ? P25 : P10,
            P25,
            P75,
            P90: isNaN(P90) ? P75 : P90,
            ...(isNaN(max) ? {} : { max }),
            ...(isNaN(min) ? {} : { min }),
            ...(isNaN(n)   ? {} : { n }),
        });
    }

    return result.size > 0 ? result : null;
}
