// Access to the two USGS Water Data APIs: OGC API collections and daily statistics.
// Also used by scripts/build-daily-files.js, so nothing here may need a browser.

import { USGS_API_BASE } from '../constants.js';
import { request } from './request.js';

const PAGE_LIMIT = 50_000;   // the most USGS allows

/** Build a query string. An array repeats its parameter. */
function _query(params) {
    return Object.entries(params)
        .flatMap(([key, value]) => [value].flat().map(v => `${key}=${encodeURIComponent(v)}`))
        .join('&');
}

/**
 * Get every feature of a collection that matches, following page links.
 * @param {string} collection — e.g. 'continuous'
 * @param {object} params     — query parameters; an array value repeats the parameter
 * @param {{ signal?: AbortSignal, timeoutMs?: number, headers?: object }} [options] — for each page
 * @returns {Promise<Array<{ id: string, properties: object, geometry: object|null }>>}
 */
export async function getFeatures(collection, params, options) {
    const path     = `${USGS_API_BASE}/ogcapi/v1/collections/${collection}/items`;
    const features = [];
    let search = `?${_query({ f: 'json', limit: PAGE_LIMIT, ...params })}`;
    while (search) {
        const page = await request(path + search, r => r.json(), options);
        features.push(...page.features);
        // Keep only the query of the link, so that every page goes through USGS_API_BASE
        const next = page.links?.find(l => l.rel === 'next')?.href;
        search = next ? new URL(next, path).search : null;
    }
    return features;
}

/** Get every feature of the observationNormals statistics endpoint that matches. */
export async function getNormals(params, options) {
    const url      = `${USGS_API_BASE}/statistics/v0/observationNormals?`;
    const features = [];
    let token = null;
    do {
        const page = await request(url + _query({ ...params, ...(token && { next_token: token }) }), r => r.json(), options);
        features.push(...page.features);
        token = page.next;
    } while (token);
    return features;
}

/**
 * Run an async function over a list, a few items at a time.
 * Rejects as soon as one item fails, and starts no more.
 */
export async function mapLimit(items, limit, fn) {
    const results = [];
    let next = 0, failed = false;
    const worker = async () => {
        while (next < items.length && !failed) {
            const i = next++;
            try { results[i] = await fn(items[i]); }
            catch (error) { failed = true; throw error; }
        }
    };
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
    return results;
}

// USGS answers 403 when a query is longer than 2048 characters. The rest is for other parameters.
const MAX_ID_CHARS = 1700;

/**
 * Split site IDs into parts that fit in one request. Most IDs have 13 characters, some 20.
 * @param {string[]} ids
 * @param {number} size       — the most IDs per part
 * @param {number} extraChars — what each ID adds to the query besides itself
 */
export function chunkIds(ids, size, extraChars) {
    const parts = [];
    let chars = Infinity;
    for (const id of ids) {
        const cost = id.length + extraChars;
        if (chars + cost > MAX_ID_CHARS || parts.at(-1).length >= size) {
            parts.push([]);
            chars = 0;
        }
        parts.at(-1).push(id);
        chars += cost;
    }
    return parts;
}
