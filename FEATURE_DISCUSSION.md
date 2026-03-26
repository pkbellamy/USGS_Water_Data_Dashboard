# Feature Discussion: Mapping & Statistical Context

**Date:** 2026-03-24
**Context:** Pre-planning discussion for two new feature areas — mapping and enhanced statistical information

---

## Current State (relevant to these features)

- Site Info panel already fetches and displays lat/lon, site number, county, HUC
- Stats panel shows mean/min/max/median for the currently loaded time period — no historical context or trend
- Single-file, fully offline app (D3 v7.9.0 bundled inline at ~279KB), no build system
- USGS exposes a separate **Statistics Service** API that returns historical daily percentile bands (P10/P25/P75/P90) keyed by day-of-year, per site and parameter

---

## Feature A: Statistical Context

The USGS National Water Dashboard popup (see screenshot reference) shows four pieces of information:

1. **Current value + timestamp** — already available in loaded data
2. **Relative time** ("53 minutes ago") — simple `Date.now()` math against the most recent reading; no extra API call needed
3. **"Above normal for this day-of-year"** — requires a call to the USGS Statistics Service (`/nwis/stat/`) to fetch historical daily percentile bands, then compare the current reading against them
4. **"Remaining steady"** — trend direction calculated from the last N readings already in memory; no extra API call needed

### Options

| Option | What it adds | Extra API call? | Notes |
|--------|-------------|-----------------|-------|
| **A1** | Trend direction (rising/falling/steady) + relative time | No | Pure client-side; no new failure modes |
| **A2** | A1 + historical day-of-year percentile context ("Above/Below/Near normal") | Yes — USGS Stats Service | Matches USGS dashboard exactly; adds a second network request with its own failure modes |

### USGS Statistics Service

- Endpoint: `https://waterservices.usgs.gov/nwis/stat/`
- Relevant parameters: `format=rdb`, `sites=`, `parameterCd=`, `statReportType=daily`, `statTypeCd=mean,median,P10,P25,P75,P90`
- Returns historical daily stats (one row per calendar day 01-01 through 12-31)
- Compare current reading against P25/P75 to classify: below normal (< P25), near normal (P25–P75), above normal (> P75)
- Only meaningful for parameters with sufficient historical record at the site (graceful degradation needed if stats are unavailable)

### Trend Calculation

No API call required — use the readings already in `currentData`:

- Compare the mean of the most recent ~10% of readings against the mean of the prior ~10%
- Thresholds (example): >5% increase → Rising; >5% decrease → Falling; otherwise → Steady
- Thresholds may need tuning per parameter (streamflow vs. temperature behave differently)

---

## Feature B: Mapping

### Options

