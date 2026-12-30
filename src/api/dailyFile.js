// The file per state that scripts/build-daily-files.js publishes with the site once a day.
// It holds what the map needs but changes slowly, so that each visitor sends USGS only a
// request or two per state. Everything in it can also be fetched live if it is missing.

/**
 * @typedef {{
 *   generated: string,
 *   gages: import('./usgs.js').Site[],
 *   sensors: Object<string, Object<string, string[]>>,
 *   days: string[],
 *   percentiles: Object<string, Array>,
 * }} DailyFile
 *   sensors:     site ID → parameter code → sensor IDs, best first; only where there are several
 *   days:        the days that percentiles cover, as "MM-DD"
 *   percentiles: site ID → packPercentiles() of its streamflow; sites without any are left out
 */

const MAX_AGE_MS = 14 * 86_400_000;   // after this the gage list is out of date too

const _files = new Map();

/** @returns {Promise<DailyFile|null>} null if there is no usable file; never rejects */
export function loadDailyFile(state) {
    if (!_files.has(state)) {
        _files.set(state, fetch(`${import.meta.env.BASE_URL}daily/${state}.json`)
            .then(r => (r.ok ? r.json() : null))
            .then(file => (Date.now() - Date.parse(file?.generated) < MAX_AGE_MS ? file : null))
            .catch(() => null));
    }
    return _files.get(state);
}
