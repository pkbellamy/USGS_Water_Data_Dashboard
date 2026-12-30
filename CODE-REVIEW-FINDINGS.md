# Code Review Findings

- **Scope:** `src/`, at commit `3e6f10c` (branch `review-full-audit`)
- **Date saved:** 2026-12-28
- **Command:** `/code-review high --include-nits --include-pre-existing --max-findings all src/`
- **Total:** 64 findings: 46 pre-existing bugs and 18 nits
- **Status (2026-12-30):** kept as the original record. Many of these are fixed and live. [The remediation plan](audit-findings-remediation-plan.md) checked them, merged them with the audit and tracks what is open; its "Sources" columns use these numbers (CR1 to CR64).

Findings are in the order the review reported them. Line numbers refer to the commit above.

## Pre-existing bugs

### 1. `src/ui/controls.js:92`

Load Data can load a gage the user never picked. Each map pan rebuilds the "Visible in map" list and drops the selection, and because the count header is `disabled`, the browser auto-selects the first real gage.

**Fix:** remember and restore the previous `siteSelect.value`, and use a selectable, explicitly selected empty placeholder.

**Failure scenario:** At zoom 6 or closer, the user picks gage M in the sidebar list (siteNumber is cleared), then nudges the map. The list is rebuilt and siteSelect.value becomes the alphabetically first gage with no change event. Load Data then fetches that gage with M's parameter.

### 2. `src/main.js:332`

After loading a gage chosen from the "Visible in map" list, the next Load Data, Retry or + Compare fails with "Please select a stream gage". `fetchData` calls `clearViewportSiteSelect()`, which wipes the only place that site was stored.

**Fix:** copy the resolved site number into `#siteNumber` before clearing the list.

**Failure scenario:** Pick a gage from the viewport list and click Load Data; the chart loads. Change the date range and click Load Data again: siteNumber and siteSelect are both empty, so validation fails and the chart is replaced by an error.

### 3. `src/ui/controls.js:221`

Clicking many gages on the map shows "No data available" although they are reporting. Detection always selects the first known parameter, usually Streamflow, without checking whether it was discontinued; the site service returns an `end_date` that `fetchAvailableParameters` ignores.

**Fix:** read `end_date` and prefer, or list first, parameters that are still active.

**Failure scenario:** Site 03086500 has streamflow that ended in 1993 and gage height that is current. Clicking its marker selects Streamflow, loads the last 7 days and shows an error. In live Ohio data, 34 of 323 active stream gages have a discontinued default like this.

### 4. `src/ui/chart.js:392`

Percentile bands stay still while the line zooms and pans, so they sit over the wrong dates. The zoom handler captures `pctBandData` at render time, when it is normally null, and `updateChartOverlays` only updates `_chartState`.

**Fix:** read `_chartState.pctBandData` inside the zoom handler.

**Failure scenario:** Load a single gage with percentile history, wait for the bands to appear, then scroll to zoom. The line and axis rescale but the bands keep their unzoomed positions until a checkbox is toggled.

### 5. `src/ui/chart.js:386`

The chart tooltip normally never shows the "above/below normal" text. `_buildTooltip` captures `currentPercentileData` at first render, when it is null, and the later update does not reach it.

**Fix:** read `_chartState.currentPercentileData` inside the mousemove handler.

**Failure scenario:** Load any gage with percentile statistics, wait for the Condition box, then hover the chart. The tooltip has no condition or normal-range line because it still holds null.

### 6. `src/ui/chart.js:25`

The +/- zoom buttons and wheel/drag/Reset keep separate zoom states, so the chart jumps. The buttons act on the outer `<svg>`, while the zoom behavior and Reset are bound to the inner `<g>`, and d3 stores the transform per element.

**Fix:** call `_zoom.scaleBy` on `_chartState.svg`.

**Failure scenario:** Click + twice (2.25x), click Reset (1x), then click + again: the chart jumps to about 3.4x. Or click + and then scroll: the chart snaps back to about 1x before zooming.

### 7. `src/ui/chart.js:150`

Tooltip times are wrong for anyone outside the gage's time zone. `_fmtDate` formats in the browser's zone, but the site's UTC offset is appended as the label.

**Fix:** format in the site's offset, or label the time with the viewer's zone.

**Failure scenario:** A viewer in California hovers a New York reading taken at 12:45 -04:00. The tooltip says "09:45 AM -04:00", three hours off.

