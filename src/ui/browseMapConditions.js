// Condition-data fetching for the USGS browse map.
// Exports fetchStateConditions — called from browseMap.js for each state
// as the user pans/zooms and from inset maps.

import { USGS_MISSING } from '../constants.js';
import { parseRdbRows } from '../utils/parse.js';
import { classifyCondition } from '../utils/stats.js';

// IV data lookback window for browse-map condition fetches (ISO 8601 duration)
const BROWSE_MAP_PERIOD = 'PT3H';

const BATCH       = 100;
const STATS_BATCH = 10;

/**
 * Batch-fetch current discharge conditions + today's daily percentile stats
 * for all sites in a state. Returns a Map<siteCode, conditionData>.
 * Both fetches are fire-and-forget tolerant — errors produce 'no-data' entries.
 */
export async function fetchStateConditions(state, siteCodes) {
    const now = new Date();

    const ivBySite    = new Map(); // siteCode → { value, unit, dateTime, trend, paramCode }
    const statsBySite = new Map(); // siteCode → { P10, P25, P75, P90 } (discharge only)

    /** Parse a USGS IV JSON timeSeries array into ivBySite; discharge wins over gage height. */
    const _parseIV = (timeSeries, paramCode) => {
        for (const ts of timeSeries) {
            const code = ts.sourceInfo.siteCode[0].value;
            // Never overwrite confirmed discharge data with gage height
            if (paramCode === '00065' && ivBySite.has(code)) continue;
            const vals = ts.values[0]?.value ?? [];
            let latestGood = null, priorGood = null;
            for (let i = vals.length - 1; i >= 0; i--) {
                const v = vals[i];
                if (v.value !== null && parseFloat(v.value) !== USGS_MISSING) {
                    if (!latestGood) latestGood = v;
                    else            { priorGood = v; break; }
                }
            }
            if (!latestGood) continue;
            const latestVal = parseFloat(latestGood.value);
            let trend = 'steady';
            if (priorGood) {
                const delta = latestVal - parseFloat(priorGood.value);
                // Two-point delta (latest vs immediately prior reading) over the short BROWSE_MAP_PERIOD
                // window. Uses 2% relative / 0.05 absolute threshold — more sensitive than
                // the 5% / 10-point window in utils/stats.js, where a longer series is expected.
                const thresh = Math.max(Math.abs(latestVal) * 0.02, 0.05);
                if (delta > thresh)       trend = 'rising';
                else if (delta < -thresh) trend = 'falling';
            }
            ivBySite.set(code, {
                value: latestVal, unit: ts.variable.unit.unitCode,
                paramCode, dateTime: latestGood.dateTime, trend,
            });
        }
    };

    // 1a. State-wide discharge fetch (00060) — fast batch, covers most sites
    try {
        const url = `https://waterservices.usgs.gov/nwis/iv/?format=json` +
            `&stateCd=${encodeURIComponent(state)}&siteStatus=active` +
            `&siteTypeCd=ST,ST-CA,ST-DCH,ST-TS&period=${BROWSE_MAP_PERIOD}&parameterCd=00060`;
        const resp = await fetch(url);
        if (resp.ok) _parseIV((await resp.json()).value?.timeSeries ?? [], '00060');
    } catch (_) { /* markers stay no-data */ }

    // 1b. Per-site fallback for sites missed by the state-wide query, batched ≤100
    const _fetchIVBatch = async (codes, paramCode) => {
        const promises = [];
        for (let i = 0; i < codes.length; i += BATCH) {
            const chunk = codes.slice(i, i + BATCH);
            promises.push(
                fetch(`https://waterservices.usgs.gov/nwis/iv/?format=json` +
                    `&sites=${chunk.join(',')}&period=${BROWSE_MAP_PERIOD}&parameterCd=${paramCode}`)
                    .then(r => r.ok ? r.json() : null)
                    .then(data => { if (data) _parseIV(data.value?.timeSeries ?? [], paramCode); })
                    .catch(() => { /* chunk failed; those sites stay no-data */ })
            );
        }
        await Promise.allSettled(promises);
    };

    const missing = siteCodes.filter(c => !ivBySite.has(c));
    if (missing.length > 0) {
        // First try discharge per-site — catches sites filtered out of the state-wide query
        await _fetchIVBatch(missing, '00060');
        // Then gage height for sites still without any data
        const noData = missing.filter(c => !ivBySite.has(c));
        if (noData.length > 0) await _fetchIVBatch(noData, '00065');
    }

    // 2. Daily percentile stats for discharge sites.
    //    Stats API: max 10 sites/request, no stateCd, no date params.
    //    Returns all 365 calendar-day rows; filter client-side to today's month/day.
    const month = now.getMonth() + 1;
    const day   = now.getDate();

    const _parseStats = (text) => {
        const rdb = parseRdbRows(text);
        if (!rdb) return;
        const { headers: h, rows } = rdb;
        const siteNoIdx = h.indexOf('site_no'),   monthIdx = h.indexOf('month_nu'),
              dayIdx  = h.indexOf('day_nu'),     p10i     = h.indexOf('p10_va'),
              p25i    = h.indexOf('p25_va'),     p75i     = h.indexOf('p75_va'),
              p90i    = h.indexOf('p90_va'),     maxi     = h.indexOf('max_va'),     mini     = h.indexOf('min_va'),     ni       = h.indexOf('count_nu');
        if (siteNoIdx === -1 || monthIdx === -1 || dayIdx === -1 || p10i === -1) return;
        for (const cols of rows) {
            if (parseInt(cols[monthIdx], 10) !== month || parseInt(cols[dayIdx], 10) !== day) continue;
            const code = cols[siteNoIdx]?.trim();
            if (!code) continue;
            const p10 = parseFloat(cols[p10i]), p25 = parseFloat(cols[p25i]),
                  p75 = parseFloat(cols[p75i]), p90 = parseFloat(cols[p90i]);
            // p75 and p90 may be blank for sites with limited historical record;
            // require only p10 and p25. NaN values stored for p75/p90 are handled
            // safely — JS comparisons with NaN return false, so those thresholds
            // are skipped gracefully rather than misclassifying the site as not-ranked.
            if (!isNaN(p10) && !isNaN(p25))
                statsBySite.set(code, { P10: p10, P25: p25, P75: p75, P90: p90, max: maxi === -1 ? NaN : parseFloat(cols[maxi]),
                                      min: mini === -1 ? NaN : parseFloat(cols[mini]),
                                      n:   ni   === -1 ? NaN : parseInt(cols[ni], 10) });
        }
    };

    const dischargeSites = [...ivBySite.entries()]
        .filter(([, v]) => v.paramCode === '00060')
        .map(([k]) => k);
    const statsChunks = [];
    for (let i = 0; i < dischargeSites.length; i += STATS_BATCH)
        statsChunks.push(dischargeSites.slice(i, i + STATS_BATCH));
    await Promise.allSettled(statsChunks.map(async chunk => {
        try {
            const url = `https://waterservices.usgs.gov/nwis/stat/?format=rdb` +
                `&sites=${chunk.join(',')}&statReportType=daily` +
                `&statTypeCd=all&parameterCd=00060`;  // 'all': the service returns p90_va blank when P90 is requested by name
            const resp = await fetch(url);
            if (resp.ok) _parseStats(await resp.text());
        } catch (_) { /* chunk degrades to not-ranked */ }
    }));

    // 3. Merge IV + stats → condition classification
    const out = new Map();
    for (const code of siteCodes) {
        const iv    = ivBySite.get(code);
        // Stats are only available for discharge (00060); gage-height sites get not-ranked
        const stats = (iv?.paramCode === '00060') ? statsBySite.get(code) : undefined;
        if (!iv) { out.set(code, { condition: 'no-data' }); continue; }

        const condition = iv.value <= 0
            ? 'not-flowing'
            : (classifyCondition(iv.value, stats) ?? 'not-ranked');

        out.set(code, {
            condition, trend: iv.trend, value: iv.value,
            unit: iv.unit, paramCode: iv.paramCode, dateTime: iv.dateTime,
        });
    }
    return out;
}
