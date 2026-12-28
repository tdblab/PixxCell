// SPDX-License-Identifier: GPL-3.0-or-later
// Minimal HDF5 reader: enough of the format to read Imaris (.ims) files and other plain HDF5 image files.
// Supports superblock versions 0-3, object header versions 1 and 2, old-style (symbol table) and new-style
// (compact or dense) groups and attributes, contiguous / compact / chunked datasets (B-tree v1, single chunk,
// implicit and fixed-array chunk indexes), and the deflate, shuffle and Fletcher-32 filters.
import { inflate } from './codecs.js';

const UNDEF = -1;
const td = new TextDecoder('utf-8');

class Buf {
  constructor(bytes, pos = 0, O = 8, L = 8) { this.b = bytes; this.dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); this.p = pos; this.O = O; this.L = L; }
  u8() { return this.dv.getUint8(this.p++); }
  u16() { const v = this.dv.getUint16(this.p, true); this.p += 2; return v; }
  u32() { const v = this.dv.getUint32(this.p, true); this.p += 4; return v; }
  uN(n) { // little-endian unsigned of n bytes (up to 8; exact up to 2^53)
    let v = 0, allFF = true;
    for (let i = 0; i < n; i++) { const c = this.dv.getUint8(this.p + i); if (c !== 0xff) allFF = false; v += c * 2 ** (8 * i); }
    this.p += n;
    return allFF && n > 0 ? UNDEF : v;
  }
  off() { return this.uN(this.O); }
  len() { return this.uN(this.L); }
  bytes(n) { const s = this.b.subarray(this.p, this.p + n); this.p += n; return s; }
  skip(n) { this.p += n; }
  str(n) { const s = this.bytes(n); let e = s.indexOf(0); if (e < 0) e = s.length; return td.decode(s.subarray(0, e)); }
  sig() { return String.fromCharCode(this.u8(), this.u8(), this.u8(), this.u8()); }
}

const bitLen = (n) => (n <= 0 ? 0 : Math.floor(Math.log2(n)) + 1);
const byteLen = (n) => Math.max(1, Math.ceil(bitLen(n) / 8));

export async function openHDF5(src) {
  const f = new H5File(src);
  await f.init();
  return f;
}

export class H5File {
  constructor(src) { this.src = src; this.objects = new Map(); }

  async read(addr, n) { return this.src.bytes(this.base + addr, n); }
  async buf(addr, n) { return new Buf(await this.read(addr, n), 0, this.O, this.L); }

  async init() {
    let sb = -1;
    for (const at of [0, 512, 1024, 2048, 4096, 8192, 16384, 32768, 65536]) {
      if (at + 8 > this.src.size) break;
      const h = await this.src.bytes(at, 8);
      if (h[0] === 0x89 && h[1] === 0x48 && h[2] === 0x44 && h[3] === 0x46 && h[4] === 0x0d && h[5] === 0x0a && h[6] === 0x1a && h[7] === 0x0a) { sb = at; break; }
    }
    if (sb < 0) throw new Error('Not an HDF5 file');
    const raw = await this.src.bytes(sb, 256);
    const b = new Buf(raw, 8);
    const ver = b.u8();
    this.base = sb;
    if (ver <= 1) {
      b.skip(3); // free-space, root symtab, reserved
      b.skip(1); // shared header version
      this.O = b.u8(); this.L = b.u8(); b.O = this.O; b.L = this.L;
      b.skip(1); b.skip(2); b.skip(2); b.skip(4);
      if (ver === 1) b.skip(4);
      const baseAddr = b.off(); this.base = baseAddr === UNDEF ? sb : baseAddr;
      b.off(); b.off(); b.off(); // free space, EOF, driver
      // root group symbol table entry
      b.off(); // link name offset
      this.root = b.off();
    } else {
      this.O = b.u8(); this.L = b.u8(); b.O = this.O; b.L = this.L;
      b.skip(1); // flags
      const baseAddr = b.off(); this.base = baseAddr === UNDEF ? sb : baseAddr;
      b.off(); b.off(); // superblock extension, EOF
      this.root = b.off();
    }
  }