### 8. `src/utils/parse.js:39`

Extra sensors or methods at a site are ignored, and the method switcher does not appear for them. USGS returns them as extra entries in one series' `values[]`, but the code reads only `values[0]` and looks for several `timeSeries`. The same mistake is in main.js:262, browseMapConditions.js:32 and stats.js:220.

**Fix:** treat each `values[]` entry as a method and prefer one that has data.

**Failure scenario:** Site 14211400, parameter 00010, returns four `values` entries (one unlabeled, plus Upper, Middle and Bottom sensors). Only the first is charted and no choice is offered. If the first entry is empty for the range, the user sees "No valid data points found" although other sensors have data.

### 9. `src/main.js:211`

Timeouts, cancelled loads and HTTP errors all show "All series failed to load". `Promise.allSettled` never rejects, so the AbortError, timeout, 403 and offline branches in `fetchData` cannot run.

**Fix:** rethrow the first rejection reason when nothing succeeded, and return silently if a newer fetch has started.

**Failure scenario:** A request exceeds 30 s: the user sees the generic error, not the "timed out, try a smaller range" advice. Or a watchlist entry is loaded while another load is running: the cancelled load writes an error and Retry button over the new load's spinner.

### 10. `src/ui/controls.js:131`

Choosing a state in the sidebar does nothing once the map has listed visible gages. `updateSiteSelectFromViewport` sets `_viewportMode`, and `loadSitesForState` then returns early even for a real state. Picking a state on the map hits the same check.

**Fix:** leave viewport mode when a state is explicitly chosen.

**Failure scenario:** Zoom the browse map to level 6 or more with no state filter so the gage list fills, then choose "Ohio" in the sidebar. No sites load, the map does not move, and the old viewport list stays under "Ohio".

### 11. `src/ui/series.js:36`

Blank comparison rows are not removed on Load Data, so the load fails. `pruneEmptySeriesRows` clicks the remove button once, but that button needs a second click to confirm.

**Fix:** call `removeComparisonSeriesRow` directly.

**Failure scenario:** Click + Add Series, leave the site blank and click Load Data. The row's button changes to "Remove?" and the chart shows "Series 2: please enter a site number". It works only if Load Data is clicked again within 3 seconds.

### 12. `src/ui/controls.js:279`

Leaving the site number field always re-runs parameter detection, which empties the parameter list and then selects the first parameter. This happens even when the number has not changed.

**Fix:** skip detection if the site is unchanged, keep the current parameter if still available, and have Load Data wait for detection.

**Failure scenario:** Type a site number and click Load Data straight away: blur blanks the parameter list first, so the click reports "Please select a parameter". Or with Gage Height selected, click into and out of the field: the parameter silently changes to Streamflow.

### 13. `src/main.js:304`

If the primary series fails but a comparison loads, the chart title names the wrong parameter. `_renderLoadedData` pairs the primary's `parameterCode` with whichever series came first in the survivors.

**Fix:** use `currentData[0].parameterCode` for the title, site info and method lookup, or treat a primary failure as fatal.

**Failure scenario:** The primary is site A streamflow (HTTP 500) and the comparison is site B water temperature. The chart plots B's temperature under the title "Streamflow — Site B", and the station panel stays hidden.

### 14. `src/ui/chart.js:64`

A comparison series with the same unit as the primary can be drawn on the wrong axis. When any comparison has a different unit, every comparison goes to the right axis, which is labelled with only one of them.

**Fix:** pick the axis by unit, and limit or split charts with three or more units.

**Failure scenario:** Primary streamflow at A, with streamflow at B and gage height at C as comparisons. B (ft³/s) is plotted on the right axis labelled "Gage Height (ft)", so A and B look incomparable and C is flattened.

### 15. `src/main.js:222`

One comparison series with no data wipes out the whole chart. `_parseFetchResults` returns null on the first empty or unparseable result, while an HTTP failure of the same series only shows a warning.

**Fix:** add empty comparison series to `failedSeries` and abort only for the primary.

**Failure scenario:** The primary has a full week of data and a comparison site does not measure that parameter. The user sees only "No data available for site ..." instead of the primary chart with a warning.

### 16. `src/ui/chart.js:75`

Missing data is drawn as if it had been measured. `parseSeriesFromResponse` drops the -999999 readings and the line generators have no gap handling, so the line and shaded area run straight across an outage.

**Fix:** keep missing readings as nulls, or detect large time gaps, and use `.defined()` on the line and area generators here and in `_zoomed`.

