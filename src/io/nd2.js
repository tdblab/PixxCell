// SPDX-License-Identifier: GPL-3.0-or-later
// Nikon ND2 reader (NIS-Elements v2/v3 chunk-map files). Legacy JPEG2000 ND2 (v1) is not supported.
import { u64, latin1 } from './source.js';
import { inflate } from './codecs.js';
import { parseXML } from './xml.js';
import { emptySeries, fromBytes, arrayFor } from './model.js';

const MAGIC = 0x0abeceda;

// ---- CLX Lite variant decoder ----
function decodeLite(bytes, count = Infinity) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = 0;
  const out = {};
  const put = (name, v) => {
    if (name in out) {
      if (!Array.isArray(out[name]) || !out[name].__list) { const a = [out[name]]; a.__list = true; out[name] = a; }
      out[name].push(v);
    } else out[name] = v;
  };
  let k = 0;
  while (p + 2 <= bytes.length && k < count) {
    const type = bytes[p], nlen = bytes[p + 1];
    const start = p;
    p += 2;
    if (type === 76) { // compressed
      const inner = inflate(bytes.subarray(p + 10));
      return decodeLite(inner);
    }
    let name = '';
    for (let i = 0; i < nlen - 1; i++) name += String.fromCharCode(dv.getUint16(p + 2 * i, true));
    p += nlen * 2;
    let v;
    switch (type) {
      case 1: v = bytes[p] !== 0; p += 1; break;
      case 2: v = dv.getInt32(p, true); p += 4; break;
      case 3: v = dv.getUint32(p, true); p += 4; break;
      case 4: v = Number(dv.getBigInt64(p, true)); p += 8; break;
      case 5: v = u64(dv, p); p += 8; break;
      case 6: v = dv.getFloat64(p, true); p += 8; break;
      case 7: v = u64(dv, p); p += 8; break;
      case 8: {
        let s = '';
        while (p + 1 < bytes.length) { const c = dv.getUint16(p, true); p += 2; if (c === 0) break; s += String.fromCharCode(c); }
        v = s; break;
      }
      case 9: { const n = u64(dv, p); p += 8; v = bytes.subarray(p, p + n); p += n; break; }
      case 11: {
        const items = dv.getUint32(p, true); const len = u64(dv, p + 4); p += 12;
        const body = bytes.subarray(p, start + len);
        v = decodeLite(body, items);
        if (v && Object.keys(v).length === 1 && '' in v) { v = v['']; if (!Array.isArray(v)) v = [v]; }
        p = start + len + items * 8;
        break;
      }
      default: return out;
    }
    put(name, v);
    k++;
  }
  return out;
}

// ---- XML variant (older files) ----
function decodeXMLVariant(str) {
  const root = parseXML(str);
  const conv = (node) => {
    const rt = node.attrs.runtype;
    if (node.children.length && (!rt || rt === 'CLxListVariant')) {
      const o = {};
      for (const c of node.children) {
        const key = c.tag === 'no_name' ? '' : c.tag;
        const val = conv(c);
        if (key in o) { if (!Array.isArray(o[key])) o[key] = [o[key]]; o[key].push(val); } else o[key] = val;
      }
      return o;
    }
    const v = node.attrs.value;
    if (rt === 'bool') return v === 'true' || v === '1';
    if (/int|double|float/.test(rt || '')) return parseFloat(v);
    return v ?? node.text;
  };
  const top = root.children.find((c) => c.tag === 'variant') || root.children[0];
  return top ? conv(top) : {};
}

function getKey(obj, re) {
  if (!obj || typeof obj !== 'object') return undefined;
  for (const k of Object.keys(obj)) if (re.test(k)) return obj[k];
  return undefined;
}
const asList = (v) => (v == null ? [] : Array.isArray(v) ? v : typeof v === 'object' ? Object.values(v) : [v]);

