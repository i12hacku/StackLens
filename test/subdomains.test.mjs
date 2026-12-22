import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeHostname,
  registrableDomain,
  parseCrtSh,
  sourceErrorMessage,
  SOURCES,
  parseSource,
  extractHostnames,
  mergeSourceResults,
  SourceError,
  isFresh,
  filterHostnames,
} from '../src/shared/subdomains.js';
import { toJSON, toMarkdown } from '../src/shared/format.js';

test('normalizeHostname lowercases, strips wildcards and trailing dots', () => {
  assert.equal(normalizeHostname('*.Example.COM'), 'example.com');
  assert.equal(normalizeHostname('  API.example.com. '), 'api.example.com');
  assert.equal(normalizeHostname('*.*.dev.example.com'), 'dev.example.com');
  assert.equal(normalizeHostname('_dmarc.example.com'), '_dmarc.example.com');
});

test('normalizeHostname rejects things that are not hostnames', () => {
  for (const bad of ['', 'localhost', 'admin@example.com', 'https://example.com', '1.2.3.4', 'a..b.com', '-x.example.com', 'x-.example.com', 'exa mple.com', null, 42]) {
    assert.equal(normalizeHostname(bad), null, String(bad));
  }
});

test('registrableDomain handles plain and multi-part suffixes', () => {
  assert.equal(registrableDomain('www.shop.example.co.uk'), 'example.co.uk');
  assert.equal(registrableDomain('example.co.uk'), 'example.co.uk');
  assert.equal(registrableDomain('demo.example.com'), 'example.com');
  assert.equal(registrableDomain('Example.COM.'), 'example.com');
  assert.equal(registrableDomain('a.b.c.example.com.au'), 'example.com.au');
  assert.equal(registrableDomain('www.uni.ac.lk'), 'uni.ac.lk');
  assert.equal(registrableDomain('docs.octocat.github.io'), 'octocat.github.io');
  assert.equal(registrableDomain('my-app.vercel.app'), 'my-app.vercel.app');
});

test('registrableDomain returns null where a lookup makes no sense', () => {
  for (const bad of ['localhost', '127.0.0.1', '[::1]', 'example.com:8080', 'co.uk', 'github.io', '', undefined]) {
    assert.equal(registrableDomain(bad), null, String(bad));
  }
});

const source = (id) => SOURCES.find((x) => x.id === id);

test('six sources, all keyless, with expected URLs', () => {
  assert.deepEqual(SOURCES.map((x) => x.name), ['crt.sh', 'Cert Spotter', 'HackerTarget', 'Wayback Machine', 'URLScan', 'RapidDNS']);
  assert.equal(source('crtsh').url('example.co.uk'), 'https://crt.sh/?q=%25.example.co.uk&output=json');
  for (const x of SOURCES) assert.match(x.url('example.com'), /^https:\/\/[^/]+\/.*example\.com/);
});

test('parseCrtSh dedupes, strips wildcards, lowercases, filters and sorts', () => {
  const rows = [
    { common_name: 'example.com', name_value: 'example.com\nwww.example.com' },
    { common_name: '*.example.com', name_value: '*.example.com\nAPI.example.com' },
    { common_name: 'mail.example.com', name_value: 'mail.example.com\nadmin@example.com' },
    { common_name: 'evil-example.com', name_value: 'evil-example.com\nexample.com.attacker.net' },
    { common_name: 'beta.dev.example.com', name_value: 'beta.dev.example.com' },
    null,
    { name_value: 42 },
  ];
  assert.deepEqual(parseCrtSh(rows, 'example.com'), ['example.com', 'api.example.com', 'beta.dev.example.com', 'mail.example.com', 'www.example.com']);
});

test('parseCrtSh rejects non-array responses', () => {
  assert.throws(() => parseCrtSh({ error: 'x' }, 'example.com'), SourceError);
  assert.deepEqual(parseCrtSh([], 'example.com'), []);
});

test('sourceErrorMessage explains each failure', () => {
  assert.match(sourceErrorMessage({ timedOut: true }), /too long/);
  assert.match(sourceErrorMessage({ status: 429 }), /rate limited/);
  assert.match(sourceErrorMessage({ status: 503 }), /down or overloaded/);
  assert.match(sourceErrorMessage({ status: 500 }), /internal error/);
  assert.match(sourceErrorMessage({ status: 403 }), /refused the request/);
  assert.match(sourceErrorMessage({ status: 404 }), /HTTP 404/);
  assert.match(sourceErrorMessage({ offline: true }), /couldn’t be reached/);
  assert.match(sourceErrorMessage({ badBody: true }), /isn’t a list/);
});

test('Cert Spotter parser reads dns_names', () => {
  const rows = [{ dns_names: ['example.com', '*.example.com', 'shop.example.com'] }, { dns_names: ['other.org'] }, {}];
  assert.deepEqual(parseSource(source('certspotter'), rows, 'example.com'), ['example.com', 'shop.example.com']);
  assert.throws(() => parseSource(source('certspotter'), { code: 'rate_limited' }, 'example.com'), SourceError);
});

