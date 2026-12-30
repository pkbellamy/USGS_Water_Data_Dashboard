import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { vi } from 'vitest';

/** Put the real page markup (without its scripts) into the jsdom document. */
export function loadPage() {
    const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');
    globalThis.ResizeObserver ??= class { observe() {} disconnect() {} };   // jsdom has none
    document.body.innerHTML = html
        .match(/<body[^>]*>([\s\S]*)<\/body>/)[1]
        .replace(/<script[\s\S]*?<\/script>/g, '');
}

/** A promise that the test settles by hand. */
export function deferred() {
    let resolve, reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
}

/** Let pending promise callbacks run. */
export const flush = () => new Promise(r => setTimeout(r, 0));

export function makeLocalStorage() {
    const store = new Map();
    return {
        getItem:    (k)    => store.has(k) ? store.get(k) : null,
        setItem:    (k, v) => store.set(k, String(v)),
        removeItem: (k)    => store.delete(k),
        clear:      ()     => store.clear(),
        get length()       { return store.size; },
    };
}

/** A response recorded by tests/fixtures/record.py. */
export const recorded = name =>
    JSON.parse(readFileSync(resolve(process.cwd(), `tests/fixtures/${name}.json`), 'utf8')).body;

/** An OGC API feature. */
export const feature = (properties, id = properties.id, coordinates = null) =>
    ({ id, properties, geometry: coordinates && { type: 'Point', coordinates } });

/**
 * Stand in for USGS and for the daily files. `routes` maps a collection name, 'normals'
 * (statistics) or 'daily' to a function of the query. It returns a list of features, a whole
 * body, or a number for an HTTP error. Without a 'daily' route there are no daily files.
 * @returns {Array<{ name: string, query: URLSearchParams, options: object }>} the requests so far
 */
export function stubUsgs(routes) {
    const calls = [];
    vi.stubGlobal('fetch', vi.fn(async (url, options) => {
        const { pathname, searchParams: query } = new URL(url, 'https://app.test');
        const name = pathname.includes('/daily/') ? 'daily'
            : pathname.match(/\/ogcapi\/v1\/collections\/([^/]+)\/items$/)?.[1]
            ?? (pathname === '/statistics/v0/observationNormals' ? 'normals' : pathname);
        if (name === 'daily' && !routes.daily) return new Response('', { status: 404 });
        calls.push({ name, query, options });
        if (!routes[name]) throw new Error(`The test does not expect a request to ${name}`);
        const body = await routes[name](query, pathname);
        if (typeof body === 'number') return new Response('', { status: body, statusText: 'Test' });
        return Response.json(Array.isArray(body) ? { features: body } : body);
    }));
    return calls;
}
