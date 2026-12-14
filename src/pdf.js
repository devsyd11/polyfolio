// PDF layer: readers accept the %PDF header anywhere in the first 1024 bytes
// and count every offset from it. They find the index by searching the last
// 1024 bytes for "startxref". So the header goes in the JPEG comment, the
// objects go after the image, and "startxref ... %%EOF" goes in the ZIP comment.
//
// Any input PDF is loaded with pdf-lib and every object is written out again
// one by one, so we know where each one lands and can write a fresh index.

import { PDFDocument, PDFName, PDFStream } from 'pdf-lib';
import { concat, latin1 } from './bytes.js';

export const PDF_HEADER = '%PDF-1.7\n%\xe2\xe3\xcf\xd3\n';

/** Load a PDF and return its objects in a form we can relocate. */
export async function loadPdf(bytes) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: true });
  const { context } = doc;
  if (context.trailerInfo.Encrypt) throw new Error('encrypted PDFs are not supported');
  const objects = [];
  for (const [ref, obj] of context.enumerateIndirectObjects()) {
    if (obj instanceof PDFStream) {
      const type = obj.dict.get(PDFName.of('Type'));
      // Cross-reference streams are replaced by our own index.
      if (type === PDFName.of('XRef')) continue;
    }
    const buf = new Uint8Array(obj.sizeInBytes());
    obj.copyBytesInto(buf, 0);
    objects.push({ num: ref.objectNumber, gen: ref.generationNumber, bytes: buf });
  }
  objects.sort((a, b) => a.num - b.num);
  const trailer = {
    root: context.trailerInfo.Root?.toString(),
    info: context.trailerInfo.Info?.toString(),
    id: context.trailerInfo.ID?.toString(),
  };
  if (!trailer.root) throw new Error('PDF has no document catalog (/Root)');
  return { objects, trailer, pages: doc.getPageCount() };
}

/**
 * Serialize the objects starting `base` bytes after the PDF header, followed by
 * the xref table and trailer. Returns the bytes and the xref offset.
 */
export function writeBody({ objects, trailer }, base) {
  const parts = [];
  const offsets = new Map();
  let pos = base;
  for (const o of objects) {
    const head = latin1(`${o.num} ${o.gen} obj\n`);
    const tail = latin1('\nendobj\n');
    offsets.set(o.num, { pos, gen: o.gen });
    parts.push(head, o.bytes, tail);
    pos += head.length + o.bytes.length + tail.length;
  }
  const size = Math.max(0, ...objects.map((o) => o.num)) + 1;
  let xref = `xref\n0 ${size}\n`;
  for (let n = 0; n < size; n++) {
    const e = offsets.get(n);
    xref += e ? `${String(e.pos).padStart(10, '0')} ${String(e.gen).padStart(5, '0')} n \n` : '0000000000 65535 f \n';
  }
  xref += `trailer\n<< /Size ${size} /Root ${trailer.root}`;
  if (trailer.info) xref += ` /Info ${trailer.info}`;
  if (trailer.id) xref += ` /ID ${trailer.id}`;
  xref += ' >>\n';
  parts.push(latin1(xref));
  return { bytes: concat(parts), xrefOffset: pos };
}

/** The tail readers look for: it must be in the last 1024 bytes of the file. */
export const pdfTail = (xrefOffset) => latin1(`\nstartxref\n${xrefOffset}\n%%EOF\n`);

/** A normal standalone copy of the same PDF, for the ZIP layer. */
export function standalonePdf(pdf) {
  const head = latin1(PDF_HEADER);
  const { bytes, xrefOffset } = writeBody(pdf, head.length);
  return concat([head, bytes, pdfTail(xrefOffset)]);
}
