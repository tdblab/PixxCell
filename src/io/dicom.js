// SPDX-License-Identifier: GPL-3.0-or-later
// DICOM reader: single files, multi-frame files, a folder of slices (one series), and tiled whole-slide images
// (TILED_FULL). Pixel data may be uncompressed, deflated, RLE, JPEG (baseline, lossless, JPEG-LS) or JPEG 2000.
import { decompressSync, inflateSync } from 'fflate';
import { emptySeries, arrayFor } from './model.js';
import { latin1 } from './source.js';
import { decodeJPEGFamily, decodeJPEG2000, decodeJPEGLS, decodeJPEGLossless, decodeWithBrowser } from './wasmcodecs.js';

const TS = {
  IMPLICIT: '1.2.840.10008.1.2', EXPLICIT: '1.2.840.10008.1.2.1', BIG: '1.2.840.10008.1.2.2', DEFLATE: '1.2.840.10008.1.2.1.99',
  RLE: '1.2.840.10008.1.2.5',
};
const LONG_VR = new Set(['OB', 'OD', 'OF', 'OL', 'OV', 'OW', 'SQ', 'SV', 'UC', 'UN', 'UR', 'UT', 'UV']);
const tagKey = (g, e) => ((g << 16) | e) >>> 0;
const K = {
  ts: tagKey(0x0002, 0x0010), spp: tagKey(0x0028, 0x0002), photo: tagKey(0x0028, 0x0004), planar: tagKey(0x0028, 0x0006),
  frames: tagKey(0x0028, 0x0008), rows: tagKey(0x0028, 0x0010), cols: tagKey(0x0028, 0x0011), spacing: tagKey(0x0028, 0x0030),
  bitsA: tagKey(0x0028, 0x0100), bitsS: tagKey(0x0028, 0x0101), rep: tagKey(0x0028, 0x0103), thick: tagKey(0x0018, 0x0050),
  between: tagKey(0x0018, 0x0088), pos: tagKey(0x0020, 0x0032), orient: tagKey(0x0020, 0x0037), inst: tagKey(0x0020, 0x0013),
  series: tagKey(0x0020, 0x000e), desc: tagKey(0x0008, 0x103e), modality: tagKey(0x0008, 0x0060),
  totalCols: tagKey(0x0048, 0x0006), totalRows: tagKey(0x0048, 0x0007), dimOrg: tagKey(0x0020, 0x9311), imgType: tagKey(0x0008, 0x0008),
  pixels: tagKey(0x7fe0, 0x0010),
};
const WANT = new Set(Object.values(K));

