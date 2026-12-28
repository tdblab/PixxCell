// SPDX-License-Identifier: GPL-3.0-or-later
// TIFF family reader: OME-TIFF, ImageJ hyperstacks, BigTIFF, Zeiss LSM, QPTIFF, plain multipage TIFF.
import { u64, latin1 } from './source.js';
import { inflate, lzw, packbits, zstd, undoPredictor2, undoPredictor3 } from './codecs.js';
import { decodeJPEGFamily, decodeJPEG2000, decodeJPEGXR, decodeWithBrowser, jpegKind } from './wasmcodecs.js';
import { parseXML, find, findAll, child, children, num } from './xml.js';
import { arrayFor, emptySeries } from './model.js';

const TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4, 16: 8, 17: 8, 18: 8 };

async function readIFD(src, off, le, big) {
  const hdr = await src.view(off, big ? 8 : 2);
  const n = big ? u64(hdr, 0, le) : hdr.getUint16(0, le);
  const entSize = big ? 20 : 12;
  const dv = await src.view(off + (big ? 8 : 2), n * entSize + (big ? 8 : 4));
  const tags = {};
  for (let i = 0; i < n; i++) {
    const e = i * entSize;
    const tag = dv.getUint16(e, le);
    const type = dv.getUint16(e + 2, le);
    const count = big ? u64(dv, e + 4, le) : dv.getUint32(e + 4, le);
    const size = (TYPE_SIZE[type] || 1) * count;
    const inline = big ? 8 : 4;
    let vdv, voff;
    if (size <= inline) { vdv = dv; voff = e + (big ? 12 : 8); }
    else {
      const ptr = big ? u64(dv, e + 12, le) : dv.getUint32(e + 8, le);
      tags[tag] = { type, count, ptr, lazy: true };
      // Fetch only what we need eagerly (bounded size); large arrays are read lazily.
      if (size > 1 << 20 && tag !== 270) continue;
      vdv = await src.view(ptr, size); voff = 0;
    }
    tags[tag] = { type, count, value: decodeValues(vdv, voff, type, count, le) };
  }
  const nextOff = n * entSize;
  const next = big ? u64(dv, nextOff, le) : dv.getUint32(nextOff, le);
  return { tags, next };
}

function decodeValues(dv, off, type, count, le) {
  switch (type) {
    case 2: { // ASCII
      const b = new Uint8Array(dv.buffer, dv.byteOffset + off, count);
      let s = latin1(b);
      const z = s.indexOf('\0'); if (z >= 0) s = s.slice(0, z);
      return s;
    }
    case 1: case 6: case 7: return Array.from(new Uint8Array(dv.buffer, dv.byteOffset + off, count));
    case 3: { const a = new Array(count); for (let i = 0; i < count; i++) a[i] = dv.getUint16(off + 2 * i, le); return a; }
    case 8: { const a = new Array(count); for (let i = 0; i < count; i++) a[i] = dv.getInt16(off + 2 * i, le); return a; }
    case 4: case 13: { const a = new Array(count); for (let i = 0; i < count; i++) a[i] = dv.getUint32(off + 4 * i, le); return a; }
    case 9: { const a = new Array(count); for (let i = 0; i < count; i++) a[i] = dv.getInt32(off + 4 * i, le); return a; }
    case 5: { const a = new Array(count); for (let i = 0; i < count; i++) a[i] = dv.getUint32(off + 8 * i, le) / (dv.getUint32(off + 8 * i + 4, le) || 1); return a; }
    case 10: { const a = new Array(count); for (let i = 0; i < count; i++) a[i] = dv.getInt32(off + 8 * i, le) / (dv.getInt32(off + 8 * i + 4, le) || 1); return a; }
    case 11: { const a = new Array(count); for (let i = 0; i < count; i++) a[i] = dv.getFloat32(off + 4 * i, le); return a; }
    case 12: { const a = new Array(count); for (let i = 0; i < count; i++) a[i] = dv.getFloat64(off + 8 * i, le); return a; }
    case 16: case 18: { const a = new Array(count); for (let i = 0; i < count; i++) a[i] = u64(dv, off + 8 * i, le); return a; }
    case 17: { const a = new Array(count); for (let i = 0; i < count; i++) a[i] = Number(dv.getBigInt64(off + 8 * i, le)); return a; }
    default: return [];
  }
}

