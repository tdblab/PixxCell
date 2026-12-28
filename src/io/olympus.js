// SPDX-License-Identifier: GPL-3.0-or-later
// Olympus FluoView OIB (one compound file) and OIF (a .oif file with a "<name>.oif.files" folder): FV1000, FV10i
// and FV1200 confocals. Each plane is a small TIFF named after its position, e.g. s_C002Z013T001.tif; the .oif
// settings file holds pixel sizes and channel dyes.
import { openOLE } from './ole.js';
import { openTiff } from './tiff.js';
import { companionIndex } from './companions.js';
import { emptySeries, arrayFor } from './model.js';

function decodeText(b) {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b.subarray(2));
  if (b.length > 1 && b[1] === 0 && b[0] !== 0) return new TextDecoder('utf-16le').decode(b);
  return new TextDecoder('utf-8').decode(b);
}

function parseINI(text) {
  const out = {}; let sec = out;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith(';')) continue;
    const m = /^\[(.*)\]$/.exec(line);
    if (m) { sec = out[m[1].trim()] = out[m[1].trim()] || {}; continue; }
    const i = line.indexOf('=');
    if (i > 0) sec[line.slice(0, i).trim()] = line.slice(i + 1).trim().replace(/^"(.*)"$/, '$1');
  }
  return out;
}

const UNIT = { nm: 1e-3, um: 1, 'µm': 1, mm: 1e3, m: 1e6 };

// files: Map of plane file name -> source (with bytes/view/size). settings: parsed .oif
async function buildReader(format, name, settings, files) {
  const planes = [];
  for (const [path, srcf] of files) {
    const base = path.split('/').pop();
    if (!/\.tiff?$/i.test(base)) continue;
    const idx = {};
    for (const m of base.replace(/\.tiff?$/i, '').matchAll(/([A-Za-z])(\d{3,})/g)) idx[m[1].toUpperCase()] = +m[2];
    if (!Object.keys(idx).length) continue;
    planes.push({ idx, src: srcf });
  }
  if (!planes.length) throw new Error('No image planes were found. For an .oif file, drop the whole folder (with its .oif.files folder).');
  const axisVals = (a) => [...new Set(planes.map((p) => p.idx[a] ?? 1))].sort((x, y) => x - y);
  const C = axisVals('C'), Z = axisVals('Z'), T = axisVals('T');
  // other axes (lambda L, rotation R ...) are shown as extra time points
  const extra = [...new Set(planes.flatMap((p) => Object.keys(p.idx)))].filter((a) => !'CZT'.includes(a));
  const key = (p) => extra.map((a) => p.idx[a] ?? 1).join(',');
  const extraKeys = [...new Set(planes.map(key))].sort();
  const lookup = new Map(planes.map((p) => [`${p.idx.C ?? 1}|${p.idx.Z ?? 1}|${p.idx.T ?? 1}|${key(p)}`, p]));
  const first = await openTiff(planes[0].src);
  const s0 = first.series[0];
  const s = emptySeries();
  s.name = name; s.dtype = s0.dtype;
  s.sizeX = s0.sizeX; s.sizeY = s0.sizeY; s.sizeC = C.length; s.sizeZ = Z.length; s.sizeT = T.length * extraKeys.length;
  const ref = settings['Reference Image Parameter'] || {};
  const k = UNIT[(ref.WidthUnit || 'um').toLowerCase()] ?? 1;
  const px = +ref.WidthConvertValue, py = +ref.HeightConvertValue;
  let dz = null;
  for (const [secName, sec] of Object.entries(settings)) {
    if (/^Axis \d+ Parameters Common$/.test(secName) && sec.AxisCode === 'Z') {
      const n = +sec.MaxSize, a = +sec.StartPosition, b = +sec.EndPosition;
      const u = UNIT[(sec.UnitName || sec.PixUnit || 'nm').toLowerCase()] ?? 1e-3;
      if (n > 1 && Number.isFinite(a) && Number.isFinite(b) && a !== b) dz = Math.abs(b - a) / (n - 1) * u;
    }
  }
  s.physical = { x: px > 0 ? px * k : null, y: py > 0 ? py * k : px > 0 ? px * k : null, z: Z.length > 1 ? dz : null };
  const bits = +ref.ValidBitCounts; if (bits > 0) s.bits = bits;
  s.channels = C.map((cv, i) => {
    const ch = settings[`Channel ${cv} Parameters`] || {};
    const em = +ch.EmissionWavelength, ex = +ch.ExcitationWavelength;
    return { index: i, name: ch.DyeName || ch.Name || '', dye: ch.DyeName || '', emission: em > 0 ? em : null, excitation: ex > 0 ? ex : null };
  });
  s.hasHardwareChannelInfo = s.channels.some((c) => c.emission || c.excitation);
  s.metaSource = 'Olympus OIF settings';
  const cache = new Map();
  const readPlane = async (si, c, z, t) => {
    const ek = extraKeys[t % extraKeys.length], tt = Math.floor(t / extraKeys.length);
    const p = lookup.get(`${C[c]}|${Z[z]}|${T[tt]}|${ek}`);
    if (!p) return arrayFor(s.dtype, s.sizeX * s.sizeY);
    let r = cache.get(p); if (!r) { r = await openTiff(p.src); cache.set(p, r); if (cache.size > 64) cache.delete(cache.keys().next().value); }
    return r.readPlane(0, 0, 0, 0);
  };
  return { format, series: [s], readPlane };
}

export async function openOIB(src) {
  const ole = await openOLE(src);
  const infoPath = ole.paths.find((p) => p.split('/').pop() === 'OibInfo.txt');
  if (!infoPath) throw new Error('This OIB file has no OibInfo.txt');
  const s = ole.stream(infoPath);
  const info = parseINI(decodeText(await s.bytes(0, s.size))).OibSaveInfo || {};
  const byStream = new Map(ole.paths.map((p) => [p.split('/').pop(), p]));
  const files = new Map();
  for (const [k, v] of Object.entries(info)) {
    if (!k.startsWith('Stream') || !byStream.has(k)) continue;
    const st = ole.stream(byStream.get(k)); st.name = v.split('/').pop();
    files.set(v, st);
  }
  const mainName = info[info.MainFileName];
  const main = files.get(mainName);
  const settings = main ? parseINI(decodeText(await main.bytes(0, main.size))) : {};
  return buildReader('Olympus OIB', (settings['File Info'] || {}).DataName || src.name, settings, files);
}

export async function openOIF(src) {
  const settings = parseINI(decodeText(await src.bytes(0, src.size)));
  const idx = companionIndex(src);
  const files = new Map();
  for (const x of idx.list) {
    if (x.src.path && x.src.path !== x.src.name && !x.rel.toLowerCase().includes('.oif.files/')) continue;
    files.set(x.rel, x.src);
  }
  return buildReader('Olympus OIF', src.name, settings, files);
}
