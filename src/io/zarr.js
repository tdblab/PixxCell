// SPDX-License-Identifier: GPL-3.0-or-later
// OME-Zarr (NGFF 0.1 to 0.5: Zarr v2 and v3, including sharding) and N5 folders. The folder arrives as the
// main marker file (.zattrs / zarr.json / attributes.json) plus all files under it (src.companions with paths).
import { companionIndex, readText } from './companions.js';
import { emptySeries, arrayFor } from './model.js';
import { blosc, gzipAny, lz4Frame, bunzip2 } from './chunkcodecs.js';
import { zstd } from './codecs.js';

const DT2 = { u1: 'uint8', i1: 'int8', u2: 'uint16', i2: 'int16', u4: 'uint32', i4: 'int32', f4: 'float32', f8: 'float64', b1: 'uint8' };
const DT3 = { uint8: 'uint8', int8: 'int8', uint16: 'uint16', int16: 'int16', uint32: 'uint32', int32: 'int32', float32: 'float32', float64: 'float64', bool: 'uint8' };
const UM = { micrometer: 1, micron: 1, um: 1, 'µm': 1, nanometer: 1e-3, nm: 1e-3, millimeter: 1e3, mm: 1e3, centimeter: 1e4, meter: 1e6, m: 1e6, angstrom: 1e-4 };
const BPS = { uint8: 1, int8: 1, uint16: 2, int16: 2, uint32: 4, int32: 4, float32: 4, float64: 8 };

async function json(file) { return file ? JSON.parse(await readText(file)) : null; }
function swap(b, n) { for (let i = 0; i < b.length; i += n) for (let a = 0, c = n - 1; a < c; a++, c--) { const t = b[i + a]; b[i + a] = b[i + c]; b[i + c] = t; } }

function decompressV2(comp, b) {
  if (!comp) return b;
  switch (comp.id) {
    case 'blosc': return blosc(b);
    case 'zlib': case 'gzip': return gzipAny(b);
    case 'zstd': return zstd(b);
    case 'lz4': return lz4Frame(b);
    case 'bz2': return bunzip2(b);
    default: throw new Error(`Zarr compressor "${comp.id}" is not supported`);
  }
}

// One array (Zarr v2 or v3): metadata plus a function that returns a decoded chunk by its grid index.
async function openArray(idx, dir, meta) {
  const at = (p) => idx.get((dir ? dir + '/' : '') + p);
  if (meta.zarr_format === 3) {
    const dtype = DT3[meta.data_type];
    if (!dtype) throw new Error(`Zarr data type ${meta.data_type} is not supported`);
    const chunk = meta.chunk_grid.configuration.chunk_shape;
    const enc = meta.chunk_key_encoding || { name: 'default' };
    const sep = enc.configuration?.separator ?? (enc.name === 'v2' ? '.' : '/');
    const key = (g) => (enc.name === 'v2' ? g.join(sep) || '0' : ['c', ...g].join(sep));
    let codecs = meta.codecs || [];
    const shard = codecs.find((c) => c.name === 'sharding_indexed');
    const decode = async (bytes, list, shape) => {
      let b = bytes;
      let le = true;
      for (const c of [...list].reverse()) {
        if (c.name === 'bytes') le = (c.configuration?.endian || 'little') === 'little';
        else if (c.name === 'blosc') b = blosc(b);
        else if (c.name === 'gzip' || c.name === 'zlib') b = gzipAny(b);
        else if (c.name === 'zstd') b = zstd(b);
        else if (c.name === 'crc32c') b = b.subarray(0, b.length - 4);
        else if (c.name === 'transpose') throw new Error('Zarr "transpose" codec is not supported yet');
        else throw new Error(`Zarr codec "${c.name}" is not supported`);
      }
      b = b.slice();
      if (!le && BPS[dtype] > 1) swap(b, BPS[dtype]);
      return { data: arrayFor(dtype, b.buffer), shape };
    };
    if (shard) {
      const inner = shard.configuration.chunk_shape, perShard = chunk.map((c, i) => c / inner[i]);
      const icodecs = shard.configuration.codecs, nInner = perShard.reduce((a, b) => a * b, 1);
      const indexAtEnd = (shard.configuration.index_location || 'end') === 'end';
      const idxBytes = nInner * 16 + ((shard.configuration.index_codecs || []).some((c) => c.name === 'crc32c') ? 4 : 0);
      return {
        shape: meta.shape, chunks: inner, dtype, fill: meta.fill_value ?? 0,
        async get(g) {
          const sg = g.map((v, i) => Math.floor(v / perShard[i]));
          const f = at(key(sg)); if (!f) return null;
          const ib = await f.bytes(indexAtEnd ? f.size - idxBytes : 0, nInner * 16);
          const dv = new DataView(ib.buffer, ib.byteOffset, ib.byteLength);
          let k = 0; for (let i = 0; i < g.length; i++) k = k * perShard[i] + (g[i] % perShard[i]);
          const lo = dv.getUint32(k * 16, true), hi = dv.getUint32(k * 16 + 4, true), nlo = dv.getUint32(k * 16 + 8, true), nhi = dv.getUint32(k * 16 + 12, true);
          if (lo === 0xffffffff && hi === 0xffffffff) return null;
          return decode(await f.bytes(hi * 4294967296 + lo, nhi * 4294967296 + nlo), icodecs, inner);
        },
      };
    }
    return { shape: meta.shape, chunks: chunk, dtype, fill: meta.fill_value ?? 0,
      async get(g) { const f = at(key(g)); return f ? decode(await f.bytes(0, f.size), codecs, chunk) : null; } };
  }
  // Zarr v2
  const m = /^([<>|])([a-z])(\d+)$/.exec(meta.dtype);
  if (!m) throw new Error(`Zarr data type ${meta.dtype} is not supported`);
  const dtype = DT2[m[2] + m[3]];
  if (!dtype) throw new Error(`Zarr data type ${meta.dtype} is not supported`);
  if (meta.order === 'F') throw new Error('Zarr arrays stored in "F" order are not supported yet');
  if (meta.filters && meta.filters.length) throw new Error('Zarr filters are not supported yet');
  const sep = meta.dimension_separator || '.';
  return {
    shape: meta.shape, chunks: meta.chunks, dtype, fill: meta.fill_value ?? 0,
    async get(g) {
      const f = at(g.join(sep) || '0'); if (!f) return null;
      const b = decompressV2(meta.compressor, await f.bytes(0, f.size)).slice();
      if (m[1] === '>' && BPS[dtype] > 1) swap(b, BPS[dtype]);
      return { data: arrayFor(dtype, b.buffer), shape: meta.chunks };
    },
  };
}

