// SPDX-License-Identifier: GPL-3.0-or-later
// WebGL2 helpers shared by the 2D, slice and 3D renderers.

export function createGL(canvas) {
  const opts = { antialias: false, alpha: false, premultipliedAlpha: false, preserveDrawingBuffer: false, powerPreference: 'high-performance', desynchronized: false };
  let gl = null;
  try { gl = canvas.getContext('webgl2', opts); } catch { gl = null; }
  if (!gl) return null;
  const ext = {
    norm16: gl.getExtension('EXT_texture_norm16'),
    floatLinear: gl.getExtension('OES_texture_float_linear'),
    aniso: gl.getExtension('EXT_texture_filter_anisotropic'),
    colorFloat: gl.getExtension('EXT_color_buffer_float'),
    debug: gl.getExtension('WEBGL_debug_renderer_info'),
  };
  let renderer = gl.getParameter(gl.RENDERER) || '';
  if (ext.debug) renderer = gl.getParameter(ext.debug.UNMASKED_RENDERER_WEBGL) || renderer;
  const software = /swiftshader|llvmpipe|software|basic render|microsoft basic/i.test(renderer);
  const caps = {
    maxTex2D: gl.getParameter(gl.MAX_TEXTURE_SIZE),
    maxTex3D: gl.getParameter(gl.MAX_3D_TEXTURE_SIZE),
    maxLayers: gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS),
    maxRB: Math.min(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), gl.getParameter(gl.MAX_TEXTURE_SIZE)),
    maxUnits: gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS),
    renderer: cleanRenderer(renderer), software,
    format: ext.norm16 && norm16Works(gl) ? 'norm16' : 'half',
  };
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.pixelStorei(gl.PACK_ALIGNMENT, 1);
  return { gl, ext, caps };
}

// Some browsers (Firefox) offer 16-bit normalized textures but return zero when a shader reads them, which shows an
// empty view. Draw one pixel from a tiny 16-bit 3D texture (as the volume uses) and a 2D-array texture (as 2D uses)
// and keep the format only if both read back bright.
function norm16Works(gl) {
  const R16 = 0x822A;
  const vs = `#version 300 es
void main() { gl_Position = vec4(float((gl_VertexID << 1) & 2) * 2.0 - 1.0, float(gl_VertexID & 2) * 2.0 - 1.0, 0.0, 1.0); }`;
  const fs = `#version 300 es
precision highp float; precision highp sampler3D; precision highp sampler2DArray;
uniform sampler3D uA; uniform sampler2DArray uB; out vec4 o;
void main() { o = vec4(texture(uA, vec3(0.5)).r, texture(uB, vec3(0.5, 0.5, 0.0)).r, 0.0, 1.0); }`;
  let ok = false;
  const made = [];
  try {
    const sh = (t, src) => { const x = gl.createShader(t); gl.shaderSource(x, src); gl.compileShader(x); made.push(['s', x]); return x; };
    const prog = gl.createProgram(); made.push(['p', prog]);
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return false;
    const full = new Uint16Array(8).fill(65535);
    const t3 = gl.createTexture(); made.push(['t', t3]);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_3D, t3);
    gl.texStorage3D(gl.TEXTURE_3D, 1, R16, 2, 2, 2);
    gl.texSubImage3D(gl.TEXTURE_3D, 0, 0, 0, 0, 2, 2, 2, gl.RED, gl.UNSIGNED_SHORT, full);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    const t2 = gl.createTexture(); made.push(['t', t2]);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D_ARRAY, t2);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, R16, 2, 2, 1);
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, 0, 2, 2, 1, gl.RED, gl.UNSIGNED_SHORT, full.subarray(0, 4));
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    const rt = gl.createTexture(); made.push(['t', rt]);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, rt); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, 1, 1);
    const fb = gl.createFramebuffer(); made.push(['f', fb]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, rt, 0);
    gl.viewport(0, 0, 1, 1); gl.useProgram(prog);
    gl.uniform1i(gl.getUniformLocation(prog, 'uA'), 0); gl.uniform1i(gl.getUniformLocation(prog, 'uB'), 1);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const px = new Uint8Array(4); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    ok = px[0] > 200 && px[1] > 200;
  } catch { ok = false; }
  finally {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.useProgram(null);
    for (const u of [0, 1, 2]) { gl.activeTexture(gl.TEXTURE0 + u); gl.bindTexture(gl.TEXTURE_2D, null); gl.bindTexture(gl.TEXTURE_3D, null); gl.bindTexture(gl.TEXTURE_2D_ARRAY, null); }
    gl.activeTexture(gl.TEXTURE0);
    for (const [k, o] of made) (k === 's' ? gl.deleteShader(o) : k === 'p' ? gl.deleteProgram(o) : k === 't' ? gl.deleteTexture(o) : gl.deleteFramebuffer(o));
    while (gl.getError() !== gl.NO_ERROR) { /* clear */ }
  }
  return ok;
}

