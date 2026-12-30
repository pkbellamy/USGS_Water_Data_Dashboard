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
