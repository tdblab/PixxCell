// SPDX-License-Identifier: GPL-3.0-or-later
// Gatan Digital Micrograph DM3 / DM4 (electron microscopy): a tree of tagged values; the image is the largest
// entry of ImageList, with its calibration (scale and units) beside it.
import { emptySeries, arrayFor, bytesPer } from './model.js';

const SIZE = { 2: 2, 3: 4, 4: 2, 5: 4, 6: 4, 7: 8, 8: 1, 9: 1, 10: 1, 11: 8, 12: 8 };
const DTYPE = { 1: 'int16', 2: 'float32', 6: 'uint8', 7: 'int32', 9: 'int8', 10: 'uint16', 11: 'uint32', 12: 'float64', 14: 'uint8', 23: 'rgba' };
const UM = { nm: 1e-3, 'µm': 1, um: 1, mm: 1e3, m: 1e6, 'å': 1e-4, a: 1e-4, pm: 1e-6 };

export async function openDM(src) {
  // the tag tree is small next to the image data; read it in growing windows
  let buf = await src.bytes(0, Math.min(src.size, 1 << 20));
  const ensure = async (p, n) => { if (p + n > buf.length && buf.length < src.size) buf = await src.bytes(0, Math.min(src.size, Math.max(buf.length * 2, p + n + (1 << 20)))); };
  const dv = () => new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const ver = dv().getUint32(0, false);
  if (ver !== 3 && ver !== 4) throw new Error('Not a Gatan DM3/DM4 file');
  const big = ver === 4;
  let p = big ? 16 : 12;
  const le = dv().getUint32(big ? 12 : 8, false) === 1;
  const uN = async () => { await ensure(p, 8); const v = big ? Number(dv().getBigUint64(p, false)) : dv().getUint32(p, false); p += big ? 8 : 4; return v; };
  const value = async (type) => {
    const n = SIZE[type]; await ensure(p, n); const d = dv();
    const v = type === 2 ? d.getInt16(p, le) : type === 3 ? d.getInt32(p, le) : type === 4 ? d.getUint16(p, le) : type === 5 ? d.getUint32(p, le)
      : type === 6 ? d.getFloat32(p, le) : type === 7 ? d.getFloat64(p, le) : type === 11 ? Number(d.getBigInt64(p, le)) : type === 12 ? Number(d.getBigUint64(p, le))
        : type === 10 ? d.getInt8(p) : d.getUint8(p);
    p += n; return v;
  };
  const group = async () => {
    await ensure(p, 2); p += 2;                  // sorted, open
    const n = await uN();
    const out = [];
    for (let i = 0; i < n; i++) {
      await ensure(p, 3);
      const kind = buf[p]; const ll = dv().getUint16(p + 1, false); p += 3;
      await ensure(p, ll); let label = ''; for (let k = 0; k < ll; k++) label += String.fromCharCode(buf[p + k]); p += ll;
      if (big) p += 8;                            // DM4: size of this tag
      if (kind === 20) out.push({ label, kids: await group() });
      else if (kind === 21) out.push({ label, ...(await data()) });
      else throw new Error('Corrupt DM tag tree');
    }
    return out;
  };
  const data = async () => {
    p += 4;                                       // "%%%%"
    const n = await uN(); const info = []; for (let i = 0; i < n; i++) info.push(await uN());
    const t = info[0];
    if (SIZE[t]) return { value: await value(t) };
    if (t === 18) { const len = info[1]; const s = await src.bytes(p, len * 2); p += len * 2; let str = ''; for (let i = 0; i + 1 < s.length; i += 2) str += String.fromCharCode(s[i] | (s[i + 1] << 8)); return { value: str }; }
    if (t === 15) { const nf = info[2]; const vals = []; for (let i = 0; i < nf; i++) vals.push(await value(info[4 + 2 * i])); return { value: vals }; }
    if (t === 20) {
      const et = info[1];
      if (et === 15) { const nf = info[3]; let sz = 0; for (let i = 0; i < nf; i++) sz += SIZE[info[5 + 2 * i]]; const len = info[4 + 2 * nf]; const off = p; p += sz * len; return { array: { off, len, et, size: sz * len } }; }
      const len = info[2], off = p; p += SIZE[et] * len;
      if (et === 4 && len < 512) { const s = await src.bytes(off, len * 2); let str = ''; for (let i = 0; i + 1 < s.length; i += 2) str += String.fromCharCode(s[i] | (s[i + 1] << 8)); return { array: { off, len, et, size: SIZE[et] * len }, value: str }; }
      return { array: { off, len, et, size: SIZE[et] * len } };
    }
    throw new Error(`DM data type ${t} is not supported`);
  };
  const root = await group();
  const get = (node, label) => node?.find((x) => x.label === label);
  const imgs = get(root, 'ImageList')?.kids || [];
  let best = null;
  for (const im of imgs) {
    const d = get(im.kids, 'ImageData')?.kids; if (!d) continue;
    const arr = get(d, 'Data')?.array; if (!arr) continue;
    if (!best || arr.size > best.arr.size) best = { im, d, arr };
  }
  if (!best) throw new Error('No image found in this DM file');
  const dims = (get(best.d, 'Dimensions')?.kids || []).map((x) => x.value);
  const dtc = get(best.d, 'DataType')?.value;
  const dtype = DTYPE[dtc];
  if (!dtype) throw new Error(`DM image data type ${dtc} is not supported (complex data)`);
  const rgb = dtype === 'rgba';
  const s = emptySeries();
  s.name = (get(best.im.kids, 'Name')?.value) || src.name;
  s.dtype = rgb ? 'uint8' : dtype;
  s.sizeX = dims[0] || 1; s.sizeY = dims[1] || 1; s.sizeZ = dims[2] || 1; s.sizeC = rgb ? 3 : 1;
  const cal = (get(get(best.d, 'Calibrations')?.kids, 'Dimension')?.kids || []).map((x) => ({ scale: get(x.kids, 'Scale')?.value, unit: (get(x.kids, 'Units')?.value || '').toLowerCase() }));
  const um = (c) => (c && c.scale > 0 && UM[c.unit] != null ? +(c.scale * UM[c.unit]).toPrecision(6) : null);   // 32-bit floats
  s.physical = { x: um(cal[0]), y: um(cal[1]), z: s.sizeZ > 1 ? um(cal[2]) : null };
  s.channels = Array.from({ length: s.sizeC }, (_, i) => ({ index: i, name: rgb ? 'RGB'[i] : '' }));
  s.metaSource = 'Digital Micrograph tags';
  const bps = rgb ? 4 : bytesPer(dtype);
  return {
    format: big ? 'Gatan DM4' : 'Gatan DM3', series: [s],
    async readPlane(si, c, z) {
      const n = s.sizeX * s.sizeY;
      const raw = (await src.bytes(best.arr.off + z * n * bps, n * bps)).slice();
      if (rgb) { const out = new Uint8Array(n); for (let i = 0; i < n; i++) out[i] = raw[i * 4 + c]; return out; }
      if (!le && bps > 1) for (let i = 0; i < raw.length; i += bps) for (let a = 0, b = bps - 1; a < b; a++, b--) { const t = raw[i + a]; raw[i + a] = raw[i + b]; raw[i + b] = t; }
      return arrayFor(dtype, raw.buffer);
    },
  };
}
