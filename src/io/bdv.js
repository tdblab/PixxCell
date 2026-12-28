// SPDX-License-Identifier: GPL-3.0-or-later
// BigDataViewer / BigStitcher datasets (Fiji): an .xml file describing views, plus the .h5 file with the pixels
// (cells in /t00000/s00/0/cells). Each view setup becomes a channel when they share a size, otherwise a series.
import { openHDF5, dtypeName } from './hdf5.js';
import { companionIndex, readText } from './companions.js';
import { parseXML, find, findAll, child, children, textOf } from './xml.js';
import { emptySeries, arrayFor } from './model.js';

const UM = { 'µm': 1, um: 1, micron: 1, microns: 1, micrometer: 1, nm: 1e-3, mm: 1e3, m: 1e6, pixel: null, pixels: null };
const pad = (n, w) => String(n).padStart(w, '0');

export async function openBDV(src) {
  const doc = parseXML(await readText(src));
  const loader = find(doc, 'ImageLoader');
  if (!loader || !/hdf5/i.test(loader.attrs.format || '')) throw new Error('This BigDataViewer XML does not use HDF5 data (only bdv.hdf5 is supported)');
  const h5name = textOf(child(loader, 'hdf5')) || '';
  const idx = companionIndex(src);
  const h5src = idx.get(h5name) || idx.byName(h5name.split(/[\\/]/).pop());
  if (!h5src) throw new Error(`This BigDataViewer XML needs its data file (${h5name}). Select both files together, or drop their folder.`);
  const h5 = await openHDF5(h5src);
  const setups = findAll(doc, 'ViewSetup').map((v) => {
    const size = (textOf(child(v, 'size')) || '').split(/\s+/).map(Number);
    const vs = child(v, 'voxelSize');
    const unit = (textOf(child(vs, 'unit')) || 'µm').toLowerCase();
    const vox = (textOf(child(vs, 'size')) || '').split(/\s+/).map(Number);
    return { id: +textOf(child(v, 'id')), name: textOf(child(v, 'name')) || '', size, vox, unit };
  }).sort((a, b) => a.id - b.id);
  if (!setups.length) throw new Error('This BigDataViewer XML lists no views');
  const tp = find(doc, 'Timepoints');
  let tps = [0];
  if (tp) {
    if ((tp.attrs.type || '') === 'range') { const a = +textOf(child(tp, 'first')), b = +textOf(child(tp, 'last')); tps = []; for (let t = a; t <= b; t++) tps.push(t); }
    else if (tp.attrs.type === 'list') tps = (textOf(child(tp, 'integerpattern')) || '0').split(/[\s,]+/).map(Number).filter((x) => Number.isFinite(x));
  }
  // views of the same size form channels of one series
  const groups = [];
  for (const s of setups) {
    const g = groups.find((x) => x[0].size.join() === s.size.join());
    if (g) g.push(s); else groups.push([s]);
  }
  const series = [];
  for (const g of groups) {
    const ds0 = await h5.dataset(`t${pad(tps[0], 5)}/s${pad(g[0].id, 2)}/0/cells`);
    if (!ds0) continue;
    const s = emptySeries();
    s.name = g.length === 1 ? (g[0].name || `View ${g[0].id}`) : src.name.replace(/\.xml$/i, '');
    [s.sizeZ, s.sizeY, s.sizeX] = ds0.shape;
    s.sizeC = g.length; s.sizeT = tps.length;
    const dt = dtypeName(ds0.dt);
    s.dtype = dt === 'int16' ? 'uint16' : dt;            // BDV stores 16-bit data as signed numbers
    const k = UM[g[0].unit] ?? 1;
    const v = g[0].vox;
    s.physical = k ? { x: v[0] * k || null, y: v[1] * k || null, z: s.sizeZ > 1 ? v[2] * k || null : null } : s.physical;
    s.channels = g.map((x, i) => ({ index: i, name: x.name || `View ${x.id}` }));
    s.metaSource = 'BigDataViewer XML';
    s._ids = g.map((x) => x.id);
    series.push(s);
  }
  if (!series.length) throw new Error('No image data found in the BigDataViewer HDF5 file');
  const cache = new Map();
  const readPlane = async (si, c, z, t) => {
    const s = series[si];
    const ds = await h5.dataset(`t${pad(tps[t], 5)}/s${pad(s._ids[c], 2)}/0/cells`);
    const W = s.sizeX, H = s.sizeY, out = arrayFor(s.dtype, W * H);
    if (!ds) return out;
    const fix = (a) => (s.dtype === 'uint16' && a instanceof Int16Array ? new Uint16Array(a.buffer, a.byteOffset, a.length) : a);
    if (ds.layout.kind !== 'chunked') {
      const bpe = ds.dt.size;
      const raw = ds.layout.kind === 'compact' ? ds.layout.data.subarray(z * H * W * bpe, (z + 1) * H * W * bpe) : await h5.read(ds.layout.addr + z * H * W * bpe, H * W * bpe);
      new Uint8Array(out.buffer).set(raw);
      return out;
    }
    const [cz, cy, cx] = ds.layout.chunk;
    const z0 = Math.floor(z / cz) * cz, zi = z - z0;
    for (let y0 = 0; y0 < H; y0 += cy) for (let x0 = 0; x0 < W; x0 += cx) {
      const key = `${ds.addr}:${z0},${y0},${x0}`;
      let ch = cache.get(key);
      if (ch === undefined) { ch = await h5.chunk(ds, [z0, y0, x0]); cache.set(key, ch); if (cache.size > 512) cache.delete(cache.keys().next().value); }
      if (!ch) continue;
      ch = fix(ch);
      const h = Math.min(cy, H - y0), w = Math.min(cx, W - x0);
      for (let yy = 0; yy < h; yy++) { const s0 = (zi * cy + yy) * cx; out.set(ch.subarray(s0, s0 + w), (y0 + yy) * W + x0); }
    }
    return out;
  };
  return { format: 'BigDataViewer (HDF5)', series, readPlane };
}
