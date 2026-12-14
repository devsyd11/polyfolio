// Lay out resume content (from capture.js resumeData) as a clean, text-based
// PDF: real selectable text in standard fonts, clickable links, the owner's
// photo in a circle, and as many pages as the content needs.

import {
  PDFDocument, PDFName, PDFString, StandardFonts, rgb,
  pushGraphicsState, popGraphicsState, moveTo, appendBezierCurve, closePath, clip, endPath,
} from 'pdf-lib';

const PAGE = { w: 612, h: 792 }; // US Letter
const M = { x: 54, top: 56, bottom: 60 };
const INK = rgb(0.1, 0.1, 0.12);
const MUTED = rgb(0.36, 0.37, 0.41);
const ACCENT = rgb(0, 0.45, 0.55);
const RULE = rgb(0.82, 0.82, 0.84);

// Sections a resume usually leads with.
const ORDER = [/experience|work|employment|career|jobs?/i, /education|school|studies/i, /skills?|stack|tools|tech/i];
const rank = (title) => {
  const i = ORDER.findIndex((re) => re.test(title));
  return i < 0 ? ORDER.length : i;
};

/**
 * @param {object} data  {name, headline, summary, contacts[{label,url}], sections[{title,note,items[{title,subtitle,meta,text,url}],tags[]}], source}
 * @param {object} [opts]
 * @param {Uint8Array} [opts.photo]  a JPEG of the owner, drawn in a circle
 * @returns {Promise<Uint8Array>}
 */
