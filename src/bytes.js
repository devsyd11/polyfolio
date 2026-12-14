// Small helpers for working with Uint8Arrays.

const enc = new TextEncoder();

/** Encode a string as UTF-8 bytes. */
export const utf8 = (s) => enc.encode(s);

/** Encode a string whose characters are all < 256 as one byte per character. */
export function latin1(s) {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c > 255) throw new Error(`latin1: character ${c} out of range`);
    out[i] = c;
  }
  return out;
}

/** Join byte arrays (and strings, as latin1) into one Uint8Array. */
export function concat(parts) {
  const arrays = parts.map((p) => (typeof p === 'string' ? latin1(p) : p));
  const out = new Uint8Array(arrays.reduce((n, a) => n + a.length, 0));
  let o = 0;
  for (const a of arrays) {
    out.set(a, o);
    o += a.length;
  }
  return out;
}

/** Index of `needle` (bytes or latin1 string) in `hay`, starting at `from`, or -1. */
export function indexOf(hay, needle, from = 0) {
  const n = typeof needle === 'string' ? latin1(needle) : needle;
  outer: for (let i = from; i <= hay.length - n.length; i++) {
    for (let j = 0; j < n.length; j++) if (hay[i + j] !== n[j]) continue outer;
    return i;
  }
  return -1;
}

/** Last index of `needle` in `hay` at or before `from`, or -1. */
export function lastIndexOf(hay, needle, from = hay.length) {
  const n = typeof needle === 'string' ? latin1(needle) : needle;
  outer: for (let i = Math.min(from, hay.length - n.length); i >= 0; i--) {
    for (let j = 0; j < n.length; j++) if (hay[i + j] !== n[j]) continue outer;
    return i;
  }
  return -1;
}

/** Decode bytes as latin1 (one character per byte), for searching and parsing ASCII structures. */
export function toLatin1(bytes, start = 0, end = bytes.length) {
  let s = '';
  for (let i = start; i < end; i += 0x8000) {
    s += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(end, i + 0x8000)));
  }
  return s;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/** CRC-32 as used by ZIP. */
export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
