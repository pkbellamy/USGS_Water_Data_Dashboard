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

## Open Questions (to resolve before planning)

1. **Stats depth:** Trend + relative time only (A1), or full day-of-year percentile context too (A2)?
2. **Map scope:** Location link/mini-map for the current site (B1/B2), or a full gage-browse map for the selected state (B3)?
3. **Offline priority:** Is staying fully offline important, or is Leaflet/tile CDN acceptable?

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
