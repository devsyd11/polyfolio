// Open a website in a headless browser and turn it into the three inputs a
// polyglot needs: a single-file HTML snapshot, a PDF, and a photo.

import { existsSync, readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const MAX_RESOURCE = 8 * 1024 * 1024;

/** Find an installed Chrome, Edge or Chromium. */
export function findBrowser() {
  const env = process.env.POLYFOLIO_CHROME || process.env.CHROME_PATH;
  if (env) return env;
  const candidates = {
    win32: [
      `${process.env.PROGRAMFILES}\\Google\\Chrome\\Application\\chrome.exe`,
      `${process.env['PROGRAMFILES(X86)']}\\Google\\Chrome\\Application\\chrome.exe`,
      `${process.env.LOCALAPPDATA}\\Google\\Chrome\\Application\\chrome.exe`,
      `${process.env['PROGRAMFILES(X86)']}\\Microsoft\\Edge\\Application\\msedge.exe`,
      `${process.env.PROGRAMFILES}\\Microsoft\\Edge\\Application\\msedge.exe`,
    ],
    darwin: [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    ],
  }[process.platform];
  for (const c of candidates ?? []) if (c && existsSync(c)) return c;
  for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge']) {
    try {
      const p = execSync(`command -v ${name}`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
      if (p) return p;
    } catch {}
  }
  throw new Error('no Chrome, Edge or Chromium found; set POLYFOLIO_CHROME to its path');
}

const EXT_TYPES = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  avif: 'image/avif', svg: 'image/svg+xml', ico: 'image/x-icon', woff2: 'font/woff2', woff: 'font/woff',
  ttf: 'font/ttf', otf: 'font/otf', css: 'text/css', pdf: 'application/pdf',
};

function guessType(url, header) {
  const h = (header || '').split(';')[0].trim().toLowerCase();
  if (h && h !== 'application/octet-stream') return h;
  const ext = new URL(url).pathname.split('.').pop().toLowerCase();
  return EXT_TYPES[ext] || h || 'application/octet-stream';
}

/**
 * Open `url` and capture it. Keep the returned object until the build is done:
 * its encodeJpeg() and checkInBrowser() use the same browser. Call close() at the end.
 */
