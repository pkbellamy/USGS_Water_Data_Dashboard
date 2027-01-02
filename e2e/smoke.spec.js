import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { CONDITION_COLORS } from '../src/constants.js';
import { fakeNetwork, GAGES } from './fakeNetwork.js';

const [FLOW, TEMPERATURE] = GAGES;
let problems;

test.beforeEach(async ({ page, baseURL }) => {
    problems = await fakeNetwork(page, baseURL);
    await page.goto('./');
});
test.afterEach(() => expect(problems).toEqual([]));

async function loadSite(page, gage) {
    await page.locator('#siteNumber').fill(gage.code);
    await page.locator('#fetchData').click();
    await expect(page.locator('#chartTitle')).toContainText(gage.name);
}

test('loads a gage, exports it, and restores it after a refresh', async ({ page }) => {
    await loadSite(page, FLOW);
    await expect(page.locator('#chart svg')).toBeVisible();
    await expect(page.locator('#siteInfoGrid')).toContainText('Kent County');
    await expect(page.locator('#statsPanel')).toContainText('Near Normal');

    const download = page.waitForEvent('download');
    await page.locator('#exportCSV').click();
    const rows = readFileSync(await (await download).path(), 'utf8').split('\n');
    expect(rows[0]).toContain('datetime_utc');
    expect(rows).toHaveLength(49);

    await page.reload();
    await expect(page.locator('#siteNumber')).toHaveValue(FLOW.code);
    await expect(page.locator('#parameterSelect')).toHaveValue('00060');
});

test('compares two gages in different units', async ({ page }) => {
    await loadSite(page, FLOW);
    await page.locator('#addSeriesBtn').click();
    await page.locator('.series-site-input').fill(TEMPERATURE.code);
    await page.locator('.series-param-select').selectOption('00010');
    await page.locator('#fetchData').click();
    await expect(page.locator('#chartTitle')).toHaveText('Comparison');
    await expect(page.locator('#chart [class*="line-series-"]')).toHaveCount(2);
    await expect(page.locator('#legend')).toContainText(FLOW.name);
    await expect(page.locator('#legend')).toContainText(TEMPERATURE.name);
    await expect(page.locator('#chart svg')).toContainText('°C');
});

test('shows the mini-map with its marker, and uses the bundled fonts', async ({ page }) => {
    await loadSite(page, FLOW);
    await page.locator('#miniMapToggle').click();
    const marker = page.locator('#miniMapContainer img.leaflet-marker-icon');
    await expect(marker).toBeVisible();
    expect(await marker.evaluate(img => img.decode().then(() => img.naturalWidth))).toBeGreaterThan(0);
    const fonts = await page.evaluate(() => document.fonts.ready.then(() =>
        [...document.fonts].filter(f => f.status === 'loaded').map(f => f.family.replaceAll('"', ''))));
    expect(new Set(fonts)).toEqual(new Set(['Inter', 'Courier Prime']));
});

const box = (page, selector) => page.locator(selector).boundingBox();
const zoomLevel = page => page.evaluate(() => document.querySelector('#chart svg > g').__zoom.k);

test('zooms the same way with the buttons and the wheel', async ({ page }) => {
    await loadSite(page, FLOW);
    await page.locator('#zoomIn').click();
    await expect.poll(() => zoomLevel(page)).toBeCloseTo(1.5);
    await page.locator('#chart svg').hover();
    await page.mouse.wheel(0, -100);
    await expect.poll(() => zoomLevel(page)).toBeGreaterThan(1.5);
    await page.locator('#resetZoom').click();
    await expect.poll(() => zoomLevel(page)).toBe(1);
    await page.locator('#zoomIn').click();
    await expect.poll(() => zoomLevel(page)).toBeCloseTo(1.5);
});

test('fits the chart to the window and the sidebar, and keeps the zoom', async ({ page }) => {
    await loadSite(page, FLOW);
    await expect(page.locator('#statsPanel')).toContainText('Near Normal');
    await page.locator('#zoomIn').click();
    await expect.poll(() => zoomLevel(page)).toBeCloseTo(1.5);
    const fits = async () => {
        const [svg, chart, legend] = [await box(page, '#chart svg'), await box(page, '#chart'), await box(page, '#legend')];
        return Math.abs(svg.width - chart.width) < 1 && svg.y + svg.height <= legend.y;
    };
    const { width } = await box(page, '#chart svg');
    await page.locator('#sidebar-collapse-btn').click();
    await expect.poll(async () => (await box(page, '#chart svg')).width).toBeGreaterThan(width + 50);
    await expect.poll(fits).toBe(true);
    await page.setViewportSize({ width: 900, height: 600 });
    await expect.poll(fits).toBe(true);
    expect(await zoomLevel(page)).toBeCloseTo(1.5);
});

test('keeps the tooltip in the window and steady over the mean line', async ({ page }) => {
    await loadSite(page, FLOW);
    await expect(page.locator('.stats-line')).toHaveCount(3);
    const chart = await box(page, '#chart svg');
    let y = chart.y + 60;
    await expect(async () => {   // a redraw, when the statistics arrive, hides it until the next move
        await page.mouse.move(chart.x + chart.width - 32, ++y);
        await expect(page.locator('.tooltip')).toHaveCSS('opacity', '1', { timeout: 500 });
    }).toPass();
    const tip = await box(page, '.tooltip');
    expect(tip.x + tip.width).toBeLessThanOrEqual(page.viewportSize().width);

    const line = await page.locator('.stats-line').first().evaluate(l => l.getBoundingClientRect().top);
    const hit  = await page.evaluate(([x, y]) => document.elementFromPoint(x, y).tagName, [chart.x + 200, line]);
    expect(hit).toBe('rect');
});

