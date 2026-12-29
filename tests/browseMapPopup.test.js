// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { buildConditionsPopup, buildLoadingPopup } from '../src/ui/browseMapPopup.js';

const entry = extra => ({
    name: 'Test Creek', paramCode: '00060', value: 12.345, date: new Date('2026-07-01T06:05:00Z'), trend: 'rising',
    condition: 'normal', zone: { iana: 'America/Chicago', label: null }, ...extra,
});
const show = html => {
    document.body.innerHTML = html;
    return document.querySelector('.bm-popup-body').textContent;
};

describe('map popups', () => {
    it('give the value, the time at the gage, the condition and the trend', () => {
        const text = show(buildConditionsPopup('01', entry()));
        for (const part of ['12.35 ft³/s', '01:05 CDT', 'Near normal', 'Rising']) expect(text).toContain(part);
    });

    it.each([
        [{ condition: 'not-flowing', value: 0 }, 'Not flowing'],
        [{ condition: 'not-flowing', value: -3 }, 'Flowing in reverse'],
        [{ condition: 'rating' }, 'Comparing with past years'],
        [{ condition: 'rating-failed' }, 'Could not compare with past years'],
        [{ condition: 'no-data' }, 'Recent data unavailable'],
        [{ condition: 'load-failed' }, 'Could not load current data'],
    ])('for %o say "%s"', (extra, text) => {
        expect(show(buildConditionsPopup('01', entry(extra)))).toContain(text);
    });

    it('show names as text, not markup', () => {
        for (const html of [buildConditionsPopup('01', entry({ name: '<img src=x>' })), buildLoadingPopup({ code: '01', name: '<img src=x>' })]) {
            show(html);
            expect(document.querySelector('img')).toBeNull();
        }
    });
});
