# Audit report: USGS Water Data Dashboard

- **Date:** 2026-12-28
- **Audited:** commit `63bb2be` on `review-full-audit`. Its `src/` is the same as deployed `main` (`3e6f10c`); a local build gave the same asset names as the live site.
- **Status (2026-12-30):** kept as the original record. Critical and high findings are fixed and live, including the migration away from `waterservices.usgs.gov`. For what is done and what is open, see [the remediation plan](audit-findings-remediation-plan.md).
- **Code changes:** none. Tests and reproductions that needed extra files ran in a scratch copy.

## Summary

**The app will stop working within weeks unless its data layer is migrated.** Every water-data request goes to `waterservices.usgs.gov`. USGS shuts that service down on **February 22, 2027** and is slowing it down first. From **January 25** USGS plans to add 30 seconds to every request. The app gives up on chart data after 30 seconds, so charts should stop loading that day.

| Priority | What | Findings |
|---|---|---|
| 1. Before January 11 to 25 | Migrate to the new USGS API; add a user-visible notice | A1 |
| 2. With the migration | Fix error handling, loading and wrong-data bugs in the same code; add tests first | B1 to B10, T1 |
| 3. Soon, small | Update dependencies and workflow actions; add monitoring and watchlist export | D1, D2, O1, O2 |
| 4. Later | Cleanup and structure | C1 to C5, B11 to B16 |

**Healthy areas:** all 182 tests pass, the production dependency audit is clean, no secrets were found, all 5 CDN integrity hashes match, and a failing test blocks deployment.

### How to read the findings

- **Severity:** Critical = the app stops working. High = wrong data, or a main task fails. Medium = a feature fails or misleads in some cases. Low = minor.
- **Effort:** S = a few lines in one or two files. M = several functions or files. L = a cross-cutting change.
- **Break risk:** the chance that the fix breaks something else.
- **How confirmed:** *Ran* = reproduced by running the app's code in a simulated browser (jsdom) with fake API responses. *Live* = checked against a live service. *Read* = follows directly from the code.

`CODE-REVIEW-FINDINGS.md` (64 items) was already in the repo, marked unverified. Overlaps are cited as "CR #n".

---

# Part 1: Confirmed problems

## A. External API shutdown

### A1. All USGS data comes from a service that shuts down on February 22, 2027
**Critical** · Effort **L** · Break risk **High** · Confirmed: *Live*, *Read*

**Where:** `src/api/usgs.js:18-20`; `src/ui/browseMapConditions.js:62, 75, 134`; timeouts at `src/constants.js:71` (30 s) and `src/api/usgs.js:90` (15 s)

