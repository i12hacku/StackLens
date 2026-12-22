import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeHostname,
  registrableDomain,
  parseCrtSh,
  crtShUrl,
  crtShErrorMessage,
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

test('crtShUrl wildcards the domain', () => {
  assert.equal(crtShUrl('example.co.uk'), 'https://crt.sh/?q=%25.example.co.uk&output=json');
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
  assert.throws(() => parseCrtSh({ error: 'x' }, 'example.com'), /unexpected/);
  assert.deepEqual(parseCrtSh([], 'example.com'), []);
});

test('crtShErrorMessage explains each failure', () => {
  assert.match(crtShErrorMessage({ timedOut: true }), /too long/);
  assert.match(crtShErrorMessage({ status: 429 }), /rate limiting/);
  assert.match(crtShErrorMessage({ status: 503 }), /down or overloaded/);
  assert.match(crtShErrorMessage({ status: 500 }), /internal error/);
  assert.match(crtShErrorMessage({ status: 404 }), /HTTP 404/);
  assert.match(crtShErrorMessage({ offline: true }), /Couldn’t reach/);
  assert.match(crtShErrorMessage({ badBody: true }), /isn’t a list/);
});

test('isFresh uses the cache timestamp', () => {
  const now = Date.parse('2026-01-02T00:00:00Z');
  assert.equal(isFresh({ fetchedAt: '2026-01-01T12:00:00Z' }, now), true);
  assert.equal(isFresh({ fetchedAt: '2025-12-31T00:00:00Z' }, now), false);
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
  const subdomains = { domain: 'example.com', names: ['example.com', 'api.example.com'], fetchedAt: '2026-01-01T00:00:00Z', source: 'crt.sh' };
  assert.deepEqual(JSON.parse(toJSON(report, { subdomains })).subdomains.names, subdomains.names);
  assert.equal(JSON.parse(toJSON(report)).subdomains, undefined);
  const md = toMarkdown(report, { subdomains });
  assert.match(md, /## Subdomains \(2\)/);
  assert.match(md, /- api\.example\.com/);
  assert.doesNotMatch(toMarkdown(report), /## Subdomains/);
});
