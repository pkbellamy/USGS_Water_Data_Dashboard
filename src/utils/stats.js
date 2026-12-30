import { startOfDay, toDay } from './timezone.js';
import { MIN_RANK_YEARS } from '../constants.js';

/**
 * Drop missing readings (value === null) from a series.
 * Series data keeps them so the chart can show a gap; anything that calculates with
 * or exports the values should use this first.
 */
export function validReadings(data) {
    return data.filter(d => d.value !== null);
}

/**
 * Determine the trend direction of a data series using a rolling-window approach.
 * Compares the mean of the most recent 10% of points against the prior 10%.
 * Returns { direction, arrow, cssClass }.
 *
 * NOTE — design intent: this function expects a longer series (≥10 points) and uses a
 * 5% relative threshold over a 10%-window sample. The browse map (_trend in
 * api/conditions.js) uses a different two-point delta with a 2%/0.05 absolute threshold
 * because only two readings are available in its short lookback window.
 * Both implementations are intentionally divergent.
 */
export function calculateTrend(data) {
    if (data.length < 10) return { direction: 'Steady', arrow: '→', cssClass: 'trend-steady' };
    const n      = Math.max(2, Math.floor(data.length * 0.1));
    const recent = data.slice(-n).map(d => d.value);
    const prior  = data.slice(-n * 2, -n).map(d => d.value);
    if (prior.length === 0) return { direction: 'Steady', arrow: '→', cssClass: 'trend-steady' };
    const recentMean = recent.reduce((a, b) => a + b, 0) / recent.length;
    const priorMean  = prior.reduce((a, b) => a + b, 0) / prior.length;
    if (priorMean === 0) {
        if (recentMean > 0)  return { direction: 'Rising',  arrow: '↑', cssClass: 'trend-rising'  };
        if (recentMean < 0)  return { direction: 'Falling', arrow: '↓', cssClass: 'trend-falling' };
        return { direction: 'Steady', arrow: '→', cssClass: 'trend-steady' };
    }
    const pct = (recentMean - priorMean) / Math.abs(priorMean) * 100;
    if (pct > 5)  return { direction: 'Rising',  arrow: '↑', cssClass: 'trend-rising'  };
    if (pct < -5) return { direction: 'Falling', arrow: '↓', cssClass: 'trend-falling' };
    return { direction: 'Steady', arrow: '→', cssClass: 'trend-steady' };
}

/**
 * Build an array of { date, P10, P25, P75, P90 } for each calendar day in [xStart, xEnd].
 * Looks up each day in pctMap (keyed by "MM-DD"); days with no entry are skipped.
 * Days begin at midnight in `zone`, the gage's time zone. The last day's values also get an
 * entry at xEnd, so that the bands reach the end of the chart.
 */
export function buildPercentileBandData(xStart, xEnd, pctMap, zone) {
    const result = [];
    let skipped = 0;
    const first = toDay(xStart, zone);
    for (let i = 0, date = startOfDay(first, zone); date <= xEnd; date = startOfDay(first, zone, ++i)) {
        const p = pctMap.get(toDay(date, zone).slice(5));
        if (p) result.push({ date, P10: p.P10, P25: p.P25, P75: p.P75, P90: p.P90 });
        else skipped++;
        if (p && date < xEnd && startOfDay(first, zone, i + 1) > xEnd) result.push({ ...result.at(-1), date: xEnd });
    }
    return { data: result, hasGaps: skipped > 0 };
}

/**
 * Classify a measured value against historical percentile thresholds.
 * Returns one of: 'high' | 'much-above' | 'above' | 'normal' | 'below' | 'much-below' | 'low'
 * 'high' means the value exceeds the historical maximum for this day of year
 * (pct.max); 'low' means it is below the historical minimum (pct.min). Each is
 * only returned when its bound is present.
 * Returns null if pct is falsy, value is not a finite number, or the gage is not
 * rankable: pct.n (years of data for this day) is present and below MIN_RANK_YEARS.
 */
export function classifyCondition(value, pct) {
    if (!pct || !isFinite(value)) return null;
    if (Number.isFinite(pct.n) && pct.n < MIN_RANK_YEARS) return null;
    if (Number.isFinite(pct.max) && value > pct.max) return 'high';
    if (value > pct.P90) return 'much-above';
    if (value > pct.P75) return 'above';
    if (value >= pct.P25) return 'normal';
    if (value >= pct.P10) return 'below';
    if (Number.isFinite(pct.min) && value < pct.min) return 'low';
    return 'much-below';
}

/**
 * Display strings for condition keys returned by classifyCondition.
 * label:   stats panel text
 * tooltip: chart tooltip text
 */
export const CONDITION_DISPLAY = {
    'high':       { label: 'Record High for Day', tooltip: 'Above the historical maximum for this day-of-year' },
    'much-above': { label: 'Much Above Normal', tooltip: 'Much above normal for this day-of-year' },
    'above':      { label: 'Above Normal',      tooltip: 'Above normal for this day-of-year'      },
    'normal':     { label: 'Near Normal',       tooltip: 'Near normal for this day-of-year'       },
    'below':      { label: 'Below Normal',      tooltip: 'Below normal for this day-of-year'      },
    'low':        { label: 'Record Low for Day', tooltip: 'Below the historical minimum for this day-of-year' },
    'much-below': { label: 'Much Below Normal', tooltip: 'Much below normal for this day-of-year' },
};
