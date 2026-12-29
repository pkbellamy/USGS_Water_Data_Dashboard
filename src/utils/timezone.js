// Times are shown in the gage's own time zone. USGS gives each gage a standard-time
// abbreviation and says whether its clock follows daylight saving time; readings arrive
// in UTC. A `zone` is { iana, label }: label is set only when the clock never changes.
// Every function here falls back to the viewer's own zone when no zone is given.

const STANDARD = {
    AST:  { iana: 'America/Halifax',     utc: -4 },
    EST:  { iana: 'America/New_York',    utc: -5 },
    CST:  { iana: 'America/Chicago',     utc: -6 },
    MST:  { iana: 'America/Denver',      utc: -7 },
    PST:  { iana: 'America/Los_Angeles', utc: -8 },
    AKST: { iana: 'America/Anchorage',   utc: -9 },
    HST:  { iana: 'America/Adak',        utc: -10 },
    SST:  { iana: 'Pacific/Pago_Pago',   utc: -11 },
    GST:  { iana: 'Pacific/Guam',        utc: 10 },   // Guam, not the Gulf
};
const UTC = { iana: 'UTC', label: 'UTC' };

/**
 * @param {string|null} abbreviation — e.g. 'CST'
 * @param {boolean} usesDst
 * @returns {{ iana: string, label: string|null }} UTC if the abbreviation is not known
 */
export function gageZone(abbreviation, usesDst) {
    const std = STANDARD[abbreviation];
    if (!std) return UTC;
    if (usesDst) return { iana: std.iana, label: null };
    // The sign of Etc/GMT names is reversed: Etc/GMT+6 is UTC-6
    return { iana: `Etc/GMT${std.utc < 0 ? '+' : '-'}${Math.abs(std.utc)}`, label: abbreviation };
}

const _formatters = new Map();
function _formatter(iana, options) {
    const key = `${iana}|${Object.keys(options)[0]}`;
    if (!_formatters.has(key)) {
        _formatters.set(key, new Intl.DateTimeFormat('en-US', { timeZone: iana, ...options }));
    }
    return _formatters.get(key);
}

const CLOCK = { hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' };

/** The gage's wall-clock time, as a Date whose UTC fields hold it. Format it with UTC methods only. */
export function toClock(date, zone) {
    const p = {};
    for (const { type, value } of _formatter(zone?.iana, CLOCK).formatToParts(date)) p[type] = Number(value);
    return new Date(Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second));
}

/** Inverse of toClock. */
export function fromClock(clock, zone) {
    const wall    = clock.getTime();
    const offset  = t => toClock(new Date(t), zone).getTime() - Math.floor(t / 1000) * 1000;
    return new Date(wall - offset(wall - offset(wall)));
}

/** The moment a calendar day ("YYYY-MM-DD") begins at the gage, `addDays` days later. */
export function startOfDay(day, zone, addDays = 0) {
    const clock = new Date(`${day}T00:00:00Z`);
    clock.setUTCDate(clock.getUTCDate() + addDays);
    return fromClock(clock, zone);
}

/** Calendar day at the gage, "YYYY-MM-DD". */
export function toDay(date, zone) {
    return toClock(date, zone).toISOString().slice(0, 10);
}

/** Calendar day at the gage as "MM-DD", the key of percentile data. */
export function toMonthDay(date, zone) {
    return toDay(date, zone).slice(5);
}

/** Abbreviation in force at a moment, e.g. 'CDT' in July. */
export function zoneLabel(date, zone) {
    if (zone?.label) return zone.label;
    return _formatter(zone?.iana, { timeZoneName: 'short' }).formatToParts(date)
        .find(p => p.type === 'timeZoneName').value;
}
