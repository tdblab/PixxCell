// SPDX-License-Identifier: GPL-3.0-or-later
// Simpler scientific image formats, each a header plus raw (or gzip-compressed) pixels:
// NIfTI-1/2 and Analyze 7.5, NRRD, FITS, ICS/IDS, Bio-Rad PIC, Vaa3D .v3draw, PGM/PPM, OME-XML.
import { gunzipSync, decompressSync } from 'fflate';
import { emptySeries, arrayFor, bytesPer } from './model.js';
import { companionIndex, readText } from './companions.js';
import { latin1 } from './source.js';
import { parseXML, findAll, children, child, num } from './xml.js';

const UM = { m: 1e6, meter: 1e6, meters: 1e6, mm: 1e3, millimeter: 1e3, millimeters: 1e3, cm: 1e4, um: 1, 'µm': 1, micron: 1, microns: 1, micrometer: 1, micrometers: 1, nm: 1e-3, nanometer: 1e-3, nanometers: 1e-3, a: 1e-4, angstrom: 1e-4 };

// A byte store for the pixel data: a range of a file, or bytes already in memory (decompressed).
function fileStore(src, offset) { return { read: (o, n) => src.bytes(offset + o, n) }; }
function memStore(bytes) { return { read: async (o, n) => bytes.subarray(o, o + n) }; }
function swapInPlace(b, bps) {
  for (let i = 0; i < b.length; i += bps) for (let a = 0, c = bps - 1; a < c; a++, c--) { const t = b[i + a]; b[i + a] = b[i + c]; b[i + c] = t; }
}

// Reader for pixel data laid out by axes (fastest first), e.g. ['X','Y','Z','C','T'] or ['C','X','Y','Z'].
// sizes: { X, Y, Z, C, T }. Returns readPlane(c, z, t) giving the plane as the series' dtype.
export function layoutPlanes(store, s, order, le, opts = {}) {
  const bps = bytesPer(s.dtype);
  const size = { X: s.sizeX, Y: s.sizeY, Z: s.sizeZ || 1, C: s.sizeC || 1, T: s.sizeT || 1 };
  const stride = {}; let acc = bps;
  for (const a of order) { stride[a] = acc; acc *= size[a] || 1; }
  for (const a of 'XYZCT') if (stride[a] == null) stride[a] = 0;
  const W = size.X, H = size.Y;
  const signedFix = opts.signedToUnsigned;   // e.g. FITS 16-bit with BZERO=32768
  return async (c, z, t) => {
    const base = c * stride.C + z * stride.Z + t * stride.T;
    let raw;
    if (stride.X === bps && stride.Y === W * bps) raw = new Uint8Array(await store.read(base, W * H * bps));
    else {
      const span = (H - 1) * stride.Y + (W - 1) * stride.X + bps;
      const blk = await store.read(base, span);
      raw = new Uint8Array(W * H * bps);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const o = y * stride.Y + x * stride.X, d = (y * W + x) * bps;
        for (let k = 0; k < bps; k++) raw[d + k] = blk[o + k];
      }
    }
    if (!le && bps > 1) swapInPlace(raw, bps);
    const out = arrayFor(s.dtype, raw.buffer.byteLength === raw.length && raw.byteOffset === 0 ? raw.buffer : raw.slice().buffer);
    if (signedFix) for (let i = 0; i < out.length; i++) out[i] ^= signedFix;
    return out;
  };
}

const unzip = (b) => { try { return gunzipSync(b); } catch { return decompressSync(b); } };
const isGz = (b) => b[0] === 0x1f && b[1] === 0x8b;

// ---------------- NIfTI-1 / NIfTI-2 / Analyze 7.5 ----------------
const NII_TYPES = { 2: 'uint8', 4: 'int16', 8: 'int32', 16: 'float32', 64: 'float64', 256: 'int8', 512: 'uint16', 768: 'uint32', 128: 'rgb', 2304: 'rgba' };