function cleanRenderer(r) {
  // "ANGLE (NVIDIA, NVIDIA GeForce RTX 3070 Direct3D11 vs_5_0 ps_5_0, D3D11)" -> "NVIDIA GeForce RTX 3070"
  const m = /ANGLE \(([^,]+),\s*([^,(]+?)(?:\s+Direct3D|\s+\(|,|\))/i.exec(r.replace(/\((R|TM)\)/gi, ''));
  let s = m ? m[2] : r;
  s = s.replace(/\/PCIe.*$/i, '').replace(/OpenGL Engine/i, '').trim();
  // Firefox never gives web pages the real model: it reports a common stand-in (an NVIDIA card shows as a
  // "GTX 980"). Show only the maker there, so the label never names a card the user does not have.
  if (typeof navigator !== 'undefined' && /Firefox\//.test(navigator.userAgent || '')) {
    const maker = /nvidia|geforce|quadro/i.test(r) ? 'NVIDIA' : /amd|radeon|ati\b/i.test(r) ? 'AMD' : /intel/i.test(r) ? 'Intel'
      : /apple/i.test(r) ? 'Apple' : /adreno|qualcomm/i.test(r) ? 'Qualcomm' : /mali|arm\b/i.test(r) ? 'ARM' : '';
    return maker ? `${maker} graphics card` : 'Graphics card';
  }
  return s || 'Graphics card';
}

export function compile(gl, vs, fs) {
  const mk = (type, src) => {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src); gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(sh);
      throw new Error('Shader error: ' + log + '\n' + src.split('\n').map((l, i) => `${i + 1}: ${l}`).join('\n'));
    }
    return sh;
  };
  const p = gl.createProgram();
  gl.attachShader(p, mk(gl.VERTEX_SHADER, vs));
  gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('Link error: ' + gl.getProgramInfoLog(p));
  const uni = {};
  const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) {
    const info = gl.getActiveUniform(p, i);
    const name = info.name.replace(/\[0\]$/, '');
    uni[name] = gl.getUniformLocation(p, info.name);
  }
  return { p, uni };
}

// Full-screen triangle; the fragment shader works from gl_FragCoord.
export const FULLSCREEN_VS = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

// ---------------------------------------------------------------- 16-bit upload helpers
let HALF_LUT = null;
function halfLUT() {
  if (HALF_LUT) return HALF_LUT;
  HALF_LUT = new Uint16Array(65536);
  const f = new Float32Array(1), u = new Uint32Array(f.buffer);
  for (let i = 0; i < 65536; i++) {
    f[0] = i / 65535; const x = u[0];
    const sign = (x >>> 16) & 0x8000, exp = ((x >>> 23) & 0xff) - 127 + 15, mant = x & 0x7fffff;
    let h;
    if (i === 0) h = 0;
    else if (exp <= 0) h = sign | ((mant | 0x800000) >> (1 - exp + 13));
    else h = sign | (exp << 10) | ((mant + 0x1000) >> 13);   // round to nearest
    HALF_LUT[i] = h;
  }
  return HALF_LUT;
}

export function texFormat(gl, caps) {
  if (caps.format === 'norm16') return { internal: 0x822A /* R16_EXT */, format: gl.RED, type: gl.UNSIGNED_SHORT, conv: null };
  return { internal: gl.R16F, format: gl.RED, type: gl.HALF_FLOAT, conv: halfLUT() };
}

// Converts a Uint16 (0..65535) array for upload; returns the same array when no conversion is needed.
export function forUpload(fmt, data, start = 0, end = data.length) {
  if (!fmt.conv) return start === 0 && end === data.length ? data : data.subarray(start, end);
  const lut = fmt.conv, out = new Uint16Array(end - start);
  for (let i = start; i < end; i++) out[i - start] = lut[data[i]];
  return out;
}

