# Changelog

All notable changes to StackLens. Versions follow [Semantic Versioning](https://semver.org/); the version lives in `manifest.json` and `package.json`, which must match.

## [0.2.0] - 2026-12-23

### Added
- Subdomain finder on the report page. It asks six public sources that need no API key at the same time (crt.sh, Cert Spotter, HackerTarget, Wayback Machine, URLScan, RapidDNS) and merges what they return. If some sources fail, the rest still count, and each source's result or error is shown.
- The lookup runs automatically when the popup or report opens (never on background page loads), is cached for 24 hours per registrable domain, and can be switched off with "Look up automatically when StackLens opens".
- Subdomain list with filter, copy and plain-text export; subdomains are included in JSON and Markdown exports.
- Popup quick-facts row: security header score, load time and subdomain count.
- Report summary tiles, a sticky jump-to bar for sections, and a meter for the security score.
- Loading skeleton and expand arrows in the popup.

### Changed
- Clearing scan history also removes saved subdomain lookups.
- README privacy section names the subdomain sources and when the domain is sent to them.

### Fixed
- Report page no longer scrolls sideways in narrow windows.

## [0.1.0] - 2026-12-22

### Added
- First release: Chrome/Edge (Manifest V3) extension that detects a site's technology stack locally from headers, cookie names, JavaScript globals and markup.
- Popup and full report page grouped into four stack layers with a per-site stack silhouette, security header checks, performance snapshot, scan history, and JSON/Markdown/PDF export.

[0.2.0]: https://github.com/i12hacku/StackLens/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/i12hacku/StackLens/releases/tag/v0.1.0
