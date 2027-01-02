# USGS Stream Flow Monitor — Deployment Guide

This document covers all production deployment paths for the application. For local development and testing, see **[DEVELOPMENT.md](DEVELOPMENT.md)**.

---

## Current Deployment

| | |
|---|---|
| **Live URL** | https://pkbellamy.github.io/USGS_Water_Data_Dashboard/ |
| **Host** | GitHub Pages (Source: GitHub Actions) |
| **Workflow** | `.github/workflows/deploy.yml` — on every push to `main`, and once a day: tests (`test.yml`) → `npm run build` → daily map files → publish `dist/` (a failing test blocks the deploy) |
| **Tests** | `.github/workflows/test.yml` — linter, unit tests and browser tests, on every pull request and before each deploy |
| **Monitoring** | `.github/workflows/monitor.yml` — twice a day, see [Monitoring](#monitoring) |
| **Secret** | `USGS_API_KEY` — used only by the daily run, see [Daily map files](#daily-map-files) |
| **Base path** | `vite.config.js` sets `base` to `/USGS_Water_Data_Dashboard/` (project sites are served from a subpath). Override with `VITE_BASE=/` when building for root hosting, e.g. a custom domain or Netlify/Cloudflare. |
| **Status** | `gh run list --limit 5`, or the repo's **Actions** tab |

Runtime-fetched static assets must use `import.meta.env.BASE_URL` rather than a leading `/` (see the `us-states.json` fetch in `src/ui/browseMap.js`), otherwise they 404 under the subpath.

Note: GitHub Pages on a private repo requires a paid GitHub plan; this repo is public.

### Daily map files

The daily run asks USGS for each state's gages and percentiles and publishes them as `daily/<state>.json`. This keeps visitors within the USGS request limit. The files cover yesterday to a week ahead, so a few failed runs do no harm. If they are missing or out of date, the app asks USGS directly.

A deployment replaces the whole site, so each one first copies the live files over, trying each download up to 3 times. If a file still cannot be downloaded (and is not simply absent), the build fails with "Deploying now would delete the live files of: …" and the current site stays up. Run the workflow again. A push does not make files that are missing; the daily run does, or start it by hand: `gh workflow run deploy.yml`.

Setup, once: get a [free key](https://api.waterdata.usgs.gov/signup/), then run `gh secret set USGS_API_KEY` and paste it when asked. Start the first run with `gh workflow run deploy.yml`. Without the secret, the site still deploys, but no new files are made.

- Every deployment first copies the files that are live. A state that fails, or that suddenly has far fewer gages, keeps its last good file.
- States that were not updated are listed as warnings on the workflow run. The run fails only if no state at all was updated, and then only after the site is published.
- GitHub turns off scheduled runs after 60 days without activity in the repository. Turn them on again in the **Actions** tab. The monitor warns after 50 days.

### Monitoring

`monitor.yml` runs `scripts/check-site.js` twice a day. It checks that:

- the page, its script and its stylesheet load
- every state has a daily map file less than 3 days old
- USGS still answers with recent readings, percentiles and a gage list, and lets browsers read them
- the daily run is on, and the repository has had activity in the last 50 days

A check that fails is repeated after a minute. If it fails again, the run fails, and GitHub emails the person who last changed the schedule in `monitor.yml` (if their notification settings allow it). Scheduled checks only run from `main`. To run one by hand: `gh workflow run monitor.yml`, or `node scripts/check-site.js <site URL>`.

### Rolling back

1. Find the last good deployment: `gh run list --workflow deploy.yml`.
2. For the quickest fix, build and publish it again: `gh run rerun <run ID>`. GitHub allows this for 30 days after the run.
3. Then undo the bad change: run `git revert <commit>` on a new branch, push it, and merge it through a pull request (nobody can push straight to `main`). Otherwise the next daily run publishes it again.

Versions from before audit batch 3 use `waterservices.usgs.gov`, which USGS shuts down on 2027-02-22. Do not go back to one of those after 2027-01-25, when its answers become too slow.

---

## Architecture Overview

This is a **Vite-based static single-page application**. Deploying it requires a build step:

```bash
npm run build      # compiles src/ → dist/
```

The `dist/` directory is the deployable artifact — a self-contained set of static files (HTML, JS, CSS, assets). There is no server-side code and no database, and nothing secret is published. The app calls public USGS and OpenStreetMap APIs directly from the browser.

**What gets deployed:** the contents of `dist/`, not the source files.

**External dependencies called at runtime** (must be reachable from users' browsers):

| Service | Purpose |
|---------|---------|
| `api.waterdata.usgs.gov` | Stream gage data (readings, site lists, percentiles) |
| `tile.openstreetmap.org` | Map tiles |
| `nominatim.openstreetmap.org` | Location geocoding (map search box) |

Everything else, including Leaflet and the fonts, is part of `dist/`. If one of these services is unavailable, only the feature that needs it is affected.

---

## Quick Decision Guide

```
Want zero configuration, deploys on every git push, free?
  → GitHub Pages with GitHub Actions (section 2A)

Want automatic deploys + preview URLs per pull request + easy custom headers?
  → Netlify (section 2B) — best overall for this app

Already using Cloudflare for DNS, or want best CDN performance?
  → Cloudflare Pages (section 2C)

On AWS already, or need enterprise-grade infrastructure control?
  → S3 + CloudFront (section 2D)

Planning to add a backend API or proxy layer within 6 months?
  → Netlify (upgrade to Netlify Functions) or AWS (add an API Gateway origin)
```

---

## Platform Comparison

| Platform | Free Tier | Custom Domain | HTTPS | CDN | Build Step | Best For |
|----------|-----------|---------------|-------|-----|------------|----------|
| GitHub Pages | Yes (public repos) | Yes | Auto (Let's Encrypt) | Partial (Fastly) | GitHub Actions | Existing GitHub repo, zero new accounts |
| Netlify | Yes (generous) | Yes | Auto (Let's Encrypt) | Yes (global) | Built-in | Simplicity + preview URLs + easy headers |
| Cloudflare Pages | Yes (unlimited) | Yes | Auto (Cloudflare CA) | Yes (best-in-class) | Built-in | Cloudflare DNS users, performance |
| AWS S3 + CloudFront | ~$0–2/mo | Yes | ACM (auto-renew) | Yes (global) | CI/CD pipeline | Enterprise, existing AWS infrastructure |

---

## 1. Build Process

All deployment workflows start with the same build step:

```bash
npm ci             # clean install from package-lock.json (preferred in CI)
npm run build      # outputs to dist/
```

`npm ci` (vs `npm install`) is preferred in CI environments — it is faster, reproducible, and fails loudly if `package-lock.json` is out of sync.

The `dist/` output is:

```
dist/
  index.html
  assets/
    index-[hash].js    # all application JS, minified and tree-shaken
    index-[hash].css   # all application CSS
    *.woff2            # fonts
  us-states.json
  third-party-licenses.txt   # keep this with the site: the licenses require it
```

The hash suffix on JS and CSS files enables aggressive long-term browser caching — only the `index.html` (which references the hashed filenames) needs a short cache TTL.

---

## 2. Deployment Steps by Platform

---

### 2A. GitHub Pages

**Best for:** repositories already on GitHub; zero additional accounts or services.

#### Setup (one-time)

1. Push your repository to GitHub.
2. Go to **Settings → Pages** in your repository.
3. Under **Source**, select **GitHub Actions**.
4. Add the following workflow file:

```yaml
# .github/workflows/deploy.yml
name: Build and Deploy

on:
  push:
    branches: [main]

permissions:
  contents: read
  pages: write
  id-token: write

concurrency:
  group: pages
  cancel-in-progress: true

jobs:
  build-and-deploy:
    runs-on: ubuntu-latest
    environment:
      name: github-pages
      url: ${{ steps.deployment.outputs.page_url }}
    steps:
      - uses: actions/checkout@v4

      - uses: actions/setup-node@v4
        with:
          node-version: '22'
          cache: 'npm'

      - name: Install dependencies
        run: npm ci

      - name: Run tests
        run: npm test

      - name: Build
        run: npm run build

      - uses: actions/configure-pages@v4

      - uses: actions/upload-pages-artifact@v3
        with:
          path: dist/

      - uses: actions/deploy-pages@v4
        id: deployment
```

Every push to `main` runs tests, builds, and deploys. The live URL is:
`https://YOUR_USERNAME.github.io/YOUR_REPO_NAME/`

(This project's live URL is listed under [Current Deployment](#current-deployment). Project sites are served from `/YOUR_REPO_NAME/`, so set Vite's `base` to match — see that section. The project's actual workflow is `.github/workflows/deploy.yml`; the YAML above is a generic single-job example.)

#### Limitations

- No custom HTTP response headers (cannot set CSP beyond GitHub's defaults)
- CDN coverage is limited compared to Netlify or Cloudflare
- No per-PR preview URLs

---

### 2B. Netlify

**Best for:** most teams — automatic preview URLs, custom headers, dead-simple setup.

#### Setup (one-time, git-connected)

1. Go to [app.netlify.com](https://app.netlify.com) → **Add new site → Import an existing project**
2. Authorize GitHub and select your repository
3. Set build settings:
   - **Build command:** `npm run build`
   - **Publish directory:** `dist`
   - **Node version:** set to `22` under **Site configuration → Environment variables** as `NODE_VERSION=22`
4. Click **Deploy site**

Every push to `main` now builds and deploys automatically. Every pull request gets a unique preview URL (e.g., `https://deploy-preview-42--your-site.netlify.app`).

#### `netlify.toml` (add to repo root)

Commit this file to configure headers, redirects, and build settings in code rather than the Netlify UI:

```toml
[build]
  command   = "npm run build"
  publish   = "dist"

[build.environment]
  NODE_VERSION = "22"

# Single-page app: serve index.html for all routes
[[redirects]]
  from   = "/*"
  to     = "/index.html"
  status = 200

# Security headers for all routes
[[headers]]
  for = "/*"
  [headers.values]
    X-Frame-Options            = "SAMEORIGIN"
    X-Content-Type-Options     = "nosniff"
    Referrer-Policy            = "strict-origin-when-cross-origin"
    Permissions-Policy         = "geolocation=(), microphone=(), camera=(), payment=()"

# Hashed JS/CSS assets: cache for 1 year (content-addressed, safe to cache forever)
[[headers]]
  for = "/assets/*"
  [headers.values]
    Cache-Control = "public, max-age=31536000, immutable"

# index.html: short cache (must revalidate to pick up new hashed filenames)
[[headers]]
  for = "/index.html"
  [headers.values]
    Cache-Control = "public, max-age=0, must-revalidate"
```

#### Netlify CLI (manual / scripted deploys)

```bash
npm install -g netlify-cli
netlify login
netlify link          # link local directory to your Netlify site
npm run build
netlify deploy --prod --dir=dist
```

---

### 2C. Cloudflare Pages

**Best for:** teams already using Cloudflare for DNS; best CDN performance globally.

#### Setup (one-time)

1. Go to the [Cloudflare dashboard](https://dash.cloudflare.com) → **Workers & Pages → Create → Pages → Connect to Git**
2. Select your GitHub repository
3. Set build settings:
   - **Framework preset:** None
   - **Build command:** `npm run build`
   - **Build output directory:** `dist`
4. Under **Environment variables**, add `NODE_VERSION = 22`
5. Click **Save and Deploy**

Every push to `main` builds and deploys. Pull requests get preview URLs automatically.

#### Headers (`_headers` file in repo root)

Cloudflare Pages reads a `_headers` file placed in the build output. Put it in the project root and Vite will copy it to `dist/` automatically if you add it to `vite.config.js`, or place it directly in `dist/` as part of a build script. The simplest approach is a `public/` directory:

Create `public/_headers`:

```
/*
  X-Frame-Options: SAMEORIGIN
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin

/assets/*
  Cache-Control: public, max-age=31536000, immutable

/index.html
  Cache-Control: public, max-age=0, must-revalidate
```

Vite automatically copies everything in `public/` to `dist/` during build.

---

### 2D. AWS S3 + CloudFront

**Best for:** teams already on AWS, or needing enterprise-grade control and a clear upgrade path to a backend.

#### Prerequisites

- AWS account with CLI installed and configured (`aws configure`)
- A domain name you control

#### Step 1 — Create S3 bucket

```bash
BUCKET=your-dashboard-bucket-name
REGION=us-east-1

aws s3api create-bucket --bucket $BUCKET --region $REGION

# Block all public access — CloudFront accesses it, not the public directly
aws s3api put-public-access-block \
  --bucket $BUCKET \
  --public-access-block-configuration \
    "BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true"
```

#### Step 2 — Request a TLS certificate (must be us-east-1)

```bash
aws acm request-certificate \
  --domain-name dashboard.yourdomain.com \
  --validation-method DNS \
  --region us-east-1
```

Add the CNAME validation record shown in the ACM console to your DNS provider. Wait for status `ISSUED` (typically 5–30 minutes).

#### Step 3 — Create CloudFront Origin Access Control

```bash
aws cloudfront create-origin-access-control \
  --origin-access-control-config '{
    "Name": "dashboard-oac",
    "Description": "",
    "SigningProtocol": "sigv4",
    "SigningBehavior": "always",
    "OriginAccessControlOriginType": "s3"
  }'
```

Note the `Id` value returned.

#### Step 4 — Create the CloudFront distribution

Save as `cf-dist.json` (do not commit — contains account-specific IDs):

```json
{
  "Origins": {
    "Quantity": 1,
    "Items": [{
      "Id": "s3-dashboard",
      "DomainName": "YOUR_BUCKET.s3.us-east-1.amazonaws.com",
      "S3OriginConfig": { "OriginAccessIdentity": "" },
      "OriginAccessControlId": "YOUR_OAC_ID"
    }]
  },
  "DefaultCacheBehavior": {
    "TargetOriginId": "s3-dashboard",
    "ViewerProtocolPolicy": "redirect-to-https",
    "CachePolicyId": "658327ea-f89d-4fab-a63d-7e88639e58f6",
    "Compress": true
  },
  "DefaultRootObject": "index.html",
  "Enabled": true,
  "HttpVersion": "http2and3",
  "Aliases": ["dashboard.yourdomain.com"],
  "ViewerCertificate": {
    "AcmCertificateArn": "arn:aws:acm:us-east-1:ACCOUNT:certificate/CERT_ID",
    "SslSupportMethod": "sni-only",
    "MinimumProtocolVersion": "TLSv1.2_2021"
  }
}
```

```bash
aws cloudfront create-distribution --distribution-config file://cf-dist.json
```

#### Step 5 — Attach S3 bucket policy

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Principal": { "Service": "cloudfront.amazonaws.com" },
    "Action": "s3:GetObject",
    "Resource": "arn:aws:s3:::YOUR_BUCKET/*",
    "Condition": {
      "StringEquals": {
        "AWS:SourceArn": "arn:aws:cloudfront::ACCOUNT_ID:distribution/DISTRIBUTION_ID"
      }
    }
  }]
}
```

```bash
aws s3api put-bucket-policy --bucket $BUCKET --policy file://bucket-policy.json
```

#### Step 6 — GitHub Actions CI/CD for S3 + CloudFront

```yaml
# .github/workflows/deploy-aws.yml
name: Build and Deploy to AWS

on:
  push:
    branches: [main]

jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - uses: actions/setup-node@v4
        with:
          node-version: '22'
          cache: 'npm'

      - name: Install dependencies
        run: npm ci

      - name: Run tests
        run: npm test

      - name: Build
        run: npm run build

      - name: Configure AWS credentials
        uses: aws-actions/configure-aws-credentials@v4
        with:
          aws-access-key-id:     ${{ secrets.AWS_ACCESS_KEY_ID }}
          aws-secret-access-key: ${{ secrets.AWS_SECRET_ACCESS_KEY }}
          aws-region: us-east-1

      - name: Sync dist/ to S3
        run: |
          # Hashed assets: long cache
          aws s3 sync dist/assets/ s3://${{ secrets.S3_BUCKET }}/assets/ \
            --cache-control "public, max-age=31536000, immutable" \
            --delete

          # index.html: no cache
          aws s3 cp dist/index.html s3://${{ secrets.S3_BUCKET }}/index.html \
            --cache-control "public, max-age=0, must-revalidate"

      - name: Invalidate CloudFront cache
        run: |
          aws cloudfront create-invalidation \
            --distribution-id ${{ secrets.CLOUDFRONT_DISTRIBUTION_ID }} \
            --paths "/index.html"
```

Store these secrets in GitHub → **Settings → Secrets and variables → Actions**:
- `AWS_ACCESS_KEY_ID`
- `AWS_SECRET_ACCESS_KEY`
- `S3_BUCKET`
- `CLOUDFRONT_DISTRIBUTION_ID`

**Minimum IAM policy for the deploy user:**

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:PutObject", "s3:GetObject", "s3:DeleteObject", "s3:ListBucket"],
      "Resource": [
        "arn:aws:s3:::YOUR_BUCKET",
        "arn:aws:s3:::YOUR_BUCKET/*"
      ]
    },
    {
      "Effect": "Allow",
      "Action": "cloudfront:CreateInvalidation",
      "Resource": "arn:aws:cloudfront::ACCOUNT_ID:distribution/DISTRIBUTION_ID"
    }
  ]
}
```

---

## 3. Custom Domain Setup

These steps apply to all platforms.

### Step 1 — Get your platform's target hostname

| Platform | Target hostname |
|----------|----------------|
| GitHub Pages | `YOUR_USERNAME.github.io` |
| Netlify | shown in **Site configuration → Domain management** |
| Cloudflare Pages | `YOUR_PROJECT.pages.dev` |
| AWS CloudFront | `dXXXXXXXXXXXX.cloudfront.net` |

### Step 2 — Add DNS records

**Subdomain** (e.g., `dashboard.yourdomain.com`):
```
Type:  CNAME
Name:  dashboard
Value: [target hostname from above]
TTL:   300  (use a low TTL during setup; increase to 3600 after confirming it works)
```

**Root/apex domain** (e.g., `yourdomain.com`):
Use an `ALIAS` or `ANAME` record if your DNS provider supports it (Route 53, Cloudflare, DNSimple all do). Otherwise redirect the apex to `www` at the registrar level and CNAME `www` to the platform.

### Step 3 — Configure the domain on the platform

- **GitHub Pages:** Settings → Pages → Custom domain → enter domain → Save → check **Enforce HTTPS** once the certificate appears.
- **Netlify:** Site configuration → Domain management → Add custom domain. Certificate provisioned automatically.
- **Cloudflare Pages:** Settings → Custom domains → Set up a custom domain.
- **AWS CloudFront:** The domain must be in the `Aliases` field of the distribution with an ACM certificate in `us-east-1` attached (done in Step 4 of section 2D).

### Step 4 — Verify

```bash
dig dashboard.yourdomain.com CNAME +short
curl -sI https://dashboard.yourdomain.com | head -10
```

Expect `HTTP/2 200` and confirm HTTPS is enforced.

---

## 4. Security Headers

### Content-Security-Policy

All scripts, styles and fonts come from the site itself, with no inline scripts in the HTML. Only the USGS and OpenStreetMap services are external:

```
Content-Security-Policy:
  default-src 'self';
  script-src 'self';
  style-src 'self' 'unsafe-inline';
  connect-src 'self'
               https://api.waterdata.usgs.gov
               https://nominatim.openstreetmap.org;
  img-src 'self' data: https://tile.openstreetmap.org;
  frame-ancestors 'none';
  base-uri 'self';
  form-action 'none'
```

**Why each directive:**

| Directive | Reason |
|-----------|--------|
| `style-src 'unsafe-inline'` | Leaflet injects inline styles; D3 sets inline style attributes on SVG elements |
| `connect-src 'self'` | State outlines and daily map files |
| `connect-src api.waterdata.usgs.gov` | All USGS API calls |
| `connect-src nominatim.openstreetmap.org` | Map location search (geocoding) |
| `img-src tile.openstreetmap.org` | Leaflet map tiles |
| `img-src data:` | Leaflet's small icons, which Vite puts inside the script and stylesheet |
| `frame-ancestors 'none'` | Prevents clickjacking |
| `form-action 'none'` | No forms in the app; blocks any injected form submission |

### Strict-Transport-Security (HSTS)

```
Strict-Transport-Security: max-age=31536000; includeSubDomains
```

Start with `max-age=300` while testing, then increase once confirmed working. Only add `preload` after extended production use — it is submitted to browser preload lists and is difficult to undo.

### Additional recommended headers

```
X-Content-Type-Options: nosniff
X-Frame-Options: SAMEORIGIN
Referrer-Policy: strict-origin-when-cross-origin
Permissions-Policy: geolocation=(), microphone=(), camera=(), payment=()
Cross-Origin-Opener-Policy: same-origin
```

### Verifying headers

```bash
curl -sI https://dashboard.yourdomain.com \
  | grep -Ei "(content-security|strict-transport|x-content|x-frame|referrer)"
```

Online scanners:
- [securityheaders.com](https://securityheaders.com) — grades all response headers
- [observatory.mozilla.org](https://observatory.mozilla.org) — comprehensive HTTP security audit

---

## 5. CI/CD Best Practices

### Always run tests before deploying

All workflow examples above run `npm test` before the build step. A failed test cancels the deploy — no broken code reaches production. Keep it this way.

### Protect the main branch

In GitHub → **Settings → Branches → Add branch protection rule** for `main`:
- Require a pull request before merging
- Require status checks to pass
- Disallow force-pushes

This project has had these rules since 2026-12-30. The required check is `test`, from `test.yml`. No reviewer is required. Since 2026-12-31 the rules apply to admins too (**Do not allow bypassing the above settings**). Dependabot alerts and security updates, secret scanning and push protection are also on. `.github/dependabot.yml` adds a monthly pull request with updates for the packages and the pinned Actions.

### Use environment-specific branches (optional)

For a staging/production split:

| Branch | Deploys to | Purpose |
|--------|-----------|---------|
| `main` | Production | Stable, tested code |
| `develop` | Staging (preview URL) | Integration branch for WIP features |

On Netlify and Cloudflare, you can configure branch-specific deploy targets under **Branches and deploy contexts**.

### Secrets management

Never commit credentials, API keys, or distribution IDs. Store them in:
- **GitHub Actions:** Settings → Secrets and variables → Actions
- **Netlify:** Site configuration → Environment variables
- **Cloudflare:** Pages → Settings → Environment variables
- **AWS:** Use IAM roles rather than long-lived access keys wherever possible (e.g., GitHub's OIDC integration with AWS avoids static key pairs)

### Cache the `node_modules` install step

All workflow examples above use `actions/setup-node@v4` with `cache: 'npm'`. This caches the npm dependency download between workflow runs, typically saving 30–60 seconds per run.

---

## 6. Future-Proofing: Adding a Backend

The most likely future additions are a Node.js proxy to cache USGS responses (reducing API latency and avoiding browser CORS restrictions), a data persistence layer, or user authentication for saved stations.

### From Netlify

Built-in upgrade path via Netlify Functions (AWS Lambda under the hood):

1. Create `netlify/functions/usgs-proxy.mjs`:
   ```javascript
   export const handler = async (event) => {
     const path = event.path.replace('/.netlify/functions/usgs-proxy', '');
     const url = `https://api.waterdata.usgs.gov${path}?${event.rawQuery}`;
     const resp = await fetch(url);
     const body = await resp.text();
     return {
       statusCode: resp.status,
       headers: { 'Content-Type': resp.headers.get('Content-Type') },
       body,
     };
   };
   ```
2. Build with `VITE_USGS_API_BASE` set to the full address of the function, e.g. `https://yoursite.netlify.app/.netlify/functions/usgs-proxy`
3. No new infrastructure, no DNS changes, no platform migration

### From AWS S3 + CloudFront

AWS is naturally architected for this evolution:

1. Deploy a Node.js API on Lambda + API Gateway, ECS Fargate, or Elastic Beanstalk
2. Add a second CloudFront origin pointing to your API
3. Add a cache behavior: `Path: /api/*` → API origin; `Path: /*` → S3 origin

Zero changes to the frontend build or S3 deployment.

### From GitHub Pages

GitHub Pages serves only static files. A backend addition requires migration. Best upgrade path: move to Netlify (simplest), Render.com, or Fly.io — your git repository, domain, and frontend code are unchanged.

---

## 7. Reference

| Command | What it does |
|---------|-------------|
| `npm ci` | Clean install from lockfile (use in CI) |
| `npm install` | Install/update deps (use locally) |
| `npm run lint` | Run ESLint |
| `npm test` | Run unit tests |
| `npm run test:browser` | Build, then run the browser test in Chrome |
| `npm run dev` | Start Vite dev server (localhost:5173) |
| `npm run build` | Compile and bundle to `dist/` |
| `npm run preview` | Serve `dist/` locally (localhost:4173) |

| File | Purpose |
|------|---------|
| `vite.config.js` | Build configuration (output dir, test environment) |
| `dist/` | Build output — what gets deployed (not committed to git) |
| `netlify.toml` | Netlify build + headers + redirects config (commit this) |
| `public/_headers` | Cloudflare Pages / static server headers (commit this) |
| `.github/workflows/deploy.yml` | GitHub Actions — GitHub Pages deployment |
| `.github/workflows/deploy-aws.yml` | GitHub Actions — S3 + CloudFront deployment |

---

*Applies to USGS Stream Flow Monitor v0.31 — Vite-based static application*