**Failure scenario:** A gage is ice-affected for three days of a 7-day range and reports -999999. The chart shows a smooth continuous curve through those days, with nothing to say the values are missing.

### 17. `src/ui/stats.js:180`

The ice, equipment and backwater notices are missing in the cases where they matter most. USGS puts those codes on -999999 readings, which the parser removes before `displayQualifierNotice` sees them. The seasonal code `Ssn` is also absent from `QUALIFIER_CODES`.

**Fix:** collect qualifiers from the raw values before filtering, and add `Ssn`.

**Failure scenario:** In a live Minnesota query, all 207 missing readings carried Ice, Bkw, Ssn or Eqp, and no valid reading did. A partly iced gage shows only the "Provisional" notice, and a fully iced one shows "No valid data points found" with no mention of ice.

### 18. `src/ui/browseMap.js:201`

Choosing a large, distant state can show "Showing 0 gages" and load nothing. `fitBounds` runs before `_applyStateFilter`, and for long jumps Leaflet skips the animation and fires `moveend` at once, so `_loadVisibleStates` sees no filter and stops below zoom 6. The outline click at line 502 has the same order.

**Fix:** set the filter before moving the map, or call `_loadVisibleStates()` afterwards.

**Failure scenario:** Zoom in to a Florida city at level 10 with the sidebar listing visible gages, then pick Texas in the map dropdown. Texas fits at about zoom 5, so nothing loads and the status says 0 gages until the user pans or zooms.

### 19. `src/ui/browseMapPopup.js:110`

Searching for a place while a state filter is on leads to an empty map with no visible way to clear the filter. `runSearch` overwrites the status bar, which holds the Clear filter button, and gages outside the filtered state are never loaded.

**Fix:** clear the state filter when a search succeeds, or keep the button outside the status text.

**Failure scenario:** Select Ohio, then search for "Dallas". The map moves to Dallas with no gages, the status reads "Showing: Dallas...", and the Clear filter button is gone. It returns only after typing in the name filter or picking a state again.

### 20. `src/style.css:147`

On phones the sidebar fills the screen and pushes the map and chart out of reach. Below 600px it becomes `height: auto` but keeps `flex-shrink: 0`, inside `#app`, which is 100vh tall with `overflow: hidden`.

**Fix:** cap the sidebar height on narrow screens so its content scrolls, or start it collapsed.

**Failure scenario:** Open the app on a 375x667 phone. The controls are taller than the screen, so the landing map and even the Load Data button are cut off and the page does not scroll. The user must know to collapse the sidebar.

### 21. `src/ui/controls.js:39`

Default and preset dates are a day ahead during US evenings. `valueAsDate` writes the UTC date, not the local one. The same code is in `setPresetDates` at line 47.

**Fix:** build a local YYYY-MM-DD string and assign it to `.value`.

**Failure scenario:** At 6 pm in California the user clicks 24h. The end date becomes tomorrow and the start date becomes today, so the chart covers only since local midnight, about 18 hours.

### 22. `src/ui/controls.js:241`

A cancelled parameter detection interferes with the newer one. Its `finally` block sets the shared `_detectController` to null and re-enables the inputs while the newer request is still running.

**Fix:** clean up only if `_detectController` is still this call's own controller.

**Failure scenario:** Detection for site A is superseded by B, and A's cleanup clears B's controller. A third request for C can no longer cancel B. If B answers last, C's parameter list is replaced with B's.

### 23. `src/ui/browseMap.js:303`

The map is still built if the user closes the overlay while Leaflet is loading. `openBrowseMap` does not check, after its awaits, that it is still the current open request.

**Fix:** use an open token or check `overlay.hidden` after each await, and return if stale.

**Failure scenario:** On first load the user clicks Cancel before Leaflet arrives, and a map is created in a hidden, zero-size container. The next `closeBrowseMap` saves its meaningless position to localStorage. Clicking Browse Map twice during loading instead throws "Map container is already initialized".

### 24. `src/ui/browseMap.js:689`

Reopening the map while a state is still loading adds every gage in that state twice. The in-flight request checks only that some `_map` exists, so it also adds markers to the new map.

**Fix:** capture the map instance or a generation number before the request and compare it afterwards.

**Failure scenario:** Open the map over Texas, close it and click Back to Map before the site request returns. Both callbacks add markers. The first set is orphaned: it stays gray and ignores the state and name filters.