async function tagValue(src, ifd, tag, le) {
  const t = ifd.tags[tag];
  if (!t) return undefined;
  if (t.value !== undefined) return t.value;
  const size = (TYPE_SIZE[t.type] || 1) * t.count;
  const dv = await src.view(t.ptr, size);
  t.value = decodeValues(dv, 0, t.type, t.count, le);
  return t.value;
}

const first = (v, d) => (v === undefined ? d : Array.isArray(v) ? v[0] : v);

function pageInfo(ifd) {
  const T = ifd.tags;
  const g = (k, d) => first(T[k]?.value, d);
  const bits = g(258, 1);
  const spp = g(277, 1);
  const fmt = g(339, 1);
  return {
    width: g(256, 0), height: g(257, 0), bits, spp, fmt,
    compression: g(259, 1), predictor: g(317, 1), planar: g(284, 1),
    rowsPerStrip: g(278, 0xffffffff), tileW: g(322, 0), tileH: g(323, 0),
    subfile: g(254, 0), photometric: g(262, 1), jpegTables: T[347]?.value || null,
  };
}

function dtypeOf(bits, fmt) {
  if (fmt === 3) return bits === 64 ? 'float64' : 'float32';
  if (fmt === 2) return bits === 8 ? 'int8' : bits === 16 ? 'int16' : 'int32';
  return bits <= 8 ? 'uint8' : bits <= 16 ? 'uint16' : 'uint32';
}

// JPEG-compressed TIFF tiles (slide scanners, QPTIFF H&E): the browser decodes them. Shared tables (tag 347)
// are joined in front of each tile. Returns the tile as 8-bit samples, interleaved like other chunks.
async function decodeJPEG(raw, info, w, h) {
  if (info.bits !== 8) throw new Error(`${info.bits}-bit JPEG TIFFs are not supported`);
  let bytes = raw;
  const t = info.jpegTables;
  if (t && t.length > 4) {
    const tb = t instanceof Uint8Array ? t : Uint8Array.from(t);
    bytes = new Uint8Array(tb.length - 2 + raw.length - 2);
    bytes.set(tb.subarray(0, tb.length - 2)); bytes.set(raw.subarray(2), tb.length - 2);
  }
  if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas !== 'function') throw new Error('This browser cannot decode JPEG-compressed TIFF files');
  const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const cv = new OffscreenCanvas(w, h), g = cv.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0); bmp.close();
  const rgba = g.getImageData(0, 0, w, h).data;
  const spp = info.planar === 2 ? 1 : info.spp;
  const out = new Uint8Array(w * h * spp);
  for (let i = 0, o = 0; i < w * h; i++) for (let k = 0; k < spp; k++) out[o++] = rgba[i * 4 + Math.min(k, 2)];
  return out;
}

// Shared JPEG tables (tag 347) joined in front of a tile, as decoders expect a complete stream.
function withTables(raw, info) {
  const t = info.jpegTables;
  if (!t || t.length <= 4) return raw;
  const tb = t instanceof Uint8Array ? t : Uint8Array.from(t);
  const bytes = new Uint8Array(tb.length - 2 + raw.length - 2);
  bytes.set(tb.subarray(0, tb.length - 2)); bytes.set(raw.subarray(2), tb.length - 2);
  return bytes;
}

async function browserDecoded(raw, type, info, w, h) {
  const r = await decodeWithBrowser(raw, type);
  const n = r.width * r.height, ch = Math.min(info.planar === 2 ? 1 : info.spp, 4);
  const data = new Uint8Array(n * ch);
  for (let i = 0; i < n; i++) for (let k = 0; k < ch; k++) data[i * ch + k] = r.rgba[i * 4 + k];
  return { width: r.width, height: r.height, channels: ch, bits: 8, data };
}

