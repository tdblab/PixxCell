// Builds PixxCell into one self-contained page: dist/index.html (no server, no internet needed after loading).
import * as esbuild from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const prod = !process.argv.includes('--dev');
mkdirSync('dist', { recursive: true });
// The image codecs (JPEG-XR, JPEG 2000, JPEG-LS) are WebAssembly, embedded in the worker so the page works offline.
// Their Node-only code paths (fs, path) never run in the browser.
const worker = await esbuild.build({ entryPoints: ['src/worker/loader.js'], bundle: true, format: 'iife', write: false, minify: prod, target: ['es2020', 'safari15'],
  loader: { '.wasm': 'binary' }, external: ['fs', 'path', 'crypto', 'url', 'module', 'worker_threads', 'node:fs'] });
const app = await esbuild.build({
  entryPoints: ['src/app/main.jsx'], bundle: true, format: 'iife', write: false, minify: prod, target: ['es2020', 'safari15'],
  jsx: 'automatic', jsxImportSource: 'preact',
  define: { __WORKER_SRC__: JSON.stringify(worker.outputFiles[0].text), __NOTICES__: JSON.stringify(readFileSync('THIRD_PARTY_NOTICES.md', 'utf8')) },
});
const css = readFileSync('src/app/styles.css', 'utf8');
const html = readFileSync('src/app/index.html', 'utf8')
  .replace('/*__CSS__*/', () => css)
  .replace('/*__APP__*/', () => app.outputFiles[0].text.replace(/<\/script/gi, '<\\/script'));
writeFileSync('dist/index.html', html);
console.log(`built dist/index.html  ${(html.length / 1024).toFixed(0)} KB`);