  // ---- object headers
  async header(addr) {
    if (this.objects.has(addr)) return this.objects.get(addr);
    const msgs = [];
    const head = await this.read(addr, 16);
    if (head[0] === 0x4f && head[1] === 0x48 && head[2] === 0x44 && head[3] === 0x52) await this._headerV2(addr, msgs);
    else await this._headerV1(addr, msgs);
    const obj = { addr, msgs };
    this.objects.set(addr, obj);
    return obj;
  }

  async _headerV1(addr, msgs) {
    const h = await this.buf(addr, 16);
    const ver = h.u8(); if (ver !== 1) throw new Error(`Unsupported HDF5 object header version ${ver}`);
    h.skip(1); const nmsg = h.u16(); h.u32(); const size = h.u32();
    const blocks = [[addr + 16, size]];
    let count = 0;
    while (blocks.length && count < nmsg) {
      const [a, n] = blocks.shift();
      const b = await this.buf(a, n);
      while (b.p + 8 <= n && count < nmsg) {
        const type = b.u16(), sz = b.u16(), flags = b.u8(); b.skip(3);
        const data = b.bytes(sz);
        count++;
        if (type === 0x10) { const c = new Buf(data, 0, this.O, this.L); blocks.push([c.off(), c.len()]); }
        else msgs.push({ type, flags, data });
      }
    }
  }

  async _headerV2(addr, msgs) {
    const pre = await this.buf(addr, 32);
    pre.skip(4); const ver = pre.u8(); if (ver !== 2) throw new Error(`Unsupported HDF5 object header version ${ver}`);
    const flags = pre.u8();
    if (flags & 0x20) pre.skip(16);
    if (flags & 0x10) pre.skip(4);
    const sizeBytes = 1 << (flags & 3);
    const size = pre.uN(sizeBytes);
    const order = (flags & 0x04) !== 0;
    const blocks = [[addr + pre.p, size, false]];
    while (blocks.length) {
      const [a, n, isCont] = blocks.shift();
      const b = await this.buf(a, n);
      if (isCont) b.skip(4); // OCHK
      const end = isCont ? n - 4 : n;
      const hdr = order ? 6 : 4;
      while (b.p + hdr <= end) {
        const type = b.u8(), sz = b.u16(), mf = b.u8();
        if (order) b.skip(2);
        if (b.p + sz > end) break;
        const data = b.bytes(sz);
        if (type === 0x10) { const c = new Buf(data, 0, this.O, this.L); blocks.push([c.off(), c.len(), true]); }
        else if (type !== 0) msgs.push({ type, flags: mf, data });
      }
    }
  }

  async message(obj, type) {
    const m = obj.msgs.find((x) => x.type === type);
    if (!m) return null;
    if (m.flags & 0x02) { // shared message: stored in another object header
      const b = new Buf(m.data, 0, this.O, this.L);
      const ver = b.u8(); const kind = b.u8();
      if (ver === 1) b.skip(6);
      if (ver >= 3 && kind !== 2) throw new Error('Shared messages in the shared-message heap are not supported');
      const target = await this.header(b.off());
      return this.message(target, type);
    }
    return m.data;
  }

