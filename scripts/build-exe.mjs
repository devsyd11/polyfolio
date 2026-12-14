// Build a standalone executable with Node's single executable application
// (SEA) support: bundle the CLI into one script, then inject it into a copy
// of the node binary. Output: dist/polyfolio(.exe)
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const dist = 'dist';
const exe = path.join(dist, process.platform === 'win32' ? 'polyfolio.exe' : 'polyfolio');
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist);

await build({
  entryPoints: ['bin/cli.js'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  outfile: path.join(dist, 'polyfolio.cjs'),
  // Optional native speed-ups of the WebSocket library. It works without them;
  // stubbing them keeps the executable from trying to load files from disk.
  plugins: [{
    name: 'stub-optional',
    setup(b) {
      b.onResolve({ filter: /^(bufferutil|utf-8-validate)$/ }, (a) => ({ path: a.path, namespace: 'stub' }));
      b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'throw new Error("not bundled")' }));
    },
  }],
  // import.meta.url is not available in CommonJS; nothing on our path needs a real value.
  define: { 'import.meta.url': '"file:///polyfolio.cjs"' },
  banner: { js: '/* polyfolio, bundled */' },
  legalComments: 'none',
  logLevel: 'warning',
});

writeFileSync(path.join(dist, 'sea-config.json'), JSON.stringify({
  main: path.join(dist, 'polyfolio.cjs'),
  output: path.join(dist, 'sea-prep.blob'),
  disableExperimentalSEAWarning: true,
  useCodeCache: true,
}));
execFileSync(process.execPath, ['--experimental-sea-config', path.join(dist, 'sea-config.json')], { stdio: 'inherit' });

copyFileSync(process.execPath, exe);
const args = [exe, 'NODE_SEA_BLOB', path.join(dist, 'sea-prep.blob'), '--sentinel-fuse', 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2'];
if (process.platform === 'darwin') args.push('--macho-segment-name', 'NODE_SEA');
execFileSync(process.execPath, ['node_modules/postject/dist/cli.js', ...args], { stdio: 'inherit' });

for (const f of ['polyfolio.cjs', 'sea-prep.blob', 'sea-config.json']) rmSync(path.join(dist, f));
console.log(`built ${exe}`);