### 25. `src/ui/map.js:15`

One failed Leaflet load disables both maps until the page is reloaded. `loadLeaflet` caches the rejected promise and returns it on every later call.

**Fix:** reset `_leafletReady` to null on failure.

**Failure scenario:** The CDN request fails or exceeds 15 s on a weak connection. The connection recovers, but Browse Map and Show mini-map keep failing immediately. Each mini-map click also adds another "Map unavailable" message.

### 26. `src/main.js:628`

A slow USGS response can keep the landing map from opening. `init` waits for `detectAvailableParameters` before calling `openBrowseMap`, and that request has no timeout. `fetchSitesForState` has none either.

**Fix:** open the map without waiting, and add timeouts to both requests.

**Failure scenario:** A returning user with a saved site opens the page while the USGS site service hangs. The map never opens, and the site field and Detect button stay disabled.

### 27. `src/ui/browseMapConditions.js:150`

Gages with a zero or negative gage height are marked "Not flowing". The `iv.value <= 0` check also covers sites that fell back to gage height (00065), which is measured from an arbitrary zero. Negative discharge from tidal reversal is mislabelled too.

**Fix:** apply the rule only to 00060, and consider treating negative discharge separately.

**Failure scenario:** A tidal gage with no discharge data reports a gage height of -0.35 ft. The map shows a gold "Not flowing" marker although the water is flowing.

### 28. `src/main.js:46`

Sites chosen from the gage dropdown are not remembered. `doSaveSettings` stores only the `#siteNumber` text, which is emptied when the dropdown is used, and `init` restores nothing without a site number.

**Fix:** save the resolved site from `_getFormState()`, and restore dates and series independently of it.

**Failure scenario:** Choose Ohio, pick a gage from the dropdown, load it, then refresh the page. The site, parameter, dates and comparison series are all gone.

### 29. `src/ui/controls.js:148`

Switching states quickly can show the wrong state's gages. `loadSitesForState` never checks that its state is still selected when the response arrives.

**Fix:** after the await, return if `stateSelect.value !== state`.

**Failure scenario:** Select California, then Delaware right away. Delaware loads first, then California's response fills the list and zooms the map to California while the dropdown says Delaware. A slow response also snaps the map back after the user has panned.

### 30. `src/main.js:333`

After a failed load, the previous site's data is still active behind the error. `fetchData` resets `currentPercentileData` but not `currentData` or the chart state.

**Fix:** clear `currentData` and the cached chart state when a load starts.

**Failure scenario:** Load site A, then load site B, which has no data. Toggling Statistical overlays shows A's statistics and legend beside B's error. A late percentile response for A does the same.

### 31. `src/main.js:507`

When parameter detection fails, picking a gage or watchlist entry does not load it. The fallback list appears 2 seconds later, after the callers have moved on: `onBrowseMapSelect` shows "Please select a parameter", `onWatchlistLoad` does nothing, and `init` loses the saved parameter.

**Fix:** apply the fallback list before returning, and use the saved parameter when one is known.

**Failure scenario:** The USGS site service returns a 503. The user clicks Load on a watchlist entry with a saved parameter: the drawer closes and nothing else happens, even though the data service may be working.

### 32. `src/main.js:530`

The "Back to Map" button disappears when a gage picked from the map fails to load. It is hidden when the map opens and shown again only by a successful render or by Cancel.

**Fix:** call `_syncBackToMapBar()` on the failure paths too, and show the button whenever a map position is saved.

**Failure scenario:** Load a gage, click Back to Map, then click another gage that has no data. The error shows with no Back to Map button. Browse Map clears the saved position, so the user restarts from the national view.

### 33. `src/api/usgs.js:57`

A mistyped site number is offered default parameters as if it were valid. The USGS site service answers 404 for no match, which this line treats as an error, so the "No recognized parameters" path is skipped.

**Fix:** return an empty Map on 404.

**Failure scenario:** Enter 99999999. After "Error — using defaults", the list offers Streamflow, Gage Height and Water Temperature for a site that does not exist.

### 34. `src/ui/browseMap.js:795`

Clear filter leaves the map half-reset. `_clearStateFilter` does not reset the state dropdown or the highlighted outline, so choosing the same state again fires no change event.

**Fix:** clear `_stateSelectEl.value` and the highlight along with the filter.

**Failure scenario:** Select Ohio, click Clear filter, then choose Ohio in the map dropdown again. Nothing happens because it already shows Ohio, and Ohio is still outlined as selected.

