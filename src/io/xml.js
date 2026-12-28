// SPDX-License-Identifier: GPL-3.0-or-later
// Minimal, fast XML parser that works inside Web Workers (no DOMParser there).
// Produces a tree of { tag, attrs, children, text }. Namespaces are kept in tag names.

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function decodeEntities(s) {
  if (s.indexOf('&') < 0) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|\w+);/g, (m, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENT[e] ?? m;
  });
}

export function parseXML(str) {
  const root = { tag: '#root', attrs: {}, children: [], text: '' };
  const stack = [root];
  let i = 0;
  const n = str.length;
  const attrRe = /([^\s=\/>]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
  while (i < n) {
    const lt = str.indexOf('<', i);
    if (lt < 0) break;
    if (lt > i) {
      const t = str.slice(i, lt);
      if (t.trim()) stack[stack.length - 1].text += decodeEntities(t);
    }
    if (str.startsWith('<!--', lt)) { const e = str.indexOf('-->', lt + 4); i = e < 0 ? n : e + 3; continue; }
    if (str.startsWith('<![CDATA[', lt)) {
      const e = str.indexOf(']]>', lt + 9);
      stack[stack.length - 1].text += str.slice(lt + 9, e < 0 ? n : e);
      i = e < 0 ? n : e + 3; continue;
    }
    if (str[lt + 1] === '?' || str[lt + 1] === '!') { const e = str.indexOf('>', lt); i = e < 0 ? n : e + 1; continue; }
    if (str[lt + 1] === '/') {
      const e = str.indexOf('>', lt);
      const name = str.slice(lt + 2, e).trim();
      // pop to matching tag (tolerant of malformed docs)
      for (let k = stack.length - 1; k > 0; k--) {
        if (stack[k].tag === name) { stack.length = k; break; }
      }
      i = e + 1; continue;
    }
    // start tag; find end respecting quotes
    let j = lt + 1, q = 0;
    while (j < n) {
      const c = str[j];
      if (q) { if (c === q) q = 0; }
      else if (c === '"' || c === "'") q = c;
      else if (c === '>') break;
      j++;
    }
    let inner = str.slice(lt + 1, j);
    const selfClose = inner.endsWith('/');
    if (selfClose) inner = inner.slice(0, -1);
    const sp = inner.search(/\s/);
    const tag = sp < 0 ? inner : inner.slice(0, sp);
    const attrs = {};
    if (sp >= 0) {
      const a = inner.slice(sp);
      attrRe.lastIndex = 0;
      let m;
      while ((m = attrRe.exec(a))) attrs[m[1]] = decodeEntities(m[3] ?? m[4] ?? '');
    }
    const node = { tag, attrs, children: [], text: '' };
    stack[stack.length - 1].children.push(node);
    if (!selfClose) stack.push(node);
    i = j + 1;
  }
  return root;
}

const local = (t) => { const k = t.indexOf(':'); return k < 0 ? t : t.slice(k + 1); };

// Tag matching: exact, or by local name when `name` has no prefix.
function matches(node, name) {
  if (node.tag === name) return true;
  if (name.indexOf(':') < 0 && local(node.tag) === name) return true;
  return false;
}

export function find(node, name) {
  if (!node) return null;
  for (const c of node.children) {
    if (matches(c, name)) return c;
    const r = find(c, name);
    if (r) return r;
  }
  return null;
}

export function findAll(node, name, out = []) {
  if (!node) return out;
  for (const c of node.children) {
    if (matches(c, name)) out.push(c);
    findAll(c, name, out);
  }
  return out;
}

export function child(node, name) {
  if (!node) return null;
  for (const c of node.children) if (matches(c, name)) return c;
  return null;
}

export function children(node, name) {
  if (!node) return [];
  return node.children.filter((c) => matches(c, name));
}

// Follow a path of child names: path(node, 'a', 'b', 'c')
export function path(node, ...names) {
  let cur = node;
  for (const nm of names) { cur = child(cur, nm); if (!cur) return null; }
  return cur;
}

export function textOf(node) {
  if (!node) return null;
  let t = node.text || '';
  for (const c of node.children) t += textOf(c) || '';
  return t.trim();
}

export function num(v) {
  if (v === null || v === undefined || v === '') return null;
  const x = parseFloat(v);
  return Number.isFinite(x) ? x : null;
}
