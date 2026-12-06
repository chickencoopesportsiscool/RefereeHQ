/**
 * Build pipeline (no CLI dependencies beyond esbuild + tailwindcss):
 *  - bundles the React app with esbuild
 *  - compiles Tailwind v4 through its JS API, feeding it class candidates scanned from the sources
 *  - writes hashed assets + index.html into dist/public
 *  - bundles the server into dist/server.js for production
 * Usage: tsx scripts/build.ts [--watch] [--no-server]
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';

const require = createRequire(import.meta.url);
// fileURLToPath correctly decodes spaces and produces a Windows-native path.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'dist/public');
const watch = process.argv.includes('--watch');
const withServer = !process.argv.includes('--no-server');

function walk(dir: string, exts: string[], acc: string[] = []) {
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, f.name);
    if (f.isDirectory()) walk(p, exts, acc);
    else if (exts.some((e) => f.name.endsWith(e))) acc.push(p);
  }
  return acc;
}

async function buildCss(): Promise<string> {
  const twDir = path.dirname(require.resolve('tailwindcss/package.json'));
  const { compile } = await import(pathToFileURL(path.join(twDir, 'dist/lib.mjs')).href);
  const input = fs.readFileSync(path.join(root, 'web/styles.css'), 'utf8');
  const compiler = await compile(input, {
    base: path.join(root, 'web'),
    loadStylesheet: async (id: string) => {
      const file = id === 'tailwindcss' ? path.join(twDir, 'index.css') : id.startsWith('tailwindcss/') ? path.join(twDir, id.slice('tailwindcss/'.length) + (id.endsWith('.css') ? '' : '.css')) : path.resolve(root, 'web', id);
      return { path: file, base: path.dirname(file), content: fs.readFileSync(file, 'utf8') };
    },
    loadModule: async () => ({ module: {}, base: root }),
  });
  const candidates = new Set<string>();
  for (const f of walk(path.join(root, 'web'), ['.tsx', '.ts', '.html'])) {
    const src = fs.readFileSync(f, 'utf8');
    for (const m of src.matchAll(/[^\s"'`<>{}=;,]+/g)) {
      const tok = m[0].replace(/^[(]+|[)]+$/g, '');
      if (tok.length < 2 || tok.length > 120) continue;
      candidates.add(tok);
    }
  }
  return compiler.build([...candidates]);
}

const hash = (s: string | Buffer) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 10);

async function buildClient() {
  const t0 = Date.now();
  const res = await esbuild.build({
    entryPoints: [path.join(root, 'web/src/main.tsx')],
    bundle: true, minify: !watch, sourcemap: watch ? 'inline' : false, write: false, format: 'esm', target: ['es2022'],
    jsx: 'automatic', define: { 'process.env.NODE_ENV': JSON.stringify(watch ? 'development' : 'production') }, logLevel: 'warning', legalComments: 'none',
  });
  const js = res.outputFiles[0].contents;
  const css = await buildCss();
  fs.rmSync(path.join(out, 'assets'), { recursive: true, force: true });
  fs.mkdirSync(path.join(out, 'assets'), { recursive: true });
  const jsName = `app-${hash(Buffer.from(js))}.js`;
  const cssName = `app-${hash(css)}.css`;
  fs.writeFileSync(path.join(out, 'assets', jsName), js);
  fs.writeFileSync(path.join(out, 'assets', cssName), css);
  const html = fs.readFileSync(path.join(root, 'web/index.html'), 'utf8')
    .replace('<!--CSS-->', `<link rel="stylesheet" href="/assets/${cssName}">`)
    .replace('<!--JS-->', `<script type="module" src="/assets/${jsName}"></script>`);
  fs.writeFileSync(path.join(out, 'index.html'), html);
  for (const f of ['favicon.svg', 'manifest.webmanifest', 'logo.svg']) if (fs.existsSync(path.join(root, 'web', f))) fs.copyFileSync(path.join(root, 'web', f), path.join(out, f));
  console.log(`client built in ${Date.now() - t0}ms (js ${(js.length / 1024).toFixed(0)} kB, css ${(css.length / 1024).toFixed(0)} kB)`);
}

async function buildServer() {
  await esbuild.build({
    entryPoints: [path.join(root, 'server/main.ts')], bundle: true, platform: 'node', format: 'esm', target: 'node20',
    outfile: path.join(root, 'dist/server.js'), external: ['bufferutil', 'utf-8-validate'], logLevel: 'warning',
    banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  });
  await esbuild.build({
    entryPoints: [path.join(root, 'server/seed/cli.ts')], bundle: true, platform: 'node', format: 'esm', target: 'node20',
    outfile: path.join(root, 'dist/seed.js'), external: ['bufferutil', 'utf-8-validate'], logLevel: 'warning',
    banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  });
  console.log('server bundled to dist/server.js and dist/seed.js');
}

fs.mkdirSync(out, { recursive: true });
await buildClient();
if (withServer && !watch) await buildServer();
if (watch) {
  let timer: NodeJS.Timeout | null = null;
  fs.watch(path.join(root, 'web'), { recursive: true }, () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => buildClient().catch((e) => console.error(e.message)), 150);
  });
  console.log('watching web/ for changes...');
}
