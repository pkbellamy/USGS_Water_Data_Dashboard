import { describe, it, expect } from 'vitest';
import { toChartSeries, usableSeries } from '../src/utils/parse.js';

const reading = (value, ...qualifiers) => ({ date: new Date(), value, qualifiers: ['P', ...qualifiers] });
const response = (...sensors) => ({
    site: { code: '01234567', name: 'Test Creek near Testville', zone: { iana: 'UTC', label: 'UTC' } },
    parameterCode: '00060',
    series: sensors.map((data, i) => ({ id: `s${i}`, label: `Sensor ${i}`, data })),
});

describe('toChartSeries', () => {
    it('labels the series and keeps missing readings', () => {
        const data = [reading(null, 'Ice'), reading(100), reading(110)];
        expect(toChartSeries(response(data), '#4682b4')).toEqual({
            data, color: '#4682b4', parameterCode: '00060', sensorId: 's0',
            siteName: 'Test Creek near Testville', siteCode: '01234567', zone: { iana: 'UTC', label: 'UTC' },
        });
    });

    it('uses the sensor asked for', () => {
        const result = toChartSeries(response([reading(1), reading(2)], [reading(3), reading(4)]), '#fff', 1);
        expect(result.sensorId).toBe('s1');
        expect(result.data[0].value).toBe(3);
    });

    it('throws when only one reading is valid, however many are missing', () => {
        expect(() => toChartSeries(response([reading(null), reading(100), reading(null)]), '#fff')).toThrow('Only one data point');
    });

    it('says why when every reading is missing', () => {
        expect(() => toChartSeries(response([reading(null, 'Ice'), reading(null, 'Ssn')]), '#fff'))
            .toThrow('No valid data points found for the selected parameters. USGS marked the readings as: Ice affected, Seasonal.');
    });
});

describe('usableSeries', () => {
    it('leaves out sensors that could not be drawn, and keeps the index of the others', () => {
        const good = [reading(1), reading(2)];
        expect(usableSeries(response(good, [reading(null), reading(3)], good)))
            .toEqual([{ index: 0, label: 'Sensor 0' }, { index: 2, label: 'Sensor 2' }]);
    });
});
