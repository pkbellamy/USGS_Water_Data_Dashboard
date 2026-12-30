// Keeps slow-changing answers (USGS data, place searches) between visits, so the app sends fewer requests.
// Uses the browser's Cache Storage, which has far more room than localStorage and cannot
// crowd out the user's watchlists. Without it, everything still works from the network.

const CACHE_NAME = 'usgs-data-v1';
const MAX_KEEP_MS = 7 * 86_400_000;

const _url = key => `${location.origin}/__usgs-cache/${key}`;
let _pruned = false;

async function _prune(cache) {
    if (_pruned) return;
    _pruned = true;
    for (const req of await cache.keys()) {
        const saved = Number((await cache.match(req))?.headers.get('X-Saved'));
        if (!(Date.now() - saved < MAX_KEEP_MS)) await cache.delete(req);
    }
}

/** @returns {Promise<any|null>} the saved value, or null if there is none younger than maxAgeMs */
export async function readCache(key, maxAgeMs) {
    try {
        const hit = await (await caches.open(CACHE_NAME)).match(_url(key));
        return hit && Date.now() - Number(hit.headers.get('X-Saved')) < maxAgeMs ? await hit.json() : null;
    } catch {
        return null;
    }
}

export async function writeCache(key, value) {
    try {
        const cache = await caches.open(CACHE_NAME);
        await cache.put(_url(key), new Response(JSON.stringify(value), { headers: { 'X-Saved': String(Date.now()) } }));
        await _prune(cache);
    } catch {
        // storage unavailable or full: the next visit asks USGS again
    }
}
