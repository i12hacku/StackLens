// Passive subdomain discovery helpers: registrable-domain derivation, hostname normalization,
// the public sources we ask, and parsers for their answers. Pure functions, no chrome.* or DOM.

export const SUBDOMAIN_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

// Common multi-label public suffixes, plus a few hosting platforms where every customer gets
// their own subdomain (user.github.io belongs to that user, not to GitHub). Not the full
// Public Suffix List, but enough for the sites people usually scan.
const MULTI_PART_SUFFIXES = new Set(
  [
    // United Kingdom
    'co.uk', 'org.uk', 'me.uk', 'ltd.uk', 'plc.uk', 'net.uk', 'ac.uk', 'gov.uk', 'sch.uk', 'nhs.uk', 'police.uk',
    // Australia and New Zealand
    'com.au', 'net.au', 'org.au', 'edu.au', 'gov.au', 'asn.au', 'id.au',
    'co.nz', 'net.nz', 'org.nz', 'govt.nz', 'ac.nz', 'school.nz',
    // Asia
    'co.jp', 'ne.jp', 'or.jp', 'ac.jp', 'go.jp', 'ad.jp', 'ed.jp', 'gr.jp', 'lg.jp',
    'co.kr', 'or.kr', 'ne.kr', 'go.kr', 'ac.kr', 're.kr',
    'com.cn', 'net.cn', 'org.cn', 'gov.cn', 'edu.cn', 'ac.cn',
    'com.hk', 'org.hk', 'net.hk', 'edu.hk', 'gov.hk',
    'com.tw', 'org.tw', 'net.tw', 'edu.tw', 'gov.tw',
    'com.sg', 'org.sg', 'net.sg', 'edu.sg', 'gov.sg',
    'co.in', 'net.in', 'org.in', 'firm.in', 'gen.in', 'ind.in', 'ac.in', 'edu.in', 'gov.in', 'res.in',
    'com.lk', 'org.lk', 'net.lk', 'edu.lk', 'gov.lk', 'ac.lk',
    'com.my', 'net.my', 'org.my', 'edu.my', 'gov.my',
    'co.id', 'or.id', 'ac.id', 'go.id', 'web.id',
    'co.th', 'in.th', 'ac.th', 'go.th', 'or.th',
    'com.ph', 'net.ph', 'org.ph', 'edu.ph', 'gov.ph',
    'com.vn', 'net.vn', 'org.vn', 'edu.vn', 'gov.vn',
    'com.pk', 'net.pk', 'org.pk', 'edu.pk', 'gov.pk',
    'com.bd', 'org.bd', 'net.bd', 'edu.bd', 'gov.bd',
    'co.il', 'org.il', 'net.il', 'ac.il', 'gov.il',
    'com.sa', 'net.sa', 'org.sa', 'edu.sa', 'gov.sa',
    'com.tr', 'net.tr', 'org.tr', 'edu.tr', 'gov.tr',
    // Americas
    'com.br', 'net.br', 'org.br', 'edu.br', 'gov.br',
    'com.mx', 'org.mx', 'net.mx', 'edu.mx', 'gob.mx',
    'com.ar', 'net.ar', 'org.ar', 'edu.ar', 'gob.ar',
    'com.co', 'net.co', 'org.co', 'edu.co', 'gov.co',
    'com.pe', 'org.pe', 'net.pe', 'edu.pe', 'gob.pe',
    'co.ve', 'com.ve',
    // Africa and Europe
    'co.za', 'org.za', 'net.za', 'gov.za', 'ac.za', 'edu.za',
    'com.ng', 'org.ng', 'gov.ng', 'edu.ng',
    'co.ke', 'or.ke', 'ac.ke', 'go.ke',
    'com.eg', 'org.eg', 'edu.eg', 'gov.eg',
    'com.ua', 'org.ua', 'net.ua', 'gov.ua', 'edu.ua',
    'com.pl', 'net.pl', 'org.pl',
    'com.es', 'org.es', 'nom.es',
    'co.at', 'or.at', 'gv.at', 'ac.at',
    'com.gr', 'com.cy', 'com.mt', 'com.ru', 'com.de',
    // Hosting platforms (customer subdomains are separate sites)
    'github.io', 'gitlab.io', 'pages.dev', 'workers.dev', 'vercel.app', 'netlify.app',
    'herokuapp.com', 'web.app', 'firebaseapp.com', 'appspot.com', 'blogspot.com',
    'azurewebsites.net', 'cloudfront.net', 'fly.dev', 'onrender.com', 'glitch.me', 'repl.co',
  ],
);

const LABEL = /^(?!-)[a-z0-9_-]{1,63}(?<!-)$/;

