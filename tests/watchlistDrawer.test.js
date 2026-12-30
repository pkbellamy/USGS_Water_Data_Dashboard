// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { loadPage, makeLocalStorage } from './helpers.js';

beforeEach(() => {
    vi.stubGlobal('localStorage', makeLocalStorage());
    loadPage();
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

const { updateWatchlistStar, showWatchlistStarMessage, refreshWatchlistDrawer, initWatchlistDrawer, openWatchlistDrawer } =
    await import('../src/ui/watchlistDrawer.js');
const { addEntryToActiveList, exportWatchlists, loadWatchlistData } = await import('../src/api/watchlist.js');

// ── updateWatchlistStar ───────────────────────────────────────────────────────

describe('updateWatchlistStar', () => {
    it('shows ☆ and "Save to active list" for a site+param not in the active list', () => {
        updateWatchlistStar('01646500', '00060');
        const btn = document.getElementById('watchlistStar');
        expect(btn.textContent).toBe('☆');
        expect(btn.title).toBe('Save to active list');
        expect(btn.classList.contains('watchlist-star--saved')).toBe(false);
    });

    it('shows ★ and "Remove from active list" once the pair is saved', () => {
        addEntryToActiveList({ siteId: '01646500', siteLabel: 'Test Site', paramCd: '00060', paramLabel: 'Streamflow' });
        updateWatchlistStar('01646500', '00060');
        const btn = document.getElementById('watchlistStar');
        expect(btn.textContent).toBe('★');
        expect(btn.title).toBe('Remove from active list');
        expect(btn.classList.contains('watchlist-star--saved')).toBe(true);
    });

    it('unhides the button and stamps the current siteId/paramCd into its dataset', () => {
        const btn = document.getElementById('watchlistStar');
        expect(btn.hidden).toBe(true);
        updateWatchlistStar('01646500', '00060');
        expect(btn.hidden).toBe(false);
        expect(btn.dataset.siteId).toBe('01646500');
        expect(btn.dataset.paramCd).toBe('00060');
    });

    it('resets disabled to false, undoing a prior showWatchlistStarMessage() disable', () => {
        const btn = document.getElementById('watchlistStar');
        btn.disabled = true;
        updateWatchlistStar('01646500', '00060');
        expect(btn.disabled).toBe(false);
    });

    it('cancels a pending showWatchlistStarMessage() timer so it cannot later overwrite a newer site', () => {
        vi.useFakeTimers();
        showWatchlistStarMessage('Full');
        const btn = document.getElementById('watchlistStar');
        expect(btn.textContent).toBe('Full');
        expect(btn.disabled).toBe(true);

        // User loads a different, unsaved site while the 2s "Full" timer is still pending
        updateWatchlistStar('01594440', '00010');
        expect(btn.textContent).toBe('☆');
        expect(btn.disabled).toBe(false);

        // The stale timer firing afterward must not stomp the new site's correct state
        vi.advanceTimersByTime(2100);
        expect(btn.textContent).toBe('☆');
        expect(btn.disabled).toBe(false);
    });
});

// ── showWatchlistStarMessage ─────────────────────────────────────────────────────

describe('showWatchlistStarMessage', () => {
    it('shows "Full" and disables the button', () => {
        showWatchlistStarMessage('Full');
        const btn = document.getElementById('watchlistStar');
        expect(btn.textContent).toBe('Full');
        expect(btn.disabled).toBe(true);
    });

    it('reverts to ☆ and re-enables after 2s when nothing else touches the star', () => {
        vi.useFakeTimers();
        showWatchlistStarMessage('Full');
        vi.advanceTimersByTime(2100);
        const btn = document.getElementById('watchlistStar');
        expect(btn.textContent).toBe('☆');
        expect(btn.disabled).toBe(false);
    });
});

// ── refreshWatchlistDrawer ────────────────────────────────────────────────────

describe('refreshWatchlistDrawer', () => {
    it('renders the empty state and a zero badge when no lists exist', () => {
        refreshWatchlistDrawer();
        const body = document.getElementById('watchlistDrawerBody');
        expect(body.textContent).toContain('No lists yet.');
        expect(document.getElementById('watchlistBadge').textContent).toBe('');
    });

    it('renders saved entries and updates the badge count', () => {
        addEntryToActiveList({ siteId: '01646500', siteLabel: 'Potomac River', paramCd: '00060', paramLabel: 'Streamflow' });
        refreshWatchlistDrawer();
        const body = document.getElementById('watchlistDrawerBody');
        expect(body.textContent).toContain('Potomac River');
        expect(document.getElementById('watchlistBadge').textContent).toBe('1');
    });

    it('escapes a list/site name containing HTML so it cannot inject markup', () => {
        addEntryToActiveList({
            siteId: '01646500', siteLabel: '<img src=x onerror=alert(1)>', paramCd: '00060', paramLabel: 'Streamflow',
        });
        refreshWatchlistDrawer();
        const body = document.getElementById('watchlistDrawerBody');
        expect(body.querySelector('img')).toBeNull();
        expect(body.innerHTML).toContain('&lt;img');
    });
});

// ── Notices, export and import ────────────────────────────────────────────────

describe('notices, export and import', () => {
    const POTOMAC = { siteId: '01646500', siteLabel: 'Potomac River', paramCd: '00060', paramLabel: 'Streamflow' };
    const el      = id => document.getElementById(id);
    const notice  = () => el('watchlistNotice').textContent;

    async function chooseFile(text) {
        const input = el('watchlistImportFile');
        Object.defineProperty(input, 'files', { configurable: true, value: [{ text: async () => text }] });
        input.dispatchEvent(new Event('change'));
        await new Promise(r => setTimeout(r, 0));
    }

    beforeEach(() => initWatchlistDrawer({ onLoad: vi.fn(), onCompare: vi.fn() }));

    it('says nothing when all is well, and has nothing to export at first', () => {
        openWatchlistDrawer();
        expect(notice()).toBe('');
        expect(el('watchlistExport').disabled).toBe(true);
    });

    it('imports a file, reports it, and updates the badge and the star', async () => {
        addEntryToActiveList(POTOMAC);
        const file = exportWatchlists();
        localStorage.clear();
        updateWatchlistStar('01646500', '00060');
        openWatchlistDrawer();

        await chooseFile(file);
        expect(notice()).toContain('Added 1 gage and 1 list.');
        expect(el('watchlistBadge').textContent).toBe('1');
        expect(el('watchlistStar').textContent).toBe('★');

        await chooseFile(file);
        expect(notice()).toContain('Nothing new was added.');
    });

    it('rejects a file that is not an export', async () => {
        await chooseFile('{"datetime": 1}');
        expect(notice()).toContain('not a watchlist export');
        expect(loadWatchlistData().lists).toEqual([]);
    });

    it('offers the copy of damaged data, and deletes it when asked', () => {
        localStorage.setItem('usgs_watchlist', '{bad');
        openWatchlistDrawer();
        expect(notice()).toContain('damaged');

        window.confirm = () => true;
        el('watchlistNotice').querySelector('[data-action="discard-backup"]').click();
        expect(notice()).toBe('');
    });

    it('tells the user when a change was not saved', () => {
        localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
        addEntryToActiveList(POTOMAC);
        openWatchlistDrawer();
        expect(notice()).toContain('not saved');
    });
});
