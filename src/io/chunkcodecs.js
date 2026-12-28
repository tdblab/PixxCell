// SPDX-License-Identifier: GPL-3.0-or-later
// Compressors used inside chunked array formats (OME-Zarr, N5, KLB): Blosc (with BloscLZ, LZ4, Zlib, Zstd
// inside, byte and bit shuffle), plain LZ4 blocks, gzip/zlib, Zstd, and bzip2.
import { decompressSync, gunzipSync, unzlibSync, inflateSync } from 'fflate';
import { zstd } from './codecs.js';

export function gzipAny(b) {
  if (b[0] === 0x1f && b[1] === 0x8b) return gunzipSync(b);
  try { return unzlibSync(b); } catch { /* raw deflate */ }
  try { return inflateSync(b); } catch { return decompressSync(b); }
}

// One raw LZ4 block (no frame), decompressed into out[op .. op+size).
export function lz4Block(src, ip, end, out, op, size) {
  const oEnd = op + size;
  while (ip < end) {
    const token = src[ip++];
    let lit = token >> 4;
    if (lit === 15) { let x; do { x = src[ip++]; lit += x; } while (x === 255); }
    out.set(src.subarray(ip, ip + lit), op); ip += lit; op += lit;
    if (ip >= end || op >= oEnd) break;
    const off = src[ip] | (src[ip + 1] << 8); ip += 2;
    let ml = token & 15;
    if (ml === 15) { let x; do { x = src[ip++]; ml += x; } while (x === 255); }
    ml += 4;
    if (!off || off > op) throw new Error('Corrupt LZ4 data');
    for (let k = 0; k < ml; k++, op++) out[op] = out[op - off];
  }
  return op;
}

// LZ4 frame format (magic 0x184D2204), as written by the lz4 tool and numcodecs' LZ4 with frames.
export function lz4Frame(b) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (dv.getUint32(0, true) !== 0x184d2204) {
    // numcodecs LZ4: 4-byte little-endian size, then one block
    const n = dv.getUint32(0, true), out = new Uint8Array(n);
    lz4Block(b, 4, b.length, out, 0, n); return out;
  }
  const flg = b[4], bd = b[5];
  let p = 6 + ((flg & 8) ? 8 : 0) + ((flg & 1) ? 4 : 0) + 1;
  const max = 1 << (8 + 2 * ((bd >> 4) & 7));
  const parts = []; let total = 0;
  for (;;) {
    const sz = dv.getUint32(p, true); p += 4;
    if (sz === 0) break;
    const raw = sz & 0x80000000, n = sz & 0x7fffffff;
    if (raw) { parts.push(b.slice(p, p + n)); total += n; }
    else { const o = new Uint8Array(max); const len = lz4Block(b, p, p + n, o, 0, max); parts.push(o.subarray(0, len)); total += len; }
    p += n + ((flg & 0x10) ? 4 : 0);
  }
  const out = new Uint8Array(total); let o = 0;
  for (const x of parts) { out.set(x, o); o += x.length; }
  return out;
}

// BloscLZ (FastLZ level 2 style), one stream.
function blosclz(src, ip, end, out, op, size) {
  const oEnd = op + size;
  let ctrl = src[ip++] & 31;
  for (;;) {
    if (ctrl >= 32) {
      let len = (ctrl >> 5) - 1;
      let ofs = (ctrl & 31) << 8;
      if (len === 6) { let code; do { code = src[ip++]; len += code; } while (code === 255); }
      const code = src[ip++];
      len += 3;
      let ref = op - ofs - code;
      if (code === 255 && ofs === (31 << 8)) { ofs = (src[ip++] << 8); ofs += src[ip++]; ref = op - ofs - 8191; }
      ref -= 1;
      if (ref < 0 || op + len > oEnd) throw new Error('Corrupt BloscLZ data');
      for (let k = 0; k < len; k++) out[op++] = out[ref + k];
    } else {
      ctrl++;
      if (op + ctrl > oEnd || ip + ctrl > end) throw new Error('Corrupt BloscLZ data');
      out.set(src.subarray(ip, ip + ctrl), op); op += ctrl; ip += ctrl;
    }
    if (ip >= end) break;
    ctrl = src[ip++];
  }
  return op;
}