// A decoded block (any codec) as this page's sample type, w x h pixels with spp samples each.
function fitDecoded(r, info, w, h) {
  if (!r) throw new Error('Could not decode this image block');
  const spp = info.planar === 2 ? 1 : info.spp;
  const out = arrayFor(dtypeOf(info.bits, info.fmt), w * h * spp);
  const ch = r.channels, cw = Math.min(w, r.width), chh = Math.min(h, r.height), kk = Math.min(spp, ch);
  for (let y = 0; y < chh; y++) for (let x = 0; x < cw; x++) {
    const si = (y * r.width + x) * ch, oi = (y * w + x) * spp;
    for (let k = 0; k < kk; k++) out[oi + k] = r.data[si + k];
  }
  return out;
}

async function decodeChunk(src, offset, count, info, le, w, h) {
  const raw = await src.bytes(offset, count);
  const bps = Math.ceil(info.bits / 8);
  const spp = info.planar === 2 ? 1 : info.spp;
  const expected = w * h * spp * bps;
  let data;
  switch (info.compression) {
    case 1: data = raw; break;
    case 5: data = lzw(raw, expected); break;
    case 8: case 32946: data = inflate(raw); break;
    case 32773: data = packbits(raw, expected); break;
    case 50000: case 34926: data = zstd(raw); break;
    case 6: case 7: {
      if (info.bits === 8 && jpegKind(withTables(raw, info)) === 'jpeg') return decodeJPEG(raw, info, w, h);
      return fitDecoded(await decodeJPEGFamily(withTables(raw, info)), info, w, h);   // lossless / JPEG-LS / 12-16 bit
    }
    case 33003: case 33004: case 33005: case 34712: return fitDecoded(await decodeJPEG2000(raw), info, w, h);
    case 22610: case 34934: return fitDecoded(await decodeJPEGXR(raw), info, w, h);
    case 34892: return fitDecoded(await decodeJPEGFamily(withTables(raw, info)) || await browserDecoded(raw, 'image/jpeg', info, w, h), info, w, h);
    case 50001: case 34927: return fitDecoded(await browserDecoded(raw, 'image/webp', info, w, h), info, w, h);
    case 34933: return fitDecoded(await browserDecoded(raw, 'image/png', info, w, h), info, w, h);
    default: throw new Error(`TIFF compression ${info.compression} is not supported in the browser. Re-save as uncompressed, LZW, Deflate or Zstd TIFF.`);
  }
  if (info.predictor === 3) data = undoPredictor3(new Uint8Array(data), w, h, spp, bps);
  // copy into aligned buffer
  const buf = new Uint8Array(expected);
  buf.set(data.subarray(0, Math.min(expected, data.length)));
  if (info.bits === 1) throw new Error('1-bit TIFFs are not supported');
  if (bps > 1 && !le && info.predictor !== 3) {
    // byte swap big-endian
    for (let i = 0; i < buf.length; i += bps) {
      for (let a = 0, b = bps - 1; a < b; a++, b--) { const t = buf[i + a]; buf[i + a] = buf[i + b]; buf[i + b] = t; }
    }
  }
  const arr = arrayFor(dtypeOf(info.bits, info.fmt), buf.buffer);
  if (info.predictor === 2) undoPredictor2(arr, w, h, spp);
  return arr;
}

