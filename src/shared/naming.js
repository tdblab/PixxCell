// SPDX-License-Identifier: GPL-3.0-or-later
// Filename -> channel naming. A faithful port of D-CIPHER's parse_channel_names_from_filename
// (omit tags, trailing metadata trimming, Channel_i padding), extended to understand:
//   - joined gene+dye tokens:        salalexa546_fz4alexa647_ombalexa488_10x
//   - separate gene and dye tokens:  DAPI_gad2_alexa546__nrp1a_alexa488__neuroD_alexa647_
//   - bracketed dyes:                sal(alexa546)_fz4[A647]_omb-488
//   - magnification tokens (10x, 40x_oil, 60xwater) which never count as channels
import { dyeFromWhole, dyeSuffix, dyeAnywhere, DYE } from './fluor.js';

export const DEFAULT_OMIT = 'wt, mut, mutant, rnai, control, ctrl';

const EXT_RE = /\.(ome\.tiff?|qptiff|dicom|mrcs|tiff?|btf|oir|oib|oif|czi|nd2|ims|lif|vsi|lsm|zvi|lei|ics|ids|stk|dv|r3d|im3|dcm|mrc|rec|png|jpe?g|bmp|webp)$/i;

export function stemOf(filename) {
  let name = String(filename).split(/[\\/]/).pop();
  name = name.replace(EXT_RE, '');
  return name.replace('_processed', '');
}

