// SPDX-License-Identifier: GPL-3.0-or-later
// Simple formats: PNG / JPEG / BMP / WebP (browser decoders), DeltaVision (.dv/.r3d), MRC (.mrc/.rec/.mrcs).
import { emptySeries, fromBytes, arrayFor } from './model.js';

export async function openBitmap(src) {
  if (typeof createImageBitmap === 'undefined' || typeof OffscreenCanvas === 'undefined') throw new Error('Image decoding is only available in the browser');
  const bmp = await createImageBitmap(src.blob);
  const cv = new OffscreenCanvas(bmp.width, bmp.height);
  const ctx = cv.getContext('2d');
  ctx.drawImage(bmp, 0, 0);
  const rgba = ctx.getImageData(0, 0, bmp.width, bmp.height).data;
  const W = bmp.width, H = bmp.height;
  let gray = true;
  for (let i = 0; i < rgba.length; i += 4 * 97) if (rgba[i] !== rgba[i + 1] || rgba[i] !== rgba[i + 2]) { gray = false; break; }
  const nC = gray ? 1 : 3;
  const planes = [];
  for (let c = 0; c < nC; c++) {
    const p = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) p[i] = rgba[i * 4 + c];
    planes.push(p);
  }
  const s = emptySeries();
  s.name = src.name; s.sizeX = W; s.sizeY = H; s.sizeC = nC; s.dtype = 'uint8';
  s.channels = planes.map((_, i) => ({ index: i, name: gray ? '' : 'RGB'[i] }));
  s.metaSource = 'Image file';
  return { format: 'Bitmap image', series: [s], readPlane: async (si, c) => planes[c].slice() };
}

const MRC_MODE = { 0: ['int8', 1], 1: ['int16', 2], 2: ['float32', 4], 6: ['uint16', 2], 12: ['float32', 2] };

export async function openMRC(src) {
  const h = await src.view(0, 1024);
  const nx = h.getInt32(0, true), ny = h.getInt32(4, true), nz = h.getInt32(8, true), mode = h.getInt32(12, true);
  const mx = h.getInt32(28, true), xlen = h.getFloat32(40, true), mz = h.getInt32(36, true), zlen = h.getFloat32(48, true);
  const next = h.getInt32(92, true);
  const m = MRC_MODE[mode];
  if (!m) throw new Error(`MRC mode ${mode} not supported`);
  const s = emptySeries();
  s.name = src.name; s.sizeX = nx; s.sizeY = ny; s.sizeZ = nz; s.dtype = m[0];
  const px = mx > 0 ? (xlen / mx) * 1e-4 : null; // Å -> µm
  s.physical = { x: px || null, y: px || null, z: mz > 0 ? (zlen / mz) * 1e-4 : null };
  s.channels = [{ index: 0, name: '' }];
  s.metaSource = 'MRC header';
  const off = 1024 + next, plane = nx * ny * m[1];
  return { format: 'MRC', series: [s], readPlane: async (si, c, z) => fromBytes(s.dtype, await src.bytes(off + z * plane, plane), nx * ny) };
}

export async function openDV(src) {
  const h = await src.view(0, 1024);
  let le = true;
  if (h.getInt16(96, true) !== -16224) { le = false; if (h.getInt16(96, false) !== -16224) throw new Error('Not a DeltaVision file'); }
  const nx = h.getInt32(0, le), ny = h.getInt32(4, le), nImg = h.getInt32(8, le), mode = h.getInt32(12, le);
  const ext = h.getInt32(92, le);
  const dx = h.getFloat32(40, le) / Math.max(1, h.getInt32(28, le));
  const dy = h.getFloat32(44, le) / Math.max(1, h.getInt32(32, le));
  const dz = h.getFloat32(48, le) / Math.max(1, h.getInt32(36, le));
  const nT = Math.max(1, h.getInt16(180, le)), nW = Math.max(1, h.getInt16(196, le));
  const seq = h.getInt16(182, le); // 0: ZTW, 1: WZT, 2: ZWT
  const nZ = Math.max(1, Math.round(nImg / (nT * nW)));
  const waves = [h.getInt16(198, le), h.getInt16(200, le), h.getInt16(202, le), h.getInt16(204, le), h.getInt16(206, le)];
  const m = MRC_MODE[mode] || ['uint16', 2];
  const s = emptySeries();
  s.name = src.name; s.sizeX = nx; s.sizeY = ny; s.sizeZ = nZ; s.sizeT = nT; s.sizeC = nW; s.dtype = m[0];
  s.physical = { x: dx || null, y: dy || null, z: nZ > 1 ? dz || null : null };
  s.channels = Array.from({ length: nW }, (_, i) => ({ index: i, name: waves[i] ? `${waves[i]} nm` : '', emission: waves[i] || null }));
  s.hasHardwareChannelInfo = waves.some(Boolean);
  s.metaSource = 'DeltaVision header';
  const off = 1024 + ext, plane = nx * ny * m[1];
  const index = (c, z, t) => seq === 1 ? (t * nZ + z) * nW + c : seq === 2 ? (t * nW + c) * nZ + z : (c * nT + t) * nZ + z;
  return {
    format: 'DeltaVision', series: [s],
    readPlane: async (si, c, z, t) => {
      const b = new Uint8Array(await src.bytes(off + index(c, z, t) * plane, plane));
      if (!le && m[1] > 1) for (let i = 0; i < b.length; i += m[1]) b.subarray(i, i + m[1]).reverse();
      return fromBytes(s.dtype, b, nx * ny);
    },
  };
}
