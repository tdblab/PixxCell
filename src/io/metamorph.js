// SPDX-License-Identifier: GPL-3.0-or-later
// MetaMorph files: .STK stacks, and .nd files (used by LiveSR / VisiView spinning-disk systems) that list
// one .STK (or .TIF) file per channel, stage position and time point.
import { latin1 } from './source.js';
import { emptySeries, fromBytes } from './model.js';
import { openTiff } from './tiff.js';
import { dyeAnywhere, DYE } from '../shared/fluor.js';

const TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 };

// Minimal reader for the first TIFF directory of an STK file (STK keeps every plane behind that one directory).
async function stkInfo(src) {
  const head = await src.bytes(0, 8);
  const le = head[0] === 0x49;
  const dv0 = new DataView(head.buffer, head.byteOffset, 8);
  if (dv0.getUint16(2, le) !== 42) throw new Error('Not an STK file');
  const ifd = dv0.getUint32(4, le);
  const n = (await src.view(ifd, 2)).getUint16(0, le);
  const dv = await src.view(ifd + 2, n * 12);
  const tags = {};
  for (let i = 0; i < n; i++) {
    const e = i * 12, tag = dv.getUint16(e, le), type = dv.getUint16(e + 2, le), count = dv.getUint32(e + 4, le);
    tags[tag] = { type, count, inline: (TYPE_SIZE[type] || 1) * count <= 4, at: ifd + 2 + e + 8, ptr: dv.getUint32(e + 8, le), v16: dv.getUint16(e + 8, le) };
  }
  const val = (t) => (!tags[t] ? null : tags[t].type === 3 ? tags[t].v16 : tags[t].ptr);
  const list = async (t) => {
    const g = tags[t]; if (!g) return [];
    const sz = TYPE_SIZE[g.type] || 4;
    const b = await src.view(g.inline ? g.at : g.ptr, sz * g.count);
    return Array.from({ length: g.count }, (_, i) => (sz === 2 ? b.getUint16(2 * i, le) : b.getUint32(4 * i, le)));
  };
  if (!tags[33629]) return null;   // no UIC2 tag: a plain TIFF, not an STK stack
  const W = val(256), H = val(257), bits = val(258) || 16, compression = val(259) || 1, fmt = val(339) || 1;
  if (compression !== 1) throw new Error('Compressed STK files are not supported');
  const dtype = bits === 8 ? 'uint8' : bits === 16 ? (fmt === 2 ? 'int16' : 'uint16') : bits === 32 ? (fmt === 3 ? 'float32' : 'uint32') : null;
  if (!dtype) throw new Error(`STK files with ${bits}-bit pixels are not supported`);
  const Z = tags[33629].count;
  const offsets = await list(273), counts = await list(279);
  const planeBytes = W * H * (bits / 8);
  const rat = async (ptr) => { const b = await src.view(ptr, 8); const d = b.getUint32(4, le); return d ? b.getUint32(0, le) / d : 0; };
  // UIC1: (id, value) pairs; ids 4 and 5 are the X and Y calibration (value points to a fraction)
  let px = null, py = null;
  if (tags[33628]) {
    const m = tags[33628].count, b = await src.view(tags[33628].ptr, 8 * m);
    for (let i = 0; i < m; i++) {
      const id = b.getUint32(8 * i, le), v = b.getUint32(8 * i + 4, le);
      if (id === 4) px = await rat(v); else if (id === 5) py = await rat(v);
    }
  }
  // UIC2: per plane Z distance (fraction) + dates; the first non-zero distance is the step
  let pz = null;
  { const b = await src.view(tags[33629].ptr, 24 * Z); for (let i = 0; i < Z && !pz; i++) { const d = b.getUint32(24 * i + 4, le); if (d) pz = b.getUint32(24 * i, le) / d || null; } }
  // planes follow each other; inside a plane the strips are usually back to back
  let contiguous = true;
  for (let k = 1; k < offsets.length; k++) if (offsets[k] !== offsets[k - 1] + counts[k - 1]) { contiguous = false; break; }
  const readPlane = async (z) => {
    z = Math.max(0, Math.min(Z - 1, z));
    if (contiguous) return fromBytes(dtype, swap(await src.bytes(offsets[0] + z * planeBytes, planeBytes)), W * H);
    const buf = new Uint8Array(planeBytes); let o = 0;
    for (let k = 0; k < offsets.length; k++) { const b = await src.bytes(offsets[k] + z * planeBytes, counts[k]); buf.set(b, o); o += b.length; }
    return fromBytes(dtype, swap(buf), W * H);
  };
  const swap = (b) => {
    if (le || bits === 8) return b;
    const c = new Uint8Array(b), s = bits / 8;
    for (let i = 0; i < c.length; i += s) c.subarray(i, i + s).reverse();
    return c;
  };
  return { W, H, Z, dtype, bits, px: px || null, py: py || px || null, pz, readPlane };
}

function channelMeta(name, i) {
  const key = dyeAnywhere(name);
  return { index: i, name, dye: key ? DYE[key].display : '', emission: key ? Math.round(DYE[key].em * 1000) : null };
}