/**
 * Lowercase a hostname, drop a trailing dot and any leading "*." wildcard, and check it's a
 * plausible DNS name. Returns null for anything else (emails, URLs, IPs with ports, junk).
 */
export function normalizeHostname(input) {
  if (typeof input !== 'string') return null;
  let host = input.trim().toLowerCase();
  while (host.startsWith('*.')) host = host.slice(2);
  if (host.endsWith('.')) host = host.slice(0, -1);
  if (!host || host.length > 253) return null;
  const labels = host.split('.');
  if (labels.length < 2) return null;
  if (!labels.every((l) => LABEL.test(l))) return null;
  if (/^\d+$/.test(labels[labels.length - 1])) return null; // IPv4 or numeric TLD
  return host;
}

const isIPv4 = (s) => /^\d{1,3}(\.\d{1,3}){3}$/.test(s);

/**
 * The part of a hostname someone can register: www.shop.example.co.uk -> example.co.uk.
 * Returns null for IP addresses, localhost and single-label names.
 */
export function registrableDomain(hostname) {
  if (typeof hostname !== 'string') return null;
  const raw = hostname.trim().toLowerCase().replace(/\.$/, '');
  if (!raw || raw.includes(':') || raw.startsWith('[') || isIPv4(raw)) return null;
  const host = normalizeHostname(raw);
  if (!host) return null;
  const labels = host.split('.');
  // Longest matching suffix wins (e.g. a 3-label platform suffix before a 2-label one).
  for (let n = Math.min(3, labels.length - 1); n >= 2; n--) {
    const suffix = labels.slice(-n).join('.');
    if (MULTI_PART_SUFFIXES.has(suffix)) return labels.slice(-(n + 1)).join('.');
  }
  if (MULTI_PART_SUFFIXES.has(host)) return null; // the suffix itself, e.g. "co.uk"
  return labels.slice(-2).join('.');
}

const inDomain = (host, base) => host === base || host.endsWith(`.${base}`);

