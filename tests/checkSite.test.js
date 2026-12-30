import { describe, it, expect, vi, afterEach } from 'vitest';
import { attempt, checkDailyFiles, checkPage, checkSchedules } from '../scripts/check-site.js';

const SITE = 'https://site.test/app/';
const NOW  = Date.parse('2027-03-10T12:00:00Z');
const day  = n => new Date(NOW - n * 86_400_000).toISOString();

/** Answer requests by path; undefined gives a 404. */
const serve = answer => vi.stubGlobal('fetch', vi.fn(async url => {
    const body = answer(new URL(url).pathname);
    return body === undefined ? new Response('', { status: 404 })
        : new Response(typeof body === 'string' ? body : JSON.stringify(body));
}));
afterEach(() => vi.unstubAllGlobals());

describe('checkPage', () => {
    const html = '<script src="/app/assets/a.js"></script><link href="/app/assets/a.css">';

    it('passes when the page and its files load', async () => {
        serve(path => (path === '/app/' ? html : 'x'));
        await expect(checkPage(SITE)).resolves.toBeUndefined();
        expect(fetch.mock.calls.map(([url]) => new URL(url).pathname))
            .toEqual(['/app/', '/app/assets/a.js', '/app/assets/a.css', '/app/us-states.json']);
    });

    it('fails when the script is gone, or the page is not the app', async () => {
        serve(path => (path === '/app/' ? html : path.endsWith('.js') ? undefined : 'x'));
        await expect(checkPage(SITE)).rejects.toThrow('a.js answered 404');
        serve(() => '<h1>Not here</h1>');
        await expect(checkPage(SITE)).rejects.toThrow('does not name');
    });
});

describe('checkDailyFiles', () => {
    it('passes when every file is recent', async () => {
        serve(() => ({ generated: day(2) }));
        await expect(checkDailyFiles(SITE, NOW)).resolves.toBeUndefined();
    });

    it('names the states whose file is missing, old or undated', async () => {
        serve(path => (path.includes('TX') ? undefined : { generated: path.includes('OH') ? day(4) : path.includes('DE') ? undefined : day(0) }));
        await expect(checkDailyFiles(SITE, NOW)).rejects.toThrow('missing: TX; not updated for 3 days: DE, OH.');
    });
});

describe('checkSchedules', () => {
    const repo = (state, pushedDaysAgo) =>
        serve(path => (path.endsWith('deploy.yml') ? { state } : { pushed_at: day(pushedDaysAgo) }));

    it('passes when the daily run is on and the repository is in use', async () => {
        repo('active', 49);
        await expect(checkSchedules('me/app', null, NOW)).resolves.toBeUndefined();
    });

    it('fails when the daily run is off, or soon will be', async () => {
        repo('disabled_inactivity', 1);
        await expect(checkSchedules('me/app', null, NOW)).rejects.toThrow('turned off (disabled_inactivity)');
        repo('active', 50);
        await expect(checkSchedules('me/app', null, NOW)).rejects.toThrow('pushed for 50 days');
    });
});

describe('attempt', () => {
    it('forgives one failure but not two', async () => {
        const once = vi.fn().mockRejectedValueOnce(new Error('blip'));
        expect(await attempt(once, 0)).toBeNull();
        expect(await attempt(async () => { throw new Error('down'); }, 0)).toBe('down');
    });
});
