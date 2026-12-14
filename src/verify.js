// Read a finished file back the way each kind of program would, and report
// whether every layer holds up. These checks follow the formats strictly
// (no "repair" fallbacks), so a pass means readers need not guess.

import { inflateRawSync } from 'node:zlib';
import { crc32, indexOf, lastIndexOf, toLatin1 } from './bytes.js';
import { parseJpeg } from './jpeg.js';
import { commentBreaker } from './html.js';

function check(name, fn) {
  try {
    return { layer: name, ok: true, detail: fn() };
  } catch (e) {
    return { layer: name, ok: false, detail: e.message };
  }
}

function jpegLayer(b) {
  const eoi = parseJpeg(b);
  return `image data ends at byte ${eoi + 2} of ${b.length}`;
}

function pdfLayer(b) {
  const start = indexOf(b.subarray(0, 1024), '%PDF-');
  if (start < 0) throw new Error('no %PDF- header in the first 1024 bytes');
  const tailFrom = Math.max(0, b.length - 1024);
  const tail = toLatin1(b, tailFrom);
  const m = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(tail);
  if (!m) throw new Error('no "startxref ... %%EOF" in the last 1024 bytes');
  const xref = start + Number(m[1]);
  const text = toLatin1(b, xref, Math.min(b.length, xref + 64));
  const head = /^xref\s+0\s+(\d+)\s+/.exec(text);
  if (!head) throw new Error(`startxref points at byte ${xref}, which is not an xref table`);
  const size = Number(head[1]);
  const table = toLatin1(b, xref + head[0].length, xref + head[0].length + size * 20 + 512);
  let used = 0;
  for (let n = 0; n < size; n++) {
    const entry = table.substr(n * 20, 20);
    const e = /^(\d{10}) (\d{5}) ([nf])/.exec(entry);
    if (!e) throw new Error(`xref entry ${n} is malformed`);
    if (e[3] !== 'n') continue;
    const at = start + Number(e[1]);
    const expect = `${n} ${Number(e[2])} obj`;
    if (toLatin1(b, at, at + expect.length) !== expect) throw new Error(`object ${n} is not at the offset the index gives`);
    used++;
  }
  const trailer = table.slice(size * 20);
  if (!/^trailer\s*<<[\s\S]*\/Root \d+ \d+ R/.test(trailer)) throw new Error('trailer has no /Root');
  return `header at byte ${start}, ${used} objects all where the index says`;
}

function htmlLayer(b) {
  const head = toLatin1(b, 0, 1024);
  if (!/<meta charset="utf-8">/.test(head)) throw new Error('no <meta charset> in the first 1024 bytes');
  const open = head.lastIndexOf('<!--') + 4;
  const close = commentBreaker(b.subarray(open));
  if (close < 0) throw new Error('the comment hiding the image is never closed');
  const plain = indexOf(b, '<plaintext hidden>', open + close);
  if (plain < 0) throw new Error('no <plaintext> to hide the PDF and ZIP bytes');
  const imageEnd = parseJpeg(b) + 2;
  if (open + close !== imageEnd) throw new Error(`the comment closes at byte ${open + close}, not right after the image (${imageEnd})`);
  return `page runs from byte ${imageEnd} to ${plain}`;
}

function zipLayer(b) {
  const eocd = lastIndexOf(b, 'PK\x05\x06', b.length - 22);
  if (eocd < 0) throw new Error('no ZIP end record');
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const count = dv.getUint16(eocd + 10, true);
  const cdOff = dv.getUint32(eocd + 16, true);
  const commentLen = dv.getUint16(eocd + 20, true);
  if (eocd + 22 + commentLen !== b.length) throw new Error('ZIP comment length does not reach the end of the file');
  let p = cdOff;
  const names = [];
  for (let i = 0; i < count; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error(`central directory entry ${i} is not where expected`);
    const method = dv.getUint16(p + 10, true);
    const crc = dv.getUint32(p + 16, true);
    const csize = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true);
    const mlen = dv.getUint16(p + 30, true);
    const klen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nlen));
    if (dv.getUint32(local, true) !== 0x04034b50) throw new Error(`${name}: local header missing`);
    const dataAt = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
    const raw = b.subarray(dataAt, dataAt + csize);
    const data = method === 8 ? inflateRawSync(raw) : raw;
    if (crc32(data) !== crc) throw new Error(`${name}: checksum mismatch`);
    names.push(name);
    p += 46 + nlen + mlen + klen;
  }
  return `${count} files, all checksums match (${names.join(', ')})`;
}

/** Check every layer of a polyglot. Returns [{layer, ok, detail}]. */
export function verify(bytes) {
  return [
    check('jpg', () => jpegLayer(bytes)),
    check('pdf', () => pdfLayer(bytes)),
    check('html', () => htmlLayer(bytes)),
    check('zip', () => zipLayer(bytes)),
  ];
}
