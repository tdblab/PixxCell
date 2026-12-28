// SPDX-License-Identifier: GPL-3.0-or-later
// Channel ↔ hardware matching and optical sigma calculation (port of compute_smart_channel_sigmas).
import { DYE, SEQUENTIAL_LASER_FALLBACKS, SMFISH_CLUSTER_FACTOR, DEFAULT_PIXEL_UM, DEFAULT_NA, colorForWavelength } from './fluor.js';
import { extractNAFromFilename } from './naming.js';

export const GENE_PALETTE = ['#FF00FF', '#00FFFF', '#FFFF00', '#00FF00', '#FFA500', '#FF0000', '#EE82EE', '#40E0D0', '#FFD700'];

export function resolveNA({ manualNA, series, filename }) {
  const fromName = extractNAFromFilename(filename);
  const meta = series?.objective?.na;
  const out = { na: DEFAULT_NA, source: 'default', warning: null, fromName, fromMeta: meta || null };
  if (manualNA && manualNA > 0) { out.na = manualNA; out.source = 'manual'; }
  else if (meta && meta > 0) { out.na = meta; out.source = 'metadata'; }
  else if (fromName) { out.na = fromName.na; out.source = 'filename'; }
  if (fromName && meta && Math.abs(fromName.na - meta) > 0.05) {
    const obj = series.objective;
    out.warning = `Filename says ${fromName.mag}x (NA ${fromName.na.toFixed(2)} assumed) but the file records ${obj.name || 'the objective'}${obj.magnification ? ` (${obj.magnification}x` : ' ('}, NA ${meta.toFixed(2)}).` + (out.source === 'metadata' ? ' Using the recorded NA.' : '');
  }
  return out;
}

export function resolvePixelSize(series, override) {
  const p = series?.physical || {};
  const x = override?.x > 0 ? override.x : p.x > 0 ? p.x : null;
  const y = override?.y > 0 ? override.y : p.y > 0 ? p.y : x;
  const z = override?.z > 0 ? override.z : p.z > 0 ? p.z : null;
  return {
    x: x ?? DEFAULT_PIXEL_UM, y: y ?? x ?? DEFAULT_PIXEL_UM, z: z ?? 1.0,
    xSource: override?.x > 0 ? 'manual' : p.x > 0 ? 'metadata' : 'default',
    zSource: override?.z > 0 ? 'manual' : p.z > 0 ? 'metadata' : series?.sizeZ > 1 ? 'default' : 'n/a',
  };
}

function tokenOptics(tok, nonDapiIdx) {
  if (tok.role === 'nuclear') {
    const d = DYE[tok.dyeKey] || DYE.dapi;
    return { em: d.em, ex: d.ex, label: d.label, known: true };
  }
  if (tok.role === 'structural') return { em: 0.550, ex: null, label: 'Brightfield (Transmitted)', known: true };
  const d = DYE[tok.dyeKey];
  if (d) return { em: d.em, ex: d.ex, label: d.label, known: true };
  const [em, label, ex] = SEQUENTIAL_LASER_FALLBACKS[nonDapiIdx % SEQUENTIAL_LASER_FALLBACKS.length];
  return { em, ex, label, known: false };
}

function permutations(n) {
  const res = [];
  const a = [...Array(n).keys()];
  const rec = (k) => {
    if (k === n) { res.push(a.slice()); return; }
    for (let i = k; i < n; i++) { [a[k], a[i]] = [a[i], a[k]]; rec(k + 1); [a[k], a[i]] = [a[i], a[k]]; }
  };
  rec(0);
  return res;
}

/**
 * Assign parsed filename tokens to the image's channels.
 * mode: 'auto' (hardware if available, else filename order) | 'filename' | 'wavelength' (sort by dye excitation)
 * Returns array indexed by image channel: { tokenIndex, gene, raw, dyeKey, role, ex, em, label, reason }
 */
export function assignChannels(parsed, series, mode = 'auto') {
  const n = series.sizeC;
  const toks = parsed.channels.map((t, i) => ({ ...t, i }));
  let nonDapi = 0;
  for (const t of toks) { t.optics = tokenOptics(t, nonDapi); if (t.role === 'target') nonDapi++; }
  const hw = series.channels.map((c) => ({ ex: c.excitation || c.laser || null, em: c.emission || null, range: c.emissionRange || null, name: c.name }));
  const hwOK = hw.filter((h) => h.ex).length >= Math.min(n, toks.filter((t) => t.role !== 'structural').length) && hw.some((h) => h.ex);
  let order; // order[channelIndex] = tokenIndex
  let how;
  if ((mode === 'auto' && hwOK) || (mode === 'hardware' && hwOK)) {
    const cost = (t, h) => {
      if (t.role === 'structural') return h.ex ? 400 : 0;
      if (!h.ex) return 400;
      if (!t.optics.known) return 60;
      let c = Math.abs(h.ex - t.optics.ex);
      if (h.range && t.optics.em) {
        const em = t.optics.em * 1000;
        if (em < h.range[0]) c += 0.5 * (h.range[0] - em);
        else if (em > h.range[1]) c += 0.5 * (em - h.range[1]);
      }
      return c;
    };
    if (n <= 8) {
      let best = null, bestC = Infinity;
      for (const perm of permutations(n)) {
        let c = 0;
        for (let ch = 0; ch < n; ch++) c += cost(toks[perm[ch]], hw[ch]);
        // tie-break: prefer filename order
        for (let ch = 0; ch < n; ch++) c += perm[ch] === ch ? 0 : 1e-3;
        if (c < bestC) { bestC = c; best = perm; }
      }
      order = best;
    } else {
      order = new Array(n).fill(-1);
      const used = new Set();
      for (const t of toks) {
        let bi = -1, bc = Infinity;
        for (let ch = 0; ch < n; ch++) if (order[ch] < 0) { const c = cost(t, hw[ch]); if (c < bc) { bc = c; bi = ch; } }
        if (bi >= 0) { order[bi] = t.i; used.add(t.i); }
      }
    }
    how = 'hardware';
  } else if (mode === 'wavelength') {
    const sorted = toks.slice().sort((a, b) => (a.role === 'nuclear' ? -1 : 0) - (b.role === 'nuclear' ? -1 : 0) || (a.optics.ex ?? 999) - (b.optics.ex ?? 999));
    order = sorted.map((t) => t.i);
    how = 'wavelength';
  } else {
    order = toks.map((t) => t.i);
    how = 'filename';
  }
  const anyLaser = hw.some((h) => h.ex);
  return order.map((ti, ch) => {
    let t = toks[ti];
    const h = hw[ch];
    if (t.padded && h && ((anyLaser && !h.ex) || /trans|^td\d?$|t-?pmt|esid|dic|bright|^bf$/i.test(String(h.name || '').trim()))) {
      t = { ...t, raw: 'Brightfield', gene: 'Brightfield', role: 'structural', padded: false, optics: { ...t.optics, label: 'Brightfield (Transmitted)', known: false } };
    }
    let reason;
    const dye = DYE[t.dyeKey];
    if (how === 'hardware') {
      reason = h.ex
        ? `${dye ? dye.display : t.role === 'nuclear' ? 'Nuclear stain' : 'Unknown dye'} → ${h.ex} nm laser${h.range ? `, ${h.range[0]}–${h.range[1]} nm emission` : ''}`
        : 'No laser recorded for this channel';
    } else if (how === 'wavelength') reason = 'Sorted by dye wavelength (no laser metadata in file)';
    else reason = series.hasHardwareChannelInfo ? 'Filename order' : 'Filename order (file has no laser metadata)';
    return {
      channel: ch, tokenIndex: ti, raw: t.raw, gene: t.gene, dyeKey: t.dyeKey, dyeSource: t.dyeSource, role: t.role,
      ex: t.optics.ex, em: t.optics.em, label: t.optics.label, dyeKnown: t.optics.known,
      hwEx: h?.ex ?? null, hwEm: h?.em ?? null, hwRange: h?.range ?? null, hwName: h?.name ?? '',
      reason, how, padded: !!t.padded,
    };
  });
}

export function opticalSigmaPx({ emUm, na, pixelUm, clusterFactor = SMFISH_CLUSTER_FACTOR }) {
  const lambda = emUm ?? 0.520;
  const theoretical = (0.51 * lambda) / (2.355 * na);
  const effective = theoretical * clusterFactor;
  const scale = pixelUm > 0 ? pixelUm : DEFAULT_PIXEL_UM;
  return Math.round((effective / scale) * 100) / 100;
}

export function channelColor(a) {
  if (a.role === 'nuclear') return '#5b7cff';
  if (a.role === 'structural') return '#c8ccd4';
  return colorForWavelength(a.hwEm || (a.em ? a.em * 1000 : null));
}

// legacy "Analyze Metadata" recommendations
export function recommendParams({ sizeZ, samplePlane }) {
  const zAtten = sizeZ > 1 ? Math.round(Math.max(3.0, sizeZ / 4.0) * 10) / 10 : 10.0;
  let otsu = 0.5;
  if (samplePlane && samplePlane.length) {
    const n = samplePlane.length;
    const sorted = Float32Array.from(samplePlane).sort();
    const med = n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
    const mx = sorted[n - 1];
    let mean = 0; for (let i = 0; i < n; i++) mean += samplePlane[i]; mean /= n;
    let v = 0; for (let i = 0; i < n; i++) { const d = samplePlane[i] - mean; v += d * d; }
    const std = Math.sqrt(v / n);
    const dyn = mx - med;
    if (dyn > 0) otsu = Math.round(Math.min(1.2, Math.max(0.4, 0.3 + std / dyn)) * 100) / 100;
  }
  return { zAtten, otsu };
}
