// SPDX-License-Identifier: GPL-3.0-or-later
// Leica LIF reader (LAS AF / LAS X). Each image element becomes a series.
import { u64, utf16le } from './source.js';
import { parseXML, find, findAll, child, children, num } from './xml.js';
import { emptySeries, arrayFor, fromBytes } from './model.js';

const LUT_COLORS = { red: '#ff3b3b', green: '#35d35a', blue: '#3b6bff', cyan: '#2fd6e6', magenta: '#ff3bd4', yellow: '#ffd23b', gray: '#e6e6e6', grey: '#e6e6e6' };

export async function openLIF(src) {
  const h = await src.view(0, 13);
  if (h.getUint32(0, true) !== 0x70) throw new Error('Not a Leica LIF file');
  if (h.getUint8(8) !== 0x2a) throw new Error('Corrupt LIF header');
  const nChars = h.getUint32(9, true);
  const xml = utf16le(await src.bytes(13, nChars * 2));
  if (xml === 'LMS_Object_File') return openLOF(src, 13 + nChars * 2);
  let pos = 13 + nChars * 2;
  // memory blocks
  const blocks = new Map();
  while (pos + 9 < src.size) {
    const dv = await src.view(pos, 32);
    if (dv.getUint32(0, true) !== 0x70) break;
    if (dv.getUint8(8) !== 0x2a) break;
    let p = 9, memSize;
    // version 1: int32 size; version 2: int64 size. Detect by 0x2A marker position.
    if (dv.getUint8(13) === 0x2a) { memSize = dv.getUint32(9, true); p = 14; }
    else { memSize = u64(dv, 9); p = 18; if (dv.getUint8(17) !== 0x2a) break; }
    const descLen = dv.getUint32(p, true);
    const desc = utf16le(await src.bytes(pos + p + 4, descLen * 2));
    const dataOff = pos + p + 4 + descLen * 2;
    blocks.set(desc, { off: dataOff, size: memSize });
    pos = dataOff + memSize;
  }

  const doc = parseXML(xml);
  const series = [];
  const walk = (el, pathName) => {
    for (const e of children(el, 'Element')) {
      const name = pathName ? `${pathName}/${e.attrs.Name}` : e.attrs.Name;
      const img = find(child(e, 'Data'), 'Image');
      const mem = child(e, 'Memory');
      if (img && mem && +mem.attrs.Size > 0) {
        const s = buildSeries(img, name, mem.attrs.MemoryBlockID, blocks);
        if (s) series.push(s);
      }
      const kids = child(e, 'Children');
      if (kids) walk(kids, name);
    }
  };
  const top = find(doc, 'Element');
  if (top) {
    // root element itself may contain children
    const kids = child(top, 'Children');
    const topImg = find(child(top, 'Data'), 'Image');
    if (topImg) walk({ children: [top] }, '');
    else if (kids) walk(kids, '');
  }
  if (!series.length) throw new Error('No images found in this LIF file');
  return lifReader(src, series);
}

async function lifReader(src, series) {
  const readPlane = async (si, c, z, t, m = 0) => {
    const s = series[si];
    const L = s._layout;
    const ch = L.channels[c];
    const bps = ch.bytes;
    const base = L.block.off + ch.inc + z * L.zInc + t * L.tInc + m * L.mInc;
    const W = s.sizeX, H = s.sizeY;
    const out = arrayFor(s.dtype, W * H);
    if (L.xInc === bps && L.yInc === W * bps) {
      const raw = await src.bytes(base, W * H * bps);
      return fromBytes(s.dtype, raw, W * H);
    }
    // strided: read row span
    const rowSpan = (W - 1) * L.xInc + bps;
    for (let y = 0; y < H; y++) {
      const raw = await src.bytes(base + y * L.yInc, rowSpan);
      const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
      for (let x = 0; x < W; x++) {
        const o = x * L.xInc;
        out[y * W + x] = bps === 1 ? dv.getUint8(o) : bps === 2 ? dv.getUint16(o, true) : dv.getFloat32(o, true);
      }
    }
    return out;
  };
  return { format: 'Leica LIF', series, readPlane };
}