export function parseOmit(str) {
  return (str || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
}

// legacy is_metadata_token
export function isMetadataToken(token) {
  const t = token.toLowerCase().trim().replace(/[()[\]{}]/g, '');
  return /^\d+$/.test(t) || /^(rep|r|run|pos|neg)\d+$/.test(t);
}

const MAG_RE = /^(\d{1,3})x(oil|water|w|o|sil|silicone|glyc|glycerol)?$/i;
export function magnificationOf(token) {
  const m = MAG_RE.exec(token.replace(/[()[\]{}]/g, ''));
  if (!m) return null;
  const med = (m[2] || '').toLowerCase();
  const medium = med.startsWith('o') ? 'oil' : med.startsWith('w') ? 'water' : med.startsWith('s') ? 'silicone' : med.startsWith('g') ? 'glycerol' : 'air';
  return { mag: +m[1], medium };
}

// legacy extract_na_from_filename (table kept verbatim)
export function naFromMagnification(mag, medium) {
  if (mag === 10) return 0.40;
  if (mag === 20) return 0.75;
  if (mag === 40) return medium === 'oil' ? 1.30 : 0.75;
  if (mag === 60 || mag === 63) return medium === 'water' ? 1.20 : 1.40;
  if (mag === 100) return 1.45;
  return null;
}

export function extractNAFromFilename(filename) {
  // legacy regex: (\d+)x(?:_|\b)(oil|water)?
  const m = /(\d+)x(?:_|\b)(oil|water)?/i.exec(String(filename));
  if (!m) return null;
  const mag = +m[1];
  const medium = m[2] ? m[2].toLowerCase() : 'air';
  const na = naFromMagnification(mag, medium);
  return na ? { na, mag, medium } : null;
}

// names of a transmitted-light channel (whole token, any case), as in the desktop app
export const BRIGHTFIELD_RE = /^(bf|bright[-\s]?field\d*|brightfield\d*|bright|dic|td\d?|tl|t[-\s]?pmt|esid|trans|transmitted|phase|phase[-\s]?contrast)$/i;

function classifyRole(gene, raw) {
  const s = (gene + ' ' + raw).toLowerCase();
  if (s.includes('dapi') || s.includes('hoechst') || s.includes('draq5') || s.includes('sytox')) return 'nuclear';
  const g = gene.toLowerCase().replace(/[()[\]{}]/g, '');
  if (BRIGHTFIELD_RE.test(g.trim()) || s.includes('brightfield')) return 'structural';
  return 'target';
}

// Parse one channel token into gene + dye.
export function parseChannelToken(token) {
  const raw = token;
  // legacy bracket/dash rule: ^([^\[\(\-]+)(?:[\[\(\-]([^\]\)]+)[\]\)]?)?
  const m = /^([^[(\-]+)(?:[[(\-]([^\])]+)[\])]?)?/.exec(token);
  let gene = m ? m[1].trim() : token.trim();
  const hint = m && m[2] ? m[2].trim() : '';
  let dyeKey = null, dyeSource = null;
  if (hint) {
    dyeKey = dyeFromWhole(hint) || dyeAnywhere(hint) || (/^\d{3}$/.test(hint) && DYE['alexa' + hint] ? 'alexa' + hint : null);
    if (dyeKey) dyeSource = 'bracket';
  }
  if (!dyeKey) {
    const whole = dyeFromWhole(gene);
    if (whole && (whole === 'dapi' || whole === 'hoechst')) { dyeKey = whole; dyeSource = 'token'; }
    else {
      const suf = dyeSuffix(gene);
      if (suf) { dyeKey = suf.key; gene = suf.gene; dyeSource = 'suffix'; }
    }
  }
  if (!dyeKey) {
    const any = dyeAnywhere(raw);
    if (any) { dyeKey = any; dyeSource = 'substring'; }
  }
  return { raw, gene: gene || raw, dyeKey, dyeSource, role: classifyRole(gene, raw) };
}

/**
 * Parse a filename into channel descriptors.
 * Returns { stem, channels: [...nChannels], extras, omitted, magnification, notes }
 */
export function parseFilename(filename, nChannels, omitKeywords = parseOmit(DEFAULT_OMIT)) {
  const stem = stemOf(filename);
  // "bright_field" is one channel, not two
  const rawTokens = stem.replace(/bright[_\s]+field/gi, (m) => m.slice(0, 6) + 'field').split(/_+/).filter(Boolean);
  const notes = [];
  const omitted = [];
  let magnification = null;
  // 1) omit tags (legacy: substring match on cleaned token). Tokens carrying a dye are protected.
  const kept = [];
  for (const t of rawTokens) {
    const clean = t.toLowerCase().trim().replace(/[()[\]{}]/g, '');
    const hasDye = !!dyeFromWhole(t) || !!dyeSuffix(t);
    if (omitKeywords && omitKeywords.some((kw) => clean.includes(kw)) && !hasDye) { omitted.push(t); continue; }
    kept.push(t);
  }
  // 2) magnification tokens are metadata, never channels
  const tokens = [];
  for (let k = 0; k < kept.length; k++) {
    const t = kept[k];
    const mg = magnificationOf(t);
    if (mg) {
      // absorb a following immersion token: 40x_oil, 60x_water
      const nxt = (kept[k + 1] || '').toLowerCase();
      if (mg.medium === 'air' && /^(oil|water|silicone|sil|glycerol|glyc)$/.test(nxt)) {
        mg.medium = nxt.startsWith('o') ? 'oil' : nxt.startsWith('w') ? 'water' : nxt.startsWith('s') ? 'silicone' : 'glycerol';
        k++;
      }
      magnification = magnification || { ...mg, token: t };
      continue;
    }
    tokens.push(t);
  }
  // 3) merge stand-alone dye tokens into the preceding gene token (gene_dye__gene_dye style)
  const merged = [];
  for (const t of tokens) {
    const dk = dyeFromWhole(t);
    const prev = merged[merged.length - 1];
    if (dk && dk !== 'dapi' && dk !== 'hoechst' && prev && !prev.dyeKey && prev.role === 'target') {
      prev.dyeKey = dk; prev.dyeSource = 'separate token'; prev.raw = `${prev.raw}_${t}`;
      continue;
    }
    merged.push(parseChannelToken(t));
  }
  // 4) legacy: drop trailing metadata tokens while there are more tokens than channels
  while (merged.length > nChannels && isMetadataToken(merged[merged.length - 1].raw)) {
    omitted.push(merged.pop().raw);
  }
  const channels = merged.slice(0, nChannels);
  const extras = merged.slice(nChannels).map((t) => t.raw);
  for (let i = channels.length; i < nChannels; i++) {
    channels.push({ raw: `Channel_${i}`, gene: `Channel_${i}`, dyeKey: null, dyeSource: null, role: 'target', padded: true });
  }
  if (extras.length) notes.push(`More name tokens than channels; ignored: ${extras.join(', ')}`);
  if (merged.length < nChannels) notes.push(`Filename names ${merged.length} channel(s) but the image has ${nChannels}; extra channels are labelled Channel_i.`);
  return { stem, channels, extras, omitted, magnification, notes };
}
