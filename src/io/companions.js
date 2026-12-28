// SPDX-License-Identifier: GPL-3.0-or-later
// Finding the other files of a multi-file dataset (given as src.companions, each with a .path when a folder
// was dropped). Paths are compared relative to the main file's folder; plain names work as a fallback.

const norm = (p) => (p || '').replace(/\\/g, '/');
const dirOf = (p) => p.slice(0, p.lastIndexOf('/') + 1);

export function companionIndex(src) {
  const base = dirOf(norm(src.path || src.name));
  const list = (src.companions || []).map((c) => {
    const p = norm(c.path || c.name);
    return { src: c, rel: p.startsWith(base) ? p.slice(base.length) : p, name: c.name.toLowerCase() };
  });
  const byRel = new Map(list.map((x) => [x.rel, x.src]));
  const byRelLower = new Map(list.map((x) => [x.rel.toLowerCase(), x.src]));
  return {
    list,
    // a file by its path relative to the main file's folder ("0/0.0.0", "_name_/stack1/frame_t.ets")
    get(rel) {
      rel = norm(rel).replace(/^\.\//, '');
      return byRel.get(rel) || byRelLower.get(rel.toLowerCase()) || null;
    },
    // a file by name alone (when files were chosen one by one, without their folders)
    byName(name) {
      const n = name.toLowerCase();
      return list.find((x) => x.name === n)?.src || null;
    },
    under(prefix) {
      const p = norm(prefix).toLowerCase();
      return list.filter((x) => x.rel.toLowerCase().startsWith(p));
    },
  };
}

// Read a whole companion (or the main file) as text.
export async function readText(src, enc = 'utf-8') {
  return new TextDecoder(enc).decode(await src.bytes(0, src.size));
}