export async function openNIfTI(src) {
  let head = await src.bytes(0, Math.min(src.size, 1024));
  let all = null;
  if (isGz(head)) { all = unzip(await src.bytes(0, src.size)); head = all.subarray(0, 1024); }
  const dv = new DataView(head.buffer, head.byteOffset, head.byteLength);
  let le = true, v2 = false;
  const hs = dv.getInt32(0, true);
  if (hs === 348) le = true; else if (dv.getInt32(0, false) === 348) le = false;
  else if (hs === 540) { v2 = true; le = true; } else if (dv.getInt32(0, false) === 540) { v2 = true; le = false; }
  else throw new Error('Not a NIfTI or Analyze file');
  const dim = [], pix = [];
  let dtc, voxOff, units = 0, magic;
  if (!v2) {
    for (let i = 0; i < 8; i++) { dim.push(dv.getInt16(40 + 2 * i, le)); pix.push(dv.getFloat32(76 + 4 * i, le)); }
    dtc = dv.getInt16(70, le); voxOff = dv.getFloat32(108, le); units = dv.getUint8(123);
    magic = latin1(head.subarray(344, 347));
  } else {
    for (let i = 0; i < 8; i++) { dim.push(Number(dv.getBigInt64(16 + 8 * i, le))); pix.push(dv.getFloat64(104 + 8 * i, le)); }
    dtc = dv.getInt16(12, le); voxOff = Number(dv.getBigInt64(168, le)); units = dv.getUint8(500);
    magic = latin1(head.subarray(4, 7));
  }
  const nd = dim[0];
  const t = NII_TYPES[dtc];
  if (!t) throw new Error(`NIfTI data type ${dtc} is not supported`);
  const rgb = t === 'rgb' || t === 'rgba';
  const s = emptySeries();
  s.name = src.name;
  s.sizeX = dim[1] || 1; s.sizeY = nd >= 2 ? dim[2] || 1 : 1; s.sizeZ = nd >= 3 ? dim[3] || 1 : 1;
  s.sizeT = nd >= 4 ? dim[4] || 1 : 1;
  const comps = nd >= 5 ? dim[5] || 1 : 1;
  s.sizeC = rgb ? (t === 'rgb' ? 3 : 4) : comps;
  s.dtype = rgb ? 'uint8' : t;
  const sp = { 1: 1e6, 2: 1e3, 3: 1 }[units & 7];
  const toUm = (v) => (v > 0 ? v * (sp ?? 1) : null);
  s.physical = { x: toUm(pix[1]), y: toUm(pix[2]), z: s.sizeZ > 1 ? toUm(pix[3]) : null };
  s.channels = Array.from({ length: s.sizeC }, (_, i) => ({ index: i, name: rgb ? 'RGBA'[i] : '' }));
  s.metaSource = sp ? 'NIfTI header' : 'NIfTI header (units not stated)';
  const pair = magic === 'ni1' || magic === 'ni2' || (!magic.startsWith('n+') && /\.hdr(\.gz)?$/i.test(src.name));
  let store;
  if (pair) {
    const idx = companionIndex(src);
    const img = idx.byName(src.name.replace(/\.hdr(\.gz)?$/i, '.img')) || idx.byName(src.name.replace(/\.hdr(\.gz)?$/i, '.img.gz'));
    if (!img) throw new Error(`This header file needs its image file (${src.name.replace(/\.hdr(\.gz)?$/i, '.img')}). Select both files together.`);
    const h2 = await img.bytes(0, 2);
    store = isGz(h2) ? memStore(unzip(await img.bytes(0, img.size))) : fileStore(img, 0);
  } else store = all ? memStore(all.subarray(Math.round(voxOff))) : fileStore(src, Math.round(voxOff));
  const order = rgb ? ['C', 'X', 'Y', 'Z', 'T'] : ['X', 'Y', 'Z', 'T', 'C'];
  const rp = layoutPlanes(store, s, order, le);
  return { format: pair ? (magic.startsWith('ni') ? 'NIfTI (.hdr/.img)' : 'Analyze 7.5') : 'NIfTI', series: [s], readPlane: (si, c, z, tt) => rp(c, z, tt) };
}

// ---------------- NRRD ----------------
const NRRD_TYPES = {
  'signed char': 'int8', int8: 'int8', int8_t: 'int8', uchar: 'uint8', 'unsigned char': 'uint8', uint8: 'uint8', uint8_t: 'uint8',
  short: 'int16', 'short int': 'int16', 'signed short': 'int16', 'signed short int': 'int16', int16: 'int16', int16_t: 'int16',
  ushort: 'uint16', 'unsigned short': 'uint16', 'unsigned short int': 'uint16', uint16: 'uint16', uint16_t: 'uint16',
  int: 'int32', 'signed int': 'int32', int32: 'int32', int32_t: 'int32', uint: 'uint32', 'unsigned int': 'uint32', uint32: 'uint32', uint32_t: 'uint32',
  float: 'float32', double: 'float64',
};

