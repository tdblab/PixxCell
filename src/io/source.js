// SPDX-License-Identifier: GPL-3.0-or-later
// Random-access byte source over a Blob/File with a small page cache.
// Works in browsers, Web Workers and Node (fs.openAsBlob).

const PAGE = 1 << 16; // 64 KiB
const MAX_PAGES = 512; // 32 MiB of cache

export class BlobSource {
  constructor(blob, name = '') {
    this.blob = blob;
    this.name = name || blob.name || '';
    this.size = blob.size;
    this.pages = new Map();
  }

  async _raw(offset, length) {
    const end = Math.min(this.size, offset + length);
    if (end <= offset) return new Uint8Array(0);
    const buf = await this.blob.slice(offset, end).arrayBuffer();
    return new Uint8Array(buf);
  }

  async _page(idx) {
    let p = this.pages.get(idx);
    if (p) { this.pages.delete(idx); this.pages.set(idx, p); return p; }
    p = await this._raw(idx * PAGE, PAGE);
    this.pages.set(idx, p);
    if (this.pages.size > MAX_PAGES) this.pages.delete(this.pages.keys().next().value);
    return p;
  }

  // Returns a Uint8Array copy/view of [offset, offset+length).
  async bytes(offset, length) {
    offset = Number(offset);
    length = Math.max(0, Math.min(Number(length), this.size - offset));
    if (length > PAGE * 2) return this._raw(offset, length);
    const first = Math.floor(offset / PAGE), last = Math.floor((offset + length - 1) / PAGE);
    if (first === last) {
      const p = await this._page(first);
      const s = offset - first * PAGE;
      return p.subarray(s, s + length);
    }
    const out = new Uint8Array(length);
    let w = 0;
    for (let k = first; k <= last; k++) {
      const p = await this._page(k);
      const s = k === first ? offset - k * PAGE : 0;
      const e = Math.min(p.length, offset + length - k * PAGE);
      out.set(p.subarray(s, e), w);
      w += e - s;
    }
    return out;
  }

  async view(offset, length) {
    const b = await this.bytes(offset, length);
    return new DataView(b.buffer, b.byteOffset, b.byteLength);
  }

  async ascii(offset, length) {
    const b = await this.bytes(offset, length);
    let s = '';
    for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode.apply(null, b.subarray(i, i + 8192));
    return s;
  }

  // Search forward for a byte pattern (Uint8Array) starting at offset. Returns -1 if not found.
  async find(pattern, offset, limit = Infinity) {
    const CH = 1 << 22;
    const plen = pattern.length;
    let pos = offset;
    const stop = Math.min(this.size, offset + limit);
    while (pos < stop) {
      const len = Math.min(CH + plen, stop - pos);
      const b = await this._raw(pos, len);
      const idx = indexOfBytes(b, pattern);
      if (idx >= 0) return pos + idx;
      if (len < CH + plen) break;
      pos += CH;
    }
    return -1;
  }
}

export function indexOfBytes(hay, needle, from = 0) {
  const n = needle.length, first = needle[0];
  const end = hay.length - n;
  outer: for (let i = from; i <= end; i++) {
    if (hay[i] !== first) continue;
    for (let k = 1; k < n; k++) if (hay[i + k] !== needle[k]) continue outer;
    return i;
  }
  return -1;
}

export const enc = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));

export function utf16le(bytes) {
  let s = '';
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    const c = bytes[i] | (bytes[i + 1] << 8);
    s += String.fromCharCode(c);
  }
  return s;
}

export function latin1(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
  return s;
}

// Read uint64 from DataView as Number (safe up to 2^53).
export function u64(dv, off, le = true) {
  const lo = dv.getUint32(off + (le ? 0 : 4), le);
  const hi = dv.getUint32(off + (le ? 4 : 0), le);
  return hi * 4294967296 + lo;
}
