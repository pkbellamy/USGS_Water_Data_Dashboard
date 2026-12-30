// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { loadPage } from './helpers.js';

let renderChart, updateChartOverlays;

const HOUR = 3_600_000;
const T0   = new Date(2024, 5, 10).getTime();

function series(values, parameterCode = '00060', extra = {}) {
    return {
        data: values.map((v, i) => ({
            date: new Date(T0 + i * HOUR), value: v, qualifiers: v === null ? ['P', 'Ice'] : ['P'],
        })),
        parameterCode, siteName: 'Site', siteCode: '1', color: '#4682b4', ...extra,
    };
}

const pctMap = () => new Map(Array.from({ length: 30 }, (_, i) =>
    [`06-${String(i + 1).padStart(2, '0')}`, { P10: 10, P25: 25, P75: 75, P90: 90 }]));

const path      = sel => document.querySelector(`#chart ${sel}`).getAttribute('d');
const subpaths  = sel => path(sel).split('M').length - 1;
const firstX    = d => parseFloat(d.match(/^M(-?[\d.]+)/)[1]);
const plotGroup = () => document.querySelector('#chart svg > g');

/** Zoom with a real wheel event, as a user would. */
function wheelZoom() {
    plotGroup().dispatchEvent(new WheelEvent('wheel', { deltaY: -500, clientX: 300, clientY: 100, bubbles: true }));
}
/** Hover at a pixel offset from the left edge of the plot. */
function hoverAt(x) {
    const overlay = document.querySelector('#chart svg > g > rect');
    overlay.dispatchEvent(new MouseEvent('mousemove', { clientX: x, clientY: 50, bubbles: true }));
    return [...document.querySelectorAll('.tooltip')].at(-1);
}

beforeEach(async () => {
    loadPage();
    vi.resetModules();   // chart.js keeps one tooltip element, which loadPage has just removed
    ({ renderChart, updateChartOverlays } = await import('../src/ui/chart.js'));
    Object.defineProperty(document.getElementById('chart'), 'clientWidth', { value: 700, configurable: true });
});

describe('missing readings', () => {
    it('leaves a gap in the line and the area, also after zooming', () => {
        renderChart([series([10, 20, null, null, 30, 40])], null);
        expect(subpaths('.line-main')).toBe(2);
        expect(subpaths('.area-main')).toBe(2);
        const before = path('.line-main');
        wheelZoom();
        expect(path('.line-main')).not.toBe(before);
        expect(subpaths('.line-main')).toBe(2);
        expect(subpaths('.area-main')).toBe(2);
    });

    it('leaves a gap in comparison lines, also after zooming', () => {
        renderChart([series([1, 2, 3, 4, 5]), series([10, 20, null, 30, 40])], null);
        expect(subpaths('.line-series-0')).toBe(1);
        expect(subpaths('.line-series-1')).toBe(2);
        wheelZoom();
        expect(subpaths('.line-series-1')).toBe(2);
    });

    it('does not pull the y axis down to zero', () => {
        renderChart([series([1000, 1010, null, 1020])], null);
        const ticks = [...document.querySelectorAll('.axis-left .tick text')].map(t => parseFloat(t.textContent.replace(',', '')));
        expect(Math.min(...ticks)).toBeGreaterThan(900);
    });

    it('shows an outage at the end of the range as empty space', () => {
        renderChart([series([10, 20, 30, null, null, null])], null);
        const xs = path('.line-main').match(/-?[\d.]+(?=,)/g).map(Number);
        expect(Math.max(...xs)).toBeLessThan(300);   // plot is 600 px wide
    });

    it('says so in the tooltip, with the quality code, and draws no dot', () => {
        renderChart([series([10, 20, null, 30, 40])], pctMap());
        const tip = hoverAt(300);                     // middle reading
        expect(tip.textContent).toContain('No reading');
        expect(tip.textContent).toContain('Ice affected');
        expect(document.querySelector('#chart circle').parentNode.style.display).toBe('none');
    });
});

describe('percentile data that arrives after the first render', () => {
    beforeEach(() => {
        renderChart([series(Array(72).fill(50))], null, { showBands: true });
        updateChartOverlays({ showBands: true, pctData: pctMap() });
    });

    it('moves the bands with the line on zoom', () => {
        expect(firstX(path('.pct-normal'))).toBeCloseTo(firstX(path('.line-main')), 0);
        wheelZoom();
        expect(firstX(path('.line-main'))).toBeLessThan(0);
        expect(firstX(path('.pct-normal'))).toBeCloseTo(firstX(path('.line-main')), 0);
    });

    it('adds the condition to the tooltip', () => {
        expect(hoverAt(300).textContent).toContain('Near normal for this day-of-year');
    });
});

