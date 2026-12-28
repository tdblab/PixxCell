// SPDX-License-Identifier: GPL-3.0-or-later
// Fluorophore table. Legacy D-CIPHER values (emission λ in µm + laser label) are kept verbatim;
// extra dyes are additions. ex = excitation laser line used for hardware matching (nm).
export const FLUOROPHORES = [
  // key, emission µm, label, excitation laser nm, display name
  ['dapi', 0.461, '405nm (DAPI)', 405, 'DAPI'],
  ['hoechst', 0.461, '405nm (Hoechst)', 405, 'Hoechst'],
  ['alexa350', 0.442, '405nm (Alexa 350)', 405, 'Alexa 350'],
  ['alexa405', 0.421, '405nm (Alexa 405)', 405, 'Alexa 405'],
  ['pacificblue', 0.455, '405nm (Pacific Blue)', 405, 'Pacific Blue'],
  ['cfp', 0.475, '458nm (CFP)', 458, 'CFP'],
  ['alexa488', 0.520, '488nm (Alexa 488)', 488, 'Alexa 488'],
  ['fitc', 0.520, '488nm (FITC)', 488, 'FITC'],
  ['gfp', 0.510, '488nm (GFP)', 488, 'GFP'],
  ['fam', 0.520, '488nm (FAM)', 488, 'FAM'],
  ['atto488', 0.520, '488nm (Atto 488)', 488, 'Atto 488'],
  ['yfp', 0.527, '514nm (YFP)', 514, 'YFP'],
  ['alexa514', 0.540, '514nm (Alexa 514)', 514, 'Alexa 514'],
  ['alexa532', 0.554, '532nm (Alexa 532)', 532, 'Alexa 532'],
  ['cy3', 0.570, '561nm (Cy3)', 561, 'Cy3'],
  ['atto565', 0.590, '561nm (Atto 565)', 561, 'Atto 565'],
  ['alexa546', 0.573, '561nm (Alexa 546)', 561, 'Alexa 546'],
  ['alexa555', 0.565, '561nm (Alexa 555)', 561, 'Alexa 555'],
  ['tamra', 0.580, '561nm (TAMRA)', 561, 'TAMRA'],
  ['tritc', 0.572, '561nm (TRITC)', 561, 'TRITC'],
  ['rfp', 0.588, '561nm (RFP)', 561, 'RFP'],
  ['alexa594', 0.617, '594nm (Alexa 594)', 594, 'Alexa 594'],
  ['mcherry', 0.610, '594nm (mCherry)', 594, 'mCherry'],
  ['texasred', 0.615, '594nm (Texas Red)', 594, 'Texas Red'],
  ['atto594', 0.627, '594nm (Atto 594)', 594, 'Atto 594'],
  ['alexa647', 0.670, '640nm (Alexa 647)', 640, 'Alexa 647'],
  ['cy5', 0.670, '640nm (Cy5)', 640, 'Cy5'],
  ['atto647n', 0.680, '640nm (Atto 647N)', 640, 'Atto 647N'],
  ['farred', 0.670, '640nm (FarRed)', 640, 'Far red'],
  ['sir', 0.674, '640nm (SiR)', 640, 'SiR'],
  ['alexa700', 0.723, '640nm (Alexa 700)', 640, 'Alexa 700'],
  ['cy7', 0.767, '730nm (Cy7)', 730, 'Cy7'],
  ['alexa750', 0.775, '730nm (Alexa 750)', 730, 'Alexa 750'],
  // ---- additions (not in the Python table) ----
  ['alexa430', 0.541, '445nm (Alexa 430)', 445, 'Alexa 430'],
  ['alexa568', 0.603, '561nm (Alexa 568)', 561, 'Alexa 568'],
  ['alexa610', 0.628, '594nm (Alexa 610)', 594, 'Alexa 610'],
  ['alexa633', 0.647, '640nm (Alexa 633)', 640, 'Alexa 633'],
  ['alexa660', 0.690, '640nm (Alexa 660)', 640, 'Alexa 660'],
  ['alexa680', 0.702, '640nm (Alexa 680)', 640, 'Alexa 680'],
  ['cy2', 0.506, '488nm (Cy2)', 488, 'Cy2'],
  ['cy3.5', 0.596, '561nm (Cy3.5)', 561, 'Cy3.5'],
  ['cy5.5', 0.694, '640nm (Cy5.5)', 640, 'Cy5.5'],
  ['atto425', 0.484, '445nm (Atto 425)', 445, 'Atto 425'],
  ['atto520', 0.538, '514nm (Atto 520)', 514, 'Atto 520'],
  ['atto532', 0.553, '532nm (Atto 532)', 532, 'Atto 532'],
  ['atto550', 0.576, '561nm (Atto 550)', 561, 'Atto 550'],
  ['atto590', 0.624, '594nm (Atto 590)', 594, 'Atto 590'],
  ['atto633', 0.657, '640nm (Atto 633)', 640, 'Atto 633'],
  ['atto647', 0.669, '640nm (Atto 647)', 640, 'Atto 647'],
  ['atto655', 0.684, '640nm (Atto 655)', 640, 'Atto 655'],
  ['atto700', 0.719, '640nm (Atto 700)', 640, 'Atto 700'],
  ['tdtomato', 0.581, '561nm (tdTomato)', 561, 'tdTomato'],
  ['mscarlet', 0.594, '561nm (mScarlet)', 561, 'mScarlet'],
  ['mneongreen', 0.517, '488nm (mNeonGreen)', 488, 'mNeonGreen'],
  ['venus', 0.528, '514nm (Venus)', 514, 'Venus'],
  ['citrine', 0.529, '514nm (Citrine)', 514, 'Citrine'],
  ['tagbfp', 0.457, '405nm (TagBFP)', 405, 'TagBFP'],
  ['bfp', 0.450, '405nm (BFP)', 405, 'BFP'],
  ['irfp', 0.713, '640nm (iRFP)', 640, 'iRFP'],
  ['draq5', 0.697, '640nm (DRAQ5)', 640, 'DRAQ5'],
  ['sytox', 0.523, '488nm (SYTOX Green)', 488, 'SYTOX Green'],
  // Abberior STAR dyes (STED): maxima from the maker's data
  ['star580', 0.607, '561nm (STAR 580)', 561, 'STAR 580'],
  ['starorange', 0.616, '594nm (STAR ORANGE)', 594, 'STAR ORANGE'],
  ['star635p', 0.654, '640nm (STAR 635P)', 640, 'STAR 635P'],
  ['starred', 0.655, '640nm (STAR RED)', 640, 'STAR RED'],
];

