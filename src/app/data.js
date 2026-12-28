// SPDX-License-Identifier: GPL-3.0-or-later
// File handling: the loader worker, per-file data, display channels, automatic contrast and the demo image.
import { colorForWavelength } from '../shared/fluor.js';
import { parseFilename, isMetadataToken } from '../shared/naming.js';
import { assignChannels } from '../shared/optics.js';

let worker = null, seq = 0;
const pending = new Map();
function getWorker() {
  if (worker) return worker;
  const url = URL.createObjectURL(new Blob([__WORKER_SRC__], { type: 'text/javascript' }));
  worker = new Worker(url);
  worker.onmessage = (e) => {
    const m = e.data, p = pending.get(m.reqId);
    if (!p) return;
    if (m.type === 'progress') { p.onProgress && p.onProgress(m.frac, m.text); return; }
    pending.delete(m.reqId);
    if (m.ok) p.res(m.result); else p.rej(new Error(m.error));
  };
  // the reader stopped (most often: the browser ran out of memory). Fail every waiting request with a clear message
  // instead of leaving a progress bar at 0% forever.
  const dead = (e) => {
    console.error('PixxCell loader error', e);
    for (const [, p] of pending) p.rej(new Error('the file reader stopped, most likely because the computer or browser ran out of memory. Reload the page, open the file again and keep Detail at Standard or High.'));
    pending.clear();
    try { worker.terminate(); } catch {}
    worker = null;
  };
  worker.onerror = dead;
  worker.onmessageerror = dead;
  return worker;
}
function call(type, payload = {}, onProgress) {
  const reqId = ++seq;
  return new Promise((res, rej) => { pending.set(reqId, { res, rej, onProgress, type }); getWorker().postMessage({ type, reqId, ...payload }); });
}

// stop the running file loads (the Cancel button under the progress bar)
export function cancelLoads() {
  if (!worker) return;
  for (const [reqId, p] of pending) if (p.type === 'load') worker.postMessage({ type: 'cancel', target: reqId });
}

// extras: files that belong to this one (for example the .STK images listed in an .nd file)
// opts.name: what to call it (a folder dataset is named after its folder); opts.paths: where the files sit in a
// dropped folder, so readers can find files by their place (OME-Zarr chunks, Olympus .ets files ...)
export async function openFile(file, extras = [], opts = {}) {
  const id = 'f' + (++seq);
  const r = await call('open', { id, file, extras, paths: opts.paths || null });
  return { id, name: opts.name || file.name, size: file.size + extras.reduce((a, f) => a + f.size, 0), format: r.format, series: r.series, warning: r.warning || '' };
}

// Volume budget (voxels per channel) by detail level, adjusted for memory and graphics card
export function voxelBudget(detail, caps, nChannels, scale = 1) {
  // High stays at or under 60 million voxels (120 MB) per channel: many graphics cards, for example the built-in
  // graphics of office PCs on Windows, refuse a single block larger than 128 MB and then show an empty volume
  const base = ({ standard: 24e6, high: 60e6, ultra: 200e6 }[detail] || 60e6) * scale;
  const mem = (navigator.deviceMemory || 8);                 // GB (Chrome / Edge report it; others: assume 8)
  const memCap = (mem * 1e9 * 0.25) / (2 * Math.max(1, nChannels));   // use at most a quarter of the memory
  const soft = caps && caps.software ? 24e6 : Infinity;
  return Math.max(1e6, Math.min(base, memCap, soft * scale));
}

export async function loadSeries(file, si, t, { detail, caps, onProgress, scale = 1 }) {
  const s = file.series[si];
  const r = await call('load', { id: file.id, si, t, budget: voxelBudget(detail, caps, s.sizeC, scale), maxTex3D: caps ? caps.maxTex3D : 2048, maxTex2D: caps ? caps.maxTex2D : 8192 }, onProgress);
  return r;
}