test('HackerTarget parser reads host,ip lines and its in-band errors', () => {
  const text = 'www.example.com,93.184.216.34\nmail.example.com,1.2.3.4\nexample.com,93.184.216.34\n';
  assert.deepEqual(parseSource(source('hackertarget'), text, 'example.com'), ['example.com', 'mail.example.com', 'www.example.com']);
  assert.throws(() => parseSource(source('hackertarget'), 'API count exceeded - Increase Quota with Membership', 'example.com'), /daily free limit/);
  assert.throws(() => parseSource(source('hackertarget'), 'error check your search parameter', 'example.com'), SourceError);
  assert.deepEqual(parseSource(source('hackertarget'), 'No records found', 'example.com'), []);
});

test('Wayback parser takes hosts from archived URLs', () => {
  const text = 'http://www.example.com/\nhttps://Blog.Example.com:443/post?id=1\nhttp://user@ftp.example.com/x\nhttp://example.com.evil.net/\n\n';
  assert.deepEqual(parseSource(source('wayback'), text, 'example.com'), ['blog.example.com', 'ftp.example.com', 'www.example.com']);
});

test('URLScan parser reads page and task domains', () => {
  const data = { results: [{ page: { domain: 'app.example.com' }, task: { domain: 'example.com' } }, { page: { domain: 'cdn.other.net' } }] };
  assert.deepEqual(parseSource(source('urlscan'), data, 'example.com'), ['example.com', 'app.example.com']);
  assert.throws(() => parseSource(source('urlscan'), { message: 'nope' }, 'example.com'), SourceError);
});

test('RapidDNS parser pulls hostnames out of HTML', () => {
  const html = '<table><tr><td>API.example.com</td><td><a href="/subdomain/x">dev.api.example.com</a></td></tr><td>example.community</td><td>notexample.com</td><td>example.com.evil.net</td></table>';
  assert.deepEqual(parseSource(source('rapiddns'), html, 'example.com'), ['api.example.com', 'dev.api.example.com']);
  assert.deepEqual(extractHostnames('Visit www.example.com.', 'example.com'), ['www.example.com']);
});

test('mergeSourceResults unions names and keeps per-source status', () => {
  const merged = mergeSourceResults(
    'example.com',
    [
      { id: 'a', name: 'A', ok: true, names: ['www.example.com', 'example.com'] },
      { id: 'b', name: 'B', ok: false, error: 'rate limited, try again in a minute' },
      { id: 'c', name: 'C', ok: true, names: ['api.example.com', 'www.example.com'] },
    ],
    '2026-01-01T00:00:00Z',
  );
  assert.deepEqual(merged.names, ['example.com', 'api.example.com', 'www.example.com']);
  assert.deepEqual(merged.sources.map((x) => [x.name, x.ok, x.count ?? x.error]), [['A', true, 2], ['B', false, 'rate limited, try again in a minute'], ['C', true, 2]]);
});

test('mergeSourceResults throws when every source failed', () => {
  assert.throws(
    () => mergeSourceResults('example.com', [{ id: 'a', name: 'crt.sh', ok: false, error: 'took too long to answer' }, { id: 'b', name: 'URLScan', ok: false, error: 'couldn’t be reached' }]),
    /None of the sources answered\. crt\.sh took too long to answer; URLScan couldn’t be reached\./,
  );
});

test('isFresh uses the cache timestamp', () => {
  const now = Date.parse('2026-01-02T00:00:00Z');
  assert.equal(isFresh({ fetchedAt: '2026-01-01T12:00:00Z', sources: [] }, now), true);
  assert.equal(isFresh({ fetchedAt: '2025-12-31T00:00:00Z', sources: [] }, now), false);
  assert.equal(isFresh({ fetchedAt: '2026-01-01T12:00:00Z' }, now), false, 'old crt.sh-only entries are refetched');
  assert.equal(isFresh(null, now), false);
});

test('filterHostnames matches substrings case-insensitively', () => {
  assert.deepEqual(filterHostnames(['api.example.com', 'www.example.com'], 'API'), ['api.example.com']);
  assert.equal(filterHostnames(['a.b'], '  ').length, 1);
});

test('exports include subdomains when provided', () => {
  const report = {
    hostname: 'www.example.com',
    url: 'https://www.example.com/',
    title: 'Ex',
    scannedAt: '2026-01-01T00:00:00Z',
    technologies: [],
    security: { checks: [] },
  };
  const subdomains = {
    domain: 'example.com',
    names: ['example.com', 'api.example.com'],
    fetchedAt: '2026-01-01T00:00:00Z',
    sources: [{ id: 'crtsh', name: 'crt.sh', ok: true, count: 2 }, { id: 'urlscan', name: 'URLScan', ok: false, error: 'rate limited, try again in a minute' }],
  };
  assert.deepEqual(JSON.parse(toJSON(report, { subdomains })).subdomains.names, subdomains.names);
  assert.equal(JSON.parse(toJSON(report)).subdomains, undefined);
  const md = toMarkdown(report, { subdomains });
  assert.match(md, /## Subdomains \(2\)/);
  assert.match(md, /- api\.example\.com/);
  assert.match(md, /Sources: crt\.sh \(2\), URLScan \(failed: rate limited, try again in a minute\)\./);
  assert.doesNotMatch(toMarkdown(report), /## Subdomains/);
});