function unshuffle(b, ts) {
  const n = Math.floor(b.length / ts), out = new Uint8Array(b.length);
  for (let i = 0; i < n; i++) for (let k = 0; k < ts; k++) out[i * ts + k] = b[k * n + i];
  out.set(b.subarray(n * ts), n * ts);
  return out;
}
function bitunshuffle(b, ts) {
  // C-Blosc 1 bit-shuffles a block only when its number of elements is a multiple of 8; otherwise it is stored as is
  const nel = Math.floor(b.length / ts);
  if (nel % 8) return b;
  const n8 = nel, out = new Uint8Array(b.length);
  const bitsPerRow = n8 / 8;
  for (let byte = 0; byte < ts; byte++) for (let bit = 0; bit < 8; bit++) {
    const row = (byte * 8 + bit) * bitsPerRow;
    for (let i = 0; i < n8; i++) {
      if ((b[row + (i >> 3)] >> (i & 7)) & 1) out[i * ts + byte] |= 1 << bit;
    }
  }
  out.set(b.subarray(n8 * ts), n8 * ts);
  return out;
}

// Blosc 1 (as written by numcodecs, the default compressor in OME-Zarr).
export function blosc(b) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const flags = b[2], ts = b[3] || 1;
  const nbytes = dv.getUint32(4, true), blocksize = dv.getUint32(8, true);
  if (flags & 2) return b.slice(16, 16 + nbytes);                       // stored without compression
  const comp = (flags >> 5) & 7;
  const nblocks = Math.ceil(nbytes / blocksize);
  const out = new Uint8Array(nbytes);
  const dontSplit = (flags & 0x10) !== 0;
  for (let i = 0; i < nblocks; i++) {
    let ip = dv.getUint32(16 + 4 * i, true);
    const bsize = Math.min(blocksize, nbytes - i * blocksize);
    const leftover = i === nblocks - 1 && nbytes % blocksize !== 0;
    const nsplits = !dontSplit && ts <= 16 && bsize / ts >= 128 && !leftover ? ts : 1;
    const neb = Math.floor(bsize / nsplits);
    const tmp = new Uint8Array(bsize);
    let op = 0;
    for (let s = 0; s < nsplits; s++) {
      const cb = dv.getInt32(ip, true); ip += 4;
      if (cb === neb) { tmp.set(b.subarray(ip, ip + neb), op); op += neb; ip += neb; continue; }
      if (cb < 0) { tmp.fill(-cb > 0 ? 0 : 0, op, op + neb); op += neb; continue; }
      const seg = b.subarray(ip, ip + cb);
      if (comp === 0) blosclz(b, ip, ip + cb, tmp, op, neb);
      else if (comp === 1) lz4Block(b, ip, ip + cb, tmp, op, neb);
      else if (comp === 3) tmp.set(gzipAny(seg).subarray(0, neb), op);
      else if (comp === 4) tmp.set(zstd(seg).subarray(0, neb), op);
      else throw new Error('Blosc with Snappy compression is not supported');
      op += neb; ip += cb;
    }
    let blk = tmp;
    if ((flags & 1) && ts > 1) blk = unshuffle(tmp, ts);
    else if (flags & 4) blk = bitunshuffle(tmp, ts);
    out.set(blk, i * blocksize);
  }
  return out;
}

