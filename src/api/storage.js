import { STORAGE_KEY } from '../constants.js';

/**
 * Load and parse saved settings from localStorage.
 * Returns the settings object, or null if absent or unparseable.
 */
export function loadSettings() {
    try {
        const raw    = localStorage.getItem(STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : null;
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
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
