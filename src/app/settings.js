// SPDX-License-Identifier: GPL-3.0-or-later
// Channel settings that travel between images: names, colors, on or off, black, white and gamma, in a small .json file.
// Black and white are camera values, so another image gets exactly the same brightness. Channels are matched by name.
// Also reads the settings files of Embryo Aligner, which hold one set per objective.
import { toRaw, fromRaw, hexToRgb } from './data.js';
import { LUTS } from '../render/gl.js';

export const COMPARE = 'Brightness can only be compared between images taken with the same laser power, gain and exposure.';
const KIND = 'channel settings', HEX = /^#[0-9a-f]{6}$/i, num = (v) => typeof v === 'number' && Number.isFinite(v);

// "anti-Antp", "Anti Antp" and "ANTP" are the same channel
export const nameKey = (s) => { const t = String(s ?? '').trim(), k = (t.replace(/^anti[\s_-]+/i, '').replace(/^(anti|Anti|ANTI)(?=[A-Z][a-z0-9])/, '') || t).toLowerCase(); return k.replace(/[^\p{L}\p{N}]/gu, '') || k; };

export function saveChannels(chans, info) {
  return { app: 'PixxCell', kind: KIND, version: 1, note: `Black and white are camera values. ${COMPARE}`, saved: new Date().toISOString(), image: info.name,
    channels: chans.map((c) => ({ name: c.name, color: c.color, lut: c.lut || null, on: !!c.visible, black: +toRaw(c, c.black).toPrecision(12), white: +toRaw(c, c.white).toPrecision(12), gamma: c.gamma })) };
}

// Embryo Aligner draws the square root of the camera value between black and white. This is the gamma whose curve comes closest:
// exactly 0.5 when black is 0, and nearer to 1 when black is close to white.
export function rootGamma(b, w) {
  if (!(b > 0)) return 0.5; const r = Math.sqrt(b), s = Math.sqrt(w) - r, N = 200;
  const off = (g) => { let e = 0; for (let i = 1; i < N; i++) { const t = i / N; e += (t ** g - (Math.sqrt(b + t * (w - b)) - r) / s) ** 2; } return e; };
  let lo = 0.5, hi = 1; for (let k = 0; k < 40; k++) { const p = lo + (hi - lo) / 3, q = hi - (hi - lo) / 3; if (off(p) < off(q)) hi = q; else lo = p; } return Math.round((lo + hi) * 500) / 1000;
}

// what a file holds, or null if it is something else
export function readSettings(text) {
  let o; try { o = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { return null; } if (!o || typeof o !== 'object' || o.kind !== KIND) return null;
  if (num(o.version) && o.version > 1) throw new Error('This settings file was made by a newer version. Reload the page to get the latest PixxCell.');
  if (Array.isArray(o.channels)) return { from: 'pixxcell', channels: o.channels.filter((c) => c && typeof c === 'object').map((c) => ({ name: String(c.name ?? ''), color: c.color, lut: LUTS.includes(c.lut) ? c.lut : null, on: c.on !== false, slices: [c.black, c.white, num(c.gamma) && c.gamma > 0 ? c.gamma : 1], all: null })) };
  if (o.zooms && typeof o.zooms === 'object') {
    const pair = (v) => (Array.isArray(v) && v.length === 2 ? [v[0], v[1], num(v[0]) && num(v[1]) && v[1] > v[0] ? rootGamma(v[0], v[1]) : 1] : [NaN, NaN, 1]);
    const zooms = Object.entries(o.zooms).filter(([, z]) => z && typeof z === 'object').map(([zoom, z]) => ({ zoom, channels: Object.entries(z).map(([name, c]) => ({ name, color: c?.color, lut: null, on: c?.show !== false, slices: pair(c?.slices), all: pair(c?.all_depths) })) }));
    if (zooms.length) return { from: 'aligner', zooms };
  }
  return null;
}

// the objective of an image, from the microscope's own notes and from the file name (embryo1_20x.oir). clash: the two do not agree
export function zoomOf(info) {
  const o = info.objective, f = (s) => { const q = /(?:^|[^a-z0-9.])(\d+(?:\.\d+)?)\s*x(?![a-z0-9])/i.exec(s || ''); return q ? +q[1] : 0; };
  const inFile = (o && +o.magnification > 0 ? +o.magnification : 0) || f(o && o.name), inName = f(info.name); if (!inFile && !inName) return null;
  return { x: inFile || inName, how: inFile ? 'recorded in the file' : 'in the file name', clash: inFile && inName && inFile !== inName ? [inFile, inName] : null };
}
// picks the set for this image; null means that the person has to choose
export function pickZoom(S, info) { const z = zoomOf(info), hit = z && !z.clash ? S.zooms.filter((q) => parseFloat(q.zoom) === z.x) : []; return hit.length === 1 ? { set: hit[0], z } : null; }

export const usable = (v) => !!v && num(v[0]) && num(v[1]) && v[1] > v[0];
export const levelsFor = (c, v) => ({ black: fromRaw(c, v[0]), white: fromRaw(c, v[1]), gamma: v[2] });
// single planes use 'slices', max projections and 3D use 'all'; files from PixxCell have one set for both
export const viewKind = (mode, mip, Z) => (Z < 2 || mode === 'slices' || (mode === '2d' && !mip) ? 'slices' : 'all');

// Puts the settings on the channels of an image. Two channels with the same name are taken in their order.
export function useChannels(set, chans, kind) {
  const left = set.map((s) => ({ s, k: nameKey(s.name) })), matched = [], missing = [], broken = [], both = [];
  const next = chans.map((c, i) => {
    const k = nameKey(c.name), j = left.findIndex((q) => q.k === k); if (j < 0) { missing.push(c.name); return c; } const { s } = left.splice(j, 1)[0], v = (kind === 'all' && s.all) || s.slices;
    if (!usable(v) || (s.all && !usable(s.all)) || !usable(s.slices)) { broken.push(c.name); return c; }
    matched.push(c.name); if (s.all) both.push({ i, slices: s.slices, all: s.all, used: levelsFor(c, v) });
    const color = HEX.test(s.color) ? s.color : c.color; return { ...c, color, rgb: hexToRgb(color), lut: s.lut, visible: s.on, ...levelsFor(c, v) };
  });
  return { chans: next, matched, missing, broken, unused: left.map((q) => q.s.name), both };
}
// after a change between single planes and max or 3D: the other set of the same file, unless a channel was changed by hand meanwhile
export function swapLevels(both, chans, kind) {
  let any = false; const next = chans.map((c, i) => { const b = both.find((q) => q.i === i); if (!b || c.black !== b.used.black || c.white !== b.used.white || c.gamma !== b.used.gamma) return c; const l = levelsFor(c, b[kind]); if (l.black === c.black && l.white === c.white && l.gamma === c.gamma) return c; b.used = l; any = true; return { ...c, ...l }; });
  return any ? next : null;
}
