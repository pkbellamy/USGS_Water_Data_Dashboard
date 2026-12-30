import { readdirSync, readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

/** Adds third-party-licenses.txt, because the licenses of the bundled packages must go with them. */
function thirdPartyLicenses() {
  return {
    name: 'third-party-licenses',
    apply: 'build',
    generateBundle() {
      const { dependencies } = JSON.parse(readFileSync('package.json', 'utf8'));   // the fonts are not modules
      const bundled = [...this.getModuleIds()].map(id => id.match(/\/node_modules\/((?:@[^/]+\/)?[^/]+)\//)?.[1]);
      const names   = new Set([...Object.keys(dependencies), ...bundled.filter(Boolean)]);
      const texts   = [...names].sort().map(packageName => {
        const folder = `node_modules/${packageName}`;
        const { version } = JSON.parse(readFileSync(`${folder}/package.json`, 'utf8'));
        const file = readdirSync(folder).find(f => /licen[cs]e/i.test(f));
        if (!file) this.error(`${packageName} has no license file`);
        return `${packageName} ${version}\n\n${readFileSync(`${folder}/${file}`, 'utf8').trim()}\n`;
      });
      this.emitFile({ type: 'asset', fileName: 'third-party-licenses.txt', source: texts.join(`\n${'-'.repeat(80)}\n\n`) });
    },
  };
}

export default defineConfig({
  root: '.',
  // GitHub Pages serves project sites from /<repo-name>/. Override with VITE_BASE=/ for root hosting.
  base: process.env.VITE_BASE ?? '/USGS_Water_Data_Dashboard/',
  plugins: [thirdPartyLicenses()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // The oldest browsers with everything the code calls, such as Object.hasOwn and .at().
    // Set here because Vite's own default moves up with its major versions. Also in the README.
    target: ['chrome93', 'edge93', 'firefox95', 'safari15.4'],
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.js'],   // e2e/ is for Playwright
  },
});
