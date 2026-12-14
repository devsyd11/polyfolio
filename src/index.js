// Assemble one file that is a JPEG, a PDF, an HTML page and a ZIP at once.
//
//   offset   what                          read by
//   0        FF D8 + COM segment           image viewers skip the comment
//              <!-- %PDF-1.7 -->           PDF readers: header in first 1 KB
//              <meta charset><style><!--   browsers: start of the page
//            photo data ... FF D9          image viewers stop here
//            --> website <plaintext>       browsers
//            PDF objects + xref table      PDF readers
//            ZIP entries + directory       ZIP tools
//   end      ZIP end record                ZIP tools read the end first
//              comment: startxref %%EOF    PDF readers read the end first

import { concat, indexOf, latin1, utf8 } from './bytes.js';
import { withComment } from './jpeg.js';
import { commentBreaker, htmlBody, htmlHead } from './html.js';
import { loadPdf, PDF_HEADER, pdfTail, standalonePdf, writeBody } from './pdf.js';
import { buildZip } from './zip.js';

export { verify } from './verify.js';

/**
 * @param {object} input
 * @param {Uint8Array | ((attempt: number) => Promise<Uint8Array>)} input.photo
 *   A JPEG, or a function that encodes one. If the image data happens to contain
 *   "-->" (which would break the HTML layer), the function is called again with
 *   attempt 1, 2, ... so it can re-encode at a slightly different quality.
 * @param {string} input.html  A single-file web page (everything inlined).
 * @param {Uint8Array} input.pdf  Any unencrypted PDF.
 * @param {{name: string, data: Uint8Array}[]} [input.files]  Extra files for the ZIP layer.
 * @param {string} [input.readme]  Text for README.txt in the ZIP layer.
 * @param {string} [input.title]  Title for the browser tab.
 * @param {string} [input.background]  Page background colour, shown while the page loads.
 */
export async function buildPolyglot({ photo, html, pdf, files = [], readme, title, background } = {}) {
  if (!photo || !html || !pdf) throw new Error('photo, html and pdf are all required');

  const pdfDoc = await loadPdf(pdf);
  const payload = concat([utf8('<!--\n'), latin1(PDF_HEADER), utf8('-->'), utf8(htmlHead())]);
  const pdfStart = 6 + indexOf(payload, '%PDF'); // before the payload: FF D8 FF FE len len

  // Wrap the photo; re-encode if its data would close the HTML comment early.
  let jpegBytes;
  let imageEnd;
  let photoBytes;
  for (let attempt = 0; ; attempt++) {
    photoBytes = typeof photo === 'function' ? await photo(attempt) : photo;
    const w = withComment(photoBytes, payload);
    if (commentBreaker(w.jpeg.subarray(w.comEnd, w.imageEnd)) < 0) {
      jpegBytes = w.jpeg;
      imageEnd = w.imageEnd;
      break;
    }
    if (typeof photo !== 'function' || attempt >= 20) {
      throw new Error('the photo data contains "-->", which would break the HTML layer; re-encode it (any small quality change works)');
    }
  }

  const htmlPart = htmlBody(html, { title: title ?? /<title>([^<]*)<\/title>/i.exec(html)?.[1] ?? '', background });
  const prefix = concat([jpegBytes, htmlPart]);
  const { bytes: pdfBody, xrefOffset } = writeBody(pdfDoc, prefix.length - pdfStart);

  const zipFiles = [
    ...(readme ? [{ name: 'README.txt', data: utf8(readme) }] : []),
    { name: 'site.html', data: utf8(html) },
    { name: 'resume.pdf', data: standalonePdf(pdfDoc) },
    { name: 'photo.jpg', data: photoBytes },
    ...files,
  ];
  const zip = buildZip(zipFiles, prefix.length + pdfBody.length);
  const bytes = concat([prefix, pdfBody, zip.body, zip.eocd(pdfTail(xrefOffset))]);

  return {
    bytes,
    layout: {
      pdfHeader: pdfStart,
      imageEnd,
      htmlEnd: prefix.length,
      pdfEnd: prefix.length + pdfBody.length,
      zipEnd: bytes.length,
      pdfPages: pdfDoc.pages,
      zipFiles: zipFiles.map((f) => f.name),
    },
  };
}
