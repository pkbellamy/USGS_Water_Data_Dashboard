# USGS Streamflow Dashboard — Deployment Guide

---

## Overview

This document covers all realistic deployment paths for a single-file static HTML application. The app has no build step, no server-side code, and no secrets. Every option described here is free or near-free at typical traffic volumes, provides HTTPS automatically, and supports custom domains.

---

## Quick Decision Guide

```
Do you want to deploy in under 10 minutes with zero new accounts?
  YES → GitHub Pages (push repo, enable in Settings)

Do you want automatic deploys + preview URLs + easy custom headers?
  YES → Netlify (connect git repo, add netlify.toml)

Do you need enterprise-grade control, or are you already on AWS?
  YES → AWS S3 + CloudFront

Are you already using Cloudflare for DNS?
  YES → Cloudflare Pages (connect git, deploy in 2 clicks, best CDN performance)

Will you add a backend within 6 months?
  YES + want minimal migration → Netlify (serverless functions upgrade path)
  YES + already on AWS      → AWS (add origins to existing CloudFront distribution)
  YES + want simplest stack → Render.com or Fly.io
```

---

## 1. Options Comparison

### Tier 1 — Git-Connected Static Hosting

| Platform | Free Tier | Custom Domain | CDN-Backed | Best For |
|----------|-----------|---------------|------------|----------|
| GitHub Pages | Yes (public repos) | Yes (CNAME) | Partial (Fastly) | Existing GitHub repo, zero friction |
| Netlify | Yes (generous) | Yes | Yes (global) | Simplicity + power features |
| Cloudflare Pages | Yes (unlimited) | Yes | Yes (best-in-class) | Performance + Cloudflare DNS users |
| Vercel | Yes | Yes | Yes | Teams already using Vercel ecosystem |

### Tier 2 — Cloud Object Storage + CDN

| Platform | Pricing | Ops Overhead | Best For |
|----------|---------|--------------|----------|
| AWS S3 + CloudFront | ~$0–$2/mo at low traffic | Medium | Enterprise, AWS-native orgs |
| Google Cloud Storage + CDN | Pay-as-you-go | Medium | GCP-native orgs |
| Azure Blob + CDN | Pay-as-you-go | Medium | Azure-native orgs |

### Tier 3 — Containerized / Server-Based

Only appropriate when deploying alongside a backend service.

| Approach | Cost | When to Use |
|----------|------|-------------|
| Nginx in Docker on a VPS | $5–$10/mo | Backend required on the same host |
| AWS ECS / App Runner | Moderate | Existing AWS container workloads |
| Fly.io with Nginx | Free tier available | Low-cost global edge with container control |

---

## 2. Deployment Steps

---

### 2A. GitHub Pages

#### Why

You already have a git repository on `main`. GitHub Pages can serve directly from that repo with two clicks.

#### Prerequisites

- GitHub account
- Repository pushed to GitHub (public, or private with GitHub Pro for Pages)

#### Step 1 — Push repo to GitHub

```bash
git remote add origin https://github.com/YOUR_USERNAME/YOUR_REPO_NAME.git
git push -u origin main
```

#### Step 2 — Enable GitHub Pages

1. Go to your repository on github.com
2. Click **Settings** → **Pages** (left sidebar)
3. Under "Source", select **Deploy from a branch**
4. Branch: `main`, Folder: `/ (root)`
5. Click **Save**

Your site will be live at `https://YOUR_USERNAME.github.io/YOUR_REPO_NAME/` within 1–3 minutes.

#### File naming

GitHub Pages serves `index.html` at the root URL automatically. Since the app file is `usgs-streamflow-dashboard.html`, you have two options:

- **Option A** — Link directly: `https://yoursite.github.io/repo/usgs-streamflow-dashboard.html`
- **Option B** — Add a minimal `index.html` redirect at the repo root:
  ```html
  <!DOCTYPE html>
  <meta http-equiv="refresh" content="0;url=usgs-streamflow-dashboard.html">
  ```

#### Using GitHub Actions instead of branch deploy

Change the Pages source in Settings to "GitHub Actions", then add this workflow:

```yaml
# .github/workflows/deploy.yml
name: Deploy to GitHub Pages

on:
  push:
    branches: [main]

permissions:
  contents: read
  pages: write
  id-token: write

jobs:
  deploy:
    runs-on: ubuntu-latest
    environment:
      name: github-pages
      url: ${{ steps.deployment.outputs.page_url }}
    steps:
      - uses: actions/checkout@v4
      - uses: actions/configure-pages@v4
      - uses: actions/upload-pages-artifact@v3
        with:
          path: '.'
      - uses: actions/deploy-pages@v4
        id: deployment
```

#### Limitations