export async function renderResume(data, { photo } = {}) {
  const doc = await PDFDocument.create();
  doc.setTitle(`${data.name || 'Resume'} – Resume`);
  if (data.name) doc.setAuthor(data.name);
  doc.setCreator('polyfolio');
  doc.setProducer('polyfolio');
  doc.setSubject(`Generated from ${data.source}`);

  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const image = photo ? await doc.embedJpg(photo).catch(() => null) : null;

  // Standard fonts only cover Windows-1252; swap or drop anything else.
  const SWAP = { '→': '->', '←': '<-', '✓': '', '↗': '', '—': '—', '−': '-', ' ': ' ' };
  const cache = new Map();
  const safe = (s) => [...(s || '')].map((ch) => {
    if (cache.has(ch)) return cache.get(ch);
    let out = SWAP[ch] ?? ch;
    try { font.encodeText(out); } catch { out = ''; }
    cache.set(ch, out);
    return out;
  }).join('');

  let page;
  let y;
  const newPage = () => {
    page = doc.addPage([PAGE.w, PAGE.h]);
    y = PAGE.h - M.top;
  };
  const need = (h) => { if (y - h < M.bottom) newPage(); };

  function link(x, yy, w, h, url) {
    if (!url) return;
    const annot = doc.context.obj({
      Type: 'Annot', Subtype: 'Link', Rect: [x, yy - 2, x + w, yy + h], Border: [0, 0, 0],
      A: { Type: 'Action', S: 'URI', URI: PDFString.of(url) },
    });
    const ref = doc.context.register(annot);
    const annots = page.node.lookup(PDFName.of('Annots'));
    if (annots) annots.push(ref);
    else page.node.set(PDFName.of('Annots'), doc.context.obj([ref]));
  }

  function text(s, { x = M.x, size = 10, f = font, color = INK, url } = {}) {
    s = safe(s);
    page.drawText(s, { x, y, size, font: f, color });
    const w = f.widthOfTextAtSize(s, size);
    link(x, y, w, size, url);
    return w;
  }

  function wrap(s, size, width, f = font) {
    const words = safe(s).split(/\s+/).filter(Boolean);
    const lines = [];
    let cur = '';
    for (const w of words) {
      const next = cur ? `${cur} ${w}` : w;
      if (f.widthOfTextAtSize(next, size) > width && cur) {
        lines.push(cur);
        cur = w;
      } else cur = next;
    }
    if (cur) lines.push(cur);
    return lines;
  }

  function para(s, { x = M.x, size = 10, width = PAGE.w - M.x - x, color = INK, gap = 3 } = {}) {
    for (const line of wrap(s, size, width)) {
      need(size + gap);
      text(line, { x, size, color });
      y -= size + gap;
    }
  }

  function right(s, { size = 9, color = MUTED } = {}) {
    s = safe(s);
    const w = font.widthOfTextAtSize(s, size);
    page.drawText(s, { x: PAGE.w - M.x - w, y, size, font, color });
    return w;
  }

  newPage();

  // Header: photo on the right, name and headline on the left.
  const d = 76;
  const textWidth = PAGE.w - 2 * M.x - (image ? d + 18 : 0);
  if (image) {
    const px = PAGE.w - M.x - d;
    const py = PAGE.h - M.top - d + 18;
    const r = d / 2;
    const cx = px + r;
    const cy = py + r;
    const k = 0.5523 * r;
    // Cover the circle. Portrait photos get a slight zoom toward the upper
    // middle, where a face usually is.
    const portrait = image.height > image.width * 1.1;
    const scale = Math.max(d / image.width, d / image.height) * (portrait ? 1.3 : 1);
    const iw = image.width * scale;
    const ih = image.height * scale;
    page.pushOperators(
      pushGraphicsState(),
      moveTo(cx + r, cy),
      appendBezierCurve(cx + r, cy + k, cx + k, cy + r, cx, cy + r),
      appendBezierCurve(cx - k, cy + r, cx - r, cy + k, cx - r, cy),
      appendBezierCurve(cx - r, cy - k, cx - k, cy - r, cx, cy - r),
      appendBezierCurve(cx + k, cy - r, cx + r, cy - k, cx + r, cy),
      closePath(), clip(), endPath(),
    );
    // Cover the circle, aligned to the top (faces are usually in the upper part).
    const focusY = portrait ? 0.36 : 0.5; // fraction from the top
    const top = Math.min(cy + r + (ih * focusY - r), cy + r + ih - d); // keep the circle filled
    page.drawImage(image, { x: cx - iw / 2, y: Math.max(top, cy + r) - ih, width: iw, height: ih });
    page.pushOperators(popGraphicsState());
  }

  for (const line of wrap(data.name || '', 24, textWidth, bold)) {
    text(line, { size: 24, f: bold });
    y -= 26;
  }
  if (data.headline) {
    for (const line of wrap(data.headline, 11, textWidth)) {
      text(line, { size: 11, color: MUTED });
      y -= 15;
    }
  }
  y -= 2;
  // Contacts, separated by dots, wrapping as needed; each one is a link.
  {
    const size = 9;
    const sep = '  ·  ';
    let x = M.x;
    const max = M.x + textWidth;
    data.contacts.forEach((c, i) => {
      const label = safe(c.label);
      const w = font.widthOfTextAtSize(label, size);
      const sw = i ? font.widthOfTextAtSize(sep, size) : 0;
      if (i && x + sw + w > max) {
        y -= 13;
        x = M.x;
      } else if (i) {
        page.drawText(sep, { x, y, size, font, color: MUTED });
        x += sw;
      }
      text(label, { x, size, color: ACCENT, url: c.url });
      x += w;
    });
    y -= 13;
  }
  if (image) y = Math.min(y, PAGE.h - M.top - d + 4);
  y -= 14;

  if (data.summary) {
    para(data.summary, { size: 10, color: INK, gap: 4 });
    y -= 10;
  }

  // Sections, experience-like ones first.
  const sections = [...data.sections].sort((a, b) => rank(a.title) - rank(b.title));
  for (const s of sections) {
    need(48);
    text(s.title.toUpperCase(), { size: 10, f: bold, color: ACCENT });
    if (s.note) right(s.note, { size: 8.5 });
    page.drawLine({ start: { x: M.x, y: y - 5 }, end: { x: PAGE.w - M.x, y: y - 5 }, thickness: 0.6, color: RULE });
    y -= 22;

    for (const it of s.items) {
      const detailed = it.text || it.subtitle;
      if (detailed) {
        need(40);
        const metaW = it.meta ? font.widthOfTextAtSize(safe(it.meta), 9) + 12 : 0;
        const lines = wrap(it.title, 11, PAGE.w - 2 * M.x - metaW, bold);
        lines.forEach((line, i) => {
          text(line, { size: 11, f: bold, url: it.url });
          if (i === 0 && it.meta) right(it.meta);
          y -= 14;
        });
        if (it.subtitle) {
          text(it.subtitle, { size: 10, color: MUTED });
          y -= 14;
        }
        if (it.text) para(it.text, { size: 10, gap: 3 });
        y -= 8;
      } else {
        const metaW = it.meta ? font.widthOfTextAtSize(safe(it.meta), 9) + 12 : 0;
        const lines = wrap(it.title, 10, PAGE.w - 2 * M.x - 12 - metaW);
        need(lines.length * 13 + 2);
        lines.forEach((line, i) => {
          if (i === 0) text('•', { size: 10, color: MUTED });
          text(line, { x: M.x + 12, size: 10, url: it.url });
          if (i === 0 && it.meta) right(it.meta);
          y -= 13;
        });
        y -= 2;
      }
    }
    if (s.tags.length) para(s.tags.join('  ·  '), { size: 10 });
    y -= 12;
  }

  // Footer on every page.
  const pages = doc.getPages();
  pages.forEach((p, i) => {
    const note = safe(`Generated from ${data.source} · this PDF is one layer of a polyglot file: rename it to .jpg, .html or .zip`);
    p.drawText(note, { x: M.x, y: 30, size: 7.5, font, color: MUTED });
    if (pages.length > 1) {
      const n = `${i + 1} / ${pages.length}`;
      p.drawText(n, { x: PAGE.w - M.x - font.widthOfTextAtSize(n, 7.5), y: 30, size: 7.5, font, color: MUTED });
    }
  });

  return doc.save({ useObjectStreams: false });
}