export async function openSite(url, { viewport = { width: 1280, height: 860 }, timeout = 60000, log = () => {} } = {}) {
  const browser = await puppeteer.launch({ executablePath: findBrowser(), headless: true, args: ['--hide-scrollbars'] });
  const page = await browser.newPage();
  await page.setViewport(viewport);
  // Reduced motion: intros and typing effects skip straight to their end state.
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);

  const resources = new Map();
  page.on('response', async (r) => {
    try {
      if (r.status() >= 300 || r.request().method() !== 'GET') return;
      const body = await r.buffer();
      if (body.length <= MAX_RESOURCE) resources.set(r.url(), { type: guessType(r.url(), r.headers()['content-type']), body });
    } catch {}
  });

  // If loading fails, close the browser so the program can exit.
  const fail = async (e) => {
    await browser.close().catch(() => {});
    throw e;
  };

  log(`opening ${url}`);
  await page.goto(url, { waitUntil: 'networkidle2', timeout }).catch(fail);
  // Scroll through the page so lazy images and scroll effects load.
  await page.evaluate(async () => {
    for (let i = 0; i < 60 && window.scrollY + innerHeight < document.documentElement.scrollHeight; i++) {
      window.scrollBy(0, innerHeight * 0.8);
      await new Promise((r) => setTimeout(r, 150));
    }
    window.scrollTo(0, 0);
  }).catch(fail);
  await page.waitForNetworkIdle({ idleTime: 600, timeout: 15000 }).catch(() => {});
  await new Promise((r) => setTimeout(r, 800));

  const info = await page.evaluate(() => {
    const meta = (sel) => document.querySelector(sel)?.content;
    const cs = getComputedStyle(document.body);
    const pdfLink = [...document.querySelectorAll('a[href]')].find((a) => {
      const href = a.href.toLowerCase();
      return /\.pdf($|[?#])/.test(href) && /resume|cv|curriculum/.test(href + ' ' + a.textContent.toLowerCase());
    });
    const ogImage = meta('meta[property="og:image"]') || meta('meta[name="twitter:image"]');

    // The portfolio's main photo: usually the owner's picture near the top.
    // Score each visible image: size, words like "profile" or the owner's name
    // in its alt/class/file name, a round or square crop, and how high it sits.
    function findPrimaryPhoto() {
      const titleWords = document.title.toLowerCase().split(/[^\p{L}]+/u).filter((w) => w.length > 2);
      const largestSrc = (img) => {
        // Prefer the biggest candidate in srcset (better quality than what was rendered).
        const cands = (img.srcset || '').split(',').map((c) => c.trim().split(/\s+/)).filter((c) => c[0]);
        let best = { url: img.currentSrc || img.src, w: img.naturalWidth };
        for (const [u, d = ''] of cands) {
          const w = d.endsWith('w') ? parseInt(d, 10) : d.endsWith('x') ? parseFloat(d) * img.naturalWidth : 0;
          if (w > best.w) best = { url: new URL(u, location.href).href, w };
        }
        return best.url;
      };
      const scored = [];
      for (const img of document.images) {
        const r = img.getBoundingClientRect();
        const src = img.currentSrc || img.src;
        if (!src || r.width < 64 || r.height < 64 || img.naturalWidth < 96 || img.naturalHeight < 96) continue;
        if (/\.svg(\?|#|$)|^data:image\/svg/i.test(src)) continue;
        const cs = getComputedStyle(img);
        if (cs.visibility === 'hidden' || Number(cs.opacity) === 0) continue;
        const hay = [img.alt, img.className, img.id, src, img.parentElement?.className].join(' ').toLowerCase();
        let score = Math.min(r.width * r.height, 400 * 400) / 1000; // up to 160 for size
        if (/profile|avatar|headshot|portrait|photo|selfie|author|about|\bme\b|myself/.test(hay)) score += 150;
        if (titleWords.some((w) => hay.includes(w))) score += 150; // alt="Jane Doe"
        if (/logo|icon|badge|sprite|banner|background|\bbg\b|screenshot|thumbnail|project|mockup/.test(hay)) score -= 200;
        const round = cs.borderRadius.includes('50%') || parseFloat(cs.borderRadius) >= Math.min(r.width, r.height) * 0.3;
        if (round) score += 80;
        const ratio = r.width / r.height;
        if (ratio > 0.6 && ratio < 1.5) score += 30;
        score -= Math.max(0, r.top + scrollY - innerHeight) / 10; // further down the page counts less
        scored.push({ src: largestSrc(img), alt: img.alt, score: Math.round(score) });
      }
      scored.sort((a, b) => b.score - a.score);
      return scored[0] && scored[0].score > 100 ? scored[0] : null;
    }
    return {
      title: document.title,
      description: meta('meta[name="description"]') || meta('meta[property="og:description"]') || '',
      ogImage: ogImage ? new URL(ogImage, location.href).href : null,
      resumeUrl: pdfLink?.href ?? null,
      background: [cs.backgroundColor, getComputedStyle(document.documentElement).backgroundColor]
        .find((c) => c && c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent') || '#fff',
      finalUrl: location.href,
      primaryPhoto: findPrimaryPhoto(),
    };
  }).catch(fail);

  async function fetchResource(u) {
    if (resources.has(u)) return resources.get(u);
    try {
      const res = await fetch(u, { signal: AbortSignal.timeout(15000), headers: { 'user-agent': 'polyfolio' } });
      if (!res.ok) return null;
      const body = Buffer.from(await res.arrayBuffer());
      if (body.length > MAX_RESOURCE) return null;
      const r = { type: guessType(u, res.headers.get('content-type')), body };
      resources.set(u, r);
      return r;
    } catch {
      return null;
    }
  }

  /** The page printed to PDF, keeping its on-screen look. */
  async function printPdf() {
    await page.emulateMediaType('screen');
    // Decorations that are fixed to the screen and not clickable (grain overlays,
    // glows, custom cursors) would repeat on every page, and blur or SVG filters
    // make Chrome flatten whole pages into large images. Hide them for printing.
    await page.evaluate(() => {
      for (const el of document.querySelectorAll('body *')) {
        const cs = getComputedStyle(el);
        if (cs.position === 'fixed' && cs.pointerEvents === 'none') el.setAttribute('data-pf-print-hide', '');
        // Sticky bars would be printed wherever they were stuck; print them in place.
        else if (cs.position === 'sticky') el.setAttribute('data-pf-print-static', '');
      }
      const s = document.createElement('style');
      s.id = 'pf-print';
      s.textContent = '[data-pf-print-hide]{display:none!important}[data-pf-print-static]{position:static!important}' +
        '*{backdrop-filter:none!important;-webkit-backdrop-filter:none!important;filter:none!important}';
      document.head.append(s);
    });
    const w = viewport.width;
    const pdf = await page.pdf({
      width: `${w}px`, height: `${Math.round(w * 1.414)}px`,
      printBackground: true, margin: { top: 0, right: 0, bottom: 0, left: 0 },
    });
    await page.emulateMediaType(null);
    await page.evaluate(() => {
      document.getElementById('pf-print')?.remove();
      document.querySelectorAll('[data-pf-print-hide],[data-pf-print-static]').forEach((el) => {
        el.removeAttribute('data-pf-print-hide');
        el.removeAttribute('data-pf-print-static');
      });
    });
    return new Uint8Array(pdf);
  }

  /**
   * Read resume content from the page: name and headline (from the title),
   * a summary, contact links, and each h2 section with its items. Works on
   * structure, not on any one site's class names.
   */
  async function resumeData() {
    return page.evaluate(() => {
      const clean = (s) => (s || '').replace(/[↗↘⤴↪]/g, '').replace(/\s+/g, ' ').trim();
      // An element's own text (its direct text nodes), so "APPLE <span>arrow</span>" still counts.
      const ownText = (el) => clean([...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' '));
      const visible = (el) => {
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0;
      };
      const chrome = (el) => el.closest('nav, header, footer, form, dialog, [role="navigation"], [aria-hidden="true"]');
      const ext = (a) => a && /^https?:/.test(a.href) ? a.href : null;

      // Name and headline: "Jane Doe — Designer" / "Jane Doe | Portfolio".
      const title = document.querySelector('meta[property="og:title"]')?.content || document.title;
      const [name, ...rest] = title.split(/\s+[—–|·:-]\s+/);
      const h1 = document.querySelector('h1');
      const headline = clean(rest.join(' · ')) || (h1 ? clean(h1.innerText) : '');

      // Summary: the first real paragraph near the h1, else the meta description.
      const near = h1?.closest('section, header, main, div');
      const p = near && [...near.querySelectorAll('p')].find((x) => visible(x) && clean(x.innerText).length > 60);
      const summary = clean(p?.innerText) || document.querySelector('meta[name="description"]')?.content || '';

      // Contacts: email plus profile links, wherever they are on the page.
      const PROFILES = /(^|\.)(github|gitlab|linkedin|twitter|x|medium|dev|hashnode|behance|dribbble|youtube|stackoverflow|hackerone|bugcrowd|instagram|codepen|kaggle)\.(com|to|io|dev)$/;
      const contacts = [];
      const seen = new Set();
      for (const a of document.querySelectorAll('a[href]')) {
        let label;
        if (a.protocol === 'mailto:') label = decodeURIComponent(a.href.slice(7).split('?')[0]);
        else if (/^https?:/.test(a.protocol) && PROFILES.test(a.hostname.replace(/^www\./, ''))) {
          const host = a.hostname.replace(/^www\./, '');
          const segs = a.pathname.split('/').filter(Boolean);
          const post = segs.length > 2 || segs.some((x) => x.length > 40 || x.split('-').length > 4);
          // A blog on its own subdomain (name.medium.com): keep the blog, not each post.
          if (post && host.split('.').length > 2) label = host;
          else if (post || (!segs.length && host.split('.').length <= 2)) continue;
          else label = host + (segs.length ? '/' + segs.join('/') : '');
        } else continue;
        if (seen.has(label.toLowerCase())) continue;
        seen.add(label.toLowerCase());
        contacts.push({ label, url: a.href });
      }
      contacts.unshift({ label: location.hostname.replace(/^www\./, ''), url: location.origin });

      // Sections: every visible h2 outside navigation and footers.
      const DATE = /((?:19|20)\d{2}(?:[-/.]\d{1,2})?)(?:\s*(?:-|–|—|→|to)\s*((?:19|20)\d{2}(?:[-/.]\d{1,2})?|present|now|current))?/i;
      const MONEY = /[$€£]\s?\d[\d,.]*\s?[kKmM]?\+?/;
      const leafTexts = (root, except) => [...root.querySelectorAll('*')]
        .filter((el) => el !== except && !except?.contains(el) && visible(el))
        .map((el) => (el.tagName === 'P' ? clean(el.innerText) : ownText(el)))
        .filter(Boolean);
      const sections = [];
      for (const h2 of document.querySelectorAll('h2')) {
        if (!visible(h2) || chrome(h2)) continue;
        let box = h2.closest('section, article') || h2.parentElement;
        if (box.querySelectorAll('h2').length > 1) box = h2.parentElement;
        let title = clean(h2.innerText).replace(/\s*[[(]\d+[\])]\s*$/, '');
        // A short all-caps label above a sentence-like h2 is the better title.
        const label = [...box.querySelectorAll('p, span, div')].find((el) =>
          el.children.length === 0 && visible(el) && (el.compareDocumentPosition(h2) & Node.DOCUMENT_POSITION_FOLLOWING) &&
          /^[^a-z]{3,40}$/.test(clean(el.innerText)));
        if (label && /[.!?]$/.test(title)) {
          title = clean(label.innerText).toLowerCase().replace(/^./, (c) => c.toUpperCase()).replace(/\bi\b/g, 'I');
        }
        const sib = h2.nextElementSibling;
        const note = sib && sib.children.length === 0 && clean(sib.innerText).length < 90 ? clean(sib.innerText) : '';

        const items = [];
        const used = new Set();
        // Cards: an h3/h4 and the smallest box around it holding nothing else titled.
        for (const h of box.querySelectorAll('h3, h4')) {
          if (!visible(h)) continue;
          let root = h;
          while (root.parentElement && root.parentElement !== box && root.parentElement.querySelectorAll('h3, h4').length === 1) root = root.parentElement;
          used.add(root);
          const texts = leafTexts(root, h);
          const description = texts.filter((t) => t.length > 50).sort((a, b) => b.length - a.length)[0] || '';
          const all = texts.join(' | ');
          const date = DATE.exec(all);
          const money = MONEY.exec(all);
          const metaText = date ? [date[1], date[2]].filter(Boolean).join(' – ') : money ? money[0].trim() : '';
          const subtitle = texts.find((t) => t !== description && t.length <= 50 && /^@|^at\s/i.test(t))?.replace(/^(@|at)\s*/i, '') ||
            [...root.querySelectorAll('p')].map((x) => clean(x.innerText)).find((t) => t && t !== description && t.length <= 50) || '';
          items.push({
            title: clean(h.innerText),
            subtitle: subtitle.replace(/^(@|at)\s*/i, ''),
            meta: metaText,
            text: description,
            url: ext(root.closest('a') || root.querySelector('a')),
          });
        }
        // Rows: list items or links that are not part of a card.
        if (items.length < 12) {
          for (const row of box.querySelectorAll('li, a')) {
            if (!visible(row) || [...used].some((u) => u.contains(row) || row.contains(u))) continue;
            if (row.tagName === 'A' && row.closest('li')) continue;
            const parts = [...row.querySelectorAll('*')].filter(visible).map(ownText).filter(Boolean);
            if (!parts.length) parts.push(clean(row.innerText));
            const titleText = [...parts].sort((a, b) => b.length - a.length)[0];
            if (!titleText || titleText.length < 12) continue;
            used.add(row);
            const others = parts.filter((t) => t !== titleText);
            items.push({ title: titleText, subtitle: '', meta: others[others.length - 1] || '', text: '', url: ext(row.closest('a') || row.querySelector('a')) });
          }
        }
        // Tags: short chips, when the section has nothing else.
        let tags = [];
        if (!items.length) {
          tags = [...box.querySelectorAll('*')]
            .filter((el) => visible(el) && el !== h2 && !h2.contains(el) && el !== label)
            .map(ownText).filter((t) => t && t.length <= 30);
        }
        if (items.length || tags.length) sections.push({ title, note, items: items.slice(0, 14), tags });
      }
      return { name: clean(name), headline, summary: clean(summary), contacts, sections, source: location.href };
    });
  }

  /** A screenshot of the top of the page, as a fallback photo. */
  async function screenshot() {
    return new Uint8Array(await page.screenshot({ type: 'png' }));
  }

  /** The page as one self-contained HTML file: styles, images and fonts inlined, scripts removed. */
  async function snapshot() {
    const prepared = await page.evaluate(() => {
      const abs = (u) => { try { return new URL(u, location.href).href; } catch { return u; } };
      // Styles that live only in the CSSOM (CSS-in-JS) get written into their <style> tags.
      for (const s of document.querySelectorAll('style')) {
        if (!s.textContent.trim() && s.sheet?.cssRules?.length) {
          s.textContent = [...s.sheet.cssRules].map((r) => r.cssText).join('\n');
        }
      }
      for (const sheet of document.adoptedStyleSheets || []) {
        const s = document.createElement('style');
        s.textContent = [...sheet.cssRules].map((r) => r.cssText).join('\n');
        document.head.append(s);
      }
      for (const l of document.querySelectorAll('link[rel~="stylesheet"][href]')) {
        const s = document.createElement('style');
        s.dataset.pfHref = l.href;
        if (l.media) s.media = l.media;
        l.replaceWith(s);
      }
      for (const c of document.querySelectorAll('canvas')) {
        try {
          const img = document.createElement('img');
          img.src = c.toDataURL();
          img.className = c.className;
          img.style.cssText = c.style.cssText;
          img.width = c.clientWidth;
          img.height = c.clientHeight;
          c.replaceWith(img);
        } catch {}
      }
      for (const img of document.querySelectorAll('img')) {
        const src = img.currentSrc || img.getAttribute('src');
        if (src) img.setAttribute('src', abs(src));
        img.removeAttribute('srcset');
        img.removeAttribute('sizes');
        img.removeAttribute('loading');
      }
      document.querySelectorAll('picture source').forEach((s) => s.remove());
      for (const v of document.querySelectorAll('video[poster]')) v.setAttribute('poster', abs(v.getAttribute('poster')));
      for (const l of document.querySelectorAll('link[rel~="icon"], link[rel="apple-touch-icon"]')) l.setAttribute('href', l.href);
      for (const a of document.querySelectorAll('a[href]')) {
        const h = a.getAttribute('href');
        if (/^\s*javascript:/i.test(h)) a.removeAttribute('href');
        else if (!h.startsWith('#')) a.setAttribute('href', a.href);
      }
      // No scripts: the snapshot is static content only.
      document.querySelectorAll(
        'script, noscript, iframe, object, embed, base, meta[http-equiv], ' +
        'link[rel~="preload"], link[rel~="modulepreload"], link[rel~="prefetch"], link[rel~="preconnect"], ' +
        'link[rel~="dns-prefetch"], link[rel="manifest"]',
      ).forEach((e) => e.remove());
      for (const el of document.querySelectorAll('*')) {
        for (const attr of [...el.attributes]) if (/^on/i.test(attr.name)) el.removeAttribute(attr.name);
      }
      const meta = document.querySelector('meta[charset]');
      if (meta) meta.setAttribute('charset', 'utf-8');
      else document.head.prepend(Object.assign(document.createElement('meta'), { charset: 'utf-8' }));
      return '<!DOCTYPE html>\n' + document.documentElement.outerHTML;
    });
    // Characters the page can show: its text plus CSS content: strings.
    const usedChars = await page.evaluate(() => {
      let s = document.title + document.body.innerText;
      for (const st of document.querySelectorAll('style')) s += (st.textContent.match(/content:\s*(["'])(.*?)\1/g) || []).join('');
      return s;
    });

    const toData = async (u, base) => {
      if (/^(data:|#|about:|blob:)/i.test(u.trim())) return u;
      let absUrl;
      try { absUrl = new URL(u.trim(), base).href; } catch { return u; }
      const r = await fetchResource(absUrl);
      if (!r || r.type.startsWith('text/html')) return absUrl;
      return `data:${r.type};base64,${r.body.toString('base64')}`;
    };

    async function replaceAsync(str, re, fn) {
      const jobs = [];
      str.replace(re, (...m) => { jobs.push(fn(...m)); return ''; });
      const out = await Promise.all(jobs);
      let i = 0;
      return str.replace(re, () => out[i++]);
    }

    async function inlineCss(css, base, depth = 0) {
      if (depth < 4) {
        css = await replaceAsync(css, /@import\s+(?:url\(\s*)?["']?([^"')\s;]+)["']?\s*\)?([^;]*);/g, async (m, u, media) => {
          const absUrl = new URL(u, base).href;
          const r = await fetchResource(absUrl);
          if (!r) return m;
          const inner = await inlineCss(r.body.toString('utf8'), absUrl, depth + 1);
          return media.trim() ? `@media ${media.trim()}{${inner}}` : inner;
        });
      }
      return replaceAsync(css, /url\(\s*(["']?)([^"')]+)\1\s*\)/g, async (m, q, u) => `url("${await toData(u, base)}")`);
    }

    const pageUrl = info.finalUrl;
    let html = prepared;
    html = await replaceAsync(html, /<style([^>]*?)\sdata-pf-href="([^"]+)"([^>]*)><\/style>/g, async (m, a, href, b) => {
      const u = href.replace(/&amp;/g, '&');
      const r = await fetchResource(u);
      return r ? `<style${a}${b}>${await inlineCss(r.body.toString('utf8'), u)}</style>` : '';
    });
    html = await replaceAsync(html, /<style([^>]*)>([\s\S]*?)<\/style>/g, async (m, attrs, css) =>
      `<style${attrs}>${await inlineCss(css, pageUrl)}</style>`);
    html = await replaceAsync(html, /\sstyle="([^"]*url\([^"]*)"/g, async (m, css) => {
      const out = await inlineCss(css.replace(/&quot;/g, '"'), pageUrl);
      return ` style="${out.replace(/"/g, '&quot;')}"`;
    });
    html = slimFonts(html, usedChars);
    html = await replaceAsync(html, /<(img|video|link|input)\b[^>]*>/g, async (tag) =>
      replaceAsync(tag, /\s(src|poster|href)="([^"]+)"/g, async (m, attr, val) => {
        if (attr === 'href' && !/^<link/i.test(tag)) return m;
        return ` ${attr}="${await toData(val.replace(/&amp;/g, '&'), pageUrl)}"`;
      }));
    return html;
  }

  /** Load any image and encode it as a JPEG, quality stepping down slightly per attempt. */
  async function encodeJpeg(imageBytes, attempt = 0, maxSide = 1600) {
    const p = await browser.newPage();
    try {
      const b64 = Buffer.from(imageBytes).toString('base64');
      const dataUrl = await p.evaluate(async (src, q, maxSide) => {
        const img = new Image();
        img.src = src;
        await img.decode();
        const s = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
        const c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * s);
        c.height = Math.round(img.naturalHeight * s);
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(img, 0, 0, c.width, c.height);
        return c.toDataURL('image/jpeg', q);
      }, `data:image/*;base64,${b64}`, 0.9 - attempt * 0.01, maxSide);
      return new Uint8Array(Buffer.from(dataUrl.split(',')[1], 'base64'));
    } finally {
      await p.close();
    }
  }

  /** Open finished copies in the browser: does the image decode, does the page render? */
  async function checkInBrowser(files) {
    const results = [];
    const p = await browser.newPage();
    try {
      await p.goto(pathToUrl(files.jpg));
      const size = await p.evaluate(() => {
        const img = document.images[0];
        return img && img.complete && img.naturalWidth ? `${img.naturalWidth}×${img.naturalHeight}` : null;
      });
      results.push({ layer: 'jpg', ok: !!size, detail: size ? `browser decodes it: ${size}` : 'browser could not decode it' });

      await p.setViewport(viewport);
      await p.goto(pathToUrl(files.html), { waitUntil: 'load' });
      const page = await p.evaluate(() => {
        const pt = document.querySelector('plaintext');
        const junk = [...document.body.childNodes]
          .filter((n) => n.nodeType === 3 && n.textContent.trim())
          .some((n) => {
            const r = document.createRange();
            r.selectNodeContents(n);
            const b = r.getBoundingClientRect();
            return b.width > 0 && b.height > 0;
          });
        const frame = document.getElementById('pf-site')?.contentDocument;
        return {
          title: document.title,
          hidden: !pt || getComputedStyle(pt).display === 'none',
          junk: junk && getComputedStyle(document.body).visibility !== 'hidden',
          scripts: document.scripts.length + (frame?.scripts.length ?? 0),
          mode: frame?.compatMode,
          height: frame?.documentElement.scrollHeight,
        };
      });
      const ok = page.title === info.title && page.hidden && !page.junk && page.scripts === 0 && page.mode === 'CSS1Compat';
      results.push({
        layer: 'html', ok,
        detail: ok ? `browser renders "${page.title}" in standards mode (${page.height}px tall), no stray bytes visible, no scripts`
          : `title "${page.title}", other formats hidden: ${page.hidden}, stray text visible: ${page.junk}, scripts: ${page.scripts}, mode: ${page.mode}`,
      });
    } finally {
      await p.close();
    }
    return results;
  }

  return {
    info,
    printPdf,
    resumeData,
    screenshot,
    snapshot,
    encodeJpeg,
    checkInBrowser,
    fetchResource,
    close: () => browser.close(),
  };
}

/** Does a CSS unicode-range cover any code point in `codes`? */
function rangeCovers(range, codes) {
  return range.split(',').some((part) => {
    const t = part.trim().replace(/^u\+/i, '');
    let lo, hi;
    if (t.includes('?')) {
      lo = parseInt(t.replace(/\?/g, '0'), 16);
      hi = parseInt(t.replace(/\?/g, 'f'), 16);
    } else {
      const [a, b] = t.split('-');
      lo = parseInt(a, 16);
      hi = b ? parseInt(b, 16) : lo;
    }
    for (const c of codes) if (c >= lo && c <= hi) return true;
    return false;
  });
}

/**
 * Web font services serve one @font-face per weight and per script. Drop the
 * faces for scripts the page never uses, and merge faces that point at the
 * same file (variable fonts) into one with a weight range.
 */
export function slimFonts(html, usedChars) {
  const codes = new Set([...usedChars].map((c) => c.codePointAt(0)));
  const prop = (block, name) => block.match(new RegExp(`(?:^|[;{\\s])${name}\\s*:\\s*([^;}]+)`, 'i'))?.[1]?.trim();
  const seen = new Map();
  return html.replace(/@font-face\s*\{[^}]*\}/g, (block) => {
    const range = prop(block, 'unicode-range');
    if (range && !rangeCovers(range, codes)) return '';
    const src = prop(block, 'src');
    const key = [prop(block, 'font-family'), prop(block, 'font-style') || 'normal', range || '', src].join('|');
    const weight = prop(block, 'font-weight') || '400';
    const nums = weight.split(/\s+/).map(Number).filter((n) => !Number.isNaN(n));
    const entry = seen.get(key);
    if (entry && nums.length) {
      entry.min = Math.min(entry.min, ...nums);
      entry.max = Math.max(entry.max, ...nums);
      return '';
    }
    if (!nums.length) return block;
    const id = `/*pf-face-${seen.size}*/`;
    seen.set(key, { id, min: Math.min(...nums), max: Math.max(...nums) });
    return id + block;
  }).replace(/\/\*pf-face-(\d+)\*\/(@font-face\s*\{[^}]*\})/g, (m, n, block) => {
    const e = [...seen.values()][Number(n)];
    const w = e.min === e.max ? `${e.min}` : `${e.min} ${e.max}`;
    return /font-weight\s*:/i.test(block)
      ? block.replace(/font-weight\s*:\s*[^;}]+/i, `font-weight: ${w}`)
      : block.replace('{', `{font-weight: ${w};`);
  });
}

function pathToUrl(p) {
  return 'file:///' + path.resolve(p).replace(/\\/g, '/').replace(/^\/+/, '');
}

export function readFile(p) {
  return new Uint8Array(readFileSync(p));
}