  // ---- groups
  async children(addr) {
    const obj = await this.header(addr);
    if (obj.children) return obj.children;
    const out = new Map();
    const stab = obj.msgs.find((m) => m.type === 0x11);
    if (stab) {
      const b = new Buf(stab.data, 0, this.O, this.L);
      const tree = b.off(), heap = b.off();
      const hb = await this.buf(heap, 32 + 2 * this.L + this.O);
      if (hb.sig() !== 'HEAP') throw new Error('Corrupt HDF5 local heap');
      hb.skip(4); const dataSize = hb.len(); hb.len(); const dataAddr = hb.off();
      const heapData = await this.read(dataAddr, dataSize);
      const name = (o) => { let e = o; while (e < heapData.length && heapData[e]) e++; return td.decode(heapData.subarray(o, e)); };
      await this._groupTree(tree, out, name);
    }
    for (const m of obj.msgs) if (m.type === 0x06) { const l = this._link(m.data); if (l) out.set(l.name, l.addr); }
    const linfo = obj.msgs.find((m) => m.type === 0x02);
    if (linfo) {
      const b = new Buf(linfo.data, 0, this.O, this.L);
      b.u8(); const fl = b.u8(); if (fl & 1) b.skip(8);
      const heap = b.off(), nameTree = b.off();
      if (heap !== UNDEF && nameTree !== UNDEF) {
        const fh = await this._fractalHeap(heap);
        for (const rec of await this._btree2(nameTree)) {
          const l = this._link(await this._heapObject(fh, rec.subarray(4)));
          if (l) out.set(l.name, l.addr);
        }
      }
    }
    obj.children = out;
    return out;
  }

  async _groupTree(addr, out, name) {
    const b = await this.buf(addr, 24 + 2 * this.O);
    if (b.sig() !== 'TREE') throw new Error('Corrupt HDF5 group B-tree');
    b.u8(); const level = b.u8(); const n = b.u16();
    const nodeSize = 8 + 2 * this.O + (2 * n + 1) * this.L + n * this.O;
    const nb = await this.buf(addr, nodeSize);
    nb.skip(8 + 2 * this.O);
    const kids = [];
    for (let i = 0; i < n; i++) { nb.len(); kids.push(nb.off()); }
    for (const k of kids) {
      if (level > 0) await this._groupTree(k, out, name);
      else {
        const sb = await this.buf(k, 8);
        if (sb.sig() !== 'SNOD') throw new Error('Corrupt HDF5 symbol node');
        sb.skip(2); const ns = sb.u16();
        const eb = await this.buf(k + 8, ns * (2 * this.O + 24));
        for (let i = 0; i < ns; i++) {
          const nameOff = eb.uN(this.O); const oh = eb.off(); eb.skip(24);
          out.set(name(nameOff), oh);
        }
      }
    }
  }

  _link(data) {
    const b = new Buf(data, 0, this.O, this.L);
    b.u8(); const fl = b.u8();
    let type = 0;
    if (fl & 0x08) type = b.u8();
    if (fl & 0x04) b.skip(8);
    if (fl & 0x10) b.skip(1);
    const nlen = b.uN(1 << (fl & 3));
    const name = td.decode(b.bytes(nlen));
    if (type !== 0) return null; // soft / external links are not followed
    return { name, addr: b.off() };
  }

  async resolve(path) {
    let addr = this.root;
    for (const part of path.split('/').filter(Boolean)) {
      const kids = await this.children(addr);
      if (!kids.has(part)) return null;
      addr = kids.get(part);
    }
    return addr;
  }

  async list(path) { const a = await this.resolve(path); return a == null ? [] : [...(await this.children(a)).keys()]; }

  // ---- attributes
  async attrs(addr) {
    const obj = await this.header(addr);
    if (obj.attrs) return obj.attrs;
    const out = {};
    for (const m of obj.msgs) if (m.type === 0x0c) { const a = await this._attr(m.data); if (a) out[a.name] = a.value; }
    const ainfo = obj.msgs.find((m) => m.type === 0x15);
    if (ainfo) {
      const b = new Buf(ainfo.data, 0, this.O, this.L);
      b.u8(); const fl = b.u8(); if (fl & 1) b.skip(2);
      const heap = b.off(), nameTree = b.off();
      if (heap !== UNDEF && nameTree !== UNDEF) {
        const fh = await this._fractalHeap(heap);
        for (const rec of await this._btree2(nameTree)) {
          const a = await this._attr(await this._heapObject(fh, rec.subarray(0, 8)));
          if (a) out[a.name] = a.value;
        }
      }
    }
    obj.attrs = out;
    return out;
  }

