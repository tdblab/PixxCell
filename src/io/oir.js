// SPDX-License-Identifier: GPL-3.0-or-later
// Olympus FluoView .oir reader (FV3000 / FV4000 / FV1200 OIR).
// Block layout derived from OIRReader.java of Bio-Formats (https://github.com/ome/bioformats), which is
//   Copyright (C) 2005 - 2017 Open Microscopy Environment: Board of Regents of the University of Wisconsin-Madison,
//   Glencoe Software, Inc., University of Dundee
// and is released under the GNU General Public License, version 2 or (at your option) any later version.
// This file is a new JavaScript version written in 2026 for PixxCell, verified pixel-exact
// against Bio-Formats-converted OME-TIFFs.
import { latin1 } from './source.js';
import { parseXML, find, findAll, child, children, textOf, num } from './xml.js';
import { emptySeries, fromBytes } from './model.js';

const UID_SRC = '(?:[lzt]\\d{3}){1,4}_\\d+_\\d+_[0-9a-f\\-]{36}_\\d+';
const UID_FULL = new RegExp('^' + UID_SRC + '$');

function validBlockAt(bytes, p) {
  // bytes: Uint8Array chunk; p: position of block header in chunk
  if (p < 0 || p + 28 > bytes.length) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const cl = dv.getInt32(p, true), chk = dv.getInt32(p + 4, true), ul = dv.getInt32(p + 16, true);
  if (chk !== 3 || ul <= 0 || ul > 200 || cl !== ul + 12) return null;
  if (p + 28 + ul > bytes.length) return null;
  const uid = latin1(bytes.subarray(p + 20, p + 20 + ul));
  if (!UID_FULL.test(uid)) return null;
  const pb = dv.getInt32(p + 20 + ul, true);
  return { uid, header: 28 + ul, pixelBytes: pb };
}

function parseUID(uid) {
  const parts = uid.split('_');
  const prefix = parts[0];
  const get = (ch) => { const m = new RegExp(ch + '(\\d{3})').exec(prefix); return m ? +m[1] - 1 : 0; };
  return { l: get('l'), z: get('z'), t: get('t'), block: +parts[parts.length - 1], cid: parts[parts.length - 2] };
}

