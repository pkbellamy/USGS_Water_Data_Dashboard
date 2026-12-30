import { defineConfig } from '@playwright/test';

// Runs the built app in the installed Chrome. Run `npm run build` first.
const PORT = 4199;   // not the default, so a preview that is already open is never tested by mistake

export default defineConfig({
    testDir: 'e2e',
    forbidOnly: !!process.env.CI,
    retries: process.env.CI ? 2 : 0,
    reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
    use: {
        baseURL: `http://localhost:${PORT}/USGS_Water_Data_Dashboard/`,
        channel: 'chrome',
        trace: 'retain-on-failure',
        timezoneId: 'America/New_York',
    },
    webServer: {
        command: `npm run preview -- --port ${PORT} --strictPort`,
        url: `http://localhost:${PORT}/USGS_Water_Data_Dashboard/`,
    },
});
