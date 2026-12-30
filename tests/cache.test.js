import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

let cache, store;
beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    store = new Map();
    vi.stubGlobal('location', { origin: 'https://app.test' });
    vi.stubGlobal('caches', { open: async () => ({
        match: async key => store.get(key.url ?? key)?.clone(), put: async (key, r) => { store.set(key, r); },
        keys: async () => [...store.keys()].map(url => ({ url })), delete: async key => store.delete(key.url) }) });
    vi.resetModules();
    cache = await import('../src/api/cache.js');
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('the browser cache', () => {
    it('returns what was saved until it is too old', async () => {
        await cache.writeCache('a', { x: 1 });
        vi.advanceTimersByTime(999);
        expect(await cache.readCache('a', 1000)).toEqual({ x: 1 });
        vi.advanceTimersByTime(1);
        expect(await cache.readCache('a', 1000)).toBeNull();
        expect(await cache.readCache('b', 1000)).toBeNull();
    });

    it('deletes entries older than a week, on the first save of a visit', async () => {
        store.set('https://app.test/__usgs-cache/old', new Response('1', { headers: { 'X-Saved': String(Date.now() - 8 * 86_400_000) } }));
        store.set('https://app.test/__usgs-cache/recent', new Response('1', { headers: { 'X-Saved': String(Date.now() - 6 * 86_400_000) } }));
        await cache.writeCache('new', 1);
        expect([...store.keys()].map(k => k.split('/').at(-1))).toEqual(['recent', 'new']);
    });

    it('is skipped when the browser does not allow it', async () => {
        vi.stubGlobal('caches', { open: async () => { throw new DOMException('blocked', 'SecurityError'); } });
        await cache.writeCache('a', 1);
        expect(await cache.readCache('a', 1000)).toBeNull();
    });
});
