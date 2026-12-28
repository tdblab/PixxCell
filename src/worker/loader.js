// SPDX-License-Identifier: GPL-3.0-or-later
// PixxCell loader worker: opens microscopy files with the shared readers and prepares display data.
// Every channel is converted to 16-bit "normalized" values (0..65535 = full range of the file's data type), so the
// graphics card can show the full bit depth with smooth filtering. Nothing leaves the computer.
import { BlobSource } from '../io/source.js';
import { openImage } from '../io/index.js';

const files = new Map();   // id -> { reader, src }
const cancelled = new Set();

const post = (m, transfer) => self.postMessage(m, transfer || []);

function seriesSummary(s) {
  return {
    name: s.name, sizeX: s.sizeX, sizeY: s.sizeY, sizeZ: s.sizeZ || 1, sizeC: s.sizeC || 1, sizeT: s.sizeT || 1,
    dtype: s.dtype, bits: s.bits || null, physical: { ...(s.physical || {}) },
    channels: (s.channels || []).map((c, i) => ({ index: i, name: c.name || '', dye: c.dye || '', color: c.color || null,
      emission: c.emission || null, hidden: !!c.hidden, excitation: c.excitation || null, laser: c.laser || null, emissionRange: c.emissionRange || null })),
    hasHardwareChannelInfo: !!s.hasHardwareChannelInfo,
    objective: s.objective ? { ...s.objective } : null, metaSource: s.metaSource || '',
  };
}

// Full scale of a data type: value -> value / scale * 65535
function typeScale(dtype) {
  switch (dtype) {
    case 'uint8': return { scale: 255, offset: 0, needsRange: false };
    case 'int8': return { scale: 127, offset: 0, needsRange: false };
    case 'uint16': return { scale: 65535, offset: 0, needsRange: false };
    case 'int16': return { scale: 32767, offset: 0, needsRange: false };
    default: return { scale: 1, offset: 0, needsRange: true };   // 32-bit and float: measured from the data
  }
}

function normalizer(ts) {
  const k = 65535 / ts.scale, off = ts.offset;
  return (v) => { const x = (v - off) * k; return x <= 0 ? 0 : x >= 65535 ? 65535 : x; };
}