// Read a whole page; returns array of per-sample planes (length spp) of the page dtype.
async function readPage(src, ifd, le) {
  const info = pageInfo(ifd);
  const { width: W, height: H, spp } = info;
  const dtype = dtypeOf(info.bits, info.fmt);
  const planes = [];
  for (let s = 0; s < spp; s++) planes.push(arrayFor(dtype, W * H));
  const samplesPerChunk = info.planar === 2 ? 1 : spp;
  if (info.tileW && info.tileH) {
    const offs = await tagValue(src, ifd, 324, le);
    const cnts = await tagValue(src, ifd, 325, le);
    const tw = info.tileW, th = info.tileH;
    const tx = Math.ceil(W / tw), ty = Math.ceil(H / th);
    const perPlane = tx * ty;
    for (let i = 0; i < offs.length; i++) {
      const plane = info.planar === 2 ? Math.floor(i / perPlane) : 0;
      const k = i % perPlane;
      const x0 = (k % tx) * tw, y0 = Math.floor(k / tx) * th;
      const tile = await decodeChunk(src, offs[i], cnts[i], info, le, tw, th);
      for (let y = 0; y < th && y0 + y < H; y++) {
        for (let x = 0; x < tw && x0 + x < W; x++) {
          const si = (y * tw + x) * samplesPerChunk;
          const di = (y0 + y) * W + x0 + x;
          if (info.planar === 2) planes[plane][di] = tile[si];
          else for (let s = 0; s < spp; s++) planes[s][di] = tile[si + s];
        }
      }
    }
  } else {
    const offs = await tagValue(src, ifd, 273, le);
    const cnts = (await tagValue(src, ifd, 279, le)) || offs.map(() => W * H * Math.ceil(info.bits / 8) * samplesPerChunk);
    const rps = Math.min(info.rowsPerStrip || H, H);
    const stripsPerPlane = Math.ceil(H / rps);
    for (let i = 0; i < offs.length; i++) {
      const plane = info.planar === 2 ? Math.floor(i / stripsPerPlane) : 0;
      const k = i % stripsPerPlane;
      const y0 = k * rps;
      const rows = Math.min(rps, H - y0);
      const strip = await decodeChunk(src, offs[i], cnts[i], info, le, W, rows);
      if (info.planar === 2 || spp === 1) {
        planes[plane].set(strip.subarray(0, rows * W), y0 * W);
      } else {
        for (let p = 0; p < rows * W; p++) for (let s = 0; s < spp; s++) planes[s][y0 * W + p] = strip[p * spp + s];
      }
    }
  }
  return planes;
}

function parseImageJ(desc) {
  if (!desc || !desc.startsWith('ImageJ=')) return null;
  const o = {};
  for (const line of desc.split('\n')) {
    const k = line.indexOf('=');
    if (k > 0) o[line.slice(0, k).trim()] = line.slice(k + 1).trim();
  }
  return o;
}

const UNIT_UM = { m: 1e6, mm: 1e3, cm: 1e4, '\u00b5m': 1, '\u03bcm': 1, um: 1, micron: 1, microns: 1, nm: 1e-3, pm: 1e-6, '\u00c5': 1e-4 };