export const DYE = Object.fromEntries(FLUOROPHORES.map(([key, em, label, ex, display]) => [key, { key, em, label, ex, display }]));

// Aliases normalized to table keys (applied after lower-casing and removing "fluor", spaces, dashes).
const ALIASES = [
  [/^af(\d{3})$/, 'alexa$1'],
  [/^a(\d{3})$/, 'alexa$1'],
  [/^alexa(\d{3})$/, 'alexa$1'],
  [/^atto647n$/, 'atto647n'],
  [/^hoechst\d*$/, 'hoechst'],
];

// Legacy sequential fallbacks (used when a channel's dye is unknown).
export const SEQUENTIAL_LASER_FALLBACKS = [
  [0.520, '488nm Laser Line', 488],
  [0.580, '561nm Laser Line', 561],
  [0.670, '640nm Laser Line', 640],
  [0.730, '730nm Laser Line', 730],
];

export const SMFISH_CLUSTER_FACTOR = 1.8;
export const DEFAULT_PIXEL_UM = 0.41432;
export const DEFAULT_NA = 0.75;

export const norm = (s) => (s || '').toLowerCase().replace(/fluor/g, '').replace(/[\s\-_]/g, '');

// Exact dye token (whole token is a dye) -> key
export function dyeFromWhole(token) {
  let t = norm(token).replace(/[()[\]{}]/g, '');
  for (const [re, rep] of ALIASES) if (re.test(t)) { t = t.replace(re, rep); break; }
  return DYE[t] ? t : null;
}

// Dye at the end of a concatenated token, e.g. "salalexa546" -> { gene: "sal", key: "alexa546" }
export function dyeSuffix(token) {
  const t = token.toLowerCase();
  let best = null;
  for (const [key] of FLUOROPHORES) {
    if (key.length < 3) continue;
    if (t.endsWith(key) && t.length > key.length) {
      if (!best || key.length > best.key.length) best = { key, gene: token.slice(0, token.length - key.length) };
    }
  }
  // "AF546" style suffix
  const m = /^(.+?)(?:af|alexa)(\d{3})$/i.exec(token);
  if (!best && m && DYE['alexa' + m[2]]) best = { key: 'alexa' + m[2], gene: m[1] };
  if (best) best.gene = best.gene.replace(/[\-_.]+$/, '');
  return best && best.gene ? best : null;
}

// Legacy-style search anywhere in a string, but preferring the longest match (fixes "gfpalexa647").
export function dyeAnywhere(s) {
  const t = norm(s);
  let best = null;
  for (const [key] of FLUOROPHORES) {
    if (t.includes(key) && (!best || key.length > best.length)) best = key;
  }
  return best;
}

export function colorForWavelength(nm) {
  if (!nm) return '#d0d4dc';
  if (nm < 430) return '#4f7bff';
  if (nm < 470) return '#3fa9ff';
  if (nm < 500) return '#22d3c5';
  if (nm < 530) return '#3ddc6f';
  if (nm < 560) return '#c8e03a';
  if (nm < 590) return '#ffb020';
  if (nm < 620) return '#ff6a2b';
  if (nm < 660) return '#ff3d6e';
  return '#e040fb';
}