### 35. `src/ui/browseMap.js:800`

Neighboring gages do not appear after Clear filter. States skipped while the filter was on are loaded only by `_loadVisibleStates`, which this function never calls.

**Fix:** call `_loadVisibleStates()` after clearing the filter.

**Failure scenario:** Select Ohio, then click Clear filter with parts of Indiana and Pennsylvania in view. Only Ohio's gages show until the user pans or zooms.

### 36. `src/main.js:490`

Choosing Washington D.C. or Puerto Rico on the map leaves the sidebar on "First select a state…". Both are in the map's dropdown but not in `STATE_NAMES`, so setting `stateSelect.value` falls back to blank.

**Fix:** add DC and PR to the sidebar list.

**Failure scenario:** Pick "Puerto Rico (PR)" in the map's Zoom to State menu. The map zooms and loads gages, but the sidebar gage list is emptied and disabled.

### 37. `src/ui/browseMap.js:215`

"Back to Map" can return to an old position and almost never centers on the loaded gage. `_savedMapState` is updated only when a gage is picked on the map, yet it outranks the newer localStorage position. Either one also outranks `initialCenter`.

**Fix:** update both saved positions together, and decide when the gage location should win.

**Failure scenario:** Pick a gage in Ohio, go back to the map, pan to Texas and click Cancel. Back to Map returns to Ohio. Or load a watchlist gage in Maine: Back to Map opens wherever the map last was, not Maine.

### 38. `src/ui/browseMapPopup.js:24`

Map popups show the wrong time zone name in summer outside the Eastern zone. `TZ_MAP` gives each UTC offset one fixed name, but offsets are shared between standard and daylight time.

**Fix:** use the time zone abbreviation USGS sends in `sourceInfo.timeZoneInfo`, or show the raw offset.

**Failure scenario:** In July, a Chicago gage (-05:00) shows "EST" instead of CDT, Denver (-06:00) shows "CST" instead of MDT, and Seattle (-07:00) shows "MST" instead of PDT.

### 39. `src/ui/chart.js:212`

The chart does not resize with the window or sidebar. Its width is measured once per render and nothing in `src/` listens for resizing. The browse map also needs `invalidateSize()` when only the sidebar changes.

**Fix:** add a `ResizeObserver` that re-renders the chart and calls `invalidateSize()`.

**Failure scenario:** Load a chart, then collapse the sidebar: the chart keeps its old width with blank space beside it. Narrow the window and the right side of the chart overflows.

### 40. `src/ui/watchlistDrawer.js:66`

The star beside the loaded site goes stale after changes in the watchlist drawer. Removing an entry, switching lists (line 74) or deleting a list (line 353) refreshes only the drawer.

**Fix:** call `updateWatchlistStar` for the loaded site after each of these.

**Failure scenario:** Load a saved site (★), open the drawer and remove it. The star stays filled, and clicking it to un-save the site adds it back.

### 41. `src/main.js:142`

A failed method switch leaves the page inconsistent. `activeIndex` changes before parsing, so if the new method has no usable data the chart becomes an error while the old data stays active. A successful switch also leaves the data quality notice describing the old method.

**Fix:** parse first, commit only on success, and refresh `displayQualifierNotice`.

**Failure scenario:** Click a method whose values are all -999999. The chart is replaced by an error and the bad method's button is highlighted, but CSV export still downloads the previous method's data.

### 42. `src/utils/parse.js:114`

Percentiles can come from the wrong sensor at sites with several historical series. Rows are stored by calendar day only, so a later series overwrites an earlier one; browseMapConditions.js:120 does the same by site.

**Fix:** group rows by `ts_id` and use the series that matches the charted data. Check this against a site with several `ts_id` values.

**Failure scenario:** A site has separate daily statistics for surface and bottom water temperature. The bottom rows come last and overwrite the surface rows, so surface readings are ranked against bottom history.

### 43. `src/utils/stats.js:63`

Most gages lose their condition ranking on February 29. The 20-year minimum is compared with that day's own `count_nu`, and leap days have about a quarter as many years.

**Fix:** for 02-29, use the February 28 count (and percentiles if needed), or scale the threshold.

**Failure scenario:** Gage 03159540 has 60 years of data for February 28 but only 15 for February 29. On leap day it turns "Not ranked" on the map and its Condition box disappears, as for any gage with under about 80 years of record.