// Read one 2D plane (index of the leading axes in `lead`) from a C-ordered chunked array with axes ...YX.
async function readPlaneND(arr, lead, cache) {
  const nd = arr.shape.length, H = arr.shape[nd - 2], W = arr.shape[nd - 1];
  const ch = arr.chunks, cy = ch[nd - 2], cx = ch[nd - 1];
  const out = arrayFor(arr.dtype, W * H);
  if (arr.fill) out.fill(arr.fill);
  const gLead = lead.map((v, i) => Math.floor(v / ch[i]));
  const inLead = lead.map((v, i) => v % ch[i]);
  for (let gy = 0; gy * cy < H; gy++) for (let gx = 0; gx * cx < W; gx++) {
    const g = [...gLead, gy, gx], k = g.join(',');
    let c = cache.get(k);
    if (c === undefined) { c = await arr.get(g); cache.set(k, c); if (cache.size > 256) cache.delete(cache.keys().next().value); }
    if (!c) continue;
    let off = 0, st = 1;
    for (let i = nd - 1; i >= 0; i--) { if (i < nd - 2) off += inLead[i] * st; st *= c.shape[i]; }
    for (let y = 0; y < cy && gy * cy + y < H; y++) {
      const w = Math.min(cx, W - gx * cx);
      out.set(c.data.subarray(off + y * cx, off + y * cx + w), (gy * cy + y) * W + gx * cx);
    }
  }
  return out;
}

