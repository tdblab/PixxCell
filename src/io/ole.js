// SPDX-License-Identifier: GPL-3.0-or-later
// Microsoft Compound File Binary (OLE2) reader: the container used by Olympus OIB, Zeiss ZVI and others.
// Streams are read on demand, so large files are not loaded into memory.
import { u64 } from './source.js';

const FREESECT = 0xffffffff, ENDOFCHAIN = 0xfffffffe;

export async function openOLE(src) {
  const h = await src.view(0, 512);
  if (h.getUint32(0, true) !== 0xe011cfd0 || h.getUint32(4, true) !== 0xe11ab1a1) throw new Error('Not an OLE compound file');
  const shift = h.getUint16(30, true), mshift = h.getUint16(32, true);
  const SS = 1 << shift, MSS = 1 << mshift;
  const nFat = h.getUint32(44, true), dirStart = h.getUint32(48, true);
  const cutoff = h.getUint32(56, true), miniFatStart = h.getUint32(60, true), nMiniFat = h.getUint32(64, true);
  let difatStart = h.getUint32(68, true); const nDifat = h.getUint32(72, true);
  const secOff = (s) => (s + 1) * SS;
  // sector numbers of the FAT itself
  const fatSecs = [];
  for (let i = 0; i < 109 && fatSecs.length < nFat; i++) { const s = h.getUint32(76 + 4 * i, true); if (s !== FREESECT) fatSecs.push(s); }
  for (let k = 0; k < nDifat && difatStart !== ENDOFCHAIN && difatStart !== FREESECT; k++) {
    const dv = await src.view(secOff(difatStart), SS);
    for (let i = 0; i < SS / 4 - 1 && fatSecs.length < nFat; i++) { const s = dv.getUint32(4 * i, true); if (s !== FREESECT) fatSecs.push(s); }
    difatStart = dv.getUint32(SS - 4, true);
  }
  const fat = new Uint32Array(fatSecs.length * SS / 4);
  for (let i = 0; i < fatSecs.length; i++) {
    const b = await src.bytes(secOff(fatSecs[i]), SS);
    fat.set(new Uint32Array(b.slice().buffer), i * SS / 4);
  }
  const chain = (start) => {
    const out = [];
    for (let s = start; s !== ENDOFCHAIN && s !== FREESECT && s < fat.length && out.length <= fat.length; s = fat[s]) out.push(s);
    return out;
  };
  // read len bytes at pos of a sector chain, merging runs of neighbouring sectors
  const readChain = async (sectors, size, pos, len, read) => {
    len = Math.max(0, Math.min(len, size - pos));
    const out = new Uint8Array(len);
    let o = 0;
    while (o < len) {
      const i = Math.floor((pos + o) / size.sec), within = (pos + o) % size.sec;
      let j = i; while (j + 1 < sectors.length && sectors[j + 1] === sectors[j] + 1 && (j + 1 - i) * size.sec - within < len - o) j++;
      const n = Math.min(len - o, (j - i + 1) * size.sec - within);
      out.set(await read(sectors[i], within, n), o);
      o += n;
    }
    return out;
  };
  const readBig = (s, within, n) => src.bytes(secOff(s) + within, n);
  const dirSecs = chain(dirStart);
  const dirBytes = await readChain(dirSecs, Object.assign(dirSecs.length * SS, { sec: SS }), 0, dirSecs.length * SS, readBig);
  const ddv = new DataView(dirBytes.buffer);
  const entries = [];
  for (let i = 0; i * 128 < dirBytes.length; i++) {
    const o = i * 128;
    const nameLen = ddv.getUint16(o + 64, true);
    let name = '';
    for (let k = 0; k + 2 < nameLen; k += 2) name += String.fromCharCode(ddv.getUint16(o + k, true));
    entries.push({ name, type: ddv.getUint8(o + 66), left: ddv.getUint32(o + 68, true), right: ddv.getUint32(o + 72, true),
      child: ddv.getUint32(o + 76, true), start: ddv.getUint32(o + 116, true), size: shift === 9 ? ddv.getUint32(o + 120, true) : u64(ddv, o + 120) });
  }
  const root = entries[0];
  // the mini stream (small streams live inside it, in 64-byte sectors)
  const miniSecs = chain(root.start);
  const miniFat = new Uint32Array(nMiniFat * SS / 4);
  if (nMiniFat) {
    const mf = chain(miniFatStart); const b = await readChain(mf, Object.assign(mf.length * SS, { sec: SS }), 0, mf.length * SS, readBig);
    miniFat.set(new Uint32Array(b.slice(0, miniFat.length * 4).buffer));
  }
  const miniChain = (start) => { const out = []; for (let s = start; s !== ENDOFCHAIN && s < miniFat.length && out.length <= miniFat.length; s = miniFat[s]) out.push(s); return out; };
  const miniSize = Object.assign(miniSecs.length * SS, { sec: SS });
  const readMini = async (ms, within, n) => readChain(miniSecs, miniSize, ms * MSS + within, n, readBig);
  // paths: walk the red-black trees of each storage
  const files = new Map();
  const walk = (idx, prefix, seen = new Set()) => {
    if (idx === FREESECT || idx >= entries.length || seen.has(idx)) return;
    seen.add(idx);
    const e = entries[idx];
    walk(e.left, prefix, seen); walk(e.right, prefix, seen);
    const p = prefix + e.name;
    if (e.type === 2) files.set(p, e);
    else if (e.type === 1) walk(e.child, p + '/', seen);
  };
  walk(root.child, '');
  const stream = (path) => {
    const e = files.get(path);
    if (!e) return null;
    const small = e.size < cutoff;
    const secs = small ? miniChain(e.start) : chain(e.start);
    const sz = Object.assign(e.size, { sec: small ? MSS : SS });
    const read = small ? readMini : readBig;
    const bytes = (pos, len) => readChain(secs, sz, Number(pos), Number(len), read);
    return { name: path.split('/').pop(), size: e.size, bytes,
      view: async (pos, len) => { const b = await bytes(pos, len); return new DataView(b.buffer); },
      ascii: async (pos, len) => { const b = await bytes(pos, len); let t = ''; for (let i = 0; i < b.length; i += 8192) t += String.fromCharCode.apply(null, b.subarray(i, i + 8192)); return t; } };
  };
  return { paths: [...files.keys()], stream };
}
