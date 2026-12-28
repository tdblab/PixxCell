// SPDX-License-Identifier: GPL-3.0-or-later
// Zeiss CZI reader (ZISRAW). Supports uncompressed, Zstd0/Zstd1 (incl. hi-lo packing), JPEG-XR, JPEG and LZW.
// Mosaics are stitched at pyramid level 0.
import { u64, latin1 } from './source.js';
import { zstd, lzw } from './codecs.js';
import { decodeJPEGXR, decodeWithBrowser } from './wasmcodecs.js';
import { parseXML, find, findAll, child, children, textOf, num } from './xml.js';
import { emptySeries, fromBytes, arrayFor } from './model.js';

const PIXEL = {
  0: ['uint8', 1], 1: ['uint16', 1], 2: ['float32', 1], 3: ['uint8', 3], 4: ['uint16', 3],
  8: ['float32', 3], 9: ['uint8', 4], 12: ['uint32', 1],
};

async function segHeader(src, off) {
  const b = await src.bytes(off, 32);
  const id = latin1(b.subarray(0, 16)).replace(/\0.*$/, '');
  const dv = new DataView(b.buffer, b.byteOffset, 32);
  return { id, alloc: u64(dv, 16), used: u64(dv, 24) };
}

function parseEntry(dv, o) {
  // DirectoryEntryDV starting at o (schema "DV")
  const e = {
    pixelType: dv.getInt32(o + 2, true),
    filePos: u64(dv, o + 6),
    compression: dv.getInt32(o + 18, true),
    pyramid: dv.getUint8(o + 22),
    dims: {},
  };
  const n = dv.getInt32(o + 28, true);
  let p = o + 32;
  for (let i = 0; i < n; i++) {
    const name = String.fromCharCode(dv.getUint8(p), dv.getUint8(p + 1), dv.getUint8(p + 2), dv.getUint8(p + 3)).replace(/\0/g, '');
    e.dims[name] = { start: dv.getInt32(p + 4, true), size: dv.getInt32(p + 8, true), stored: dv.getInt32(p + 16, true) };
    p += 20;
  }
  e.size = 32 + n * 20;
  return e;
}

