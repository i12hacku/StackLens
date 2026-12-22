import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('manifest, package and changelog agree on the version', () => {
  const manifest = JSON.parse(read('manifest.json')).version;
  const pkg = JSON.parse(read('package.json')).version;
  assert.match(manifest, /^\d+\.\d+\.\d+$/, 'Chrome needs a plain dotted version');
  assert.equal(pkg, manifest);
  assert.match(read('CHANGELOG.md'), new RegExp(`^## \\[${manifest.replace(/\./g, '\\.')}\\]`, 'm'), 'CHANGELOG.md has no entry for this version');
});
