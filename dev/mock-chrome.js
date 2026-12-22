// Dev-only: fakes the bits of the chrome.* API the popup/report use, and builds a real
// report by running the actual collector + detector against this preview page.
import { collectPageData } from '../src/collector.js';
import { detect, getCollectorSpec } from '../src/detector.js';
import { securityChecks } from '../src/shared/format.js';
import { SOURCES, parseSource, mergeSourceResults, sourceErrorMessage, registrableDomain } from '../src/shared/subdomains.js';

// ---- Fake "website" signals on this page ----
window.jQuery = { fn: { jquery: '3.4.1' } };
window.__NEXT_DATA__ = { props: {} };
window.next = { version: '15.0.3' };
window.dataLayer = [];
window.google_tag_manager = {};
window.Stripe = function () {};
const root = document.createElement('div');
root.id = '__next';
root['__reactContainer$x1y2'] = {};
root.className = 'flex md:hidden text-slate-700';
document.body.append(root);
for (const [name, content] of [['generator', 'WordPress 6.5.2'], ['og:title', 'Demo']]) {
  const m = document.createElement('meta');
  m.name = name;
  m.content = content;
  document.head.append(m);
}

const fakeHeaders = {
  server: 'nginx/1.25.3',
  'cf-ray': '8f00-LHR',
  'x-powered-by': 'PHP/8.2.12',
  'strict-transport-security': 'max-age=31536000',
  'content-encoding': 'br',
};

function buildReport() {
  const page = collectPageData(getCollectorSpec());
  // Simulate script URLs the page "loaded"
  page.scripts.push('https://www.googletagmanager.com/gtm.js?id=GTM-ABC', 'https://js.stripe.com/v3/', 'https://demo.test/_next/static/chunks/main.js');
  const technologies = detect({ ...page, headers: fakeHeaders, cookies: ['_ga', 'laravel_session', 'XSRF-TOKEN'] });
  return {
    id: 'preview',
    url: 'https://demo.example.com/pricing',
    hostname: 'demo.example.com',
    title: 'Demo – Pricing',
    scannedAt: new Date().toISOString(),
    extensionVersion: '0.1.0-dev',
    technologies,
    server: { statusCode: 200, ip: '104.16.0.1', protocol: page.perf?.protocol, headersSource: 'mock', headers: fakeHeaders },
    performance: page.perf,
    page: page.pageStats,
    security: securityChecks(fakeHeaders, 'https://demo.example.com/'),
  };
}

// Fake answers from each subdomain source, run through the real parsers. Add
// ?subdomains=partial|error|empty|many|manual to the preview URL to see the other states
// (manual = auto lookup switched off).
const subMode = new URLSearchParams(location.search).get('subdomains');
function fakeSourceBody(id, d) {
  const many = subMode === 'many' ? Array.from({ length: 1500 }, (_, i) => `host-${i}.${d}`) : [];
  if (subMode === 'empty') return { crtsh: [], certspotter: [], hackertarget: 'No records found', wayback: '', urlscan: { results: [] }, rapiddns: '<table></table>' }[id];
  switch (id) {
    case 'crtsh':
      return [
        { common_name: d, name_value: `${d}\nwww.${d}` },
        { common_name: `*.${d}`, name_value: `*.${d}\nAPI.${d}\nsecurity@${d}` },
        ...['app', 'docs', 'status', 'auth', ...many.map((h) => h.split('.')[0])].map((l) => ({ common_name: `${l}.${d}`, name_value: `${l}.${d}` })),
        { common_name: `${d}.attacker.test`, name_value: `${d}.attacker.test` },
      ];
    case 'certspotter':
      return [{ dns_names: [d, `www.${d}`, `shop.${d}`, `auth.${d}`] }];
    case 'hackertarget':
      return [`mail.${d},10.0.0.1`, `vpn.${d},10.0.0.2`, `www.${d},10.0.0.3`].join('\n');
    case 'wayback':
      return [`http://blog.${d}/`, `https://Blog.${d}/2019/post`, `http://beta.${d}:8080/`, `http://old-shop.${d}/cart`].join('\n');
    case 'urlscan':
      return { results: [{ page: { domain: `cdn.${d}` }, task: { domain: d } }, { page: { domain: `staging.${d}` } }] };
    case 'rapiddns':
      return `<table><tr><td>dev.api.${d}</td><td>grafana.internal.${d}</td><td>admin.${d}</td></tr></table>`;
  }
}

const subdomainCache = new Map();
const settings = { autoSubdomains: subMode !== 'manual' };
async function mockSubdomains(msg) {
  const domain = registrableDomain(msg.hostname);
  if (!domain) throw new Error(`Subdomains can’t be looked up for “${msg.hostname}”.`);
  if (msg.type === 'getSubdomains') return subdomainCache.get(domain) || null;
  if (!msg.refresh && subdomainCache.has(domain)) return { ...subdomainCache.get(domain), cached: true };
  await new Promise((r) => setTimeout(r, 1200));
  const failures = {
    error: { crtsh: { timedOut: true }, certspotter: { status: 429 }, hackertarget: { status: 429 }, wayback: { status: 503 }, urlscan: { status: 401 }, rapiddns: { offline: true } },
    partial: { hackertarget: 'daily free limit reached', urlscan: { status: 429 }, rapiddns: { status: 403 } },
  }[subMode] || {};
  const outcomes = SOURCES.map((x) => {
    const f = failures[x.id];
    if (f) return { id: x.id, name: x.name, ok: false, error: typeof f === 'string' ? f : sourceErrorMessage(f) };
    return { id: x.id, name: x.name, ok: true, names: parseSource(x, fakeSourceBody(x.id, domain), domain) };
  });
  const result = mergeSourceResults(domain, outcomes);
  subdomainCache.set(domain, result);
  return result;
}

let report;
window.chrome = {
  tabs: {
    query: async () => [{ id: 1, url: 'https://demo.example.com/pricing' }],
    create: ({ url }) => console.log('[mock] open', url),
  },
  runtime: {
    getURL: (p) => `/${p}`,
    sendMessage: async (msg) => {
      await new Promise((r) => setTimeout(r, 300));
      report ||= buildReport();
      if (msg.type === 'getHistory') return { ok: true, data: [report] };
      if (msg.type === 'getSettings') return { ok: true, data: { ...settings } };
      if (msg.type === 'setSettings') return { ok: true, data: Object.assign(settings, msg.settings) };
      if (msg.type === 'getSubdomains' || msg.type === 'findSubdomains') {
        try {
          return { ok: true, data: await mockSubdomains(msg) };
        } catch (err) {
          return { ok: false, error: err.message };
        }
      }
      return { ok: true, data: report };
    },
  },
};
window.__stacklensPreviewReport = () => (report ||= buildReport());