export async function loadPlane(file, si, t, z, chans, caps) {
  return call('plane', { id: file.id, si, t, z, maxTex2D: caps ? caps.maxTex2D : 8192, rawScale: chans.map((c) => c.rawScale), rawOffset: chans.map((c) => c.rawOffset) });
}

// ------------------------------------------------------------------ display channels
const PALETTE = ['#3DFF7A', '#FF3DF0', '#3EE6E0', '#FFD23D', '#FF5A3D', '#5A8CFF', '#C77DFF', '#FFFFFF'];
const NUCLEAR = /dapi|hoechst|nuc|draq|sytox|propidium|pi\b|405/i;
const BRIGHT = /\b(dic|bf|bright[\s_-]?field|brightfield|trans(mitted)?|phase([\s_-]?contrast)?|td|t[\s_-]?pmt)\b/i;

export function hexToRgb(h) { const v = parseInt(h.replace('#', ''), 16); return [(v >> 16 & 255) / 255, (v >> 8 & 255) / 255, (v & 255) / 255]; }
const isGrayish = (h) => { if (!h) return true; const [r, g, b] = hexToRgb(h); return Math.max(r, g, b) - Math.min(r, g, b) < 0.12; };

const PURE = { R: '#FF0000', G: '#00FF00', B: '#0000FF', C: '#00FFFF', M: '#FF00FF', Y: '#FFFF00' };
// order used when a channel has no dye information, or its color is already taken
const PURE_ORDER = [PURE.R, PURE.G, PURE.B, PURE.M, PURE.C, PURE.Y];
// emission (nm): violet/blue dyes -> blue, green -> green, orange/red -> red, far red -> magenta
function pureForWavelength(nm) { return nm < 500 ? PURE.B : nm < 565 ? PURE.G : nm < 640 ? PURE.R : PURE.M; }
// a color stored in the file, snapped to the nearest pure color
function pureForHex(hex) {
  const [r, g, b] = hexToRgb(hex);
  let best = PURE.R, bd = Infinity;
  for (const c of Object.values(PURE)) { const [R, G, B] = hexToRgb(c); const d = (r - R) ** 2 + (g - G) ** 2 + (b - B) ** 2; if (d < bd) { bd = d; best = c; } }
  return best;
}

