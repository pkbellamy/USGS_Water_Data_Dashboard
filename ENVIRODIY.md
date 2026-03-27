# EnviroDIY / Monitor My Watershed — Integration Research Notes

> **Status (2026-03-27):** Integration not implemented. Blocked on CORS for a
> purely-static app. Revisit if WikiWatershed ships a formal public API.

---

## What Is It?

**Monitor My Watershed** (monitormywatershed.org) is Stroud Water Research
Center / WikiWatershed's environmental sensor data-sharing portal. It supports:

- **EnviroDIY Mayfly datalogger** streams (the primary use case)
- Leaf Pack Network macroinvertebrate assessments
- StreamWatch Schools student monitoring data

The backend is a Python/Django application (`ODM2WebSDL`, now at
[github.com/WikiWatershed/monitor-my-watershed](https://github.com/WikiWatershed/monitor-my-watershed))
using a PostgreSQL database structured around the
[ODM2 (Observations Data Model v2)](https://www.odm2.org/) schema.

**~200–450+ public monitoring stations** exist in the database, mostly stream
and river sites. Typical variables measured:

- Water temperature
- Electrical conductivity
- Turbidity (NTU)
- Water depth
- pH
- Dissolved oxygen
- Battery voltage / signal strength (device health)

As of January 2024, accounts with more than one site require a paid subscription
($0–$199/month tier), but all public site data remains browsable without login.

**Model My Watershed** (modelmywatershed.org) is an entirely separate product —
an interactive watershed modeling and analysis tool for viewing HUC boundaries,
land use (NLCD), elevation, soil, and climate layers. It is not a sensor network
and is not relevant to the integration question.

---

## What API Surface Exists?

### 1. Browse Page (embedded JSON — not a proper REST endpoint)

```
GET https://monitormywatershed.org/browse/
```

Returns an HTML page. The complete site list is embedded as a JSON array inside
a `<script id="sites-data" type="application/json">` element. Fields per site:

| Field | Description |
|---|---|
| `id` | Integer sampling_feature_id |
| `code` | Site code (e.g. `"PUNR1S"`) |
| `name` | Full station name |
| `organization`, `organization_code` | Owner org |
| `stream_name`, `major_watershed`, `sub_basin`, `closest_town` | Location context |
| `type` | e.g. `"Stream"` |
| `latitude`, `longitude`, `elevation` | Coordinates |
| `latest-measurement` | Human-readable freshness string |
| `detail_link` | e.g. `"/sites/PUNR1S/"` |
| `dataType` | Comma-separated: `"EnviroDIY,"`, `"Leaf Pack,"`, etc. |
| `dataAge` | Color hint: `"darkgreen"` / `"red"` / `"gray"` |

**Fragility note:** This is a server-rendered page, not a versioned API. If
WikiWatershed changes their template the extraction breaks silently.

### 2. Organizations (true REST endpoint)

```
GET https://monitormywatershed.org/api/organizations/
```

Returns `[{organizationid, organizationcode, organizationname}]` as JSON.
No authentication required.

### 3. CSV Time Series Download

```
GET https://monitormywatershed.org/api/csv-values/?result_ids=<int>[,<int>]
                                                  &min_datetime=<ISO8601>
                                                  &max_datetime=<ISO8601>
```

Returns a CSV file with metadata header and time series columns. No
authentication required (`authentication_classes = ()` in source). However,
**integer `result_id`s are required** and these are only discoverable by
fetching and parsing the HTML of each individual site detail page
(`/sites/<code>/`). There is no single structured endpoint that returns
site codes together with their result IDs.

### 4. Internal AJAX Router (undocumented)

```
POST https://monitormywatershed.org/dataloader/ajax/
```

CSRF-exempt. Dispatches based on a `"method"` key in the JSON body:

- `get_result_timeseries` — returns `{valueid, datavalue, valuedatetime, valuedatetimeutcoffset}`
- `get_sampling_feature_metadata` — returns variable/unit/site metadata
- `get_sampling_features` — returns site codes and names

These are internal implementation details of the site's visualization pages,
not a public API. No stability guarantee.

### 5. Data Submission (write-only, not relevant for reading)

```
POST https://monitormywatershed.org/api/data-stream/
Authorization: TOKEN <device-uuid>
```

IoT device ingestion endpoint. Not useful for reading map data.

---

## Authentication Summary

| Endpoint | Auth Required |
|---|---|
| `/browse/` | None |
| `/api/organizations/` | None |
| `/api/csv-values/` | None (any result_id) |
| `/sites/<code>/` (HTML) | None |
| `/dataloader/ajax/` | CSRF-exempt (no login, but undocumented) |
| `/api/output-variables/` | Session login |
| `/api/data-stream/` (POST) | TOKEN (per device) |

---

## CORS Policy

**No CORS headers are configured.** The repository has zero references to
`corsheaders`, `Access-Control-Allow-Origin`, or `CORS_ALLOWED_ORIGINS`.
The Django middleware stack does not include `CorsMiddleware`.

`ALLOWED_HOSTS = ["*"]` is set but this controls Django's Host header
validation — it has nothing to do with CORS.

**Result:** Any `fetch()` call from a browser at a different origin (e.g. this
app on GitHub Pages or any other domain) is blocked by the browser's
same-origin policy. This is the primary integration blocker.

---

## Rate Limiting

None. No `django-ratelimit` or Django REST Framework throttle classes are
configured anywhere in the codebase.

---

## Feasibility Verdict

**Technically possible; practically blocked for a purely-static Vite app.**

### What works in our favor

- Real lat/lon for every public station — enough to build Leaflet markers
- No auth needed for the site list
- No rate limiting
- Variables are complementary to USGS streamflow (conductivity, turbidity, etc.)
- Station data is genuinely interesting in a watershed context

### The blockers

| # | Blocker | Severity |
|---|---|---|
| 1 | **No CORS headers** — browser fetch blocked from external origin | **Hard stop** |
| 2 | No proper JSON/GeoJSON REST endpoint for sites — must parse HTML | High |
| 3 | Result IDs required for time series; only discoverable via per-site HTML | High |
| 4 | No official versioned API — current endpoints are internal implementation details | Medium |
| 5 | Different data model (ODM2 result_ids vs USGS site_no/param_code) — chart pipeline reuse not practical without a separate adapter | Medium |

---

## Practical Path If You Decide to Proceed

**Step 1 — Proxy layer (required)**

Build a lightweight server-side proxy that fetches
`https://monitormywatershed.org/browse/`, extracts the `<script id="sites-data">`
JSON, and re-serves it as `application/json` with `Access-Control-Allow-Origin: *`.

Good options for a purely-static app:
- **Cloudflare Worker** (free tier: 100k req/day) — a ~20-line JS worker
- **AWS Lambda + API Gateway** — slightly more infrastructure
- **Netlify / Vercel Edge Function** — if you migrate hosting

**Step 2 — Map layer**

Parse the proxied JSON into Leaflet `L.circleMarker` instances alongside
existing USGS gage markers. Differentiate visually (different icon/color/shape).
The `dataAge` field (`darkgreen`/`red`/`gray`) gives a quick freshness signal
for marker color.

**Step 3 — Popup / detail**

Rather than trying to replicate the USGS chart pipeline for a different data
model, the popup "Load Full Data" button should link through to
`https://monitormywatershed.org/sites/<code>/` in a new tab. That avoids the
result_id discovery problem and the ODM2 adapter work entirely.

---

## When to Revisit

Check [github.com/WikiWatershed/monitor-my-watershed](https://github.com/WikiWatershed/monitor-my-watershed)
for progress on a formal public API (mentioned in their README as future work).
When a versioned REST API with CORS support ships, the integration path becomes
significantly cleaner — blockers 1, 2, and 3 above go away simultaneously.