// Parse a dataset (header) up to the pixel data. Returns { tags: Map(key -> string|number), pixelOffset, pixelLength, ts }.
async function parseHeader(src) {
  let head = await src.bytes(0, Math.min(src.size, 1 << 16));
  let pos = 0;
  const preamble = latin1(head.subarray(128, 132)) === 'DICM';
  if (preamble) pos = 132;
  const tags = new Map();
  let ts = TS.EXPLICIT;
  let le = true, explicit = true, deflated = null;
  // group 0002 is always explicit little endian
  const readAt = async (p, n) => {
    if (deflated) return deflated.subarray(p, p + n);
    if (p + n > head.length && head.length < src.size) head = await src.bytes(0, Math.min(src.size, Math.max(head.length * 4, p + n + 65536)));
    return head.subarray(p, p + n);
  };
  let inMeta = preamble;
  if (!preamble) {     // raw dataset without the 128-byte preamble: guess implicit vs explicit
    const b = await readAt(0, 8); const vr = String.fromCharCode(b[4], b[5]);
    explicit = /^[A-Z]{2}$/.test(vr); ts = explicit ? TS.EXPLICIT : TS.IMPLICIT;
  }
  for (let guard = 0; guard < 100000; guard++) {
    const total = deflated ? deflated.length : src.size;
    if (pos + 8 > total) break;
    if (inMeta) {
      const b = await readAt(pos, 2);
      if ((b[0] | (b[1] << 8)) !== 0x0002) {
        inMeta = false;
        explicit = ts !== TS.IMPLICIT; le = ts !== TS.BIG;
        if (ts === TS.DEFLATE) {
          const rest = await src.bytes(pos, src.size - pos);
          let inflated; try { inflated = inflateSync(rest); } catch { inflated = decompressSync(rest); }
          deflated = inflated; pos = 0; src = { bytes: async (o, n) => deflated.subarray(o, o + n), size: deflated.length, _mem: deflated };
        }
        continue;
      }
    }
    const meta = inMeta;
    const e = await readAt(pos, 12);
    const dv = new DataView(e.buffer, e.byteOffset, e.byteLength);
    const L = meta || le;
    const g = dv.getUint16(0, L), el = dv.getUint16(2, L);
    const key = tagKey(g, el);
    let vr = null, len, hdr;
    if (g === 0xfffe) { len = dv.getUint32(4, L); hdr = 8; } // item / delimiters at top level (unusual)
    else if (meta || explicit) {
      vr = String.fromCharCode(e[4], e[5]);
      if (LONG_VR.has(vr)) { len = dv.getUint32(8, L); hdr = 12; } else { len = dv.getUint16(6, L); hdr = 8; }
    } else { len = dv.getUint32(4, L); hdr = 8; }
    const dataPos = pos + hdr;
    if (key === K.pixels) {
      return { tags, ts, le, pixelOffset: dataPos, pixelLength: len, src, encapsulated: len === 0xffffffff };
    }
    if (len === 0xffffffff) {   // sequence or item of undefined length: skip to its delimiter
      pos = await skipUndefined(readAt, dataPos, L, meta || explicit, deflated ? deflated.length : src.size);
      continue;
    }
    if (WANT.has(key) && len < 4096) {
      const v = await readAt(dataPos, len);
      if (vr === 'US' || (!vr && (key === K.rows || key === K.cols || key === K.bitsA || key === K.bitsS || key === K.rep || key === K.spp || key === K.planar))) tags.set(key, new DataView(v.buffer, v.byteOffset, 2).getUint16(0, L));
      else if (vr === 'UL' || (!vr && (key === K.totalCols || key === K.totalRows))) tags.set(key, new DataView(v.buffer, v.byteOffset, 4).getUint32(0, L));
      else tags.set(key, latin1(v).replace(/[\0\s]+$/, '').trim());
      if (key === K.ts) ts = tags.get(key);
    }
    pos = dataPos + len;
  }
  return { tags, ts, le, pixelOffset: -1 };
}

async function skipUndefined(readAt, p, le, explicit, total) {
  // walk items until the sequence delimiter (FFFE,E0DD); nested undefined lengths are handled recursively
  for (let guard = 0; guard < 1e6 && p + 8 <= total; guard++) {
    const e = await readAt(p, 12);
    const dv = new DataView(e.buffer, e.byteOffset, e.byteLength);
    const g = dv.getUint16(0, le), el = dv.getUint16(2, le);
    if (g === 0xfffe) {
      const len = dv.getUint32(4, le);
      if (el === 0xe0dd) return p + 8;                 // sequence delimiter
      if (el === 0xe00d) return p + 8;                 // item delimiter (caller continues)
      if (len === 0xffffffff) { p = await skipUndefined(readAt, p + 8, le, explicit, total); continue; }
      p += 8 + len; continue;
    }
    let len, hdr;
    if (explicit) { const vr = String.fromCharCode(e[4], e[5]); if (LONG_VR.has(vr)) { len = dv.getUint32(8, le); hdr = 12; } else { len = dv.getUint16(6, le); hdr = 8; } }
    else { len = dv.getUint32(4, le); hdr = 8; }
    if (len === 0xffffffff) p = await skipUndefined(readAt, p + hdr, le, explicit, total);
    else p += hdr + len;
  }
  return p;
}