| Option | What it does | Extra weight | Offline? | Complexity |
|--------|-------------|--------------|----------|------------|
| **B1 — External link** | "View on map" link in Site Info opens OpenStreetMap in a new tab using existing lat/lon | 0 KB | ✅ (link just won't resolve offline) | Trivial |
| **B2 — Embedded mini-map** | Small interactive map panel below Site Info showing a marker at the gage location; appears after data loads | ~44 KB (Leaflet bundled) or CDN | ✅ bundled / ❌ CDN | Moderate |
| **B3 — State gage browse map** | When a state is loaded, display all gages as clickable markers on a map; clicking a marker populates the site number field and triggers load | ~44 KB Leaflet + tile CDN | ❌ (tiles require internet) | Significant |
| **B4 — D3 SVG vector map** | Draw a vector basemap using D3's `geoMercator` (already bundled) + inline US GeoJSON | ~50–200 KB for GeoJSON | ✅ | Significant |

### Trade-offs

**B1** is trivially useful and zero cost. A natural baseline to include regardless of which larger option is chosen.

**B2** is the most focused — answers "where is this station?" without changing the workflow. Leaflet bundled inline preserves offline capability.

**B3** is the most powerful for **discovery** — visually browse and select gages on a map instead of scrolling a long dropdown. Most useful when exploring a new state. Requires internet for map tiles unless a tile-free vector approach is used (B4-style rendering on top of a B3 UX).

**B4** avoids all CDN/tile dependencies by using D3's existing geo capabilities, but requires bundling a US GeoJSON. A topojson-compressed US county/state file is typically 50–100 KB. Gage markers would be SVG circles — works offline, no Leaflet needed.

### Offline Priority Decision

This is the key architectural question. Current philosophy: **fully offline after first save**.

- Leaflet from CDN → breaks offline, but simpler
- Leaflet bundled inline → preserves offline, adds ~44 KB (total file ~389 KB)
- D3 SVG map + inline GeoJSON → preserves offline, adds 50–200 KB depending on GeoJSON resolution

---

## Decisions (2026-03-25)

All three open questions are resolved:

1. **Stats depth:** Both A1 and A2, delivered incrementally — A1 (trend + relative time) first, then A2 (day-of-year percentile bands + condition label).
2. **Map scope:** Incremental — B1 (external "View on map" link) first, then expand toward B3 (full gage-browse map interface).
3. **Offline priority:** Not required. The app already requires a network connection to reach USGS data services, so CDN dependencies for future map tiles are acceptable.

### Delivery plan

| Phase | Feature | Version | Status |
|-------|---------|---------|--------|
| Stats A1 | Trend direction (Rising/Falling/Steady) + relative time of last reading — pure client-side, no extra API call | v0.17 | ✅ Done |
| Stats A2 | Historical percentile bands on chart (P10/P25/P75/P90) + Condition label ("Above/Near/Below Normal") via USGS Statistics Service | v0.18 | ✅ Done |
| Percentile fix C1+C2 | Bands no longer expand y-axis; "Show Percentile Bands" checkbox added | v0.19 | ✅ Done |
| Map B1 | "View on map" external link in Site Info panel using existing lat/lon — zero-cost baseline | v0.19 | ✅ Done |
| Map B2 | Inline mini-map popover (Leaflet via CDN, lazy-loaded); toggle button beside "View on map"; marker at gage location; Escape/outside-click/× to close | v0.19 | ✅ Done |
| Map B3+ | State gage browse map — all gages as clickable markers; clicking populates site field and triggers load | v0.21–v0.23 | ✅ Done |

---

## Open Issue: Percentile Bands Flatten the Hydrograph (v0.18, 2026-03-25)

### Problem

When P10/P90 values span a much wider range than the current data (common — e.g., current flow 1070–1320 ft³/s but P10=228 and P90=2000+), the y-axis expands to include the full historical envelope. The actual hydrograph is compressed into a thin strip and loses all meaningful detail. The "Show Statistical Overlays" toggle hides the stat numbers and overlay lines but does **not** fix the y-axis scale, so the chart remains flattened.

Observed with: site 01329490, Streamflow (00060), 24h view.

### Root cause

`makeYScale()` in `renderChart()` currently receives `pctExtraVals` (P10 and P90 for all days in the date range) and includes them in the y-domain. This was intentional to avoid band clipping, but the tradeoff — loss of hydrograph detail — is unacceptable when the historical range is much wider than the current data.

### Options

| Option | Description | Complexity | Trade-off |
|--------|-------------|------------|-----------|
| **C1 — Clip to data range** | Remove y-axis expansion entirely. Bands are drawn but clipped to whatever the data-driven y-axis shows. Bands that fall outside the visible range are simply not seen. The tooltip condition label and Condition stat box are unaffected. | Trivial (remove ~3 lines) | Best preserves hydrograph detail. Bands may be fully invisible when data sits well above P75 or below P25 — but the stat box and tooltip still communicate context correctly. **Recommended default.** |
| **C2 — Separate "Show Bands" toggle** | Add a second checkbox (independent of "Show Statistical Overlays") that controls whether the percentile fill bands are drawn and whether the y-axis expands to include them. The Condition stat box and tooltip text remain visible regardless. | Low | User-controlled. Adds one checkbox. Bands off = no axis expansion, full detail. Bands on = user explicitly accepts the wider scale. |
| **C3 — Expand to P25–P75 only, not P10/P90** | Expand the y-axis only to include the normal range (P25–P75), not the outer bands. Preserves more detail than full expansion while still showing the normal range band. Outer bands (P10–P25, P75–P90) are drawn but may be partially clipped. | Low | A middle ground. Only meaningful if current data is near the P25–P75 range; if data is well above P75 the expansion is zero. |
| **C4 — Reference lines instead of fills** | Replace the filled band areas with dashed P25 and P75 reference lines (similar to the existing mean/min/max dash lines). No y-axis expansion. Bands replaced by two labelled horizontal lines marking the normal range boundaries. | Low | No axis impact at all. Less visually rich than fills but unambiguous. Pairs well with the existing overlay-line style. Could be combined with C2 (fills optional, lines always shown). |
| **C5 — Dual-scale / context+detail view** | Add a small "context" sparkline below the main chart showing the full historical envelope at compressed scale, while the main chart keeps its tight data-driven scale. Used in financial and scientific dashboards. | High | Maximum information density but significant UI complexity; would require a notable layout change. Deferred. |

### Recommendation

**C1** is the correct immediate fix — it matches how professional hydrology dashboards (including the USGS National Water Dashboard itself) handle this: the percentile bands provide visual context *within the current data window*, not a mandate to rescale around the full historical envelope. The Condition label in the stat box and the tooltip text already communicate the full percentile context numerically, so partial or invisible bands don't lose any information.

**C2** (separate toggle) is the right follow-up if users want the ability to "zoom out and see the full historical picture" on demand.

### Decision (resolved v0.19)

C1 + C2 both implemented. Bands clip to the data range (C1); a separate "Show Percentile Bands" checkbox controls visibility (C2).

---

## ~~Open Questions~~ (resolved — see Decisions above)

---

## Screenshot Reference

The USGS National Water Dashboard popup (captured 2026-03-24) shows:

```
GREEN RIVER AT WILLIAMSTOWN, MA - USGS 01333000
────────────────────────────────────────────────
Discharge, cubic feet per second
194 ft3/s @ 22:15 EDT
53 minutes ago
Above normal for this day-of-year
Remaining steady
```

This is the target UX for Feature A2 (full statistical context).

---

## Map Enhancements — Future Features (2026-03-26)

### Feature: Click state on browse map to select it

**Request:** Clicking a US state polygon on the browse map should highlight the state and populate the sidebar State + Stream Gage dropdowns — the same result as choosing from the sidebar State dropdown, but driven from the map.

**What already exists:** `zoomBrowseMapToState(stateCode)` pans and zooms the browse map when the sidebar state dropdown changes. This feature completes the two-way sync.

**Implementation sketch:**
- Overlay a US states GeoJSON layer on the browse map (low-res boundaries — Census TIGER simplified or a CDN-hosted topojson, ~100 KB)
- On click, read the state FIPS/abbrev from the feature properties, set `#stateSelect.value`, call `loadSitesForState()`
- Highlight the clicked polygon via Leaflet `setStyle`; clear highlight when a different state is clicked or map returns to CONUS view

**Status:** Planned

---

### Feature: Rectangle area selection on browse map

**Request:** User wants to click-drag to draw a bounding box on the map, zoom to that area, and have the sidebar Stream Gage dropdown populate with gages within the selection.

**What already exists:** The browse map already updates the sidebar viewport gage list when zooming/panning (via `_viewport` pseudo-option + `updateSiteSelectFromViewport`). The new piece is an explicit drag-to-select rectangle tool.

**Implementation sketch:**
- Add a Leaflet draw toolbar (Leaflet.draw plugin) or implement a lightweight custom mousedown/mousemove/mouseup rect overlay
- On selection complete: `map.fitBounds(drawnRect)`, which triggers the existing viewport→sidebar sync automatically
- Consider whether this replaces or supplements the current zoom-based sync (likely supplements — both paths call the same `_notifyViewportSites`)

**Status:** Planned

---

### Feature: Back to Map shows gage location when selected via state dropdown (U12)

**Request:** When a gage was selected via the State → Stream Gage dropdown (not via the browse map), clicking Browse Map or Back to Map should open the map centered on that gage's location rather than the default CONUS view.

**What already exists:** When a gage is selected via the browse map, `onBrowseMapSelect` saves the map position and the Back to Map button restores it. For state-dropdown selections the saved map position is stale or absent.

**Implementation sketch:**
- The gage's lat/lon is already fetched as part of `displaySiteInfo` (from the USGS site API response)
- Cache the lat/lon in a module-level variable (e.g. `_currentSiteLatLon`) whenever `displaySiteInfo` runs
- When `openBrowseMap` is called without a saved position, use `_currentSiteLatLon` (if available) as the initial center with a reasonable zoom level (e.g. 10)
- No additional API call required — coordinates are already in the loaded data

**Status:** Planned

---

### Feature: EnviroDIY Mayfly datalogger stations

**Request:** Add EnviroDIY Mayfly stations as an additional map/data layer alongside USGS gages, integrated into the browse map and chart/stats flow.

**Investigation needed:**
- EnviroDIY API endpoint, authentication model, and data format
- Whether real-time data is available and in a format compatible with the existing chart pipeline
- How to visually distinguish Mayfly markers from USGS markers on the browse map

**Status:** Requires API investigation before planning
