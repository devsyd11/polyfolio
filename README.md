<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo/polyfolio-logo.svg">
    <img src="assets/logo/polyfolio-logo-light.svg" alt="polyfolio" width="420">
  </picture>
</p>

# polyfolio

Turn a portfolio website into **one `.jpg` that is four formats at once**:

| Rename it to | It opens as |
|---|---|
| `.jpg` | the portfolio's main photo (or any photo you pick) |
| `.pdf` | your resume: the one your site links to, or one made from your site's content |
| `.html` | your website, saved as one page that works offline |
| `.zip` | an archive with normal copies of every layer |

It is one file. Only the extension changes which program opens it.

<p align="center"><img src="assets/demo/polyfolio-demo.gif" alt="polyfolio turning sydricafort.com into one file, then the file opening as a photo, a resume, a website and an archive" width="720"></p>

```
> polyfolio sydricafort.com

   polyfolio  v0.4.0
  one file · photo · resume · website · archive

  Target   https://sydricafort.com
  Output   C:\Users\you\sydricafort.jpg

  ✔ Opening website         Sydney Ricafort — Programmer & Security Researcher     3.3s
  ✔ Finding main photo      profile.webp · "Sydney Ricafort"                        0ms
  ✔ Building resume         Findings 7 · Experience 2 · What I'm digging into 5   305ms
  ✔ Saving web page         187 KB · styles, images and fonts inlined · no scripts 788ms
  ✔ Assembling polyglot     455 KB · jpg → pdf → html → zip                         72ms
  ✔ Verifying layers        4 of 4 layers open correctly                          215ms

  ╭─ sydricafort.jpg  455 KB ───────────────────────────────╮
  │ .jpg    photo     320 × 427                    ✔ opens  │
  │ .pdf    resume    1 page                       ✔ opens  │
  │ .html   website   standards mode, no scripts   ✔ opens  │
  │ .zip    archive   4 files                      ✔ opens  │
  │                                                         │
  │ Rename to .pdf, .html or .zip to open the other layers. │
  ╰─────────────────────────────────────────────────────────╯

  ✔ Saved  C:\Users\you\sydricafort.jpg
  Done in 4.7s
```

Colours and a live spinner appear in a terminal; they turn off when the output is piped or `NO_COLOR` is set. `--verbose` shows the full result of every check, and `--quiet` prints only the saved file's path.

## Install

You need Chrome, Edge or Chromium installed. If it isn't found, set `POLYFOLIO_CHROME` to the browser's path.

**Windows, as a program:** build `polyfolio.exe` once. It is a standalone file with Node built in, so it runs without Node installed:

```
npm install
npm run build:exe        # writes dist\polyfolio.exe
```

Put `dist\polyfolio.exe` in a folder on your `PATH` to run `polyfolio` from any terminal. On macOS and Linux the same command builds `dist/polyfolio`.

**With Node 18+:** `npm install`, then `npm link`. Or run `node bin/cli.js` directly.

## Use it

```
polyfolio <url> [options]

  -o, --out <file>      output file (default: <site-name>.jpg in this folder)
      --photo <file>    photo for the .jpg layer
      --resume <file>   PDF for the .pdf layer
      --print           use the page printed to PDF instead of a resume
      --copies          also write .pdf, .html and .zip copies of the file
      --verbose         show the full result of every check
  -q, --quiet           print only the result
  -v, --version         show the version
```

By default you get one file, `<site-name>.jpg`. Rename it to try the other layers, or pass `--copies` to get all four names (identical bytes).

**Which photo:** polyfolio looks for the owner's picture on the page. It scores each visible image by size, by words like "profile" or "avatar" or the owner's name in its alt text, class or file name, by a round or square crop, and by how near the top it sits. It uses the largest version the site offers. If nothing scores well, it falls back to the site's share image (`og:image`), then to a screenshot of the top of the page.

## How it works

```
offset   what                          read by
0        FF D8 + JPEG comment          image viewers skip the comment
           <!-- %PDF-1.7 -->           PDF readers: header must be in the first 1 KB
           <meta charset><style><!--   browsers: start of the page
         photo data ... FF D9          image viewers stop here
         --> <iframe srcdoc=site>      browsers
         <plaintext hidden>            browsers: everything after is hidden text
         PDF objects + xref table      PDF readers
         ZIP entries + directory       ZIP tools
end      ZIP end record                ZIP tools read the end first
           comment: startxref %%EOF    PDF readers read the end first
```

