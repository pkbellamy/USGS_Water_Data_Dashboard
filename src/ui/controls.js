import { STATE_NAMES, PARAMETERS, getParamLabel } from '../constants.js';
import { escapeHtml } from '../utils/format.js';
import { fetchAvailableParameters } from '../api/usgs.js';
import { showError } from './stats.js';
import { addComparisonSeriesRow, refreshAddSeriesBtn } from './series.js';

// ── Module state ──────────────────────────────────────────────────────────────
let _fallbackTimer    = null;  // pending setTimeout ID for parameter detection fallback
let _detectController = null;  // AbortController for the in-flight fetchAvailableParameters call

// ── State population ──────────────────────────────────────────────────────────

/** Populate the state dropdown in alphabetical order. */
export function populateStates() {
    const select = document.getElementById('stateSelect');
    Object.keys(STATE_NAMES)
        .sort((a, b) => STATE_NAMES[a].localeCompare(STATE_NAMES[b]))
        .forEach(abbr => {
            const opt = document.createElement('option');
            opt.value       = abbr;
            opt.textContent = `${STATE_NAMES[abbr]} (${abbr})`;
            select.appendChild(opt);
        });
}

// ── Date helpers ──────────────────────────────────────────────────────────────

export function setDefaultDates() {
    const end   = new Date();
    const start = new Date();
    start.setDate(start.getDate() - 7);
    document.getElementById('endDate').valueAsDate   = end;
    document.getElementById('startDate').valueAsDate = start;
}

export function setPresetDates(days) {
    const end   = new Date();
    const start = new Date();
    start.setDate(start.getDate() - days);
    document.getElementById('endDate').valueAsDate   = end;
    document.getElementById('startDate').valueAsDate = start;
}

// ── Site loading ──────────────────────────────────────────────────────────────

// Callback set by initializeEventListeners — called with state code after sites load.
let _onStateSelect = null;

// ── Viewport-mode site list ───────────────────────────────────────────────────

const VIEWPORT_VALUE = '_viewport';

/**
 * Populate the sidebar site list with gages currently visible in the browse map.
 * Injects a synthetic "Visible in map" option into stateSelect to signal viewport mode.
 * @param {{ code: string, name: string }[]} sites — up to 500 visible gages, sorted by name
 * @param {number} totalCount — actual count before the 150 cap
 */
export function updateSiteSelectFromViewport(sites, totalCount) {
    const stateSelect = document.getElementById('stateSelect');
    const siteSelect  = document.getElementById('siteSelect');

    // Inject the synthetic viewport option once, at the top of the list.
    if (!stateSelect.querySelector(`option[value="${VIEWPORT_VALUE}"]`)) {
        const opt = document.createElement('option');
        opt.value       = VIEWPORT_VALUE;
        opt.textContent = '— Visible in map —';
        opt.disabled    = true;
        stateSelect.prepend(opt);
    }
    stateSelect.value = VIEWPORT_VALUE;

    siteSelect.innerHTML = '';

    if (sites.length === 0) {
        siteSelect.innerHTML = '<option value="">No gages in current view</option>';
        siteSelect.disabled  = true;
        return;
    }

    // Count / overflow header
    const header = document.createElement('option');
    header.value    = '';
    header.disabled = true;
    header.textContent = totalCount > sites.length
        ? `Showing ${sites.length} of ${totalCount.toLocaleString()} — zoom in to narrow`
        : `${totalCount.toLocaleString()} gages in view`;
    siteSelect.appendChild(header);

    sites.forEach(site => {
        const opt = document.createElement('option');
        opt.value       = site.code;
        opt.textContent = `${site.name} (${site.code})`;
        siteSelect.appendChild(opt);
    });

    siteSelect.disabled = false;
}

/**
 * Remove the viewport pseudo-option and reset siteSelect to the default prompt.
 * Call when the browse map closes or a real site is selected.
 */
export function clearViewportSiteSelect() {
    const stateSelect = document.getElementById('stateSelect');
    const siteSelect  = document.getElementById('siteSelect');
    stateSelect.querySelector(`option[value="${VIEWPORT_VALUE}"]`)?.remove();
    if (stateSelect.value === VIEWPORT_VALUE) {
        stateSelect.value        = '';
        siteSelect.disabled      = true;
        siteSelect.innerHTML     = '<option value="">First select a state…</option>';
    }
}

