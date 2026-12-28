// The security policy of the site, and what the pages must respect for it to hold.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const read = file => readFileSync(path.join(root, file), 'utf8');
const pages = ["index.html", "online.html", "local.html", "calls.html", "meeting.html", "office.html", "office-connect.html"];
const policy = read('_headers').match(/Content-Security-Policy: (.+)/)[1];
const directive = name => policy.match(new RegExp(`(?:^|; )${name} ([^;]+)`))?.[1] ?? null;

test('the policy only runs scripts served by this site', () => {
  assert.equal(directive('default-src'), "'self'");
  assert.doesNotMatch(directive('script-src'), /unsafe|https?:|\*/);
  assert.equal(directive('object-src'), "'none'");
});

test('no page writes a handler in its HTML, and a script written in a page is allowed by its hash only', () => {
  for (const page of pages) {
    const html = read(page);
    assert.doesNotMatch(html, /\son[a-z]+\s*=\s*["']/, page);
    for (const [, body] of html.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([^]*?)<\/script>/g)) {
      const hash = `'sha256-${createHash('sha256').update(body).digest('base64')}'`;
      assert.ok(directive('script-src').includes(hash), `${page}: a script written in the page is not allowed by the policy. Move it to a file, or add ${hash} to _headers.`);
    }
  }
});

test('no page loads a script or a stylesheet from another site', () => {
  for (const page of pages) assert.doesNotMatch(read(page), /<(script|link)[^>]+(src|href)=["']https?:/, page);
});

test('the version is declared', () => {
  assert.match(JSON.parse(read('package.json')).version, /^\d+\.\d+\.\d+$/);
});