function buildSeries(img, name, blockId, blocks) {
  const desc = child(img, 'ImageDescription');
  const chans = children(child(desc, 'Channels'), 'ChannelDescription');
  const dims = children(child(desc, 'Dimensions'), 'DimensionDescription');
  const block = blocks.get(blockId);
  if (!block || !chans.length) return null;
  const D = {};
  for (const d of dims) {
    const id = +d.attrs.DimID;
    const n = +d.attrs.NumberOfElements;
    const len = num(d.attrs.Length);
    const unit = (d.attrs.Unit || 'm').toLowerCase();
    const toUm = unit === 'm' ? 1e6 : unit === 'mm' ? 1e3 : unit === 'um' || unit === 'µm' ? 1 : 1e6;
    D[id] = { n, inc: +d.attrs.BytesInc, size: len != null && n > 1 ? (len * toUm) / (n - 1) : null, len };
  }
  const s = emptySeries();
  s.name = name;
  s.sizeX = D[1]?.n || 1; s.sizeY = D[2]?.n || 1; s.sizeZ = D[3]?.n || 1; s.sizeT = D[4]?.n || 1;
  const nM = D[10]?.n || 1;
  s.sizeC = chans.length;
  const res = +chans[0].attrs.Resolution || 8;
  const isFloat = chans[0].attrs.DataType === '1';
  const bytes = isFloat ? 4 : res > 8 ? 2 : 1;
  s.dtype = isFloat ? 'float32' : bytes === 2 ? 'uint16' : 'uint8';
  s.bits = res;
  s.physical = { x: D[1]?.size ?? null, y: D[2]?.size ?? D[1]?.size ?? null, z: s.sizeZ > 1 ? Math.abs(D[3]?.size ?? 0) || null : null };
  // hardware settings
  const conf = findAll(img, 'ATLConfocalSettingDefinition')[0] || findAll(img, 'ATLCameraSettingDefinition')[0];
  if (conf) {
    s.objective = { name: conf.attrs.ObjectiveName || '', na: num(conf.attrs.NumericalAperture), magnification: num(conf.attrs.Magnification), immersion: conf.attrs.Immersion || '' };
  }
  const detectors = conf ? findAll(conf, 'Detector').filter((d) => d.attrs.IsActive === '1') : [];
  const bands = conf ? findAll(conf, 'MultiBand') : [];
  const lasers = conf ? findAll(conf, 'LaserLineSetting').filter((l) => num(l.attrs.IntensityDev) > 0 || num(l.attrs.Intensity) > 0).map((l) => num(l.attrs.LaserLine)).filter(Boolean) : [];
  s.channels = chans.map((c, i) => {
    const lut = (c.attrs.LUTName || '').toLowerCase();
    const det = detectors[i];
    const band = det ? bands.find((b) => b.attrs.Channel === det.attrs.Channel) : bands[i];
    const em0 = num(band?.attrs.LeftWorld), em1 = num(band?.attrs.RightWorld);
    return {
      index: i,
      name: band?.attrs.DyeName || det?.attrs.Name || c.attrs.LUTName || '',
      dye: band?.attrs.DyeName || '',
      emissionRange: em0 && em1 ? [em0, em1] : null,
      emission: em0 && em1 ? (em0 + em1) / 2 : null,
      excitation: lasers.length === chans.length ? lasers[i] : null,
      color: LUT_COLORS[lut] || null,
      _inc: +c.attrs.BytesInc,
    };
  });
  s.hasHardwareChannelInfo = s.channels.some((c) => c.excitation || c.emission);
  s.metaSource = 'LIF XML';
  s.mosaicTiles = nM;
  s._layout = {
    block,
    channels: s.channels.map((c) => ({ inc: c._inc, bytes })),
    xInc: D[1]?.inc || bytes, yInc: D[2]?.inc || (s.sizeX * bytes),
    zInc: D[3]?.inc || 0, tInc: D[4]?.inc || 0, mInc: D[10]?.inc || 0,
  };
  return s;
}

// Leica LOF (one image per file, used by LAS X "XLEF" experiments): a version block, the pixel memory block,
// then the same XML description as in LIF files.
async function openLOF(src, pos) {
  const v = await src.view(pos, 10);
  if (v.getUint8(0) !== 0x2a || v.getUint8(5) !== 0x2a) throw new Error('Corrupt Leica LOF file');
  pos += 10;
  const m = await src.view(pos, 9);
  if (m.getUint8(0) !== 0x2a) throw new Error('Corrupt Leica LOF memory block');
  const memSize = u64(m, 1);
  const block = { off: pos + 9, size: memSize };
  pos += 9 + memSize;
  const x = await src.view(pos, 13);
  if (x.getUint32(0, true) !== 0x70 || x.getUint8(8) !== 0x2a) throw new Error('Corrupt Leica LOF description');
  const xml = utf16le(await src.bytes(pos + 13, x.getUint32(9, true) * 2));
  const doc = parseXML(xml);
  const img = findAll(doc, 'Image')[0];
  if (!img) throw new Error('No image found in this LOF file');
  const el = findAll(doc, 'Element')[0];
  const blocks = new Map([['lof', block]]);
  const s = buildSeries(img, el?.attrs.Name || src.name.replace(/\.lof$/i, ''), 'lof', blocks);
  if (!s) throw new Error('This LOF file has no channels');
  const reader = await lifReader(src, [s]);
  reader.format = 'Leica LOF';
  return reader;
}

// XLEF / XLIF / XLCF: LAS X experiment files that point to .lof files in the folders next to them.
export async function openXLEF(src) {
  const lofs = (src.companions || []).filter((c) => /\.lof$/i.test(c.name))
    .sort((a, b) => (a.path || a.name).localeCompare(b.path || b.name, undefined, { numeric: true }));
  if (!lofs.length) throw new Error('This LAS X experiment file only lists its images. Drop the whole experiment folder (with the .lof files) instead.');
  const series = [], parts = [];
  for (const f of lofs) {
    try {
      const r = await openLIF(f);
      for (let i = 0; i < r.series.length; i++) { series.push(r.series[i]); parts.push([r, i]); }
    } catch { /* not readable: skip */ }
  }
  if (!series.length) throw new Error('None of the .lof files in this experiment could be read');
  return { format: 'Leica XLEF', series, readPlane: (si, c, z, t) => parts[si][0].readPlane(parts[si][1], c, z, t) };
}
