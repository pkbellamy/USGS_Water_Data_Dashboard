# USGS Stream Flow Monitor

A browser dashboard for exploring real-time and historical streamflow data from the [USGS Water Data APIs](https://api.waterdata.usgs.gov/).

**Live site:** https://pkbellamy.github.io/USGS_Water_Data_Dashboard/ (auto-deployed from `main` via GitHub Pages)

**Current version:** 0.38.0 (2026-12-30)

---

## Documentation

- **[DEVELOPMENT.md](DEVELOPMENT.md)** — dev server start/stop/HMR, testing, building, project structure
- **[DEPLOYMENT.md](DEPLOYMENT.md)** — production hosting (GitHub Pages, Netlify, Cloudflare, AWS), CI/CD, security headers, custom domains
- **[audit-findings-remediation-plan.md](audit-findings-remediation-plan.md)** — December 2026 audit: what was fixed, what is still open
- **[ENVIRODIY.md](ENVIRODIY.md)** — research notes on integrating EnviroDIY / Monitor My Watershed as an additional map layer (currently blocked on CORS; revisit when a formal API ships)

---

## Git & GitHub Setup

### First-time setup (no remote configured yet)

The cleanest approach uses the GitHub CLI (`gh`) to create the remote repo and push in one command:

```bash
gh repo create REPO_NAME --private --push --source=.
```

- `--private` — creates a private repo (use `--public` for a public repo)
- `--source=.` — uses the current directory as the local source
- `--push` — adds the remote as `origin` and pushes immediately

This is equivalent to manually running `git remote add origin ...` + `git push -u origin main`, but without the risk of the remote already existing.

### If the remote URL is already configured locally

This happens if you ran `git remote add origin <url>` before creating the repo on GitHub, or if a previous `gh repo create` attempt partially succeeded. In this case:

```bash
# 1. Create the repo on GitHub (without --push, since the remote already exists)
gh repo create REPO_NAME --private

# 2. Push using the already-configured remote
git push -u origin main
```

### Subsequent pushes

Once the remote is set up and tracking is established:

```bash
git push
```

---

## Requirements

- **Node.js 22.22.2+, 24.15+ or 26+** and **npm** (for the Vite dev server and build)
- A modern browser with JavaScript enabled — Chrome 93+, Edge 93+, Firefox 95+, or Safari 15.4+ (2022 or later)
- An internet connection to fetch data from the USGS API and map tiles from OpenStreetMap

---

## Quick Start

### Development

```bash
npm install        # install dependencies (first time only)
npm run dev        # start Vite dev server → http://localhost:5173
```

### Production build

```bash
npm run build      # outputs optimised bundle to dist/
npm run preview    # serve the dist/ build locally to verify
```

### Run tests

```bash
npm run lint       # ESLint
npm test           # Vitest unit test suite
npm run test:browser   # main tasks in Chrome, with the network faked
```

---

## Configuration

The app has no configuration file. All settings are controlled through the UI and automatically persisted in the browser's `localStorage` under the key `usgs_dashboard_settings`.

**What is saved automatically:**
- Site number
- Selected parameter
- Start and end dates
- Full comparison series configuration (site, parameter, color for each added series)

**To reset all saved settings:**

Open your browser's developer tools and run:
```javascript
localStorage.removeItem('usgs_dashboard_settings');
```
Then reload the page. Alternatively, open the app in a private/incognito window to start with a clean state without affecting your saved settings.

**Hardcoded limits (not configurable via UI):**
- Maximum 10 simultaneous comparison series
- 30-second fetch timeout per request

---

## Features

### Browse Map (default landing view)
- Opens automatically on app start — the national gage map is the starting point
- All active USGS IV stream gages plotted as individual color-coded markers by default; gages load lazily by viewport at zoom ≥ 6; a **Cluster markers** checkbox in the map legend enables opt-in clustering via Leaflet.markercluster
- Default view: contiguous 48 states (CONUS fitBounds); Alaska, Hawaii, and Puerto Rico shown as interactive inset mini-maps (bottom-left row)
- **Hover a marker** → popup with live current conditions: discharge value @ HH:MM TZ, relative time ("36 minutes ago"), percentile condition ("Much below normal for this day-of-year"), and trend (Rising / Remaining steady / Falling); popup stays open while hovering so **Load Full Data →** button remains clickable
- **Color-coded markers** by streamflow percentile condition (USGS scheme): navy = **High** (above the record maximum for that day of year), blue = much above normal (>P90), teal = above normal (P76–P90), green = normal (P25–P75), orange = below normal (P10–P24), dark red = much below normal (<P10), maroon-black = **Low** (below the record minimum for that day of year), gold = not flowing, white = not ranked, gray = no recent data; a legend appears in the bottom-right corner of the map; colors populate asynchronously after markers load (parallel batch IV + stats fetch per state). Each state's markers appear as soon as that state's own request returns. **Not ranked:** a gage is left white when it has fewer than 20 years of data for the current calendar day (`MIN_RANK_YEARS` in `src/constants.js`) or no usable statistics; the same rule suppresses the condition label in the chart tooltip and stats panel
- **Home button:** the house below the map's **+** and **−** returns to the default view and clears the state filter; gages already loaded stay, and so does the gage name filter
- **Location search:** floating search box inside the map accepts city, town, state, or zip code and zooms to the result (Nominatim/OSM); results are kept in the browser for a week
- **State selection:** click any state polygon directly on the map, or use the floating state dropdown (top-right), to zoom to that state, highlight its boundary with a dashed blue outline, populate the sidebar State and Gage dropdowns, and filter the map markers to show only that state's gages; state polygons show a light blue tint on hover for discoverability
- **State marker filter:** selecting a state (by polygon click or either dropdown) hides all out-of-state gage markers — only the selected state's gages remain visible on the map; a red **"✕ Clear filter"** button appears in the status bar to restore all loaded markers and resume normal viewport mode
- **Gage name filter:** a text input below the state dropdown filters visible markers in real time by gage name or site number (case-insensitive substring match, 250 ms debounce); a `×` button clears the filter instantly; composes with the state filter — narrows within whatever is currently visible; status bar shows "Showing N of M loaded gages matching '…'"
- **Bidirectional sidebar ↔ map sync:**
  - Selecting a state in the sidebar State dropdown zooms the browse map to that state, loads its gages, and applies the state filter
  - Selecting a state from the in-map dropdown also populates the sidebar State and Gage dropdowns and applies the state filter
  - Panning or zooming the map auto-updates the sidebar Gage dropdown to show gages visible in the current viewport (up to 500, with count header and "zoom in to narrow" notice when capped); viewport mode is suppressed while a state filter is active
- **← Back to Map:** appears in the sidebar whenever the map is closed, even if a gage failed to load; returns to the map where it was closed. If a gage loaded since then would not be visible there, the map centers on it (zoom 10). **Browse Map** always starts from the national view
- **Map position persists across reloads:** the last center and zoom level are saved to `localStorage` (`usgs_map_state`) when the map closes; restored automatically on the next open even after a page reload or browser restart

### Site Selection
- **State → Gage cascade:** Select a US state to load all active stream gages, then pick a specific gage from the dropdown.
- **Direct site entry:** Type a USGS site number directly (e.g., `01333000`, `01329490`) and click **Detect** to discover what data is available.
- **Parameter auto-filter:** The Parameter dropdown automatically populates with only the measurements available at the selected gage — no manual lookup needed.

### Parameters Supported
| Code | Parameter | Unit |
|------|-----------|------|
| 00060 | Streamflow / Discharge | ft³/s |
| 00065 | Gage Height | ft |
| 00010 | Water Temperature | °C |
| 00045 | Precipitation | in |
| 00400 | pH | std units |
| 00095 | Specific Conductance | µS/cm |
| 00300 | Dissolved Oxygen | mg/L |
| 63160 | Stream Water Level Elevation | ft |
| 72019 | Depth to Water Level | ft |
| 00020 | Air Temperature | °C |

### Date Range
- Quick presets: **24 Hours**, **7 Days**, **30 Days**, **60 Days**
- Custom start/end date pickers

### Chart
- Area + line chart with smooth curves (D3.js v7, bundled via Vite)
- Interactive hover tooltip with date/time, value, timezone, and data qualifiers
- Mouse and touch support — drag, scroll-wheel zoom, pinch-to-zoom, tap tooltip
- Zoom In / Zoom Out / Reset buttons
- Toggleable statistical overlay lines (mean, min, max)
- Toggleable historical percentile bands (P10/P25/P75/P90) — normal range shaded medium blue, low/high ranges lighter
- Data quality qualifier banner (provisional, estimated, ice-affected, etc.)
- **Single-viewport layout:** the chart, stats, and site info all fit on screen without scrolling; chart height fills available space dynamically

### Comparison Mode
- **+ Add Series** button adds up to 3 additional series (4 total)
- Each series has its own site number, parameter, and color swatch
- Supports **multi-parameter** (same site, different params) and **multi-site** (same param, different sites) comparisons
- Multi-series chart uses lines only (no area fill), with a distinct color per series: blue, orange, green, red
- **Dual Y-axes** when series have different units (e.g. ft³/s vs °C); tooltip shows `(L)` / `(R)` axis labels per row
- Tooltip shows all series values stacked at the hovered time
- All series share the same date range; fetched in parallel
- Removing a series requires two clicks — first click shows a 3-second "Remove?" confirmation state

### Watchlists
- Click ☆ next to "Station Information" to save the gage and parameter; open the lists with ☆ at the top of the sidebar
- Several named lists, up to 20 gages each; load a saved gage, add it as a comparison, or drag to reorder
- **Export** downloads all lists as a file, and **Import** adds the lists of such a file to the ones you have. Nothing is removed, and importing a file twice adds nothing twice
- Lists are saved only in this browser (`localStorage`, `usgs_watchlist`), for this web address. Export them before clearing browser data or changing computers
- If saved lists are damaged, the app shows what it can read and keeps a copy of the original (`usgs_watchlist_backup`), which you can download from the watchlist panel

### Export
- **Export CSV** — site, parameter, `datetime_utc`, value, unit, qualifiers; in comparison mode a `series` column identifies each series
- **Export JSON** — structured payload with site metadata, parameter metadata, and records array; in comparison mode a top-level array of series objects
- Filenames auto-generated from site number, parameter code, and date range (appends `_comparison` in multi-series mode)
- Entirely client-side — no data leaves the browser

### Panels
- **Stats:** Mean, minimum, maximum, median, trend (Rising/Falling/Steady), last reading time, and condition vs historical percentiles (Record High / Much Above / Above / Near / Below / Much Below Normal / Record Low for the day; omitted for short-record gages)
- **Site Info:** Site number, name, lat/lon, county, HUC code; View on map ↗ external link; Show mini-map inline Leaflet popover

### Persistence
- Last-used site number, parameter, date range, comparison series config, and whether the site was selected via the Browse Map are saved to `localStorage` and restored on reload

---

## Dependencies

| Library | Version | How loaded | Purpose |
|---------|---------|------------|---------|
| [D3.js](https://d3js.org/) | v7+ | npm (bundled by Vite) | Charts, scales, axes, zoom |
| [Leaflet](https://leafletjs.com/) | 1.9.4 | npm (bundled) | Browse map + mini-map popover |
| [Leaflet.markercluster](https://github.com/Leaflet/Leaflet.markercluster) | 1.5.3 | npm (bundled) | Gage marker clustering on browse map |
| [Inter](https://rsms.me/inter/), [Courier Prime](https://quoteunquoteapps.com/courierprime/) | — | npm (`@fontsource`, bundled) | Fonts |

The build writes the licenses of all bundled packages to `third-party-licenses.txt`.

---

## Troubleshooting

**State → gage dropdown is empty or fails to load**
Make sure you are running the app via `npm run dev` (or `npm run build && npm run preview`) rather than opening the HTML file directly. The USGS service occasionally has transient availability issues — try again in a few seconds.

**"USGS limits how many requests each internet connection can make per hour" (429)**
USGS counts requests per internet connection, so people who share one also share the limit. After this message the app sends nothing for 5 minutes; the limit itself can last up to an hour.

**"No data found" for a site and parameter**
Not every site measures every parameter. Use **Detect** after entering a site number to see what is actually available at that site, then select from the populated dropdown.

**Fetch timed out**
Requests time out after 30 seconds (60 for a state's gage list). Large date ranges (> 60 days) return a high volume of data and are most likely to hit this limit. Try a shorter date range, or retry — USGS API availability can vary.

**Partial data in comparison mode**
If one series in a comparison fails to load, the others are still rendered and the failed series is flagged with an inline warning. A **Retry** button re-runs all series.

**Browse map: gages for neighboring states are missing or slow to appear**
Gage lists load one state at a time, from the site's daily files or, if those are missing, from USGS. Each state's markers appear when its own request returns. If a state fails, the status bar reads "Couldn't load gages for XX — pan or zoom to retry"; moving the map retries it.

**Browse map: a gage is white ("not ranked") but has current data**
Gages with fewer than 20 years of historical data for the current calendar day, or with no published percentile statistics, aren't ranked — matching the USGS National Water Dashboard. Gage-height-only sites are also not ranked, since percentile statistics are only used for discharge.

**Chart looks wrong after zooming**
Click **Reset Zoom** in the toolbar to return to the full data view.

**Settings not saving between reloads**
The app uses `localStorage`. Private/incognito browsing mode disables `localStorage` — settings will not persist across tabs or reloads in that mode.

---

## Changelog

### Unreleased

- Added: A home button on the map, below + and −, returns to the full view and clears the state filter
- Fixed: A deployment could delete a state's daily map file if one download failed, as happened to South Dakota's on 2026-12-30. Downloads are now retried, and the deployment stops rather than lose a file

### 0.38.0 — 2026-12-30 — Housekeeping

This version also includes the audit batches and backlog parts below, all from 2026-12-30.

- Changed: Leaflet, marker clustering and the fonts are part of the app instead of being loaded from jsDelivr and Google. The maps no longer fail when those services do, and visitors' browsers no longer contact them
- Changed: Place searches are kept for a week, so repeating one sends no request
- Added: MIT license, and the licenses of the bundled packages in `third-party-licenses.txt`
- Added: ESLint, also run on every pull request; monthly Dependabot updates
- Changed: The site is built with Vite 8, for Chrome and Edge 93, Firefox 95, Safari 15.4 and later. The README named older browsers, in which the app did not fully work
- Changed: Development needs Node.js 22.22.2, 24.15 or 26 and later
- Removed: Unused code, and the original single-file version (`usgs-streamflow-dashboard.html`), which remains in the git history

### 2026-12-30 — Audit backlog, part 2: chart

- Fixed: The chart and the map adjust when the window or the sidebar changes size; the chart keeps its zoom
- Fixed: The zoom buttons, the mouse wheel and Reset no longer undo each other
- Fixed: Percentile bands reach the end of the chart, also for a range of one day
- Fixed: Short ranges show times on the date axis instead of repeating the date
- Fixed: The tooltip stays inside the window and no longer flickers over the mean, minimum and maximum lines
- Fixed: The chart leaves room for the whole legend, also with many comparison series
- Changed: On February 29, gages with fewer than 20 years of data for that day are rated by the percentiles for February 28 instead of not at all

### 2026-12-30 — Audit backlog, part 1: map and sidebar

- Fixed: Answers that arrive after the map was closed no longer add duplicate gages, or build a hidden or second map
- Fixed: Searching for a place clears the state filter, which left the map empty
- Fixed: Clear filter also resets the state dropdown and outline, and loads the neighboring states
- Fixed: Back to Map stays available after a failed load, returns to where the map was last closed, and goes to a newly loaded gage that would be out of view
- Fixed: Washington D.C. and Puerto Rico are in the sidebar's state list; clicking an inset map updates the sidebar
- Fixed: An open popup fills in when its readings arrive; the status bar no longer says to zoom in while gages are shown; the "Visible in map" list follows the name filter
- Fixed: The "Restored" notice disappears when another gage is chosen
- Fixed: Mini-maps of earlier gages are removed from memory
- **Changed: CSV files start with a byte order mark**, so that Excel shows units such as ft³/s correctly. Scripts may need to read them as `utf-8-sig`
- Changed: The daily run fails, after publishing, if it could not update any state

### 2026-12-30 — Audit batch 4: safeguards

- Added: Watchlists can be exported to a file and imported again
- Added: A copy of damaged watchlist data is kept before it is replaced, and can be downloaded
- Fixed: The app says so when a watchlist change could not be saved
- Fixed: The star follows changes made in the watchlist panel (removing a gage, switching or deleting a list)
- Fixed: Parameter names taken from saved data are escaped
- Fixed: Requests for many gages with long site numbers, as in Florida, were refused because the address was too long
- Added: A browser test of the main tasks, run with the unit tests on every pull request and before each deployment
- Added: A check of the live site and the USGS APIs twice a day
- Changed: Development packages updated; none has a known vulnerability. Vitest 5 needs Node.js 22.12 or later (not 23 or 25)

### 2026-12-30 — Audit batch 3: new USGS APIs

- Changed: All data comes from the USGS Water Data APIs, because USGS shuts down `waterservices.usgs.gov` on 2027-02-22
- **Changed: The CSV time column is now `datetime_utc` instead of `datetime`, and holds UTC times.** Scripts that read the old column need updating
- Changed: Times on the chart, in the statistics and in map popups are on the gage's own clock, with its time zone
- Added: Files updated once a day hold each state's gages and percentiles, so the map sends fewer requests; without them it asks USGS directly
- Added: Buttons to switch between sensors at sites that have several; each is rated against its own history
- Fixed: Gages were sometimes rated against percentiles of the daily minimum or maximum instead of the mean
- Fixed: The map tells apart failed requests, missing data and gages that cannot be ranked, and tries failed ones again when it moves; reverse flow is labelled
- Removed: The Additional Parameters panel, which could never appear

### 2026-12-30 — Audit batch 2: blocked tasks

- Fixed: On phones, Load Data and the map are both on screen; the map legend starts folded, the inset maps are hidden and the map controls are smaller
- Fixed: A gage picked from either list can be loaded again and is restored after a refresh
- Fixed: Choosing a state always loads it, including from the "Visible in map" list and for distant states in short windows
- Fixed: Parameters that are still measured are preferred; ones with no readings in the last 30 days are listed last with the date of their last data
- Fixed: The map opens without waiting for parameter detection, and despite damaged saved settings or watchlists
- Fixed: Timeouts, refused requests (403/429), unknown sites and connection failures each show their own message
- Fixed: Maps can be opened again after a failed Leaflet download
- Fixed: Keyboard focus no longer enters the closed watchlist drawer

### 2026-12-30 — Audit batch 1: wrong data

- Fixed: Panning the browse map no longer changes the gage selected in the sidebar; a selected gage that leaves the view stays in the list
- Fixed: A gage is never rated against the previous gage's percentiles, and old statistics no longer appear beside an error
- Fixed: Missing readings appear as gaps in the chart, with their quality notices (including seasonal, `Ssn`); they are left out of statistics and exports
- Fixed: Percentile bands follow zoom, and the chart tooltip shows the condition
- Fixed: Leaving the site number box no longer resets the parameter, and Load Data waits for parameter detection
- Fixed: Comparison charts ignore blank rows, survive a series with no data, and take their labels from the data that loaded
- Changed: Comparison series use the axis that matches their unit; a chart shows at most two units and lists any series left out
- Changed: The Condition stat uses the map's colors

### 0.37 — 2026-12-27 — GitHub Pages deployment + browse-map condition accuracy

- Added: Deployed to GitHub Pages — https://pkbellamy.github.io/USGS_Water_Data_Dashboard/ ; `.github/workflows/deploy.yml` runs tests, builds, and publishes `dist/` on every push to `main`; Vite `base` set to `/USGS_Water_Data_Dashboard/` (override with `VITE_BASE=/`); the state-polygon fetch now uses `import.meta.env.BASE_URL`
- Fixed: Condition colors, chart bands and the Condition stat never reached "much above normal" — the USGS stats service returns a blank `p90_va` when `P90` is requested by name; now requested with `statTypeCd=all` (map markers, chart, stats panel)
- Added: **High** and **Low** condition classes (above the record maximum / below the record minimum for the day of year, from `max_va`/`min_va`), with navy and maroon-black markers, legend entries, and "Record High/Low for Day" labels in the stats panel and chart tooltip
- Changed: "Much above normal" marker color is now a saturated blue (`#0000FF`) to match the USGS National Water Dashboard
- Changed: Gages with fewer than 20 years of data for the day (`count_nu`, `MIN_RANK_YEARS`) are left "not ranked", matching the National Water Dashboard
- Fixed: Browse map waited for every visible state before drawing any markers, so one slow state delayed the rest; states now render independently, a failed state retries on the next pan/zoom with a status message, and results arriving after the map closes are ignored

### 0.35 — 2026-03-27 — Browse map: gage name filter

- Added: Text input below the state dropdown filters map markers in real time by gage name or site number (case-insensitive substring, 250 ms debounce); map stays in place — only visible markers change
- Added: `×` button inside the input clears the filter and restores markers instantly; hidden when input is empty
- Added: Composes with the state filter — when both are active, only gages in the selected state whose name/number match the query are shown; clearing either filter independently preserves the other
- Added: Status bar reflects all four filter states: no filters (standard count), state only, name only ("Showing N of M loaded gages matching '…'"), or both ("Showing N of M gages in [State] matching '…'")
- Technical: `_nameFilter` + `_nameFilterTimer` module vars; `_matchesNameFilter(siteCode, entry)` predicate; `_isVisible(siteCode, entry)` combined predicate; `_syncMarkerVisibility()` single-pass loop replacing duplicated loops in `_applyStateFilter`/`_clearStateFilter`; `_updateStatusBar()` single function replacing `_refreshFilterStatus()` and the inline status block in `_loadVisibleStates()`; `_addSitesToCluster()` and `_toggleClustering()` both use `_isVisible`

### 0.34 — 2026-03-27 — Browse map: persist map position across reloads

- Added: Browse map center and zoom are now saved to `localStorage` (`usgs_map_state`) whenever the map closes; restored on next open even after a page reload or browser restart
- Priority order on open: within-session `_savedMapState` → localStorage → gage `initialCenter` → CONUS fitBounds
- `clearSavedMapState()` now also removes the localStorage entry (called when the user manually edits the site number)
- All localStorage access wrapped in `try/catch` — storage unavailable or corrupt entry falls through silently

### 0.33 — 2026-03-27 — Browse map: state marker filter

- Added: Selecting a state (by polygon click, in-map dropdown, or sidebar dropdown) now hides all out-of-state gage markers — only the selected state's gages remain visible on the map
- Added: A red **"✕ Clear filter"** button appears in the status bar while a filter is active; clicking it restores all loaded markers and resumes normal viewport mode
- Added: Status bar shows "Showing N gages in [State]" while a filter is active, updating when the state's gages finish lazy-loading
- Added: Selecting a new state while a filter is active replaces the filter in a single pass (no intermediate clear required)
- Added: "Cluster markers" toggle respects the active filter when moving markers between layers
- Technical: `_stateFilter` module variable; `_inFilterState(lat, lon)` bounding-box guard; `_applyStateFilter()` / `_clearStateFilter()` / `_refreshFilterStatus()` functions; `_notifyViewportSites()` suppressed while filter is active; `_addSitesToCluster()` and `_toggleClustering()` guard main-map additions by `_inFilterState`; AK/HI/PR inset maps are unaffected by the state filter
- Fixed: Lazy-loaded gages that arrive after the filter is applied are correctly hidden/shown based on the active filter state
- Fixed: Filter is always reset (`_stateFilter = null`) when the browse map is closed, so reopening always starts with all markers visible

### 0.32 — 2026-03-27 — Browse map: state polygon click to select state

- Added: Clickable US state boundary layer (simplified GeoJSON, `public/us-states.json`, 86 KB) overlaid on the browse map; clicking a state polygon highlights it with a dashed blue outline, zooms to that state, and populates the sidebar State and Gage dropdowns — completing the two-way map↔sidebar sync
- Added: Polygon highlight replaces the previous bounding-box rectangle for all state selection paths (polygon click, in-map dropdown, and sidebar dropdown); dashed rectangle is retained as a fallback if the GeoJSON asset fails to load
- Added: State polygons show a light blue tint on hover so the clickable layer is discoverable
- Technical: GeoJSON layer is added to the map with `bringToBack()` so state polygons always render below gage markers; marker hover/click is never blocked; GeoJSON is fetched once on first map open and cached in memory across reopens

### 0.31 — 2026-03-27 — Browse map: opt-in marker clustering (U15)

- Changed: Individual colored dots are now the default marker display — Leaflet.markercluster is no longer the default; gages render as separate dots for immediate visual detail at state zoom levels
- Added: "Cluster markers" checkbox at the bottom of the map legend enables opt-in clustering via `_toggleClustering()`; unchecking returns to individual dots
- Added: AK/HI/PR inset maps always use individual markers regardless of the cluster toggle

### 0.30 — 2026-03-27 — Browse map: inset maps hide on zoom-in (U14)

- Fixed (U14): AK/HI/PR inset maps now hide automatically when the main map is zoomed in to state/regional level (zoom ≥ 6) and reappear when zooming back out to national scale (zoom ≤ 5). Threshold aligns with `MIN_ZOOM_LOAD` — insets are visible exactly when no gages are loaded in the main map. Show/hide uses a CSS `opacity`+`visibility` transition (0.25 s); inset Leaflet maps remain alive in the background so data is instant on zoom-out. Initial visibility is set correctly when opening from a saved zoomed-in state.

### 0.29 — 2026-03-27 — Browse map: marker condition colors now populate correctly (U13)

- Fixed (U13 — primary): `_parseStats` guard required `!isNaN(p90)`, but the USGS statistics service frequently returns a blank `p90_va` column for sites with limited historical record (`parseFloat('') === NaN`). This excluded those sites from `statsBySite`, forcing `condition = 'not-ranked'` (#EEEEEE ≈ white) for most markers. Fix: guard now requires only `p10` and `p25`; NaN values for `p75`/`p90` are stored and handled gracefully — JS comparisons with NaN return false, so those classification thresholds are skipped rather than misclassifying the site.
- Fixed (U13 — secondary): Stats batch requests were sequential (awaited one by one in a `for` loop). Large states (e.g. Texas, ~400 discharge sites → 40 batches × ~2 s each ≈ 80 s) would never visibly update marker colors before the user navigated away. Replaced with `Promise.allSettled` parallel dispatch; all batches now complete in ~3–5 s.
- Fixed (U13 — minor UX): On map re-open, existing `_siteIndex` condition data was ignored and all markers reset to gray. New markers now immediately re-apply the cached condition color before the fresh fetch completes.

### 0.28 — 2026-03-27 — Browse map: IV and stats fetch corrections

- Fixed: Removed `hasDataTypeCd=iv` from the state-wide IV URL — this parameter is valid only for `/nwis/site/`, not `/nwis/iv/`; its presence caused HTTP 400 on every state-level discharge fetch
- Fixed: Stats fetch now uses `sites=` (batched ≤ 10) instead of `stateCd=` (not supported by the statistics service); removed `beginDt`/`endDt` parameters (wrong approach — stats returns all 365 calendar-day rows; today's row is now filtered client-side by `month_nu`/`day_nu`)
- Added: Per-site discharge fallback (batched ≤ 100) for sites missed by the state-wide query; gage-height (`00065`) used as second fallback for sites with no discharge data
- Fixed: Discharge data takes precedence over gage height when both are available; popup parameter label now reflects the actual measurement via `getParamLabel(paramCode)`

### 0.27 — 2026-03-26 — Browse map: hover popups, condition colors, gage-centered open

**Browse map — popups:**
- Changed: Marker popups now open on hover instead of click; popup stays open while the mouse is over it so the "Load Full Data →" button remains clickable; 300 ms grace period prevents accidental close when moving between marker and popup
- Enhanced popup content: discharge value + unit @ HH:MM TZ, relative time ("36 minutes ago"), percentile condition label ("Much below normal for this day-of-year"), and trend direction ("Rising" / "Remaining steady" / "Falling")
- Inset maps (AK/HI/PR) retain click-to-open behavior (insets too small for reliable hover)

**Browse map — condition colors:**
- Added: `_fetchStateConditions()` fires two batch API calls per state after markers load — one for current discharge (IV service, last 2 h) and one for today's daily percentile stats (statistics service, `beginDt`/`endDt` = today) — then classifies each site into a condition category
- Added: `_applyConditionColors()` updates each marker's `fillColor`/`color` in place via stored marker references in `_siteIndex`
- Added: `CONDITION_COLORS` and `CONDITION_LEGEND` constants matching the USGS National Water Dashboard color scheme
- Added: Streamflow Condition legend control (bottom-right corner) listing all 8 categories with percentile ranges
- Fixed in v0.29: marker colors were initially not applying due to a stats parser guard bug (see v0.29 entry)

**Browse map — other:**
- Fixed (B1 / viewport): Viewport site list cap raised from 150 → 500; truncation notice now reads "Showing 500 of N — zoom in to narrow the list" when the cap is hit
- Fixed (U12): "Browse Map" and "← Back to Map" now open centered on the selected gage's location (zoom 10) when the gage was chosen via the State → Gage dropdowns; falls back to saved map position or CONUS view if no gage is loaded
- Added: `_currentSiteLoc` module variable in `main.js` captures gage lat/lon from each successful data fetch and passes it to `openBrowseMap()` as `initialCenter`

### 0.26 — 2026-03-26 — Layout and UX fixes

**Sidebar:**
- Fixed (U9): "Load Data" button moved to a pinned `#sidebar-footer` div (sibling of the scrollable `#sidebar-content`, `flex-shrink: 0`); always visible at the bottom of the sidebar regardless of how many comparison series rows are open
- Fixed (U10): "← Back to Map" button moved from the main panel (where it scrolled out of view) into the sidebar Site Selection section, directly below the Browse Map button; `fromMap` flag persisted in `localStorage` and restored on page reload so the button reappears correctly after a refresh; button is cleared when the user manually edits the site number input

**Chart page layout:**
- Fixed (U11): Chart page now fits a single viewport without scrolling — `.chart-container` receives `flex: 1` in the main panel column, and the SVG height is computed dynamically from the available space rather than being hardcoded at 420px
- Fixed: SVG height calculation now correctly accounts for the legend's `margin-top` (16px gap was not included in `offsetHeight`, causing the chart to slightly overlap the legend on first render); a 76px reserve is applied when the legend is hidden at render time
- Compacted: Station Information panel — padding reduced, `info-grid` changed to explicit `1fr 2fr 1fr 1fr 1fr 1fr` column template (Site Name gets double width; the five short-value fields are narrower), info cell padding and value font size reduced
- Compacted: Statistics panel — padding, grid gap, label margin, and value font size all reduced
- Compacted: Data Quality Notice — padding and margin reduced
- Added `flex-shrink: 0` to all fixed-height elements inside `.chart-container` (zoom controls, chart title, notices, legend) and `#additionalParams` capped at `max-height: 130px` with internal scroll

### 0.25 — 2026-03-26 — UX improvements + map fixes

**UX improvements:**
- Fixed (U5): Spinning indicator on "Detect" button while parameter detection is in flight; site number input and button disabled to prevent concurrent requests
- Fixed (U8): "Percentile bands" checkbox now has a hover tooltip explaining P10/P25/P75/P90 ranges
- Fixed (U7): Empty comparison series rows are silently pruned when "Load Data" is clicked
- Fixed (U6): Multi-series tooltip shows `(L)` / `(R)` axis labels per row when dual Y-axes are active
- Fixed (U3): Removing a comparison series now requires two clicks — first click shows "Remove?" confirmation state for 3 seconds; second click confirms
- Fixed (U2): When a site has multiple measurement methods for the same parameter, the notice now shows clickable method buttons instead of plain text; switching re-renders the chart from cached data without re-fetching; `parseSeriesFromResponse` accepts an optional `seriesIndex` parameter

**Map fixes:**
- Fixed: Browse map and sidebar gage dropdowns now filter to stream/river sites only (`siteTypeCd=ST,ST-CA,ST-DCH,ST-TS`) — groundwater wells, atmosphere stations, and other non-stream site types are excluded
- Fixed: Marker hover tooltip removed from browse map — click popup already shows site name, code, live conditions, and Load Full Data button; consolidates to a single interaction
- Added: "← Back to Map" button appears in the main panel after navigating to a chart via the browse map — returns to the map at the same center and zoom; explicit "Browse Map" button always opens fresh at CONUS view

### 0.24 — 2026-03-26 — Bug fixes: parameter fetch abort + percentile band gap warning

- Fixed (L5): Site number input and Detect Parameters button are now disabled while `detectAvailableParameters()` is in flight; a new `AbortController` cancels any in-flight fetch when the user changes the site number before the previous fetch completes — the old result is silently discarded instead of overwriting the dropdown
- Fixed (L6): `buildPercentileBandData` now returns `{ data, hasGaps }` — when the USGS statistics service lacks historical data for some calendar days in the selected range, a small italic annotation is rendered at the bottom of the chart: *"Percentile band incomplete — historical data unavailable for some dates"*
- Tests: 43 tests — added `hasGaps: false` case to `buildPercentileBandData` suite

### 0.23 — 2026-03-25 — Browse map: CONUS insets + viewport→sidebar sync

- Added: AK, HI, and PR shown as interactive inset mini-maps (bottom-left row of the browse map) — same marker cluster, popup, and Load Full Data behavior as the main map; isolated from main map pan/zoom
- Added: Default map view zooms to CONUS (contiguous 48 states) on open instead of showing the full globe
- Added: Panning or zooming the browse map auto-updates the sidebar Gage dropdown to show gages visible in the current viewport ("— Visible in map —" mode, up to 150 gages with count header); closing the map clears viewport mode

### 0.22 — 2026-03-25 — Browse map: zoom threshold + bidirectional sidebar sync

- Added: Gages only load when zoom level ≥ 6 — at lower zoom levels a status bar reads "Zoom in to a state to see stream gages", preventing costly nationwide fetches
- Added: Selecting a state in the sidebar State dropdown now zooms the browse map to that state, highlights it with a dashed rectangle, and loads its gages
- Added: Selecting a state from the in-map state dropdown also populates the sidebar State and Gage dropdowns (full bidirectional sync)

### 0.21 — 2026-03-25 — Browse map (national gage map)

- Added: Browse Map overlay — opens as the default landing view; plots all active USGS IV stream gages as clustered markers (Leaflet.markercluster) loaded lazily by viewport
- Added: Hover tooltip shows site name + code; click opens a popup with live current conditions (last 2 h, priority: streamflow → gage height → temperature → other)
- Added: "Load Full Data →" button in popup — closes the map, populates sidebar controls, detects parameters, and loads the chart
- Added: Location search (Nominatim/OSM) — floating search box inside map accepts city, town, state, or zip and zooms to the result
- Added: State zoom dropdown — floating control inside map zooms to any of 52 US jurisdictions and draws a dashed highlight rectangle
- Added: "Browse Map" button in sidebar always available; "✕ Cancel" closes overlay and returns to dashboard

### 0.20 — 2026-03-25 — Modular architecture + sidebar layout (refactor)

- Refactored: Migrated from a single monolithic HTML file (~2,800 lines) to a Vite-based project with ES modules
- New layout: fixed resizable sidebar (left) for all controls; main panel (right) for chart, stats, site info — single-viewport, no vertical scrolling to find controls
- Extracted modules: `src/constants.js`, `src/utils/{format,stats,parse}.js`, `src/api/{usgs,storage}.js`, `src/ui/{chart,stats,controls,series,map}.js`, `src/main.js`
- Added: Vitest unit test suite (43 tests) covering format utilities, stats utilities, and USGS response parsing
- Added: D3 v7 installed via npm (tree-shaken by Vite) instead of bundled inline
- Sidebar: collapsible (toggle button) and resizable (drag handle)
- The original `usgs-streamflow-dashboard.html` is preserved in the repo root for reference (until 0.38.0)
- All v0.19 features are fully preserved in the modular version

### 0.19 — 2026-03-25 — Percentile axis fix, Show Bands toggle, and map features

- Fixed: percentile bands no longer expand the y-axis — the chart always scales to the actual data range; bands are clipped if they fall outside the visible window (C1)
- Added: **Show Percentile Bands (10th–90th)** checkbox — toggles band visibility and their legend entries independently of "Show Statistical Overlays" (C2)
- Added: **View on map ↗** link in Station Information — opens OpenStreetMap in a new tab at the gage's coordinates (B1)
- Added: **Show mini-map** toggle in Station Information — opens an inline Leaflet map popover with a marker at the gage location; Leaflet is lazy-loaded from CDN on first use; close with ×, Escape, or clicking outside (B2)

### 0.18 — 2026-03-25 — Statistical context A2: historical percentile bands

- Added: P10/P25/P75/P90 percentile bands rendered on the chart in single-series mode — the normal range (25th–75th pct) is shown as a medium blue fill; the low/high ranges (10th–25th and 75th–90th pct) as a lighter fill
- Added: **Condition** stat box — compares the most recent reading against that calendar day's historical percentiles and labels it "Much Above/Above/Near/Below/Much Below Normal"
- Added: Percentile band entries in the chart legend when bands are present
- Added: Y-axis domain expanded to include P10 and P90 so bands are never clipped
- Added: Bands redraw correctly when the chart is zoomed
- Data source: USGS Statistics Service (`/nwis/stat/`) — fetched asynchronously after the primary data loads; chart renders immediately, bands appear once the stats fetch completes (typically 1–3 s)
- Graceful degradation: if the site has no historical record for the selected parameter, the stats fetch is silently skipped and the chart renders without bands

### 0.17 — 2026-03-25 — Statistical context A1: trend direction and relative time

- Added: **Trend** stat box — shows Rising ↑ / Falling ↓ / Steady → based on comparing the mean of the most recent 10% of readings against the prior 10%; color-coded (red/blue/grey)
- Added: **Last Reading** stat box — shows relative time of the most recent data point (e.g. "53 minutes ago", "2 hours ago")
- No additional API calls required — both values are derived from data already in memory

### 0.16 — 2026-03-24 — Bug fixes: zoom width overflow and tooltip accuracy

- Fixed: Chart was growing wider than its container when zoomed in — zoomed data paths extended to off-screen x-coordinates and painted beyond the chart area; resolved with a proper SVG `<clipPath>` that constrains all data paths (area fill, lines, focus dots) to the chart rectangle. Axes and grid lines sit outside the clipped group and are unaffected.
- Fixed: Hover tooltip and focus dot snapped to wrong data points when zoomed — the `mousemove` handler was inverting cursor position against the original (unzoomed) x scale instead of the active zoomed scale; resolved by maintaining a `currentX` variable that is updated to the rescaled x scale on every zoom event.

### 0.15 — 2026-03-24 — UX polish and code quality pass

- Fixed: Multi-series tooltip now shows a greyed-out "no data" row per series when hovering over a date gap, instead of silently omitting the series
- Fixed: Fetch errors now show a **Retry** button that re-runs the load — covers both the timeout and general failure paths
- Fixed: Disabled "Add Series" button now has a tooltip explaining the 4-series cap
- Refactored: `isMultiSeries()` helper added; replaces all scattered `currentData.length > 1` boolean checks
- Refactored: `FETCH_TIMEOUT_MS` named constant replaces the `30000` magic number

### 0.14 — 2026-03-24 — Bug fixes (code review pass)

- Fixed: `Promise.allSettled()` replaces `Promise.all()` for parallel series fetches — partial failures now render successful series and show an inline warning for failed ones, instead of aborting everything
- Fixed: Right Y-axis label code guarded with `seriesArray.length > 1` to prevent unsafe array access when a series is dropped due to partial fetch failure

### 0.13 — 2026-03-24 — Multi-series comparison view

- Added: **+ Add Series** button below the parameter controls; up to 3 additional series (4 total), each with its own site number input, parameter dropdown, color swatch, and × remove button
- Added: All series are fetched in parallel (`Promise.all`) on Load Data
- Added: Multi-series chart renders lines only (no area fill); single-series mode is unchanged
- Added: Color palette — `#4682b4` (blue), `#e07b39` (orange), `#3a7d44` (green), `#c0392b` (red)
- Added: Dual Y-axes when series have different units; tooltip shows all series values stacked at the hovered time
- Added: Colored legend entry per series (site name + parameter name) in multi-series mode
- Changed: Stats panel hidden in multi-series mode
- Changed: CSV export adds a `series` column in multi-series mode; JSON export outputs a top-level array of series objects
- Changed: `localStorage` saves and restores the full comparison series config
- Changed: Export filename appends `_comparison` suffix in multi-series mode

### 0.12 — 2026-03-24 — Code cleanup (simplify pass)

- Removed: Dead `stateCodes` object (FIPS code map, never referenced)
- Fixed: Zoom button listeners (`zoomIn`, `zoomOut`) were re-added to the DOM on every `renderChart()` call, accumulating duplicates — moved to `initializeEventListeners()` via a `currentZoom` module variable
- Refactored: Two qualifier metadata objects (`qualifierLabels` + `qualifierShort`) consolidated into a single `QUALIFIER_CODES` object with `short`/`long` fields and accessor pattern; eliminates risk of adding a code to one map and forgetting the other
- Refactored: `restoreSettings()` now returns the parsed settings object (or `null`) instead of a boolean — eliminates the second `localStorage.getItem` / `JSON.parse` call in `DOMContentLoaded`
- Refactored: `saveSettings()` now uses cached form element references via `getFormEls()` instead of querying the DOM on every call
- Refactored: Two near-identical `startDate`/`endDate` change listeners unified into a single `forEach` loop

### 0.11 — 2026-03-24 — D3 bundled inline

- Changed: D3 v7.9.0 (279KB minified) is now inlined directly in the HTML instead of loaded from the CDN
- Dashboard now works fully offline after first save — no internet connection required at all
- Total file size: ~345KB
- CDN tag (`https://d3js.org/d3.v7.min.js`) removed; Google Fonts still loaded from CDN (display only, not functional)

### 0.10 — 2026-03-24 — Touch support

- Added: `touchmove` handler mirrors `mousemove` — same bisector lookup and tooltip positioning using `event.touches[0]`
- Added: `touchend` / `touchcancel` dismiss the tooltip and focus dot, matching `mouseout` behaviour
- Added: Two-finger touch guard — pinch-to-zoom passes through to D3's native zoom handler unblocked
- Added: `touch-action: none` on the chart container so the browser doesn't intercept touch gestures before D3 sees them

### 0.09 — 2026-03-24 — CSV / JSON data export

- Added: **Export CSV** and **Export JSON** buttons in the chart toolbar, visible when data is loaded
- Filename is auto-generated from site number, parameter code, and date range (e.g. `usgs_01333000_00060_2026-03-17_2026-03-24.csv`)
- CSV includes: site number, site name, parameter code/name, datetime (with timezone), value, unit, qualifiers
- JSON includes a structured payload: site metadata, parameter metadata, timezone, and an array of `{datetime, value, qualifiers}` records
- Export is entirely client-side via `URL.createObjectURL` — no data leaves the browser

### 0.08 — 2026-03-24 — localStorage persistence

- Added: Site number, parameter, start date, and end date are saved to `localStorage` on every change
- Added: Settings are restored automatically on page load — site number triggers `detectAvailableParameters()` and the saved parameter is re-selected once the dropdown populates
- Added: Preset date buttons also trigger a settings save
- Graceful: All `localStorage` calls are wrapped in `try/catch` — works silently in private browsing or when storage is full

### 0.07 — 2026-03-24 — Bug fix

- Fixed: State-load error message now appends to the Site Selection section via `closest('.control-section')` instead of always targeting the first section on the page

### 0.06 — 2026-03-24 — Bug fixes (code review pass 2)

**Security**
- Fixed: `showError()` now escapes its message before writing to `innerHTML`

**Correctness**
- Fixed: `ts.values[0].value` guarded with optional chaining + `?? []` in both `processAndDisplayData` and `displayAdditionalParameters` — prevents crash on malformed API responses
- Fixed: Single-point datasets now return a clear error message instead of rendering a broken zero-width chart
- Fixed: `alert()` in "Detect Params" handler replaced with inline `showError()`

**Robustness**
- Fixed: Start/end date order is now validated before fetch; reversed range shows an inline error
- Fixed: 30-second fetch timeout added — auto-aborts with a friendly message; cleared in `finally` on success or error

**Code quality**
- Refactored: Three separate parameter metadata maps (`parameterNames`, `parameterUnits`, `parameterDescriptions`) consolidated into a single `PARAMETERS` object with `getParamName()`, `getParamUnit()`, and `getParamLabel()` helpers
- Fixed: USGS missing-data sentinel `-999999` replaced with named constant `USGS_MISSING`
- Fixed: Zoom buttons now use `addEventListener` consistently with all other handlers
- Fixed: Redundant `d3.select('#chart')` inside `renderChart` replaced with existing `container` reference

**UX**
- Added: API timestamp timezone offset (e.g. `-05:00`) now shown in the hover tooltip
- Added: `<noscript>` fallback message for browsers with JavaScript disabled

### 0.05 — 2026-03-24 — Bug fixes

- Fixed: Tooltip no longer crashes at the right chart edge — bisector off-by-one guarded with `d1 &&` check
- Fixed: Y-axis domain now derived from actual data extent with 10% padding; zero baseline preserved only when data is non-negative
- Fixed: "Load Data" button is disabled for the duration of a fetch and re-enabled in `finally`
- Fixed: Unknown parameter codes now render as `"Parameter XXXXX"` instead of `"undefined"` in chart title, axis label, tooltip, and legend
- Removed: Dead global `let chart = null`

### 0.04 — 2026-03-24 — Design review and fixes

**API & data correctness**
- Fixed: Site listing now uses the `/nwis/site/?format=rdb` metadata endpoint instead of the IV data endpoint — faster, complete across all parameter types, no redundant data transfer
- Fixed: USGS `-999999` missing-data sentinel is now filtered out before charting (previously passed `!isNaN()` and rendered as a massive negative spike)
- Fixed: `timeSeries` entries are now filtered to match the requested parameter code instead of blindly taking index `[0]`; a notice is shown if multiple series exist for the same parameter

**Chart behaviour**
- Fixed: Tooltip `<div>` no longer accumulates in the DOM across multiple renders
- Fixed: Zoom handler now creates fresh D3 generators per zoom event instead of mutating the shared `line`/`area` instances
- Fixed: "Show Statistical Overlays" checkbox now updates the chart immediately on toggle rather than only taking effect on the next data load
- Fixed: `AbortController` added to `fetchData` — clicking Load Data cancels any in-flight request before starting a new one

**Data quality**
- Added: Data quality qualifier banner — if the dataset contains provisional (`P`), estimated (`e`), ice-affected, or other flagged readings, a notice appears below the chart title
- Added: Qualifier labels (e.g., "Provisional", "Estimated") shown per data point in the hover tooltip

**UI**
- Fixed: State dropdown now shows full state names ("Alabama (AL)") sorted alphabetically, instead of 2-letter abbreviations
- Fixed: All API-sourced content inserted into `innerHTML` is now HTML-escaped via a shared `escapeHtml()` helper

---

## Roadmap

| Status | Version | Feature |
|--------|---------|---------|
| ✅ Done | 0.08 | Persist settings across page reloads (localStorage) |
| ✅ Done | 0.09 | CSV / JSON data export |
| ✅ Done | 0.10 | Touch support for chart zoom and tooltip (mobile) |
| ✅ Done | 0.11 | Bundle D3 locally to remove CDN dependency |
| ✅ Done | 0.12 | Code cleanup — zoom listener leak, qualifier maps, localStorage, form caching |
| ✅ Done | 0.13 | Multi-site / multi-parameter comparison view (dual Y-axes) |
| ✅ Done | 0.14 | Bug fixes — partial fetch failure handling, Y-axis bounds guard |
| ✅ Done | 0.15 | UX polish — Retry button, tooltip gaps, `isMultiSeries()` helper, timeout constant |
| ✅ Done | 0.16 | Bug fix — chart expanding wider than container when zoomed |
| ✅ Done | 0.17 | Statistical context A1 — trend direction (Rising/Falling/Steady) + relative time of last reading |
| ✅ Done | 0.18 | Statistical context A2 — historical P10/P25/P75/P90 percentile bands on chart + Condition label |
| ✅ Done | 0.19 | Percentile axis fix (C1+C2) — bands clip to data range; Show Bands toggle added |
| ✅ Done | 0.19 | Map B1 — "View on map ↗" external link in Station Information |
| ✅ Done | 0.19 | Map B2 — inline mini-map popover (Leaflet, lazy-loaded) with gage marker |
| ✅ Done | 0.20 | Refactor — Vite modules, Vitest tests, sidebar/main-panel layout |
| ✅ Done | 0.21 | Map B3+ — national browse map, Leaflet.markercluster, live conditions popups, location search, state zoom |
| ✅ Done | 0.22 | Browse map UX — zoom threshold (MIN_ZOOM_LOAD=6), bidirectional sidebar↔map state sync |
| ✅ Done | 0.23 | Browse map UX — CONUS default view, AK/HI/PR inset maps, viewport→sidebar gage list |
| ✅ Done | 0.24 | Bug fixes — parameter fetch AbortController (L5), percentile band gap annotation (L6) |
| ✅ Done | 0.25 | UX improvements (U2–U8) + map fixes: stream-only filter, consolidated popup, Back to Map |
| ✅ Done | 0.26 | Layout fixes — pinned Load Data (U9), Back to Map in sidebar (U10), single-viewport chart (U11), compacted info/stats panels, SVG height fix |
| ✅ Done | 0.27 | Browse map: hover popups with enhanced content (value/time/condition/trend), condition color scheme + legend, viewport cap raised to 500, Browse Map centers on selected gage |
| ✅ Done | 0.28–0.29 | Browse map: marker colors fixed (U13) |
| ✅ Done | 0.30–0.31 | Browse map: insets hide on zoom-in (U14), opt-in clustering (U15) |
| ✅ Done | 0.32–0.33 | Browse map: click a state to select it, state filter |
| ✅ Done | 0.34–0.35 | Browse map: saved position, gage name filter |
| ✅ Done | 0.36 | Browse map: Shift+drag to zoom to an area |
| ✅ Done | 0.37 | GitHub Pages deployment, condition accuracy |
| ✅ Done | 0.38.0 | December 2026 audit: fixes, new USGS APIs, safeguards, housekeeping |

### Future features

| Priority | Feature |
|----------|---------|
| Low | **EnviroDIY Mayfly datalogger stations** — additional map/data layer alongside USGS gages; blocked, see [ENVIRODIY.md](ENVIRODIY.md) |

---

## Data Sources

Readings are fetched live from the USGS Water Data APIs, directly from the browser and without an API key. Gage lists and percentiles for the map come from files that the deployment workflow updates once a day (`daily/<state>.json`); if they are missing, the browser asks USGS. The browser keeps gage lists and percentiles for a day to save requests.

| Endpoint | Purpose |
|----------|---------|
| `https://api.waterdata.usgs.gov/ogcapi/v1/collections/continuous` | Readings — chart, export and the map's current conditions |
| `…/collections/monitoring-locations` | Site details and gage lists by state |
| `…/collections/latest-continuous` | Which of a state's gages are active |
| `…/collections/time-series-metadata` | Parameters and sensors at a site |
| `https://api.waterdata.usgs.gov/statistics/v0/observationNormals` | Historical percentiles of the daily mean, record values and years of data by calendar day. USGS labels this API beta |
| `https://nominatim.openstreetmap.org/search` | Geocoding — location search in the browse map (city/town/state/zip → coordinates) |

See the [USGS Water Data API documentation](https://api.waterdata.usgs.gov/docs/) for API details and terms of use.

---

## License

[MIT](LICENSE). USGS data is in the public domain. Map data is © OpenStreetMap contributors.