// ---------------------------------------------------------------- color lookup tables
export const LUTS = ['gray', 'fire', 'ice', 'viridis', 'magma', 'turbo'];
const STOPS = {
  gray: [[0, 0, 0], [255, 255, 255]],
  fire: [[0, 0, 0], [80, 0, 110], [180, 10, 70], [240, 90, 0], [255, 200, 30], [255, 255, 255]],
  ice: [[0, 0, 0], [10, 30, 110], [20, 110, 200], [90, 210, 240], [255, 255, 255]],
  viridis: [[68, 1, 84], [59, 82, 139], [33, 145, 140], [94, 201, 98], [253, 231, 37]],
  magma: [[0, 0, 4], [81, 18, 124], [183, 55, 121], [252, 137, 97], [252, 253, 191]],
  turbo: [[48, 18, 59], [70, 134, 251], [27, 229, 181], [164, 252, 60], [251, 185, 56], [227, 63, 19], [122, 4, 3]],
};
export function lutColor(name, v) {
  const s = STOPS[name] || STOPS.gray, x = Math.max(0, Math.min(1, v)) * (s.length - 1);
  const i = Math.min(s.length - 2, Math.floor(x)), f = x - i;
  return s[i].map((a, k) => a + (s[i + 1][k] - a) * f);
}
export function lutTexture(gl) {
  const W = 256, N = LUTS.length, px = new Uint8Array(W * N * 4);
  LUTS.forEach((n, r) => { for (let i = 0; i < W; i++) { const c = lutColor(n, i / 255); px.set([c[0], c[1], c[2], 255], (r * W + i) * 4); } });
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, W, N, 0, gl.RGBA, gl.UNSIGNED_BYTE, px);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return t;
}

// Shared GLSL: per-channel display transform (levels, gamma, color or lookup table)
export const MAX_CH = 8;
export const GLSL_CHANNEL = `
uniform int uN;
uniform vec4 uLev[${MAX_CH}];     // black, white, gamma, visible
uniform vec3 uCol[${MAX_CH}];
uniform int uLutIdx[${MAX_CH}];   // -1 = solid color
uniform sampler2D uLuts;
uniform float uNLuts;
float levels(int i, float x) {
  vec4 L = uLev[i];
  float v = clamp((x - L.x) / max(L.y - L.x, 1e-6), 0.0, 1.0);
  return pow(v, L.z);
}
vec3 tint(int i, float v) {
  if (uLutIdx[i] < 0) return uCol[i] * v;
  return texture(uLuts, vec2(v, (float(uLutIdx[i]) + 0.5) / uNLuts)).rgb;
}`;

// Upload the per-channel display uniforms
export function setChannelUniforms(gl, uni, chans, lutIdxOf) {
  const n = Math.min(MAX_CH, chans.length);
  const lev = new Float32Array(MAX_CH * 4), col = new Float32Array(MAX_CH * 3), lut = new Int32Array(MAX_CH);
  for (let i = 0; i < n; i++) {
    const c = chans[i];
    lev.set([c.black, c.white, c.gamma, c.visible ? 1 : 0], i * 4);
    col.set(c.rgb, i * 3);
    lut[i] = c.lut ? lutIdxOf(c.lut) : -1;
  }
  gl.uniform1i(uni.uN, n);
  gl.uniform4fv(uni.uLev, lev);
  gl.uniform3fv(uni.uCol, col);
  gl.uniform1iv(uni.uLutIdx, lut);
  gl.uniform1f(uni.uNLuts, LUTS.length);
}

export const lutIndex = (name) => Math.max(0, LUTS.indexOf(name));

// Render something in tiles into one RGBA buffer (top row first). draw(tile) must render the tile into the bound
// framebuffer with viewport (0, 0, tile.w, tile.h). Used for snapshots up to 8K on any graphics card.
export function renderTiled(gl, W, H, tileMax, draw, onTile) {
  const tile = Math.max(64, Math.min(tileMax, W, H) | 0);
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, tile, tile);
  const fb = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  const out = new Uint8ClampedArray(W * H * 4);
  const buf = new Uint8Array(tile * tile * 4);
  const nx = Math.ceil(W / tile), ny = Math.ceil(H / tile);
  let k = 0;
  for (let ty = 0; ty < ny; ty++) for (let tx = 0; tx < nx; tx++) {
    const x0 = tx * tile, w = Math.min(tile, W - x0);
    // tiles are counted from the top of the image; GL rows from the bottom
    const yTop = ty * tile, h = Math.min(tile, H - yTop), y0gl = H - yTop - h;
    gl.viewport(0, 0, w, h);
    draw({ x: x0, y: y0gl, w, h, fullW: W, fullH: H });
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    for (let r = 0; r < h; r++) {
      const src = (h - 1 - r) * w * 4, dst = ((yTop + r) * W + x0) * 4;
      out.set(buf.subarray(src, src + w * 4), dst);
    }
    k++; if (onTile) onTile(k / (nx * ny));
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.deleteFramebuffer(fb); gl.deleteTexture(tex);
  return out;
}