async function readRange(entry, si, c, t, Z) {
  let lo = Infinity, hi = -Infinity;
  for (let z = 0; z < Z; z++) {
    const p = await entry.reader.readPlane(si, c, z, t);
    for (let i = 0; i < p.length; i += 7) { const v = p[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
  }
  if (!(hi > lo)) { lo = 0; hi = 1; }
  return { scale: hi - lo, offset: lo, needsRange: false };
}

// Integer downsampling factors so the volume fits the voxel budget and the 3D texture size limit
function volumeFactors(X, Y, Z, budget, maxTex) {
  let fxy = 1, fz = 1;
  const fits = () => Math.ceil(X / fxy) * Math.ceil(Y / fxy) * Math.ceil(Z / fz) <= budget
    && Math.ceil(X / fxy) <= maxTex && Math.ceil(Y / fxy) <= maxTex && Math.ceil(Z / fz) <= maxTex;
  while (!fits()) {
    // shrink XY first while it stays much larger than Z, then both
    const vxy = Math.ceil(Math.max(X, Y) / fxy), vz = Math.ceil(Z / fz);
    if (vxy >= vz * 2 || Z === 1) fxy++; else fz++;
  }
  return { fxy, fz };
}

function histogram(data) {
  const h = new Uint32Array(4096);
  const step = data.length > 40e6 ? 3 : 1;
  for (let i = 0; i < data.length; i += step) h[data[i] >> 4]++;
  return h;
}

async function load(m) {
  const entry = files.get(m.id);
  const s = entry.reader.series[m.si];
  const X = s.sizeX, Y = s.sizeY, Z = s.sizeZ || 1, C = s.sizeC || 1, t = m.t || 0;
  const { fxy, fz } = volumeFactors(X, Y, Z, m.budget, m.maxTex3D);
  const VX = Math.ceil(X / fxy), VY = Math.ceil(Y / fxy), VZ = Math.ceil(Z / fz);
  const f2 = Math.max(1, Math.ceil(Math.max(X, Y) / m.maxTex2D));           // 2D cap (very large tiled scans only)
  const PX = Math.ceil(X / f2), PY = Math.ceil(Y / f2);
  const out = [];
  const total = C * Z;
  let done = 0;
  post({ type: 'progress', reqId: m.reqId, frac: 0, text: `Reading channel 1 of ${C}, plane 1 of ${Z}` });
  for (let c = 0; c < C; c++) {
    let ts = typeScale(s.dtype);
    if (ts.needsRange) ts = await readRange(entry, m.si, c, t, Z);
    const norm = normalizer(ts);
    const vol = new Uint16Array(VX * VY * VZ);
    const mip = new Uint16Array(PX * PY);
    const acc = new Float32Array(VX * VY);
    let accN = 0, oz = 0;
    for (let z = 0; z < Z; z++) {
      if (cancelled.has(m.reqId)) throw new Error('cancelled');
      const p = await entry.reader.readPlane(m.si, c, z, t);
      // maximum projection at (nearly always) full resolution
      if (f2 === 1) {
        for (let i = 0; i < p.length; i++) { const v = norm(p[i]); if (v > mip[i]) mip[i] = v; }
      } else {
        for (let y = 0; y < Y; y++) for (let x = 0; x < X; x++) {
          const v = norm(p[y * X + x]), j = ((y / f2) | 0) * PX + ((x / f2) | 0);
          if (v > mip[j]) mip[j] = v;
        }
      }
      // volume: box average over fxy x fxy x fz blocks
      if (fxy === 1) {
        for (let i = 0; i < p.length; i++) acc[i] += norm(p[i]);
      } else {
        for (let y = 0; y < Y; y++) {
          const row = ((y / fxy) | 0) * VX;
          for (let x = 0; x < X; x++) acc[row + ((x / fxy) | 0)] += norm(p[y * X + x]);
        }
      }
      accN++;
      if (accN === fz || z === Z - 1) {
        const base = oz * VX * VY;
        for (let j = 0; j < VX * VY; j++) {
          // edge blocks hold fewer pixels; count them exactly
          const bx = j % VX, by = (j / VX) | 0;
          const nx = Math.min(fxy, X - bx * fxy), ny = Math.min(fxy, Y - by * fxy);
          vol[base + j] = Math.round(acc[j] / (nx * ny * accN));
        }
        acc.fill(0); accN = 0; oz++;
      }
      done++;
      post({ type: 'progress', reqId: m.reqId, frac: done / total, text: `Reading channel ${c + 1} of ${C}, plane ${Math.min(Z, z + 2)} of ${Z}` });
    }
    const hist = histogram(mip), volHist = histogram(vol);   // contrast is set on the maximum projection (what is shown first)
    out.push({ c, vol, mip, hist, volHist, rawScale: ts.scale, rawOffset: ts.offset });
  }
  const transfer = out.flatMap((o) => [o.vol.buffer, o.mip.buffer]);
  return { result: { channels: out, vdims: [VX, VY, VZ], factors: { fxy, fz, f2 }, pdims: [PX, PY] }, transfer };
}

async function plane(m) {
  const entry = files.get(m.id);
  const s = entry.reader.series[m.si];
  const X = s.sizeX, Y = s.sizeY, C = s.sizeC || 1;
  const f2 = Math.max(1, Math.ceil(Math.max(X, Y) / m.maxTex2D));
  const PX = Math.ceil(X / f2), PY = Math.ceil(Y / f2);
  const planes = [];
  for (let c = 0; c < C; c++) {
    const p = await entry.reader.readPlane(m.si, c, m.z, m.t || 0);
    const norm = normalizer({ scale: m.rawScale[c], offset: m.rawOffset[c] });
    const o = new Uint16Array(PX * PY);
    if (f2 === 1) for (let i = 0; i < p.length; i++) o[i] = norm(p[i]);
    else for (let y = 0; y < PY; y++) for (let x = 0; x < PX; x++) o[y * PX + x] = norm(p[(y * f2) * X + x * f2]);
    planes.push(o);
  }
  return { result: { planes, pdims: [PX, PY] }, transfer: planes.map((p) => p.buffer) };
}

self.onmessage = async (e) => {
  const m = e.data;
  if (m.type === 'cancel') { cancelled.add(m.target); return; }
  try {
    let r;
    if (m.type === 'open') {
      const src = new BlobSource(m.file, m.file.name);
      // files that belong to this one (an .nd file's .STK images, the chunks of an OME-Zarr folder ...), with
      // their place in the dropped folder when known
      src.path = m.paths?.main || m.file.name;
      src.companions = (m.extras || []).map((f, i) => { const c = new BlobSource(f, f.name); c.path = m.paths?.extras?.[i] || f.name; return c; });
      const reader = await openImage(src);
      files.set(m.id, { reader, src });
      const miss = reader.missing && reader.missing.length;
      r = { result: { format: reader.format || '', series: reader.series.map(seriesSummary),
        warning: miss ? `${miss} of the image files listed in ${m.file.name} were not given, so those parts show as black.` : (reader.note || '') } };
    } else if (m.type === 'load') r = await load(m);
    else if (m.type === 'plane') r = await plane(m);
    else if (m.type === 'close') { files.delete(m.id); r = { result: true }; }
    post({ type: 'done', reqId: m.reqId, ok: true, result: r.result }, r.transfer);
  } catch (err) {
    post({ type: 'done', reqId: m.reqId, ok: false, error: String(err && err.message || err) });
  } finally { cancelled.delete(m.reqId); }
};
