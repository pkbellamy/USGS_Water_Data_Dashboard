import { describe, it, expect } from 'vitest';
import { parseRdbPercentiles } from '../src/utils/parse.js';

// Minimal valid RDB text with 2 data rows
const VALID_RDB = [
    'agency_cd\tsite_no\tparameter_cd\tts_id\tloc_web_ds\tmonth_nu\tday_nu\tbegin_yr\tend_yr\tcount_nu\tp10_va\tp25_va\tp75_va\tp90_va',
    '5s\t15s\t5s\t5n\t30s\t3n\t3n\t6n\t6n\t8n\t12s\t12s\t12s\t12s',
    'USGS\t01234567\t00060\t1\t\t1\t1\t1990\t2023\t33\t120\t200\t800\t1200',
    'USGS\t01234567\t00060\t1\t\t1\t2\t1990\t2023\t33\t130\t210\t810\t1210',
].join('\n');

// RDB with comment lines and blank lines mixed in
const RDB_WITH_COMMENTS = [
    '# This is a comment',
    '# Another comment',
    'agency_cd\tsite_no\tparameter_cd\tts_id\tloc_web_ds\tmonth_nu\tday_nu\tbegin_yr\tend_yr\tcount_nu\tp10_va\tp25_va\tp75_va\tp90_va',
    '5s\t15s\t5s\t5n\t30s\t3n\t3n\t6n\t6n\t8n\t12s\t12s\t12s\t12s',
    '',
    'USGS\t01234567\t00060\t1\t\t3\t15\t1990\t2023\t33\t50\t100\t400\t600',
].join('\n');

// RDB where P10 and P90 are absent (dash or empty)
const RDB_MISSING_OUTER = [
    'agency_cd\tsite_no\tparameter_cd\tts_id\tloc_web_ds\tmonth_nu\tday_nu\tbegin_yr\tend_yr\tcount_nu\tp10_va\tp25_va\tp75_va\tp90_va',
    '5s\t15s\t5s\t5n\t30s\t3n\t3n\t6n\t6n\t8n\t12s\t12s\t12s\t12s',
    'USGS\t01234567\t00060\t1\t\t6\t21\t1990\t2023\t5\t\t200\t800\t',
].join('\n');

describe('parseRdbPercentiles', () => {
    it('returns null for empty input', () => {
        expect(parseRdbPercentiles('')).toBeNull();
    });

    it('returns null for input with fewer than 3 non-comment lines', () => {
        expect(parseRdbPercentiles('# comment\nheader_only')).toBeNull();
    });

    it('returns null when required columns are missing', () => {
        const noMonthCol = 'agency_cd\tsite_no\tday_nu\tp10_va\tp25_va\tp75_va\tp90_va\n5s\t15s\t3n\t12s\t12s\t12s\t12s\nUSGS\t01234567\t1\t120\t200\t800\t1200';
        expect(parseRdbPercentiles(noMonthCol)).toBeNull();
    });

    it('parses a valid RDB response into a Map', () => {
        const result = parseRdbPercentiles(VALID_RDB);
        expect(result).toBeInstanceOf(Map);
    });

    it('keys are formatted as MM-DD', () => {
        const result = parseRdbPercentiles(VALID_RDB);
        expect(result.has('01-01')).toBe(true);
        expect(result.has('01-02')).toBe(true);
    });

    it('parses percentile values correctly', () => {
        const result = parseRdbPercentiles(VALID_RDB);
        const jan1 = result.get('01-01');
        expect(jan1).toEqual({ P10: 120, P25: 200, P75: 800, P90: 1200 });
    });

    it('handles comment lines and blank lines', () => {
        const result = parseRdbPercentiles(RDB_WITH_COMMENTS);
        expect(result).toBeInstanceOf(Map);
        expect(result.has('03-15')).toBe(true);
    });

    it('falls back to P25/P75 when P10/P90 are absent', () => {
        const result = parseRdbPercentiles(RDB_MISSING_OUTER);
        const entry  = result.get('06-21');
        expect(entry.P10).toBe(entry.P25); // fallback
        expect(entry.P90).toBe(entry.P75); // fallback
        expect(entry.P25).toBe(200);
        expect(entry.P75).toBe(800);
    });

    it('skips rows where P25 or P75 are NaN', () => {
        const rdbBadRow = [
            'agency_cd\tsite_no\tparameter_cd\tts_id\tloc_web_ds\tmonth_nu\tday_nu\tbegin_yr\tend_yr\tcount_nu\tp10_va\tp25_va\tp75_va\tp90_va',
            '5s\t15s\t5s\t5n\t30s\t3n\t3n\t6n\t6n\t8n\t12s\t12s\t12s\t12s',
            'USGS\t01234567\t00060\t1\t\t2\t14\t1990\t2023\t2\t\t\t\t', // all NaN
        ].join('\n');
        expect(parseRdbPercentiles(rdbBadRow)).toBeNull();
    });

    it('returns null when all data rows are skipped', () => {
        const rdbNoData = [
            'agency_cd\tsite_no\tparameter_cd\tts_id\tloc_web_ds\tmonth_nu\tday_nu\tbegin_yr\tend_yr\tcount_nu\tp10_va\tp25_va\tp75_va\tp90_va',
            '5s\t15s\t5s\t5n\t30s\t3n\t3n\t6n\t6n\t8n\t12s\t12s\t12s\t12s',
        ].join('\n');
        expect(parseRdbPercentiles(rdbNoData)).toBeNull();
    });
});
