import { STORAGE_KEY, PARAMETERS } from '../constants.js';

const _isString    = v => typeof v === 'string';
const _isDate      = v => _isString(v) && /^\d{4}-\d{2}-\d{2}$/.test(v);
const _isParamCode = v => _isString(v) && Object.hasOwn(PARAMETERS, v);

/** Drop saved values the app could not use, so one damaged entry never stops the rest. */
function _sanitize(settings) {
    const clean = { ...settings };
    if (!_isString(clean.siteNumber))       delete clean.siteNumber;
    if (!_isParamCode(clean.parameterCode)) delete clean.parameterCode;
    if (!_isDate(clean.startDate))          delete clean.startDate;
    if (!_isDate(clean.endDate))            delete clean.endDate;
    if ('seriesConfig' in clean) {
        clean.seriesConfig = Array.isArray(clean.seriesConfig)
            ? clean.seriesConfig.filter(s => _isString(s?.siteNumber) && _isParamCode(s?.paramCode))
            : [];
    }
    return clean;
}

/**
 * Load and parse saved settings from localStorage.
 * Returns the settings object without any damaged values, or null if absent or unparseable.
 */
export function loadSettings() {
    try {
        const raw    = localStorage.getItem(STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : null;
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? _sanitize(parsed) : null;
    } catch {
        return null;
    }
}

/**
 * Persist settings to localStorage.
 * Fails silently (private browsing or storage full).
 */
export function saveSettings(settings) {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch {
        // localStorage unavailable — fail silently
    }
}
