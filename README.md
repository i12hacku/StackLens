# StackLens – Website Technology Detector

[![Latest release](https://img.shields.io/github/v/release/i12hacku/StackLens?label=release)](https://github.com/i12hacku/StackLens/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Manifest V3](https://img.shields.io/badge/manifest-v3-informational)

A browser extension for Chrome and Edge (Manifest V3) that shows what a website is built with: frameworks, CMS, analytics and tracking, CDN and hosting, web servers, JavaScript libraries and more. It also finds the site's subdomains and builds a report you can export.

## Features

### Detection

- **286 technologies in 29 categories**, including React, Next.js, Vue, Nuxt, Angular, Svelte, Laravel, Django, Rails, WordPress, Shopify, Webflow, Tailwind, Bootstrap, Google Analytics, GTM, Meta Pixel, Hotjar, Sentry, Stripe, Cloudflare, Fastly, CloudFront, Vercel, Netlify, nginx, Apache and more.
- **Versions** where the site exposes them (e.g. `WordPress 6.5.2`, `jQuery 3.4.1`, `Next.js 15.0.3`).
- **Evidence for every detection**: expand a technology to see why it was detected (header, cookie, global variable, script URL, DOM marker…).
- **Confidence scores** for weaker signals, plus **implied technologies** (Next.js → React, WordPress → PHP).
- **Warnings** for risky dependencies (outdated jQuery with known XSS CVEs, end-of-life AngularJS, the hijacked polyfill.io).
- **Four stack layers**: everything is grouped into frontend, third-party services, backend and infrastructure, and each site gets its own **stack silhouette**.

### Subdomain finder

- Lists names under the site's registrable domain (`www.shop.example.co.uk` → `example.co.uk`) from **six public sources that need no API key**: crt.sh, Cert Spotter, HackerTarget, Wayback Machine, URLScan and RapidDNS.
- All sources are queried at once and the results are **merged**. If some fail (rate limits, downtime), the others still count, and the report shows each source's result or error.
- Runs automatically when you open the popup or report (can be switched off), cached for 24 hours per domain.
- Filter, copy, save as text, and included in JSON/Markdown exports.
- **Passive only**: StackLens never resolves, probes or visits the names it finds.

### Popup

- Hostname, summary and stack silhouette (click a bar to jump to that layer).
- **Quick facts**: security header score, load time and subdomain count.
- Technologies by layer with a filter; expand a row for evidence and warnings.
- **Toolbar badge** with the number of technologies found on each page.

### Full report

- **Summary tiles** (technologies, security score, load time, subdomains) and a **jump-to bar** that stays at the top while you scroll.
- Per-layer tables with versions, types and evidence.
- **Server and speed**: status, IP, protocol, compression, time to first byte, load times, requests, transfer size.
- **Security headers** checklist with a score meter and version-disclosure warnings.
- Other domains the page contacted, subdomains, raw response headers, and **scan history** (last 50 sites).
- **Export** as JSON or Markdown, copy to clipboard, or print to PDF.

## Install

### From a release

1. Download **Source code (zip)** from the [latest release](https://github.com/i12hacku/StackLens/releases/latest) and unzip it.
2. Open `chrome://extensions` (or `edge://extensions`) and turn on **Developer mode**.
3. Click **Load unpacked** and select the unzipped folder (the one containing `manifest.json`).
4. Pin StackLens and open it on any website.

### From source

```bash
git clone https://github.com/i12hacku/StackLens.git
```

Then load the folder as in steps 2–4. No build step is needed; the extension is plain ES modules.

### Updating

Download the new release (or `git pull`), then click the reload icon on the StackLens card in `chrome://extensions`.

## How detection works

| Signal | Where it comes from |
| --- | --- |
| Response headers (`server`, `x-powered-by`, `cf-ray`, `x-vercel-id`…) | `chrome.webRequest` for the main document (re-fetched if the page loaded before the extension) |
| Cookies, including HttpOnly (`laravel_session`, `_ga`, `__cf_bm`…) | `chrome.cookies`. Only cookie **names** are read, never values |
| JS globals (`jQuery.fn.jquery`, `__NEXT_DATA__`, `Shopify`…) | Collector script injected into the page's main world |
| Framework internals (React fiber keys, Vue app instances, Svelte 5 version set) | Built-in runtime probes |
| HTML, meta tags, `<script src>`, every loaded resource URL, same-origin CSS | Collector script + Performance API |

Signals are matched against [`src/signatures.js`](src/signatures.js) by the pure engine in [`src/detector.js`](src/detector.js).

## Privacy

Detection runs entirely in your browser and sends no data anywhere. Scan history is kept in `chrome.storage.local` (the last 50 sites) and can be cleared from the report page. Cookie values are never read.

The one exception is the **subdomain finder**. When you open the StackLens popup or report on a site, it sends that site's registrable domain (for example `example.com`, never the full URL, path or cookies) to six public services: [crt.sh](https://crt.sh), [Cert Spotter](https://sslmate.com/certspotter/), [HackerTarget](https://hackertarget.com), the [Wayback Machine](https://web.archive.org), [URLScan](https://urlscan.io) and [RapidDNS](https://rapiddns.io). It does **not** run on pages you merely browse, only when you open StackLens, and at most once a day per domain unless you click *Check again*. The report page says this next to the results. Untick *Look up automatically when StackLens opens* to make it click-only. Results are stored in `chrome.storage.local` with the time of the lookup, and clearing history removes them too.

**Free-tier limits:** HackerTarget allows about 50 lookups a day, and URLScan and RapidDNS may refuse requests without an account. Those show as failed sources; the others still count.

## Development

```bash
npm test                      # detector, signature, subdomain and version tests (Node 20+)
npm run icons                 # regenerate icons/*.png
node scripts/dev-server.mjs   # UI preview with a mocked chrome API
```

With the dev server running, open `http://localhost:5173/dev/popup-preview.html` or `http://localhost:5173/dev/report-preview.html` to work on the UI without reloading the extension. These previews run the real collector and detector against fake signals on the preview page. The mocked subdomain lookup runs every source's real parser on fake answers. Add `?subdomains=partial`, `error`, `empty`, `many` or `manual` (auto lookup off) to the report preview URL to see the other states.

`dev/popup-preview.html` is a copy of `src/popup/popup.html` with the mock script added; update both when the popup markup changes.

### Adding a technology

Add an entry to `TECHNOLOGIES` in `src/signatures.js`:

```js
{
  name: 'Example CMS',
  cats: ['cms'],
  website: 'https://example.com',
  meta: { generator: v(/Example CMS ([\d.]+)/) },   // v() captures a version
  headers: { 'x-powered-by': /ExampleCMS/ },
  js: { ExampleCMS: '', 'ExampleCMS.version': V },  // '' = exists, V = value is the version
  cookies: { example_session: '' },
  resources: /cdn\.example-cms\.com/,
  implies: ['PHP'],
}
```

Patterns can carry a `confidence` (default 100). A technology's score is the capped sum of its matching patterns. Run `npm test` to validate categories and `implies` references.

### Adding a subdomain source

Add an entry to `SOURCES` in [`src/shared/subdomains.js`](src/shared/subdomains.js) with an `id`, `name`, `url(domain)`, `format` (`json`, `text` or `html`) and a `parse(body, domain)` that returns hostnames. Throw `SourceError` for in-band errors (such as "quota exceeded" sent with HTTP 200). Add a parser test in `test/subdomains.test.mjs`.

### Releasing

1. Bump `version` in both `manifest.json` and `package.json` (they must match; `npm test` checks this).
2. Add a section for the version to [`CHANGELOG.md`](CHANGELOG.md).
3. Commit, merge to `main` with a merge commit, then tag it: `git tag -a vX.Y.Z -m "StackLens X.Y.Z"` and `git push origin vX.Y.Z`.
4. Create a GitHub release from the tag with that version's changelog notes.

## Project layout

```
manifest.json
CHANGELOG.md
src/
  background.js        service worker: header capture, scanning, badge, history, subdomain lookups
  collector.js         injected into pages; gathers signals (must stay self-contained)
  detector.js          pure matching engine
  signatures.js        technology + category database
  shared/
    subdomains.js      subdomain sources, parsers, registrable-domain logic
    format.js          report helpers, security checks, JSON/Markdown export
    dom.js             DOM builder and stack silhouette
    base.css           design tokens and shared styles
  popup/               toolbar popup
  report/              full report + history page
dev/                   UI previews with a mocked chrome API
scripts/               icon generator, dev server
test/                  node:test suite
```

## Roadmap

### Done

- [x] **0.1.0**: local technology detection, popup, full report, security headers, scan history, exports
- [x] **0.2.0**: subdomain finder with six merged sources and auto lookup, popup quick facts, report summary tiles and jump-to bar

See [`CHANGELOG.md`](CHANGELOG.md) for details.

### Next

- [ ] **Settings page**: choose which subdomain sources to use, turn auto lookup on or off, set cache length
- [ ] **Optional API keys** for sources with higher limits (URLScan, HackerTarget)
- [ ] **Cert Spotter paging** so large domains return more than the first page
- [ ] **Show which sources found each subdomain**, and export subdomains as CSV
- [ ] **Firefox build** (`background.scripts` manifest variant)

### Later

- [ ] DNS-based detection (mail provider, nameservers) through a DNS-over-HTTPS lookup
- [ ] Compare two sites side by side
- [ ] Signature updates without publishing a new extension version
- [ ] Chrome Web Store and Edge Add-ons listings

Ideas and bug reports are welcome in [Issues](https://github.com/i12hacku/StackLens/issues).

## License

MIT
