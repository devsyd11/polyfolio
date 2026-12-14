#!/usr/bin/env node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { buildPolyglot, verify } from '../src/index.js';
import { openSite, readFile } from '../src/capture.js';
import { renderResume } from '../src/resume.js';
import { banner, c, error, field, fit, kb, panel, seconds, step, sym } from '../src/ui.js';

const VERSION = '0.4.0';

function help() {
  const h = (s) => c.bold(c.accent(s));
  const o = (flag, text) => `    ${c.cyan(flag.padEnd(20))} ${text}\n`;
  return `
  ${c.bold('polyfolio')} ${c.gray(`v${VERSION}`)}
  Turn a portfolio website into one ${c.bold('.jpg')} that is also a ${c.bold('PDF')} resume,
  a ${c.bold('web page')} and a ${c.bold('ZIP')} archive. Rename it to switch formats.

  ${h('USAGE')}
    polyfolio ${c.cyan('<url>')} ${c.gray('[options]')}

  ${h('OPTIONS')}
${o('-o, --out <file>', `output file ${c.gray('(default: <site-name>.jpg here)')}`)}${o('    --photo <file>', `photo for the .jpg layer ${c.gray("(default: the site's main photo)")}`)}${o('    --resume <file>', `PDF for the .pdf layer ${c.gray('(default: made from the site)')}`)}${o('    --print', 'use the page printed to PDF instead of a resume')}${o('    --copies', 'also write .pdf, .html and .zip copies')}${o('    --verbose', 'show the full result of every check')}${o('-q, --quiet', 'print only the saved file')}${o('-v, --version', 'show the version')}${o('-h, --help', 'show this help')}
  ${h('EXAMPLES')}
    ${c.gray('$')} polyfolio sydricafort.com
    ${c.gray('$')} polyfolio janedoe.dev --photo me.jpg --resume cv.pdf

  ${c.gray(`Needs Chrome, Edge or Chromium installed ${sym.dot} set POLYFOLIO_CHROME to use another`)}
`;
}

let interactive = false;

async function ask(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await rl.question(question)).trim();
  } finally {
    rl.close();
  }
}