export async function openND2(src) {
  const h = await src.view(0, 16);
  const magic = h.getUint32(0, true);
  if (magic !== MAGIC) throw new Error('Legacy (JPEG2000) ND2 files are not supported. Export from NIS-Elements as OME-TIFF, or convert with Fiji.');
  const tail = await src.bytes(src.size - 40, 40);
  const sig = latin1(tail.subarray(0, 32));
  if (sig !== 'ND2 CHUNK MAP SIGNATURE 0000001!') throw new Error('ND2 chunk map not found (file may be truncated)');
  const mapPos = u64(new DataView(tail.buffer, tail.byteOffset + 32, 8), 0);
  const readChunk = async (off) => {
    const ch = await src.view(off, 16);
    if (ch.getUint32(0, true) !== MAGIC) throw new Error(`Bad ND2 chunk at ${off}`);
    const nameLen = ch.getUint32(4, true), dataLen = u64(ch, 8);
    return { dataOff: off + 16 + nameLen, dataLen };
  };
  const mapChunk = await readChunk(mapPos);
  const mapBytes = await src.bytes(mapChunk.dataOff, mapChunk.dataLen);
  const chunks = new Map();
  let p = 0;
  const mstr = latin1(mapBytes);
  while (p < mapBytes.length) {
    const bang = mstr.indexOf('!', p);
    if (bang < 0) break;
    const name = mstr.slice(p, bang + 1);
    if (name === 'ND2 CHUNK MAP SIGNATURE 0000001!') break;
    const dv = new DataView(mapBytes.buffer, mapBytes.byteOffset + bang + 1, 16);
    chunks.set(name, { off: u64(dv, 0), size: u64(dv, 8) });
    p = bang + 17;
  }
  const decodeChunk = async (name) => {
    const c = chunks.get(name);
    if (!c) return null;
    const { dataOff, dataLen } = await readChunk(c.off);
    const b = await src.bytes(dataOff, dataLen);
    if (b[0] === 0x3c) return decodeXMLVariant(new TextDecoder().decode(b));
    return decodeLite(new Uint8Array(b));
  };
  const v3 = chunks.has('ImageAttributesLV!');
  let attrs = await decodeChunk(v3 ? 'ImageAttributesLV!' : 'ImageAttributes!');
  attrs = attrs?.SLxImageAttributes || attrs;
  let meta = await decodeChunk(v3 ? 'ImageMetadataSeqLV|0!' : 'ImageMetadataSeq|0!');
  meta = meta?.SLxPictureMetadata || meta || {};
  let exp = await decodeChunk(v3 ? 'ImageMetadataLV!' : 'ImageMetadata!');
  exp = exp?.SLxExperiment || exp;

  const W = attrs.uiWidth, H = attrs.uiHeight, comps = attrs.uiComp || 1;
  const bpc = attrs.uiBpcInMemory || 16;
  const widthBytes = attrs.uiWidthBytes || W * comps * (bpc / 8);
  const compressed = attrs.eCompression === 0;
  if (attrs.eCompression === 1) throw new Error('This ND2 uses lossy (JPEG2000) compression, which is not supported. Export as OME-TIFF from NIS-Elements.');
  const dtype = bpc === 32 ? 'float32' : bpc > 8 ? 'uint16' : 'uint8';

  // experiment loops (outermost first)
  const loops = [];
  const walk = (e) => {
    if (!e || typeof e !== 'object') return;
    const type = e.eType ?? 0;
    let pars = e.uLoopPars || {};
    if (pars && typeof pars === 'object' && Object.keys(pars).length === 1 && /^i0+$/.test(Object.keys(pars)[0])) pars = Object.values(pars)[0];
    let count = pars.uiCount || 0;
    if (type === 2 && pars.Points) count = asList(pars.Points).length || count;
    if (type === 6) count = 0; // spectral loop: channels, not frames
    if (count > 0) loops.push({ type, count, zStep: pars.dZStep, pars });
    const next = e.ppNextLevelEx;
    if (next) for (const it of asList(next)) walk(it);
  };
  walk(exp);
  const typeName = { 1: 'T', 2: 'P', 4: 'Z', 8: 'T', 7: 'C' };
  const Z = loops.find((l) => l.type === 4);
  const zCount = Z?.count || 1;
  let zStep = Z ? Math.abs(Z.zStep || 0) : 0;
  if (Z && !zStep && Z.pars.dZHigh != null && Z.count > 1) zStep = Math.abs(Z.pars.dZHigh - Z.pars.dZLow) / (Z.count - 1);
  const P = loops.find((l) => l.type === 2);
  const pCount = P?.count || 1;
  const tCount = loops.filter((l) => l.type === 1 || l.type === 8).reduce((a, l) => a * l.count, 1);

  // channels
  const planes = meta.sPicturePlanes || {};
  const planeList = asList(planes.sPlaneNew || planes.sPlane);
  const nChannels = planes.uiCount || planeList.length || 1;
  const perChannel = comps / nChannels;
  const spectrumMax = (spec) => {
    const pts = asList(spec?.pPoint);
    let best = null;
    for (const pt of pts) if (!best || (pt.dTValue ?? 0) > (best.dTValue ?? 0)) best = pt;
    return best?.dWavelength || null;
  };
  const channels = [];
  planeList.forEach((pl, i) => {
    const probe = pl.pFluorescentProbe || {};
    const filters = asList(pl.pFilterPath?.m_pFilter);
    const f0 = filters[0] || {};
    const ex = spectrumMax(probe.m_ExcitationSpectrum) || spectrumMax(f0.m_ExcitationSpectrum);
    const em = spectrumMax(probe.m_EmissionSpectrum) || spectrumMax(f0.m_EmissionSpectrum);
    const col = pl.uiColor;
    for (let k = 0; k < perChannel; k++) {
      channels.push({
        index: channels.length,
        name: (pl.sDescription || `C${i + 1}`) + (perChannel > 1 ? ` ${'RGB'[k] || k}` : ''),
        dye: probe.m_sName || '',
        excitation: ex, emission: em,
        color: col != null ? '#' + [col & 255, (col >> 8) & 255, (col >> 16) & 255].map((x) => x.toString(16).padStart(2, '0')).join('') : null,
      });
    }
  });
  while (channels.length < comps) channels.push({ index: channels.length, name: `C${channels.length + 1}` });

  const series = [];
  for (let pi = 0; pi < pCount; pi++) {
    const s = emptySeries();
    s.name = pCount > 1 ? `Position ${pi + 1}` : src.name;
    s.sizeX = W; s.sizeY = H; s.sizeZ = zCount; s.sizeT = tCount; s.sizeC = comps;
    s.dtype = dtype; s.bits = attrs.uiBpcSignificant || null;
    const cal = meta.dCalibration;
    s.physical = { x: meta.bCalibrated !== false && cal ? cal : null, y: meta.bCalibrated !== false && cal ? cal : null, z: zCount > 1 && zStep ? zStep : null };
    s.channels = channels.map((c) => ({ ...c }));
    const na = meta.dObjectiveNA, mag = meta.dObjectiveMag;
    s.objective = { name: meta.wsObjectiveName || '', na: na > 0 ? na : null, magnification: mag > 0 ? mag : null, immersion: '' };
    s.hasHardwareChannelInfo = channels.some((c) => c.excitation || c.emission);
    s.metaSource = 'ND2 metadata';
    s._p = pi;
    series.push(s);
  }

  const seqIndex = (p, z, t) => {
    // C-order over loops (outermost first)
    let idx = 0;
    let tRem = t;
    const tLoops = loops.filter((l) => l.type === 1 || l.type === 8);
    const tCoords = new Map();
    for (let i = tLoops.length - 1; i >= 0; i--) { tCoords.set(tLoops[i], tRem % tLoops[i].count); tRem = Math.floor(tRem / tLoops[i].count); }
    for (const l of loops) {
      const c = l.type === 4 ? z : l.type === 2 ? p : (l.type === 1 || l.type === 8) ? tCoords.get(l) : 0;
      idx = idx * l.count + c;
    }
    return idx;
  };

  let frameCache = null;
  const readFrame = async (seq) => {
    if (frameCache && frameCache.seq === seq) return frameCache.data;
    const c = chunks.get(`ImageDataSeq|${seq}!`);
    let data;
    if (!c) data = new Uint8Array(H * widthBytes);
    else {
      const { dataOff, dataLen } = await readChunk(c.off);
      const raw = await src.bytes(dataOff + 8, dataLen - 8);
      data = compressed ? inflate(raw) : raw;
    }
    frameCache = { seq, data };
    return data;
  };
  const readPlane = async (si, c, z, t) => {
    const s = series[si];
    const seq = seqIndex(s._p, z, t);
    const data = await readFrame(seq);
    const bpp = bpc / 8;
    const out = arrayFor(dtype, W * H);
    const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
    for (let y = 0; y < H; y++) {
      const row = y * widthBytes;
      for (let x = 0; x < W; x++) {
        const o = row + (x * comps + c) * bpp;
        if (o + bpp > data.length) continue;
        out[y * W + x] = bpp === 1 ? data[o] : bpp === 2 ? dv.getUint16(o, true) : dv.getFloat32(o, true);
      }
    }
    return out;
  };
  return { format: 'Nikon ND2', series, readPlane };
}