  async _attr(data) {
    const b = new Buf(data, 0, this.O, this.L);
    const ver = b.u8();
    if (ver === 1) b.skip(1); else b.u8();
    const nlen = b.u16(), tlen = b.u16(), slen = b.u16();
    if (ver === 3) b.skip(1);
    const pad = (n) => (ver === 1 ? Math.ceil(n / 8) * 8 : n);
    const name = b.str(nlen); b.skip(pad(nlen) - nlen);
    const dt = parseDatatype(data.subarray(b.p, b.p + tlen)); b.skip(pad(tlen));
    const ds = parseDataspace(data.subarray(b.p, b.p + slen), this.L); b.skip(pad(slen));
    const n = ds.dims.reduce((a, d) => a * d, 1);
    if (ds.null) return { name, value: null };
    return { name, value: await this._decodeValues(dt, data.subarray(b.p), n) };
  }

  async _decodeValues(dt, raw, n) {
    if (dt.cls === 3) { // fixed-length strings: Imaris stores text as arrays of single characters
      const s = raw.subarray(0, n * dt.size); let e = s.indexOf(0);
      if (dt.size > 1 && n > 1) { const parts = []; for (let i = 0; i < n; i++) parts.push(new Buf(s, i * dt.size).str(dt.size)); return parts; }
      if (e < 0) e = s.length; return td.decode(s.subarray(0, e));
    }
    if (dt.cls === 9) { // variable-length (strings) stored in the global heap
      const b = new Buf(raw, 0, this.O, this.L); const parts = [];
      for (let i = 0; i < n; i++) { const len = b.u32(); const coll = b.off(); const idx = b.u32(); parts.push(len ? await this._globalHeap(coll, idx, len) : ''); }
      return n === 1 ? parts[0] : parts;
    }
    if (dt.cls === 0 || dt.cls === 1) {
      const arr = decodeNumbers(dt, raw, n);
      return n === 1 ? arr[0] : Array.from(arr);
    }
    return null;
  }

  async _globalHeap(coll, idx, len) {
    const h = await this.buf(coll, 16);
    if (h.sig() !== 'GCOL') return '';
    h.skip(4); const size = h.len();
    const b = await this.buf(coll, size);
    b.skip(8 + this.L);
    while (b.p + 8 + this.L <= size) {
      const i = b.u16(); b.skip(6); const sz = b.len();
      if (i === 0) break;
      if (i === idx) return td.decode(b.bytes(Math.min(sz, len)));
      b.skip(Math.ceil(sz / 8) * 8);
    }
    return '';
  }

  // ---- fractal heap (dense groups and attributes)
  async _fractalHeap(addr) {
    const b = await this.buf(addr, 256);
    if (b.sig() !== 'FRHP') throw new Error('Corrupt HDF5 fractal heap');
    b.u8(); const idLen = b.u16(); const filterLen = b.u16(); const flags = b.u8();
    const maxManaged = b.u32(); b.len(); b.off(); b.len(); b.off(); b.len(); b.len(); b.len(); b.len(); b.len(); b.len(); b.len(); b.len();
    const width = b.u16(); const startSize = b.len(); const maxDirect = b.len(); const maxHeapBits = b.u16();
    b.u16(); const rootAddr = b.off(); const rootRows = b.u16();
    if (filterLen > 0) throw new Error('Filtered fractal heaps are not supported');
    return { idLen, flags, maxManaged, width, startSize, maxDirect, maxHeapBits, rootAddr, rootRows,
             offBytes: Math.ceil(maxHeapBits / 8),
             // as libhdf5: the smaller of the direct-block offset size and the encoded size of the largest managed object
             lenBytes: Math.min(Math.ceil(Math.log2(maxDirect) / 8), Math.floor(Math.floor(Math.log2(maxManaged)) / 8) + 1) };
  }

