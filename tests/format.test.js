import { describe, it, expect } from 'vitest';
import { escapeHtml, formatRelativeTime, toMonthDay } from '../src/utils/format.js';

// ─── escapeHtml ───────────────────────────────────────────────────────────────

describe('escapeHtml', () => {
    it('escapes ampersands', () => {
        expect(escapeHtml('a & b')).toBe('a &amp; b');
    });
    it('escapes less-than', () => {
        expect(escapeHtml('<script>')).toBe('&lt;script&gt;');
    });
    it('escapes greater-than', () => {
        expect(escapeHtml('1 > 0')).toBe('1 &gt; 0');
    });
    it('escapes double quotes', () => {
        expect(escapeHtml('"hello"')).toBe('&quot;hello&quot;');
    });
    it('escapes single quotes', () => {
        expect(escapeHtml("it's")).toBe('it&#39;s');
    });
    it('escapes all special chars together', () => {
        expect(escapeHtml('<a href="x" & y=\'z\'>')).toBe('&lt;a href=&quot;x&quot; &amp; y=&#39;z&#39;&gt;');
    });
    it('passes through plain strings unchanged', () => {
        expect(escapeHtml('Hello World 123')).toBe('Hello World 123');
    });
    it('coerces non-strings via String()', () => {
        expect(escapeHtml(42)).toBe('42');
        expect(escapeHtml(null)).toBe('null');
    });
});

// ─── formatRelativeTime ───────────────────────────────────────────────────────

describe('formatRelativeTime', () => {
    const now = new Date('2024-06-01T12:00:00Z').getTime();

    it('returns "just now" for < 1 minute ago', () => {
        const date = new Date(now - 20_000); // 20 seconds ago — Math.round(20/60) = 0
        expect(formatRelativeTime(date, now)).toBe('just now');
    });
    it('returns singular minute', () => {
        const date = new Date(now - 60_000); // exactly 1 minute
        expect(formatRelativeTime(date, now)).toBe('1 minute ago');
    });
    it('returns plural minutes', () => {
        const date = new Date(now - 5 * 60_000);
        expect(formatRelativeTime(date, now)).toBe('5 minutes ago');
    });
    it('returns singular hour', () => {
        const date = new Date(now - 60 * 60_000);
        expect(formatRelativeTime(date, now)).toBe('1 hour ago');
    });
    it('returns plural hours', () => {
        const date = new Date(now - 3 * 60 * 60_000);
        expect(formatRelativeTime(date, now)).toBe('3 hours ago');
    });
    it('returns singular day', () => {
        const date = new Date(now - 24 * 60 * 60_000);
        expect(formatRelativeTime(date, now)).toBe('1 day ago');
    });
    it('returns plural days', () => {
        const date = new Date(now - 7 * 24 * 60 * 60_000);
        expect(formatRelativeTime(date, now)).toBe('7 days ago');
    });
});

// ─── toMonthDay ───────────────────────────────────────────────────────────────

describe('toMonthDay', () => {
    it('formats January 1 as 01-01', () => {
        expect(toMonthDay(new Date(2024, 0, 1))).toBe('01-01');
    });
    it('formats December 31 as 12-31', () => {
        expect(toMonthDay(new Date(2024, 11, 31))).toBe('12-31');
    });
    it('pads single-digit day', () => {
        expect(toMonthDay(new Date(2024, 2, 5))).toBe('03-05');
    });
    it('pads single-digit month', () => {
        expect(toMonthDay(new Date(2024, 8, 15))).toBe('09-15');
    });
});