### 44. `src/ui/browseMapConditions.js:138`

A failed conditions request looks like real information and is not retried. HTTP errors are ignored, so markers become "No recent data" or "Not ranked", and the state is already marked as loaded.

**Fix:** record the failure and retry on the next pan or zoom.

**Failure scenario:** USGS rate-limits the many parallel statistics requests for California. Hundreds of gages show "Not ranked" until the map is closed and reopened.

### 45. `src/main.js:632`

Damaged saved settings can stop the app from starting. `saved.parameterCode` goes into a CSS selector unescaped, and `seriesConfig` entries are read without checks, so either can throw before the map opens.

**Fix:** use `CSS.escape` as `onWatchlistLoad` does, and skip invalid entries.

**Failure scenario:** Saved settings contain a parameter code with a quote in it, or a null entry in `seriesConfig`. `init` throws and the landing map never opens until site data is cleared.

### 46. `src/main.js:250`

**Category:** security

A parameter code from saved settings is written into the page as unescaped HTML. `getParamName` returns unknown codes verbatim, and the results at lines 219 and 250 go to `innerHTML`. It needs a tampered localStorage entry, so the risk is low.

**Fix:** wrap both calls in `escapeHtml`.

**Failure scenario:** Another page on the same origin, such as a different project under the same github.io user, writes a `seriesConfig` paramCode containing an `<img onerror=...>` tag. When that series fails to load, the warning runs the script.

## Nits

### 47. `src/utils/stats.js:43`

Percentile bands stop at midnight on the last day instead of reaching the end of the chart. `buildPercentileBandData` adds one point per day at 00:00 and none at the end of the range.

**Fix:** add a final point at `xEnd`, or at the following midnight.

**Failure scenario:** Load the last 24 hours at 6 pm: the bands are missing for the most recent 18 hours. If start and end are the same day, there is only one point and no band is visible.

### 48. `src/style.css:629`

Condition colors in the statistics panel contradict the map. `cond-high` and `cond-above` are red while `cond-below` and `cond-low` are blue, the reverse of the map, and the record classes follow the map's scheme.

**Fix:** use the map's `CONDITION_COLORS` palette in both places.

**Failure scenario:** A gage shown in blue ("Much above normal") on the map shows "Much Above Normal" in dark red once loaded, which reads as low flow.

### 49. `src/ui/chart.js:154`

The tooltip runs off the right edge of the window for the most recent readings. It is always placed 15px to the right of the pointer and is at least 190px wide, with no edge check. The multi-series tooltip at line 178 does the same.

**Fix:** place it to the left of the pointer when it would overflow.

**Failure scenario:** Hover the latest reading at the right end of the chart. There is less than 100px of space there, so much of the date and value is cut off and the page may gain a horizontal scrollbar.

### 50. `src/ui/chart.js:337`

Short time ranges show the same date repeated along the x axis. Ticks always use `%m/%d`, including when zoomed in (line 538).

**Fix:** include the time when the visible range is under about two days.

**Failure scenario:** Load a 24h range: the axis repeats labels such as "12/27 12/27 12/28 12/28" with no hours.

### 51. `src/ui/chart.js:225`

With many comparison series, the legend can cover the bottom of the chart. Only a fixed 76px is reserved for it, but the legend wraps to more rows as series are added.

**Fix:** fill and show the multi-series legend before measuring, then use its real height.

**Failure scenario:** Load six series with long station names. The legend wraps to three or more rows, taller than the reserved space, and overlaps the "Date" label and axis dates.

### 52. `src/ui/chart.js:463`

The tooltip flickers when the pointer crosses the mean, min or max line. `updateChartOverlays` adds these lines on top of the mouse-tracking rectangle, so they trigger its `mouseout`.

**Fix:** set `pointer-events: none` on `.stats-line`.

**Failure scenario:** Load a single gage and wait for the statistics, then move the mouse across the dashed mean line: the tooltip and dot disappear for a moment.

### 53. `src/main.js:92`

CSV timestamps are in UTC but nothing says so. The `Z` is cut off and there is no time zone column.

**Fix:** keep the ISO suffix or name the column `datetime_utc`.

**Failure scenario:** A reading taken at 20:00 -04:00 is exported as "00:00:00" on the next day, and a spreadsheet user takes it for local time.

### 54. `src/main.js:97`

