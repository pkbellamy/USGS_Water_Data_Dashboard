import { QUALIFIER_CODES } from '../constants.js';
import { validReadings } from './stats.js';

/** Series of a fetchSiteTimeSeries result that can be drawn, as { index, label } for the method buttons. */
export function usableSeries({ series }) {
    return series
        .map(({ label, data }, index) => ({ index, label, data }))
        .filter(s => validReadings(s.data).length > 1)
        .map(({ index, label }) => ({ index, label }));
}

/**
 * Turn one series of a fetchSiteTimeSeries result into a series for the chart.
 * Throws an Error with a user-facing message if the data is unusable.
 * Missing readings stay in `data` with value null and their qualifiers, so outages
 * can be drawn as gaps and explained; use validReadings() to exclude them.
 *
 * @param {object} response — must have at least one series
 * @param {string} color    — hex color string for this series
 * @param {number} [index]  — which series to use (default 0)
 */
export function toChartSeries({ site, parameterCode, series }, color, index = 0) {
    const { id, data } = series[index];
    const validCount   = validReadings(data).length;
    if (validCount === 0) {
        // Provisional/Approved describe review status, not why readings are missing
        const reasons = [...new Set(data.flatMap(d => d.qualifiers))]
            .filter(code => QUALIFIER_CODES[code] && code !== 'P' && code !== 'A')
            .map(code => QUALIFIER_CODES[code].short);
        throw new Error('No valid data points found for the selected parameters.' +
            (reasons.length ? ` USGS marked the readings as: ${reasons.join(', ')}.` : ''));
    }
    if (validCount === 1) {
        throw new Error('Only one data point found for the selected range. Please widen the date range.');
    }
    return {
        data, parameterCode, color,
        sensorId: id, siteName: site.name, siteCode: site.code, zone: site.zone,
    };
}
