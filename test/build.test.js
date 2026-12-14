import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { buildPolyglot, verify } from '../src/index.js';
import { slimFonts } from '../src/capture.js';

const fixture = (p) => new Uint8Array(readFileSync(new URL(`fixtures/${p}`, import.meta.url)));
const html = readFileSync(new URL('fixtures/page.html', import.meta.url), 'utf8');
const latin = (b) => Buffer.from(b).toString('latin1');

test('every layer passes the strict checks', async () => {
  const { bytes } = await buildPolyglot({ photo: fixture('photo.jpg'), pdf: fixture('resume.pdf'), html, readme: 'hi' });
  for (const r of verify(bytes)) assert.ok(r.ok, `${r.layer}: ${r.detail}`);
  assert.deepEqual([...bytes.subarray(0, 2)], [0xff, 0xd8], 'starts as a JPEG');
  assert.ok(latin(bytes.subarray(0, 1024)).includes('%PDF-1.7'), 'PDF header in the first 1 KB');
  assert.match(latin(bytes.subarray(-1024)), /startxref\s+\d+\s+%%EOF\s*$/, 'PDF tail at the end');
});

test('the site is framed in standards mode, sandboxed, and the rest is hidden', async () => {
  const { bytes } = await buildPolyglot({ photo: fixture('photo.jpg'), pdf: fixture('resume.pdf'), html });
  const s = latin(bytes);
  assert.match(s, /<iframe id="pf-site"[^>]*sandbox="[^"]*"[^>]*srcdoc="&lt;!DOCTYPE html>/, 'srcdoc starts with a doctype');
  assert.ok(!/sandbox="[^"]*allow-scripts/.test(s), 'scripts are never allowed');
  assert.ok(s.indexOf('<plaintext hidden>') > s.indexOf('</iframe>'));
});

test('a photo that would break the HTML comment is re-encoded', async () => {
  const good = fixture('photo.jpg');
  // Same JPEG with "-->" planted in an APP15 segment: the first attempt must be rejected.
  const app = Buffer.concat([Buffer.from([0xff, 0xef, 0x00, 0x05]), Buffer.from('-->')]);
  const bad = new Uint8Array(Buffer.concat([good.subarray(0, 2), app, good.subarray(2)]));
  const attempts = [];
  const { bytes } = await buildPolyglot({
    photo: async (n) => { attempts.push(n); return n === 0 ? bad : good; },
    pdf: fixture('resume.pdf'), html,
  });
  assert.deepEqual(attempts, [0, 1]);
  assert.ok(verify(bytes).every((r) => r.ok));
  await assert.rejects(buildPolyglot({ photo: bad, pdf: fixture('resume.pdf'), html }), /-->/);
});

test('zip entries hold clean copies of each layer', async () => {
  const photo = fixture('photo.jpg');
  const { bytes } = await buildPolyglot({ photo, pdf: fixture('resume.pdf'), html, readme: 'hello' });
  const b = Buffer.from(bytes);
  const read = (name) => {
    const at = b.indexOf(Buffer.concat([Buffer.from('PK\x01\x02', 'latin1')]), 0);
    for (let p = at; p > 0 && b.readUInt32LE(p) === 0x02014b50; p += 46 + b.readUInt16LE(p + 28) + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32)) {
      if (b.toString('utf8', p + 46, p + 46 + b.readUInt16LE(p + 28)) !== name) continue;
      const local = b.readUInt32LE(p + 42);
      const data = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28);
      const raw = b.subarray(data, data + b.readUInt32LE(p + 20));
      return b.readUInt16LE(p + 10) === 8 ? inflateRawSync(raw) : raw;
    }
  };
  assert.equal(read('README.txt').toString(), 'hello');
  assert.equal(read('site.html').toString(), html);
  assert.deepEqual(new Uint8Array(read('photo.jpg')), photo);
  assert.equal(read('resume.pdf').subarray(0, 8).toString(), '%PDF-1.7');
});

test('slimFonts drops unused scripts and merges weights of one file', () => {
  const face = (w, range, src = 'url(a.woff2)') => `@font-face{font-family:'X';font-weight:${w};src:${src};unicode-range:${range}}`;
  const css = face(400, 'U+0000-00FF') + face(700, 'U+0000-00FF') + face(400, 'U+0400-045F') + face(400, 'U+1F00-1FFF', 'url(b.woff2)');
  const out = slimFonts(css, 'Hello');
  assert.equal((out.match(/@font-face/g) || []).length, 1);
  assert.match(out, /font-weight: 400 700/);
});
