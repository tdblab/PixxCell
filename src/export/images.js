// SPDX-License-Identifier: GPL-3.0-or-later
// Export: which pictures to make (single channels and every combination), their file names, and where they go
// (a new folder in a place the person chooses, or one ZIP file in browsers that cannot do that).
import { Zip, ZipPassThrough } from 'fflate';

// every set of the chosen channels: singles first, then pairs, and so on up to all together
export function channelSets(picked, what = 'all') {
  const n = picked.length;
  if (!n) return [];
  if (what === 'single') return picked.map((i) => [i]);
  if (what === 'merge') return [picked.slice()];
  const out = [];
  for (let size = 1; size <= n; size++) {
    const walk = (start, set) => {
      if (set.length === size) { out.push(set.slice()); return; }
      for (let k = start; k < n; k++) { set.push(picked[k]); walk(k + 1, set); set.pop(); }
    };
    walk(0, []);
  }
  return out;
}

// a name that every system accepts
export function safeName(s, max = 80) {
  let t = String(s ?? '').replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, max).replace(/[. ]+$/, '').replace(/^\.+/, '');
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(t)) t = '_' + t;
  return t || 'image';
}

// one short, different label per set: the channel names joined by +, or C1+C3 when the names would be too long
export function setLabels(sets, chans) {
  const used = new Set();
  return sets.map((set) => {
    let t = set.map((i) => safeName(chans[i].name || `Channel ${i + 1}`, 40)).join('+');
    if (t.length > 70) t = set.map((i) => `C${i + 1}`).join('+');
    let label = t;
    for (let k = 2; used.has(label.toLowerCase()); k++) label = `${t} (${k})`;
    used.add(label.toLowerCase());
    return label;
  });
}

export const canPickFolder = () => typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';

// must be called straight from a click. Returns null if the person closed the window.
export async function pickPlace() {
  try { return await window.showDirectoryPicker({ id: 'pixxcell-export', mode: 'readwrite', startIn: 'desktop' }); }
  catch (e) { if (e.name === 'AbortError') return null; throw e; }
}

// a new folder; an existing one with the same name is never written into
async function newFolder(parent, name) {
  for (let k = 1; k < 1000; k++) {
    const n = k === 1 ? name : `${name} (${k})`;
    try { await parent.getDirectoryHandle(n); continue; }
    catch (e) { if (e.name === 'TypeMismatchError') continue; if (e.name !== 'NotFoundError') throw e; }
    return { dir: await parent.getDirectoryHandle(n, { create: true }), name: n };
  }
  throw new Error('too many folders with this name are already there');
}

export async function folderTarget(place, name) {
  const top = await newFolder(place, name), subs = new Map();
  return {
    where: `the folder "${top.name}" inside "${place.name}"`,
    async add(path, blob) {
      const parts = path.split('/'), file = parts.pop();
      let dir = top.dir;
      if (parts.length) { const key = parts.join('/'); if (!subs.has(key)) subs.set(key, await top.dir.getDirectoryHandle(parts[0], { create: true })); dir = subs.get(key); }
      const w = await (await dir.getFileHandle(file, { create: true })).createWritable();
      try { await w.write(blob); await w.close(); } catch (e) { try { await w.abort(); } catch {} throw e; }
    },
    async done() { return null; },
  };
}

export function zipTarget(name) {
  const parts = []; let err = null, size = 0;
  const zip = new Zip((e, chunk) => { if (e) err = e; else parts.push(chunk); });
  return {
    where: `${name}.zip in your Downloads folder`,
    async add(path, blob) {
      size += blob.size;
      if (size > 3.5e9) throw new Error('the pictures are too large for one ZIP file. Export fewer planes, or use Chrome or Edge on a computer to save into a folder');
      const f = new ZipPassThrough(`${name}/${path}`);
      zip.add(f); f.push(new Uint8Array(await blob.arrayBuffer()), true);
      if (err) throw err;
    },
    async done() { zip.end(); if (err) throw err; return new Blob(parts, { type: 'application/zip' }); },
  };
}
