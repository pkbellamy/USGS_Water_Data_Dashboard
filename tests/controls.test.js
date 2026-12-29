// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { loadPage, deferred, flush } from './helpers.js';

const fetchAvailableParameters = vi.fn();
vi.mock('../src/api/usgs.js', () => ({
    fetchAvailableParameters: (...args) => fetchAvailableParameters(...args),
    fetchSitesForState: vi.fn(),
}));

const params = (...codes) => new Map(codes.map(c => [c, { name: c, unit: 'u' }]));
const el = id => document.getElementById(id);

let controls;
beforeEach(async () => {
    loadPage();
    vi.resetModules();
    fetchAvailableParameters.mockReset();
    controls = await import('../src/ui/controls.js');
    controls.initializeEventListeners({ onSaveSettings: vi.fn() });
});
afterEach(() => vi.useRealTimers());

// ── Viewport gage list ────────────────────────────────────────────────────────

describe('updateSiteSelectFromViewport', () => {
    const A = { code: '01', name: 'Alpha' };
    const M = { code: '13', name: 'Mike' };

    it('selects nothing until the user picks a gage', () => {
        controls.updateSiteSelectFromViewport([A, M], 2);
        expect(el('siteSelect').value).toBe('');
        expect(el('siteSelect').selectedOptions[0].disabled).toBe(false);
    });

    it('keeps the selected gage when the list is rebuilt', () => {
        controls.updateSiteSelectFromViewport([A, M], 2);
        el('siteSelect').value = M.code;
        controls.updateSiteSelectFromViewport([A, M], 2);
        expect(el('siteSelect').value).toBe(M.code);
    });

    it('keeps the selected gage after it moves out of view, and labels it', () => {
        controls.updateSiteSelectFromViewport([A, M], 2);
        el('siteSelect').value = M.code;
        controls.updateSiteSelectFromViewport([A], 1);
        controls.updateSiteSelectFromViewport([A], 1);
        expect(el('siteSelect').value).toBe(M.code);
        expect(el('siteSelect').selectedOptions[0].textContent).toBe('Mike (13) — not in current view');
    });

    it('keeps the selected gage when no gages are in view, then drops the label on return', () => {
        controls.updateSiteSelectFromViewport([M], 1);
        el('siteSelect').value = M.code;
        controls.updateSiteSelectFromViewport([], 0);
        expect(el('siteSelect').value).toBe(M.code);
        expect(el('siteSelect').disabled).toBe(false);
        controls.updateSiteSelectFromViewport([A, M], 2);
        expect(el('siteSelect').selectedOptions[0].textContent).toBe('Mike (13)');
    });

    it('disables the list when nothing is in view or selected', () => {
        controls.updateSiteSelectFromViewport([], 0);
        expect(el('siteSelect').disabled).toBe(true);
    });
});

// ── Parameter detection ───────────────────────────────────────────────────────

describe('parameter detection', () => {
    function leaveSiteBox(site) {
        el('siteNumber').value = site;
        el('siteNumber').dispatchEvent(new Event('blur'));
    }
    function pick(code) {
        el('parameterSelect').value = code;
        el('parameterSelect').dispatchEvent(new Event('change'));
    }

    it('does not run again when the site number is unchanged', async () => {
        fetchAvailableParameters.mockResolvedValue(params('00060', '00065'));
        leaveSiteBox('111');
        await flush();
        pick('00065');
        leaveSiteBox('111');
        await flush();
        expect(fetchAvailableParameters).toHaveBeenCalledTimes(1);
        expect(el('parameterSelect').value).toBe('00065');
    });

    it('keeps the current parameter when the same site is detected again', async () => {
        fetchAvailableParameters.mockResolvedValue(params('00060', '00065'));
        await controls.detectAvailableParameters('111');
        el('parameterSelect').value = '00065';   // set by code, as a settings restore does
        await controls.detectAvailableParameters('111');
        expect(el('parameterSelect').value).toBe('00065');
    });

    it('keeps a hand-picked parameter at a new site that also has it', async () => {
        fetchAvailableParameters.mockResolvedValue(params('00060', '00065'));
        await controls.detectAvailableParameters('111');
        pick('00065');
        await controls.detectAvailableParameters('222');
        expect(el('parameterSelect').value).toBe('00065');
    });

    it('uses the default when the new site lacks the parameter', async () => {
        fetchAvailableParameters.mockResolvedValueOnce(params('00060', '00065'));
        await controls.detectAvailableParameters('111');
        pick('00065');
        fetchAvailableParameters.mockResolvedValueOnce(params('00060', '00010'));
        await controls.detectAvailableParameters('222');
        expect(el('parameterSelect').value).toBe('00060');
    });

    it('does not carry a mere default over to a new site', async () => {
        fetchAvailableParameters.mockResolvedValueOnce(params('00065'));
        await controls.detectAvailableParameters('111');
        fetchAvailableParameters.mockResolvedValueOnce(params('00060', '00065'));
        await controls.detectAvailableParameters('222');
        expect(el('parameterSelect').value).toBe('00060');
    });

    it('keeps the parameter in the default list shown after a failure', async () => {
        fetchAvailableParameters.mockResolvedValueOnce(params('00060', '00065'));
        await controls.detectAvailableParameters('111');
        pick('00065');
        vi.useFakeTimers();
        vi.spyOn(console, 'error').mockImplementation(() => {});
        fetchAvailableParameters.mockRejectedValueOnce(new Error('HTTP 500'));
        await controls.detectAvailableParameters('111');
        vi.advanceTimersByTime(2000);
        expect(el('parameterSelect').value).toBe('00065');
    });

    it('an overtaken detection neither fills the list nor releases the controls', async () => {
        const first = deferred(), second = deferred();
        fetchAvailableParameters.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
        controls.detectAvailableParameters('111');
        controls.detectAvailableParameters('222');
        let settled = false;
        controls.whenDetectionSettled().then(() => { settled = true; });

        first.resolve(params('00010'));
        await flush();
        expect(settled).toBe(false);
        expect(el('siteNumber').disabled).toBe(true);

        second.resolve(params('00065'));
        await flush();
        expect(settled).toBe(true);
        expect(el('parameterSelect').value).toBe('00065');
    });
});