// Encapsulated pixel data: the offset table and fragments. Returns a function frame(i) -> Uint8Array.
async function fragments(h, nFrames) {
  const src = h.src;
  const frags = [];
  let p = h.pixelOffset, bot = null;
  for (let guard = 0; guard < 1e7 && p + 8 <= src.size; guard++) {
    const b = await src.bytes(p, 8);
    const dv = new DataView(b.buffer, b.byteOffset, 8);
    const g = dv.getUint16(0, true), el = dv.getUint16(2, true), len = dv.getUint32(4, true);
    if (g !== 0xfffe) break;
    if (el === 0xe0dd) break;
    if (bot === null) { bot = len ? await src.bytes(p + 8, len) : new Uint8Array(0); }
    else frags.push({ off: p + 8, len, rel: p - (h.pixelOffset + 8 + (bot ? bot.length : 0)) });
    p += 8 + len;
  }
  const offs = [];
  if (bot && bot.length >= 4) { const dv = new DataView(bot.buffer, bot.byteOffset, bot.length); for (let i = 0; i + 4 <= bot.length; i += 4) offs.push(dv.getUint32(i, true)); }
  const join = async (list) => {
    const parts = await Promise.all(list.map((f) => src.bytes(f.off, f.len)));
    if (parts.length === 1) return parts[0];
    const out = new Uint8Array(parts.reduce((a, x) => a + x.length, 0)); let o = 0;
    for (const x of parts) { out.set(x, o); o += x.length; }
    return out;
  };
  return async (i) => {
    if (offs.length === nFrames && nFrames > 0) {
      const start = offs[i], end = i + 1 < offs.length ? offs[i + 1] : Infinity;
      return join(frags.filter((f) => f.rel >= start && f.rel < end));
    }
    if (frags.length === nFrames) return join([frags[i]]);
    if (nFrames === 1) return join(frags);
    throw new Error('This DICOM file has a frame layout PixxCell cannot follow');
  };
}

// RLE Lossless (PS3.5 Annex G): up to 15 segments, one per byte plane, most significant byte first.
function decodeRLE(data, rows, cols, spp, bitsA) {
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const nSeg = dv.getUint32(0, true);
  const segOff = []; for (let i = 0; i < nSeg; i++) segOff.push(dv.getUint32(4 + 4 * i, true));
  const bpsamp = bitsA / 8, n = rows * cols;
  const out = new Uint8Array(n * spp * bpsamp);
  for (let s = 0; s < nSeg; s++) {
    const smp = Math.floor(s / bpsamp), byteIdx = bpsamp - 1 - (s % bpsamp);   // little-endian output
    let p = segOff[s]; const end = s + 1 < nSeg ? segOff[s + 1] : data.length;
    let o = 0;
    while (p < end && o < n) {
      const c = (data[p++] << 24) >> 24;
      if (c >= 0) { for (let k = 0; k <= c && o < n; k++) out[(o++ * spp + smp) * bpsamp + byteIdx] = data[p++]; }
      else if (c !== -128) { const v = data[p++]; for (let k = 0; k < 1 - c && o < n; k++) out[(o++ * spp + smp) * bpsamp + byteIdx] = v; }
    }
  }
  return out;
}

async function decodeFrame(h, info, i, frameOf) {
  const { rows, cols, spp, bitsA } = info;
  const ts = h.ts;
  const n = rows * cols;
  if (!h.encapsulated) {
    const fsz = n * spp * bitsA / 8;
    const b = new Uint8Array(await h.src.bytes(h.pixelOffset + i * fsz, fsz));
    if (!h.le && bitsA > 8) for (let k = 0; k < b.length; k += bitsA / 8) for (let a = 0, c = bitsA / 8 - 1; a < c; a++, c--) { const t = b[k + a]; b[k + a] = b[k + c]; b[k + c] = t; }
    return { bytes: b, interleaved: info.planar === 0 };
  }
  const data = await frameOf(i);
  if (ts === TS.RLE) return { bytes: decodeRLE(data, rows, cols, spp, bitsA), interleaved: true };
  let r;
  if (ts.startsWith('1.2.840.10008.1.2.4.9') || ts.startsWith('1.2.840.10008.1.2.4.20')) r = await decodeJPEG2000(data);
  else if (ts === '1.2.840.10008.1.2.4.80' || ts === '1.2.840.10008.1.2.4.81') r = await decodeJPEGLS(data);
  else if (ts === '1.2.840.10008.1.2.4.57' || ts === '1.2.840.10008.1.2.4.70') r = decodeJPEGLossless(data);
  else if (ts.startsWith('1.2.840.10008.1.2.4.5')) {
    r = await decodeJPEGFamily(data);
    if (!r) { const b = await decodeWithBrowser(data, 'image/jpeg'); const d = new Uint8Array(n * spp); for (let k = 0; k < n; k++) for (let c = 0; c < spp; c++) d[k * spp + c] = b.rgba[k * 4 + Math.min(c, 2)]; r = { data: d }; }
  } else throw new Error(`DICOM transfer syntax ${ts} is not supported (video and some lossy formats)`);
  const d = r.data;
  return { bytes: new Uint8Array(d.buffer, d.byteOffset, d.byteLength), interleaved: true };
}

