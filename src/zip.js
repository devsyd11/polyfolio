// ZIP layer: ZIP tools find the End Of Central Directory record (EOCD)
// at the end of the file and follow its offsets backwards. Offsets are
// absolute, so we write them for the archive's final position in the file.

import { deflateRawSync } from 'node:zlib';
import { concat, crc32, utf8 } from './bytes.js';

function dosDateTime(d = new Date()) {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time, date };
}

/**
 * Build the local entries and central directory of a ZIP that will start at
 * byte `base` of the final file. Returns `body` (entries + central directory)
 * and `eocd(comment)`, which builds the end record with a given comment.
 */
export function buildZip(files, base) {
  const { time, date } = dosDateTime();
  const locals = [];
  const central = [];
  let offset = base;
  for (const { name, data } of files) {
    const nameBytes = utf8(name);
    const deflated = deflateRawSync(data, { level: 9 });
    const stored = deflated.length >= data.length;
    const body = stored ? data : deflated;
    const crc = crc32(data);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true);
    h.setUint16(4, 20, true);
    h.setUint16(6, 0x0800, true); // names are UTF-8
    h.setUint16(8, stored ? 0 : 8, true);
    h.setUint16(10, time, true);
    h.setUint16(12, date, true);
    h.setUint32(14, crc, true);
    h.setUint32(18, body.length, true);
    h.setUint32(22, data.length, true);
    h.setUint16(26, nameBytes.length, true);
    h.setUint16(28, 0, true);
    const local = concat([new Uint8Array(h.buffer), nameBytes, body]);

    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(4, 20, true);
    c.setUint16(6, 20, true);
    c.setUint16(8, 0x0800, true);
    c.setUint16(10, stored ? 0 : 8, true);
    c.setUint16(12, time, true);
    c.setUint16(14, date, true);
    c.setUint32(16, crc, true);
    c.setUint32(20, body.length, true);
    c.setUint32(24, data.length, true);
    c.setUint16(28, nameBytes.length, true);
    c.setUint32(42, offset, true);
    central.push(concat([new Uint8Array(c.buffer), nameBytes]));

    locals.push(local);
    offset += local.length;
  }
  if (offset > 0xffffffff) throw new Error('file too large for a ZIP without ZIP64');
  const cdStart = offset;
  const cd = concat(central);
  const body = concat([...locals, cd]);

  function eocd(comment = new Uint8Array(0)) {
    if (comment.length > 0xffff) throw new Error('ZIP comment too long');
    const e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true);
    e.setUint16(8, files.length, true);
    e.setUint16(10, files.length, true);
    e.setUint32(12, cd.length, true);
    e.setUint32(16, cdStart, true);
    e.setUint16(20, comment.length, true);
    return concat([new Uint8Array(e.buffer), comment]);
  }
  return { body, eocd };
}