  async _heapObject(fh, id) {
    const b = new Buf(id, 0, this.O, this.L);
    const first = b.u8(); const kind = (first >> 4) & 3;
    if (kind === 2) { const n = (first & 0x0f) + 1; return id.subarray(1, 1 + n); } // tiny object, stored in the ID
    if (kind !== 0) throw new Error('Huge objects in HDF5 fractal heaps are not supported');
    const off = b.uN(fh.offBytes), len = b.uN(fh.lenBytes);
    const blockAddr = await this._heapBlockFor(fh, off);
    return this.read(blockAddr.addr + (off - blockAddr.blockOff), len);
  }

  async _heapBlockFor(fh, off) {
    if (fh.rootRows === 0) return { addr: fh.rootAddr, blockOff: 0 };
    // root indirect block: rows of direct blocks (nested indirect blocks are not supported)
    const rowSize = (r) => (r < 2 ? fh.startSize : fh.startSize * 2 ** (r - 1));
    const maxDirectRows = Math.log2(fh.maxDirect) - Math.log2(fh.startSize) + 2;
    const nDirect = Math.min(fh.rootRows, maxDirectRows) * fh.width;
    const b = await this.buf(fh.rootAddr, 5 + this.O + fh.offBytes + nDirect * this.O);
    if (b.sig() !== 'FHIB') throw new Error('Corrupt HDF5 fractal heap indirect block');
    b.skip(1 + this.O + fh.offBytes);
    let start = 0;
    for (let k = 0; k < nDirect; k++) {
      const r = Math.floor(k / fh.width), sz = rowSize(r);
      const a = b.off();
      if (off >= start && off < start + sz) { if (a === UNDEF) break; return { addr: a, blockOff: start }; }
      start += sz;
    }
    throw new Error('HDF5 fractal heap object not found (nested indirect blocks are not supported)');
  }

  // ---- version 2 B-tree: all records, in order
  async _btree2(addr) {
    const h = await this.buf(addr, 64);
    if (h.sig() !== 'BTHD') throw new Error('Corrupt HDF5 v2 B-tree');
    h.u8(); h.u8(); const nodeSize = h.u32(); const recSize = h.u16(); const depth = h.u16(); h.u8(); h.u8();
    const rootAddr = h.off(); const rootN = h.u16();
    // sizes of the child-pointer fields, as libhdf5 computes them
    const maxRec = [], maxTotal = [], ptrSize = [];
    maxRec[0] = Math.floor((nodeSize - 10) / recSize); maxTotal[0] = maxRec[0];
    for (let d = 1; d <= depth; d++) {
      ptrSize[d] = this.O + byteLen(maxRec[d - 1]) + (d > 1 ? byteLen(maxTotal[d - 1]) : 0);
      maxRec[d] = Math.floor((nodeSize - 10 - ptrSize[d]) / (recSize + ptrSize[d]));
      maxTotal[d] = (maxRec[d] + 1) * maxTotal[d - 1] + maxRec[d];
    }
    const out = [];
    const walk = async (a, n, d) => {
      if (a === UNDEF || n === 0 && d === 0) return;
      const b = await this.buf(a, nodeSize);
      b.skip(6);
      const recs = []; for (let i = 0; i < n; i++) recs.push(b.bytes(recSize));
      if (d === 0) { out.push(...recs); return; }
      const kids = [];
      for (let i = 0; i <= n; i++) {
        const ca = b.off(); const cn = b.uN(byteLen(maxRec[d - 1]));
        if (d > 1) b.uN(byteLen(maxTotal[d - 1]));
        kids.push([ca, cn]);
      }
      for (let i = 0; i <= n; i++) { await walk(kids[i][0], kids[i][1], d - 1); if (i < n) out.push(recs[i]); }
    };
    await walk(rootAddr, rootN, depth);
    return out;
  }