export function omeSeries(xmlStr) {
  const doc = parseXML(xmlStr);
  const ome = find(doc, 'OME');
  if (!ome) return null;
  const instruments = {};
  for (const ins of findAll(ome, 'Instrument')) {
    const objs = {};
    for (const o of children(ins, 'Objective')) objs[o.attrs.ID] = o;
    instruments[ins.attrs.ID] = { objs, lasers: findAll(ins, 'Laser') };
  }
  const images = children(ome, 'Image');
  return images.map((img) => {
    const px = child(img, 'Pixels');
    const a = px.attrs;
    const conv = (v, u) => (v == null ? null : num(v) * (UNIT_UM[u || 'µm'] ?? 1));
    const s = emptySeries();
    s.name = img.attrs.Name || img.attrs.ID;
    s.sizeX = +a.SizeX; s.sizeY = +a.SizeY; s.sizeZ = +a.SizeZ || 1; s.sizeC = +a.SizeC || 1; s.sizeT = +a.SizeT || 1;
    s.dtype = { uint8: 'uint8', uint16: 'uint16', uint32: 'uint32', int8: 'int8', int16: 'int16', int32: 'int32', float: 'float32', double: 'float64' }[a.Type] || 'uint16';
    s.bits = num(a.SignificantBits) || null;
    s.physical = { x: conv(a.PhysicalSizeX, a.PhysicalSizeXUnit), y: conv(a.PhysicalSizeY, a.PhysicalSizeYUnit), z: conv(a.PhysicalSizeZ, a.PhysicalSizeZUnit) };
    s.dimOrder = a.DimensionOrder || 'XYCZT';
    const chans = children(px, 'Channel');
    s.channels = chans.map((c, i) => ({
      index: i,
      name: c.attrs.Name || '',
      dye: c.attrs.Fluor || '',
      excitation: conv(c.attrs.ExcitationWavelength, c.attrs.ExcitationWavelengthUnit || 'nm') != null ? num(c.attrs.ExcitationWavelength) : null,
      emission: c.attrs.EmissionWavelength != null ? num(c.attrs.EmissionWavelength) : null,
      color: c.attrs.Color != null ? omeColor(+c.attrs.Color) : null,
    }));
    // samplesPerPixel > 1 channels (RGB) expand
    s.spp = chans.length ? Math.max(1, +chans[0].attrs.SamplesPerPixel || 1) : 1;
    // objective
    const objRef = child(img, 'ObjectiveSettings')?.attrs.ID;
    const insRef = child(img, 'InstrumentRef')?.attrs.ID;
    let obj = null;
    if (insRef && instruments[insRef]) obj = (objRef && instruments[insRef].objs[objRef]) || Object.values(instruments[insRef].objs)[0];
    if (!obj) { const any = findAll(ome, 'Objective')[0]; if (any) obj = any; }
    if (obj) s.objective = { name: obj.attrs.Model || '', na: num(obj.attrs.LensNA), magnification: num(obj.attrs.NominalMagnification), immersion: obj.attrs.Immersion || '' };
    s.tiffData = children(px, 'TiffData').map((td) => ({
      ifd: +(td.attrs.IFD || 0), c: +(td.attrs.FirstC || 0), z: +(td.attrs.FirstZ || 0), t: +(td.attrs.FirstT || 0),
      count: td.attrs.PlaneCount != null ? +td.attrs.PlaneCount : (td.attrs.IFD != null && !td.attrs.FirstC && !td.attrs.FirstZ && !td.attrs.FirstT ? null : 1),
      file: child(td, 'UUID')?.attrs.FileName || null,
    }));
    s.acquired = child(img, 'AcquisitionDate')?.text || null;
    return s;
  });
}