export async function openZarr(src) {
  const idx = companionIndex(src);
  const name = src.name;
  // root metadata (v2: .zattrs / .zgroup / .zarray; v3: zarr.json)
  let attrs = {}, v3root = null, rootArray = null;
  if (name === 'zarr.json') {
    v3root = await json(src);
    attrs = v3root.attributes || {};
    if (v3root.node_type === 'array') rootArray = v3root;
  } else if (name === '.zarray') rootArray = await json(src);
  else {
    if (name === '.zattrs') attrs = await json(src);
    const za = idx.get('.zarray'); if (za) rootArray = await json(za);
    if (!Object.keys(attrs).length) { const zt = idx.get('.zattrs'); if (zt) attrs = await json(zt); }
  }
  const ome = attrs.ome || attrs;
  const ms = ome.multiscales?.[0];
  const series = [], arrays = [];
  let note = '';
  if (ms || !rootArray) {
    if (!ms) {
      // a plate or a group of images: open the first images found
      const imgs = [...new Set(idx.list.map((x) => x.rel.split('/')).filter((p) => p.length >= 2 && (p[p.length - 1] === '.zattrs' || p[p.length - 1] === 'zarr.json')).map((p) => p.slice(0, -1).join('/')))];
      for (const d of imgs.slice(0, 64)) {
        const f = idx.get(d + '/.zattrs') || idx.get(d + '/zarr.json');
        const a = await json(f); const o = a.attributes?.ome || a.attributes || a;
        if (o.multiscales) await addImage(d, o, f.name === 'zarr.json');
      }
      if (!series.length) throw new Error('No OME-Zarr images were found in this folder');
    } else await addImage('', ome, !!v3root);
  } else {
    // a plain Zarr array: guess the axes
    const nd = rootArray.shape.length;
    const axes = ['tczyx', 'czyx', 'zyx', 'yx'].find((a) => a.length === nd) || 'tczyx'.slice(5 - nd);
    const arr = await openArray(idx, '', rootArray);
    pushSeries(arr, [...axes].map((n) => ({ name: n })), null, name, null);
  }

  async function addImage(dir, o, isV3) {
    const m = o.multiscales[0];
    const axes = (m.axes || ['t', 'c', 'z', 'y', 'x']).map((a) => (typeof a === 'string' ? { name: a } : a));
    // choose the largest level whose planes fit in the browser
    let lvl = 0, meta = null;
    for (let i = 0; i < m.datasets.length; i++) {
      const p = (dir ? dir + '/' : '') + m.datasets[i].path;
      const mf = isV3 ? idx.get(p + '/zarr.json') : idx.get(p + '/.zarray');
      if (!mf) continue;
      const md = await json(mf);
      const sh = md.shape, nd = sh.length;
      if (!meta) { meta = md; lvl = i; }
      if (sh[nd - 1] * sh[nd - 2] <= 50e6) { meta = md; lvl = i; break; }
    }
    if (!meta) throw new Error('The image data of this OME-Zarr was not found. Drop the whole .zarr folder.');
    if (lvl > 0) note = 'This image is very large, so PixxCell shows a smaller level stored in the OME-Zarr.';
    const arr = await openArray(idx, (dir ? dir + '/' : '') + m.datasets[lvl].path, meta);
    const tr = (m.datasets[lvl].coordinateTransformations || []).find((t) => t.type === 'scale');
    pushSeries(arr, axes, tr ? tr.scale : null, o.name || m.name || (dir || name.replace(/^\.?(zattrs|zarr\.json)$/, '')), o.omero);
  }

  function pushSeries(arr, axes, scale, title, omero) {
    const ix = (n) => axes.findIndex((a) => a.name.toLowerCase() === n);
    const nd = arr.shape.length;
    const s = emptySeries();
    s.name = title || 'OME-Zarr';
    s.dtype = arr.dtype;
    s.sizeX = arr.shape[nd - 1]; s.sizeY = arr.shape[nd - 2];
    const iz = ix('z'), ic = ix('c'), it = ix('t');
    s.sizeZ = iz >= 0 ? arr.shape[iz] : 1; s.sizeC = ic >= 0 ? arr.shape[ic] : 1; s.sizeT = it >= 0 ? arr.shape[it] : 1;
    const um = (i) => { if (!scale || i < 0) return null; const u = axes[i].unit; const k = u ? UM[u.toLowerCase()] : 1; return scale[i] > 0 && k != null ? scale[i] * k : null; };
    s.physical = { x: um(nd - 1), y: um(nd - 2), z: s.sizeZ > 1 ? um(iz) : null };
    s.channels = Array.from({ length: s.sizeC }, (_, i) => {
      const oc = omero?.channels?.[i];
      return { index: i, name: oc?.label || '', color: oc?.color && /^[0-9a-f]{6}$/i.test(oc.color) ? '#' + oc.color : null };
    });
    s.metaSource = 'OME-Zarr metadata';
    s._axes = { iz, ic, it, nd };
    series.push(s); arrays.push(arr);
  }

  const caches = series.map(() => new Map());
  return {
    format: 'OME-Zarr', series, note: note || undefined,
    readPlane: (si, c, z, t) => {
      const { iz, ic, it, nd } = series[si]._axes;
      const lead = new Array(nd - 2).fill(0);
      if (iz >= 0) lead[iz] = z; if (ic >= 0) lead[ic] = c; if (it >= 0) lead[it] = t;
      return readPlaneND(arrays[si], lead, caches[si]);
    },
  };
}

