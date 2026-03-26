import { PARAMETERS, getParamLabel, FETCH_TIMEOUT_MS } from '../constants.js';
import { parseRdbPercentiles } from '../utils/parse.js';

const BASE_IV  = 'https://waterservices.usgs.gov/nwis/iv/';
const BASE_STAT = 'https://waterservices.usgs.gov/nwis/stat/';
const BASE_SITE = 'https://waterservices.usgs.gov/nwis/site/';

/**
 * Fetch instantaneous-values data for one series.
 * Returns the parsed JSON response.
 * Throws on HTTP error; propagates AbortError for caller to handle.
 */
export async function fetchSiteTimeSeries(siteNumber, parameterCode, startDate, endDate, signal) {
    const url = `${BASE_IV}?format=json` +
        `&sites=${encodeURIComponent(siteNumber)}` +
        `&startDT=${encodeURIComponent(startDate)}` +
        `&endDT=${encodeURIComponent(endDate)}` +
        `&parameterCd=${encodeURIComponent(parameterCode)}` +
        `&siteStatus=all`;

    const response = await fetch(url, { signal });
    if (!response.ok) {
        if (response.status === 403) {
            throw new Error(`Access denied (403) for site ${siteNumber}. The USGS API may be rate limiting or the date range is too large.`);
        }
        throw new Error(`HTTP error! status: ${response.status} - ${response.statusText}`);
    }
    return response.json();
}

/**
 * Fetch the last 7 days of data for a site to determine which parameters are available.
 * Returns a Map of paramCode → { name, unit } for known parameters only.
 * Returns an empty Map if the site has no data or no recognized parameters.
 */
export async function fetchAvailableParameters(siteNumber, signal) {
    const endDate   = new Date().toISOString().split('T')[0];
    const startDate = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
    const url = `${BASE_IV}?format=json` +
        `&sites=${encodeURIComponent(siteNumber)}` +
        `&startDT=${startDate}&endDT=${endDate}` +
        `&siteStatus=all`;

    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);

    const data = await response.json();
    const result = new Map();

    if (!data.value?.timeSeries?.length) return result;

    data.value.timeSeries.forEach(ts => {
        const code = ts.variable.variableCode[0].value;
        if (PARAMETERS[code]) {
            result.set(code, {
                name: getParamLabel(code),
                unit: ts.variable.unit.unitCode,
            });
        }
    });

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
        `&statReportType=daily&statTypeCd=P10,P25,P75,P90`;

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
