# Audit findings and remediation plan

- **Date:** 2026-12-28
- **Code reviewed:** `src/` as of `827ea73` on `review-full-audit` (unchanged since `3e6f10c`)
- **Status (2027-01-02):** all four batches are done and live. So is the backlog. What remains is a short list of follow-ups. **To resume, see [Next steps](#next-steps).**

This document merges three reports into one deduplicated list, ordered by risk to users:

| Prefix | Source |
|---|---|
| CR | `CODE-REVIEW-FINDINGS.md` (64 findings) |
| A, B, C, D, T, O | `AUDIT-REPORT.md` (29 findings) |
| S | `AUDIT-REPORT.md`, Part 2 (6 suspicions) |
| F1 | Claude Security scan, `CLAUDE-SECURITY-20261229-004434/` (1 finding; the folder is not tracked in git) |

## Summary

*Written before the work began. For the current state, see [Next steps](#next-steps).*

- **Most urgent:** USGS shuts down the service behind all of the app's data on February 22, 2027. From January 25, a 30-second delay per request matches the app's own timeout, so charts should stop loading.
- **Next:** several bugs show wrong data without any warning, and others block main tasks.
- **Plan:** four batches, then a backlog. The migration must be live before January 25.
- **Tests:** all 182 existing tests pass, but none of them caught the bugs below.

### How findings were checked

| Label | Meaning |
|---|---|
| Ran | Reproduced on 2026-12-28. App bugs used the built app in headless Chrome with fake USGS responses; item 39 used `npm audit`. |
| Live | Checked against the real USGS service |
| Read | Confirmed by reading the code |
| Report | Taken from the source report and not rechecked |

---

## Next steps

As of 2027-01-02. Batches 1 to 4 went live with pull request #1, and a fix for long USGS queries with #2. The daily run then made the map files for all 52 areas, and the site check passed. The backlog followed with #4 to #7 (version 0.38.0), and Vite 8 and other package updates with #8 to #13. The live site was checked after the last one.

Since then:

- **Lost map file (#15):** the first scheduled site check, on 2026-12-30, found that South Dakota's daily map file was missing. One failed download during the deployment of #8 had removed it. Downloads are now retried, and a deployment stops rather than lose a file. A manual run restored the file, and every scheduled check since has passed (four by 2027-01-01).
- **Home button (#16):** a button on the map returns to the full view. It was not part of the audit.

**Owner:**

| | Action | When |
|---|---|---|
| [x] | Update any scripts that read the CSV `datetime` column; it is now `datetime_utc`. Since 2026-12-30 files also start with a byte order mark (read them as `utf-8-sig`). None were found on the owner's Mac; Box and other computers were not searched. | Searched 2026-12-31 |
| [ ] | Decide which other personal scripts that call `waterservices.usgs.gov` are still in use, and move those to the new API | Before January 25 |
| [ ] | Make sure GitHub emails you about failed Actions runs (personal notification settings). Without this, the site check can fail unnoticed. To test: was there an email about the failed check on 2026-12-30 at 21:42 UTC? | Now |
| [x] | Send USGS a follow-up about the early 429 errors, and ask whether one key may serve a public app through a proxy (sent 2026-12-30; text in `usgs-rate-limit-email-followup.txt`, a local file, not in git) | Done |
| [ ] | Look for a reply from USGS, and add a proxy only if a condition in [Rate limits and API key](#rate-limits-and-api-key) is met | About January 11 |
| [x] | Decide whether the rules for `main` should apply to you too. They do. | Done 2026-12-31 |
| [x] | Confirm the deletion of the additional parameters panel, and choose a license (MIT) | Done 2026-12-30 |

**Claude, next session:**

| | Action | When |
|---|---|---|
| [x] | Check that the site check has also run on its schedule. Both scheduled workflows run every day, 6 to 8 hours late. To look: `gh run list --event schedule`. | Done 2026-12-31 |
| [x] | Work through the [backlog](#backlog) | Done 2026-12-30 |
| [ ] | Check major versions proposed by Dependabot before they are merged: compare the built site with the live one, because the tests only use current Chrome. Leaflet and leaflet.markercluster 2 are held back; they need changes in `src/ui/leaflet.js`. | Monthly |
| [ ] | Delete `scripts/compare-old-new.mjs` | After 2027-02-22, when the old service is gone |

---

## Critical and high

*All of these are fixed and live. The texts describe the app as it was on 2026-12-28.*

### 1. All data comes from a USGS service that is shutting down
**Critical** · Sources: A1 · Check: Live, Read · Batch 3

**Where:** `src/api/usgs.js`, `src/ui/browseMapConditions.js:62, 75, 134`, `src/constants.js` (`FETCH_TIMEOUT_MS`)

**Problem:** Every water-data request goes to `waterservices.usgs.gov`. [USGS schedule](https://waterdata.usgs.gov/blog/wdfn-waterservices-degradation):

| Date | USGS action | Expected effect |
|---|---|---|
| Nov 16, 2026 | 2 s delay per request | Already in effect |
| Jan 11, 2027 | 10 s delay | Everything is slow; percentiles may hit their 15 s limit |
| **Jan 25** | **30 s delay** | **Charts exceed the 30 s limit** |
| Jan 27 | Redirect for about 24 hours | No data |
| Feb 1 | 60 s delay | Charts still fail |
| Feb 15 | Redirect for about 48 hours | No data |
| **Feb 22** | **Decommissioned** | **No data** |

USGS says delays may be adjusted, but does not expect to move the February 22 date.

**Fix:** Move all requests into `src/api/`, then migrate to the new USGS APIs. See [Batch 3](#batch-3-usgs-migration).

### 2. Panning the map changes the selected gage
**High** · Sources: CR1, B3 · Check: Ran · Batch 1

**Where:** `src/ui/controls.js:64-106`

**Problem:** Each pan rebuilds the "Visible in map" list. The header option is disabled, so the browser selects the first gage. Load Data can then load a gage the user did not choose.

**Fix:** Add a selectable empty option, select it by default, and restore the previous selection if that gage is still listed. Decide what to do when it has moved out of view; keeping it in the list is safest.

### 3. A new gage can be rated against the previous gage's history
**High** · Sources: CR30, B13 (part) · Check: Ran · Batch 1

**Where:** `src/main.js:333, 369-380`

**Problem:** `currentData` is not cleared when a load starts. If the previous gage's percentiles arrive during the next load, they are accepted and used to rate the new gage until its own arrive. If the new load fails, the old statistics appear beside the error. The reports described only the second case.

**Fix:** Clear `currentData` and the cached chart state when a load starts. Give each load a number and ignore percentile results from older loads.

### 4. Missing readings are drawn as real data
**High** · Sources: CR16, CR17, B6 · Check: Read · Batch 1

**Where:** `src/utils/parse.js:44-50`, `src/ui/chart.js:72-95, 541-544`, `src/ui/stats.js:178-193`

**Problem:** Missing readings (`-999999`) are removed, so the line runs straight across an outage. Ice, equipment and backwater codes on those readings are lost too. The seasonal code `Ssn` is not recognized.

**Fix:** Keep missing readings as nulls and use `.defined()` on the line and area. Collect quality codes before filtering, and add `Ssn`. Exclude nulls from scales, statistics, trend, tooltip and both exports.

### 5. Percentile bands do not follow zoom, and the tooltip omits the condition
**High** · Sources: CR4, CR5, B2 · Check: Ran · Batch 1

**Where:** `src/ui/chart.js:140, 386, 392, 549`

**Problem:** Both handlers keep the percentile data from the first render, when it is still null. After zooming, the "normal" range covers the wrong dates.

**Fix:** Read percentile data from `_chartState` inside both handlers.

### 6. Leaving the site number box resets the parameter
**High** · Sources: CR12 · Check: Ran · Batch 1

**Where:** `src/ui/controls.js:279-281`

**Problem:** Parameter detection runs every time the box loses focus, even if the number is unchanged. Gage Height silently becomes Streamflow. Typing a number and clicking Load Data reports "Please select a parameter".

**Fix:** Skip detection when the site is unchanged, keep the current parameter if it is still available, and make Load Data wait for detection.

### 7. Comparison charts fail or mislead
**High** · Sources: CR11, CR13, CR14, CR15, B9 · Check: Ran (first two), Read (last two) · Batch 1

| Problem | Where | Fix |
|---|---|---|
| One comparison with no data removes the whole chart | `src/main.js:217-231` | Treat it as a partial failure; stop only if the primary fails |
| A blank row blocks loading, because the cleanup click only triggers the "Remove?" prompt | `src/ui/series.js:36` | Call `removeComparisonSeriesRow` directly and save settings |
| If the primary fails, the title pairs its parameter with another site's data. A warning is shown, but the title is still wrong. | `src/main.js:276, 304-306` | Take the title, site panel and method lookup from the data that loaded |
| With mixed units, every comparison uses the right axis | `src/ui/chart.js:61-64` | Choose the axis by unit; limit charts to two units |

### 8. On phones, Load Data and the map are off screen
**High** · Sources: CR20, S1 · Check: Ran · Batch 2

**Where:** `src/style.css:141-165`

**Problem:** At 375×667 the sidebar is 902 px tall. Load Data starts at 857 px, the map at 902 px, and the page does not scroll. Collapsing the sidebar is the only way to reach the map.

**Fix:** Cap the sidebar height on narrow screens so its contents scroll, or start it collapsed. Check at 375×667 and in landscape.

### 9. A gage from "Visible in map" loads only once
**High** · Sources: CR2, CR28, B4 · Check: Ran · Batch 2

**Where:** `src/main.js:44-52, 332`

**Problem:** Loading clears the only place the selection was stored, so the next Load Data fails with "Please select a stream gage". Gages picked from either list are saved with an empty site number and are lost on refresh.

**Fix:** Copy the resolved site number into `#siteNumber` before clearing the list, and save that value.

### 10. Choosing a state can do nothing
**High** · Sources: CR10, CR18, B5, S6 · Check: Ran · Batch 2

**Where:** `src/ui/controls.js:131`, `src/ui/browseMap.js:198-205, 500-504`

**Problem:** Once the map lists visible gages, choosing a state in the sidebar makes no request. Separately, a jump from Florida to Texas showed "0 gages in Texas" at 1280×600 and 1024×560, but worked at 1280×800.

**Fix:** Leave viewport mode when the user explicitly picks a state. Set the state filter before moving the map, in both the dropdown and outline paths.

### 11. The app picks discontinued parameters
**High** · Sources: CR3, B7 · Check: Live · Batch 2

**Where:** `src/api/usgs.js` (`fetchAvailableParameters`), `src/ui/controls.js:202-221`

**Problem:** The app ignores `end_date`. At site 03086500, streamflow ended in 1993 while gage height is current, so the app picks streamflow and shows "No data".

**Fix:** Read `end_date`, use the latest date for each parameter, and prefer active ones. Label or list ended parameters last, because their history is still useful.

### 12. Parameter detection can block the app
**High** · Sources: CR26, CR31, CR33, B10 (part) · Check: Read, Live (404) · Batch 2

**Where:** `src/main.js:499-508, 628`, `src/api/usgs.js` (`fetchAvailableParameters`), `src/ui/controls.js:224-239`

| Problem | Fix |
|---|---|
| A slow request holds up the landing map; there is no timeout | Open the map without waiting; add timeouts here and in `fetchSitesForState` |
| After a failure, defaults appear 2 s later, when the load has already stopped | Apply defaults before returning; use the saved parameter if known |
| A mistyped site number returns 404 and is offered default parameters | Treat 404 as "site not found" |

### 13. Timeout, rate-limit and offline messages never appear
**High** · Sources: CR9, B1 · Check: Ran (cancelled load), Read (others) · Batch 2

**Where:** `src/main.js:211, 352, 383-400`

**Problem:** `Promise.allSettled` never rejects, so every failure becomes "All series failed to load". A cancelled load can write that error over the newer load.

**Fix:** Rethrow the first original error when nothing succeeds. Return silently if a newer load has started, and do not let the old one re-enable the button.

### 14. Extra sensors at a site are ignored
**High** · Sources: CR8, B8 · Check: Live, Read · Batch 3

**Where:** `src/utils/parse.js:39`, `src/main.js:262-271`, `src/ui/browseMapConditions.js:32`, `src/ui/stats.js:220`

**Problem:** USGS returns sensors as several `values[]` entries, but only the first is read. Site 14211400 returned four. On the day checked only the first had data, so the effect depends on the site.

**Fix:** Treat each entry as a selectable method and prefer one with data. Design this with the migration, because the new API identifies series differently.

---

## Medium

*Items with a batch number are fixed and live. See the [backlog](#backlog) for the others. The same goes for the Low table.*

| # | Problem | Where | Fix | Sources | Check | Batch |
|---|---|---|---|---|---|---|
| 15 | Times and dates are wrong or unlabelled: tooltips show the viewer's time with the gage's offset, presets use UTC dates, CSV times are unlabelled UTC, popups show EST for summer CDT | `src/ui/chart.js:20, 150`; `src/ui/controls.js:35-49`; `src/main.js:92`; `src/ui/browseMapPopup.js:24` | Show one stated time zone; build dates from local values; rename the CSV column `datetime_utc` (**affects anyone parsing the CSV**) | CR7, 21, 38, 53, B11 | Read | 3 |
| 16 | Failed map requests look like real results and are not retried; another state's success hides the error; zero or negative gage height shows "Not flowing" | `src/ui/browseMapConditions.js:67, 79, 139, 150`; `src/ui/browseMap.js:684-692` | Track failure as its own status and retry; apply "Not flowing" only to streamflow and decide how to show negative flow | CR27, 44, 59, B12 | Read | 3 |
| 17 | Damaged saved settings or watchlists stop the map from opening | `src/main.js:623, 632`; `src/api/watchlist.js` (`loadWatchlistData`) | Use `CSS.escape`; validate stored values and skip bad entries | CR45, 56, B10 | Ran | 2 |
| 18 | One failed Leaflet download breaks maps until reload | `src/ui/map.js:14-56` | Clear the cached promise on failure; show one error message | CR25, B10 | Read | 2 |
| 19 | Late responses can show the wrong state's gages, duplicate markers, another site's parameters or a broken map | `src/ui/controls.js:148, 241`; `src/ui/browseMap.js:295-303, 689` | Number each operation and ignore outdated responses | CR22, 23, 24, 29, B13 | Read | Backlog |
| 20 | Unreadable watchlists are treated as empty, then overwritten; save failures are silent; there is no export | `src/api/watchlist.js` (`loadWatchlistData`, `_saveWatchlistData`) | Copy unreadable data to a backup key; report save failures; add JSON export and import | O2 | Read | 4 |
| 21 | Panel colors for high and low flow are the reverse of the map's | `src/style.css:627-633`; `src/ui/browseMap.js:83-94` | Use one shared palette and check text contrast | CR48, B16 | Read | 1 |
| 22 | Searching with a state filter on empties the map and hides Clear filter; Clear filter leaves the state selected and does not load neighbors | `src/ui/browseMapPopup.js:93-117`; `src/ui/browseMap.js:795-801` | Clear the filter on a successful search; reset the dropdown and outline; call `_loadVisibleStates()` | CR19, 34, 35 | Read | Backlog |
| 23 | Back to Map disappears after a failed load, or returns to an old position | `src/main.js:54, 515-532`; `src/ui/browseMap.js:145-229` | Show the button whenever a position is saved; update both saved positions together | CR32, 37 | Read | Backlog |
| 24 | Zoom buttons and wheel zoom keep separate states, so the chart jumps | `src/ui/chart.js:25, 29` | Apply the buttons to `_chartState.svg` | CR6, B15 | Read | Backlog |
| 25 | Keyboard focus can enter the closed watchlist drawer | `src/style.css`, `.watchlist-drawer` | Add `.watchlist-drawer[hidden] { display: none; }`; check the opening animation | CR64, C5 | Ran | 2 |
| 26 | A failed method switch replaces the chart, but export still uses the old method; a successful one leaves the old quality notice | `src/main.js:139-155` | Parse first, commit only on success, refresh the notice | CR41 | Read | Backlog |
| 27 | Map and panel use different ranking rules: the map needs P10 and P25, the panel P25 and P75 | `src/ui/browseMapConditions.js:119`; `src/utils/parse.js:108` | Use one shared statistics parser | C1 | Read | 3 |
| 28 | Nobody is alerted when the site breaks | Whole app | Add a scheduled job that checks the site and each USGS endpoint | O1 | Read | 4 |
| 29 | Main user flows have almost no tests (22% line coverage) | `tests/` | Add tests with each batch, then one browser smoke test in CI | T1 | Report | All, 4 |
| 30 | No tests on pull requests, no branch protection, outdated Actions, no rollback steps | `.github/workflows/deploy.yml` | Test pull requests, protect `main`, update and pin Actions, turn on Dependabot and secret scanning, document rollback | O3, D2 | Read (workflow), Report | 4 |

---

## Low

| # | Problem | Where | Fix | Sources | Check | Batch |
|---|---|---|---|---|---|---|
| 31 | Chart does not resize with the window or sidebar | `src/ui/chart.js:212` | Add a `ResizeObserver`; also call the map's `invalidateSize()` | CR39 | Read | Backlog |
| 32 | Star goes stale after removing an entry, switching lists or deleting a list | `src/ui/watchlistDrawer.js` | Call `updateWatchlistStar` after each | CR40 | Read | 4 (done) |
| 33 | DC and Puerto Rico are missing from the sidebar; inset clicks do not update it | `src/constants.js`; `src/ui/browseMap.js:572, 618` | Add both areas; call `_onMapStateSelect` from the insets | CR36, 61 | Read | Backlog |
| 34 | Out-of-date map details: popup stuck on "Loading", old status text, list ignores the name filter | `src/ui/browseMap.js:662, 825, 945` | Refresh the open popup, status and list when data or filters change | CR57, 58, 60 | Read | Backlog |
| 35 | Chart polish: bands end at midnight, tooltip overflows and flickers, repeated dates on short ranges, legend overlap | `src/utils/stats.js:38-50`; `src/ui/chart.js:154, 178, 225, 337, 463, 538` | Extend bands to the end; flip the tooltip near the edge; ignore pointer events on `.stats-line`; show hours on short ranges; measure the legend | CR47, 49, 50, 51, 52 | Read | Backlog |
| 36 | CSV may garble units in Excel; the "Restored" notice lingers | `src/main.js:97, 634` | Add a byte order mark; hide the notice when detection starts | CR54, 55 | Read | Backlog |
| 37 | On February 29 most gages lose their ranking (next in 2028). Site 03159540 has 60 years for Feb 28 but 15 for Feb 29. | `src/utils/stats.js:63` | Use the February 28 count and percentiles, or scale the minimum | CR43, S4 | Live, Read | Backlog |
| 38 | Unescaped saved value reaches the page. Needs tampered storage, which other projects on the same github.io address could write. | `src/main.js:219, 250` | Wrap both calls in `escapeHtml`; accept only known parameter codes from storage | CR46, B14 | Read | 4 |
| 39 | 9 vulnerable development packages; none reach visitors | `package-lock.json` | Run `npm audit fix`, then upgrade Vitest separately. Do not use `--host` with the dev server until then. | D1, F1 | Ran | 4 |
| 40 | Maps, search and fonts rely on third parties with no fallback; searches are not cached | `src/ui/map.js:22-47`; `src/ui/browseMapPopup.js:77-85`; `index.html:9` | Bundle Leaflet, cache searches, self-host fonts | O4 | Read, Report | Backlog |
| 41 | Each site change leaks a mini-map | `src/ui/map.js:78-82` | Call `_miniMap?.remove()` first | CR63 | Read | Backlog |
| 42 | Dead code, including the "Additional Available Parameters" panel, which can never appear | `src/ui/stats.js:214`; `src/ui/browseMap.js:7-11, 880-894`; `usgs-streamflow-dashboard.html` | Remove it; finish or delete the panel; add a linter | CR62, C3 | Read | Backlog |
| 43 | Large modules with shared state, inconsistent versions and docs, no license | `src/ui/browseMap.js`, `src/main.js`, docs | Refactor only after tests exist; refresh docs; choose a license | C2, C4 | Report | Backlog |
| 44 | **Unconfirmed:** percentiles may come from the wrong sensor. The code overwrites by date, but the 3 sites checked have one series each. | `src/utils/parse.js:114`; `src/ui/browseMapConditions.js:120` | Group statistics by series during the migration | CR42, S3 | Live | 3 |

**S2 and S5:** S2 (percentiles may fail from January 11) no longer applies, because the app has left the old service. S5 (large states may trigger rate limits) was not confirmed. The daily files make it less likely.

---

## Corrections to the source reports

- **F1 suggests a version that is too low.** It names vite 6.4.2, but advisories cover everything up to 6.4.5. Use 6.4.6 or later.
- **D1 step 1 works as described.** In a scratch copy, `npm audit fix` installed vite 6.4.6, cleared 6 of the 9 packages and left `package.json` unchanged. The other 3 (`vitest`, `@vitest/mocker`, `tinypool`) need a major Vitest upgrade, which has not been tried.
- **CR30 is worse than reported.** See item 3.
- **CR12 is missing from the audit**, though it affects a main flow.
- **S1, S4 and S6 are now confirmed.** S6 depends on window size.

---

## Remediation plan

Each batch gets its own commits. Each behavior fix gets a test that fails before the fix and passes after it.

| Batch | Items | Timing |
|---|---|---|
| 1. Wrong data (**live**) | 2, 3, 4, 5, 6, 7, 21 | First |
| 2. Blocked tasks (**live**) | 8, 9, 10, 11, 12, 13, 17, 18, 25 | Before January 11 |
| 3. USGS migration (**live**) | 1, 14, 15, 16, 27, 44 | **Live before January 25** |
| 4. Safeguards (**live**) | 20, 28, 29, 30, 32, 38, 39 | Watchlist export before any change of web address |
| [Backlog](#backlog) (**done**) | 19, 22, 23, 24, 26, 31, 33–37, 40–43 | After the migration |

### Batch 1: wrong data

Mostly small fixes in `main.js`, `chart.js`, `controls.js` and `series.js` that survive the migration. Item 4 is the largest, because nulls affect scales, statistics and exports.

**Status:** done 2026-12-28. Notes for later batches:
- Missing readings still count toward the date axis, so an outage at either end of the range is visible. Item 4 said to exclude them from scales.
- Only readings USGS marks as missing create gaps. If USGS leaves out the rows entirely, the line still runs across.
- Part of item 13 is done: a cancelled load no longer writes over a newer one or re-enables the button.
- Part of item 19 is done: late parameter detection results are ignored.

**Done when:**
- Panning never changes the selected gage.
- A gage is never rated against another gage's history.
- Outages appear as gaps, with their quality notices.
- Bands stay aligned with the line at every zoom level.
- The chosen parameter survives leaving the site number box.
- Comparison titles and axes match the data shown.

### Batch 2: blocked tasks

**Status:** done 2026-12-28. Notes for later batches:
- `src/api/request.js` holds the shared time limit and error messages. `browseMapConditions.js` and the percentile request do not use it yet; move them in batch 3.
- A parameter counts as discontinued after 30 days without data (`PARAM_ACTIVE_DAYS`). It stays selectable, and a saved or watchlist choice of one is kept.
- The chart service answers an unknown site with an empty 200, not a 404. Only parameter detection can tell that a site does not exist.
- Part of item 19 is done: a late gage list no longer replaces the list for a newer state.
- Part of item 38 is done: only known parameter codes are accepted from saved settings. The two calls still need escaping.
- Damaged watchlist entries are skipped, and the next save drops them for good. The backup in item 20 should come before that.
- Items 8 and 25 were checked by hand in Chrome, not by an automated test. Cover them in the batch 4 smoke test.
- On phones the chart is still well below the station details, so users must scroll to it.

**Done when:**
- The main flow works at 375×667.
- The same gage can be loaded twice and is restored after a refresh.
- Choosing a state always loads it, including distant states in short windows.
- Timeout, 403, 404 and offline failures each show their own message.
- The map opens even if detection hangs or saved data is damaged.

### Batch 3: USGS migration

**Status:** live since 2026-12-30. On the live site, the Delaware map, a chart with statistics and a comparison of two gages were checked in Chrome with real data. Before that, the sensor buttons and the CSV were checked locally. Not checked in a browser: other states with real data.

**Going live:**
1. Decided 2026-12-29: go live without a proxy, despite the unreliable limit (next paragraph).
2. Done 2026-12-29: the owner saved the key as the `USGS_API_KEY` secret. USGS refused that one with a 403; the key saved on 2026-12-30 works.
3. Done 2026-12-30: the daily run made all 52 files in about 6 minutes, without reaching the limit of the key. Two earlier runs failed, because of the first key and of long queries (see the findings below).

**The limit without a key is unreliable.** The published limit is 1,000 requests an hour, but on 2026-12-28 USGS refused requests after roughly 125 in an hour, and later after only a few. The address of the API leads to several servers that seem to count separately: within seconds, some refused (`x-ratelimit-remaining: 0`, `retry-after` from 18 to 2,341 seconds) while others answered. The cause is not known. The owner reconsidered a proxy because of this and decided to launch without one (see [Rate limits and API key](#rate-limits-and-api-key)). The follow-up email sent to USGS on 2026-12-30 asks about it. After a 429 the app sends nothing for 5 minutes, although another server might have answered. Browsers cannot read `retry-after`.

**Requests measured in Chrome:** Delaware map, 5 without the daily file and 1 with it. One chart, 4.

**Written:**
- `src/api/waterdata.js` (paged requests, one base address in `USGS_API_BASE`), `series.js` (sensors), `percentiles.js` (the one shared parser, item 27), `conditions.js` (map; replaces `src/ui/browseMapConditions.js`), `dailyFile.js`, `cache.js` (Cache Storage), `usgs.js`, `src/utils/timezone.js`.
- `scripts/build-daily-files.js` and a daily schedule in `deploy.yml`. Each state's file holds percentiles for yesterday to 7 days ahead, and also the gage list and sensor order, to save requests. A deployment first copies the live files, so a failed state keeps its last good one. Run locally for Delaware (3 seconds) and Puerto Rico.
- The map makes one readings request per state, plus one for gages with several sensors if there is no daily file. Without the file, percentiles are fetched only for gages in view.
- Item 14: buttons switch sensors, and each sensor gets its own percentiles. Item 15: times are in the gage's zone, and the CSV column is now `datetime_utc`. Item 16: failures have their own status and are retried on the next pan or zoom; reverse flow is labelled.
- The additional parameters panel (item 42) is deleted, because its input no longer exists. The choices for items 15 and 42 follow the recommendations under "Decisions needed". The owner confirmed the one for item 42 on 2026-12-30.

**Differs from the plan below:** the map uses `continuous` with `state_code`, not `latest-continuous`, because the trend needs two readings.

**Findings about the new API:**
- A query longer than 2,048 characters gets a 403. 15-digit site numbers made Florida's percentile requests too long, which stopped the daily run there on 2026-12-30. Batches are now sized by length (`chunkIds`), and only a 429 ends the run early. An invalid key also gives a 403.
- Item 44 is real, but the cause is not sensors: about half of 300 sampled gages also have percentiles of the daily minimum and maximum, in no fixed order. Only those with `parent_statistic_id` `00003` (mean) may be used.
- Sensor names are available (`web_description`), and a daily mean names its sensor (`parent_time_series_id`).
- A comma-separated `site_type_code` silently returns nothing; use a CQL `IN` filter. Statistics need `normal_type=DOY`, and a date range across the new year returns nothing. `continuous` allows 1,100 days per request.
- `state_code` is not unique: Saskatchewan is also 10, so gage lists ask for `country_code=US`.
- On the day clocks change, the old service returns the hour before the one asked for. The new one does not.
- On the evening of 2026-12-28, readings, percentiles and records of Delaware's gages matched the old service, apart from rounding and small updates.

**Compared with the old service:** at the 10 sites with data, every reading of the main sensor matched. At 5 sites, percentiles were mostly within rounding. At 14211400, 217 days include one more year of data; its largest difference (91%, P75 on 05-17) was not traced individually.

**Plan as first written:**

1. **Follow the rate limit decision** in [Rate limits and API key](#rate-limits-and-api-key).
2. **Move all requests and parsing into `src/api/`**, with no change in behavior. This also fixes item 27. Keep the API base address in one setting, so a proxy could be added later.
3. **Record sample responses** from both services and write tests against them.
4. **Replace each endpoint:**

   | Today | Replacement |
   |---|---|
   | `/iv` for charts | `continuous` (maximum 3 years per query) |
   | `/iv` for map conditions | `latest-continuous` |
   | `/site` for gage lists | `monitoring-locations` |
   | `/site` for parameters | `time-series-metadata` |
   | `/stat` | Daily percentile file, falling back to the Statistics API (`/statistics/v0`, labelled beta) |

5. **Compare old and new values** for a sample of sites while the old service still works.
6. **Add a user notice** if the migration will not be live by January 25.

**Known differences, from the audit:**
- Times arrive in UTC without the site's offset, which affects item 15.
- Missing values are `null`, not `-999999`. The null handling from item 4 should carry over.
- Method descriptions are not currently available, which affects item 14.
- `latest-continuous` returns one reading, but the map's trend arrow needs two.

**Done when:** the app makes no requests to `waterservices.usgs.gov`, and charts, gage lists, parameters, map conditions and percentiles all work on the new APIs.

### Rate limits and API key

**Decision (2026-12-28):** visitors' browsers call USGS directly without a key. A daily GitHub Actions job uses a private key to prepare the percentiles, the heaviest requests. All of it is built (see the batch 3 status).

**Proxy decision (2026-12-29, confirmed by the owner):** launch without a proxy. Add one only if needed, and only as a fallback: the app keeps calling USGS directly and uses the proxy after a 429.

**Why:** without a key, USGS counts requests per IP address, so each visitor has their own allowance. With a key, it counts per key, so a key behind a proxy would share 1,000 requests an hour among all visitors.

| Option | Outcome |
|---|---|
| No key, no proxy, no daily job | Simplest, but percentiles could use up the unpublished limit. This is the fallback when the daily file is missing. |
| Key in the page | Ruled out: anyone can copy it, all visitors share it, and USGS says not to share keys |
| Visitor enters their own key | Possible later backup |
| Proxy with a key | Only as a fallback, if needed: it is a service to run and secure, and only helps if it reuses responses |
| **Daily job with a key** | **Chosen** |

**Add the fallback proxy if** USGS says the limit without a key is below about 100 requests an hour (a rough cutoff), visitors regularly get 429 errors, or USGS starts requiring keys. In that last case, all requests would have to go through it.

**What a proxy would need:** a host such as Cloudflare Workers (free up to 100,000 requests a day, then from $5 a month), probably an owned domain, a second USGS key, a list of allowed requests, a limit per visitor, and a small change in `src/api/request.js` and `src/api/waterdata.js`. `USGS_API_BASE` alone would send every request through it. All visitors would share about 1,000 requests an hour, or roughly 250 new charts. It might not stop the early 429 errors, because their cause is unknown and requests with a key have not been tested.

**To build:**
1. A script that gets percentiles for all gages in batches of 50 and writes one static file per state. Include several days ahead, so a late or failed run does little harm.
2. A scheduled workflow that runs it with the key from a GitHub Actions secret and publishes the files with the site. It must not replace good files with empty or partial ones. How the files are published is still to be designed.
3. In the app: read the state's file; if it is missing or out of date, ask the Statistics API without a key, only for the gages in view.
4. In the app: save responses in the browser, and pause requests after a 429. `src/api/request.js` already recognizes 429; `browseMapConditions.js` does not use it yet.

GitHub limits: scheduled workflows run only from the default branch, can run late, and are turned off after 60 days without repository activity. The item 28 check should also alert when the percentile files are old.

**What USGS documents:**
- Limits are [per IP address per hour](https://water.code-pages.usgs.gov/dataRetrieval/articles/read_waterdata_functions.html), and a key allows [1,000 requests an hour](https://water.code-pages.usgs.gov/dataRetrieval/articles/Status.html). Going over [returns a 429](https://api.waterdata.usgs.gov/docs/ogcapi/keys/).
- Not published: the limit without a key, and whether the Statistics API has the same one.

**Tested 2026-12-28 without a key** (`https://api.waterdata.usgs.gov`):

| Request | Result |
|---|---|
| `/ogcapi/v1/collections/latest-continuous/items` for discharge, `bbox` around Texas | 1,123 results in 1.6 s. The box includes gages outside Texas. |
| Same endpoint, comma-separated `monitoring_location_id` | Works with 100 IDs |
| `/ogcapi/v1/collections/monitoring-locations/items`, Delaware streams | 263 results in 1.2 s, including gages that may be inactive |
| `/statistics/v0/observationNormals`, 50 gages (`monitoring_location_id` repeated for each), one day (`start_date` and `end_date` as `MM-DD`), `computation_type=percentile` | 2 s |
| Same, 100 gages | 403, probably because the address was too long |
| Same, whole state (`state_code=US:10`) | 64 s for Delaware |

- `latest-continuous` can include old readings (one was from 2019), so check the time.
- All three endpoints allow calls from other websites. No rate limit headers were returned, even with `DEMO_KEY`.
- Estimated load: a Texas map view needs about 25 requests now and 2 or 3 with the daily file.

**Needed from the repository owner:**
- [x] Get a free key at <https://api.waterdata.usgs.gov/signup/> and save it as a repository secret (suggested name: `USGS_API_KEY`). Do not paste it into a chat or commit it.
- [x] (Sent by 2026-12-29 with two questions; a follow-up about early 429 errors and a proxy was sent 2026-12-30) Send the email in `usgs-rate-limit-email.txt` (local file, not in git). The work does not need to wait for the reply.

### Batch 4: safeguards

**Status:** all steps are done, and live since 2026-12-30. The tests, the daily run and the site check have each passed on GitHub.

- Step 1: `npm audit` now reports nothing. Vitest went from 3 to 5 without changes to the tests.
- Step 2: both calls are escaped.
- Step 3: export, import, a copy of damaged data (up to 5, in `usgs_watchlist_backup`), and messages for failed saves. If the copy cannot be stored, the damaged data is not replaced. Import only adds.
- Step 4: `test.yml` runs the unit and browser tests on pull requests and before each deployment. All Actions are on their latest version and pinned. The browser test covers items 8 and 25 (it fails when either fix is removed) and comparison charts. Rollback steps are in `DEPLOYMENT.md`.
- Step 5: `monitor.yml` runs twice a day. Everything passed on 2026-12-30. It warns 10 days before GitHub would turn the schedules off, because after that it could not run itself.
- Step 6: `main` needs a pull request and a passing `test` check (no reviewer), and refuses force pushes and deletion. Admins can bypass this. Dependabot alerts and security updates, secret scanning and push protection are on.
- Also fixed: item 32 (stale star), because importing would have made it worse.

**From earlier batches:**
- Step 3: keep a copy of the saved watchlists before damaged entries are dropped (batch 2 notes).
- Step 4: the browser test should cover items 8 and 25, which were only checked by hand, and must not depend on live USGS requests, because of the limit. `stubUsgs` in `tests/helpers.js` and `tests/fixtures/` hold sample responses. Comparison charts have not been checked in a browser since the migration.
- Step 5: also warn when the daily map files are old (their `generated` time), and when the schedule has been turned off.

1. Run `npm audit fix`, then try the Vitest upgrade separately.
2. Escape the saved parameter name (item 38).
3. Add watchlist backup, export and import.
4. Run tests on pull requests, update the Actions and add a browser smoke test.
5. Add the scheduled site and API check.
6. Change the GitHub settings: branch protection (require the `test` check), Dependabot and secret scanning. Approved by the owner.

### Backlog

**Part 1 (map and sidebar):** live since 2026-12-30 (pull request #4). It covers 19, 22, 23, 33, 34, 36, 41 and the daily run that hid its failure. Item 26 needed no work. The CSV files now start with a byte order mark, which some scripts may need to allow for.

**Part 2 (chart):** live since 2026-12-30 (pull request #6). It covers 24, 31, 35 and 37. A live request confirmed item 37's example: site 03159540 has 60 years for February 28 and 15 for February 29.

**Part 3 (housekeeping):** live since 2026-12-30 as version 0.38.0 (pull request #7). It covers 40, 42, 43 and Dependabot updates. The large modules were left as they are: splitting them is a high risk for little gain.

The Medium and Low tables describe each item; their line numbers are from before batches 1 to 4.

| Items | Status |
|---|---|
| 19, 22, 23, 33, 34, 36, 41 | Done in part 1 |
| 26 | Closed: confirmed fixed by batch 3, with tests |
| 24, 31, 35, 37 | Done in part 2 |
| 40, 42, 43 | Done in part 3 |

New since the audit:
- **Updates for pinned Actions.** Done in part 3: `.github/dependabot.yml` asks for monthly updates of the Actions and the npm packages.
- **A daily run that updates nothing still shows as successful.** Done in part 1: the run now fails when no state succeeds, after publishing what it has.

---

## Decisions needed

| Decision | Why it matters | Recommendation |
|---|---|---|
| How to handle USGS rate limits (**decided 2026-12-28, proxy confirmed 2026-12-29**) | Decides whether the app needs a server | No key for live requests, plus a daily job with a key for percentiles. No proxy at launch; add one only as a fallback if needed. See [Rate limits and API key](#rate-limits-and-api-key). |
| Which time zone to show (item 15; **built as recommended**) | Affects tooltips, axis, popups and exports | The gage's local time, clearly labelled |
| Renaming the CSV time column (item 15; **built as recommended**) | Breaks scripts that read `datetime` | Rename it and note the change in the README |
| Finish or delete the additional parameters panel (item 42; **deleted, confirmed 2026-12-30**) | It has never been able to appear | Delete it unless you want the feature |
| License (item 43; **MIT, decided 2026-12-30**) | Others have no stated right to reuse the code | Repository owner's choice |