function num(v) { const x = parseFloat(v); return Number.isFinite(x) ? x : null; }
function nums(v) { return (v || '').split('\\').map(parseFloat).filter((x) => Number.isFinite(x)); }

export async function openDICOM(src) {
  const all = [src, ...(src.companions || [])];
  const heads = [];
  for (const f of all) {
    try { const h = await parseHeader(f); if (h.pixelOffset >= 0) heads.push({ h, f }); } catch { /* not DICOM: skip */ }
  }
  if (!heads.length) throw new Error('No DICOM image data found');
  // keep the series of the main file
  const uid = heads[0].h.tags.get(K.series);
  let list = heads.filter((x) => x.h.tags.get(K.series) === uid);
  const t0 = list[0].h.tags;
  const info = {
    rows: t0.get(K.rows), cols: t0.get(K.cols), spp: t0.get(K.spp) || 1, bitsA: t0.get(K.bitsA) || 16,
    rep: t0.get(K.rep) || 0, planar: t0.get(K.planar) || 0, photo: (t0.get(K.photo) || '').toUpperCase(),
  };
  if (![8, 16, 32].includes(info.bitsA)) throw new Error(`${info.bitsA}-bit DICOM pixel data is not supported`);
  const frames0 = parseInt(t0.get(K.frames) || '1', 10) || 1;
  const s = emptySeries();
  s.name = t0.get(K.desc) || (list.length > 1 ? 'DICOM series' : src.name);
  s.dtype = info.bitsA === 8 ? (info.rep ? 'int8' : 'uint8') : info.bitsA === 16 ? (info.rep ? 'int16' : 'uint16') : (info.rep ? 'int32' : 'uint32');
  s.sizeC = info.spp;
  const ps = nums(t0.get(K.spacing));
  const mm = (v) => (v > 0 ? v * 1000 : null);
  s.channels = Array.from({ length: s.sizeC }, (_, i) => ({ index: i, name: s.sizeC >= 3 ? 'RGB'[i] || '' : (t0.get(K.modality) || '') }));
  s.metaSource = 'DICOM header';
  // whole-slide image: many tiles making one large picture
  const totalC = t0.get(K.totalCols), totalR = t0.get(K.totalRows);
  const tiled = totalC && totalR && (totalC > info.cols || totalR > info.rows);
  let planeOf;
  const frameFns = new Map();
  const frameFn = async (x) => { if (!frameFns.has(x.f)) frameFns.set(x.f, x.h.encapsulated ? await fragments(x.h, parseInt(x.h.tags.get(K.frames) || '1', 10) || 1) : null); return frameFns.get(x.f); };
  const toPlane = (fr, c) => {
    const out = arrayFor(s.dtype, info.rows * info.cols);
    const src8 = fr.bytes.byteOffset % (info.bitsA / 8) ? fr.bytes.slice() : fr.bytes;
    const all = arrayFor(s.dtype, src8.buffer.slice(src8.byteOffset, src8.byteOffset + src8.byteLength));
    const n = info.rows * info.cols;
    if (s.sizeC === 1) { out.set(all.subarray(0, n)); return out; }
    if (fr.interleaved) for (let i = 0; i < n; i++) out[i] = all[i * s.sizeC + c];
    else out.set(all.subarray(c * n, c * n + n));
    return out;
  };
  if (tiled) {
    // pick the largest (base) level among the files given
    list.sort((a, b) => (b.h.tags.get(K.totalCols) || 0) - (a.h.tags.get(K.totalCols) || 0));
    const base = list[0];
    if ((base.h.tags.get(K.dimOrg) || 'TILED_FULL').toUpperCase() !== 'TILED_FULL') throw new Error('This DICOM slide uses sparse tiles (TILED_SPARSE), which are not supported yet');
    const W = base.h.tags.get(K.totalCols), H = base.h.tags.get(K.totalRows);
    const LIMIT = 50e6;
    if (W * H > LIMIT) {
      const small = list.filter((x) => x.h.tags.get(K.totalCols) * x.h.tags.get(K.totalRows) <= LIMIT).sort((a, b) => b.h.tags.get(K.totalCols) - a.h.tags.get(K.totalCols))[0];
      if (!small) throw new Error(`This slide is too large to open in a browser (${W.toLocaleString()} × ${H.toLocaleString()} pixels). Include a lower-resolution level file from the same folder.`);
      list = [small];
    } else list = [base];
    const L = list[0];
    s.sizeX = L.h.tags.get(K.totalCols); s.sizeY = L.h.tags.get(K.totalRows); s.sizeZ = 1;
    if (L !== base) s._note = `This slide is very large, so PixxCell shows the ${s.sizeX.toLocaleString()} × ${s.sizeY.toLocaleString()} level stored with it.`;
    const tc = Math.ceil(s.sizeX / info.cols);
    const pixMm = nums(L.h.tags.get(K.spacing));
    s.physical = { x: mm(pixMm[1] ?? pixMm[0]), y: mm(pixMm[0]), z: null };
    planeOf = async (c) => {
      const out = arrayFor(s.dtype, s.sizeX * s.sizeY);
      const ff = await frameFn(L);
      const nT = parseInt(L.h.tags.get(K.frames) || '1', 10);
      for (let i = 0; i < nT; i++) {
        const tx = (i % tc) * info.cols, ty = Math.floor(i / tc) * info.rows;
        if (ty >= s.sizeY) break;
        const p = toPlane(await decodeFrame(L.h, info, i, ff), c);
        for (let y = 0; y < info.rows && ty + y < s.sizeY; y++) {
          const w = Math.min(info.cols, s.sizeX - tx);
          out.set(p.subarray(y * info.cols, y * info.cols + w), (ty + y) * s.sizeX + tx);
        }
      }
      return out;
    };
    return { format: 'DICOM whole-slide', series: [s], note: s._note, readPlane: (si, c) => planeOf(c) };
  }
  // a stack: frames of one file, or one frame per file sorted by position along the slice direction
  s.sizeX = info.cols; s.sizeY = info.rows;
  if (list.length > 1) {
    const ori = nums(t0.get(K.orient));
    const nrm = ori.length === 6 ? [ori[1] * ori[5] - ori[2] * ori[4], ori[2] * ori[3] - ori[0] * ori[5], ori[0] * ori[4] - ori[1] * ori[3]] : [0, 0, 1];
    const key = (x) => { const p = nums(x.h.tags.get(K.pos)); return p.length === 3 ? p[0] * nrm[0] + p[1] * nrm[1] + p[2] * nrm[2] : parseInt(x.h.tags.get(K.inst) || '0', 10); };
    list.sort((a, b) => key(a) - key(b));
    const ks = list.map(key);
    const dz = ks.length > 1 ? Math.abs(ks[ks.length - 1] - ks[0]) / (ks.length - 1) : null;
    list = list.filter((x) => x.h.tags.get(K.rows) === info.rows && x.h.tags.get(K.cols) === info.cols);
    s.sizeZ = list.length;
    s.physical = { x: mm(ps[1] ?? ps[0]), y: mm(ps[0]), z: mm(dz || num(t0.get(K.between)) || num(t0.get(K.thick))) };
    planeOf = async (c, z) => { const x = list[z]; return toPlane(await decodeFrame(x.h, info, 0, await frameFn(x)), c); };
  } else {
    s.sizeZ = frames0;
    s.physical = { x: mm(ps[1] ?? ps[0]), y: mm(ps[0]), z: frames0 > 1 ? mm(num(t0.get(K.between)) || num(t0.get(K.thick))) : null };
    const x = list[0];
    planeOf = async (c, z) => toPlane(await decodeFrame(x.h, info, z, await frameFn(x)), c);
  }
  // color JPEG frames come out as RGB already; uncompressed YBR_FULL is converted here
  const ybr = info.photo === 'YBR_FULL' && s.sizeC === 3;
  return {
    format: list.length > 1 ? 'DICOM series' : 'DICOM', series: [s],
    readPlane: async (si, c, z) => {
      if (!ybr) return planeOf(c, z);
      const [Y, Cb, Cr] = await Promise.all([0, 1, 2].map((k) => planeOf(k, z)));
      const out = arrayFor(s.dtype, Y.length);
      for (let i = 0; i < Y.length; i++) {
        const v = c === 0 ? Y[i] + 1.402 * (Cr[i] - 128) : c === 1 ? Y[i] - 0.344136 * (Cb[i] - 128) - 0.714136 * (Cr[i] - 128) : Y[i] + 1.772 * (Cb[i] - 128);
        out[i] = Math.max(0, Math.min(255, Math.round(v)));
      }
      return out;
    },
  };
}