function omeColor(v) {
  const u = v >>> 0;
  const r = (u >>> 24) & 255, g = (u >>> 16) & 255, b = (u >>> 8) & 255;
  if (r === 255 && g === 255 && b === 255) return null;
  return '#' + [r, g, b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

// plane index (in IFD order) for c,z,t given dimension order of the rest (XY first)
function planeIndex(order, c, z, t, C, Z, T) {
  const o = order.replace(/^XY/, '');
  const dims = { C: [c, C], Z: [z, Z], T: [t, T] };
  let idx = 0, stride = 1;
  for (const d of o) { idx += dims[d][0] * stride; stride *= dims[d][1]; }
  return idx;
}

async function parseLSM(src, ifd, le) {
  const t = ifd.tags[34412];
  if (!t) return null;
  const ptr = t.ptr ?? null;
  let dv;
  if (ptr != null) dv = await src.view(ptr, 512);
  else return null;
  const info = {
    sizeX: dv.getInt32(8, true), sizeY: dv.getInt32(12, true), sizeZ: dv.getInt32(16, true),
    sizeC: dv.getInt32(20, true), sizeT: dv.getInt32(24, true),
    vx: dv.getFloat64(40, true), vy: dv.getFloat64(48, true), vz: dv.getFloat64(56, true),
    channelColorsOffset: dv.getUint32(120, true),
  };
  // channel names
  info.names = [];
  try {
    if (info.channelColorsOffset) {
      const h = await src.view(info.channelColorsOffset, 32);
      const nColors = h.getInt32(4, true), nNames = h.getInt32(8, true);
      const namesOff = h.getInt32(16, true);
      const blockLen = h.getInt32(0, true);
      const b = await src.bytes(info.channelColorsOffset + namesOff, Math.max(0, blockLen - namesOff));
      const parts = latin1(b).split('\0').map((x) => x.replace(/[^\x20-\x7e]/g, '').trim()).filter(Boolean);
      info.names = parts.slice(0, nNames || nColors);
    }
  } catch (e) { /* ignore */ }
  return info;
}

export async function openTiff(src) {
  const h = await src.view(0, 16);
  const bo = h.getUint16(0, false);
  const le = bo === 0x4949;
  if (!le && bo !== 0x4d4d) throw new Error('Not a TIFF file');
  const magic = h.getUint16(2, le);
  const big = magic === 43;
  let off = big ? u64(h, 8, le) : h.getUint32(4, le);
  const ifds = [];
  const seen = new Set();
  while (off && !seen.has(off) && off < src.size && ifds.length < 200000) {
    seen.add(off);
    const ifd = await readIFD(src, off, le, big);
    ifds.push(ifd);
    off = ifd.next;
  }
  if (!ifds.length) throw new Error('TIFF has no images');
  const p0 = pageInfo(ifds[0]);
  const desc = ifds[0].tags[270]?.value ?? (await tagValue(src, ifds[0], 270, le)) ?? '';
  const reader = { format: 'TIFF', series: [], le };
  const lname = (src.name || '').toLowerCase();

  // ---- OME-TIFF ----
  if (typeof desc === 'string' && desc.includes('<OME')) {
    const series = omeSeries(desc);
    if (series && series.length) {
      reader.format = 'OME-TIFF';
      let nextIfd = 0;
      for (const s of series) {
        const nPlanes = s.sizeC / (s.spp || 1) * s.sizeZ * s.sizeT;
        const map = new Map();
        const Csz = Math.max(1, Math.round(s.sizeC / (s.spp || 1)));
        if (s.tiffData.length) {
          for (const td of s.tiffData) {
            if (td.file && src.name && td.file !== src.name && !src.name.endsWith(td.file)) continue;
            const count = td.count == null ? nPlanes : td.count;
            const start = planeIndex(s.dimOrder, td.c, td.z, td.t, Csz, s.sizeZ, s.sizeT);
            for (let k = 0; k < count; k++) map.set(start + k, td.ifd + k);
          }
        } else {
          for (let k = 0; k < nPlanes; k++) map.set(k, nextIfd + k);
          nextIfd += nPlanes;
        }
        s._planeMap = map;
        s.hasHardwareChannelInfo = s.channels.some((c) => c.excitation || c.emission);
        s.metaSource = 'OME-XML';
      }
      reader.series = series;
      reader.readPlane = async (si, c, z, t) => {
        const s = series[si];
        const spp = s.spp || 1;
        const cc = Math.floor(c / spp), sub = c % spp;
        const idx = planeIndex(s.dimOrder, cc, z, t, Math.max(1, Math.round(s.sizeC / spp)), s.sizeZ, s.sizeT);
        const ifdIdx = s._planeMap.get(idx);
        if (ifdIdx == null || !ifds[ifdIdx]) return arrayFor(s.dtype, s.sizeX * s.sizeY);
        const planes = await readPage(src, ifds[ifdIdx], le);
        return planes[sub];
      };
      return reader;
    }
  }

  // ---- Zeiss LSM ----
  if (ifds[0].tags[34412]) {
    const lsm = await parseLSM(src, ifds[0], le);
    const pages = ifds.filter((f) => (first(f.tags[254]?.value, 0) & 1) === 0);
    const s = emptySeries();
    s.name = src.name;
    s.sizeX = p0.width; s.sizeY = p0.height;
    s.sizeC = p0.spp; s.sizeZ = Math.max(1, lsm.sizeZ); s.sizeT = Math.max(1, lsm.sizeT);
    s.dtype = dtypeOf(p0.bits, p0.fmt);
    s.physical = { x: lsm.vx * 1e6 || null, y: lsm.vy * 1e6 || null, z: lsm.vz * 1e6 || null };
    s.channels = Array.from({ length: s.sizeC }, (_, i) => ({ index: i, name: lsm.names[i] || '' }));
    s.metaSource = 'LSM';
    reader.format = 'Zeiss LSM';
    reader.series = [s];
    reader.readPlane = async (si, c, z, t) => {
      const ifd = pages[t * s.sizeZ + z];
      const planes = await readPage(src, ifd, le);
      return planes[c];
    };
    return reader;
  }

  // ---- ImageJ hyperstack ----
  const ij = parseImageJ(typeof desc === 'string' ? desc : '');
  const xres = first(ifds[0].tags[282]?.value, null);
  const resUnit = first(ifds[0].tags[296]?.value, 2);
  if (ij) {
    const s = emptySeries();
    s.name = src.name;
    s.sizeX = p0.width; s.sizeY = p0.height;
    const rgb = p0.spp > 1;
    s.sizeC = (+ij.channels || 1) * (rgb ? p0.spp : 1);
    s.sizeZ = +ij.slices || 1; s.sizeT = +ij.frames || 1;
    const images = +ij.images || ifds.length;
    if (!ij.slices && !ij.frames && !ij.channels && images > 1) s.sizeZ = images;
    s.dtype = dtypeOf(p0.bits, p0.fmt);
    const unit = (ij.unit || '').replace('\\u00B5', 'µ').toLowerCase();
    const scale = UNIT_UM[unit] ?? (unit ? 1 : null);
    s.physical = {
      x: xres && scale != null ? scale / xres : null,
      y: xres && scale != null ? scale / (first(ifds[0].tags[283]?.value, xres)) : null,
      z: ij.spacing && scale != null ? +ij.spacing * scale : null,
    };
    s.channels = Array.from({ length: s.sizeC }, (_, i) => ({ index: i, name: '' }));
    s.metaSource = 'ImageJ';
    reader.format = 'ImageJ TIFF';
    reader.series = [s];
    const contiguous = images > ifds.length && p0.compression === 1;
    const cPer = +ij.channels || 1;
    reader.readPlane = async (si, c, z, t) => {
      const cc = rgb ? Math.floor(c / p0.spp) : c;
      const sub = rgb ? c % p0.spp : 0;
      const idx = t * s.sizeZ * cPer + z * cPer + cc; // ImageJ order: CZT
      if (contiguous) {
        const offs = await tagValue(src, ifds[0], 273, le);
        const bps = Math.ceil(p0.bits / 8);
        const planeBytes = p0.width * p0.height * bps * p0.spp;
        const raw = await src.bytes(offs[0] + idx * planeBytes, planeBytes);
        const buf = new Uint8Array(raw);
        if (!le && bps > 1) for (let i = 0; i < buf.length; i += bps) for (let a = 0, b = bps - 1; a < b; a++, b--) { const tt = buf[i + a]; buf[i + a] = buf[i + b]; buf[i + b] = tt; }
        return arrayFor(s.dtype, buf.buffer);
      }
      const planes = await readPage(src, ifds[idx], le);
      return planes[sub];
    };
    return reader;
  }

  // ---- Plain / QPTIFF / multi-page ----
  // keep full-resolution pages only (skip thumbnails and pyramid levels)
  let full = ifds.filter((f) => {
    const pi = pageInfo(f);
    return (pi.subfile & 1) === 0 && pi.width === p0.width && pi.height === p0.height;
  });
  // whole-slide scans can be far bigger than a browser can hold; use the largest lower-resolution copy stored
  // in the file (same shape) that fits, and say so
  const LIMIT = 50e6;
  let scale = 1;
  if (p0.width * p0.height > LIMIT) {
    const ar = p0.width / p0.height;
    let best = null;
    for (const f of ifds) {
      const pi = pageInfo(f);
      if (pi.width * pi.height > LIMIT || pi.width < 256 || Math.abs(pi.width / pi.height - ar) > 0.02 * ar) continue;
      if (!best || pi.width > best.width) best = pi;
    }
    if (best) {
      const lvl = ifds.filter((f) => { const pi = pageInfo(f); return pi.width === best.width && pi.height === best.height; });
      scale = p0.width / best.width;
      full = lvl.slice(0, Math.max(1, full.length));
      reader.note = `This image is very large (${p0.width.toLocaleString()} × ${p0.height.toLocaleString()} pixels), so PixxCell shows the ${best.width.toLocaleString()} × ${best.height.toLocaleString()} copy stored in the file.`;
    } else throw new Error(`This image is too large to open in a browser (${p0.width.toLocaleString()} × ${p0.height.toLocaleString()} pixels) and has no smaller copy inside`);
  }
  const P = scale === 1 ? p0 : pageInfo(full[0]);
  const s = emptySeries();
  s.name = src.name;
  s.sizeX = P.width; s.sizeY = P.height;
  s.dtype = dtypeOf(P.bits, P.fmt);
  const isQP = lname.endsWith('.qptiff') || (typeof desc === 'string' && desc.includes('PerkinElmer-QPI'));
  const rgb = p0.spp > 1 && (p0.photometric === 2 || p0.photometric === 6);
  if (isQP && p0.spp === 1) {
    s.sizeC = full.length; s.sizeZ = 1;
    s.channels = full.map((f, i) => {
      const d = f.tags[270]?.value || '';
      const nm = /<Name>([^<]*)<\/Name>/.exec(d)?.[1] || '';
      return { index: i, name: nm };
    });
    reader.format = 'QPTIFF';
  } else if (rgb || p0.spp > 1) {
    s.sizeC = p0.spp; s.sizeZ = full.length;
    s.channels = Array.from({ length: s.sizeC }, (_, i) => ({ index: i, name: rgb ? ['R', 'G', 'B', 'A'][i] : '' }));
  } else {
    s.sizeC = 1; s.sizeZ = full.length;
    s.channels = [{ index: 0, name: '' }];
  }
  if (xres && resUnit !== 1) {
    const perUnitUm = resUnit === 3 ? 1e4 : 25400;
    const px = (perUnitUm / xres) * scale;
    if (px > 0 && px < 1000 * scale && xres !== 72 && xres !== 1) s.physical = { x: px, y: px, z: null };
  }
  s.metaSource = isQP ? 'QPTIFF' : 'TIFF tags';
  if (isQP) reader.format = 'QPTIFF';
  else {
    // whole-slide scanner files are TIFF inside; name them, and read Aperio's pixel size from its description
    const d = typeof desc === 'string' ? desc : '';
    if (d.startsWith('Aperio')) {
      reader.format = 'Aperio SVS';
      const mpp = /MPP\s*=\s*([\d.]+)/.exec(d);
      if (mpp && !s.physical.x && +mpp[1] > 0) s.physical = { x: +mpp[1] * scale, y: +mpp[1] * scale, z: null };
    } else if (ifds[0].tags[65420]) reader.format = 'Hamamatsu NDPI';
    else if (d.includes('leica-microsystems.com/scn')) reader.format = 'Leica SCN';
    else if (d.includes('DPUfsImport')) reader.format = 'Philips TIFF';
    else if (lname.endsWith('.bif')) reader.format = 'Ventana BIF';
  }
  reader.series = [s];
  reader.planeCandidates = full.length;
  reader.readPlane = async (si, c, z, t) => {
    if (isQP && p0.spp === 1) return (await readPage(src, full[c], le))[0];
    const planes = await readPage(src, full[z], le);
    return planes[c] || planes[0];
  };
  return reader;
}
