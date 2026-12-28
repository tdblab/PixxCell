// SPDX-License-Identifier: GPL-3.0-or-later
// Olympus / Evident cellSens VSI slide scans (VS120, VS200, SLIDEVIEW): the .vsi file holds a small overview,
// the pixels are in "_<name>_/stackNNNNN/frame_t.ets" tile files (JPEG, JPEG 2000, lossless JPEG, PNG or raw)
// with a pyramid of resolution levels. Each .ets stack becomes a series, largest first.
import { companionIndex } from './companions.js';
import { emptySeries, arrayFor } from './model.js';
import { u64, latin1 } from './source.js';
import { decodeJPEGFamily, decodeJPEG2000, decodeWithBrowser } from './wasmcodecs.js';
import { openTiff } from './tiff.js';

const PIX = { 1: 'int8', 2: 'uint8', 3: 'int16', 4: 'uint16', 5: 'int32', 6: 'uint32', 9: 'float32', 10: 'float64' };
const BPS = { int8: 1, uint8: 1, int16: 2, uint16: 2, int32: 4, uint32: 4, float32: 4, float64: 8 };

async function parseETS(src) {
  const h = await src.view(0, 64);
  if (latin1(await src.bytes(0, 4)) !== 'SIS\0') throw new Error('Not an Olympus ETS file');
  const nDims = h.getInt32(12, true);
  const addOff = u64(h, 16);
  const chunkOff = u64(h, 32), nChunks = h.getInt32(40, true);
  const e = await src.view(addOff, 64);
  if (latin1(await src.bytes(addOff, 4)) !== 'ETS\0') throw new Error('Corrupt Olympus ETS file');
  const pixelType = e.getInt32(8, true), sizeC = e.getInt32(12, true), compression = e.getInt32(20, true);
  const tileX = e.getInt32(28, true), tileY = e.getInt32(32, true);
  const dtype = PIX[pixelType];
  if (!dtype) throw new Error(`Olympus ETS pixel type ${pixelType} is not supported`);
  const rec = 4 + 4 * nDims + 8 + 4 + 4;
  const tb = await src.bytes(chunkOff, rec * nChunks);
  const dv = new DataView(tb.buffer, tb.byteOffset, tb.byteLength);
  const tiles = [];
  for (let i = 0; i < nChunks; i++) {
    const o = i * rec;
    const c = []; for (let k = 0; k < nDims; k++) c.push(dv.getInt32(o + 4 + 4 * k, true));
    tiles.push({ c, off: u64(dv, o + 4 + 4 * nDims), n: dv.getInt32(o + 4 + 4 * nDims + 8, true) });
  }
  // coordinates: x, y, [extra planes ...], resolution level (last) when there are more than two
  const lvlIdx = nDims > 2 ? nDims - 1 : -1;
  const level = (t) => (lvlIdx >= 0 ? t.c[lvlIdx] : 0);
  const extraKey = (t) => t.c.slice(2, lvlIdx >= 0 ? lvlIdx : nDims).join(',');
  const levels = [...new Set(tiles.map(level))].sort((a, b) => a - b);
  const info = levels.map((L) => {
    const ts = tiles.filter((t) => level(t) === L);
    return { L, nx: Math.max(...ts.map((t) => t.c[0])) + 1, ny: Math.max(...ts.map((t) => t.c[1])) + 1, tiles: ts };
  });
  const planes = [...new Set(tiles.map(extraKey))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return { src, dtype, sizeC, compression, tileX, tileY, info, planes, extraKey };
}

async function decodeTile(ets, t) {
  const raw = await ets.src.bytes(t.off, t.n);
  const n = ets.tileX * ets.tileY, C = ets.sizeC;
  if (ets.compression === 0) {
    const b = raw.slice();
    return arrayFor(ets.dtype, b.buffer);                    // interleaved samples
  }
  let r;
  if (ets.compression === 3) r = await decodeJPEG2000(raw);
  else if (ets.compression === 2 || ets.compression === 5) r = await decodeJPEGFamily(raw);
  if (!r) {
    const type = ets.compression === 8 ? 'image/png' : ets.compression === 9 ? 'image/bmp' : 'image/jpeg';
    const b = await decodeWithBrowser(raw, type);
    const out = new Uint8Array(n * C);
    for (let i = 0; i < Math.min(n, b.width * b.height); i++) for (let k = 0; k < C; k++) out[i * C + k] = b.rgba[i * 4 + Math.min(k, 2)];
    return out;
  }
  return r.data;
}

export async function openVSI(src) {
  const idx = companionIndex(src);
  const base = src.name.replace(/\.vsi$/i, '');
  const etsFiles = idx.list.filter((x) => /\.ets$/i.test(x.name) && (x.rel.includes(`_${base}_/`) || !x.src.path || x.src.path === x.src.name));
  if (!etsFiles.length) {
    // without its folder only the small overview inside the .vsi can be shown
    const msg = `The full-resolution pixels of a .vsi file are in its "_${base}_" folder. Drop the .vsi file together with that folder (or the folder that holds both).`;
    let r; try { r = await openTiff(src); } catch { throw new Error(msg); }
    r.format = 'Olympus VSI (overview only)'; r.note = msg;
    return r;
  }
  const stacks = [];
  for (const x of etsFiles) { try { stacks.push({ name: x.rel, ets: await parseETS(x.src) }); } catch { /* not readable: skip */ } }
  if (!stacks.length) throw new Error('None of the .ets files of this .vsi could be read');
  const LIMIT = 50e6;
  const series = [], picks = [];
  let note = '';
  stacks.sort((a, b) => b.ets.info[0].nx * b.ets.info[0].ny * b.ets.tileX * b.ets.tileY - a.ets.info[0].nx * a.ets.info[0].ny * a.ets.tileX * a.ets.tileY);
  for (const st of stacks) {
    const e = st.ets;
    let lv = e.info.find((x) => x.nx * e.tileX * x.ny * e.tileY <= LIMIT) || e.info[e.info.length - 1];
    if (lv !== e.info[0] && !note) note = `This slide is very large, so PixxCell shows a lower-resolution level (${(lv.nx * e.tileX).toLocaleString()} × ${(lv.ny * e.tileY).toLocaleString()} pixels) stored in the file.`;
    const s = emptySeries();
    s.name = series.length ? `${base} (${st.name.split('/').slice(-2, -1)[0] || 'stack'})` : base;
    s.dtype = e.dtype;
    s.sizeX = lv.nx * e.tileX; s.sizeY = lv.ny * e.tileY;
    s.sizeC = e.sizeC; s.sizeZ = e.planes.length;
    s.channels = Array.from({ length: s.sizeC }, (_, i) => ({ index: i, name: e.sizeC === 3 ? 'RGB'[i] : '' }));
    s.metaSource = 'Olympus ETS';
    series.push(s); picks.push({ e, lv });
  }
  const cache = new Map();
  const readPlane = async (si, c, z) => {
    const { e, lv } = picks[si];
    const s = series[si], out = arrayFor(s.dtype, s.sizeX * s.sizeY);
    const plane = e.planes[z];
    for (const t of lv.tiles) {
      if (e.extraKey(t) !== plane) continue;
      let px = cache.get(t);
      if (!px) { px = await decodeTile(e, t); cache.set(t, px); if (cache.size > 96) cache.delete(cache.keys().next().value); }
      const ox = t.c[0] * e.tileX, oy = t.c[1] * e.tileY, C = e.sizeC;
      for (let y = 0; y < e.tileY && oy + y < s.sizeY; y++) {
        const row = (oy + y) * s.sizeX + ox;
        for (let x = 0; x < e.tileX && ox + x < s.sizeX; x++) out[row + x] = px[(y * e.tileX + x) * C + c];
      }
    }
    return out;
  };
  return { format: 'Olympus VSI', series, note: note || undefined, readPlane };
}
