// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Map-backed localStorage stub (same pattern as tests/watchlist.test.js) —
// the jsdom environment here provides `document` but not a wired-up `localStorage`.
function makeLocalStorage() {
    const store = new Map();
    return {
        getItem:    (k)    => store.has(k) ? store.get(k) : null,
        setItem:    (k, v) => store.set(k, String(v)),
        removeItem: (k)    => store.delete(k),
        clear:      ()     => store.clear(),
        get length()       { return store.size; },
    };
}

function setupDom() {
    document.body.innerHTML = `
        <button id="watchlistBtn"><span id="watchlistBadge"></span></button>
        <div id="watchlistDrawer" hidden aria-hidden="true">
            <button id="watchlistDrawerClose"></button>
            <div id="watchlistDrawerBody"></div>
        </div>
        <div id="watchlistBackdrop" hidden></div>
        <button id="watchlistStar" hidden></button>
    `;
}

beforeEach(() => {
    vi.stubGlobal('localStorage', makeLocalStorage());
    setupDom();
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

const { updateWatchlistStar, showWatchlistStarFull, refreshWatchlistDrawer } =
    await import('../src/ui/watchlistDrawer.js');
const { addEntryToActiveList } = await import('../src/api/watchlist.js');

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

    it('resets disabled to false, undoing a prior showWatchlistStarFull() disable', () => {
        const btn = document.getElementById('watchlistStar');
        btn.disabled = true;
        updateWatchlistStar('01646500', '00060');
        expect(btn.disabled).toBe(false);
    });

    it('cancels a pending showWatchlistStarFull() timer so it cannot later overwrite a newer site', () => {
        vi.useFakeTimers();
        showWatchlistStarFull();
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

// ── showWatchlistStarFull ─────────────────────────────────────────────────────

describe('showWatchlistStarFull', () => {
    it('shows "Full" and disables the button', () => {
        showWatchlistStarFull();
        const btn = document.getElementById('watchlistStar');
        expect(btn.textContent).toBe('Full');
        expect(btn.disabled).toBe(true);
    });

    it('reverts to ☆ and re-enables after 2s when nothing else touches the star', () => {
        vi.useFakeTimers();
        showWatchlistStarFull();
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
