// JPEG layer: the file must start with the photo's SOI marker (FF D8).
// We add a COM (comment) segment straight after SOI. Image viewers skip
// comments, so it can carry the PDF header and the start of the HTML.

import { concat } from './bytes.js';

export const MAX_COM_PAYLOAD = 0xffff - 2;

/** Check the basics and return the offset of the EOI marker (FF D9) that ends the image. */
export function parseJpeg(bytes) {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error('photo is not a JPEG (no FF D8 at the start)');
  let p = 2;
  // Walk the marker segments up to the start of scan.
  while (p < bytes.length) {
    if (bytes[p] !== 0xff) throw new Error(`JPEG: expected a marker at byte ${p}`);
    const marker = bytes[p + 1];
    if (marker === 0xff) { p++; continue; } // fill byte
    if (marker === 0xd9) return p;
    const len = (bytes[p + 2] << 8) | bytes[p + 3];
    if (marker === 0xda) { p += 2 + len; break; } // SOS: entropy-coded data follows
    p += 2 + len;
  }
  // Scan entropy-coded data. FF 00 is a stuffed byte, FF D0-D7 are restart
  // markers; another SOS (progressive JPEG) has its own header to skip.
  while (p < bytes.length - 1) {
    if (bytes[p] !== 0xff) { p++; continue; }
    const m = bytes[p + 1];
    if (m === 0x00 || (m >= 0xd0 && m <= 0xd7) || m === 0xff) { p += m === 0xff ? 1 : 2; continue; }
    if (m === 0xd9) return p;
    const len = (bytes[p + 2] << 8) | bytes[p + 3];
    p += 2 + len;
  }
  throw new Error('JPEG: no end-of-image marker (FF D9) found');
}

/** Return SOI + COM(payload) + the rest of the photo, and where the image ends. */
export function withComment(photo, payload) {
  if (payload.length > MAX_COM_PAYLOAD) {
    throw new Error(`JPEG comment holds at most ${MAX_COM_PAYLOAD} bytes; got ${payload.length}`);
  }
  const eoi = parseJpeg(photo);
  const len = payload.length + 2;
  const com = concat([new Uint8Array([0xff, 0xfe, len >> 8, len & 0xff]), payload]);
  const jpeg = concat([photo.subarray(0, 2), com, photo.subarray(2, eoi + 2)]);
  return { jpeg, comEnd: 2 + com.length, imageEnd: jpeg.length };
}