/** Normalize, keep only names under `domain`, de-duplicate and sort. */
export function cleanHostnames(values, domain) {
  const base = normalizeHostname(domain);
  if (!base) throw new TypeError(`Not a valid domain: ${domain}`);
  const names = new Set();
  for (const value of values) {
    const host = normalizeHostname(value);
    if (host && inDomain(host, base)) names.add(host);
  }
  return sortHostnames([...names], base);
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Pull every hostname under `domain` out of free text or HTML. */
export function extractHostnames(text, domain) {
  const base = normalizeHostname(domain);
  if (!base) throw new TypeError(`Not a valid domain: ${domain}`);
  const re = new RegExp(`(?<![a-z0-9_.-])((?:[a-z0-9_*-]+\\.)*${escapeRe(base)})(?![a-z0-9_-]|\\.[a-z0-9])`, 'gi');
  return cleanHostnames(String(text ?? '').match(re) || [], base);
}

/** A source answered, but not with something we can use. The message is shown to the user. */
export class SourceError extends Error {}

const expectArray = (data) => {
  if (!Array.isArray(data)) throw new SourceError('sent back something that isn’t a list of results');
  return data;
};

/**
 * Public sources that need no API key. Each one: how to ask (url, format) and how to read the
 * answer (parse -> hostnames, before cleaning). All are passive: they search data others
 * collected (certificates, crawls, scans); nothing touches the target's servers.
 */
export const SOURCES = [
  {
    id: 'crtsh',
    name: 'crt.sh',
    kind: 'Certificate logs',
    timeoutMs: 30000,
    format: 'json',
    url: (d) => `https://crt.sh/?q=${encodeURIComponent(`%.${d}`)}&output=json`,
    parse: (rows) => expectArray(rows).flatMap((r) => (r && typeof r === 'object' ? [r.common_name, ...String(r.name_value ?? '').split(/\s+/)] : [])),
  },
  {
    id: 'certspotter',
    name: 'Cert Spotter',
    kind: 'Certificate logs',
    format: 'json',
    url: (d) => `https://api.certspotter.com/v1/issuances?domain=${encodeURIComponent(d)}&include_subdomains=true&expand=dns_names`,
    parse: (rows) => expectArray(rows).flatMap((r) => (Array.isArray(r?.dns_names) ? r.dns_names : [])),
  },
  {
    id: 'hackertarget',
    name: 'HackerTarget',
    kind: 'DNS records',
    format: 'text',
    url: (d) => `https://api.hackertarget.com/hostsearch/?q=${encodeURIComponent(d)}`,
    parse: (text) => {
      const body = String(text).trim();
      // Errors come back as HTTP 200 with a one-line message.
      if (/api count exceeded|quota/i.test(body)) throw new SourceError('daily free limit reached');
      if (/^error\b/i.test(body)) throw new SourceError(body.slice(0, 120));
      if (/no records found/i.test(body)) return [];
      return body.split(/\r?\n/).map((line) => line.split(',')[0]);
    },
  },
  {
    id: 'wayback',
    name: 'Wayback Machine',
    kind: 'Web archive',
    format: 'text',
    url: (d) => `https://web.archive.org/cdx/search/cdx?url=${encodeURIComponent(`*.${d}`)}&fl=original&collapse=urlkey&limit=20000`,
    parse: (text) =>
      String(text)
        .split(/\r?\n/)
        .map((line) => line.trim().match(/^(?:[a-z][a-z0-9+.-]*:\/\/)?(?:[^@/]*@)?([^/:?#\s]+)/i)?.[1]),
  },
  {
    id: 'urlscan',
    name: 'URLScan',
    kind: 'Public scans',
    format: 'json',
    url: (d) => `https://urlscan.io/api/v1/search/?q=${encodeURIComponent(`domain:${d}`)}&size=100`,
    parse: (data) => {
      if (!data || !Array.isArray(data.results)) throw new SourceError('sent back something that isn’t a list of results');
      return data.results.flatMap((r) => [r?.page?.domain, r?.task?.domain]);
    },
  },
  {
    id: 'rapiddns',
    name: 'RapidDNS',
    kind: 'DNS records',
    format: 'html',
    url: (d) => `https://rapiddns.io/subdomain/${encodeURIComponent(d)}?full=1`,
    // Web page, not an API: take every hostname under the domain that appears in it.
    parse: (html, domain) => extractHostnames(html, domain),
  },
];

export const SOURCE_NAMES = SOURCES.map((s) => s.name);

/** Run one source's parser on its raw answer and clean the names. */
export function parseSource(source, body, domain) {
  return cleanHostnames(source.parse(body, domain).filter(Boolean), domain);
}

/** Back-compat helper for crt.sh rows (used by tests and the dev mock). */
export function parseCrtSh(rows, domain) {
  return parseSource(SOURCES[0], rows, domain);
}

/** Apex first, then alphabetical. */
export function sortHostnames(names, apex) {
  return [...names].sort((a, b) => (a === apex ? -1 : b === apex ? 1 : a.localeCompare(b)));
}

/** Short plain-language reason a source failed, e.g. "rate limited, try again in a minute". */
export function sourceErrorMessage({ status, timedOut = false, offline = false, badBody = false } = {}) {
  if (timedOut) return 'took too long to answer';
  if (offline) return 'couldn’t be reached';
  if (status === 429) return 'rate limited, try again in a minute';
  if (status === 401 || status === 403) return `refused the request (HTTP ${status})`;
  if (status === 502 || status === 503 || status === 504) return `down or overloaded (HTTP ${status})`;
  if (status >= 500) return `had an internal error (HTTP ${status})`;
  if (status && status !== 200) return `refused the lookup (HTTP ${status})`;
  if (badBody) return 'sent back something that isn’t a list of results';
  return 'failed';
}

/**
 * Merge per-source outcomes into one result. `outcomes` is
 * [{ id, name, ok: true, names } | { id, name, ok: false, error }].
 * Throws when no source answered.
 */
export function mergeSourceResults(domain, outcomes, fetchedAt = new Date().toISOString()) {
  const base = normalizeHostname(domain);
  const ok = outcomes.filter((o) => o.ok);
  if (!ok.length) {
    const reasons = outcomes.map((o) => `${o.name} ${o.error}`).join('; ');
    throw new Error(`None of the sources answered. ${reasons}.`);
  }
  const foundBy = new Map();
  for (const o of ok) for (const n of o.names) foundBy.set(n, (foundBy.get(n) || 0) + 1);
  return {
    domain: base,
    names: sortHostnames([...foundBy.keys()], base),
    fetchedAt,
    sources: outcomes.map((o) => (o.ok ? { id: o.id, name: o.name, ok: true, count: o.names.length } : { id: o.id, name: o.name, ok: false, error: o.error })),
  };
}

/** True when a cached lookup is still fresh enough to reuse. */
export function isFresh(entry, now = Date.now(), ttl = SUBDOMAIN_CACHE_TTL_MS) {
  if (!entry?.fetchedAt || !Array.isArray(entry.sources)) return false; // older single-source entries are refetched
  const age = now - new Date(entry.fetchedAt).getTime();
  return age >= 0 && age < ttl;
}

/** Filter helper for the report UI: case-insensitive substring match. */
export function filterHostnames(names, query) {
  const q = String(query || '').trim().toLowerCase();
  return q ? names.filter((n) => n.includes(q)) : names;
}
