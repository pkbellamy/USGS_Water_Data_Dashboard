import { describe, it, expect } from 'vitest';
import { parseRdbRows, parseRdbPercentiles, parseSeriesFromResponse } from '../src/utils/parse.js';

// ─── parseRdbRows ─────────────────────────────────────────────────────────────

describe('parseRdbRows', () => {
    it('returns null for empty string', () => {
        expect(parseRdbRows('')).toBeNull();
    });

    it('returns null for a single non-comment line', () => {
        expect(parseRdbRows('header_only')).toBeNull();
    });

    it('returns null for exactly two non-comment lines (no data rows)', () => {
        expect(parseRdbRows('header\ndatatypes')).toBeNull();
    });

    it('returns an object with headers and rows for 3+ non-comment lines', () => {
        const text = 'col_a\tcol_b\n5s\t5s\nval1\tval2';
        const result = parseRdbRows(text);
        expect(result).not.toBeNull();
        expect(result).toHaveProperty('headers');
        expect(result).toHaveProperty('rows');
    });

    it('splits headers on tab', () => {
        const text = 'col_a\tcol_b\tcol_c\n5s\t5s\t5s\nval1\tval2\tval3';
        expect(parseRdbRows(text).headers).toEqual(['col_a', 'col_b', 'col_c']);
    });

    it('excludes the RDB datatype row (index 1) from rows', () => {
        const text = 'col_a\tcol_b\n5s\t5s\nrow1a\trow1b\nrow2a\trow2b';
        const { rows } = parseRdbRows(text);
        expect(rows).toHaveLength(2);
        expect(rows[0]).toEqual(['row1a', 'row1b']);
    });

    it('strips comment lines beginning with #', () => {
        const text = '# comment\ncol_a\tcol_b\n5s\t5s\nval1\tval2';
        const result = parseRdbRows(text);
        expect(result).not.toBeNull();
        expect(result.headers[0]).toBe('col_a');
    });

    it('strips blank lines', () => {
        const text = 'col_a\tcol_b\n5s\t5s\n\nval1\tval2';
        const { rows } = parseRdbRows(text);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toEqual(['val1', 'val2']);
    });
});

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
        expect(jan1).toEqual({ P10: 120, P25: 200, P75: 800, P90: 1200, n: 33 });
    });

    it('includes max and min when max_va and min_va columns are present', () => {
        const rdb = 'month_nu\tday_nu\tp10_va\tp25_va\tp75_va\tp90_va\tmax_va\tmin_va\n5n\t3n\t12s\t12s\t12s\t12s\t12s\t12s\n1\t1\t10\t20\t80\t120\t500\t3.5\n';
        expect(parseRdbPercentiles(rdb).get('01-01')).toEqual({ P10: 10, P25: 20, P75: 80, P90: 120, max: 500, min: 3.5 });
    });

    it('includes n (years of data for the day) when a count_nu column is present', () => {
        const rdb = 'month_nu\tday_nu\tcount_nu\tp10_va\tp25_va\tp75_va\tp90_va\n3n\t3n\t8n\t12s\t12s\t12s\t12s\n1\t1\t21\t10\t20\t80\t120\n';
        expect(parseRdbPercentiles(rdb).get('01-01')).toEqual({ P10: 10, P25: 20, P75: 80, P90: 120, n: 21 });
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

// ─── parseSeriesFromResponse ──────────────────────────────────────────────────

function makeUsgsResponse(values, paramCode = '00060') {
    return {
        value: {
            timeSeries: [{
                variable: { variableCode: [{ value: paramCode }] },
                sourceInfo: {
                    siteName: 'Test Creek near Testville',
                    siteCode: [{ value: '01234567' }],
                    geoLocation: { geogLocation: { latitude: 39.0, longitude: -105.0 } },
                    siteProperty: [],
                },
                values: [{ value: values, method: [{ methodDescription: '' }] }],
            }],
        },
    };
}

function makeValue(dateTime, value, qualifiers = []) {
    return { dateTime, value: String(value), qualifiers };
}

describe('parseSeriesFromResponse', () => {
    it('returns a series object for valid data', () => {
        const response = makeUsgsResponse([
            makeValue('2024-01-01T00:00:00-05:00', 100),
            makeValue('2024-01-01T01:00:00-05:00', 110),
        ]);
        const result = parseSeriesFromResponse(response, '00060', '#4682b4');
        expect(result.siteName).toBe('Test Creek near Testville');
        expect(result.siteCode).toBe('01234567');
        expect(result.parameterCode).toBe('00060');
        expect(result.color).toBe('#4682b4');
        expect(result.data).toHaveLength(2);
    });

    it('parses date and value fields correctly', () => {
        const response = makeUsgsResponse([
            makeValue('2024-06-15T12:00:00-05:00', 250),
        ]);
        // Add second point so it doesn't throw for length=1
        const response2 = makeUsgsResponse([
            makeValue('2024-06-15T12:00:00-05:00', 250),
            makeValue('2024-06-15T13:00:00-05:00', 260),
        ]);
        const result = parseSeriesFromResponse(response2, '00060', '#fff');
        expect(result.data[0].value).toBe(250);
        expect(result.data[0].date).toBeInstanceOf(Date);
    });

    it('keeps USGS_MISSING readings (-999999) as nulls with their qualifiers', () => {
        const response = makeUsgsResponse([
            makeValue('2024-01-01T00:00:00Z', -999999, ['P', 'Ice']),
            makeValue('2024-01-01T01:00:00Z', 100),
            makeValue('2024-01-01T02:00:00Z', 110),
        ]);
        const result = parseSeriesFromResponse(response, '00060', '#fff');
        expect(result.data.map(d => d.value)).toEqual([null, 100, 110]);
        expect(result.data[0].qualifiers).toEqual(['P', 'Ice']);
    });

    it('turns non-numeric values into nulls', () => {
        const response = makeUsgsResponse([
            makeValue('2024-01-01T00:00:00Z', 'Ice'),
            makeValue('2024-01-01T01:00:00Z', 100),
            makeValue('2024-01-01T02:00:00Z', 110),
        ]);
        const result = parseSeriesFromResponse(response, '00060', '#fff');
        expect(result.data.map(d => d.value)).toEqual([null, 100, 110]);
    });

    it('throws when only one reading is valid, however many are missing', () => {
        const response = makeUsgsResponse([
            makeValue('2024-01-01T00:00:00Z', -999999),
            makeValue('2024-01-01T01:00:00Z', 100),
            makeValue('2024-01-01T02:00:00Z', -999999),
        ]);
        expect(() => parseSeriesFromResponse(response, '00060', '#fff')).toThrow('Only one data point');
    });

    it('says why when every reading is missing', () => {
        const response = makeUsgsResponse([
            makeValue('2024-01-01T00:00:00Z', -999999, ['P', 'Ice']),
            makeValue('2024-01-01T01:00:00Z', -999999, ['P', 'Ssn']),
        ]);
        expect(() => parseSeriesFromResponse(response, '00060', '#fff'))
            .toThrow('USGS marked the readings as: Ice affected, Seasonal.');
    });

    it('throws when no matching parameter series found', () => {
        const response = makeUsgsResponse([
            makeValue('2024-01-01T00:00:00Z', 100),
            makeValue('2024-01-01T01:00:00Z', 110),
        ], '00065'); // response has 00065, but we ask for 00060
        expect(() => parseSeriesFromResponse(response, '00060', '#fff'))
            .toThrow('No matching time series found');
    });

    it('throws when all values are filtered out', () => {
        const response = makeUsgsResponse([
            makeValue('2024-01-01T00:00:00Z', -999999),
            makeValue('2024-01-01T01:00:00Z', -999999),
        ]);
        expect(() => parseSeriesFromResponse(response, '00060', '#fff'))
            .toThrow('No valid data points');
    });

    it('throws when only one valid data point exists', () => {
        const response = makeUsgsResponse([
            makeValue('2024-01-01T00:00:00Z', 100),
        ]);
        expect(() => parseSeriesFromResponse(response, '00060', '#fff'))
            .toThrow('Only one data point');
    });

    it('extracts timezone label from first dateTime', () => {
        const response = makeUsgsResponse([
            makeValue('2024-01-01T00:00:00-07:00', 100),
            makeValue('2024-01-01T01:00:00-07:00', 110),
        ]);
        const result = parseSeriesFromResponse(response, '00060', '#fff');
        expect(result.tzLabel).toBe('-07:00');
    });
});