export async function openOIR(src) {
  const magic = await src.ascii(0, 16);
  if (magic !== 'OLYMPUSRAWFORMAT') throw new Error('Not an Olympus OIR file');
  const size = src.size;
  const blocks = new Map(); // uid -> {off, len}
  const xmls = { frame: null, image: null };
  const re = new RegExp(UID_SRC, 'g');
  const XML = '<?xml';
  let pos = 16;
  const CH = 1 << 22;

  while (pos < size - 16) {
    // fast path: consecutive pixel blocks
    const head = await src.bytes(pos, 256);
    const b = validBlockAt(head, 0);
    if (b && b.pixelBytes > 0) {
      if (!blocks.has(b.uid)) blocks.set(b.uid, { off: pos + b.header, len: b.pixelBytes });
      pos = pos + b.header + b.pixelBytes;
      continue;
    }
    // slow path: search within a chunk for the next xml doc or valid block
    const chunk = await src.bytes(pos, CH);
    const str = latin1(chunk);
    const xi = str.indexOf(XML);
    let found = -1;
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(str))) {
      if (xi >= 0 && m.index > xi) break;
      const p = m.index - 20;
      if (p < 0) continue;
      const vb = validBlockAt(chunk, p);
      if (vb && vb.pixelBytes > 0) { found = p; break; }
    }
    if (found >= 0) { pos += found; continue; }
    if (xi >= 4) {
      const dv = new DataView(chunk.buffer, chunk.byteOffset + xi - 4, 4);
      const L = dv.getInt32(0, true);
      const start = pos + xi;
      if (L > 0 && start + L <= size) {
        const peek = str.slice(xi, xi + 400);
        const root = /<([A-Za-z]+:[A-Za-z]+)/.exec(peek.slice(20))?.[1] || '';
        if (root.endsWith('frameProperties') && !xmls.frame) xmls.frame = await src.ascii(start, L);
        else if (root.endsWith('imageProperties') && !xmls.image) xmls.image = await src.ascii(start, L);
        pos = start + L;
      } else pos = start + 5;
      continue;
    }
    if (chunk.length < CH) break;
    pos += CH - 256;
  }
  if (!blocks.size) throw new Error('No pixel data found in this OIR file');

  // ---------- metadata ----------
  const s = emptySeries();
  s.name = src.name;
  let width = 0, height = 0, bytesPP = 2, bits = null;
  if (xmls.frame) {
    const doc = parseXML(xmls.frame);
    const def = find(doc, 'commonframe:imageDefinition');
    width = num(textOf(child(def, 'base:width'))) || 0;
    height = num(textOf(child(def, 'base:height'))) || 0;
    bytesPP = num(textOf(child(def, 'base:depth'))) || 2;
    bits = num(textOf(child(def, 'base:bitCounts')));
  }
  const chanMeta = [];
  let zStep = null;
  if (xmls.image) {
    const doc = parseXML(xmls.image);
    const info = find(doc, 'commonimage:imageInfo');
    if (!width) width = num(textOf(find(info, 'commonimage:width'))) || 0;
    if (!height) height = num(textOf(find(info, 'commonimage:height'))) || 0;
    // enabled imaging lasers -> wavelength
    const laserWl = {};
    for (const lz of findAll(doc, 'lsmimage:imagingMainLaser')) {
      const wl = num(textOf(child(lz, 'commonimage:wavelength')));
      if (wl) laserWl[lz.attrs.id] = wl;
    }
    for (const ch of findAll(info, 'commonphase:channel')) {
      const range = find(ch, 'fvCommonphase:wavelengthRange');
      const em0 = num(textOf(find(range || ch, 'opticalelement:startWavelength')));
      const em1 = num(textOf(find(range || ch, 'opticalelement:endWavelength')));
      const lid = textOf(child(ch, 'commonphase:laserDataId')) || '';
      let laser = laserWl[lid] ?? null;
      if (!laser) { const mm = /LD(\d{3})/.exec(lid); if (mm) laser = +mm[1]; }
      const len = child(ch, 'commonphase:length');
      chanMeta.push({
        id: ch.attrs.id, order: +(ch.attrs.order || chanMeta.length + 1),
        name: textOf(child(ch, 'commonphase:name')) || '',
        emissionRange: em0 && em1 ? [em0, em1] : null,
        emission: em0 && em1 ? (em0 + em1) / 2 : null,
        excitation: laser, laser,
        px: num(textOf(child(len, 'commonparam:x'))), py: num(textOf(child(len, 'commonparam:y'))),
        pz: num(textOf(child(len, 'commonparam:z'))),
        pinhole: num(textOf(find(ch, 'fvCommonphase:pinholeDiameter'))),
      });
    }
    // Z axis: only trust an enabled ZSTACK axis
    for (const ax of findAll(doc, 'commonparam:axis')) {
      if (!ax.children.length) continue;
      const nm = textOf(child(ax, 'commonparam:axis'));
      if (nm === 'ZSTACK' && ax.attrs.enable === 'true' && ax.attrs.paramEnable !== 'false') {
        const st = num(textOf(child(ax, 'commonparam:step')));
        if (st) { zStep = Math.abs(st); break; }
      }
    }
    // objective
    const conf = find(doc, 'commonimage:microscopeConfiguration');
    const lens = find(conf || doc, 'commonimage:objectiveLens');
    if (lens) {
      s.objective = {
        name: textOf(find(lens, 'opticalelement:name')) || textOf(find(lens, 'opticalelement:displayName')) || lens.attrs.id || '',
        magnification: num(textOf(find(lens, 'opticalelement:magnification'))),
        na: num(textOf(find(lens, 'opticalelement:naValue'))),
        immersion: textOf(find(lens, 'opticalelement:immersion')) || '',
        refraction: num(textOf(find(lens, 'opticalelement:refraction'))),
      };
    }
    s.acquired = textOf(find(doc, 'base:creationDateTime'));
    s.instrument = textOf(find(doc, 'base:systemName'));
  }

  // ---------- dimensions from blocks ----------
  const byPlane = new Map(); // key cid|z|t|l -> [{block, off, len}]
  let minZ = Infinity, maxZ = 0, minT = Infinity, maxT = 0, maxL = 0;
  const firstSeen = [];
  for (const [uid, b] of blocks) {
    const u = parseUID(uid);
    const key = `${u.cid}|${u.z}|${u.t}|${u.l}`;
    if (!byPlane.has(key)) byPlane.set(key, []);
    byPlane.get(key).push({ block: u.block, off: b.off, len: b.len });
    if (!firstSeen.includes(u.cid)) firstSeen.push(u.cid);
    minZ = Math.min(minZ, u.z); maxZ = Math.max(maxZ, u.z);
    minT = Math.min(minT, u.t); maxT = Math.max(maxT, u.t);
    maxL = Math.max(maxL, u.l);
  }
  for (const arr of byPlane.values()) arr.sort((a, b) => a.block - b.block);

  // channel list in acquisition order
  let chanIds = chanMeta.filter((c) => firstSeen.includes(c.id)).sort((a, b) => a.order - b.order).map((c) => c.id);
  for (const id of firstSeen) if (!chanIds.includes(id)) chanIds.push(id);
  const lambda = maxL > 0 ? maxL + 1 : 1;

  s.sizeX = width; s.sizeY = height;
  s.sizeZ = maxZ - minZ + 1; s.sizeT = maxT - minT + 1;
  s.sizeC = chanIds.length * lambda;
  s.dtype = bytesPP === 1 ? 'uint8' : bytesPP === 4 ? 'float32' : 'uint16';
  s.bits = bits;
  const cm0 = chanMeta.find((c) => c.id === chanIds[0]) || chanMeta[0] || {};
  s.physical = { x: cm0.px || null, y: cm0.py || cm0.px || null, z: s.sizeZ > 1 ? (zStep ?? cm0.pz ?? null) : null };
  s.channels = [];
  for (let k = 0; k < chanIds.length; k++) {
    const meta = chanMeta.find((c) => c.id === chanIds[k]) || {};
    for (let l = 0; l < lambda; l++) {
      s.channels.push({
        index: s.channels.length, id: chanIds[k], lambda: l,
        name: meta.name || `CH${k + 1}`,
        excitation: meta.excitation ?? null, laser: meta.laser ?? null,
        emission: meta.emission ?? null, emissionRange: meta.emissionRange ?? null,
        pinhole: meta.pinhole ?? null,
      });
    }
  }
  s.hasHardwareChannelInfo = s.channels.some((c) => c.excitation);
  s.metaSource = 'OIR metadata';

  const planeBytes = width * height * bytesPP;
  let spanCache = null;
  const readPlane = async (si, c, z, t) => {
    const ch = s.channels[c];
    const key = `${ch.id}|${z + minZ}|${t + minT}|${ch.lambda}`;
    const list = byPlane.get(key);
    const out = new Uint8Array(planeBytes);
    if (!list) return fromBytes(s.dtype, out);
    // Read the whole span of this plane (all channels' blocks for this z/t are interleaved nearby)
    let lo = Infinity, hi = 0;
    for (const b of list) { lo = Math.min(lo, b.off); hi = Math.max(hi, b.off + b.len); }
    let span;
    if (spanCache && spanCache.lo <= lo && spanCache.hi >= hi) span = spanCache;
    else if (hi - lo < Math.max(64 << 20, planeBytes * 8)) {
      // widen to cover all channels for this z,t so the next channel hits the cache
      let wlo = lo, whi = hi;
      for (const id of chanIds) {
        const l2 = byPlane.get(`${id}|${z + minZ}|${t + minT}|${ch.lambda}`);
        if (l2) for (const b of l2) { wlo = Math.min(wlo, b.off); whi = Math.max(whi, b.off + b.len); }
      }
      if (whi - wlo > 256 << 20) { wlo = lo; whi = hi; }
      span = { lo: wlo, hi: whi, bytes: await src._raw(wlo, whi - wlo) };
      spanCache = span;
    }
    let w = 0;
    for (const b of list) {
      const n = Math.min(b.len, planeBytes - w);
      if (n <= 0) break;
      if (span) out.set(span.bytes.subarray(b.off - span.lo, b.off - span.lo + n), w);
      else out.set(await src.bytes(b.off, n), w);
      w += n;
    }
    return fromBytes(s.dtype, out);
  };
  return { format: 'Olympus OIR', series: [s], readPlane };
}