**Evidence:** The [USGS schedule](https://waterdata.usgs.gov/blog/wdfn-waterservices-degradation), which USGS says may be adjusted:

| Date | USGS action | Expected effect on this app |
|---|---|---|
| Nov 16, 2026 | +2 s per request | Already in effect |
| Jan 11, 2027 | +10 s | Every step is slow; the 15 s percentile limit is at risk |
| **Jan 25** | **+30 s** | **Chart loads exceed the 30 s limit; percentiles fail too** |
| Jan 27 | Redirect to a blog post for about 24 h | No data |
| Feb 1 | +60 s | Charts still fail |
| Feb 15 | Redirect for about 48 h | No data |
| **Feb 22** | **Permanent redirect** | **No data** |

Measured on December 28: site and statistics requests took 4.4 to 6.7 s. One-site chart data usually took 6.6 to 7.8 s, but two of seven requests took 20.9 s and 32.9 s. The second would already have timed out. One state's current conditions took 9 to 39 s.

`README.md`, `DEPLOYMENT.md` and `src/` do not mention the shutdown.

**User impact:** Charts, gage lists, parameter detection, map colors and percentiles all stop.

**Fix:** Move all requests behind `src/api/`, then migrate using the [USGS migration guide](https://api.waterdata.usgs.gov/docs/ogcapi/migration/):

| Today | Replacement |
|---|---|
| `/iv` for charts | `continuous` (maximum 3 years per query) |
| `/iv` for map conditions | `latest-continuous` |
| `/site` for gage lists | `monitoring-locations` |
| `/site` for available parameters | `time-series-metadata` |
| `/stat` | The separate statistics API (`/statistics/v0`), **labelled beta** |

I called `continuous`, `latest-continuous` and the statistics API successfully. All three allow browser requests from other sites. A `latest-continuous` query covering Massachusetts returned in 1.0 s.

**Migration traps:**
- **Rate limits:** USGS says you need an API key for more than "a few queries per hour". This app has no server, so any built-in key would be public. Options are a small caching proxy, or asking USGS (`wdfn@usgs.gov`) about limits for a public browser app. **Decide this first**, because it may change the hosting model.
- **Time zones:** times arrive in UTC and the site's offset is no longer provided. The chart label relies on that offset.
- **Data shape:** one record per reading instead of grouped series; missing values are `null`, not `-999999`; method descriptions are "not currently available", which affects the method switcher.
- **Map trend:** `latest-continuous` returns only the latest reading, but the rising/falling arrow needs two.

Raising the timeouts would only buy days, not solve this. Tell users before January 25 if the migration will not be ready.

---

## B. Bugs users can hit now

### B1. Timeout, rate-limit, offline and cancelled-load messages never appear
**High** · Effort **S** · Break risk **Low** · Confirmed: *Ran* · CR #9

**Where:** `src/main.js:211`, `src/main.js:352`, `src/main.js:383-400`

**Evidence:** `Promise.allSettled` never rejects, so line 211 replaces every real error with a generic one. Simulated 403 and timeout failures both showed: "Failed to fetch data from USGS. All series failed to load."

**User impact:** Users do not learn that a request timed out or was rate limited. A cancelled load can also write an error over the newer load. This matters more as USGS slows down.

**Fix:** Rethrow the first original error when nothing succeeds. Return silently if a newer load has started.

### B2. Chart tooltip percentile text is missing and bands do not follow zoom
**High** · Effort **S** · Break risk **Low** · Confirmed: *Ran* · CR #4, #5

**Where:** `src/ui/chart.js:140`, `src/ui/chart.js:386`, `src/ui/chart.js:392`, `src/ui/chart.js:549`

**Evidence:** Both handlers keep the percentile data from the first render, when it is still null. After percentiles loaded, the tooltip showed no condition. After zooming, the line moved and the bands did not.

**User impact:** When zoomed, the "normal" range sits under the wrong dates, so readings can look normal or abnormal when they are not.

**Fix:** Read percentile data from `_chartState` inside both handlers.

### B3. Panning the map silently changes the selected gage
**High** · Effort **S** · Break risk **Low** · Confirmed: *Ran* · CR #1

**Where:** `src/ui/controls.js:81-105`

**Evidence:** I selected gage M and refreshed the list as a pan does. The selection became gage A, the first in the list, with no event.

**User impact:** Load Data can load a different gage from the one chosen.

**Fix:** Restore the previous selection after rebuilding, and add an empty default option.

### B4. A gage picked from "Visible in map" loads only once
**High** · Effort **S** · Break risk **Low** · Confirmed: *Ran* · CR #2, #28

**Where:** `src/main.js:332`, `src/main.js:46`

**Evidence:** The first load worked. The second reported "Please select a stream gage or enter a site number." Gages picked from the dropdown are also saved with an empty site number.

**User impact:** Changing the dates and reloading fails. Refreshing the page loses the selection.

**Fix:** Store the resolved site number before clearing the list, and save that value.

### B5. Choosing a state in the sidebar does nothing after the map lists gages
**High** · Effort **S** · Break risk **Medium** · Confirmed: *Ran* · CR #10

**Where:** `src/ui/controls.js:131`

**Evidence:** With the viewport list active, choosing Ohio made zero requests.

**User impact:** A main way to find a gage appears broken.

**Fix:** Leave viewport mode when the user explicitly picks a state. Check the map-to-sidebar sync afterwards.

### B6. Missing readings are drawn as real data, and ice notices are lost
**High** · Effort **M** · Break risk **Medium** · Confirmed: *Ran* · CR #16, #17

**Where:** `src/utils/parse.js:50`, `src/ui/chart.js:75-95`, `src/ui/chart.js:541-544`, `src/ui/stats.js:178-184`

**Evidence:** With two missing, ice-flagged readings in the middle, the chart drew one unbroken line. The notice mentioned only "Provisional".

**User impact:** An outage looks like measured flow.

**Fix:** Keep missing readings as nulls and use `.defined()` on the line and area. Collect quality flags before filtering, and exclude nulls from statistics and export.

### B7. The app can default to a parameter that ended decades ago
**High** · Effort **S** · Break risk **Low** · Confirmed: *Ran*, *Live* · CR #3

**Where:** `src/api/usgs.js:62-74`, `src/ui/controls.js:221`

**Evidence:** USGS lists streamflow at site 03086500 as ending in 1993, while gage height is current. The app selects streamflow because it ignores `end_date`.

**User impact:** Clicking a working gage on the map shows "No data available". CR #3 reports 34 of 323 Ohio gages affected; I confirmed the 323 total but not the 34.

**Fix:** Prefer parameters with a recent `end_date`.

### B8. Data from additional sensors at a site is ignored
**High** · Effort **M** · Break risk **Medium** · Confirmed: *Ran*, *Live* · CR #8

**Where:** `src/utils/parse.js:39`, `src/main.js:262`, `src/ui/browseMapConditions.js:32`, `src/ui/stats.js:220`

**Evidence:** USGS returns sensors as several `values[]` entries; site 14211400 has four. The app reads only the first. With an empty first entry and data in the second, it reported "No valid data points found".

**User impact:** Data that exists is reported as missing, and users are not offered the other sensors.

**Fix:** Treat each entry as a selectable method, and prefer one with data. Design this with A1, because the new API identifies series differently.

### B9. Comparison charts fail or are mislabelled
**High** · Effort **M** · Break risk **Medium** · Confirmed: *Ran* (first three), *Read* (last) · CR #11, #13, #14, #15

| Problem | Where |
|---|---|
| One comparison with no data removes the whole chart | `src/main.js:217-231` |
| If the primary fails, the comparison is shown under the primary's parameter name: site B's water temperature was titled "Streamflow — SITE B" | `src/main.js:304-306` |
| A blank comparison row blocks loading; the cleanup click only triggers the "Remove?" prompt | `src/ui/series.js:36` |
| With mixed units, every comparison goes on the right axis, even those matching the left | `src/ui/chart.js:61-64` |

**User impact:** Failed comparisons, and in two cases a chart that says something false.

**Fix:** Treat an empty comparison as a partial failure. Label from the data actually loaded. Remove blank rows directly. Choose the axis by unit, and limit charts to two units.

### B10. A slow or failed request can block startup
**High** · Effort **S** · Break risk **Low** · Confirmed: *Ran* · CR #25, #26, #45, #56

| Trigger | Result | Where |
|---|---|---|
| Parameter detection hangs for a returning user | Landing map never opens; the request has no timeout | `src/main.js:628`, `src/api/usgs.js:56` |
| Damaged saved parameter | Startup fails | `src/main.js:632` |
| Damaged watchlist (list without `entries`) | Startup fails | `src/api/watchlist.js:71`, `src/ui/watchlistDrawer.js:364` |
| One failed Leaflet download | Maps stay broken until page reload | `src/ui/map.js:15` |

**User impact:** Slow requests are happening now, and returning users already wait for one before the map opens. Damaged storage persists until the user clears site data.

**Fix:** Open the map without waiting, add timeouts, validate stored data, and clear the cached Leaflet promise on failure.

### B11. Times and dates are wrong or unlabelled
**Medium** · Effort **M** · Break risk **Medium** · Confirmed: *Ran* (first three), *Read* (last) · CR #7, #21, #38, #53

- **Tooltip** (`src/ui/chart.js:20`, `:150`): shows the viewer's local time with the gage's offset. A 17:00 -05:00 reading appeared as "02:00 PM -05:00" in California.
- **Date presets** (`src/ui/controls.js:35-49`): at 6 pm on December 28 in California, "24h" gave December 28 to 29.
- **CSV** (`src/main.js:92`): times are UTC, but the column is just `datetime`.
- **Map pop-up** (`src/ui/browseMapPopup.js:24`): each offset has one fixed name, so Chicago shows "EST" in summer.

**User impact:** Readings can be recorded at the wrong hour or day.

**Fix:** Show times in one stated zone, name the CSV column `datetime_utc`, and build dates from local values. Anyone who parses the CSV by column name will be affected.

### B12. Failed map-condition requests look like real results
**Medium** · Effort **M** · Break risk **Low** · Confirmed: *Read* · CR #27, #44

**Where:** `src/ui/browseMapConditions.js:67, 79, 139, 150`, `src/ui/browseMap.js:690`

**Evidence:** Failures are discarded, so markers become "No recent data" or "Not ranked". The state is already marked as loaded and is not retried. Separately, a zero or negative **gage height** is labelled "Not flowing".

**User impact:** Users cannot tell "USGS did not answer" from "this gage has no data".

**Fix:** Track failure as its own status and allow a retry. Apply "Not flowing" only to streamflow.

### B13. Overlapping requests can overwrite each other
**Medium** · Effort **M** · Break risk **Medium** · Confirmed: *Read* · CR #22, #23, #24, #29, #30

**Where:** `src/ui/controls.js:148`, `src/ui/controls.js:241`, `src/ui/browseMap.js:295-303`, `src/ui/browseMap.js:689`, `src/main.js:333`

**Evidence:** These paths wait for a response and then update the page without checking that it is still the current request.

**User impact:** The wrong state's gage list, duplicate markers, or an error beside the previous site's statistics. Slower USGS responses make this more likely.

**Fix:** Give each operation a request number and ignore outdated responses. Clear `currentData` when a load starts.

### B14. Unescaped saved value is inserted into the page
**Low** (security) · Effort **S** · Break risk **Low** · Confirmed: *Ran* · CR #46

**Where:** `src/main.js:219`, `src/main.js:250`; source is `getParamName` at `src/constants.js:15`

**Evidence:** A saved comparison parameter containing an `<img>` tag was added to the page as a real element after that series failed.

**User impact:** Limited. An attacker must already be able to write this site's localStorage. All projects under `pkbellamy.github.io` share that storage.

**Fix:** Wrap both calls in `escapeHtml`, and accept only known parameter codes from storage.

### B15. Zoom buttons and wheel zoom use separate states
**Medium** · Effort **S** · Break risk **Low** · Confirmed: *Ran* (separate state), *Read* (the jump) · CR #6

**Where:** `src/ui/chart.js:25`, `src/ui/chart.js:29`, `src/ui/chart.js:394`

**Evidence:** After wheel zoom, the inner chart group held a 2x zoom and the outer SVG held none. The buttons act on the outer SVG.

**User impact:** The chart jumps when users mix buttons, wheel and Reset.

**Fix:** Point the buttons at `_chartState.svg`.

### B16. Panel colors contradict the map
**Low** · Effort **S** · Break risk **Low** · Confirmed: *Read* · CR #48

**Where:** `src/style.css:629-633`, `src/ui/browseMap.js:83-94`

**Evidence:** "Much above normal" is blue on the map and dark red in the statistics panel.

**User impact:** A high-flow gage can look like a low-flow one.

**Fix:** Use one shared palette.

---

## C. Architecture and tech debt

### C1. API access is spread across layers and duplicated
**Medium** · Effort **M** · Break risk **Medium** · Confirmed: *Read*

**Where:** `src/ui/browseMapConditions.js:60-140`, `src/api/usgs.js:18-20`, `src/ui/browseMapPopup.js:77-85`

**Evidence:** The map UI module builds its own USGS URLs. Statistics are parsed twice with **different rules**: `src/utils/parse.js:108` requires P25 and P75, while `src/ui/browseMapConditions.js:119` requires P10 and P25. `parseRdbPercentiles` also repeats the splitting already in `parseRdbRows`.

**User impact:** The same gage can be ranked differently on the map and in the panel. The API migration touches more files than it should.

**Fix:** Move all requests and parsing into `src/api/` as the first step of A1.

### C2. Large modules with shared mutable state
**Low** · Effort **L** · Break risk **High** · Confirmed: *Read*

**Where:** `src/ui/browseMap.js` (961 lines, more than 20 module variables), `src/main.js` (646 lines)

**Evidence:** Form fields double as application state, which causes B3 and B4. Band and statistics drawing is duplicated at `src/ui/chart.js:280-319` and `:433-467`.

**User impact:** Indirect: changes are more likely to introduce bugs.

**Fix:** After tests exist, hold selection in one state object and share the drawing helpers. Do not combine this with the migration.

### C3. Dead code and unused files
**Low** · Effort **S** · Break risk **Low** · Confirmed: *Read*

| Item | Where |
|---|---|
| Six unused imports: `formatRelativeTime`, `getParamLabel`, `USGS_MISSING`, `parseRdbRows`, `classifyCondition`, `CONDITION_DISPLAY` | `src/ui/browseMap.js:7-11` |
| Unused imports `openWatchlistDrawer` and `getActiveList` | `src/main.js:15`, `src/ui/watchlistDrawer.js:4` |
| Inset-marker branch; the only caller passes `null` | `src/ui/browseMap.js:880-894` |
| "Additional Available Parameters" panel; the request asks for one parameter, which the panel then skips | `src/ui/stats.js:214`, `index.html:145` |
| Original 398 KB single-file app, not deployed | `usgs-streamflow-dashboard.html` |

**User impact:** None directly, apart from a feature that never appears.

**Fix:** Remove the code, and either finish or delete the panel. Git history keeps the old HTML file. A linter would catch the imports; the project has none.

### C4. Versions and docs disagree
**Low** · Effort **S** · Break risk **None** · Confirmed: *Read*

**Evidence:**
- `package.json:3` says 0.20.0; `README.md:7` says 0.37.
- The file tree in `DEVELOPMENT.md` omits several modules and most tests.
- The workflow example in `DEPLOYMENT.md` uses Node 20; the real one uses Node 22.
- `DEPLOYMENT.md` says a missing external service leaves the rest working. That is not true for USGS.
- The public repo has no license file.

**User impact:** Maintainers can be misled, and others have no stated right to reuse the code.

**Fix:** Use `package.json` as the version source, refresh the docs and choose a license.

### C5. Phone layout and keyboard access
**Medium** · Effort **S** · Break risk **Low** · Confirmed: *Read* (drawer); the phone layout is a suspicion, see S1 · CR #64

**Where:** `src/style.css:1523-1537`

**Evidence:** `.watchlist-drawer` sets `display: flex`, which overrides `hidden`, and there is no `[hidden]` rule for it.

**User impact:** Keyboard and screen-reader users can move focus into an invisible drawer.

**Fix:** Add `.watchlist-drawer[hidden] { display: none; }`, then check the opening animation.

---

## D. Dependencies

### D1. Nine vulnerable development packages, none shipped to users
**Medium** · Effort **S** (step 1), **M** (step 2) · Break risk **Low**, then **Medium** · Confirmed: *Ran*

**Where:** `package-lock.json`

**Evidence:** `npm audit` reports 9 packages: **3 critical** (`vite`, `vitest`, `tinypool`), **5 high** (`undici`, `postcss`, `nanoid`, `parse5`, `source-map-js`) and **1 moderate** (`@vitest/mocker`). `npm audit --omit=dev` reports **0**.

**User impact:** None for site visitors. The risk is to the developer's computer, mainly while the dev server is running, and to the build.

**Fix, tested in a scratch copy:**
1. `npm audit fix` clears 6 of the 9 without changing `package.json`. All 182 tests and the build still passed.
2. The other 3 need Vitest 5.1.2, a major upgrade I did not test.

Until then, do not run the dev server with `--host`.

| Package | Installed | Latest within range | Latest |
|---|---|---|---|
| d3 | 7.9.0 | 7.9.2 | 7.9.2 |
| jsdom | 29.0.1 | 29.1.1 | 31.3.0 |
| vite | 6.4.1 | 6.4.6 | 8.4.6 |
| vitest | 3.2.4 | 3.2.7 | 5.1.2 |

### D2. Deployment uses outdated GitHub Actions
**Medium** · Effort **S** · Break risk **Low** · Confirmed: *Live*

**Where:** `.github/workflows/deploy.yml:21, 22, 29, 41`

**Evidence:** The latest successful run warns that `checkout@v4`, `setup-node@v4`, `upload-artifact@v4` and `deploy-pages@v4` target Node 20 and are "being forced to run on Node.js 24". GitHub [deprecated Node 20](https://blog.github.com/changelog/2025-09-19-deprecation-of-node-20-on-github-actions-runners/) and scheduled its removal for September 23, 2026.

**User impact:** None today; deployments succeed. A later runner change could block an urgent release.

**Fix:** Move to current releases: checkout 7.0.1, setup-node 7.2.0, upload-pages-artifact 5.0.1, deploy-pages 5.0.1. Pinning to commit hashes is safer than tags. Read the release notes and try it with a manual run.

---

## T. Tests

### T1. The code users interact with has almost no tests
**High** · Effort **L** · Break risk **None** · Confirmed: *Ran*

**Evidence:** All 182 tests in 8 files pass, but line coverage is **22%**.

| Area | Line coverage |
|---|---|
| `src/utils/` | 98% |
| `src/api/watchlist.js`, `src/api/storage.js` | 99%, 100% |
| `src/api/usgs.js` | 61% |
| `src/ui/watchlistDrawer.js` | 54% |
| `src/ui/stats.js` | 33% |
| `main.js`, `chart.js`, `controls.js`, `series.js`, `map.js` and all three browse-map modules | **0%** |

**Important paths with no coverage:**
1. Loading data: success, partial failure, timeout, cancellation and rate limiting
2. Parameter detection and restoring settings at startup
3. Map conditions, including failed requests
4. Percentiles arriving after the chart; zoom; tooltip
5. Keeping the map and sidebar in sync
6. CSV and JSON export
7. `fetchPercentileStats`, `fetchAvailableParameters` and `fetchSiteTimeSeries`

There is also no browser test or check against the live API. Bugs B1 to B10 all passed CI.

**User impact:** Regressions reach users, and the migration would have no safety net.

**Fix:** Before migrating, record sample responses from both APIs and test paths 1 to 4. Add one browser smoke test to the workflow.

---

## O. Operations

### O1. Nobody is told when the live site breaks
**High** · Effort **M** · Break risk **Low** · Confirmed: *Read*

**Where:** whole of `src/`; the only logging is `src/ui/browseMap.js:466` and `src/ui/controls.js:228`

**Evidence:** There is no error reporting, uptime check or global error handler. Many failures are discarded without a message. The app also ships without notice of the USGS shutdown.

**User impact:** Failures last until someone reports them.

**Fix:** Start with a scheduled GitHub Actions job that checks the site and each USGS endpoint and fails if they are wrong or slow. Browser error reporting is optional and needs a privacy decision.

### O2. Watchlists have no backup and can be lost
**Medium** · Effort **M** · Break risk **Low** · Confirmed: *Read*

**Where:** `src/api/watchlist.js:71-75`, `src/api/watchlist.js:83-89`

**Evidence:** Watchlists exist only in the browser's localStorage, with no export. Save failures are ignored. If the data cannot be read or has another version, the app treats it as empty, and the next save **overwrites** the original.

**User impact:** Clearing site data, switching browser or moving the site to another domain loses every list.

**Fix:** Add JSON export and import, tell the user when saving fails, and copy unreadable data to a backup key before replacing it. Do this before any hosting change made for A1.

### O3. Production has few release safeguards
**Medium** · Effort **S** · Break risk **Low** · Confirmed: *Live*

**Where:** `.github/workflows/deploy.yml:3-6`

**Evidence:** Every push to `main` deploys. `main` has no branch protection, tests do not run on pull requests, and there is no written rollback procedure. Dependabot security updates and secret scanning are off.

**User impact:** A mistake goes live in under a minute, and recovery is improvised.

**Fix:** Run tests on pull requests, protect `main`, turn on Dependabot and secret scanning, and document rollback as "revert the commit and push".

### O4. Third-party services have no fallback
**Low** · Effort **M** · Break risk **Medium** · Confirmed: *Read*, *Live*

**Where:** `src/ui/map.js:22-47`, `src/ui/browseMap.js:234`, `src/ui/browseMapPopup.js:77-85`, `index.html:9`

**Evidence:** Maps need jsDelivr. Tiles and place search use volunteer-run OpenStreetMap servers with no uptime guarantee. Their search service allows at most 1 request per second across **all** of an app's users and requires results to be cached; this app does not cache them.

**User impact:** Maps or search could be blocked without notice if usage grows. Google Fonts also receives visitors' IP addresses.

**Fix:** Bundle Leaflet through npm, cache searches, and choose a paid or self-hosted provider if traffic grows.

---

# Part 2: Suspicions, not confirmed

| ID | Suspicion | Why unconfirmed | How to check |
|---|---|---|---|
| S1 | Phones: the sidebar pushes the map and Load Data off screen (`src/style.css:141-150`; CR #20). **High if true.** | Follows from the CSS; not viewed on a phone | Open the live site at 375 px wide |
| S2 | Percentiles may fail from January 11, not January 25. Requests took about 4.4 s with a 2 s delay, so the delay may apply more than once. | Cannot be tested ahead of time | Time requests on January 11 |
| S3 | At sites with several historical series, percentiles may come from the wrong sensor (`src/utils/parse.js:114`, `src/ui/browseMapConditions.js:120`; CR #42) | The code overwrites by date, but I did not find an affected site | Query water-temperature statistics at a multi-sensor site |
| S4 | On February 29 most gages may lose their ranking (`src/utils/stats.js:63`; CR #43) | The logic supports it; not run with real data. Next occurs in 2028. | Test with a site's February 29 row |
| S5 | Loading a large state may trigger rate limiting: one request per 10 gages, all at once (`src/ui/browseMapConditions.js:132`) | I did not send heavy traffic to USGS | Watch the network panel while loading California |
| S6 | Choosing a distant large state may show 0 gages (`src/ui/browseMap.js:198-205`; CR #18) | Depends on Leaflet's timing | Go from a Florida city to Texas |

The CR findings not cited anywhere in this report were not individually verified. Treat them as open suspicions.

---

# Part 3: What was not checked

- **Real browsers and devices.** I did not view the live site in a browser. The bug reproductions used a simulated browser with the map module replaced by a stub, so map behavior was checked only by reading.
- **Accessibility and performance.** Only the drawer issue was noted. There was no full audit, screen-reader test or load test.
- **The replacement API in full.** I made a few successful calls. I did not test `monitoring-locations` or `time-series-metadata`, compare values between old and new, or find the limit for requests without a key.
- **Major upgrades.** Vite 8, Vitest 5, jsdom 31 and the new GitHub Actions versions were not tried. I did not check how long Vite 6 will get security fixes.
- **Full secret history.** I searched current files for credential patterns and file names across git history, not the contents of every old commit. The old single-file HTML app was not reviewed.
- **Account settings.** GitHub account security and who has access were not reviewed.
- **Real usage.** There are no analytics, so user impact is judged from the code, not from numbers of affected people.

## Sources

- [USGS: WaterServices degradation and shutdown schedule](https://waterdata.usgs.gov/blog/wdfn-waterservices-degradation)
- [USGS: WaterServices decommissioning](https://waterdata.usgs.gov/blog/api-waterservices-decom/)
- [USGS: migration guide](https://api.waterdata.usgs.gov/docs/ogcapi/migration/)
- [USGS: API keys and rate limits](https://api.waterdata.usgs.gov/docs/ogcapi/keys/)
- [USGS: statistics API](https://api.waterdata.usgs.gov/statistics/v0/docs)
- [GitHub: Node 20 deprecation on Actions runners](https://blog.github.com/changelog/2025-09-19-deprecation-of-node-20-on-github-actions-runners/)
- [OpenStreetMap: tile policy](https://operations.osmfoundation.org/policies/tiles/)
- [OpenStreetMap: Nominatim policy](https://operations.osmfoundation.org/policies/nominatim/)