  // ---- datasets
  async dataset(path) {
    const addr = await this.resolve(path);
    if (addr == null) return null;
    const obj = await this.header(addr);
    if (obj.dataset) return obj.dataset;
    const ds = parseDataspace(await this.message(obj, 0x01), this.L);
    const dt = parseDatatype(await this.message(obj, 0x03));
    const lay = await this.message(obj, 0x08);
    const fil = await this.message(obj, 0x0b);
    const d = { addr, shape: ds.dims, dt, filters: fil ? parseFilters(fil) : [], layout: this._layout(lay, ds.dims.length) };
    if (d.layout.kind === 'chunked') d.chunkIndex = await this._chunkIndex(d);
    obj.dataset = d;
    return d;
  }

  _layout(data, rank) {
    const b = new Buf(data, 0, this.O, this.L);
    const ver = b.u8();
    if (ver < 3) throw new Error(`HDF5 layout message version ${ver} is not supported`);
    const cls = b.u8();
    if (cls === 0) { const n = b.u16(); return { kind: 'compact', data: b.bytes(n) }; }
    if (cls === 1) return { kind: 'contiguous', addr: b.off(), size: b.len() };
    if (cls !== 2) throw new Error('Virtual HDF5 datasets are not supported');
    if (ver === 3) {
      const nd = b.u8(); const addr = b.off(); const dims = []; for (let i = 0; i < nd; i++) dims.push(b.u32());
      return { kind: 'chunked', index: 'btree1', addr, chunk: dims.slice(0, rank) };
    }
    const flags = b.u8(); const nd = b.u8(); const enc = b.u8(); const dims = []; for (let i = 0; i < nd; i++) dims.push(b.uN(enc));
    const type = b.u8();
    const L = { kind: 'chunked', chunk: dims.slice(0, rank) };
    if (type === 1) { L.index = 'single'; if (flags & 2) { L.filteredSize = b.len(); L.filterMask = b.u32(); } L.addr = b.off(); }
    else if (type === 2) { L.index = 'implicit'; L.addr = b.off(); }
    else if (type === 3) { L.index = 'farray'; b.u8(); L.addr = b.off(); }
    else throw new Error(`HDF5 chunk index type ${type} is not supported (extensible array or v2 B-tree)`);
    return L;
  }

  async _chunkIndex(d) {
    const L = d.layout, rank = d.shape.length;
    const grid = d.shape.map((n, i) => Math.ceil(n / L.chunk[i]));
    const elemBytes = d.dt.size;
    const chunkBytes = L.chunk.reduce((a, c) => a * c, elemBytes);
    const map = new Map();
    const key = (offs) => offs.join(',');
    const linear = (i) => { const o = new Array(rank); for (let k = rank - 1; k >= 0; k--) { o[k] = (i % grid[k]) * L.chunk[k]; i = Math.floor(i / grid[k]); } return o; };
    const nChunks = grid.reduce((a, g) => a * g, 1);
    if (L.index === 'btree1') {
      const walk = async (addr) => {
        if (addr === UNDEF) return;
        const h = await this.buf(addr, 8);
        if (h.sig() !== 'TREE') throw new Error('Corrupt HDF5 chunk B-tree');
        h.u8(); const level = h.u8(); const n = h.u16();
        const keySize = 8 + 8 * (rank + 1);
        const b = await this.buf(addr + 8 + 2 * this.O, n * (keySize + this.O) + keySize);
        const kids = [];
        for (let i = 0; i < n; i++) {
          const size = b.u32(), mask = b.u32(); const offs = []; for (let k = 0; k <= rank; k++) offs.push(b.uN(8));
          const child = b.off();
          kids.push(child);
          if (level === 0) map.set(key(offs.slice(0, rank)), { addr: child, size, mask });
        }
        if (level > 0) for (const k of kids) await walk(k);
      };
      await walk(L.addr);
    } else if (L.index === 'single') {
      map.set(key(new Array(rank).fill(0)), { addr: L.addr, size: L.filteredSize ?? chunkBytes, mask: L.filterMask ?? 0 });
    } else if (L.index === 'implicit') {
      for (let i = 0; i < nChunks; i++) map.set(key(linear(i)), { addr: L.addr + i * chunkBytes, size: chunkBytes, mask: 0 });
    } else if (L.index === 'farray') {
      const h = await this.buf(L.addr, 64);
      if (h.sig() !== 'FAHD') throw new Error('Corrupt HDF5 fixed array');
      h.u8(); const client = h.u8(); const entrySize = h.u8(); const pageBits = h.u8(); const nEnt = h.len(); const dblk = h.off();
      const pageN = 2 ** pageBits;
      const paged = nEnt > pageN;
      const nPages = paged ? Math.ceil(nEnt / pageN) : 0;
      const prefix = 4 + 1 + 1 + this.O + (paged ? Math.ceil(nPages / 8) : 0);
      const readEntries = async (addr, count, startIdx) => {
        const b = await this.buf(addr, count * entrySize);
        for (let i = 0; i < count; i++) {
          const a = b.off();
          let size = chunkBytes, mask = 0;
          if (client === 1) { size = b.uN(entrySize - this.O - 4); mask = b.u32(); }
          if (a !== UNDEF) map.set(key(linear(startIdx + i)), { addr: a, size, mask });
        }
      };
      if (!paged) await readEntries(dblk + prefix, nEnt, 0);
      else {
        let pa = dblk + prefix + 4; // after the data block checksum
        for (let p = 0; p < nPages; p++) {
          const cnt = Math.min(pageN, nEnt - p * pageN);
          await readEntries(pa, cnt, p * pageN);
          pa += cnt * entrySize + 4;
        }
      }
    }
    return { map, grid, chunkBytes, key };
  }

