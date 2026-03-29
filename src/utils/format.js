/**
 * Escape a string for safe insertion into HTML.
 * Applied to all API-sourced values before innerHTML assignment.
 */
export function escapeHtml(str) {
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/**
 * Format a Date as a human-readable relative time string.
 * Accepts an optional `now` timestamp (ms) for testability; defaults to Date.now().
 */
export function formatRelativeTime(date, now = Date.now()) {
    const diffMs = now - date.getTime();
    const mins   = Math.round(diffMs / 60_000);
    if (mins < 1)  return 'just now';
    if (mins < 60) return `${mins} minute${mins === 1 ? '' : 's'} ago`;
    const hrs = Math.round(mins / 60);
    if (hrs < 24)  return `${hrs} hour${hrs === 1 ? '' : 's'} ago`;
    const days = Math.round(hrs / 24);
    return `${days} day${days === 1 ? '' : 's'} ago`;
}

/**
 * Format a Date as "MM-DD" for USGS percentile map lookup.
 * e.g. March 5 → "03-05"
 */
export function toMonthDay(date) {
    return String(date.getMonth() + 1).padStart(2, '0') + '-' +
           String(date.getDate()).padStart(2, '0');
}
