// Passive subdomain discovery helpers: registrable-domain derivation, hostname normalization
// and parsing of crt.sh (certificate transparency) results. Pure functions, no chrome.* or DOM.

export const CRTSH_SOURCE = 'crt.sh';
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

/** crt.sh JSON search for every certificate issued to the domain or any of its subdomains. */
export function crtShUrl(domain) {
  return `https://crt.sh/?q=${encodeURIComponent(`%.${domain}`)}&output=json`;
}

/**
 * Turn crt.sh JSON rows into a sorted, de-duplicated list of hostnames under `domain`.
 * Each row has `common_name` and `name_value` (SANs separated by newlines).
 */
export function parseCrtSh(rows, domain) {
  if (!Array.isArray(rows)) throw new TypeError('crt.sh returned an unexpected response.');
  const base = normalizeHostname(domain);
  if (!base) throw new TypeError(`Not a valid domain: ${domain}`);
  const names = new Set();
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const values = [row.common_name, ...String(row.name_value ?? '').split(/\s+/)];
    for (const value of values) {
      const host = normalizeHostname(value);
      if (host && (host === base || host.endsWith(`.${base}`))) names.add(host);
    }
  }
  return sortHostnames([...names], base);
}

/** Apex first, then alphabetical. */
export function sortHostnames(names, apex) {
  return [...names].sort((a, b) => (a === apex ? -1 : b === apex ? 1 : a.localeCompare(b)));
}

/** Plain-language explanation for a failed crt.sh lookup. */
export function crtShErrorMessage({ status, timedOut = false, offline = false, badBody = false } = {}) {
  if (timedOut) return 'crt.sh took too long to answer. It is often slow for large domains; try again in a minute.';
  if (offline) return 'Couldn’t reach crt.sh. Check your connection, or crt.sh may be down.';
  if (status === 429) return 'crt.sh is rate limiting requests. Wait a minute and try again.';
  if (status === 502 || status === 503 || status === 504) return `crt.sh is down or overloaded right now (HTTP ${status}). Try again later.`;
  if (status >= 500) return `crt.sh had an internal error (HTTP ${status}). Try again later.`;
  if (status && status !== 200) return `crt.sh refused the lookup (HTTP ${status}).`;
  if (badBody) return 'crt.sh sent back something that isn’t a list of certificates. It may be overloaded; try again later.';
  return 'The subdomain lookup failed.';
}

/** True when a cached lookup is still fresh enough to reuse without asking crt.sh again. */
export function isFresh(entry, now = Date.now(), ttl = SUBDOMAIN_CACHE_TTL_MS) {
  if (!entry?.fetchedAt) return false;
  const age = now - new Date(entry.fetchedAt).getTime();
  return age >= 0 && age < ttl;
}

/** Filter helper for the report UI: case-insensitive substring match. */
export function filterHostnames(names, query) {
  const q = String(query || '').trim().toLowerCase();
  return q ? names.filter((n) => n.includes(q)) : names;
}