// A single .STK file: one channel, all its planes.
export async function openSTK(src) {
  const info = await stkInfo(src);
  if (!info) return openTiff(src);
  const s = emptySeries();
  s.name = src.name; s.sizeX = info.W; s.sizeY = info.H; s.sizeZ = info.Z; s.dtype = info.dtype; s.bits = info.bits;
  s.physical = { x: info.px, y: info.py, z: info.Z > 1 ? info.pz : null };
  const wave = /_w\d+([^_]+?)(?:_s\d+)?(?:_t\d+)?\.[a-z0-9]+$/i.exec(src.name);   // MetaMorph names: <base>_w1CSU DAPI.STK
  s.channels = [channelMeta(wave ? wave[1] : '', 0)];
  s.metaSource = 'MetaMorph STK';
  return { format: 'MetaMorph STK', series: [s], readPlane: async (si, c, z) => info.readPlane(z) };
}

function parseND(text) {
  const m = {};
  for (const line of text.split(/\r?\n/)) {
    const r = /^\s*"([^"]+)"\s*,\s*(.*?)\s*$/.exec(line);
    if (r) m[r[1]] = r[2].replace(/^"(.*)"$/, '$1');
  }
  return m;
}
const yes = (v) => /^true$/i.test(v || '');

// An .nd file together with the image files it lists (given as src.companions).
export async function openND(src) {
  const nd = parseND(latin1(await src.bytes(0, Math.min(src.size, 1 << 20))));
  if (!nd.NDInfoFile && !('NWavelengths' in nd) && !('NZSteps' in nd)) throw new Error('This .nd file could not be read');
  const nW = yes(nd.DoWave) ? Math.max(1, +nd.NWavelengths || 1) : 1;
  const nT = yes(nd.DoTimelapse) ? Math.max(1, +nd.NTimePoints || 1) : 1;
  const nS = yes(nd.DoStage) ? Math.max(1, +nd.NStagePositions || 1) : 1;
  const nZ = yes(nd.DoZSeries) ? Math.max(1, +nd.NZSteps || 1) : 1;
  const waveInName = nd.WaveInFileName == null ? true : yes(nd.WaveInFileName);
  const base = src.name.replace(/\.nd$/i, '');
  const names = Array.from({ length: nW }, (_, w) => nd[`WaveName${w + 1}`] || '');
  const doZ = Array.from({ length: nW }, (_, w) => (nd[`WaveDoZ${w + 1}`] == null ? true : yes(nd[`WaveDoZ${w + 1}`])));

  const byStem = new Map();
  for (const c of src.companions || []) byStem.set(c.name.replace(/\.(stk|tif|tiff)$/i, '').toLowerCase(), c);
  const stem = (w, s, t) => base + (yes(nd.DoWave) && waveInName ? `_w${w + 1}${names[w]}` : '') + (nS > 1 ? `_s${s + 1}` : '') + (nT > 1 ? `_t${t + 1}` : '');
  const missing = [];
  const fileOf = [];
  for (let s = 0; s < nS; s++) {
    fileOf.push([]);
    for (let w = 0; w < nW; w++) {
      fileOf[s].push([]);
      for (let t = 0; t < nT; t++) {
        const f = byStem.get(stem(w, s, t).toLowerCase());
        if (!f) missing.push(stem(w, s, t));
        fileOf[s][w].push(f || null);
      }
    }
  }
  if (!src.companions || !src.companions.length) throw new Error('This .nd file only lists the image files. Open it together with its .STK files: select them all at once, or drop the whole folder.');
  if (missing.length === nS * nW * nT) throw new Error(`None of the image files listed in this .nd file were given (for example "${missing[0]}.STK"). Open the .nd file together with its .STK files, or drop the whole folder.`);

  // open every listed file lazily, but the first one now for sizes and calibration
  const readers = new Map();
  const readerFor = async (f) => {
    let r = readers.get(f);
    if (!r) {
      r = (async () => { const info = await stkInfo(f); if (info) return { plane: (z) => info.readPlane(z), info }; const tr = await openTiff(f); return { plane: (z) => tr.readPlane(0, 0, Math.min(z, (tr.series[0].sizeZ || 1) - 1), 0), info: { W: tr.series[0].sizeX, H: tr.series[0].sizeY, dtype: tr.series[0].dtype, px: tr.series[0].physical.x } }; })();
      readers.set(f, r);
    }
    return r;
  };
  const first = fileOf.flat(2).find(Boolean);
  const r0 = await readerFor(first);
  const i0 = r0.info;
  const ndZ = parseFloat(nd.ZStepSize);
  const series = [];
  for (let s = 0; s < nS; s++) {
    const se = emptySeries();
    se.name = nS > 1 ? `${src.name} - ${nd[`Stage${s + 1}`] || `position ${s + 1}`}` : src.name;
    se.sizeX = i0.W; se.sizeY = i0.H; se.sizeZ = nZ; se.sizeT = nT; se.sizeC = nW; se.dtype = i0.dtype; se.bits = i0.bits || null;
    se.physical = { x: i0.px || null, y: i0.py || i0.px || null, z: nZ > 1 ? (ndZ > 0 ? ndZ : i0.pz || null) : null };
    se.channels = names.map((n, w) => channelMeta(n, w));
    se.metaSource = 'MetaMorph ND';
    series.push(se);
  }
  const n = i0.W * i0.H;
  return {
    format: 'MetaMorph ND', series,
    missing,
    readPlane: async (si, c, z = 0, t = 0) => {
      const f = fileOf[si][c][t];
      if (!f) return fromBytes(i0.dtype, new Uint8Array(n * 4), n);   // a listed file that was not given shows as black
      const r = await readerFor(f);
      return r.plane(doZ[c] ? z : 0);
    },
  };
}
