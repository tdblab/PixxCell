// SPDX-License-Identifier: GPL-3.0-or-later
// KLB (Keller Lab Block) light-sheet files: a header, then blocks of a 5D (x, y, z, c, t) array, each stored
// raw, bzip2- or zlib-compressed.
import { emptySeries, arrayFor } from './model.js';
import { bunzip2, gzipAny } from './chunkcodecs.js';
import { u64 } from './source.js';

const T = ['uint8', 'uint16', 'uint32', null, 'int8', 'int16', 'int32', null, 'float32', 'float64'];

export async function openKLB(src) {
  const h = await src.view(0, 319);
  const dims = [0, 1, 2, 3, 4].map((i) => h.getUint32(1 + 4 * i, true));
  const px = [0, 1, 2, 3, 4].map((i) => h.getFloat32(21 + 4 * i, true));
  const dt = h.getUint8(41), comp = h.getUint8(42);
  const bs = [0, 1, 2, 3, 4].map((i) => h.getUint32(299 + 4 * i, true));
  const dtype = T[dt];
  if (!dtype) throw new Error(`KLB data type ${dt} is not supported`);
  const grid = dims.map((d, i) => Math.ceil(d / bs[i]));
  const nBlocks = grid.reduce((a, b) => a * b, 1);
  const ob = await src.view(319, nBlocks * 8);
  const ends = []; for (let i = 0; i < nBlocks; i++) ends.push(u64(ob, 8 * i));
  const dataStart = 319 + 8 * nBlocks;
  const s = emptySeries();
  s.name = src.name; s.dtype = dtype;
  [s.sizeX, s.sizeY, s.sizeZ, s.sizeC, s.sizeT] = dims.map((d) => d || 1);
  const r6 = (v) => (v > 0 ? +v.toPrecision(6) : null);   // stored as 32-bit floats
  s.physical = { x: r6(px[0]), y: r6(px[1]), z: s.sizeZ > 1 ? r6(px[2]) : null };
  s.channels = Array.from({ length: s.sizeC }, (_, i) => ({ index: i, name: '' }));
  s.metaSource = 'KLB header';
  const cache = new Map();
  const block = async (g) => {
    let i = 0; for (let k = 4; k >= 0; k--) i = i * grid[k] + g[k];
    if (cache.has(i)) return cache.get(i);
    const start = dataStart + (i ? ends[i - 1] : 0), len = ends[i] - (i ? ends[i - 1] : 0);
    let b = await src.bytes(start, len);
    if (comp === 1) b = bunzip2(b); else if (comp === 2) b = gzipAny(b); else if (comp !== 0) throw new Error(`KLB compression ${comp} is not supported`);
    const shape = g.map((v, k) => Math.min(bs[k], dims[k] - v * bs[k]));
    const r = { shape, data: arrayFor(dtype, b.slice().buffer) };
    cache.set(i, r); if (cache.size > 128) cache.delete(cache.keys().next().value);
    return r;
  };
  return {
    format: 'KLB', series: [s],
    async readPlane(si, c, z, t) {
      const W = s.sizeX, H = s.sizeY, out = arrayFor(dtype, W * H);
      const pos = [0, 0, z, c, t];
      for (let gy = 0; gy < grid[1]; gy++) for (let gx = 0; gx < grid[0]; gx++) {
        const g = [gx, gy, Math.floor(z / bs[2]), Math.floor(c / bs[3]), Math.floor(t / bs[4])];
        const b = await block(g);
        const [bw, bh] = b.shape;
        let off = 0, st = bw * bh;
        for (let k = 2; k < 5; k++) { off += (pos[k] % bs[k]) * st; st *= b.shape[k]; }
        for (let y = 0; y < bh; y++) out.set(b.data.subarray(off + y * bw, off + y * bw + bw), (gy * bs[1] + y) * W + gx * bs[0]);
      }
      return out;
    },
  };
}