export async function openNRRD(src) {
  const head = await src.bytes(0, Math.min(src.size, 65536));
  const txt = latin1(head);
  if (!txt.startsWith('NRRD')) throw new Error('Not a NRRD file');
  const end = txt.search(/\r?\n\r?\n/);
  const hdr = end < 0 ? txt : txt.slice(0, end);
  const dataStart = end < 0 ? src.size : end + (txt[end] === '\r' ? 4 : 2);
  const f = {};
  for (const line of hdr.split(/\r?\n/).slice(1)) {
    if (line.startsWith('#')) continue;
    const m = /^([^:]+):=?\s*(.*)$/.exec(line); if (m) f[m[1].trim().toLowerCase()] = m[2].trim();
  }
  const dtype = NRRD_TYPES[(f.type || '').toLowerCase()];
  if (!dtype) throw new Error(`NRRD type "${f.type}" is not supported`);
  const sizes = (f.sizes || '').split(/\s+/).map(Number);
  const kinds = (f.kinds || '').split(/\s+/).map((k) => k.toLowerCase());
  const enc = (f.encoding || 'raw').toLowerCase();
  if (!['raw', 'gzip', 'gz'].includes(enc)) throw new Error(`NRRD "${enc}" encoding is not supported yet (raw and gzip are)`);
  const le = (f.endian || 'little').toLowerCase() !== 'big';
  // which axis is channels: the first axis if it is small and marked as color/vector/list
  const cFirst = sizes.length > 2 && sizes[0] <= 4 && /color|vector|list|rgb|hsv|xyz|rgba|complex|covariant/.test(kinds[0] || '');
  const sp = sizes.slice(cFirst ? 1 : 0);
  const s = emptySeries();
  s.name = src.name; s.dtype = dtype;
  s.sizeC = cFirst ? sizes[0] : 1;
  s.sizeX = sp[0] || 1; s.sizeY = sp[1] || 1; s.sizeZ = sp[2] || 1; s.sizeT = sp[3] || 1;
  let spacing = (f.spacings || '').split(/\s+/).map(Number).filter((x) => !Number.isNaN(x));
  if (f['space directions']) {
    const vecs = [...f['space directions'].matchAll(/\(([^)]*)\)|none/g)].filter((m) => m[1]).map((m) => m[1].split(',').map(Number));
    spacing = vecs.map((v) => Math.hypot(...v));
  } else if (cFirst) spacing = spacing.slice(1);
  const unit = (f['space units'] || '').replace(/"/g, '').split(/\s+/)[0]?.toLowerCase();
  const k = UM[unit] ?? 1;
  s.physical = { x: spacing[0] > 0 ? spacing[0] * k : null, y: spacing[1] > 0 ? spacing[1] * k : null, z: s.sizeZ > 1 && spacing[2] > 0 ? spacing[2] * k : null };
  s.channels = Array.from({ length: s.sizeC }, (_, i) => ({ index: i, name: s.sizeC >= 3 && /color|rgb/.test(kinds[0]) ? 'RGBA'[i] : '' }));
  s.metaSource = 'NRRD header';
  let data = src, off = dataStart;
  if (f['data file'] || f.datafile) {
    const name = (f['data file'] || f.datafile).split(/\s+/)[0];
    const idx = companionIndex(src);
    data = idx.get(name) || idx.byName(name.split('/').pop());
    if (!data) throw new Error(`This NRRD header needs its data file (${name}). Select both files together.`);
    off = Number(f['byte skip'] || 0) > 0 ? Number(f['byte skip']) : 0;
  }
  const store = enc === 'raw' ? fileStore(data, off) : memStore(unzip(await data.bytes(off, data.size - off)));
  const rp = layoutPlanes(store, s, cFirst ? ['C', 'X', 'Y', 'Z', 'T'] : ['X', 'Y', 'Z', 'T'], le);
  return { format: 'NRRD', series: [s], readPlane: (si, c, z, t) => rp(c, z, t) };
}

