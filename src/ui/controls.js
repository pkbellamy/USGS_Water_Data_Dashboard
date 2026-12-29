import { STATE_NAMES, PARAMETERS, PARAM_ACTIVE_DAYS, getParamLabel, getParamUnit } from '../constants.js';
import { escapeHtml } from '../utils/format.js';
import { fetchAvailableParameters, fetchSitesForState } from '../api/usgs.js';
import { addComparisonSeriesRow, refreshAddSeriesBtn } from './series.js';

// ── Naming convention ─────────────────────────────────────────────────────────
// `_` prefix: module-private state (_detectController, _onStateSelect,
// _viewportMode, _viewportLabelEl). Exported functions (populateStates,
// loadSitesForState, …) have no prefix — they are consumed by main.js.
// Internal-only helpers would use `_` if added.

// ── Module state ──────────────────────────────────────────────────────────────
let _detectController = null;  // AbortController for the in-flight fetchAvailableParameters call
let _detectPromise    = null;  // settles when the in-flight detection finishes; null when idle
let _detectedSite     = null;  // site whose parameters the dropdown lists; null if detection failed
let _unknownSite      = null;  // site the latest detection could not find; null otherwise
let _userParam        = null;  // parameter code the user last picked by hand
let _heldParam        = null;  // { site, code } selected before the latest detection blanked the dropdown
let _viewportMode     = false; // true while the sidebar is displaying viewport-mode sites
let _viewportLabelEl  = null;  // <span> showing "— Visible in map —" above stateSelect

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

// Callback set by initializeEventListeners — called with the state code the user picks.
let _onStateSelect = null;

// ── Viewport-mode site list ───────────────────────────────────────────────────

/**
 * Populate the sidebar site list with gages currently visible in the browse map.
 * Sets _viewportMode = true and shows a "— Visible in map —" label above stateSelect.
 * The user's selected gage is preserved: if it has moved out of view it stays in the
 * list, marked as such, so a pan never changes which gage Load Data will fetch.
 * @param {{ code: string, name: string }[]} sites — up to 500 visible gages, sorted by name
 * @param {number} totalCount — actual count before the 500 cap
 */
export function updateSiteSelectFromViewport(sites, totalCount) {
    _viewportMode = true;

    const stateSelect = document.getElementById('stateSelect');
    const siteSelect  = document.getElementById('siteSelect');

    // Show a label above stateSelect — create it once, reuse on subsequent calls
    if (!_viewportLabelEl) {
        _viewportLabelEl = document.createElement('span');
        _viewportLabelEl.className   = 'viewport-mode-label';
        _viewportLabelEl.textContent = '— Visible in map —';
        stateSelect.insertAdjacentElement('beforebegin', _viewportLabelEl);
    }

    // Clear stateSelect to blank so loadSitesForState never fires for a fake value
    stateSelect.value = '';

    // Remember the selection before the rebuild discards it
    const prevCode  = siteSelect.value;
    const prevOpt   = siteSelect.selectedOptions[0];
    const prevLabel = prevOpt?.dataset.label ?? prevOpt?.textContent;

    siteSelect.innerHTML = '';

    // Selectable empty option: without it the browser would auto-select the first gage
    const header = document.createElement('option');
    header.value = '';
    if (sites.length === 0) {
        header.textContent = 'No gages in current view';
    } else {
        header.textContent = totalCount > sites.length
            ? `Showing ${sites.length} of ${totalCount.toLocaleString()} — zoom in to narrow`
            : `${totalCount.toLocaleString()} gages in view`;
    }
    siteSelect.appendChild(header);

    if (prevCode && !sites.some(site => site.code === prevCode)) {
        const opt = document.createElement('option');
        opt.value         = prevCode;
        opt.dataset.label = prevLabel;
        opt.textContent   = `${prevLabel} — not in current view`;
        siteSelect.appendChild(opt);
    }

    sites.forEach(site => {
        const opt = document.createElement('option');
        opt.value       = site.code;
        opt.textContent = `${site.name} (${site.code})`;
        siteSelect.appendChild(opt);
    });

    siteSelect.value    = prevCode;
    siteSelect.disabled = sites.length === 0 && !prevCode;
}

/**
 * Remove the viewport label and reset siteSelect to the default prompt.
 * Call when the browse map closes or a real site is selected.
 */