describe('comparison axes', () => {
    const axisText = () => [...document.querySelectorAll('#chart svg > g > text')].map(t => t.textContent);

    it('puts each series on the axis of its unit', () => {
        renderChart([
            series([100, 200], '00060'), series([1000, 2000], '00060'), series([1, 2], '00065'),
        ], null);
        const ys = i => path(`.line-series-${i}`).match(/(?<=,)-?[\d.]+/g).map(Number);
        // Same unit, same axis: 200 at one site must sit below 1000 at the other
        expect(ys(0)[1]).toBeGreaterThan(ys(1)[0]);
        // Gage height has the right axis to itself, so 1 to 2 ft spans most of the height
        const right = [...document.querySelectorAll('.axis-right .tick text')].map(t => parseFloat(t.textContent));
        expect(Math.max(...right)).toBeLessThan(5);
        expect(axisText()).toContain('Streamflow (ft³/s)');
        expect(axisText()).toContain('Gage Height (ft)');
        const tip = hoverAt(10).innerHTML;
        expect(tip.match(/\((L|R)\)/g)).toEqual(['(L)', '(L)', '(R)']);
    });

    it('labels an axis with only the unit when its parameters differ', () => {
        renderChart([
            series([100, 200], '00060'), series([1, 2], '00065'), series([5, 6], '72019'),
        ], null);
        expect(axisText()).toContain('ft');
        expect(axisText()).not.toContain('Gage Height (ft)');
    });
});

describe('ticks', () => {
    const labels = () => [...document.querySelectorAll('.axis-bottom .tick')].map(t => t.textContent);

    it('show the time between the dates on a short range', () => {
        renderChart([series(Array(30).fill(1))], null);   // midnight to 5 AM the next day
        expect(labels()).toContain('06/10');
        expect(labels()).toContain('06/11');
        expect(labels()).toContain('12 PM');
        expect(new Set(labels()).size).toBe(labels().length);
    });

    it('name the date once if midnight is out of view', () => {
        const s = series(Array(6).fill(1));
        s.data.forEach(d => { d.date = new Date(d.date.getTime() + 9 * HOUR); });
        renderChart([s], null);
        expect(labels()[0]).toBe('06/10 9 AM');
        expect(labels().filter(l => l.includes('/'))).toHaveLength(1);
    });
});

describe('percentile bands', () => {
    it('reach the last reading', () => {
        renderChart([series(Array(43).fill(50))], pctMap(), { showBands: true });   // ends at 6 PM
        const xs = path('.pct-normal').match(/-?[\d.]+(?=,)/g).map(Number);
        expect(Math.max(...xs)).toBeCloseTo(600, 0);
    });
});

describe('times', () => {
    // 2024-06-10 23:30 at a gage in Alaska. Tests run in other time zones, where it is already the 11th.
    const alaska = { iana: 'America/Anchorage', label: null };
    const start  = Date.parse('2024-06-11T07:30:00Z');
    const late   = (values, extra) => ({ ...series(values, '00060', { zone: alaska, ...extra }),
        data: values.map((value, i) => ({ date: new Date(start + i * HOUR), value, qualifiers: ['P'] })) });
    const title  = () => [...document.querySelectorAll('#chart svg > g > text')].map(t => t.textContent);

    it('are shown on the clock of the gage, with its zone', () => {
        renderChart([late([1, 2, 3])], null);
        expect(hoverAt(0).textContent).toContain('Jun 10, 2024 11:30 PM AKDT');
        expect(title()).toContain('Date (AKDT)');
    });

    it('put ticks at midnight at the gage', () => {
        renderChart([late(Array(24 * 6).fill(1))], null);
        const tick = [...document.querySelectorAll('.axis-bottom .tick')].find(t => t.textContent === '06/11');
        const x    = parseFloat(tick.getAttribute('transform').match(/\(([\d.]+)/)[1]);
        expect(x).toBeCloseTo(0.5 / 143 * 600 + 0.5, 0);   // d3 centers ticks on half pixels
        //   // half an hour after the first reading
    });

    it('rate a reading by the day at the gage', () => {
        const only10th = new Map([['06-10', { P10: 1, P25: 2, P75: 4, P90: 5 }]]);
        renderChart([late([3, 3, 3])], only10th);
        expect(hoverAt(0).textContent).toContain('Near normal');
        expect(hoverAt(600).textContent).not.toContain('Near normal');
    });

    it('of a comparison use the zone of its first series', () => {
        renderChart([late([1, 2, 3]), late([1, 2, 3], { zone: { iana: 'UTC', label: 'UTC' } })], null);
        expect(hoverAt(0).textContent).toContain('11:30 PM AKDT');
    });
});