async function main() {
  const { values: opts, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      out: { type: 'string', short: 'o' },
      photo: { type: 'string' },
      resume: { type: 'string' },
      print: { type: 'boolean' },
      copies: { type: 'boolean' },
      verbose: { type: 'boolean' },
      quiet: { type: 'boolean', short: 'q' },
      version: { type: 'boolean', short: 'v' },
      help: { type: 'boolean', short: 'h' },
    },
  });

  if (opts.version) return console.log(VERSION);
  if (opts.help || positionals.length > 1) {
    process.stdout.write(help());
    process.exitCode = opts.help ? 0 : 1;
    return;
  }

  const quiet = opts.quiet;
  if (!quiet) banner(VERSION);

  // Started with no website (for example by double-clicking polyfolio.exe): ask for one.
  let url = positionals[0];
  if (!url) {
    interactive = true;
    url = await ask(`  ${c.accent('?')} ${c.bold('Portfolio website')} ${c.gray('(e.g. sydricafort.com)')} ${c.gray(sym.arrow)} `);
    if (!url) {
      process.exitCode = 1;
      return;
    }
    process.stdout.write('\n');
  }
  if (!/^[a-z]+:\/\//i.test(url)) url = `https://${url}`;
  try {
    new URL(url);
  } catch {
    throw Object.assign(new Error(`"${positionals[0] ?? url}" is not a website address`), { hint: 'Try something like sydricafort.com' });
  }
  const host = new URL(url).hostname.replace(/^www\./, '');
  let out = path.resolve(opts.out ?? `${host.split('.')[0]}.jpg`);
  if (!/\.jpe?g$/i.test(out)) out += '.jpg';
  const name = path.basename(out).replace(/\.[^.]+$/, '');

  if (!quiet) {
    field('Target', c.cyan(url));
    field('Output', c.white(out));
    process.stdout.write('\n');
  }

  // In quiet mode, steps run without drawing anything.
  const run = quiet ? async (_label, fn) => {
    const r = await fn();
    return r?.value !== undefined ? r.value : r;
  } : step;
  const started = Date.now();

  const site = await run('Opening website', async () => {
    const s = await openSite(url);
    return { value: s, detail: s.info.title };
  });

  try {
    const { info } = site;

    // Photo: the portfolio's main photo first.
    let isPortrait = false;
    const photoSource = await run('Finding main photo', async () => {
      if (opts.photo) {
        isPortrait = true;
        return { value: readFile(opts.photo), detail: `${path.basename(opts.photo)} ${sym.dot} from --photo` };
      }
      const p = info.primaryPhoto;
      const main = p && (await site.fetchResource(p.src))?.body;
      if (main) {
        isPortrait = true;
        const file = decodeURIComponent(new URL(p.src).pathname.split('/').pop());
        return { value: main, detail: `${file}${p.alt ? ` ${sym.dot} "${p.alt}"` : ''}` };
      }
      const og = info.ogImage && (await site.fetchResource(info.ogImage))?.body;
      if (og) return { value: og, detail: 'no portrait found; using the share image', warn: true };
      return { value: await site.screenshot(), detail: 'no image found; using a screenshot', warn: true };
    });
    const photo = (attempt) => site.encodeJpeg(photoSource, attempt);

    // PDF
    let pdfKind = 'resume';
    const pdf = await run('Building resume', async () => {
      if (opts.resume) return { value: readFile(opts.resume), detail: `${path.basename(opts.resume)} ${sym.dot} from --resume` };
      if (!opts.print && info.resumeUrl) {
        const linked = (await site.fetchResource(info.resumeUrl))?.body;
        if (linked) return { value: linked, detail: `the resume the site links to ${sym.dot} ${path.basename(new URL(info.resumeUrl).pathname)}` };
      }
      const data = opts.print ? null : await site.resumeData();
      if (data?.sections.length) {
        const portrait = isPortrait ? await site.encodeJpeg(photoSource, 0, 480) : undefined;
        const bytes = await renderResume(data, { photo: portrait });
        const parts = data.sections.map((x) => `${x.title} ${x.items.length || x.tags.length}`).join(` ${sym.dot} `);
        return { value: bytes, detail: parts };
      }
      pdfKind = 'printed page';
      const printed = await site.printPdf();
      return opts.print
        ? { value: printed, detail: 'the page printed to PDF (--print)' }
        : { value: printed, detail: 'no sections to build a resume from; printed the page', warn: true };
    });

    const html = await run('Saving web page', async () => {
      const page = await site.snapshot();
      return { value: page, detail: `${kb(Buffer.byteLength(page))} ${sym.dot} styles, images and fonts inlined ${sym.dot} no scripts` };
    });

    const readme = [
      `This archive is one layer of ${name}.jpg, a polyglot made from ${info.finalUrl}`,
      '',
      'The same file is also:',
      `  ${name}.jpg   a photo`,
      `  ${name}.pdf   ${pdfKind === 'resume' ? 'a resume' : 'the site as a PDF'}`,
      `  ${name}.html  the site, saved as one page`,
      `  ${name}.zip   this archive`,
      '',
      'Normal copies of each layer are in here. Send those when a mail or chat',
      'service refuses the original: some scanners block files like it.',
      '',
      'Made with polyfolio.',
      '',
    ].join('\r\n');

    const { bytes, layout } = await run('Assembling polyglot', async () => {
      const result = await buildPolyglot({
        photo, html, pdf: new Uint8Array(pdf), readme, title: info.title, background: info.background,
      });
      return { value: result, detail: `${kb(result.bytes.length)} ${sym.dot} jpg ${sym.arrow} pdf ${sym.arrow} html ${sym.arrow} zip` };
    });

    // Check every layer: strict format checks, then the real browser on temporary copies.
    const results = await run('Verifying layers', async () => {
      const res = verify(bytes);
      const tmp = mkdtempSync(path.join(os.tmpdir(), 'polyfolio-'));
      try {
        const probe = { jpg: path.join(tmp, 'probe.jpg'), html: path.join(tmp, 'probe.html') };
        for (const f of Object.values(probe)) writeFileSync(f, bytes);
        for (const b of await site.checkInBrowser(probe)) {
          const r = res.find((x) => x.layer === b.layer);
          r.ok &&= b.ok;
          r.detail += `; ${b.detail}`;
        }
      } finally {
        rmSync(tmp, { recursive: true, force: true });
      }
      const passed = res.filter((r) => r.ok).length;
      return { value: res, detail: `${passed} of ${res.length} layers open correctly`, warn: passed < res.length };
    });

    mkdirSync(path.dirname(out), { recursive: true });
    writeFileSync(out, bytes);
    const base = out.replace(/\.[^.]+$/, '');
    if (opts.copies) for (const ext of ['pdf', 'html', 'zip']) writeFileSync(`${base}.${ext}`, bytes);

    if (quiet) {
      console.log(out);
    } else {
      const byLayer = Object.fromEntries(results.map((r) => [r.layer, r]));
      const dims = /(\d+)×(\d+)/.exec(byLayer.jpg.detail);
      const rows = [
        ['jpg', 'photo', dims ? `${dims[1]} × ${dims[2]}` : ''],
        ['pdf', pdfKind, `${layout.pdfPages} page${layout.pdfPages === 1 ? '' : 's'}`],
        ['html', 'website', 'standards mode, no scripts'],
        ['zip', 'archive', `${layout.zipFiles.length} files`],
      ].map(([ext, what, detail]) => {
        const ok = byLayer[ext].ok;
        return [c.bold(c.accent(`.${ext}`)), c.white(what), c.gray(detail), ok ? c.green(`${sym.ok} opens`) : c.red(`${sym.fail} failed`)];
      });
      const shown = opts.copies ? `${name}.{jpg,pdf,html,zip}` : `${name}.jpg`;
      panel(`${shown}  ${c.gray(kb(bytes.length))}`, rows, {
        footer: opts.copies
          ? c.gray('Four names, identical bytes.')
          : `${c.gray('Rename to')} ${c.white('.pdf')}${c.gray(',')} ${c.white('.html')} ${c.gray('or')} ${c.white('.zip')} ${c.gray('to open the other layers.')}`,
      });

      if (opts.verbose || results.some((r) => !r.ok)) {
        process.stdout.write('\n');
        for (const r of results) {
          const mark = r.ok ? c.green(sym.ok) : c.red(sym.fail);
          process.stdout.write(`  ${mark} ${c.bold(`.${r.layer}`.padEnd(6))}${c.gray(r.detail)}\n`);
        }
      }

      process.stdout.write(`\n  ${c.green(c.bold(`${sym.ok} Saved`))}  ${c.underline(out)}\n`);
      process.stdout.write(`  ${c.gray(`Done in ${seconds(Date.now() - started)}`)}\n\n`);
    }
    if (results.some((r) => !r.ok)) process.exitCode = 2;
  } finally {
    await site.close();
  }
}