export function clearViewportSiteSelect() {
    if (!_viewportMode) return;
    _viewportMode = false;
    _viewportLabelEl?.remove();
    _viewportLabelEl = null;

    const siteSelect = document.getElementById('siteSelect');
    siteSelect.disabled  = true;
    siteSelect.innerHTML = '<option value="">First select a state…</option>';
}

// ── State-based site loading ──────────────────────────────────────────────────

/**
 * Load gages for the selected state from the USGS Site Service.
 * Picking a state always wins over the "Visible in map" list.
 * @param {{ syncMap?: boolean }} [options] — syncMap: false when the map itself made the choice
 */
export async function loadSitesForState({ syncMap = true } = {}) {
    clearViewportSiteSelect();

    const state      = document.getElementById('stateSelect').value;
    const siteSelect = document.getElementById('siteSelect');

    if (!state) {
        siteSelect.disabled  = true;
        siteSelect.innerHTML = '<option value="">First select a state…</option>';
        return;
    }

    document.getElementById('siteNumber').value = '';
    siteSelect.disabled = true;
    siteSelect.innerHTML = '<option value="">Loading sites…</option>';

    // Remove any previous error injected into this section
    document.getElementById('stateSelect').closest('.ctrl-section')
        .querySelector('.error')?.remove();

    // Sync the browse map if it's open. Done before the request, so the map's state
    // filter stops it from replacing this list with the gages in view meanwhile.
    if (syncMap && _onStateSelect) _onStateSelect(state);

    const isCurrent = () => document.getElementById('stateSelect').value === state;
    try {
        const sites = await fetchSitesForState(state);
        if (!isCurrent()) return;  // the user has moved on to something else

        siteSelect.innerHTML = '<option value="">Choose a gage…</option>';
        sites.forEach(site => {
            const opt = document.createElement('option');
            opt.value       = site.code;
            opt.textContent = `${site.name} (${site.code})`;
            siteSelect.appendChild(opt);
        });
        siteSelect.disabled = false;

    } catch (error) {
        if (!isCurrent()) return;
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
 * Pick the parameter to select once a site's options are known. Keeps the previous
 * selection if it belongs to the same site. One the user chose by hand also carries over
 * to a new site, unless it is discontinued there; a mere default does not.
 * @param {string} siteNumber
 * @param {Map<string, { endDate?: string|null }>} available
 * @returns {string|null} parameter code, or null if there is nothing to keep
 */
function _paramToKeep(siteNumber, available) {
    if (!_heldParam || !available.has(_heldParam.code)) return null;
    const { site, code } = _heldParam;
    if (site === siteNumber) return code;
    return code === _userParam && _isActive(available.get(code)) ? code : null;
}

/** False if the parameter's latest reading is too old for it to still be measured. */
function _isActive({ endDate }) {
    return !endDate || Date.now() - Date.parse(endDate) <= PARAM_ACTIVE_DAYS * 86_400_000;
}

/** Offered when a site's own parameters cannot be looked up. */
const DEFAULT_PARAMS = ['00060', '00065', '00010'];

/** Fill the dropdown, still-measured parameters first, and select one. */
function _showParams(siteNumber, available, fallback) {
    const paramSelect = document.getElementById('parameterSelect');
    paramSelect.innerHTML = '<option value="">Choose a parameter…</option>';
    for (const [code, param] of available) {
        const opt = document.createElement('option');
        opt.value       = code;
        opt.textContent = `${getParamLabel(code)} (${param.unit})` +
            (_isActive(param) ? '' : ` — last data ${param.endDate}`);
        paramSelect.appendChild(opt);
    }
    paramSelect.value    = _paramToKeep(siteNumber, available) ?? fallback;
    paramSelect.disabled = false;
}

/** True if the latest parameter detection found that this site number does not exist. */
export function isUnknownSite(siteNumber) { return _unknownSite !== null && _unknownSite === siteNumber; }

/** Resolve once no parameter detection is in flight. Resolves at once when idle. */
export async function whenDetectionSettled() {
    while (_detectPromise) await _detectPromise;
}

/** True while a parameter detection request is in flight. */
export function isDetecting() { return _detectPromise !== null; }

/**
 * Query the USGS Site Service and populate the parameter dropdown with
 * the parameters available at the given site. If the lookup fails, common defaults are
 * offered instead, unless the site does not exist.
 * @param {string} siteNumber
 * @param {string} [preferredParam] — parameter to select if the site has it, or if that is unknown
 * @returns {Promise<void>} settles when detection finishes; never rejects
 */
export function detectAvailableParameters(siteNumber, preferredParam) {
    const promise = _detect(siteNumber, preferredParam);
    _detectPromise = promise;
    return promise;
}

async function _detect(siteNumber, preferredParam) {
    if (_detectController !== null) { _detectController.abort(); _detectController = null; }

    const controller  = new AbortController();
    const { signal }  = controller;
    _detectController = controller;

    const paramSelect    = document.getElementById('parameterSelect');
    const siteInput      = document.getElementById('siteNumber');
    const detectBtn      = document.getElementById('detectParams');
    if (preferredParam)         _heldParam = { site: siteNumber, code: preferredParam };
    else if (paramSelect.value) _heldParam = { site: _detectedSite, code: paramSelect.value };
    _detectedSite        = null;
    _unknownSite         = null;
    paramSelect.disabled = true;
    siteInput.disabled   = true;
    detectBtn.disabled   = true;
    detectBtn.classList.add('detecting');
    paramSelect.innerHTML = '<option value="">Detecting parameters…</option>';

    try {
        const availableParams = await fetchAvailableParameters(siteNumber, signal);
        if (signal.aborted) return;  // superseded while the response was being read
        _detectedSite = siteNumber;

        if (availableParams.size === 0) {
            paramSelect.innerHTML = '<option value="">No recognized parameters available</option>';
            return;
        }

        const priority = Object.keys(PARAMETERS); // insertion order in constants.js defines priority
        const sorted   = [...availableParams].sort(([a, pa], [b, pb]) =>
            _isActive(pb) - _isActive(pa) || priority.indexOf(a) - priority.indexOf(b));
        _showParams(siteNumber, new Map(sorted), sorted[0][0]);

    } catch (error) {
        // Abort means a newer call superseded this one — silently discard.
        if (signal.aborted) return;

        // The only input is the site number, so a rejected request also means a bad number
        if (error.kind === 'not-found' || error.kind === 'bad-request') {
            _unknownSite = siteNumber;
            paramSelect.innerHTML = '<option value="">Site not found — check the number</option>';
            return;
        }

        console.error('Error detecting parameters:', error);
        const codes = [...DEFAULT_PARAMS];
        if (_heldParam?.site === siteNumber && !codes.includes(_heldParam.code)) codes.push(_heldParam.code);
        _showParams(siteNumber, new Map(codes.map(c => [c, { unit: getParamUnit(c) }])), DEFAULT_PARAMS[0]);
    } finally {
        // A superseded call must not release the controls the newer call is holding
        if (_detectController === controller) {
            _detectController  = null;
            _detectPromise     = null;
            siteInput.disabled = false;
            detectBtn.disabled = false;
            detectBtn.classList.remove('detecting');
        }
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
    document.getElementById('stateSelect').addEventListener('change', () => loadSitesForState());

    // Site select → detect params
    document.getElementById('siteSelect').addEventListener('change', e => {
        if (e.target.value) {
            document.getElementById('siteNumber').value = '';
            detectAvailableParameters(e.target.value);
            onSaveSettings();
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

    // Site number blur → detect params if non-empty and not already listed
    document.getElementById('siteNumber').addEventListener('blur', e => {
        const sn = e.target.value.trim();
        if (sn && sn !== _detectedSite) detectAvailableParameters(sn);
    });

    // Detect params button
    document.getElementById('detectParams').addEventListener('click', () => {
        const sn    = document.getElementById('siteNumber').value.trim();
        if (sn) {
            detectAvailableParameters(sn);
        } else {
            // Show validation error at the input (sidebar domain), not in the chart area
            const input = document.getElementById('siteNumber');
            input.setCustomValidity('Please enter a site number first.');
            input.reportValidity();
            input.addEventListener('input', () => input.setCustomValidity(''), { once: true });
        }
    });

    // Parameter select → hide restore notice, save
    document.getElementById('parameterSelect').addEventListener('change', e => {
        _userParam = e.target.value || null;
        if (!_userParam) _heldParam = null;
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