export function defaultChannels(file, s, loaded) {
  const n = s.sizeC;
  // gene names from the file name, matched to the channels by the recorded lasers (as in D-CIPHER)
  let parsed = null;
  try {
    const p = parseFilename(file.name, n);
    if (p && p.channels) {
      // plain numbers and run labels (01, rep2, pos3) are never channel names
      const real = p.channels.filter((c) => !c.padded && !(isMetadataToken(c.raw) && !c.dyeKey));
      // trust the file name only when it looks like a list of channels: at least one part carries a dye or a
      // nuclear stain (DAPI_sal-alexa546.tif). A random name (image_0042.tif, Experiment-17.oir) is ignored.
      if (real.some((c) => c.dyeKey || c.role === 'nuclear')) {
        const chans = real.slice(0, n);
        while (chans.length < n) chans.push({ raw: `Channel_${chans.length + 1}`, gene: `Channel_${chans.length + 1}`, dyeKey: null, dyeSource: null, role: 'target', padded: true });
        parsed = assignChannels({ ...p, channels: chans }, s);
      }
    }
  } catch { parsed = null; }
  const used = new Set();
  return loaded.channels.map((L, i) => {
    const meta = s.channels[i] || {};
    let name = meta.name || '';
    if ((!name || /^(ch|c|channel)?[\s_:.#-]*\d+$/i.test(name.trim())) && parsed && parsed[i] && !parsed[i].padded) name = parsed[i].gene;
    if (!name) name = n === 3 && /bitmap|image/i.test(file.format) ? ['Red', 'Green', 'Blue'][i] : `Channel ${i + 1}`;
    // default colors are pure primary and secondary colors, so channels stay easy to tell apart;
    // the dye decides which one (blue, green, red or magenta) and people can change it in the Channels tab
    let color = null;
    if (n === 3 && /bitmap|image/i.test(file.format)) color = [PURE.R, PURE.G, PURE.B][i];
    else if (NUCLEAR.test(name) || (parsed && parsed[i] && parsed[i].role === 'nuclear')) color = PURE.B;
    else if (BRIGHT.test(name)) color = '#D6D6D6';   // brightfield / DIC / phase: grey
    else if (meta.emission) color = pureForWavelength(meta.emission);
    else if (parsed && parsed[i] && parsed[i].em) color = pureForWavelength(parsed[i].em < 10 ? parsed[i].em * 1000 : parsed[i].em);
    else if (meta.color && !isGrayish(meta.color)) color = pureForHex(meta.color);
    if (!color || used.has(color)) color = PURE_ORDER.find((c) => !used.has(c)) || PURE_ORDER[i % PURE_ORDER.length];
    used.add(color);
    const ch = { index: i, name, color, rgb: hexToRgb(color), lut: n === 1 ? 'gray' : null, visible: !meta.hidden && !(n > 1 && BRIGHT.test(name)), gamma: 1, opacity: 0.6,
      hist: L.hist, volHist: L.volHist || L.hist, rawScale: L.rawScale, rawOffset: L.rawOffset, black: 0, white: 1 };
    // true-color pictures (RGB photos, H&E slide scans) keep their real levels so the colors look as scanned
    const trueColor = n === 3 && (/bitmap|image/i.test(file.format) || s.channels.map((c) => c.name).join('') === 'RGB') && /uint8/.test(s.dtype || '');
    if (!trueColor) Object.assign(ch, autoLevels(L.hist));
    return ch;
  });
}

// Automatic contrast from the histogram (4096 bins over 0..65535): background to black, the brightest
// 0.05% of the data allowed to saturate, like a careful manual setting.
export function autoLevels(hist, lo = 1, hi = 99.9) {
  let total = 0; for (let i = 0; i < hist.length; i++) total += hist[i];
  if (!total) return { black: 0, white: 1 };
  const at = (p) => { const target = total * p / 100; let acc = 0; for (let i = 0; i < hist.length; i++) { acc += hist[i]; if (acc >= target) return i; } return hist.length - 1; };
  const b = at(lo), w = Math.max(at(hi) + 1, b + 2);
  return { black: (b * 16) / 65535, white: Math.min(1, (w * 16) / 65535) };
}
export function histOf(arr) { const h = new Uint32Array(4096); const st = arr.length > 8e6 ? 3 : 1; for (let i = 0; i < arr.length; i += st) h[arr[i] >> 4]++; return h; }
export function dataMax(hist) { for (let i = hist.length - 1; i >= 0; i--) if (hist[i]) return Math.min(1, ((i + 1) * 16) / 65535); return 1; }
export const toRaw = (c, v) => v * c.rawScale + c.rawOffset;
export const fromRaw = (c, r) => (r - c.rawOffset) / c.rawScale;

// ------------------------------------------------------------------ demo image (made on the fly, nothing downloaded)
export function makeDemo() {
  const X = 384, Y = 384, Z = 56, N = X * Y * Z;
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const nuc = new Float32Array(N), cyt = new Float32Array(N), spot = new Float32Array(N);
  const cells = [];
  for (let k = 0; k < 46; k++) cells.push([28 + rnd() * (X - 56), 28 + rnd() * (Y - 56), 14 + rnd() * (Z - 28), 15 + rnd() * 7]);
  const splat = (arr, cx, cy, cz, r, rz, amp, shell) => {
    const x0 = Math.max(0, cx - r * 1.6 | 0), x1 = Math.min(X - 1, cx + r * 1.6 | 0), y0 = Math.max(0, cy - r * 1.6 | 0), y1 = Math.min(Y - 1, cy + r * 1.6 | 0);
    const z0 = Math.max(0, cz - rz * 1.6 | 0), z1 = Math.min(Z - 1, cz + rz * 1.6 | 0);
    for (let z = z0; z <= z1; z++) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const d = Math.sqrt(((x - cx) / r) ** 2 + ((y - cy) / r) ** 2 + ((z - cz) / rz) ** 2);
      const v = shell ? Math.exp(-((d - 1) ** 2) / 0.008) : 1 / (1 + Math.exp((d - 1) * 12));
      const j = (z * Y + y) * X + x; arr[j] = Math.max(arr[j], amp * v);
    }
  };
  for (const [cx, cy, cz, r] of cells) {
    splat(nuc, cx, cy, cz, r * 0.55, r * 0.45, 0.7 + rnd() * 0.3, false);
    splat(cyt, cx, cy, cz, r * 1.05, r * 0.8, 0.22 + rnd() * 0.12, true);
    const nSp = 12 + (rnd() * 40 | 0);
    for (let s = 0; s < nSp; s++) {
      const a = rnd() * 6.283, b = Math.acos(2 * rnd() - 1), rr = r * (0.6 + 0.35 * rnd());
      const sx = cx + rr * Math.sin(b) * Math.cos(a), sy = cy + rr * Math.sin(b) * Math.sin(a), sz = cz + rr * 0.7 * Math.cos(b);
      const amp = 0.5 + 0.5 * rnd();
      for (let z = Math.max(0, sz - 3 | 0); z <= Math.min(Z - 1, sz + 3 | 0); z++) for (let y = Math.max(0, sy - 4 | 0); y <= Math.min(Y - 1, sy + 4 | 0); y++) for (let x = Math.max(0, sx - 4 | 0); x <= Math.min(X - 1, sx + 4 | 0); x++) {
        const j = (z * Y + y) * X + x; spot[j] += amp * Math.exp(-(((x - sx) ** 2 + (y - sy) ** 2) / 2.4 + ((z - sz) ** 2) / 1.6));
      }
    }
  }
  const toU16 = (f, noise, att) => {
    const u = new Uint16Array(N);
    for (let z = 0; z < Z; z++) {
      const a = 1 - att * z / Z;
      for (let i = z * X * Y; i < (z + 1) * X * Y; i++) {
        const v = 0.04 + f[i] * a + noise * (rnd() + rnd() + rnd() - 1.5);
        u[i] = Math.max(0, Math.min(65535, v * 30000));
      }
    }
    return u;
  };
  const vols = [toU16(nuc, 0.02, 0.35), toU16(cyt, 0.025, 0.3), toU16(spot, 0.02, 0.25)];
  const hist = (v) => { const h = new Uint32Array(4096); for (let i = 0; i < v.length; i++) h[v[i] >> 4]++; return h; };
  const mip = (v) => { const m = new Uint16Array(X * Y); for (let z = 0; z < Z; z++) for (let i = 0; i < X * Y; i++) { const x = v[z * X * Y + i]; if (x > m[i]) m[i] = x; } return m; };
  const series = { name: 'PixxCell demo', sizeX: X, sizeY: Y, sizeZ: Z, sizeC: 3, sizeT: 1, dtype: 'uint16', bits: 16, physical: { x: 0.2, y: 0.2, z: 0.5 },
    channels: [{ name: 'Nuclei (DAPI)', color: '#4F7BFF', emission: 461 }, { name: 'Cell outline', color: '#3DFF7A', emission: 520 }, { name: 'mRNA spots', color: '#FF3DF0', emission: 590 }], objective: { na: 1.4, magnification: 60 } };
  const file = { id: 'demo', name: 'PixxCell_demo_cells.tif', size: N * 6, format: 'Demo (made in your browser)', series: [series], demo: true };
  const loaded = { channels: vols.map((v, c) => { const m = mip(v); return { c, vol: v, mip: m, hist: hist(m), volHist: hist(v), rawScale: 65535, rawOffset: 0 }; }), vdims: [X, Y, Z], factors: { fxy: 1, fz: 1, f2: 1 }, pdims: [X, Y] };
  return { file, loaded };
}