// ---------------- FITS ----------------
export async function openFITS(src) {
  let pos = 0;
  for (let hdu = 0; hdu < 32 && pos < src.size; hdu++) {
    const cards = {};
    let ended = false;
    while (!ended && pos < src.size) {
      const blk = latin1(await src.bytes(pos, 2880)); pos += 2880;
      for (let i = 0; i < 36; i++) {
        const card = blk.slice(i * 80, i * 80 + 80);
        const key = card.slice(0, 8).trim();
        if (key === 'END') { ended = true; break; }
        if (card[8] === '=') cards[key] = card.slice(10).split('/')[0].trim().replace(/^'(.*)'$/, '$1').trim();
      }
    }
    const naxis = +cards.NAXIS || 0, bitpix = +cards.BITPIX;
    const n = [];
    for (let i = 1; i <= naxis; i++) n.push(+cards['NAXIS' + i]);
    const bytes = n.length ? Math.abs(bitpix) / 8 * n.reduce((a, b) => a * b, 1) * (+cards.GCOUNT || 1) : 0;
    if (naxis >= 2 && (hdu === 0 || cards.XTENSION === 'IMAGE')) {
      const bzero = +cards.BZERO || 0, bscale = cards.BSCALE ? +cards.BSCALE : 1;
      let dtype = { 8: 'uint8', 16: 'int16', 32: 'int32', '-32': 'float32', '-64': 'float64' }[bitpix];
      if (!dtype) throw new Error(`FITS BITPIX ${bitpix} is not supported`);
      let fix = 0;
      if (bitpix === 16 && bzero === 32768 && bscale === 1) { dtype = 'uint16'; fix = 0x8000; }
      if (bitpix === 32 && bzero === 2147483648 && bscale === 1) { dtype = 'uint32'; fix = 0x80000000; }
      const s = emptySeries();
      s.name = src.name; s.dtype = dtype;
      s.sizeX = n[0]; s.sizeY = n[1]; s.sizeZ = n[2] || 1; s.sizeT = n[3] || 1; s.sizeC = 1;
      s.channels = [{ index: 0, name: cards.OBJECT || '' }];
      s.metaSource = 'FITS header';
      const rp = layoutPlanes(fileStore(src, pos), s, ['X', 'Y', 'Z', 'T'], false, { signedToUnsigned: fix });
      // FITS images start at the bottom row: flip so they look as in astronomy viewers
      return { format: 'FITS', series: [s], readPlane: async (si, c, z, t) => flipY(await rp(c, z, t), s.sizeX, s.sizeY) };
    }
    pos += Math.ceil(bytes / 2880) * 2880;
  }
  throw new Error('No image found in this FITS file');
}
function flipY(a, W, H) {
  const out = new a.constructor(a.length);
  for (let y = 0; y < H; y++) out.set(a.subarray(y * W, y * W + W), (H - 1 - y) * W);
  return out;
}