Units and dashes in the exported CSV can appear garbled in Excel. The file is UTF-8 with characters such as `³`, `°` and `µ` but has no byte order mark, so Excel may read it in a legacy encoding.

**Fix:** prefix the CSV content with `\uFEFF`.

**Failure scenario:** Export streamflow and double-click the file on Windows. The unit column reads "ftÂ³/s" instead of "ft³/s".

### 55. `src/main.js:636`

The "Restored: ..." notice stays on screen after another site is loaded. Only a manual change of the parameter list hides it (controls.js:299), and changing the value from code fires no change event.

**Fix:** hide the notice when `detectAvailableParameters` starts.

**Failure scenario:** Reopen the app with a saved Gage Height selection, then click a different gage on the map. Streamflow loads, but the sidebar still says "Restored: Gage Height".

### 56. `src/api/watchlist.js:71`

A damaged watchlist can stop the app from starting. `loadWatchlistData` checks only that `lists` is an array, and `_syncBadge` then reads `l.entries.length` during `init`.

**Fix:** drop or repair lists whose `entries` is not an array when loading.

**Failure scenario:** localStorage holds a version 2 watchlist with one list that has no `entries`. `initWatchlistDrawer` throws, so saved settings are not restored and the landing map never opens.

### 57. `src/ui/browseMap.js:945`

An open popup stays on "Loading conditions…" after the data arrives. `_applyConditionColors` recolors the marker but does not refresh the active popup.

**Fix:** re-render the popup if its site is in the new data.

**Failure scenario:** Hover a gage just after its state loads and keep the pointer there. The marker changes color, but the popup keeps saying it is loading until the user hovers again.

### 58. `src/ui/browseMap.js:662`

The status bar can keep saying "Zoom in to a state to see stream gages" while gages are on screen. When every visible state is already loaded, `_loadVisibleStates` returns without updating the text.

**Fix:** call `_updateStatusBar()` before that return.

**Failure scenario:** Load Ohio's gages by panning, zoom out below level 6, then zoom back in. The markers are visible but the message still says to zoom in.

### 59. `src/ui/browseMap.js:684`

The "Couldn't load gages" message can vanish at once. When several states load together, the next one to succeed overwrites it through `_updateStatusBar()`.

**Fix:** track failed states and include them in the status bar text.

**Failure scenario:** Ohio fails and Indiana succeeds a moment later. The status shows only a gage count, with no sign that Ohio is missing or that panning would retry it.

### 60. `src/ui/browseMap.js:825`

The "Visible in map" list includes gages hidden by the name filter. `_notifyViewportSites` checks only the map bounds, and changing the filter does not refresh the list.

**Fix:** also check `_isVisible(code, site)` and notify when the filter changes.

**Failure scenario:** Filter the map by "Green River" so three markers remain. The sidebar still lists every gage in view.

### 61. `src/ui/browseMap.js:572`

Clicking the Alaska, Hawaii or Puerto Rico inset does not update the sidebar. The inset handlers here and at line 618 call only `zoomBrowseMapToState`, unlike the dropdown and state outlines, which also call `_onMapStateSelect`.

**Fix:** call `_onMapStateSelect(code)` from both inset handlers.

**Failure scenario:** Click the Hawaii inset: the map filters to Hawaii, but the sidebar state and gage list stay as they were.

### 62. `src/ui/stats.js:218`

The "Additional Available Parameters" panel can never appear. `fetchSiteTimeSeries` requests only the selected parameter, and this function skips that one, so nothing is left to show.

**Fix:** fetch the other parameters' latest values, or remove the panel.

**Failure scenario:** Load streamflow at a site that also reports temperature and pH. The panel stays hidden because the response contains only 00060.

### 63. `src/ui/map.js:80`

Each site change leaks the previous mini-map. `resetMap` drops the reference without calling `_miniMap.remove()`, so Leaflet's window listeners stay attached.

**Fix:** call `_miniMap?.remove()` first.

**Failure scenario:** Open the mini-map for many sites in one session. Every old map and its detached elements stay in memory and still react to window resizes.

### 64. `src/style.css:1533`

The closed watchlist drawer can still be reached with the keyboard. `.watchlist-drawer` sets `display: flex`, which overrides the `hidden` attribute, so the drawer is only moved off-screen.

**Fix:** add `.watchlist-drawer[hidden] { display: none; }`.

**Failure scenario:** Tab through the page with the drawer closed: focus moves to its invisible Close button and entry buttons, inside an element marked `aria-hidden`.
