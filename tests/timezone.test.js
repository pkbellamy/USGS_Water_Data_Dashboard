import { describe, it, expect } from 'vitest';
import { gageZone, toClock, fromClock, startOfDay, toDay, toMonthDay, zoneLabel } from '../src/utils/timezone.js';

const central = gageZone('CST', true);

describe('gage time zones', () => {
    it.each([
        // abbreviation, daylight saving time, moment, clock at the gage
        ['CST',  true,  '2026-07-01T05:00:00Z', '2026-07-01T00:00', 'CDT'],
        ['CST',  true,  '2026-12-01T06:00:00Z', '2026-12-01T00:00', 'CST'],
        ['CST',  false, '2026-07-01T06:00:00Z', '2026-07-01T00:00', 'CST'],   // clock stays on standard time
        ['MST',  false, '2026-07-01T07:00:00Z', '2026-07-01T00:00', 'MST'],   // Arizona
        ['AKST', true,  '2026-07-01T08:00:00Z', '2026-07-01T00:00', 'AKDT'],
        ['HST',  false, '2026-07-01T10:00:00Z', '2026-07-01T00:00', 'HST'],
        ['AST',  false, '2026-07-01T04:00:00Z', '2026-07-01T00:00', 'AST'],   // Puerto Rico
        ['GST',  false, '2026-06-30T14:00:00Z', '2026-07-01T00:00', 'GST'],   // Guam
        [null,   false, '2026-07-01T00:00:00Z', '2026-07-01T00:00', 'UTC'],
    ])('%s with daylight saving time %s at %s', (abbreviation, dst, utc, clock, label) => {
        const zone = gageZone(abbreviation, dst), date = new Date(utc);
        expect(toClock(date, zone).toISOString().slice(0, 16)).toBe(clock);
        expect(fromClock(toClock(date, zone), zone)).toEqual(date);
        expect(zoneLabel(date, zone)).toBe(label);
    });

    it('starts days at local midnight on both sides of a clock change', () => {
        expect(startOfDay('2026-11-01', central).toISOString()).toBe('2026-11-01T05:00:00.000Z');
        expect(startOfDay('2026-11-01', central, 1).toISOString()).toBe('2026-11-02T06:00:00.000Z');
        expect(startOfDay('2026-03-08', central, 1).toISOString()).toBe('2026-03-09T05:00:00.000Z');
    });

    it('gives the day at the gage, not in UTC', () => {
        const evening = new Date('2027-01-01T03:00:00Z');
        expect(toDay(evening, central)).toBe('2026-12-31');
        expect(toMonthDay(evening, central)).toBe('12-31');
    });

    it("uses the viewer's zone when there is none", () => {
        expect(toMonthDay(new Date(2024, 2, 5, 0, 30))).toBe('03-05');
        expect(toMonthDay(new Date(2024, 11, 31, 23, 30))).toBe('12-31');
    });
});