export async function openCZI(src) {
  const fh = await segHeader(src, 0);
  if (fh.id !== 'ZISRAWFILE') throw new Error('Not a Zeiss CZI file');
  const hdr = await src.view(32, 80);
  const dirPos = u64(hdr, 4 + 4 + 4 + 4 + 16 + 16 + 4);
  const metaPos = u64(hdr, 60);
  // ---- directory ----
  const dh = await segHeader(src, dirPos);
  if (dh.id !== 'ZISRAWDIRECTORY') throw new Error('CZI directory segment not found');
  const dcount = (await src.view(dirPos + 32, 4)).getInt32(0, true);
  const dbytes = await src.bytes(dirPos + 32 + 128, dh.used - 128);
  const ddv = new DataView(dbytes.buffer, dbytes.byteOffset, dbytes.byteLength);
  const entries = [];
  let p = 0;
  for (let i = 0; i < dcount; i++) { const e = parseEntry(ddv, p); entries.push(e); p += e.size; }

  // ---- metadata ----
  let xml = '';
  if (metaPos) {
    const mh = await segHeader(src, metaPos);
    if (mh.id === 'ZISRAWMETADATA') {
      const xmlSize = (await src.view(metaPos + 32, 4)).getInt32(0, true);
      const raw = await src.bytes(metaPos + 32 + 256, xmlSize);
      xml = new TextDecoder('utf-8').decode(raw);
    }
  }
  const doc = xml ? parseXML(xml) : null;

  // level-0 entries only
  const lvl0 = entries.filter((e) => e.pyramid === 0 && (!e.dims.X || e.dims.X.size === e.dims.X.stored));
  if (!lvl0.length) throw new Error('CZI contains no full-resolution image data');
  const range = (k) => {
    let lo = Infinity, hi = -Infinity;
    for (const e of lvl0) { const d = e.dims[k]; if (!d) continue; lo = Math.min(lo, d.start); hi = Math.max(hi, d.start + d.size); }
    return lo === Infinity ? [0, 1] : [lo, hi];
  };
  const [s0, s1] = range('S');
  const [c0, c1] = range('C');
  const [z0, z1] = range('Z');
  const [t0, t1] = range('T');
  const pt = PIXEL[lvl0[0].pixelType];
  if (!pt) throw new Error(`CZI pixel type ${lvl0[0].pixelType} is not supported`);
  const [dtype, comps] = pt;

  // metadata pieces
  const scaling = {};
  for (const d of findAll(doc, 'Distance')) {
    const id = d.attrs.Id; const v = num(textOf(child(d, 'Value')));
    if (id && v) scaling[id] = v * 1e6; // meters -> µm
  }
  const chNodes = (() => {
    const dims = find(doc, 'Information') ? find(find(doc, 'Information'), 'Dimensions') : null;
    const ch = dims ? find(dims, 'Channels') : null;
    return ch ? children(ch, 'Channel') : [];
  })();
  const objNode = findAll(doc, 'Objective').find((o) => child(o, 'LensNA')) || null;
  const objective = objNode ? {
    name: objNode.attrs.Name || textOf(child(objNode, 'Manufacturer')) || '',
    na: num(textOf(child(objNode, 'LensNA'))),
    magnification: num(textOf(child(objNode, 'NominalMagnification'))),
    immersion: textOf(child(objNode, 'Immersion')) || '',
  } : null;

  const series = [];
  for (let si = s0; si < Math.max(s1, s0 + 1); si++) {
    const ents = lvl0.filter((e) => (e.dims.S ? e.dims.S.start : 0) === si || !e.dims.S);
    if (!ents.length) continue;
    let xlo = Infinity, ylo = Infinity, xhi = -Infinity, yhi = -Infinity;
    for (const e of ents) {
      xlo = Math.min(xlo, e.dims.X.start); ylo = Math.min(ylo, e.dims.Y.start);
      xhi = Math.max(xhi, e.dims.X.start + e.dims.X.size); yhi = Math.max(yhi, e.dims.Y.start + e.dims.Y.size);
    }
    const s = emptySeries();
    s.name = (s1 - s0 > 1 ? `Scene ${si + 1}` : src.name);
    s.sizeX = xhi - xlo; s.sizeY = yhi - ylo;
    s.sizeC = (c1 - c0) * comps; s.sizeZ = z1 - z0; s.sizeT = t1 - t0;
    s.dtype = dtype;
    s.physical = { x: scaling.X ?? null, y: scaling.Y ?? scaling.X ?? null, z: s.sizeZ > 1 ? scaling.Z ?? null : null };
    s.channels = [];
    for (let c = 0; c < c1 - c0; c++) {
      const n = chNodes[c];
      for (let k = 0; k < comps; k++) {
        s.channels.push({
          index: s.channels.length,
          name: (n?.attrs.Name || '') + (comps > 1 ? ` ${['B', 'G', 'R', 'A'][k]}` : ''),
          dye: textOf(child(n, 'Fluor')) || textOf(child(n, 'DyeName')) || '',
          excitation: num(textOf(child(n, 'ExcitationWavelength'))),
          emission: num(textOf(child(n, 'EmissionWavelength'))),
          color: (textOf(child(n, 'Color')) || '').replace(/^#FF/i, '#') || null,
        });
      }
    }
    s.objective = objective;
    s.hasHardwareChannelInfo = s.channels.some((c) => c.excitation || c.emission);
    s.metaSource = 'CZI metadata';
    s._ents = ents; s._x0 = xlo; s._y0 = ylo; s._comps = comps;
    series.push(s);
  }

  async function readSub(e) {
    const segOff = e.filePos;
    const head = await src.view(segOff + 32, 16);
    const metaSize = head.getInt32(0, true);
    const dataSize = u64(head, 8);
    const entryBytes = await src.view(segOff + 32 + 16, 32 + 20 * 40);
    const ent = parseEntry(entryBytes, 0);
    const hdrLen = Math.max(256, 16 + ent.size);
    const dataOff = segOff + 32 + hdrLen + metaSize;
    let data = await src.bytes(dataOff, dataSize);
    if (e.compression === 5) data = zstd(data);
    else if (e.compression === 6) {
      const hs = data[0];
      const hilo = hs >= 3 && data[1] === 1 && (data[2] & 1) === 1;
      let out = zstd(data.subarray(hs));
      if (hilo) {
        const n = out.length / 2;
        const un = new Uint8Array(out.length);
        for (let i = 0; i < n; i++) { un[2 * i] = out[i]; un[2 * i + 1] = out[n + i]; }
        out = un;
      }
      data = out;
    } else if (e.compression === 4) {                        // JPEG-XR (ZEN's default "compressed" setting)
      const r = await decodeJPEGXR(data, true);
      data = new Uint8Array(r.data.buffer, r.data.byteOffset, r.data.byteLength);
    } else if (e.compression === 1) {                        // JPEG (8-bit gray or BGR)
      const comps = PIXEL[e.pixelType]?.[1] || 1;
      const r = await decodeWithBrowser(data, 'image/jpeg');
      const n = r.width * r.height, out = new Uint8Array(n * comps);
      for (let i = 0; i < n; i++) for (let k = 0; k < comps; k++) out[i * comps + k] = r.rgba[i * 4 + (comps >= 3 && k < 3 ? 2 - k : 0)];
      data = out;
    } else if (e.compression === 2) {                        // LZW
      data = lzw(data, (e.dims.X?.stored || 0) * (e.dims.Y?.stored || 0) * 8);
    } else if (e.compression !== 0) {
      throw new Error(`CZI compression mode ${e.compression} is not supported`);
    }
    return data;
  }

  const readPlane = async (si, c, z, t) => {
    const s = series[si];
    const comps = s._comps;
    const cc = Math.floor(c / comps), k = c % comps;
    const out = arrayFor(s.dtype, s.sizeX * s.sizeY);
    const want = s._ents.filter((e) =>
      (e.dims.C ? e.dims.C.start - c0 : 0) === cc && (e.dims.Z ? e.dims.Z.start - z0 : 0) === z && (e.dims.T ? e.dims.T.start - t0 : 0) === t);
    // draw tiles in M order so later tiles overwrite
    want.sort((a, b) => (a.dims.M?.start ?? 0) - (b.dims.M?.start ?? 0));
    for (const e of want) {
      const bytes = await readSub(e);
      const w = e.dims.X.size, h = e.dims.Y.size;
      const tile = fromBytes(s.dtype, bytes, w * h * comps);
      const ox = e.dims.X.start - s._x0, oy = e.dims.Y.start - s._y0;
      for (let y = 0; y < h; y++) {
        const dy = oy + y; if (dy < 0 || dy >= s.sizeY) continue;
        for (let x = 0; x < w; x++) {
          const dx = ox + x; if (dx < 0 || dx >= s.sizeX) continue;
          out[dy * s.sizeX + dx] = tile[(y * w + x) * comps + k];
        }
      }
    }
    return out;
  };
  return { format: 'Zeiss CZI', series, readPlane };
}
