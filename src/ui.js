// A small terminal UI: colours, live steps with a spinner, and boxed panels.
// No dependencies. Colours and animation turn off when output is not a
// terminal, or when NO_COLOR is set; FORCE_COLOR turns colours on.

const out = process.stdout;
const isTTY = !!out.isTTY;
const color = process.env.FORCE_COLOR ? process.env.FORCE_COLOR !== '0' : isTTY && !('NO_COLOR' in process.env);

// Full Unicode where the terminal certainly has it; the old Windows console
// font lacks braille spinners and some symbols.
const unicode = process.platform !== 'win32' || !!(process.env.WT_SESSION || process.env.TERM_PROGRAM || process.env.TERM);

const sgr = (open, close) => (s) => (color ? `\x1b[${open}m${s}\x1b[${close}m` : String(s));
export const c = {
  bold: sgr(1, 22), dim: sgr(2, 22), italic: sgr(3, 23), underline: sgr(4, 24),
  red: sgr(31, 39), green: sgr(32, 39), yellow: sgr(33, 39), blue: sgr(34, 39),
  magenta: sgr(35, 39), cyan: sgr(36, 39), gray: sgr(90, 39), white: sgr(97, 39),
  // 24-bit accent colours; most modern terminals support them.
  accent: color ? (s) => `\x1b[38;2;0;229;255m${s}\x1b[39m` : String,
  accentBg: color ? (s) => `\x1b[48;2;0;229;255m\x1b[38;2;8;8;12m${s}\x1b[39m\x1b[49m` : String,
};

export const sym = unicode
  ? { ok: '✔', fail: '✖', warn: '▲', info: '●', arrow: '→', dot: '·', bar: '│', spin: ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'], box: ['╭', '╮', '╰', '╯', '─', '│'] }
  : { ok: '√', fail: '×', warn: '!', info: '*', arrow: '>', dot: '·', bar: '|', spin: ['|', '/', '-', '\\'], box: ['┌', '┐', '└', '┘', '─', '│'] };

const ANSI = /\x1b\[[0-9;]*m/g;
/** Visible width of a string (ignores colour codes). */
export const width = (s) => String(s).replace(ANSI, '').length;
const cols = () => Math.max(60, Math.min(out.columns || 100, 110));

/** Cut a plain string to `n` characters with an ellipsis. */
export function fit(s, n) {
  s = String(s);
  return s.length <= n ? s : `${s.slice(0, Math.max(0, n - 1))}…`;
}
const pad = (s, n) => s + ' '.repeat(Math.max(0, n - width(s)));

export function seconds(ms) {
  return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`;
}

export function kb(bytes) {
  return bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** The header shown at the start of a run. */
export function banner(version) {
  const logo = color ? c.accentBg(c.bold(' polyfolio ')) : '[ polyfolio ]';
  out.write(`\n  ${logo} ${c.gray(`v${version}`)}\n`);
  out.write(`  ${c.dim('one file')} ${c.gray(sym.dot)} ${c.dim('photo')} ${c.gray(sym.dot)} ${c.dim('resume')} ${c.gray(sym.dot)} ${c.dim('website')} ${c.gray(sym.dot)} ${c.dim('archive')}\n\n`);
}

/** A label/value line, e.g. "Target   https://…". */
export function field(label, value) {
  out.write(`  ${c.gray(pad(label, 8))} ${value}\n`);
}

const LABEL = 22;

/**
 * Run `fn` as a named step: a spinner while it works, then a tick with the
 * detail it returns (a string), or a cross and the error.
 */
export async function step(label, fn) {
  const start = Date.now();
  let frame = 0;
  let timer;
  const draw = () => {
    const s = c.accent(sym.spin[frame++ % sym.spin.length]);
    out.write(`\r\x1b[2K  ${s} ${label}${c.gray('…')}`);
  };
  if (isTTY) {
    draw();
    timer = setInterval(draw, 80);
  }
  const finish = (mark, detail, colorFn = c.gray) => {
    if (timer) clearInterval(timer);
    const time = c.gray(seconds(Date.now() - start).padStart(6));
    const room = cols() - 2 - 2 - LABEL - 2 - 7;
    const text = detail ? colorFn(fit(detail, room)) : '';
    const line = `  ${mark} ${pad(label, LABEL)}  ${pad(text, room)} ${time}`;
    out.write(isTTY ? `\r\x1b[2K${line}\n` : `${line}\n`);
  };
  try {
    const result = await fn();
    const detail = typeof result === 'string' ? result : result?.detail;
    finish(result?.warn ? c.yellow(sym.warn) : c.green(sym.ok), detail, result?.warn ? c.yellow : c.gray);
    return result?.value !== undefined ? result.value : result;
  } catch (e) {
    finish(c.red(sym.fail), String(e.message).split('\n')[0].replace(/^net::/, ''), c.red);
    e.reported = true;
    throw e;
  }
}

/** A rounded panel with a title and rows of [cells], cells padded to align. */
export function panel(title, rows, { footer } = {}) {
  const [tl, tr, bl, br, h, v] = sym.box;
  const widths = [];
  for (const r of rows) r.forEach((cell, i) => { widths[i] = Math.max(widths[i] || 0, width(cell)); });
  const lines = rows.map((r) => r.map((cell, i) => pad(cell, widths[i])).join('   '));
  const inner = Math.max(width(title) + 4, ...lines.map(width), footer ? width(footer) : 0) + 2;
  out.write(`\n  ${c.gray(`${tl}${h} `)}${c.bold(title)}${c.gray(` ${h.repeat(Math.max(0, inner - width(title) - 3))}${tr}`)}\n`);
  for (const l of lines) out.write(`  ${c.gray(v)} ${pad(l, inner - 2)} ${c.gray(v)}\n`);
  if (footer) {
    out.write(`  ${c.gray(v)}${' '.repeat(inner)}${c.gray(v)}\n`);
    out.write(`  ${c.gray(v)} ${pad(footer, inner - 2)} ${c.gray(v)}\n`);
  }
  out.write(`  ${c.gray(`${bl}${h.repeat(inner)}${br}`)}\n`);
}

/** An error line with an optional hint below it. */
export function error(message, hint) {
  out.write(`\n  ${c.red(c.bold(`${sym.fail} Error`))} ${message}\n`);
  if (hint) out.write(`  ${c.gray(`${sym.arrow} ${hint}`)}\n`);
  out.write('\n');
}

export const ui = { isTTY, color, unicode };
