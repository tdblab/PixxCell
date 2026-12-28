// SPDX-License-Identifier: GPL-3.0-or-later
// Abberior Imspector / STEDYCON .obf (and .msr) files.
// Layout follows the published OBF format, written with reference to OBFReader.java of Bio-Formats (BSD 2-clause license,
// Copyright (C) Open Microscopy Environment; full text in THIRD_PARTY_NOTICES.md): a file header, then a chain of
// "stacks", each with its own header, name, (often zlib-compressed) data and a footer. Newer files may
// write a stack's data in pieces ("chunks") spread through the file; the footer lists where they are.
import { inflateSync } from 'fflate';
import { latin1 } from './source.js';
import { emptySeries, arrayFor } from './model.js';
import { dyeAnywhere, DYE } from '../shared/fluor.js';

const DTYPE = { 0x01: ['uint8', 1], 0x02: ['int8', 1], 0x04: ['uint16', 2], 0x08: ['int16', 2], 0x10: ['uint32', 4], 0x20: ['int32', 4], 0x40: ['float32', 4], 0x80: ['float64', 8] };
const MAXDIM = 15;
const u64 = (dv, o) => dv.getUint32(o, true) + dv.getUint32(o + 4, true) * 4294967296;
const utf8 = (b) => { try { return new TextDecoder().decode(b); } catch { return latin1(b); } };

async function readStack(src, pos) {
  const h = await src.view(pos, 16 + 8 + 60 + 240 + 12 + 8 + 8 + 16);
  if (latin1(new Uint8Array(h.buffer, h.byteOffset, 14)) !== 'OMAS_BF_STACK\n') throw new Error('Damaged OBF file (stack header not found)');
  let q = 16;
  const sver = h.getInt32(q, true), rank = h.getInt32(q + 4, true); q += 8;
  if (rank < 1 || rank > 5) throw new Error(`OBF images with ${rank} dimensions are not supported`);
  const res = []; for (let i = 0; i < MAXDIM; i++) res.push(h.getInt32(q + 4 * i, true)); q += 4 * MAXDIM;
  const lens = []; for (let i = 0; i < MAXDIM; i++) lens.push(h.getFloat64(q + 8 * i, true)); q += 8 * MAXDIM;
  q += 8 * MAXDIM;   // offsets
  const type = h.getInt32(q, true), comp = h.getInt32(q + 4, true); q += 12;
  const nameLen = h.getInt32(q, true), descLen = h.getInt32(q + 4, true); q += 16;
  const onDisk = u64(h, q), next = u64(h, q + 8); q += 16;
  const name = utf8(await src.bytes(pos + q, nameLen));
  const start = pos + q + nameLen + descLen;
  const dt = DTYPE[type];
  if (!dt) throw new Error(`OBF pixel type ${type} is not supported`);
  if (comp !== 0 && comp !== 1) throw new Error(`OBF compression ${comp} is not supported`);
  let samples = 1; for (let i = 0; i < rank; i++) samples *= res[i];
  const stack = { name, rank, res: res.slice(0, rank), lens: lens.slice(0, rank), dtype: dt[0], bps: dt[1], compressed: comp === 1, start, onDisk, samples, labels: [], chunks: null, next };
  if (sver >= 1) {
    const f = start + onDisk;
    const fv = await src.view(f, 4 + 120 + 4 + 80 * 16 + 16 + 20 + 24);
    const off = fv.getInt32(0, true);
    let p = 4;
    const stepsPresent = [], labelsPresent = [];
    for (let i = 0; i < MAXDIM; i++) stepsPresent.push(fv.getInt32(p + 4 * i, true) !== 0); p += 4 * MAXDIM;
    for (let i = 0; i < MAXDIM; i++) labelsPresent.push(fv.getInt32(p + 4 * i, true) !== 0); p += 4 * MAXDIM;
    let obsolete = 0, nFlush = 0, tagDict = 0, nChunk = 0;
    if (sver >= 3) { obsolete = fv.getInt32(p, true); p += 4 + 80 * (MAXDIM + 1); nFlush = u64(fv, p); p += 16; }
    if (sver >= 4) { tagDict = u64(fv, p); p += 20; }
    if (sver >= 6) { stack.samples = u64(fv, p + 8); nChunk = u64(fv, p + 16); p += 24; }
    // variable part: dimension labels, steps, step labels, old metadata, flush points, tags, chunk table
    let v = f + off;
    for (let i = 0; i < rank; i++) {
      const n = (await src.view(v, 4)).getInt32(0, true);
      stack.labels.push(latin1(await src.bytes(v + 4, n))); v += 4 + n;
    }
    for (let i = 0; i < rank; i++) if (stepsPresent[i]) v += 8 * res[i];
    for (let i = 0; i < rank; i++) if (labelsPresent[i]) for (let k = 0; k < res[i]; k++) v += 4 + (await src.view(v, 4)).getInt32(0, true);
    v += obsolete + 8 * nFlush + tagDict;
    if (nChunk > 0) {
      const cv = await src.view(v, 16 * nChunk);
      stack.chunks = [[0, 0]];
      for (let i = 0; i < nChunk; i++) stack.chunks.push([u64(cv, 16 * i), u64(cv, 16 * i + 8)]);
    }
  }
  return stack;
}