- No custom HTTP response headers (cannot set CSP or HSTS beyond GitHub's defaults)
- CDN coverage is limited compared to Netlify or Cloudflare
- No server-side redirects or rewrites

---

### 2B. Netlify

#### Mode 1 — Drag-and-Drop (instant, no git required)

1. Go to [app.netlify.com](https://app.netlify.com) and create a free account
2. Drag your project folder into the deploy dropzone on the dashboard
3. Netlify assigns a subdomain: `https://random-name-123456.netlify.app`
4. Rename it under **Site Settings → General → Site name**

This mode has no CI/CD. Every deploy is a manual drag-and-drop.

#### Mode 2 — Git-Connected (recommended)

1. **app.netlify.com** → **Add new site** → **Import an existing project**
2. Choose **GitHub**, authorize OAuth, select your repository
3. Set build options:
   - Build command: *(leave blank)*
   - Publish directory: `.`
4. Click **Deploy site**

Every push to `main` now triggers an automatic production deploy. Every pull request gets a unique preview URL automatically.

#### Add `netlify.toml` for headers and redirects

Create `netlify.toml` in the repo root:

```toml
[build]
  publish = "."

[[redirects]]
  from = "/"
  to = "/usgs-streamflow-dashboard.html"
  status = 200

[[headers]]
  for = "/*"
  [headers.values]
    X-Frame-Options = "SAMEORIGIN"
    X-Content-Type-Options = "nosniff"
    Referrer-Policy = "strict-origin-when-cross-origin"
    Permissions-Policy = "geolocation=(), microphone=(), camera=(), payment=()"

[[headers]]
  for = "/usgs-streamflow-dashboard.html"
  [headers.values]
    Content-Security-Policy = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; connect-src https://waterservices.usgs.gov; img-src 'self' data:; frame-ancestors 'none'; base-uri 'self'; form-action 'none'"
    Cache-Control = "public, max-age=3600"
```

This gives you a clean root URL, security headers on all routes, and a scoped CSP on the dashboard page.

#### Netlify CLI (scripted deploys)

```bash
npm install -g netlify-cli
netlify login
netlify link        # link local directory to existing Netlify site
netlify deploy --prod --dir=.
```

---

### 2C. AWS S3 + CloudFront + ACM Certificate

The most operationally complex option, but gives full control and the cleanest upgrade path to a backend.

#### Prerequisites

- AWS account with CLI installed and configured (`aws configure`)
- A domain name you control

#### Step 1 — Create S3 bucket

```bash
aws s3api create-bucket \
  --bucket your-dashboard-bucket-name \
  --region us-east-1

# Block all public access — CloudFront accesses it, not the public directly
aws s3api put-public-access-block \
  --bucket your-dashboard-bucket-name \
  --public-access-block-configuration \
    "BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true"
```

#### Step 2 — Upload the file

```bash
aws s3 cp usgs-streamflow-dashboard.html s3://your-dashboard-bucket-name/ \
  --content-type "text/html" \
  --cache-control "public, max-age=3600"
```

#### Step 3 — Request an ACM TLS certificate

Must be in `us-east-1` for CloudFront.

```bash
aws acm request-certificate \
  --domain-name dashboard.yourdomain.com \
  --validation-method DNS \
  --region us-east-1
```

Copy the CNAME validation record from the ACM console and add it to your DNS provider. Wait for status `ISSUED` (typically 5–30 minutes).

#### Step 4 — Create CloudFront Origin Access Control

```bash
aws cloudfront create-origin-access-control \
  --origin-access-control-config '{
    "Name": "dashboard-oac",
    "Description": "OAC for dashboard S3 bucket",
    "SigningProtocol": "sigv4",
    "SigningBehavior": "always",
    "OriginAccessControlOriginType": "s3"
  }'
```

Note the `Id` returned — used in the next step.

#### Step 5 — Create CloudFront distribution

Save as `cf-distribution.json` locally (one-time provisioning file, do not commit):

```json
{
  "Origins": {
    "Quantity": 1,
    "Items": [{
      "Id": "s3-dashboard",
      "DomainName": "your-dashboard-bucket-name.s3.us-east-1.amazonaws.com",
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
  "DefaultRootObject": "usgs-streamflow-dashboard.html",
  "Enabled": true,
  "HttpVersion": "http2and3",
  "Aliases": ["dashboard.yourdomain.com"],
  "ViewerCertificate": {
    "AcmCertificateArn": "arn:aws:acm:us-east-1:YOUR_ACCOUNT:certificate/YOUR_CERT_ID",
    "SslSupportMethod": "sni-only",
    "MinimumProtocolVersion": "TLSv1.2_2021"
  }
}
```

```bash
aws cloudfront create-distribution --distribution-config file://cf-distribution.json
```

Note the CloudFront domain name returned (e.g., `d1234abcd.cloudfront.net`).

#### Step 6 — Attach S3 bucket policy for CloudFront OAC

Save as `bucket-policy.json`:

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Sid": "AllowCloudFrontOAC",
    "Effect": "Allow",
    "Principal": { "Service": "cloudfront.amazonaws.com" },
    "Action": "s3:GetObject",
    "Resource": "arn:aws:s3:::your-dashboard-bucket-name/*",
    "Condition": {
      "StringEquals": {
        "AWS:SourceArn": "arn:aws:cloudfront::YOUR_ACCOUNT_ID:distribution/YOUR_DISTRIBUTION_ID"
      }
    }
  }]
}
```

```bash
aws s3api put-bucket-policy \
  --bucket your-dashboard-bucket-name \
  --policy file://bucket-policy.json
