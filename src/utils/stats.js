/**
 * Determine the trend direction of a data series.
 * Compares the mean of the most recent 10% of points against the prior 10%.
 * Returns { direction, arrow, cssClass }.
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
 */
export function buildPercentileBandData(xStart, xEnd, pctMap) {
    const result = [];
    let skipped = 0;
    const d = new Date(xStart);
    d.setHours(0, 0, 0, 0);
    while (d <= xEnd) {
        const mm = String(d.getMonth() + 1).padStart(2, '0');
        const dd = String(d.getDate()).padStart(2, '0');
        const p  = pctMap.get(`${mm}-${dd}`);
        if (p) result.push({ date: new Date(d), P10: p.P10, P25: p.P25, P75: p.P75, P90: p.P90 });
        else skipped++;
        d.setDate(d.getDate() + 1);
    }
    return { data: result, hasGaps: skipped > 0 };
}
