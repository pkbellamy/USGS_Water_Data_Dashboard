// Stands in for every outside service, so the browser test sends USGS nothing and works offline.
import { readFileSync } from 'node:fs';

/** Two gages in Delaware. The second has only temperature. */
export const GAGES = [
    { code: '01483700', name: 'ST JONES RIVER AT DOVER, DE',      lat: 39.16, lon: -75.52, param: '00060', base: 40 },
    { code: '01488500', name: 'MARSHYHOPE CREEK NEAR ADAMSVILLE', lat: 38.85, lon: -75.67, param: '00010', base: 12 },
];

const idOf      = gage => `USGS-${gage.code}`;
const HOUR      = 3_600_000;
const feature   = (properties, id, coordinates) =>
    ({ type: 'Feature', id, properties, geometry: coordinates ? { type: 'Point', coordinates } : null });

const location = g => feature({
    monitoring_location_number: g.code, monitoring_location_name: g.name,
    time_zone_abbreviation: 'EST', uses_daylight_savings: 'Y',
    county_name: 'Kent County', hydrologic_unit_code: '020402070101',
}, idOf(g), [g.lon, g.lat]);

const sensor = g => feature({
    id: `sensor-${g.code}`, monitoring_location_id: idOf(g), parameter_code: g.param,
    computation_period_identifier: 'Points', computation_identifier: 'Instantaneous',
    primary: 'Primary', web_description: null, end: new Date().toISOString(),
});

/** Hourly readings for the last two days. */
const readings = g => Array.from({ length: 48 }, (_, i) => feature({
    monitoring_location_id: idOf(g), parameter_code: g.param, time_series_id: `sensor-${g.code}`,
    time: new Date(Date.now() - (47 - i) * HOUR).toISOString(), value: String(g.base + i % 6),
    approval_status: 'Provisional', qualifier: null,
}));

/** Percentiles for every day of the year, so the test works on any date. */
function normals(g) {
    const values = [];
    for (let day = 0; day < 366; day++) {
        const time_of_year = new Date(Date.UTC(2024, 0, 1 + day)).toISOString().slice(5, 10);
        values.push({ time_of_year, time_of_year_type: 'day_of_year', computation: 'percentile', sample_count: 40,
            percentiles: ['10', '25', '75', '90'], values: ['10', '20', '60', '90'] });
    }
    return feature({ monitoring_location_id: idOf(g), data: [{
        parameter_code: g.param, parent_statistic_id: '00003', parent_time_series_id: `mean-${g.code}`, values }] });
}

function usgsFeatures(url) {
    const query  = url.searchParams;
    const wanted = GAGES.filter(g =>
        (!query.has('monitoring_location_number') || query.get('monitoring_location_number') === g.code) &&
        (!query.has('monitoring_location_id') || query.getAll('monitoring_location_id').join().includes(idOf(g))) &&
        (!query.has('state_code') || query.get('state_code') === '10') &&
        (!query.has('parameter_code') || query.get('parameter_code').includes(g.param)));
    const collection = url.pathname.match(/collections\/([^/]+)\/items$/)?.[1];
    switch (collection ?? url.pathname) {
        case 'monitoring-locations':             return wanted.map(location);
        case 'latest-continuous':                return wanted.map(g => readings(g).at(-1));
        case 'time-series-metadata':             return wanted.map(sensor);
        case 'continuous':                       return wanted.flatMap(readings);
        case '/statistics/v0/observationNormals': return wanted.map(normals);
        default:                                 return null;
    }
}

/**
 * Answer all requests that leave the site.
 * @returns {string[]} a list that collects unexpected requests and page errors; it should stay empty
 */
export async function fakeNetwork(page, baseURL) {
    const problems = [];
    page.on('pageerror', error => problems.push(`page error: ${error.message}`));

    const cors = { 'Access-Control-Allow-Origin': '*' };
    await page.route(url => url.origin !== new URL(baseURL).origin, async route => {
        const url = new URL(route.request().url());
        // blob: and data: addresses are the page's own
        if (!url.protocol.startsWith('http')) return route.continue();
        switch (url.hostname) {
            case 'api.waterdata.usgs.gov': {
                const features = usgsFeatures(url);
                if (features) return route.fulfill({ json: { type: 'FeatureCollection', features, links: [] }, headers: cors });
                break;
            }
            case 'cdn.jsdelivr.net': {   // the same files from npm; the page checks their integrity
                const path = url.pathname.match(/^\/npm\/([^@/]+)@[^/]+\/(.+)$/);
                const type = path[2].endsWith('.css') ? 'text/css' : 'text/javascript';
                return route.fulfill({ body: readFileSync(`node_modules/${path[1]}/${path[2]}`), contentType: type, headers: cors });
            }
            case 'tile.openstreetmap.org':
            case 'fonts.gstatic.com':
                return route.fulfill({ status: 204 });
            case 'fonts.googleapis.com':
                return route.fulfill({ body: '', contentType: 'text/css' });
        }
        problems.push(`unexpected request: ${url}`);
        return route.abort();
    });
    // The daily files are not part of a build
    await page.route('**/daily/*.json', route => route.fulfill({ status: 404 }));
    return problems;
}
