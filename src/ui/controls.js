import { STATE_NAMES, getParamLabel } from '../constants.js';
import { escapeHtml } from '../utils/format.js';
import { fetchAvailableParameters } from '../api/usgs.js';
import { showError } from './stats.js';
import { addComparisonSeriesRow, refreshAddSeriesBtn } from './series.js';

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

/** Load gages for the selected state from the USGS Site Service. */
export async function loadSitesForState() {
    const state      = document.getElementById('stateSelect').value;
    const siteSelect = document.getElementById('siteSelect');

    if (!state) {
        siteSelect.disabled = true;
        siteSelect.innerHTML = '<option value="">First select a state…</option>';
        return;
    }

    document.getElementById('siteNumber').value = '';
    siteSelect.disabled = true;
    siteSelect.innerHTML = '<option value="">Loading sites…</option>';

    // Remove any previous error injected into this section
    document.getElementById('stateSelect').closest('.ctrl-section')
        .querySelector('.error')?.remove();

    try {
        const url = `https://waterservices.usgs.gov/nwis/site/?format=rdb&stateCd=${state}&hasDataTypeCd=iv&siteStatus=active`;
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
    const paramSelect = document.getElementById('parameterSelect');
    paramSelect.disabled = true;
    paramSelect.innerHTML = '<option value="">Detecting parameters…</option>';

    try {
        const availableParams = await fetchAvailableParameters(siteNumber);

        if (availableParams.size === 0) {
            paramSelect.innerHTML = '<option value="">No recognized parameters available</option>';
            return;
        }

        const priority = ['00060', '00065', '00010', '00045', '00400', '00095', '00300', '63160', '72019', '00020'];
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
        console.error('Error detecting parameters:', error);
        // Fallback after 2 seconds: show common defaults
        paramSelect.innerHTML = '<option value="">Error — using defaults</option>';
        setTimeout(() => {
            paramSelect.innerHTML = `
                <option value="">Choose a parameter…</option>
                <option value="00060">Streamflow (ft³/s)</option>
                <option value="00065">Gage Height (ft)</option>
                <option value="00010">Water Temperature (°C)</option>`;
            paramSelect.disabled = false;
        }, 2000);
    }
}

// ── Event wiring ──────────────────────────────────────────────────────────────

/**
 * Wire up all sidebar control event listeners.
 * @param {{ onSaveSettings: Function }} callbacks
 */
export function initializeEventListeners({ onSaveSettings }) {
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
    document.querySelectorAll('.preset-btn').forEach(btn => {
        btn.addEventListener('click', e => {
            document.querySelectorAll('.preset-btn').forEach(b => b.classList.remove('active'));
            e.target.classList.add('active');
            setPresetDates(parseInt(e.target.dataset.days));
            onSaveSettings();
        });
    });

    // Date inputs → clear preset active state, save
    ['startDate', 'endDate'].forEach(id => {
        document.getElementById(id).addEventListener('change', () => {
            document.querySelectorAll('.preset-btn').forEach(b => b.classList.remove('active'));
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