// The whole stack as one typed array (compressed stacks are decompressed once and kept)
async function stackData(src, st) {
  const total = st.samples * st.bps;
  let raw;
  if (st.chunks) {
    const parts = [];
    for (let i = 0; i < st.chunks.length; i++) {
      const [lg, fp] = st.chunks[i];
      const size = (i + 1 < st.chunks.length ? st.chunks[i + 1][0] : (st.compressed ? Math.max(st.onDisk, total) : total)) - lg;
      parts.push(await src.bytes(st.start + fp, Math.min(size, src.size - st.start - fp)));
    }
    raw = new Uint8Array(parts.reduce((a, b) => a + b.length, 0));
    let o = 0; for (const b of parts) { raw.set(b, o); o += b.length; }
  } else raw = await src.bytes(st.start, st.compressed ? st.onDisk : total);
  let out = raw;
  if (st.compressed) {
    const full = new Uint8Array(total);
    // zlib stream: skip the 2-byte header and inflate the raw deflate data (anything after its end is ignored)
    out = inflateSync(raw.subarray(2), { out: full });
    if (out.length < total) { const pad = new Uint8Array(total); pad.set(out); out = pad; }
  } else if (raw.length < total) { const pad = new Uint8Array(total); pad.set(raw); out = pad; }
  return arrayFor(st.dtype, out.slice(0, total).buffer);
}

export async function openOBF(src) {
  const h = await src.view(0, 30);
  if (latin1(new Uint8Array(h.buffer, h.byteOffset, 8)) !== 'OMAS_BF\n') throw new Error('Not an OBF file');
  let pos = u64(h, 14);
  const stacks = [];
  const seen = new Set();
  while (pos && pos < src.size && !seen.has(pos)) {
    seen.add(pos);
    const st = await readStack(src, pos);
    // map dimensions: X, Y, then Z and/or T (by label); skip lifetime (FLIM) stacks
    if (!st.labels.some((l) => l.startsWith('SPCM')) && st.samples > 0) stacks.push(st);
    pos = st.next;
  }
  if (!stacks.length) throw new Error('This OBF file has no images PixxCell can show');

  // stacks of the same size become channels of one image; other sizes (for example the overview) are separate images
  const groups = [];
  for (const st of stacks) {
    const dims = { X: st.res[0], Y: st.res[1] || 1, Z: 1, T: 1 }, len = { x: st.lens[0], y: st.lens[1], z: 0 };
    for (let i = 2; i < st.rank; i++) {
      const lab = (st.labels[i] || '').toUpperCase();
      if (/T$|TIME/.test(lab) && dims.T === 1) dims.T = st.res[i];
      else if (dims.Z === 1) { dims.Z = st.res[i]; len.z = st.lens[i]; }
      else dims.T *= st.res[i];
    }
    st.dims = dims; st.len = len;
    const key = [dims.X, dims.Y, dims.Z, dims.T, st.dtype].join('x');
    let g = groups.find((x) => x.key === key);
    if (!g) groups.push(g = { key, stacks: [] });
    g.stacks.push(st);
  }

  const cache = new Map();
  const series = groups.map((g) => {
    const st0 = g.stacks[0], d = st0.dims, s = emptySeries();
    const label = st0.name.replace(/\.(raw|sted|confocal|overview)$/i, '').replace(/\.(raw)$/i, '');
    s.name = groups.length > 1 ? `${src.name} - ${st0.name.split('.').slice(1).join(' ') || label}` : src.name;
    s.sizeX = d.X; s.sizeY = d.Y; s.sizeZ = d.Z; s.sizeT = d.T; s.sizeC = g.stacks.length; s.dtype = st0.dtype;
    const um = (m, n) => (m > 0 && n > 0 ? (m / n) * 1e6 : null);
    s.physical = { x: um(st0.len.x, d.X), y: um(st0.len.y, d.Y), z: d.Z > 1 ? um(st0.len.z, d.Z) : null };
    s.channels = g.stacks.map((st, i) => {
      const key = dyeAnywhere(st.name);
      return { index: i, name: st.name, dye: key ? DYE[key].display : '', emission: key ? Math.round(DYE[key].em * 1000) : null, hidden: /\.raw$/i.test(st.name) && g.stacks.length > 1 };
    });
    s.metaSource = 'OBF file';
    s._stacks = g.stacks;
    return s;
  });

  return {
    format: 'Abberior OBF', series,
    readPlane: async (si, c, z = 0, t = 0) => {
      const s = series[si], st = s._stacks[c];
      let arr = cache.get(st);
      if (!arr) {
        arr = await stackData(src, st);
        cache.set(st, arr);
        if (cache.size > 6) cache.delete(cache.keys().next().value);
      }
      const n = s.sizeX * s.sizeY, k = (t * s.sizeZ + z) * n;
      return arr.slice(k, k + n);
    },
  };
}