  async chunk(d, offs) {
    const e = d.chunkIndex.map.get(d.chunkIndex.key(offs));
    const n = d.chunkIndex.chunkBytes / d.dt.size;
    if (!e) return null; // never written: fill value (0)
    let raw = await this.read(e.addr, e.size);
    for (let i = d.filters.length - 1; i >= 0; i--) {
      if (e.mask & (1 << i)) continue;
      const f = d.filters[i];
      if (f.id === 1) raw = inflate(raw);
      else if (f.id === 2) raw = unshuffle(raw, d.dt.size);
      else if (f.id === 3) raw = raw.subarray(0, raw.length - 4);
      else if (f.id === 32004) raw = hdf5Lz4(raw);   // LZ4, offered by Imaris 9.2 and later
      else throw new Error(`HDF5 filter ${f.name || f.id} is not supported (gzip/deflate, LZ4 and shuffle are). Re-save the file without this compression, or as OME-TIFF.`);
    }
    return decodeNumbers(d.dt, raw, n);
  }
}

export function parseDataspace(data, L = 8) {
  const b = new Buf(data, 0, 8, L);
  const ver = b.u8(); const rank = b.u8(); const flags = b.u8();
  let isNull = false;
  if (ver === 1) b.skip(5);
  else { const type = b.u8(); isNull = type === 2; }
  const dims = []; for (let i = 0; i < rank; i++) dims.push(b.len());
  return { dims, null: isNull };
}

export function parseDatatype(data) {
  const b = new Buf(data, 0);
  const cv = b.u8(); const cls = cv & 0x0f;
  const f0 = b.u8(); b.u8(); b.u8(); const size = b.u32();
  return { cls, size, be: (f0 & 1) === 1 && cls <= 1, signed: cls === 0 ? (f0 & 0x08) !== 0 : true };
}

function parseFilters(data) {
  const b = new Buf(data, 0);
  const ver = b.u8(); const n = b.u8();
  if (ver === 1) b.skip(6);
  const out = [];
  for (let i = 0; i < n; i++) {
    const id = b.u16();
    const nlen = ver === 1 || id >= 256 ? b.u16() : 0;
    const flags = b.u16(); const nv = b.u16();
    let name = '';
    if (nlen) { name = b.str(nlen); if (ver === 1) b.skip(Math.ceil(nlen / 8) * 8 - nlen); }
    const vals = []; for (let k = 0; k < nv; k++) vals.push(b.u32());
    if (ver === 1 && nv % 2) b.skip(4);
    out.push({ id, flags, name, vals });
  }
  return out;
}