/** Plain-language hints for common failures. */
function hintFor(e) {
  const m = e.message || '';
  if (e.hint) return e.hint;
  if (/no Chrome, Edge or Chromium/.test(m)) return 'Install Google Chrome or Microsoft Edge, or set POLYFOLIO_CHROME to a browser path';
  if (/ERR_NAME_NOT_RESOLVED/.test(m)) return 'Check the address: the domain could not be found';
  if (/ERR_INTERNET_DISCONNECTED|ERR_NETWORK/.test(m)) return 'Check your internet connection';
  if (/ERR_CONNECTION|ERR_CERT|ERR_SSL/.test(m)) return 'The site refused the connection or has a certificate problem';
  if (/timeout/i.test(m)) return 'The site took too long to load; try again';
  if (/ENOENT/.test(m)) return 'A file you passed could not be found';
  if (/encrypted/.test(m)) return 'Use a PDF without a password';
  return null;
}

/** In a window that closes on exit (double-click), wait so the result can be read. */
async function pause() {
  if (!interactive || !process.stdin.isTTY) return;
  await ask(c.gray('  Press Enter to close '));
}

main()
  .catch((e) => {
    const message = (e.message || String(e)).split('\n')[0].replace(/^net::/, '');
    error(fit(message, 160), hintFor(e));
    process.exitCode = 1;
  })
  .finally(pause);