test('leaves room for the legend of many comparison series', async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 700 });
    await loadSite(page, FLOW);
    for (let i = 0; i < 7; i++) {
        await page.locator('#addSeriesBtn').click();
        await page.locator('.series-site-input').last().fill(FLOW.code);
    }
    await page.locator('#fetchData').click();
    await expect(page.locator('#legend .legend-item')).toHaveCount(8);
    await expect.poll(async () => {
        const [svg, legend] = [await box(page, '#chart svg'), await box(page, '#legend')];
        return svg.y + svg.height <= legend.y;
    }).toBe(true);
});

test('shows a state on the map and loads a gage from it', async ({ page }) => {
    await page.locator('#stateSelect').selectOption('DE');
    const marker = page.locator(`#browseMapContainer path[fill="${CONDITION_COLORS.normal.fill}"]`);
    await expect(page.locator('#browseMapStatus')).toContainText('2 gages');
    await expect(marker).toHaveCount(1);
    await marker.hover();
    await page.locator('.bm-popup-load-btn').click();
    await expect(page.locator('#chartTitle')).toContainText(FLOW.name);
});

test('clears a state filter, returns to the map, and follows a click on an inset', async ({ page }) => {
    const marker = page.locator(`#browseMapContainer path[fill="${CONDITION_COLORS.normal.fill}"]`);
    await page.locator('.bm-state-select').selectOption('DE');
    await expect(page.locator('#stateSelect')).toHaveValue('DE');
    await page.locator('.bm-clear-filter-btn').click();
    await expect(page.locator('.bm-state-select')).toHaveValue('');
    await expect(page.locator('#browseMapStatus')).toContainText('2 gages loaded');

    await marker.click();
    await expect(page.locator('#chartTitle')).toContainText(FLOW.name);
    await page.locator('#backToMapBtn').click();
    await expect(marker).toHaveCount(1);
    await expect(page.locator('#backToMapBar')).toBeHidden();

    await page.locator('#browseMapBtn').click();
    await page.locator('.bm-inset-label', { hasText: 'Puerto Rico' }).click();
    await expect(page.locator('#stateSelect')).toHaveValue('PR');
    await expect(page.locator('#browseMapStatus')).toContainText('gages in Puerto Rico');
});

test('goes back to the full map with the home button', async ({ page }) => {
    const inset = page.locator('.bm-inset-label', { hasText: 'Puerto Rico' });
    await expect(inset).toBeVisible();
    await page.locator('.bm-state-select').selectOption('DE');
    await expect(page.locator('#browseMapStatus')).toContainText('gages in Delaware');
    await expect(inset).toBeHidden();
    await page.getByRole('button', { name: 'Show the full map' }).click();
    await expect(inset).toBeVisible();
    await expect(page.locator('.bm-state-select')).toHaveValue('');
    await expect(page.locator('#browseMapStatus')).toContainText('2 gages loaded');
});

test('saves a gage, and moves the watchlist to a browser without one', async ({ page }) => {
    await loadSite(page, FLOW);
    await page.locator('#watchlistStar').click();
    await expect(page.locator('#watchlistStar')).toHaveText('★');
    await page.locator('#watchlistBtn').click();
    const download = page.waitForEvent('download');
    await page.locator('#watchlistExport').click();
    const file = await (await download).path();

    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.locator('#watchlistBtn').click();
    await expect(page.locator('#watchlistDrawerBody')).toContainText('No lists yet');
    await page.locator('#watchlistImportFile').setInputFiles(file);
    await expect(page.locator('#watchlistNotice')).toContainText('Added 1 gage and 1 list.');
    await expect(page.locator('#watchlistDrawerBody')).toContainText(FLOW.name);
});

test('keeps keyboard focus out of the closed watchlist drawer', async ({ page }) => {
    const focusInDrawer = () => page.evaluate(() => document.activeElement.closest('#watchlistDrawer') !== null);
    const tabThrough    = async () => {
        await page.evaluate(() => document.activeElement.blur());
        for (let i = 0; i < 60; i++) {
            await page.keyboard.press('Tab');
            if (await focusInDrawer()) return true;
        }
        return false;
    };
    expect(await tabThrough()).toBe(false);
    await page.locator('#watchlistBtn').click();
    await page.locator('#watchlistDrawer.open').waitFor();
    expect(await tabThrough()).toBe(true);   // the check itself works
    await page.locator('#watchlistDrawerClose').click();
    await expect(page.locator('#watchlistDrawer')).toBeHidden();
    expect(await tabThrough()).toBe(false);
});

for (const [name, viewport] of [['upright', { width: 375, height: 667 }], ['sideways', { width: 667, height: 375 }]]) {
    test(`has Load Data and the map on screen on a phone held ${name}`, async ({ page }) => {
        await page.setViewportSize(viewport);
        await expect(page.locator('#fetchData')).toBeInViewport({ ratio: 1 });
        const box = await page.locator('#browseMapContainer').boundingBox();
        const visible = Math.min(box.y + box.height, viewport.height) - Math.max(box.y, 0);
        expect(visible).toBeGreaterThan(120);
        await loadSite(page, FLOW);
        await expect(page.locator('#chart svg')).toBeVisible();
    });
}
