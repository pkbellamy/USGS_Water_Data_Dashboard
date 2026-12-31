# USGS Stream Flow Monitor — Development Guide

This document covers everything needed to run, test, and build the application locally. For production hosting and CI/CD, see **[DEPLOYMENT.md](DEPLOYMENT.md)**.

---

## Prerequisites

| Requirement | Version | Check |
|-------------|---------|-------|
| Node.js | 22.22.2 or later, 24.15 or later, or 26 or later | `node --version` |
| npm | 10 or later (ships with Node 22) | `npm --version` |
| Git | any modern version | `git --version` |

Node.js can be installed from [nodejs.org](https://nodejs.org/) or via a version manager like `nvm` (`nvm install --lts`).

---

## First-Time Setup

```bash
git clone <repo-url>
cd USGS_Water_Data_Dashboard
npm install
```

`npm install` downloads all dependencies into `node_modules/` and only needs to be run once (or again after pulling changes that modify `package.json`).

---

## Development Mode

### Starting the dev server

```bash
npm run dev
```

Starts the Vite development server. Output will look like:

```
  VITE v8.x.x  ready in 180 ms

  ➜  Local:   http://localhost:5173/
  ➜  Network: use --host to expose
```

Open `http://localhost:5173` in your browser.

### Stopping the dev server

```
Ctrl+C
```

in the terminal window where `npm run dev` is running.

**Always use `Ctrl+C` in the terminal tab** — do not close the terminal window/tab while the server is running. Closing the window sends `SIGHUP` instead of `SIGINT`; some child processes ignore it and keep running in the background.

### Checking for and killing lingering dev processes

If the machine feels sluggish (fan noise, battery drain), or if `npm run dev` refuses to start because the port is already in use, check for stale processes:

```bash
# Find anything holding Vite's default port
lsof -ti :5173

# Or search by process name
pgrep -fl "vite|node.*dev"
```

Kill a process holding the port:

```bash
kill $(lsof -ti :5173)

# If the above doesn't work (process ignores SIGTERM):
kill -9 $(lsof -ti :5173)
```

For convenience, add this alias to your shell profile (`~/.zshrc` or `~/.bash_profile`):

```bash
alias killdev='kill $(lsof -ti :5173) 2>/dev/null && echo "Killed" || echo "Nothing running on :5173"'
```

**Notes:**
- `Ctrl+C` sends `SIGINT` to the foreground process group; Vite handles this cleanly in normal operation.
- A single stray Node process is unlikely to hang macOS, but one spinning at high CPU will drain battery and cause fan noise. Check Activity Monitor or run `ps aux | grep -E "node|npm|vite" | grep -v grep` if something feels off.
- macOS memory pressure can be inspected with `memory_pressure` in the terminal.

### Hot Module Replacement (HMR) — no restart needed

Vite includes **Hot Module Replacement** out of the box. When you save a file, changes are pushed to the browser automatically:

| What you changed | What happens |
|-----------------|--------------|
| `src/style.css` | CSS updates in place — no reload, no flash |
| Any `src/*.js` module | Module is swapped; most UI changes appear immediately |
| `index.html` | Full page reload triggered automatically |

**You do not need to stop and restart `npm run dev` for code or style changes.**

### When a manual browser reload is needed

A few scenarios require a manual reload (`Cmd+R` / `Ctrl+R`):

- Changes to **module-level initialization code** — code that runs once inside `DOMContentLoaded` (e.g., changes to app startup logic in `main.js`). HMR swaps the module but doesn't re-run the startup handler.
- Changes to **module-level constants or state** (e.g., `PARAMETERS` in `constants.js`) — the new value won't be in effect until the module re-initializes.
- After clearing `localStorage` to reset saved settings — the reload re-reads the now-empty store.

A plain reload (`Cmd+R`) is sufficient for all of these. A hard reload (`Cmd+Shift+R`) is rarely needed and clears the browser's HTTP cache in addition to reloading.

### When a server restart is needed

Stop (`Ctrl+C`) and re-run `npm run dev` only when you change:

- `vite.config.js`
- `package.json` (including after `npm install` or `npm update`)
- Any Vite plugin configuration

These changes are not picked up by HMR — they require a full server restart.

### Resetting saved application state

The app persists settings (site number, parameter, date range, comparison series config) in `localStorage`. To clear:

**Option A — browser console** (affects only this browser):
```javascript
localStorage.removeItem('usgs_dashboard_settings');
```
Then reload the page.

**Option B — private/incognito window:**
Opens the app with a clean state without affecting your normal saved settings.

---

## Running Tests

```bash
npm test
```

Runs the full Vitest test suite (over 350 tests across the files in `tests/`). Tests run in Node.js, with jsdom for the UI — no browser or server required.

No test contacts USGS. Some use responses recorded in `tests/fixtures/`. To record one again, delete it and run `python3 -I tests/fixtures/record.py`.

### Linter

```bash
npm run lint
```

ESLint finds unused code and undefined names. The `test` check on pull requests runs it too.

### Watch mode (re-runs tests on file save)

```bash
npm test -- --watch
```

Useful when actively writing or modifying utility/parse logic.

### Run a single test file

```bash
npm test -- tests/parse.test.js
```

### Browser test

```bash
npm run test:browser
```

Builds the app and runs the main tasks in your installed Chrome with Playwright: load a gage, compare two, pick one from the map, move a watchlist, and use the app at phone size. `e2e/fakeNetwork.js` answers all requests, so it sends USGS nothing. Any other outside request fails the test.

---

## Production Build (local verification)

### Build

```bash
npm run build
```

Vite compiles and bundles the app into `dist/`. The output is minified and hashed for cache-busting:

```
dist/
  index.html
  assets/
    index-[hash].js
    index-[hash].css
    *.woff2                    # fonts
  us-states.json
  third-party-licenses.txt     # licenses of the bundled packages, made by vite.config.js
```

The `dist/` directory is what gets deployed to production. It is listed in `.gitignore` and is not committed to the repository.

### Preview the production build locally

```bash
npm run preview
```

Starts a local static file server at `http://localhost:4173` serving the `dist/` build exactly as it would behave in production. Use this to verify the build before deploying.

Stop the preview server with `Ctrl+C`.

> **Important:** `npm run preview` serves the last `npm run build` output. If you've made code changes since the last build, run `npm run build` again before previewing.

### Build vs dev behavior differences

| Aspect | `npm run dev` | `npm run build` + `preview` |
|--------|--------------|------------------------------|
| JS | Unminified, HMR-enabled | Minified, tree-shaken, hashed |
| CSS | Injected via HMR | Extracted to a static `.css` file |
| Source maps | Full | None (configurable in vite.config.js) |
| Performance | Optimized for iteration speed | Optimized for load time |
| Error detail | Full stack traces | Minified names (harder to read) |

Always do a final `npm run build && npm run preview` sanity check before deploying a release.

---

## USGS Requests and Daily Map Files

USGS limits requests per hour for each internet connection, and has refused them after far fewer than the published 1,000. Reloading the map often can use up the allowance; the app then shows a 429 message and sends nothing for 5 minutes.

The map works better with the files that the deployment workflow makes once a day. To make them for a few states:

```bash
node scripts/build-daily-files.js public/daily --states DE,RI
```

Set `USGS_API_KEY` in the environment to make more than a state or two. Get a [free key](https://api.waterdata.usgs.gov/signup/) and never commit it. `public/daily/` is not in git, but Vite copies it into `dist/`, so delete it to see how the map works without the files.

To send requests through a proxy, set `VITE_USGS_API_BASE` when building.

---

## Project Structure

```
USGS_Water_Data_Dashboard/
├── index.html              # App entry point
├── vite.config.js          # Vite build + test config, third-party license file
├── eslint.config.js
├── package.json
├── .github/                # Workflows and Dependabot
├── public/
│   └── us-states.json      # State outlines for the map
├── scripts/
│   ├── build-daily-files.js  # Makes the daily map files, one per state
│   ├── check-site.js         # Checks the live site and USGS, twice a day
│   └── compare-old-new.mjs   # Compares the old and new USGS services (until 2027-02-22)
├── src/
│   ├── main.js             # Top-level orchestrator, DOMContentLoaded init
│   ├── constants.js        # PARAMETERS, colors, limits, shared lookups
│   ├── style.css           # All application styles
│   ├── fonts.css           # Bundled fonts
│   ├── api/
│   │   ├── request.js      # Time limit, error messages, pause after a 429
│   │   ├── waterdata.js    # Paged requests to the USGS Water Data APIs
│   │   ├── usgs.js         # Sites, readings and percentiles for the sidebar and chart
│   │   ├── series.js       # Sensors at a site, and which to show first
│   │   ├── percentiles.js  # The one parser for historical percentiles
│   │   ├── conditions.js   # Current conditions for the browse map
│   │   ├── dailyFile.js    # Loads the daily map files
│   │   ├── cache.js        # Keeps slow-changing answers in the browser
│   │   ├── storage.js      # Saved settings
│   │   └── watchlist.js    # Saved watchlists
│   ├── ui/
│   │   ├── browseMap.js    # National browse map (Leaflet)
│   │   ├── browseMapPopup.js  # Map popups and location search
│   │   ├── chart.js        # D3 chart rendering
│   │   ├── controls.js     # Sidebar controls and event listeners
│   │   ├── leaflet.js      # Bundled Leaflet and marker clustering
│   │   ├── map.js          # Mini-map
│   │   ├── series.js       # Comparison series state management
│   │   ├── stats.js        # Stats panel, site info, qualifier banners
│   │   └── watchlistDrawer.js
│   └── utils/
│       ├── download.js     # Offers text as a file
│       ├── format.js       # escapeHtml, formatRelativeTime
│       ├── parse.js        # Readings → chart series
│       ├── stats.js        # Trend, conditions, percentile bands
│       └── timezone.js     # The gage's own clock
├── tests/                  # One file per module, plus app.test.js for main.js
│   ├── helpers.js          # Stand-ins for the page, localStorage and USGS
│   └── fixtures/           # Recorded USGS responses
├── e2e/                    # Browser test (Playwright)
├── playwright.config.js
├── dist/                   # Build output (generated, not committed)
├── LICENSE
├── README.md
├── DEVELOPMENT.md          # This file
└── DEPLOYMENT.md
```

---

## Common Workflows

### Make a change and test it

1. `npm run dev` (if not already running)
2. Edit a file — changes appear in the browser automatically (or reload if module-level init was changed)
3. `npm test` to confirm no unit tests broke

### Prepare and verify a release

```bash
npm run lint      # no errors
npm test          # all tests green
npm run build     # produce dist/
npm run preview   # verify at localhost:4173
```

For a new version, update `version` in `package.json`, and the current version and changelog in the README.

Then commit to a branch, push it and open a pull request into `main`. When the `test` check passes, merge it; that deploys the site automatically (see DEPLOYMENT.md).