// ── State-based site loading ──────────────────────────────────────────────────

/** Load gages for the selected state from the USGS Site Service. */
export async function loadSitesForState() {
    const state      = document.getElementById('stateSelect').value;
    const siteSelect = document.getElementById('siteSelect');

    // '_viewport' is a transient map-mode marker — never trigger an API call for it.
    if (!state || state === VIEWPORT_VALUE) {
        if (!state) {
            siteSelect.disabled = true;
            siteSelect.innerHTML = '<option value="">First select a state…</option>';
        }
        return;
    }

    document.getElementById('siteNumber').value = '';
    siteSelect.disabled = true;
    siteSelect.innerHTML = '<option value="">Loading sites…</option>';

    // Remove any previous error injected into this section
    document.getElementById('stateSelect').closest('.ctrl-section')
        .querySelector('.error')?.remove();

    try {
        const url = `https://waterservices.usgs.gov/nwis/site/?format=rdb&stateCd=${state}&hasDataTypeCd=iv&siteStatus=active&siteTypeCd=ST,ST-CA,ST-DCH,ST-TS`;
        const response = await fetch(url);
        if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);

        const text  = await response.text();
        const lines = text.split('\n').filter(l => !l.startsWith('#') && l.trim());

        if (lines.length < 3) throw new Error('No sites found for this state.');

        const headers     = lines[0].split('\t');
        const siteNoIdx   = headers.indexOf('site_no');
        const stationNmIdx = headers.indexOf('station_nm');
        if (siteNoIdx === -1 || stationNmIdx === -1)
            throw new Error('Unexpected response format from USGS site service.');

        const sites = lines.slice(2)
            .map(line => {
                const cols = line.split('\t');
                return { code: cols[siteNoIdx]?.trim(), name: cols[stationNmIdx]?.trim() };
            })
            .filter(s => s.code && s.name)
            .sort((a, b) => a.name.localeCompare(b.name));

        if (sites.length === 0) throw new Error('No sites found for this state.');

        siteSelect.innerHTML = '<option value="">Choose a gage…</option>';
        sites.forEach(site => {
            const opt = document.createElement('option');
            opt.value       = site.code;
            opt.textContent = `${site.name} (${site.code})`;
            siteSelect.appendChild(opt);
        });
        siteSelect.disabled = false;

        // Sync the browse map if it's open
        if (_onStateSelect) _onStateSelect(state);

    } catch (error) {
        siteSelect.innerHTML = '<option value="">Error loading sites — enter site # directly</option>';
        const errDiv = document.createElement('div');
        errDiv.className = 'error';
        errDiv.style.marginTop = '8px';
        errDiv.innerHTML = `<strong>Could not load sites for ${escapeHtml(state)}</strong><br>${escapeHtml(error.message)}`;
        document.getElementById('stateSelect').closest('.ctrl-section').appendChild(errDiv);
    }
}

// ── Parameter detection ───────────────────────────────────────────────────────

/**
 * Query the USGS IV endpoint and populate the parameter dropdown with
 * the parameters available at the given site.
 */
