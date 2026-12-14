// HTML layer. Browsers read the whole file as text, so the other formats'
// bytes must be hidden:
//
//   FF D8 FF FE ll ll        4-6 stray characters: hidden (visibility + size 0)
//   <!-- %PDF-1.7 ... -->    the PDF header, inside an HTML comment
//   <meta charset> <style>   must be in the first 1024 bytes to count
//   <!--                     opens a comment that hides the image data
//   ...JPEG data... FF D9
//   -->                      closes it
//   <iframe srcdoc="site">   the website, full window
//   <plaintext hidden>       everything after this (PDF, ZIP) is raw, hidden text
//
// Those stray bytes come before any <!DOCTYPE>, so the outer page is always
// in quirks mode. The site therefore lives in a full-window iframe: srcdoc
// is a document of its own, starts with <!DOCTYPE html>, and renders in
// standards mode exactly like the original. The sandbox also guarantees that
// no script runs, whatever the snapshot contains.

import { indexOf, utf8 } from './bytes.js';

/** Bytes inside an HTML comment that would end it early. */
export function commentBreaker(bytes) {
  const a = indexOf(bytes, '-->');
  const b = indexOf(bytes, '--!>');
  if (a < 0) return b;
  if (b < 0) return a;
  return Math.min(a, b);
}

/** The start of the HTML, which goes in the JPEG comment after the PDF header. */
export function htmlHead() {
  const css =
    'html,body{margin:0;height:100%;overflow:hidden;background:#fff}' +
    'body{visibility:hidden;font-size:0;line-height:0}' + // the stray bytes: not shown, not read aloud
    '#pf-site{visibility:visible;position:fixed;inset:0;width:100%;height:100%;border:0}' +
    'plaintext{display:none!important}';
  return `<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><!--`;
}

const escapeAttr = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** The rest of the HTML: close the comment, the site in its frame, then swallow what follows. */
export function htmlBody(snapshot, { title = '', background = '#fff' } = {}) {
  // Links leave the frame: open in the whole tab, unless they jump within the page.
  const site = snapshot.replace(/<a\b([^>]*?)\shref="(?!#)([^"]*)"([^>]*)>/gi, (m, a, href, b) =>
    /\starget=/i.test(a + b) ? m : `<a${a} href="${href}" target="_top"${b}>`);
  return utf8(
    `--><title>${escapeAttr(title)}</title><style>html,body{background:${background.replace(/[<>;{}]/g, '')}}</style>` +
    '<iframe id="pf-site" title="' + escapeAttr(title) + '" ' +
    'sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation" ' +
    `srcdoc="${escapeAttr(site)}"></iframe>\n<plaintext hidden>\n`,
  );
}