// ---------------- ICS / IDS (Image Cytometry Standard, SVI Huygens) ----------------
export async function openICS(src) {
  const txt = latin1(await src.bytes(0, Math.min(src.size, 1 << 20)));
  const fs = txt[0], rs = txt[1];
  const lines = txt.slice(2).split(rs === '\n' || rs === '\r' ? /\r?\n/ : rs);
  const f = {};
  let endAt = -1, p = 2;
  for (const line of lines) {
    p += line.length + 1;
    const parts = line.split(fs === ' ' ? /\s+/ : fs).map((x) => x.trim());
    if (parts[0] === 'end') { endAt = p; break; }
    if (parts.length < 2) continue;
    f[parts[0] + ' ' + parts[1]] = parts.slice(2);
    if (parts[0] === 'ics_version' || parts[0] === 'filename') f[parts[0]] = parts.slice(1);
  }
  const order = (f['layout order'] || []).map((x) => x.toLowerCase());
  const sizes = (f['layout sizes'] || []).map(Number);
  if (!order.length || order[0] !== 'bits') throw new Error('This ICS header has no layout');
  const bits = sizes[0];
  const fmt = (f['representation format'] || ['integer'])[0].toLowerCase();
  const signed = (f['representation sign'] || ['unsigned'])[0].toLowerCase() === 'signed';
  const comp = (f['representation compression'] || ['uncompressed'])[0].toLowerCase();
  const bo = (f['representation byte_order'] || ['1']).map(Number);
  const le = bo.length < 2 || bo[0] < bo[1];
  const dtype = fmt === 'real' ? (bits === 64 ? 'float64' : 'float32') : (signed ? '' : 'u') + 'int' + bits;
  const AX = { x: 'X', y: 'Y', z: 'Z', t: 'T', c: 'C', ch: 'C', channel: 'C', channels: 'C', probe: 'C', p: 'C' };
  const axes = order.slice(1).map((a) => AX[a] || '?');
  const sz = { X: 1, Y: 1, Z: 1, C: 1, T: 1 };
  axes.forEach((a, i) => { if (a !== '?') sz[a] = sizes[i + 1]; });
  const s = emptySeries();
  s.name = src.name; s.dtype = dtype;
  s.sizeX = sz.X; s.sizeY = sz.Y; s.sizeZ = sz.Z; s.sizeC = sz.C; s.sizeT = sz.T;
  const scale = (f['parameter scale'] || []).map(Number);
  const units = (f['parameter units'] || []).map((u) => u.toLowerCase());
  const at = (a) => { const i = axes.indexOf(a); if (i < 0) return null; const v = scale[i + 1]; const k = UM[units[i + 1]] ?? 1; return v > 0 ? v * k : null; };
  s.physical = { x: at('X'), y: at('Y'), z: s.sizeZ > 1 ? at('Z') : null };
  const names = f['parameter labels'] ? null : null;
  s.channels = Array.from({ length: s.sizeC }, (_, i) => ({ index: i, name: names?.[i] || '' }));
  s.metaSource = 'ICS header';
  const v2 = (f.ics_version || [])[0] === '2.0';
  let data, off = 0;
  if (v2 && f['source file']) {
    const name = f['source file'][0];
    data = name && !name.toLowerCase().endsWith('.ics') ? companionIndex(src).byName(name.split(/[\\/]/).pop()) : src;
    off = Number((f['source offset'] || [endAt])[0]);
    if (data === src && !(off > 0)) off = endAt;
  } else {
    data = companionIndex(src).byName(src.name.replace(/\.ics$/i, '.ids'));
    if (!data) throw new Error(`This ICS header needs its data file (${src.name.replace(/\.ics$/i, '.ids')}). Select both files together.`);
  }
  if (!data) throw new Error('The data file named in this ICS header was not given');
  const store = comp === 'gzip' ? memStore(unzip(await data.bytes(off, data.size - off))) : fileStore(data, off);
  const rp = layoutPlanes(store, s, axes.filter((a) => a !== '?'), le);
  return { format: 'ICS', series: [s], readPlane: (si, c, z, t) => rp(c, z, t) };
}

// ---------------- Bio-Rad PIC (MRC-600 / Radiance confocals) ----------------
export async function openPIC(src) {
  const dv = await src.view(0, 76);
  if (dv.getUint16(54, true) !== 12345) throw new Error('Not a Bio-Rad PIC file');
  const nx = dv.getUint16(0, true), ny = dv.getUint16(2, true), np = dv.getUint16(4, true);
  const byteFmt = dv.getUint16(14, true);
  const s = emptySeries();
  s.name = src.name; s.dtype = byteFmt === 1 ? 'uint8' : 'uint16';
  s.sizeX = nx; s.sizeY = ny; s.sizeZ = np; s.sizeC = 1;
  s.channels = [{ index: 0, name: '' }];
  const dataBytes = nx * ny * np * (byteFmt === 1 ? 1 : 2);
  // calibration lives in the notes after the pixels: "AXIS_2 001 0.0 0.207 microns"
  try {
    const notes = latin1(await src.bytes(76 + dataBytes, Math.min(src.size - 76 - dataBytes, 96 * 400)));
    const ax = {};
    for (const m of notes.matchAll(/AXIS_(\d)\s+(\d+)\s+([-\d.eE+]+)\s+([-\d.eE+]+)\s+([A-Za-z]+)/g)) {
      if (+m[2] === 1) ax[m[1]] = (+m[4]) * (UM[m[5].toLowerCase()] ?? 1);
    }
    s.physical = { x: ax[2] || null, y: ax[3] || ax[2] || null, z: np > 1 ? ax[4] || null : null };
  } catch { /* no notes */ }
  s.metaSource = 'Bio-Rad PIC header';
  const rp = layoutPlanes(fileStore(src, 76), s, ['X', 'Y', 'Z'], true);
  return { format: 'Bio-Rad PIC', series: [s], readPlane: (si, c, z, t) => rp(c, z, t) };
}

