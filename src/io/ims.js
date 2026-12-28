// SPDX-License-Identifier: GPL-3.0-or-later
// Bitplane Imaris (.ims) reader. Imaris files are HDF5: full-resolution data in
// DataSet/ResolutionLevel 0/TimePoint t/Channel c/Data (Z, Y, X, padded up to whole chunks),
// image size and extent in DataSetInfo/Image, and channel settings in DataSetInfo/Channel c.
// Text attributes are stored as arrays of single characters.
import { openHDF5, dtypeName } from './hdf5.js';
import { emptySeries, arrayFor } from './model.js';

const CACHE_BYTES = 384 * 1024 * 1024;
const numberIn = (v) => { const m = String(v ?? '').match(/[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?/); return m ? parseFloat(m[0]) : null; };
const text = (v) => (v == null ? '' : Array.isArray(v) ? v.join(' ') : String(v)).trim();

function hexColor(v) {
  const p = text(v).split(/[\s,]+/).map(Number).filter((x) => Number.isFinite(x));
  if (p.length < 3) return null;
  const scale = p.some((x) => x > 1) ? 1 : 255;
  return '#' + p.slice(0, 3).map((x) => Math.max(0, Math.min(255, Math.round(x * scale))).toString(16).padStart(2, '0')).join('');
}

function firstNumber(attrs, keys) {
  for (const k of keys) { const v = numberIn(text(attrs?.[k])); if (v != null && v > 0) return v; }
  return null;
}

export async function openIMS(src) {
  const h5 = await openHDF5(src);
  const base = 'DataSet/ResolutionLevel 0';
  const tps = (await h5.list(base)).filter((n) => /^TimePoint \d+$/.test(n)).sort((a, b) => +a.split(' ')[1] - +b.split(' ')[1]);
  if (!tps.length) throw new Error('No image data found in this Imaris file (DataSet/ResolutionLevel 0 is missing).');
  const chNames = (await h5.list(`${base}/${tps[0]}`)).filter((n) => /^Channel \d+$/.test(n)).sort((a, b) => +a.split(' ')[1] - +b.split(' ')[1]);
  if (!chNames.length) throw new Error('No channels found in this Imaris file.');
  const imgAddr = await h5.resolve('DataSetInfo/Image');
  const img = imgAddr != null ? await h5.attrs(imgAddr) : {};
  const ds0 = await h5.dataset(`${base}/${tps[0]}/${chNames[0]}/Data`);
  if (!ds0) throw new Error('This Imaris file has no Data dataset for channel 0.');
  const s = emptySeries();
  s.name = text(img.Name) || src.name.replace(/\.ims$/i, '');
  // real size (the stored data is padded up to whole chunks)
  s.sizeX = numberIn(text(img.X)) || ds0.shape[2];
  s.sizeY = numberIn(text(img.Y)) || ds0.shape[1];
  s.sizeZ = numberIn(text(img.Z)) || ds0.shape[0];
  s.sizeC = chNames.length;
  s.sizeT = tps.length;
  s.dtype = dtypeName(ds0.dt) || 'uint16';
  if (!['uint8', 'uint16', 'float32', 'int16', 'uint32', 'int32', 'int8', 'float64'].includes(s.dtype)) throw new Error(`Unsupported Imaris data type ${s.dtype}`);
  s.bits = ds0.dt.size * 8;
  const unit = text(img.Unit).toLowerCase();
  const toUm = unit === 'nm' ? 1e-3 : unit === 'mm' ? 1e3 : unit === 'm' ? 1e6 : 1;
  const ext = (a) => { const lo = numberIn(text(img[`ExtMin${a}`])), hi = numberIn(text(img[`ExtMax${a}`])); return lo != null && hi != null && hi !== lo ? Math.abs(hi - lo) * toUm : null; };
  const ex0 = ext(0), ex1 = ext(1), ex2 = ext(2);
  s.physical = { x: ex0 ? ex0 / s.sizeX : null, y: ex1 ? ex1 / s.sizeY : null, z: s.sizeZ > 1 && ex2 ? ex2 / s.sizeZ : null };
  const na = firstNumber(img, ['NumericalAperture', 'LensNA', 'ObjectiveNA', 'NA']);
  const mag = firstNumber(img, ['ObjectiveMagnification', 'Magnification', 'LensPower']);
  s.channels = [];
  let chanNA = null;
  for (let c = 0; c < chNames.length; c++) {
    const a = await h5.resolve(`DataSetInfo/Channel ${+chNames[c].split(' ')[1]}`);
    const at = a != null ? await h5.attrs(a) : {};
    chanNA = chanNA || firstNumber(at, ['NumericalAperture', 'LSMNumericalAperture', 'ObjectiveNA']);
    const exc = firstNumber(at, ['LSMExcitationWavelength', 'ExcitationWavelength', 'Excitation Wavelength', 'Excitation']);
    const em = firstNumber(at, ['LSMEmissionWavelength', 'EmissionWavelength', 'Emission Wavelength', 'Emission']);
    const name = text(at.Name) || text(at.Description) || `Channel ${c + 1}`;
    s.channels.push({ index: c, name, dye: text(at.Fluor) || text(at.Dye) || '', emission: em, emissionRange: null, excitation: exc, color: hexColor(at.Color) });
  }
  if (na || chanNA || mag) s.objective = { name: text(img.ObjectiveName) || '', na: na || chanNA, magnification: mag, immersion: '' };
  s.hasHardwareChannelInfo = s.channels.some((c) => c.excitation || c.emission);
  s.metaSource = 'Imaris (HDF5) attributes';
  s._chan = chNames;
  s._tps = tps;

  // decoded chunks, most recently used last (reading plane by plane reuses each chunk for all its planes)
  const cache = new Map();
  let cached = 0;
  // Reading one plane decodes a whole layer of chunks (often 8 to 32 planes deep) per channel. Keep at least one such
  // layer for every channel, so stepping through planes reuses them instead of decoding them again for each plane.
  let CACHE = CACHE_BYTES;
  if (ds0.layout.kind === 'chunked') {
    const [cz, cy, cx] = ds0.layout.chunk;
    const layer = Math.ceil(s.sizeY / cy) * cy * Math.ceil(s.sizeX / cx) * cx * cz * ds0.dt.size;
    const mem = ((self.navigator && self.navigator.deviceMemory) || 8) * 1e9;
    CACHE = Math.max(CACHE_BYTES, Math.min(Math.ceil(1.25 * s.sizeC * layer), 0.2 * mem, 2048 * 1024 * 1024));
  }
  const getChunk = async (ds, offs) => {
    const key = `${ds.addr}:${offs.join(',')}`;
    if (cache.has(key)) { const v = cache.get(key); cache.delete(key); cache.set(key, v); return v; }
    const v = await h5.chunk(ds, offs);
    cache.set(key, v); cached += v ? v.byteLength : 0;
    while (cached > CACHE && cache.size > 1) { const [k, old] = cache.entries().next().value; cache.delete(k); cached -= old ? old.byteLength : 0; }
    return v;
  };

  const readPlane = async (si, c, z, t = 0) => {
    const ds = await h5.dataset(`${base}/${s._tps[t]}/${s._chan[c]}/Data`);
    const W = s.sizeX, H = s.sizeY;
    const out = arrayFor(s.dtype, W * H);
    if (ds.layout.kind !== 'chunked') {
      const [, Yp, Xp] = ds.shape, bpe = ds.dt.size;
      const raw = ds.layout.kind === 'compact' ? ds.layout.data.subarray(z * Yp * Xp * bpe, (z + 1) * Yp * Xp * bpe) : await h5.read(ds.layout.addr + z * Yp * Xp * bpe, Yp * Xp * bpe);
      const plane = arrayFor(s.dtype, Yp * Xp); new Uint8Array(plane.buffer).set(raw);
      for (let y = 0; y < H; y++) out.set(plane.subarray(y * Xp, y * Xp + W), y * W);
      return out;
    }
    const [cz, cy, cx] = ds.layout.chunk;
    const z0 = Math.floor(z / cz) * cz, zi = z - z0;
    for (let y0 = 0; y0 < H; y0 += cy) {
      for (let x0 = 0; x0 < W; x0 += cx) {
        const ch = await getChunk(ds, [z0, y0, x0]);
        if (!ch) continue; // never written: zeros
        const h = Math.min(cy, H - y0), w = Math.min(cx, W - x0);
        for (let yy = 0; yy < h; yy++) {
          const src0 = (zi * cy + yy) * cx;
          out.set(ch.subarray(src0, src0 + w), (y0 + yy) * W + x0);
        }
      }
    }
    return out;
  };
  return { format: 'Imaris IMS', series: [s], readPlane };
}