```

#### Step 7 — GitHub Actions CI/CD for S3 + CloudFront

```yaml
# .github/workflows/deploy-aws.yml
name: Deploy to S3 + CloudFront

on:
  push:
    branches: [main]

jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - name: Configure AWS credentials
        uses: aws-actions/configure-aws-credentials@v4
        with:
          aws-access-key-id: ${{ secrets.AWS_ACCESS_KEY_ID }}
          aws-secret-access-key: ${{ secrets.AWS_SECRET_ACCESS_KEY }}
          aws-region: us-east-1

      - name: Upload to S3
        run: |
          aws s3 cp usgs-streamflow-dashboard.html \
            s3://${{ secrets.S3_BUCKET_NAME }}/ \
            --content-type "text/html" \
            --cache-control "public, max-age=3600"

      - name: Invalidate CloudFront cache
        run: |
          aws cloudfront create-invalidation \
            --distribution-id ${{ secrets.CLOUDFRONT_DISTRIBUTION_ID }} \
            --paths "/*"
```

Store `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `S3_BUCKET_NAME`, and `CLOUDFRONT_DISTRIBUTION_ID` as GitHub repository secrets (Settings → Secrets and variables → Actions).

**Minimum IAM policy for the deploy user:**

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"],
      "Resource": "arn:aws:s3:::your-dashboard-bucket-name/*"
    },
    {
      "Effect": "Allow",
      "Action": "cloudfront:CreateInvalidation",
      "Resource": "arn:aws:cloudfront::YOUR_ACCOUNT_ID:distribution/YOUR_DISTRIBUTION_ID"
    }
  ]
}
```

---

## 3. Custom Domain Setup

These steps apply regardless of hosting platform.

### Step 1 — Get your platform's target hostname

| Platform | Target |
|----------|--------|
| GitHub Pages | `YOUR_USERNAME.github.io` |
| Netlify | shown in Site Settings → Domain management |
| Cloudflare Pages | `YOUR-PROJECT.pages.dev` |
| AWS CloudFront | `dXXXXXXXXXXXX.cloudfront.net` |

### Step 2 — Add DNS records

**For a subdomain** (e.g., `dashboard.yourdomain.com`):
```
Type:  CNAME
Name:  dashboard
Value: [platform hostname from above]
TTL:   300   ← use a low TTL during initial setup; raise to 3600 afterward
```

**For a root/apex domain** (e.g., `yourdomain.com`):
Use an ALIAS or ANAME record if your DNS provider supports it (Route 53, Cloudflare, and DNSimple all do). Otherwise, redirect the apex to `www` at the registrar level and CNAME `www` to the platform.

### Step 3 — Configure the domain on the platform

**GitHub Pages**: Settings → Pages → Custom domain → enter domain → Save. GitHub provisions a Let's Encrypt certificate automatically; check "Enforce HTTPS" once it appears.

**Netlify**: Site Settings → Domain management → Add custom domain. Certificate provisioned automatically via Let's Encrypt.

**AWS CloudFront**: Add the domain to the `Aliases` field in the distribution config with an attached ACM certificate in `us-east-1` (see Step 3 and Step 5 in section 2C).

### Step 4 — Verify

```bash
dig dashboard.yourdomain.com CNAME +short
curl -sI https://dashboard.yourdomain.com | head -5
```

Expect `HTTP/2 200` and a `strict-transport-security` header once everything is live.

---

## 4. HTTPS and Security Headers

### HTTPS

HTTPS is automatic and free on all recommended platforms:

| Platform | Certificate Authority | Auto-Renewal |
|----------|----------------------|--------------|
| GitHub Pages | Let's Encrypt | Yes |
| Netlify | Let's Encrypt | Yes |
| Cloudflare Pages | Cloudflare CA | Yes |
| AWS CloudFront | AWS ACM | Yes |

All platforms enforce TLS 1.2 minimum. CloudFront with `TLSv1.2_2021` and Cloudflare both support TLS 1.3.

### Recommended Security Headers

#### Content-Security-Policy

```
Content-Security-Policy:
  default-src 'self';
  script-src 'self' 'unsafe-inline';
  style-src 'self' 'unsafe-inline' https://fonts.googleapis.com;
  font-src https://fonts.gstatic.com;
  connect-src https://waterservices.usgs.gov;
  img-src 'self' data:;
  frame-ancestors 'none';
  base-uri 'self';
  form-action 'none'