// ---------------- N5 ----------------
const N5T = { uint8: 'uint8', int8: 'int8', uint16: 'uint16', int16: 'int16', uint32: 'uint32', int32: 'int32', float32: 'float32', float64: 'float64' };

export async function openN5(src) {
  const idx = companionIndex(src);
  const root = await json(src);
  // the dataset: the root itself, or the first level (s0 / 0) of a multiscale group
  let dir = '', meta = root;
  if (!root.dimensions) {
    const cands = ['s0', '0', 'setup0/timepoint0/s0'];
    const found = cands.find((d) => idx.get(d + '/attributes.json'))
      || idx.list.map((x) => x.rel).filter((r) => r.endsWith('/attributes.json')).map((r) => r.slice(0, -16)).sort((a, b) => a.length - b.length)[0];
    if (found == null) throw new Error('No N5 dataset was found in this folder');
    dir = found; meta = await json(idx.get(dir + '/attributes.json'));
    if (!meta.dimensions) throw new Error('No N5 dataset was found in this folder');
  }
  const dtype = N5T[meta.dataType];
  if (!dtype) throw new Error(`N5 data type ${meta.dataType} is not supported`);
  const dims = meta.dimensions, bs = meta.blockSize;      // x first
  const comp = (meta.compression?.type || meta.compressionType || 'raw').toLowerCase();
  const s = emptySeries();
  s.name = root.name || src.path?.split('/').slice(-2, -1)[0] || 'N5';
  s.dtype = dtype; s.sizeX = dims[0]; s.sizeY = dims[1] || 1; s.sizeZ = dims[2] || 1; s.sizeC = dims[3] || 1; s.sizeT = dims[4] || 1;
  const res = root.pixelResolution?.dimensions || root.resolution || meta.resolution;
  const unit = root.pixelResolution?.unit || 'um';
  const k = UM[unit.toLowerCase()] ?? 1;
  s.physical = res ? { x: res[0] * k, y: res[1] * k, z: s.sizeZ > 1 && res[2] ? res[2] * k : null } : s.physical;
  s.channels = Array.from({ length: s.sizeC }, (_, i) => ({ index: i, name: '' }));
  s.metaSource = 'N5 attributes';
  const bps = BPS[dtype];
  const cache = new Map();
  const block = async (g) => {
    const key = g.join('/');
    if (cache.has(key)) return cache.get(key);
    const f = idx.get((dir ? dir + '/' : '') + key);
    let r = null;
    if (f) {
      const b = await f.bytes(0, f.size);
      const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
      const mode = dv.getUint16(0, false), nd = dv.getUint16(2, false);
      const shape = []; for (let i = 0; i < nd; i++) shape.push(dv.getUint32(4 + 4 * i, false));
      let p = 4 + 4 * nd; if (mode === 1) p += 4;
      let d = b.subarray(p);
      if (comp === 'gzip' || comp === 'zlib') d = gzipAny(d);
      else if (comp === 'blosc') d = blosc(d);
      else if (comp === 'zstd') d = zstd(d);
      else if (comp === 'bzip2') d = bunzip2(d);
      else if (comp === 'lz4') d = lz4Frame(d);
      else if (comp !== 'raw') throw new Error(`N5 "${comp}" compression is not supported`);
      d = d.slice(); if (bps > 1) swap(d, bps);           // N5 blocks are big-endian
      r = { shape, data: arrayFor(dtype, d.buffer) };
    }
    cache.set(key, r); if (cache.size > 256) cache.delete(cache.keys().next().value);
    return r;
  };
  return {
    format: 'N5', series: [s],
    async readPlane(si, c, z, t) {
      const W = s.sizeX, H = s.sizeY, out = arrayFor(dtype, W * H);
      const pos = [0, 0, z, c, t].slice(0, dims.length);
      for (let gy = 0; gy * bs[1] < H; gy++) for (let gx = 0; gx * bs[0] < W; gx++) {
        const g = [gx, gy, ...pos.slice(2).map((v, i) => Math.floor(v / bs[i + 2]))];
        const b = await block(g); if (!b) continue;
        const [bw, bh] = b.shape;
        let off = 0, st = bw * bh;
        for (let i = 2; i < dims.length; i++) { off += (pos[i] % bs[i]) * st; st *= b.shape[i]; }
        for (let y = 0; y < bh && gy * bs[1] + y < H; y++) {
          const w = Math.min(bw, W - gx * bs[0]);
          out.set(b.data.subarray(off + y * bw, off + y * bw + w), (gy * bs[1] + y) * W + gx * bs[0]);
        }
      }
      return out;
    },
  };
}