// HDF5 LZ4 filter (id 32004): 8-byte total size and 4-byte block size (big-endian), then for every block a
// 4-byte compressed size and the LZ4 block (stored as is when it would not get smaller)
export function hdf5Lz4(src) {
  const dv = new DataView(src.buffer, src.byteOffset, src.byteLength);
  const total = Number(dv.getBigUint64(0, false)), block = dv.getUint32(8, false);
  const out = new Uint8Array(total);
  let ip = 12, op = 0;
  while (op < total) {
    const csize = dv.getUint32(ip, false); ip += 4;
    const want = Math.min(block, total - op);
    if (csize === want) { out.set(src.subarray(ip, ip + csize), op); op += csize; ip += csize; continue; }
    const end = ip + csize, oEnd = op + want;
    let i = ip;
    while (i < end) {
      const token = src[i++];
      let lit = token >> 4;
      if (lit === 15) { let x; do { x = src[i++]; lit += x; } while (x === 255); }
      out.set(src.subarray(i, i + lit), op); i += lit; op += lit;
      if (i >= end || op >= oEnd) break;
      const off = src[i] | (src[i + 1] << 8); i += 2;
      let ml = token & 15;
      if (ml === 15) { let x; do { x = src[i++]; ml += x; } while (x === 255); }
      ml += 4;
      if (!off || off > op) throw new Error('Corrupt LZ4 data in this HDF5 file');
      for (let k = 0; k < ml; k++, op++) out[op] = out[op - off];
    }
    ip = end;
  }
  return out;
}

function unshuffle(raw, size) {
  if (size <= 1) return raw;
  const n = Math.floor(raw.length / size), out = new Uint8Array(raw.length);
  for (let k = 0; k < size; k++) { const s = k * n; for (let i = 0; i < n; i++) out[i * size + k] = raw[s + i]; }
  out.set(raw.subarray(n * size), n * size);
  return out;
}

export function dtypeName(dt) {
  if (dt.cls === 1) return dt.size === 8 ? 'float64' : 'float32';
  if (dt.cls !== 0) return null;
  return (dt.signed ? 'int' : 'uint') + dt.size * 8;
}

function decodeNumbers(dt, raw, n) {
  const name = dtypeName(dt);
  const C = { uint8: Uint8Array, int8: Int8Array, uint16: Uint16Array, int16: Int16Array, uint32: Uint32Array, int32: Int32Array, float32: Float32Array, float64: Float64Array }[name];
  if (!C) {
    if (dt.cls === 0 && dt.size === 8) { // 64-bit integers: as Numbers
      const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength), out = new Float64Array(n);
      for (let i = 0; i < n; i++) { const lo = dv.getUint32(i * 8 + (dt.be ? 4 : 0), !dt.be), hi = dt.be ? dv.getUint32(i * 8, false) : dv.getUint32(i * 8 + 4, true); out[i] = (dt.signed && hi >= 0x80000000 ? hi - 4294967296 : hi) * 4294967296 + lo; }
      return out;
    }
    throw new Error(`Unsupported HDF5 data type (class ${dt.cls}, ${dt.size} bytes)`);
  }
  const out = new C(n);
  const bytes = new Uint8Array(out.buffer);
  bytes.set(raw.subarray(0, Math.min(raw.length, bytes.length)));
  if (dt.be && dt.size > 1) {
    for (let i = 0; i < n; i++) { const o = i * dt.size; for (let a = 0, z = dt.size - 1; a < z; a++, z--) { const t = bytes[o + a]; bytes[o + a] = bytes[o + z]; bytes[o + z] = t; } }
  }
  return out;
}