```

**Rationale by directive:**

| Directive | Why |
|-----------|-----|
| `script-src 'unsafe-inline'` | Required — D3.js is bundled inline in the HTML file |
| `style-src 'unsafe-inline'` | Required — D3 sets inline styles on SVG elements |
| `style-src https://fonts.googleapis.com` | Required — Google Fonts stylesheet |
| `font-src https://fonts.gstatic.com` | Required — Google Fonts loads font files from a separate origin |
| `connect-src https://waterservices.usgs.gov` | Restricts `fetch` to the USGS endpoints only |
| `frame-ancestors 'none'` | Prevents clickjacking (same effect as `X-Frame-Options: DENY`) |
| `form-action 'none'` | App has no forms; prevents any injected form from submitting externally |

> **Note on `unsafe-inline`:** For a read-only data visualization tool with no user authentication and no user-supplied content written to the DOM, `unsafe-inline` is an acceptable trade-off. If you later extract the inline JavaScript to a separate `.js` file, you can remove it and tighten the CSP significantly.

#### Strict-Transport-Security (HSTS)

```
Strict-Transport-Security: max-age=31536000; includeSubDomains; preload
```

Start with `max-age=300` while testing, then increase to `31536000` (1 year) once confirmed. Only add `preload` after that — it is difficult to undo and requires submission to [hstspreload.org](https://hstspreload.org).

#### Additional Headers

```
X-Content-Type-Options: nosniff
X-Frame-Options: SAMEORIGIN
Referrer-Policy: strict-origin-when-cross-origin
Permissions-Policy: geolocation=(), microphone=(), camera=(), payment=()
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Resource-Policy: same-origin
```

### Verifying Headers

```bash
curl -sI https://dashboard.yourdomain.com \
  | grep -Ei "(content-security|strict-transport|x-content|x-frame|referrer)"
```

Free online scanners:
- [securityheaders.com](https://securityheaders.com) — grades response headers
- [observatory.mozilla.org](https://observatory.mozilla.org) — comprehensive HTTP Observatory

---

## 5. Future-Proofing: Adding a Backend

The most likely future additions are a Node.js proxy to cache USGS responses, a data persistence layer, or user authentication for saved stations. Here is the upgrade path from each option.

### From GitHub Pages

GitHub Pages serves only static files. The moment a backend is added, a migration is required.

**Upgrade path:** Move to Netlify (serverless functions), Render.com, Railway, or Fly.io. Your HTML file, git repository, and domain remain unchanged — you only add infrastructure alongside it.

### From Netlify

Netlify has a built-in upgrade path via Netlify Functions (AWS Lambda under the hood).

**Upgrade path:**

1. Create `netlify/functions/usgs-proxy.js`:
   ```javascript
   const https = require('https');

   exports.handler = async (event) => {
     const usgsPath = event.path.replace('/.netlify/functions/usgs-proxy', '');
     const usgsUrl = `https://waterservices.usgs.gov${usgsPath}?${event.rawQuery}`;
     // fetch and return with caching headers
   };
   ```
2. Update the frontend JS to call `/.netlify/functions/usgs-proxy/...` instead of `https://waterservices.usgs.gov/...`
3. No new infrastructure, no DNS changes, no platform migration

For more complex backends (persistent storage, auth), add environment variables for secrets in Netlify's dashboard and consider a separate service for the database layer.

### From AWS S3 + CloudFront

AWS is architected for this evolution. The canonical path:

1. Deploy a Node.js service on ECS Fargate, Lambda + API Gateway, or Elastic Beanstalk
2. Add a second CloudFront origin pointing to your API
3. Add a CloudFront cache behavior: `Path: /api/*` → your API origin; `Path: /*` → S3 origin

Zero changes to the frontend deployment. You extend infrastructure alongside it rather than replacing it.

---

## 6. File Reference

| File | Purpose |
|------|---------|
| `usgs-streamflow-dashboard.html` | The entire application — the only file that needs to be deployed |
| `netlify.toml` | Netlify build config, security headers, and root URL redirect (commit to repo root) |
| `.github/workflows/deploy.yml` | GitHub Actions workflow for GitHub Pages |
| `.github/workflows/deploy-aws.yml` | GitHub Actions workflow for S3 + CloudFront |

---

*Applies to USGS Streamflow Dashboard v0.16 — single-file static application*