// ---------------- Vaa3D .v3draw ----------------
export async function openV3DRaw(src) {
  const h = await src.bytes(0, 43);
  if (latin1(h.subarray(0, 24)) !== 'raw_image_stack_by_hpeng') throw new Error('Not a Vaa3D raw file');
  const le = String.fromCharCode(h[24]) !== 'B';
  const dv = new DataView(h.buffer, h.byteOffset, h.byteLength);
  const dt = dv.getInt16(25, le);
  const dtype = { 1: 'uint8', 2: 'uint16', 4: 'float32' }[dt];
  if (!dtype) throw new Error(`Vaa3D data type ${dt} is not supported`);
  const bps = dt;
  let sz = [0, 1, 2, 3].map((i) => dv.getInt32(27 + 4 * i, le)), hdr = 43;
  if (27 + sz.reduce((a, b) => a * b, 1) * bps + 16 !== src.size) {
    const s16 = [0, 1, 2, 3].map((i) => dv.getInt16(27 + 2 * i, le));
    if (27 + 8 + s16.reduce((a, b) => a * b, 1) * bps === src.size) { sz = s16; hdr = 35; }
  }
  const s = emptySeries();
  s.name = src.name; s.dtype = dtype;
  [s.sizeX, s.sizeY, s.sizeZ, s.sizeC] = sz;
  s.channels = Array.from({ length: s.sizeC }, (_, i) => ({ index: i, name: '' }));
  s.metaSource = 'Vaa3D header';
  const rp = layoutPlanes(fileStore(src, hdr), s, ['X', 'Y', 'Z', 'C'], le);
  return { format: 'Vaa3D raw', series: [s], readPlane: (si, c, z, t) => rp(c, z, t) };
}