export async function detectAvailableParameters(siteNumber) {
    if (_fallbackTimer !== null) { clearTimeout(_fallbackTimer); _fallbackTimer = null; }
    if (_detectController !== null) { _detectController.abort(); _detectController = null; }

    _detectController = new AbortController();
    const { signal } = _detectController;

    const paramSelect    = document.getElementById('parameterSelect');
    const siteInput      = document.getElementById('siteNumber');
    const detectBtn      = document.getElementById('detectParams');
    paramSelect.disabled = true;
    siteInput.disabled   = true;
    detectBtn.disabled   = true;
    detectBtn.classList.add('detecting');
    paramSelect.innerHTML = '<option value="">Detecting parameters…</option>';

    try {
        const availableParams = await fetchAvailableParameters(siteNumber, signal);

        if (availableParams.size === 0) {
            paramSelect.innerHTML = '<option value="">No recognized parameters available</option>';
            return;
        }

        const priority = Object.keys(PARAMETERS); // insertion order in constants.js defines priority
        const sorted   = [...availableParams.keys()].sort((a, b) => {
            const ai = priority.indexOf(a);
            const bi = priority.indexOf(b);
            if (ai === -1 && bi === -1) return 0;
            if (ai === -1) return 1;
            if (bi === -1) return -1;
            return ai - bi;
        });

        paramSelect.innerHTML = '<option value="">Choose a parameter…</option>';
        sorted.forEach(code => {
            const p   = availableParams.get(code);
            const opt = document.createElement('option');
            opt.value       = code;
            opt.textContent = `${getParamLabel(code)} (${p.unit})`;
            paramSelect.appendChild(opt);
        });

        if (sorted.length > 0) paramSelect.value = sorted[0];
        paramSelect.disabled = false;

    } catch (error) {
        // Abort means a newer call superseded this one — silently discard.
        if (error.name === 'AbortError') return;

        console.error('Error detecting parameters:', error);
        // Fallback after 2 seconds: show common defaults
        paramSelect.innerHTML = '<option value="">Error — using defaults</option>';
        _fallbackTimer = setTimeout(() => {
            _fallbackTimer = null;
            paramSelect.innerHTML = `
                <option value="">Choose a parameter…</option>
                <option value="00060">Streamflow (ft³/s)</option>
                <option value="00065">Gage Height (ft)</option>
                <option value="00010">Water Temperature (°C)</option>`;
            paramSelect.disabled = false;
        }, 2000);
    } finally {
        _detectController = null;
        siteInput.disabled = false;
        detectBtn.disabled = false;
        detectBtn.classList.remove('detecting');
    }
}

// ── Event wiring ──────────────────────────────────────────────────────────────

/**
 * Wire up all sidebar control event listeners.
 * @param {{ onSaveSettings: Function, onStateSelect?: Function, onSiteNumberEdit?: Function }} callbacks
 */
export function initializeEventListeners({ onSaveSettings, onStateSelect, onSiteNumberEdit }) {
    _onStateSelect = onStateSelect ?? null;
    // State select → load sites
    document.getElementById('stateSelect').addEventListener('change', loadSitesForState);

    // Site select → detect params
    document.getElementById('siteSelect').addEventListener('change', e => {
        if (e.target.value) {
            document.getElementById('siteNumber').value = '';
            detectAvailableParameters(e.target.value);
        }
    });

    // Site number input → clear state/gage selects, save
    document.getElementById('siteNumber').addEventListener('input', e => {
        if (e.target.value) {
            document.getElementById('stateSelect').value  = '';
            document.getElementById('siteSelect').value   = '';
            document.getElementById('siteSelect').disabled = true;
        }
        if (onSiteNumberEdit) onSiteNumberEdit();
        onSaveSettings();
    });

    // Site number blur → detect params if non-empty
    document.getElementById('siteNumber').addEventListener('blur', e => {
        if (e.target.value.trim()) detectAvailableParameters(e.target.value.trim());
    });

    // Detect params button
    document.getElementById('detectParams').addEventListener('click', () => {
        const sn = document.getElementById('siteNumber').value.trim();
        if (sn) detectAvailableParameters(sn);
        else showError('Please enter a site number first.');
    });

    // Parameter select → hide restore notice, save
    document.getElementById('parameterSelect').addEventListener('change', () => {
        document.getElementById('paramRestoreNotice').style.display = 'none';
        onSaveSettings();
    });

    // Preset date buttons
    const presetBtns = document.querySelectorAll('.preset-btn');
    presetBtns.forEach(btn => {
        btn.addEventListener('click', e => {
            presetBtns.forEach(b => b.classList.remove('active'));
            e.target.classList.add('active');
            setPresetDates(parseInt(e.target.dataset.days, 10));
            onSaveSettings();
        });
    });

    // Date inputs → clear preset active state, save
    ['startDate', 'endDate'].forEach(id => {
        document.getElementById(id).addEventListener('change', () => {
            presetBtns.forEach(b => b.classList.remove('active'));
            onSaveSettings();
        });
    });

    // Add comparison series
    document.getElementById('addSeriesBtn').addEventListener('click', () => {
        addComparisonSeriesRow('', '00060', onSaveSettings);
        refreshAddSeriesBtn();
        onSaveSettings();
    });
}
