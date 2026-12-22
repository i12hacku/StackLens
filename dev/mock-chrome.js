// Dev-only: fakes the bits of the chrome.* API the popup/report use, and builds a real
// report by running the actual collector + detector against this preview page.
import { collectPageData } from '../src/collector.js';
import { detect, getCollectorSpec } from '../src/detector.js';
import { securityChecks } from '../src/shared/format.js';
import { parseCrtSh, registrableDomain } from '../src/shared/subdomains.js';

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

// Fake crt.sh rows, run through the real parser. Add ?subdomains=error|ratelimit|empty|many
// to the preview URL to see the other states.
function fakeCrtSh(domain) {
  const mode = new URLSearchParams(location.search).get('subdomains');
  if (mode === 'error') throw new Error('crt.sh is down or overloaded right now (HTTP 503). Try again later.');
  if (mode === 'ratelimit') throw new Error('crt.sh is rate limiting requests. Wait a minute and try again.');
  if (mode === 'empty') return [];
  const labels = ['www', 'api', 'app', 'docs', 'status', 'mail', 'cdn', 'staging', 'dev.api', 'auth', 'blog', 'shop', 'admin', 'grafana.internal', 'vpn', 'beta'];
  const rows = [
    { common_name: domain, name_value: `${domain}\nwww.${domain}` },
    { common_name: `*.${domain}`, name_value: `*.${domain}\nAPI.${domain}\nsecurity@${domain}` },
    ...labels.map((l) => ({ common_name: `${l}.${domain}`, name_value: `${l}.${domain}` })),
    { common_name: `${domain}.attacker.test`, name_value: `${domain}.attacker.test` },
  ];
  if (mode === 'many') for (let i = 0; i < 1500; i++) rows.push({ common_name: `host-${i}.${domain}`, name_value: `host-${i}.${domain}` });
  return rows;
}

const subdomainCache = new Map();
async function mockSubdomains(msg) {
  const domain = registrableDomain(msg.hostname);
  if (!domain) throw new Error(`Subdomains can’t be looked up for “${msg.hostname}”.`);
  if (msg.type === 'getSubdomains') return subdomainCache.get(domain) || null;
  await new Promise((r) => setTimeout(r, 900));
  const rows = fakeCrtSh(domain);
  const result = { domain, names: parseCrtSh(rows, domain), fetchedAt: new Date().toISOString(), source: 'crt.sh', certificates: rows.length };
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