// ---------------- PGM / PPM (binary and text) ----------------
export async function openPNM(src) {
  const head = latin1(await src.bytes(0, Math.min(src.size, 4096)));
  const m = /^P([2356])\s+(?:#.*\s+)*(\d+)\s+(?:#.*\s+)*(\d+)\s+(?:#.*\s+)*(\d+)\s/.exec(head);
  if (!m) throw new Error('Not a PGM/PPM file');
  const kind = +m[1], W = +m[2], H = +m[3], max = +m[4];
  const comps = kind === 3 || kind === 6 ? 3 : 1;
  const s = emptySeries();
  s.name = src.name; s.dtype = max > 255 ? 'uint16' : 'uint8';
  s.sizeX = W; s.sizeY = H; s.sizeC = comps;
  s.channels = Array.from({ length: comps }, (_, i) => ({ index: i, name: comps === 3 ? 'RGB'[i] : '' }));
  let store;
  if (kind === 5 || kind === 6) store = fileStore(src, m[0].length);
  else {
    const nums = latin1(await src.bytes(m[0].length, src.size - m[0].length)).trim().split(/\s+/).map(Number);
    const a = arrayFor(s.dtype, nums.length); a.set(nums);
    store = memStore(new Uint8Array(a.buffer));
  }
  const rp = layoutPlanes(store, s, ['C', 'X', 'Y'], kind === 2 || kind === 3);
  return { format: 'PGM / PPM', series: [s], readPlane: (si, c) => rp(c, 0, 0) };
}

// ---------------- OME-XML with pixels inside (BinData) ----------------
export async function openOMEXML(src, omeSeries) {
  const xml = await readText(src);
  const doc = parseXML(xml);
  const images = findAll(doc, 'Image');
  const series = omeSeries(xml);
  if (!series || !series.length) throw new Error('No images in this OME-XML file');
  series.forEach((s, i) => {
    const px = child(images[i], 'Pixels');
    s._bin = children(px, 'BinData');
    s.metaSource = 'OME-XML';
  });
  const order = (s) => s.dimOrder.replace(/^XY/, '');
  const readPlane = async (si, c, z, t) => {
    const s = series[si];
    const dims = { C: [c, s.sizeC], Z: [z, s.sizeZ], T: [t, s.sizeT] };
    let idx = 0, st = 1;
    for (const d of order(s)) { idx += dims[d][0] * st; st *= dims[d][1]; }
    const b = s._bin[idx];
    if (!b) return arrayFor(s.dtype, s.sizeX * s.sizeY);
    let bytes = Uint8Array.from(atob((b.text || '').replace(/\s+/g, '')), (ch) => ch.charCodeAt(0));
    const comp = (b.attrs.Compression || 'none').toLowerCase();
    if (comp === 'zlib') bytes = decompressSync(bytes);
    else if (comp !== 'none') throw new Error(`OME-XML ${comp} compression is not supported`);
    if (b.attrs.BigEndian === 'true') swapInPlace(bytes, bytesPer(s.dtype));
    return arrayFor(s.dtype, bytes.slice().buffer);
  };
  return { format: 'OME-XML', series, readPlane };
}

// ---------------- Amira / Avizo .am (AmiraMesh) ----------------
const AM_TYPES = { byte: 'uint8', ubyte: 'uint8', sbyte: 'int8', short: 'int16', ushort: 'uint16', int: 'int32', float: 'float32', double: 'float64' };

export async function openAmira(src) {
  const head = latin1(await src.bytes(0, Math.min(src.size, 1 << 16)));
  const first = head.slice(0, head.indexOf('\n'));
  if (!/^#\s*(AmiraMesh|Avizo|HyperSurface)/i.test(first)) throw new Error('Not an Amira/Avizo file');
  if (/ASCII/i.test(first)) throw new Error('ASCII Amira files are not supported yet (binary ones are)');
  const le = /LITTLE-ENDIAN/i.test(first);
  const lat = /define\s+Lattice\s+(\d+)\s+(\d+)(?:\s+(\d+))?/.exec(head);
  if (!lat) throw new Error('This Amira file has no image lattice');
  const nx = +lat[1], ny = +lat[2], nz = +(lat[3] || 1);
  // data blocks: "Lattice { ushort[2] Data } @1(HxZip,1234)"
  const blocks = [...head.matchAll(/Lattice\s*\{\s*(\w+)(?:\[(\d+)\])?\s+\w+\s*\}\s*@(\d+)(?:\((\w+),(\d+)\))?/g)]
    .map((m) => ({ type: m[1].toLowerCase(), n: +(m[2] || 1), id: m[3], enc: m[4] || '', clen: +(m[5] || 0) }));
  if (!blocks.length) throw new Error('This Amira file has no lattice data');
  const b0 = blocks[0];
  const dtype = AM_TYPES[b0.type];
  if (!dtype) throw new Error(`Amira data type ${b0.type} is not supported`);
  const bb = /BoundingBox\s+([-\d.eE+]+)\s+([-\d.eE+]+)\s+([-\d.eE+]+)\s+([-\d.eE+]+)\s+([-\d.eE+]+)\s+([-\d.eE+]+)/.exec(head);
  const s = emptySeries();
  s.name = src.name; s.dtype = dtype;
  s.sizeX = nx; s.sizeY = ny; s.sizeZ = nz; s.sizeC = b0.n;
  if (bb) {
    const st = (a, b, n) => (n > 1 && +b !== +a ? Math.abs(+b - +a) / (n - 1) : null);
    s.physical = { x: st(bb[1], bb[2], nx), y: st(bb[3], bb[4], ny), z: nz > 1 ? st(bb[5], bb[6], nz) : null };
  }
  s.channels = Array.from({ length: s.sizeC }, (_, i) => ({ index: i, name: '' }));
  s.metaSource = 'Amira header (units as saved)';
  const marker = `\n@${b0.id}\n`;
  const at = head.indexOf(marker, head.indexOf('# Data section') >= 0 ? head.indexOf('# Data section') : 0);
  if (at < 0) throw new Error('The data section of this Amira file was not found');
  const off = at + marker.length;
  const total = nx * ny * nz * b0.n * bytesPer(dtype);
  let store;
  if (b0.enc === 'HxZip') store = memStore(unzip(await src.bytes(off, b0.clen)));
  else if (b0.enc === 'HxByteRLE') {
    const raw = await src.bytes(off, b0.clen), out = new Uint8Array(total);
    for (let i = 0, o = 0; i < raw.length && o < total;) {
      const c = raw[i++];
      if (c & 0x80) { const n = c & 0x7f; out.set(raw.subarray(i, i + n), o); i += n; o += n; } else { out.fill(raw[i++], o, o + c); o += c; }
    }
    store = memStore(out);
  } else store = fileStore(src, off);
  const rp = layoutPlanes(store, s, ['C', 'X', 'Y', 'Z'], le);
  return { format: 'Amira / Avizo', series: [s], readPlane: (si, c, z) => rp(c, z, 0) };
}
