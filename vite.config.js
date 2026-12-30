import { defineConfig } from 'vite';

export default defineConfig({
  root: '.',
  // GitHub Pages serves project sites from /<repo-name>/. Override with VITE_BASE=/ for root hosting.
  base: process.env.VITE_BASE ?? '/USGS_Water_Data_Dashboard/',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.js'],   // e2e/ is for Playwright
  },
});