- **JPEG** must start at byte 0. Everything the other formats need at the start goes in a JPEG comment segment.
- **PDF** readers accept the `%PDF` header anywhere in the first 1024 bytes and count offsets from it. Any input PDF is loaded with [pdf-lib](https://pdf-lib.js.org/), and each object is written out again, so the tool knows every offset and writes a fresh index. The `startxref … %%EOF` tail must be at the very end of the file, so it goes in the ZIP's comment field.
- **ZIP** tools read the end record first and follow its absolute offsets. The archive is written for its final position in the file.
- **HTML**: the JPEG bytes before any `<!DOCTYPE>` force quirks mode. So the site goes in a full-window `<iframe srcdoc>`, its own document, which renders in standards mode like the original. The image data sits inside an HTML comment; the photo is re-encoded if its bytes happen to contain `-->`. Everything after the page sits in a hidden `<plaintext>` element.

## Capturing the site

The site is opened in headless Chrome with reduced motion on, so intros skip to their end state. The tool scrolls the page to load lazy images, then:

- **HTML:** stylesheets, images and fonts are inlined as data URIs. Font faces for scripts the page never uses are dropped, and weights that share one font file are merged. Scripts, iframes and event handlers are removed, and the frame is sandboxed without `allow-scripts`. The result is static content only.
- **PDF:** a resume laid out from the page's content, unless the site links to its own resume PDF. The name and headline come from the page title. The summary is the first real paragraph near the `<h1>`. Contacts are the email and profile links (GitHub, LinkedIn, Medium and others). Each `<h2>` becomes a section, with experience and education placed first. Cards with an `<h3>` become entries with their date or amount, subtitle and description; plain rows become bullets, and chips become a tag line. The text is real and selectable, the links are clickable, and the photo sits in a circle. If the page has no sections, or you pass `--print`, the page is printed instead. While printing, fixed decorations (grain overlays, glows, custom cursors) are hidden and blur filters are turned off; otherwise Chrome flattens each page into a multi-megabyte image.
- **Photo:** the portfolio's main photo, as described above.

Every build is checked before it is reported: strict format parsing for all four layers, then a real browser decodes the image and renders the page.

## Library

```js
import { buildPolyglot, verify } from 'polyfolio';

const { bytes } = await buildPolyglot({
  photo,        // JPEG bytes, or (attempt) => Promise<JPEG bytes>
  html,         // a single-file page
  pdf,          // any unencrypted PDF
  files,        // optional extra {name, data} for the ZIP layer
  readme,       // optional README.txt text
});
verify(bytes);  // [{ layer: 'jpg' | 'pdf' | 'html' | 'zip', ok, detail }]
```

`polyfolio/capture` exports `openSite(url)`, which gives you the snapshot, PDF and photo for your own pipeline.

## Limits

- **Social media strips it.** LinkedIn, Facebook, Messenger and others re-compress images, which removes every layer but the photo. Send it as a file: an email attachment, a download link, or a cloud drive.
- **Some mail scanners block polyglots.** That's why the ZIP layer has normal copies of everything.
- **The HTML layer is a static snapshot.** Buttons that relied on JavaScript (menus, typed commands) don't work in it; links do.
- Word can't open a polyglot, because a `.docx` must start as a ZIP. Put a `.docx` in the ZIP layer with `files` instead.
- The ZIP layer is plain ZIP, not ZIP64, so the whole file must stay under 4 GB.

## Responsible use

Image + HTML polyglots are a known way to slip scripts past "images only" upload checks. polyfolio removes all scripts and sandboxes the page, so its output cannot run code. Don't use it, or its techniques, to get files past security controls.

## Logo

The logo is in [`assets/logo`](assets/logo): the icon, the full logo for dark and light backgrounds, PNG sizes from 32 to 512 px, and a 1280 × 640 GitHub social preview. The name is outlined from [Archivo Black](https://fonts.google.com/specimen/Archivo+Black) (SIL Open Font License), so the SVGs look the same everywhere. `node scripts/export-logo.mjs` regenerates the PNGs.

## Development

```
npm test
```

`npm run build:exe` builds the standalone executable: [esbuild](https://esbuild.github.io/) bundles the CLI into one script, and Node's [single executable application](https://nodejs.org/api/single-executable-applications.html) support injects it into a copy of the Node binary.

Tests build polyglots from the fixtures in `test/fixtures` and check every layer, including a photo whose bytes would close the HTML comment early. The fixtures are made-up samples; `node scripts/make-fixture-resume.mjs` regenerates the sample resume.

## License

[MIT](LICENSE)