// bzip2 (KLB, N5). A compact implementation of the standard decompressor.
export function bunzip2(src) {
  let pos = 0, bit = 0;
  const bits = (n) => { let v = 0; while (n--) { v = (v << 1) | ((src[pos] >> (7 - bit)) & 1); if (++bit === 8) { bit = 0; pos++; } } return v >>> 0; };
  if (bits(24) !== 0x425a68) throw new Error('Not bzip2 data');
  const level = bits(8) - 48;
  const out = []; let total = 0;
  const tt = new Uint32Array(level * 100000);
  for (;;) {
    const m1 = bits(24), m2 = bits(24);
    if (m1 === 0x177245 && m2 === 0x385090) break;          // end of stream
    if (m1 !== 0x314159 || m2 !== 0x265359) throw new Error('Corrupt bzip2 data');
    bits(32); if (bits(1)) throw new Error('Randomized bzip2 blocks are not supported');
    const orig = bits(24);
    const used = []; const inUse16 = bits(16);
    for (let i = 0; i < 16; i++) if (inUse16 & (0x8000 >> i)) { const w = bits(16); for (let j = 0; j < 16; j++) if (w & (0x8000 >> j)) used.push(i * 16 + j); }
    const nGroups = bits(3), nSel = bits(15);
    const mtfG = [0, 1, 2, 3, 4, 5].slice(0, nGroups), sel = new Uint8Array(nSel);
    for (let i = 0; i < nSel; i++) { let j = 0; while (bits(1)) j++; const v = mtfG[j]; mtfG.splice(j, 1); mtfG.unshift(v); sel[i] = v; }
    const alpha = used.length + 2;
    const tables = [];
    for (let g = 0; g < nGroups; g++) {
      const len = new Uint8Array(alpha); let c = bits(5);
      for (let i = 0; i < alpha; i++) { while (bits(1)) c += bits(1) ? -1 : 1; len[i] = c; }
      let minL = 32, maxL = 0; for (const l of len) { if (l < minL) minL = l; if (l > maxL) maxL = l; }
      const limit = new Int32Array(maxL + 2), base = new Int32Array(maxL + 2), perm = [];
      for (let l = minL; l <= maxL; l++) for (let i = 0; i < alpha; i++) if (len[i] === l) perm.push(i);
      let code = 0, p = 0;
      for (let l = minL; l <= maxL; l++) {
        const cnt = len.filter((x) => x === l).length;
        base[l] = p - code; code += cnt; p += cnt; limit[l] = code - 1; code <<= 1;
      }
      tables.push({ minL, maxL, limit, base, perm });
    }
    const mtf = used.slice(); const counts = new Uint32Array(256);
    let n = 0, gi = -1, left = 0, t = null, runPos = 0, run = 0;
    const EOB = alpha - 1;
    for (;;) {
      if (left-- === 0) { t = tables[sel[++gi]]; left = 49; }
      let l = t.minL, v = bits(l);
      while (l <= t.maxL && v > t.limit[l]) { v = (v << 1) | bits(1); l++; }
      const sym = t.perm[v + t.base[l]];
      if (sym <= 1) { run += (sym + 1) << runPos; runPos++; continue; }
      if (run) { const b = mtf[0]; counts[b] += run; while (run--) tt[n++] = b; run = 0; runPos = 0; }
      if (sym === EOB) break;
      const k = sym - 1, b = mtf[k]; mtf.splice(k, 1); mtf.unshift(b); counts[b]++; tt[n++] = b;
    }
    // inverse Burrows-Wheeler
    const start = new Uint32Array(256); for (let i = 0, s = 0; i < 256; i++) { start[i] = s; s += counts[i]; }
    for (let i = 0; i < n; i++) { const b = tt[i] & 255; tt[start[b]++] |= i << 8; }
    let blk = new Uint8Array(n * 2 + 1024);
    const room = (k) => { if (o + k > blk.length) { const g = new Uint8Array(Math.max(blk.length * 2, o + k)); g.set(blk); blk = g; } };
    let o = 0, idx = tt[orig] >> 8, last = -1, rep = 0;
    for (let i = 0; i < n; i++) {
      const e = tt[idx]; const b = e & 255; idx = e >> 8;
      room(256);
      if (rep === 4) { for (let r = 0; r < b; r++) blk[o++] = last; rep = 0; last = -1; continue; }
      if (b === last) rep++; else { rep = 1; last = b; }
      blk[o++] = b;
    }
    out.push(blk.subarray(0, o)); total += o;
  }
  const res = new Uint8Array(total); let o = 0;
  for (const x of out) { res.set(x, o); o += x.length; }
  return res;
}
